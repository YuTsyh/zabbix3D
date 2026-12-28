import type { Wire } from '../../lib/devicePorts';
import type { RackData } from '../Rack3D';
import type { DeviceData, DeviceTransformPatch } from '../../domain/device';
import type { CameraViewState, CameraRequest } from './cameraTypes';

export type SavePlacement = (deviceId: string, patch: DeviceTransformPatch) => Promise<void>;

export interface RoomData {
  snacks?: { revision: string; items: import('../../../../backend/src/utils/kuai').Snack[] };
  id: string;
  name: string;
  width: number;
  depth: number;
  height?: number;
  racks: RackData[];
  devices?: DeviceData[];
}

export interface ThreeCanvasProps {
  room: RoomData;
  geometryRoom?: RoomData;
  selectedDevice: DeviceData | null;
  selectedRackId?: string;
  onSelectRack?: (id: string) => void;
  onSelectDevice: (device: DeviceData | null) => void;
  devicesStatus: Record<string, 'OK' | 'WARNING' | 'CRITICAL' | 'UNKNOWN'>;
  analysisColors?: ReadonlyMap<string, string>;
  showLabel?: boolean;
  onHoverDevice?: (device: DeviceData | null, x: number, y: number) => void;
  deviceConnections?: Wire[];
  allConnections?: Wire[];
  touchPan?: boolean;
  cameraRequest?: CameraRequest;
  guideWireId?: string;
  guideTarget?: CameraViewState['target'];
  cameraStateRef?: React.MutableRefObject<CameraViewState | null>;
  allowManipulate?: boolean;
  snackRefresh?: () => Promise<void>;
  onDeviceTransform?: SavePlacement;
  pinnedCableId?: string | null;
  onPinnedCableChange?: (id: string | null) => void;
  /**
   * Extra device ids treated as related (e.g. topology upstream when expanded).
   * Solid in 3D focus mode together with cable peers.
   */
  extraRelatedDeviceIds?: string[];
  /**
   * Port connect-mode (A → pick B). Disables focus-ghost so peer devices stay clickable
   * (ghost meshes use depthWrite=false and clicks fall through to the floor).
   */
  pairingActive?: boolean;
  showPorts?: boolean;
}
