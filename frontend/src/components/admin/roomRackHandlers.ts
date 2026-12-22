import { adminShellText } from '../../i18n/adminShell';
import { confirmAction } from '../../lib/feedback';
import type { Dispatch, SetStateAction } from 'react';
import type { HistoryAction } from '../../hooks/useLayoutHistory';
import type { RackFormState, RoomFormState } from './adminTypes';

export type RoomRackHandlerDeps = {
  language: 'en' | 'zh';
  rooms: any[];
  roomForm: RoomFormState;
  setRoomForm: Dispatch<SetStateAction<RoomFormState>>;
  editingRoomId: string | null;
  setEditingRoomId: Dispatch<SetStateAction<string | null>>;
  rackForm: RackFormState;
  setRackForm: Dispatch<SetStateAction<RackFormState>>;
  editingRackId: string | null;
  setEditingRackId: Dispatch<SetStateAction<string | null>>;
  setFormError: Dispatch<SetStateAction<string | null>>;
  onRefresh: () => void;
  pushHistory?: (action: HistoryAction) => void;
};

export function createRoomRackHandlers(deps: RoomRackHandlerDeps) {
  const {
    language,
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
  } = deps;

  const handleCreateRoom = async () => {
    try {
      if (!roomForm.name.trim()) {
        setFormError('Room Name is required');
        return;
      }
      const isEdit = !!editingRoomId;
      const body = {
        name: roomForm.name,
        width: parseFloat(roomForm.width),
        depth: parseFloat(roomForm.depth),
        height: parseFloat(roomForm.height)
      };
      const beforeRoom = isEdit ? rooms.find((r: any) => r.id === editingRoomId) : null;
      const url = isEdit ? `/api/rooms/${editingRoomId}` : '/api/rooms';
      const method = isEdit ? 'PATCH' : 'POST';
      const res = await fetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body)
      });
      if (res.ok) {
        const created = await res.json().catch(() => null);
        const roomId = isEdit ? editingRoomId! : created?.id;
        if (roomId && pushHistory) {
          if (isEdit && beforeRoom) {
            const undoBody = {
              name: beforeRoom.name,
              width: beforeRoom.width,
              depth: beforeRoom.depth,
              height: beforeRoom.height
            };
            pushHistory({
              label: 'update-room',
              undo: async () => {
                await fetch(`/api/rooms/${roomId}`, {
                  method: 'PATCH',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify(undoBody)
                });
                onRefresh();
              },
              redo: async () => {
                await fetch(`/api/rooms/${roomId}`, {
                  method: 'PATCH',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify(body)
                });
                onRefresh();
              }
            });
          } else if (!isEdit && roomId) {
            pushHistory({
              label: 'create-room',
              undo: async () => {
                await fetch(`/api/rooms/${roomId}`, { method: 'DELETE' });
                onRefresh();
              },
              redo: async () => {
                await fetch('/api/rooms', {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify(body)
                });
                onRefresh();
              }
            });
          }
        }
        setRoomForm({ name: '', width: '10', depth: '8', height: '3' });
        setEditingRoomId(null);
        setFormError(null);
        onRefresh();
      } else {
        const data = await res.json().catch(() => ({}));
        setFormError(data.error || `Failed to ${isEdit ? 'update' : 'create'} room`);
      }
    } catch (err: any) {
      setFormError(err.message || 'Network error');
    }
  };

  const handleStartEditRoom = (room: any) => {
    setFormError(null);
    setEditingRoomId(room.id);
    setRoomForm({
      name: room.name,
      width: String(room.width),
      depth: String(room.depth),
      height: String(room.height)
    });
  };

  const handleDeleteRoom = async (id: string) => {
    const room = rooms.find((r: any) => r.id === id);
    const zh = language === 'zh';
    if (!await confirmAction(adminShellText(zh, 'roomRackHandlers.deleteRoom'),
      [room?.name, adminShellText(zh, 'roomRackHandlers.allRacksDevicesAndRelatedCablesWill')].filter(Boolean).join('\n'),
      adminShellText(zh, 'roomRackHandlers.deleteRoom2'))) return;
    try {
      const res = await fetch(`/api/rooms/${id}`, { method: 'DELETE' });
      if (res.ok) {
        if (room && pushHistory) {
          const recreateBody = {
            name: room.name,
            width: room.width,
            depth: room.depth,
            height: room.height
          };
          pushHistory({
            label: 'delete-room',
            undo: async () => {
              // Re-create empty room shell (racks/devices not restored — safer than full replace)
              await fetch('/api/rooms', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(recreateBody)
              });
              onRefresh();
            },
            redo: async () => {
              const list = await fetch('/api/rooms').then(r => r.json()).catch(() => []);
              const match = (Array.isArray(list) ? list : []).find((r: any) => r.name === room.name);
              if (match?.id) await fetch(`/api/rooms/${match.id}`, { method: 'DELETE' });
              onRefresh();
            }
          });
        }
        setFormError(null);
        onRefresh();
      } else {
        const data = await res.json().catch(() => ({}));
        setFormError(data.error || 'Failed to delete room');
      }
    } catch (err: any) {
      console.error(err);
      setFormError(err.message || 'Network error');
    }
  };

  const handleCreateRack = async () => {
    try {
      if (!rackForm.name.trim()) {
        setFormError('Rack Name is required');
        return;
      }
      const isEdit = !!editingRackId;
      const body = {
        roomId: rackForm.roomId || rooms[0]?.id,
        name: rackForm.name,
        x: parseFloat(rackForm.x),
        y: parseFloat(rackForm.y),
        heightU: parseInt(rackForm.heightU),
        rotation: parseInt(rackForm.rotation)
      };
      const beforeRack = isEdit
        ? rooms.flatMap((r: any) => r.racks || []).find((rk: any) => rk.id === editingRackId)
        : null;
      const url = isEdit ? `/api/racks/${editingRackId}` : '/api/racks';
      const method = isEdit ? 'PATCH' : 'POST';
      const res = await fetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body)
      });
      if (res.ok) {
        const created = await res.json().catch(() => null);
        const rackId = isEdit ? editingRackId! : created?.id;
        if (rackId && pushHistory) {
          if (isEdit && beforeRack) {
            const undoBody = {
              roomId: beforeRack.roomId,
              name: beforeRack.name,
              x: beforeRack.x,
              y: beforeRack.y,
              heightU: beforeRack.heightU,
              rotation: beforeRack.rotation
            };
            pushHistory({
              label: 'update-rack',
              undo: async () => {
                await fetch(`/api/racks/${rackId}`, {
                  method: 'PATCH',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify(undoBody)
                });
                onRefresh();
              },
              redo: async () => {
                await fetch(`/api/racks/${rackId}`, {
                  method: 'PATCH',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify(body)
                });
                onRefresh();
              }
            });
          } else if (!isEdit && rackId) {
            pushHistory({
              label: 'create-rack',
              undo: async () => {
                await fetch(`/api/racks/${rackId}`, { method: 'DELETE' });
                onRefresh();
              },
              redo: async () => {
                await fetch('/api/racks', {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify(body)
                });
                onRefresh();
              }
            });
          }
        }
        setRackForm({ roomId: '', name: '', x: '0', y: '0', heightU: '42', rotation: '0' });
        setEditingRackId(null);
        setFormError(null);
        onRefresh();
      } else {
        const data = await res.json().catch(() => ({}));
        setFormError(data.error || `Failed to ${isEdit ? 'update' : 'create'} rack`);
      }
    } catch (err: any) {
      setFormError(err.message || 'Network error');
    }
  };

  const handleStartEditRack = (rack: any) => {
    setFormError(null);
    setEditingRackId(rack.id);
    setRackForm({
      roomId: rack.roomId,
      name: rack.name,
      x: String(rack.x),
      y: String(rack.y),
      heightU: String(rack.heightU),
      rotation: String(rack.rotation)
    });
  };

  const handleDeleteRack = async (id: string) => {
    const rack = rooms.flatMap((r: any) => (r.racks || []).map((rk: any) => ({ ...rk, roomId: rk.roomId || r.id }))).find((rk: any) => rk.id === id);
    const zh = language === 'zh';
    if (!await confirmAction(adminShellText(zh, 'roomRackHandlers.deleteRack'),
      [rack?.name, adminShellText(zh, 'roomRackHandlers.allDevicesInTheRackAndTheir')].filter(Boolean).join('\n'),
      adminShellText(zh, 'roomRackHandlers.deleteRack2'))) return;
    try {
      const res = await fetch(`/api/racks/${id}`, { method: 'DELETE' });
      if (res.ok) {
        if (rack && pushHistory) {
          const body = {
            roomId: rack.roomId,
            name: rack.name,
            x: rack.x,
            y: rack.y,
            heightU: rack.heightU,
            rotation: rack.rotation
          };
          pushHistory({
            label: 'delete-rack',
            undo: async () => {
              await fetch('/api/racks', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(body)
              });
              onRefresh();
            },
            redo: async () => {
              // Best-effort redo of delete-rack is skipped (id may change after recreate)
              onRefresh();
            }
          });
        }
        setFormError(null);
        onRefresh();
      } else {
        const data = await res.json().catch(() => ({}));
        setFormError(data.error || 'Failed to delete rack');
      }
    } catch (err: any) {
      console.error(err);
      setFormError(err.message || 'Network error');
    }
  };

  return {
    handleCreateRoom,
    handleStartEditRoom,
    handleDeleteRoom,
    handleCreateRack,
    handleStartEditRack,
    handleDeleteRack,
  };
}
