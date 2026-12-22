import { adminShellText } from '../../i18n/adminShell';
import { confirmAction } from '../../lib/feedback';
import type { Dispatch, MutableRefObject, SetStateAction } from 'react';
import type { HistoryAction } from '../../hooks/useLayoutHistory';
import type { AdminTab, DeviceFormState } from './adminTypes';
import { buildDeviceUndoBody } from './adminHandlerUtils';

export type DeviceHandlerDeps = {
  language: 'en' | 'zh';
  rooms: any[];
  assetModels: any[];
  deviceForm: DeviceFormState;
  setDeviceForm: Dispatch<SetStateAction<DeviceFormState>>;
  selectedRackId: string;
  setSelectedRackId: Dispatch<SetStateAction<string>>;
  editingDeviceId: string | null;
  setEditingDeviceId: Dispatch<SetStateAction<string | null>>;
  setEditingRoomId: Dispatch<SetStateAction<string | null>>;
  setEditingRackId: Dispatch<SetStateAction<string | null>>;
  setEditingModelId: Dispatch<SetStateAction<string | null>>;
  setActiveTab: Dispatch<SetStateAction<AdminTab>>;
  setFormError: Dispatch<SetStateAction<string | null>>;
  onRefresh: () => void;
  onSelectDeviceId?: (id: string | null) => void;
  captureDeviceChange?: (id: string, before: Record<string, unknown>, after: Record<string, unknown>) => void;
  pushHistory?: (action: HistoryAction) => void;
  deviceEditSnapshotRef: MutableRefObject<any | null>;
  lastSelectedDeviceIdRef: MutableRefObject<string | null>;
  resetDeviceForm: (preferRackId?: string) => void;
};

