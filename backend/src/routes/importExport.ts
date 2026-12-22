import { RackPlacementError } from '../utils/rackPlacement.js';
import { FastifyInstance } from 'fastify';
import { prisma } from '../prisma.js';
import { requireAuth, requireAdmin } from '../middleware/auth.js';
import { defaults, settingsKey, validOptions } from '../services/zabbixSettings.js';
import { checksum, readInventory, replaceInventory, validateSnapshot } from '../services/inventorySnapshot.js';
import { ContractValidationError } from '../utils/contractValidation.js';
import { mergeInventory } from '../services/mergeInventory.js';

/**
 * Inventory backups (v3) and legacy layout imports
 *
 * Design principles:
 * 1. Export is a pure snapshot of DB — every entity carries stable `id`.
 * 2. Replace recreate uses those same ids so cables resolve 1:1 by device id.
 * 3. Merge matches by id first, then by (room/rack/device) name — never invent
 *    a second room when a name already exists (case-insensitive, trimmed).
 * 4. Connections prefer sourceDeviceId/targetDeviceId; name is fallback only.
 */

export default async function importExportRoutes(app: FastifyInstance) {
  // ─── EXPORT ─────────────────────────────────────────────────────────────
  const bodyLimit = 32 * 1024 * 1024;
  app.get('/api/export/json', { preHandler: requireAuth as any }, async (request, reply) => {
    const admin = request.user.role === 'ADMIN';
    const inventory = await prisma.$transaction(tx => readInventory(tx, admin), { timeout: 60000 });
    const { rooms, assetModels, connections } = inventory;
    const devices = rooms.flatMap(r => [...r.devices, ...r.racks.flatMap(k => k.devices)]);
    const snapshot = {
      version: admin ? '3.0' : '2.0', exportedAt: new Date().toISOString(),
      rooms, assetModels, connections, connectionCount: connections.length, connectionTableCount: connections.length,
      notesDeviceCount: devices.filter(d => d.notes?.trim()).length,
      ...(admin ? { settings: inventory.settings, checksum: checksum(inventory) } : {}),
    };
    if (Buffer.byteLength(JSON.stringify(snapshot)) > bodyLimit - 128)
      return reply.code(413).send({ error: 'Inventory exceeds the 32 MiB restore limit' });
    reply.header('Cache-Control', 'no-store');
    reply.header('Content-Disposition', 'attachment; filename="datacenter-export.json"');
    return snapshot;
  });

  // ─── IMPORT ─────────────────────────────────────────────────────────────
  app.post('/api/import/json', { bodyLimit, preHandler: requireAdmin as any }, async (request, reply) => {
    const data = request.body as any;
    if (!data || !Array.isArray(data.rooms) || !Array.isArray(data.assetModels)) {
      return reply.code(400).send({
        error: 'Invalid import format. Must contain "rooms" and "assetModels" arrays.',
      });
    }

    const mode = data.mode === 'replace' || data.replace === true ? 'replace' : 'merge';

    const v3 = data.version === '3.0';
    if (!v3 && (data.settings !== undefined || data.checksum !== undefined ||
      (data.version != null && !/^[12](?:[.]\d+)?$/.test(String(data.version))))) {
      return reply.code(400).send({ error: 'Unsupported backup version' });
    }
    if (v3) {
      try {
        validateSnapshot(data);
      } catch {
        return reply.code(400).send({ error: 'Backup incomplete, altered or invalid. No changes made.' });
      }
      if (mode === 'replace') {
        try {
          const imported = await prisma.$transaction(async tx => {
            if (data.expectedChecksum !== undefined && checksum(await readInventory(tx,true)) !== data.expectedChecksum)
              return null;
            const result = await replaceInventory(tx, data);
            await tx.systemLog.create({ data: {
              category: 'import', action: 'import.replace', userId: request.user.id,
              username: request.user.username, ip: request.ip,
              detail: JSON.stringify({ rooms: result.rooms, racks: result.racks, devices: result.devices, connections: result.connections }),
            } });
            return result;
          }, { maxWait: 15000, timeout: 60000 });
          if (!imported) return reply.code(409).send({error:'Inventory changed. Preview again.'});
          const options = data.settings.find((s: { key:string }) => s.key === settingsKey)?.value;
          app.rescheduleSync(validOptions(options) ? options : defaults());
          return { status: 'ok', imported };
        } catch (err) {
          if (err instanceof RackPlacementError) return reply.code(400).send({ error: err.message });
          throw err;
        }
      }
    }

    try {
      const result = await mergeInventory(data, mode, {
        id: request.user.id, username: request.user.username, ip: request.ip,
      });

      return {
        status: 'ok',
        imported: result,
      };
    } catch (err) {
      if (err instanceof RackPlacementError || err instanceof ContractValidationError) {
        return reply.code(400).send({ error: `Invalid import: ${err.message}` });
      }
      throw err;
    }
  });
}
