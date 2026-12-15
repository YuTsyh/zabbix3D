import type { Dispatch, MutableRefObject, SetStateAction } from 'react';
import { DEFAULT_PORT_LAYOUT } from '../../utils';
import type { HistoryAction } from '../../hooks/useLayoutHistory';
import type {
  AdminTab,
  DeviceFormState,
  ModelFormState,
  RackFormState,
  RoomFormState,
} from './adminTypes';
import {
  EMPTY_DEVICE_FORM,
  EMPTY_MODEL_FORM,
  EMPTY_RACK_FORM,
  EMPTY_ROOM_FORM,
} from './emptyForms';
import { createDeviceHandlers } from './deviceHandlers';
import { createModelHandlers } from './modelHandlers';
import { createRoomRackHandlers } from './roomRackHandlers';

export type AdminEditorHandlerDeps = {
  language: 'en' | 'zh';
  rooms: any[];
  assetModels: any[];
  setAssetModels: Dispatch<SetStateAction<any[]>>;
  fetchZabbixHosts: () => Promise<void>;
  roomForm: RoomFormState;
  setRoomForm: Dispatch<SetStateAction<RoomFormState>>;
  rackForm: RackFormState;
  setRackForm: Dispatch<SetStateAction<RackFormState>>;
  deviceForm: DeviceFormState;
  setDeviceForm: Dispatch<SetStateAction<DeviceFormState>>;
  modelForm: ModelFormState;
  setModelForm: Dispatch<SetStateAction<ModelFormState>>;
  selectedRackId: string;
  setSelectedRackId: Dispatch<SetStateAction<string>>;
  selectedDeviceId?: string;
  editingRoomId: string | null;
  setEditingRoomId: Dispatch<SetStateAction<string | null>>;
  editingRackId: string | null;
  setEditingRackId: Dispatch<SetStateAction<string | null>>;
  editingDeviceId: string | null;
  setEditingDeviceId: Dispatch<SetStateAction<string | null>>;
  editingModelId: string | null;
  setEditingModelId: Dispatch<SetStateAction<string | null>>;
  setActiveTab: Dispatch<SetStateAction<AdminTab>>;
  setFormError: Dispatch<SetStateAction<string | null>>;
  onRefresh: () => void;
  onSelectDeviceId?: (id: string | null) => void;
  captureDeviceChange?: (id: string, before: Record<string, unknown>, after: Record<string, unknown>) => void;
  pushHistory?: (action: HistoryAction) => void;
  deviceEditSnapshotRef: MutableRefObject<any | null>;
  lastSelectedDeviceIdRef: MutableRefObject<string | null>;
};

/**
 * Factory of AdminEditor CRUD / bind / import-export handlers.
 * Pure factory (not a React hook) so it can be called each render with fresh state —
 * matches original non-memoized handler closures.
 */
export function createAdminEditorHandlers(deps: AdminEditorHandlerDeps) {
  const {
    language,
    rooms,
    assetModels,
    setAssetModels,
    fetchZabbixHosts,
    roomForm,
    setRoomForm,
    rackForm,
    setRackForm,
    deviceForm,
    setDeviceForm,
    modelForm,
    setModelForm,
    selectedRackId,
    setSelectedRackId,
    selectedDeviceId,
    editingRoomId,
    setEditingRoomId,
    editingRackId,
    setEditingRackId,
    editingDeviceId,
    setEditingDeviceId,
    editingModelId,
    setEditingModelId,
    setActiveTab,
    setFormError,
    onRefresh,
    onSelectDeviceId,
    captureDeviceChange,
    pushHistory,
    deviceEditSnapshotRef,
    lastSelectedDeviceIdRef,
  } = deps;

  const resetRoomForm = () => {
    setEditingRoomId(null);
    setRoomForm({ ...EMPTY_ROOM_FORM });
  };
  const resetRackForm = () => {
    setEditingRackId(null);
    setRackForm({ ...EMPTY_RACK_FORM });
  };
  const resetDeviceForm = (preferRackId?: string) => {
    setEditingDeviceId(null);
    deviceEditSnapshotRef.current = null;
    setDeviceForm({
      ...EMPTY_DEVICE_FORM,
      rackId: preferRackId ?? selectedRackId ?? '',
      placeMode: 'RACK',
    });
  };
  const resetModelForm = () => {
    setEditingModelId(null);
    setModelForm({ ...EMPTY_MODEL_FORM, portLayout: { ...DEFAULT_PORT_LAYOUT } });
  };

  const fetchAssetModels = async () => {
    try {
      const res = await fetch('/api/asset-models');
      if (res.ok) setAssetModels(await res.json());
    } catch { /* ignore */ }
  };

  /** Switch resource tab; default right panel to "create" for that tab (unless keepDeviceEdit). */
  const switchTab = (tab: AdminTab, opts?: { keepDeviceEdit?: boolean }) => {
    setActiveTab(tab);
    setFormError(null);
    if (tab === 'rooms') resetRoomForm();
    if (tab === 'racks') resetRackForm();
    if (tab === 'models') resetModelForm();
    if (tab === 'devices' && !opts?.keepDeviceEdit && !selectedDeviceId) {
      resetDeviceForm();
    }
    if (tab === 'zabbix') fetchZabbixHosts();
  };

  const roomRack = createRoomRackHandlers({
    rooms,
    roomForm,
    setRoomForm,
    editingRoomId,
    setEditingRoomId,
    rackForm,
    setRackForm,
    editingRackId,
    setEditingRackId,
    setFormError,
    onRefresh,
    pushHistory,
  });

  const device = createDeviceHandlers({
    language,
    rooms,
    assetModels,
    deviceForm,
    setDeviceForm,
    selectedRackId,
    setSelectedRackId,
    editingDeviceId,
    setEditingDeviceId,
    setEditingRoomId,
    setEditingRackId,
    setEditingModelId,
    setActiveTab,
    setFormError,
    onRefresh,
    onSelectDeviceId,
    captureDeviceChange,
    pushHistory,
    deviceEditSnapshotRef,
    lastSelectedDeviceIdRef,
    resetDeviceForm,
  });

  const model = createModelHandlers({
    language,
    rooms,
    modelForm,
    setModelForm,
    editingModelId,
    setEditingModelId,
    setFormError,
    setAssetModels,
    onRefresh,
    pushHistory,
    fetchAssetModels,
  });

  return {
    resetRoomForm,
    resetRackForm,
    resetDeviceForm,
    resetModelForm,
    fetchAssetModels,
    switchTab,
    ...roomRack,
    ...device,
    ...model,
  };
}

/** Alias matching the planned hook name — factory form is preferred for this component. */
export const useAdminEditorHandlers = createAdminEditorHandlers;
