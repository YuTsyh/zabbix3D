import { registerAssetRecovery } from '../services/assetRecovery.js';
import { registerHistory } from '../services/deviceHistory.js';
import { registerVmPins } from '../services/vmPins.js';
import Database from 'better-sqlite3';
import { resolveSqliteDatabaseUrl } from '../utils/sqliteUrl.js';
import { FastifyInstance } from 'fastify';
import { registerConnections } from './connections.js';
import { registerDevices } from './devices.js';
import { registerAssetModels } from './assetModels.js';
import { registerRooms } from './rooms.js';

export default async function assetRoutes(app: FastifyInstance) {
  registerAssetRecovery(app);

  registerVmPins(app);
  registerHistory(app);
  // data_version changes when another connection commits, including external imports.
  let observer: Database.Database | undefined;
  const databaseRevision = (): number => {
    observer ??= new Database(resolveSqliteDatabaseUrl().slice(5), { readonly: true });
    return Number(observer.pragma('data_version', { simple: true }));
  };
  app.addHook('onClose', async () => { observer?.close(); });

  registerRooms(app, databaseRevision);
  registerConnections(app, databaseRevision);
  registerAssetModels(app);
  registerDevices(app);
}