export function createDeviceHandlers(deps: DeviceHandlerDeps) {
  const {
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
  } = deps;

  const handleCreateDevice = async () => {
    try {
      if (!deviceForm.name.trim()) {
        setFormError(adminShellText(language, 'deviceHandlers.deviceNameIsRequired'));
        return;
      }
      const resolvedModelId = (deviceForm.assetModelId || '').trim() || assetModels[0]?.id;
      if (!resolvedModelId) {
        setFormError(adminShellText(language, 'deviceHandlers.pleaseSelectAnAssetModel'));
        return;
      }

      const isEdit = !!editingDeviceId;
      const url = isEdit ? `/api/devices/${editingDeviceId}` : '/api/devices';
      const method = isEdit ? 'PATCH' : 'POST';
      const savedId = editingDeviceId;

      const customWidth = deviceForm.width.trim() ? parseFloat(deviceForm.width) : null;
      const customDepth = deviceForm.depth.trim() ? parseFloat(deviceForm.depth) : null;
      const customHeight = deviceForm.height.trim() ? parseFloat(deviceForm.height) : null;

      const payload = deviceForm.placeMode === 'RACK' ? {
        rackId: deviceForm.rackId || selectedRackId || null,
        roomId: null,
        assetModelId: resolvedModelId,
        name: deviceForm.name.trim(),
        uPosition: parseInt(deviceForm.uPosition || '1', 10),
        zabbixHostId: deviceForm.zabbixHostId || null,
        zabbixHostName: deviceForm.zabbixHostName || null,
        width: customWidth,
        depth: customDepth,
        height: customHeight
      } : {
        rackId: null,
        roomId: deviceForm.roomId || rooms[0]?.id || null,
        assetModelId: resolvedModelId,
        name: deviceForm.name.trim(),
        uPosition: null,
        zabbixHostId: deviceForm.zabbixHostId || null,
        zabbixHostName: deviceForm.zabbixHostName || null,
        x: parseFloat(deviceForm.x || '0'),
        y: parseFloat(deviceForm.y || '0'),
        z: parseFloat(deviceForm.z || '0'),
        rotation: parseInt(deviceForm.rotation || '0', 10),
        width: customWidth,
        depth: customDepth,
        height: customHeight
      };

      // Prefer edit-start snapshot (A→B rack move); fall back to live rooms tree
      let beforeDevice: any = null;
      if (isEdit && savedId) {
        if (deviceEditSnapshotRef.current?.id === savedId) {
          beforeDevice = { ...deviceEditSnapshotRef.current };
        } else {
          for (const r of rooms) {
            const floor = (r.devices || []).find((d: any) => d.id === savedId);
            if (floor) {
              beforeDevice = {
                ...floor,
                rackId: floor.rackId ?? null,
                roomId: floor.roomId ?? r.id,
              };
              break;
            }
            for (const rk of r.racks || []) {
              const rd = (rk.devices || []).find((d: any) => d.id === savedId);
              if (rd) {
                beforeDevice = {
                  ...rd,
                  rackId: rd.rackId ?? rk.id,
                  roomId: rd.roomId ?? r.id,
                };
                break;
              }
            }
            if (beforeDevice) break;
          }
        }
      }

      const res = await fetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      if (res.ok) {
        const created = await res.json().catch(() => null);
        const deviceId = isEdit ? savedId! : created?.id;
        if (deviceId && pushHistory) {
          if (isEdit && beforeDevice) {
            const undoBody = buildDeviceUndoBody(beforeDevice);
            // Refresh snapshot to the post-save placement for chained edits
            deviceEditSnapshotRef.current = {
              ...beforeDevice,
              ...payload,
              id: deviceId,
              rackId: payload.rackId ?? null,
              roomId: payload.roomId ?? beforeDevice.roomId ?? null,
              uPosition: payload.uPosition ?? null,
            };
            pushHistory({
              label: 'update-device',
              undo: async () => {
                const r = await fetch(`/api/devices/${deviceId}`, {
                  method: 'PATCH',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify(undoBody)
                });
                if (!r.ok) {
                  const err = await r.json().catch(() => ({}));
                  throw new Error(err.error || `Undo device failed (${r.status})`);
                }
                // Restore snapshot so a second edit can still undo correctly
                deviceEditSnapshotRef.current = { ...beforeDevice, id: deviceId };
                onRefresh();
              },
              redo: async () => {
                const r = await fetch(`/api/devices/${deviceId}`, {
                  method: 'PATCH',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify(payload)
                });
                if (!r.ok) {
                  const err = await r.json().catch(() => ({}));
                  throw new Error(err.error || `Redo device failed (${r.status})`);
                }
                deviceEditSnapshotRef.current = {
                  ...beforeDevice,
                  ...payload,
                  id: deviceId,
                };
                onRefresh();
              }
            });
          } else if (!isEdit && deviceId) {
            pushHistory({
              label: 'create-device',
              undo: async () => {
                await fetch(`/api/devices/${deviceId}`, { method: 'DELETE' });
                onRefresh();
              },
              redo: async () => {
                await fetch('/api/devices', {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify(payload)
                });
                onRefresh();
              }
            });
          }
        }
        setFormError(null);
        if (savedId) {
          lastSelectedDeviceIdRef.current = null;
        } else {
          setDeviceForm({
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
            placeMode: 'RACK'
          });
          setEditingDeviceId(null);
        }
        onRefresh();
      } else {
        const data = await res.json().catch(() => ({}));
        setFormError(data.error || (adminShellText(language, 'deviceHandlers.failedToSaveDevice')));
      }
    } catch (err: any) {
      setFormError(err.message || 'Network error');
    }
  };

  const handleDragMoveDevice = async (deviceId: string, targetU: number) => {
    try {
      // Resolve previous U from current rooms data for lightweight undo
      let previousU: number | null = null;
      for (const r of rooms) {
        for (const rk of r.racks || []) {
          const d = (rk.devices || []).find((x: any) => x.id === deviceId);
          if (d) {
            previousU = d.uPosition ?? null;
            break;
          }
        }
        if (previousU != null) break;
      }
      if (previousU === targetU) return;
      const res = await fetch(`/api/devices/${deviceId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ uPosition: targetU })
      });
      if (res.ok) {
        if (previousU != null) {
          captureDeviceChange?.(deviceId, { uPosition: previousU }, { uPosition: targetU });
        }
        setFormError(null);
        onRefresh();
      } else {
        const data = await res.json().catch(() => ({}));
        setFormError(data.error || 'Failed to move device');
      }
    } catch (err: any) {
      setFormError(err.message || 'Network error');
    }
  };

  const handleStartEdit = (device: any) => {
    setFormError(null);
    setActiveTab('devices');
    setEditingDeviceId(device.id);
    setEditingRoomId(null);
    setEditingRackId(null);
    setEditingModelId(null);
    // Resolve rack/room from tree if nested payload omits ids
    let resolvedRackId = device.rackId ?? null;
    let resolvedRoomId = device.roomId ?? null;
    if (!resolvedRackId || !resolvedRoomId) {
      for (const r of rooms) {
        if ((r.devices || []).some((d: any) => d.id === device.id)) {
          resolvedRoomId = resolvedRoomId || r.id;
          resolvedRackId = null;
          break;
        }
        for (const rk of r.racks || []) {
          if ((rk.devices || []).some((d: any) => d.id === device.id)) {
            resolvedRackId = resolvedRackId || rk.id;
            resolvedRoomId = resolvedRoomId || r.id;
            break;
          }
        }
        if (resolvedRackId) break;
      }
    }
    deviceEditSnapshotRef.current = {
      id: device.id,
      name: device.name,
      assetModelId: device.assetModelId || device.assetModel?.id,
      assetModel: device.assetModel,
      zabbixHostId: device.zabbixHostId ?? null,
      zabbixHostName: device.zabbixHostName ?? null,
      rackId: resolvedRackId,
      roomId: resolvedRoomId,
      uPosition: device.uPosition ?? null,
      x: device.x ?? null,
      y: device.y ?? null,
      z: device.z ?? null,
      rotation: device.rotation ?? null,
      width: device.width ?? null,
      depth: device.depth ?? null,
      height: device.height ?? null,
      notes: device.notes ?? null,
    };
    setDeviceForm({
      rackId: resolvedRackId || '',
      roomId: resolvedRoomId || '',
      assetModelId: device.assetModelId || device.assetModel?.id || '',
      name: device.name,
      uPosition: device.uPosition != null ? String(device.uPosition) : '1',
      zabbixHostId: device.zabbixHostId || '',
      zabbixHostName: device.zabbixHostName || '',
      x: device.x != null ? String(device.x) : '0',
      y: device.y != null ? String(device.y) : '0',
      z: device.z != null ? String(device.z) : '0',
      rotation: device.rotation != null ? String(device.rotation) : '0',
      width: device.width != null ? String(device.width) : '',
      depth: device.depth != null ? String(device.depth) : '',
      height: device.height != null ? String(device.height) : '',
      placeMode: resolvedRackId ? 'RACK' : 'FLOOR'
    });
  };

  /** Focus a device in inspector + 3D (selection-driven). */
  const focusDevice = (device: any) => {
    if (device?.rackId) setSelectedRackId(device.rackId);
    else setSelectedRackId('');
    handleStartEdit(device);
    onSelectDeviceId?.(device.id);
  };

  /** Clear focus → create mode. */
  const clearDeviceFocus = () => {
    lastSelectedDeviceIdRef.current = null;
    resetDeviceForm();
    onSelectDeviceId?.(null);
  };

  const handleDeleteDevice = async (id: string) => {
    const device = rooms.flatMap(room => [
      ...(room.devices ?? []), ...(room.racks ?? []).flatMap((rack: any) => rack.devices ?? []),
    ]).find(d => d.id === id);
    const zh = language === 'zh';
    if (!await confirmAction(adminShellText(zh, 'deviceHandlers.deleteDevice'),
      [device?.name, adminShellText(zh, 'deviceHandlers.relatedCablesWillAlsoBeRemoved')].filter(Boolean).join('\n'),
      adminShellText(zh, 'deviceHandlers.deleteDevice2'))) return;
    try {
      const res = await fetch(`/api/devices/${id}`, { method: 'DELETE' });
      if (res.ok) {
        if (pushHistory) {
          pushHistory({
            label: 'delete-device',
            undo: async () => { onRefresh(); },
            redo: async () => {
              await fetch(`/api/devices/${id}`, { method: 'DELETE' });
              onRefresh();
            }
          });
        }
        setFormError(null);
        onRefresh();
      } else {
        const data = await res.json().catch(() => ({}));
        setFormError(data.error || 'Failed to delete device');
      }
    } catch (err: any) {
      console.error(err);
      setFormError(err.message || 'Network error');
    }
  };

  return {
    handleCreateDevice,
    handleDragMoveDevice,
    handleStartEdit,
    focusDevice,
    clearDeviceFocus,
    handleDeleteDevice,
  };
}
