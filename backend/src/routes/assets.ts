import { registerAssetRecovery } from '../services/assetRecovery.js';
import { registerHistory } from '../services/deviceHistory.js';
import { registerVmPins } from '../services/vmPins.js';
import Database from 'better-sqlite3';
import { createHash } from 'node:crypto';
import { resolveSqliteDatabaseUrl } from '../utils/sqliteUrl.js';
import { FastifyInstance } from 'fastify';
import { registerConnections } from './connections.js';
import { registerDevices } from './devices.js';
import { registerAssetModels } from './assetModels.js';
import { registerRooms } from './rooms.js';

export type AssetRevisions = {
  database: () => number;
  wiring: (revision: number) => string | undefined;
};

function wiringDigest(db: Database.Database) {
  try {
    const rows = db.prepare<[], string>(`
      SELECT json_group_array(json_array(id, sourceDeviceId, targetDeviceId, sourcePort,
        targetPort, portLabel, createdAt, sourceName, targetName))
      FROM (
        SELECT c.*, s.name AS sourceName, t.name AS targetName
        FROM DeviceConnection c
        LEFT JOIN Device s ON s.id = c.sourceDeviceId
        LEFT JOIN Device t ON t.id = c.targetDeviceId
        ORDER BY c.id
      )`).pluck().get();
    if (rows) return createHash('sha256').update(rows).digest('base64url');
  } catch (error) {
    if (!(error instanceof Database.SqliteError && /no such (table|column):/.test(error.message))) throw error;
  }
}

export default async function assetRoutes(app: FastifyInstance) {
  registerAssetRecovery(app);

  registerVmPins(app);
  registerHistory(app);
  // data_version changes when another connection commits, including external imports.
  let observer: Database.Database | undefined;
  const db = () => observer ??= new Database(resolveSqliteDatabaseUrl().slice(5), { readonly: true });
  let last: { revision: number; digest?: string } | undefined;
  const revisions: AssetRevisions = {
    database: () => Number(db().pragma('data_version', { simple: true })),
    wiring(revision) {
      if (last?.revision !== revision) last = { revision, digest: wiringDigest(db()) };
      return last.digest;
    },
  };
  app.addHook('onClose', async () => { observer?.close(); });

  registerRooms(app, revisions);
  registerConnections(app, revisions);
  registerAssetModels(app);
  registerDevices(app);
}
