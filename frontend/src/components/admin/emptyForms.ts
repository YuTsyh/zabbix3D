import { DEFAULT_PORT_LAYOUT, type PortLayoutConfig } from '../../utils';
import type { DeviceFormState, ModelFormState, RackFormState, RoomFormState } from './adminTypes';

export const EMPTY_ROOM_FORM: RoomFormState = { name: '', width: '10', depth: '8', height: '3' };

export const EMPTY_RACK_FORM: RackFormState = {
  roomId: '',
  name: '',
  x: '0',
  y: '0',
  heightU: '42',
  rotation: '0',
};

export const EMPTY_DEVICE_FORM: DeviceFormState = {
  rackId: '',
  roomId: '',
  assetModelId: '',
  name: '',
  uPosition: '1',
  zabbixHostId: '',
  zabbixHostName: '',
  x: '0',
  y: '0',
  z: '0',
  rotation: '0',
  width: '',
  depth: '',
  height: '',
  placeMode: 'RACK',
};

export const EMPTY_MODEL_FORM: ModelFormState = {
  name: '',
  type: 'SERVER',
  heightU: '2',
  width: '0.6',
  depth: '0.8',
  height: '1.8',
  powerInputs: '1',
  powerOutlets: '0',
  networkPorts: '0',
  portLayout: { ...DEFAULT_PORT_LAYOUT } as PortLayoutConfig,
};
