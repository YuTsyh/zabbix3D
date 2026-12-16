import type { OperationRow } from '../../lib/operations';
import type { ReactNode } from 'react';
import type { HistoryAction } from '../../hooks/useLayoutHistory';
import type { PortLayoutConfig } from '../../utils';

export interface AdminEditorProps {
  rooms: any[];
  onRefresh: () => void;
  selectedDeviceId?: string;
  /** Keep 3D selection in sync when user picks from lists / New */
  onSelectDeviceId?: (id: string | null) => void;
  /** Switch 3D viewport to this room (list click) */
  onSelectRoomId?: (roomId: string) => void;
  /** Currently viewed room id (for highlight) */
  selectedRoomId?: string | null;
  showAdmin: boolean;
  syncConfigured?: boolean;
  onConnection?: (enabled: boolean) => void;
  /** When set (e.g. guide tour), force left-rail tab */
  forceTab?: AdminTab | null;
  guideRow?: OperationRow;
  previewRack?: { rackId: string; uPosition: string };
  newRoomRequest?: number;
  children: ReactNode;
  /** Lightweight single-device undo capture (before + after patch) */
  captureDeviceChange?: (id: string, before: Record<string, unknown>, after: Record<string, unknown>) => void;
  /** Per-step inverse ops (stable undo) */
  pushHistory?: (action: HistoryAction) => void;
  onUndo?: () => Promise<boolean> | boolean | void;
  onRedo?: () => Promise<boolean> | boolean | void;
  canUndo?: boolean;
  canRedo?: boolean;
  historyBusy?: boolean;
}

export type AdminTab = 'rooms' | 'racks' | 'devices' | 'models' | 'zabbix';

export type RoomFormState = {
  name: string;
  width: string;
  depth: string;
  height: string;
};

export type RackFormState = {
  roomId: string;
  name: string;
  x: string;
  y: string;
  heightU: string;
  rotation: string;
};

export type DeviceFormState = {
  rackId: string;
  roomId: string;
  assetModelId: string;
  name: string;
  uPosition: string;
  zabbixHostId: string;
  zabbixHostName: string;
  x: string;
  y: string;
  z: string;
  rotation: string;
  width: string;
  depth: string;
  height: string;
  placeMode: string;
};

export type ModelFormState = {
  name: string;
  type: string;
  heightU: string;
  width: string;
  depth: string;
  height: string;
  powerInputs: string;
  powerOutlets: string;
  networkPorts: string;
  portLayout: PortLayoutConfig;
};
