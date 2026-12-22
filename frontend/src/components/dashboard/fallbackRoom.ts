import type { DeviceData } from '../../domain/device';
import type { RackData } from '../Rack3D';

export interface FallbackRoom {
  id: string;
  name: string;
  width: number;
  depth: number;
  height: number;
  racks: RackData[];
  devices?: DeviceData[];
}

/** Fictional, in-memory example. No API requests or persistence. */
export const IN_MEMORY_FALLBACK_ROOM: FallbackRoom = {
  id: 'fallback-room-id',
  name: 'Demo Datacenter (Fallback)',
  width: 9.0,
  depth: 8.0,
  height: 3.0,
  racks: [
    {
      id: 'fallback-rack-1',
      name: 'Sample Bay 1',
      x: 2.0,
      y: 3.0,
      width: 0.6,
      depth: 1.0,
      heightU: 36,
      rotation: 0,
      devices: [
        {
          id: 'fallback-dev-1',
          name: 'Sample API',
          uPosition: 5,
          zabbixHostId: 'sample-green',
          zabbixHostName: 'sample-green',
          assetModel: { name: 'Generic 2U', type: 'SERVER', heightU: 2, glbPath: null },
          status: 'OK',
          metrics: { cpu: 18, memory: 45, disk: 32, netIn: 1200, netOut: 4500 }
        },
        {
          id: 'fallback-dev-2',
          name: 'Sample Bridge',
          uPosition: 35,
          zabbixHostId: 'sample-green',
          zabbixHostName: 'sample-green',
          assetModel: { name: 'Generic switch', type: 'SWITCH', heightU: 1, glbPath: null },
          status: 'OK',
          metrics: { cpu: 8, memory: 25, disk: 12, netIn: 9800, netOut: 11200 }
        }
      ]
    },
    {
      id: 'fallback-rack-2',
      name: 'Sample Bay 2',
      x: 4.5,
      y: 3.0,
      width: 0.6,
      depth: 1.0,
      heightU: 36,
      rotation: 0,
      devices: [
        {
          id: 'fallback-dev-3',
          name: 'Sample Storage',
          uPosition: 5,
          zabbixHostId: 'sample-red',
          zabbixHostName: 'sample-red',
          assetModel: { name: 'Generic 2U', type: 'SERVER', heightU: 2, glbPath: null },
          status: 'CRITICAL',
          metrics: { cpu: 98, memory: 97, disk: 89, netIn: 45200, netOut: 85400 }
        },
        {
          id: 'fallback-dev-4',
          name: 'Sample Worker',
          uPosition: 16,
          zabbixHostId: 'sample-amber',
          zabbixHostName: 'sample-amber',
          assetModel: { name: 'Generic 2U', type: 'SERVER', heightU: 2, glbPath: null },
          status: 'WARNING',
          metrics: { cpu: 75, memory: 88, disk: 70, netIn: 15400, netOut: 12100 }
        }
      ]
    }
  ]
};

export const FALLBACK_STATUS_MAP: Record<string, 'OK' | 'WARNING' | 'CRITICAL' | 'UNKNOWN'> = {
  'fallback-dev-1': 'OK',
  'fallback-dev-2': 'OK',
  'fallback-dev-3': 'CRITICAL',
  'fallback-dev-4': 'WARNING',
};
