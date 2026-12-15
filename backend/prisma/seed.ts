// Test fixtures only. No default accounts are ever added to a normal installation.
import { prisma } from '../src/prisma.js';
import { hashPassword } from '../src/utils/crypto.js';

if (process.env.NODE_ENV !== 'test' || !/^file:\.\/(auth|assets|importExport)\.test\.db$/.test(process.env.DATABASE_URL || '')) {
  throw new Error('Use the setup command to create a local administrator.');
}
const password = process.env.FIXTURE_PASSWORD;
if (!password) throw new Error('Missing test fixture password');
for (const role of ['ADMIN', 'VIEWER']) {
  const username = role.toLowerCase();
  await prisma.user.create({ data: { username, role, passwordHash: await hashPassword(password) } });
}
const model = await prisma.assetModel.create({ data: { name: 'Generic 2U', type: 'SERVER', heightU: 2, networkPorts: 4 } });
const room = await prisma.room.create({ data: { name: 'Test room', width: 6, depth: 4, height: 3 } });
await prisma.device.create({ data: { name: 'Test host', assetModelId: model.id, roomId: room.id, zabbixHostId: '201' } });
await prisma.$disconnect();
