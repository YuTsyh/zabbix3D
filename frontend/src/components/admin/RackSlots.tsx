import type { Dispatch, ReactElement, SetStateAction } from 'react';
import { CloseIcon, EditIcon } from '../Icons';
import styles from '../AdminEditor.module.css';
import type { DeviceFormState } from './adminTypes';

export interface RackSlotsProps {
  allRacks: any[];
  selectedRackId: string;
  draggedDeviceId: string | null;
  setDraggedDeviceId: (id: string | null) => void;
  draggedOverUSlot: number | null;
  setDraggedOverUSlot: (u: number | null) => void;
  setDeviceForm: Dispatch<SetStateAction<DeviceFormState>>;
  onFocusDevice: (device: any) => void;
  onDeleteDevice: (id: string) => void;
  onDragMoveDevice: (deviceId: string, targetU: number) => Promise<void>;
}

export function RackSlots({
  allRacks,
  selectedRackId,
  draggedDeviceId,
  setDraggedDeviceId,
  draggedOverUSlot,
  setDraggedOverUSlot,
  setDeviceForm,
  onFocusDevice,
  onDeleteDevice,
  onDragMoveDevice,
}: RackSlotsProps) {
  const currentRack = allRacks.find((r: any) => r.id === selectedRackId);
  if (!currentRack) return null;
  const height = currentRack.heightU || 42;
  const slots = Array.from({ length: height }, (_, i) => height - i); // U42 down to U1

  // Create a mapping of occupied slots (static layout, preventing layout thrashing)
  const slotOccupants: Record<number, any> = {};
  const slotSpans: Record<number, number> = {}; // U -> height span

  const currentRackDevices = currentRack.devices || [];

  currentRackDevices.forEach((device: any) => {
    const startU = device.uPosition;
    const devHeight = device.assetModel?.heightU || 1;

    slotOccupants[startU] = device;
    for (let u = startU; u < startU + devHeight; u++) {
      slotSpans[u] = startU;
    }
  });

  const draggedDevice = currentRackDevices.find((d: any) => d.id === draggedDeviceId);
  const draggedHeight = draggedDevice?.assetModel?.heightU || 1;

  const elements: ReactElement[] = [];

  for (let i = 0; i < slots.length; i++) {
    const u = slots[i];

    // If this slot is occupied by a device starting at a lower U, skip rendering (it is spanned by the device)
    if (slotSpans[u] !== undefined && slotSpans[u] !== u) {
      continue;
    }

    const device = slotOccupants[u];
    if (device) {
      const devHeight = device.assetModel?.heightU || 1;
      const devIsDragged = device.id === draggedDeviceId;

      // Visual highlighting: if dragged area overlaps with this occupied device, highlight it as shifted/displaced!
      const overlapsWithDrag = draggedOverUSlot !== null &&
        draggedOverUSlot <= (u + devHeight - 1) &&
        (draggedOverUSlot + draggedHeight - 1) >= u;

      elements.push(
        <div
          key={u}
          className={styles.rackSlotOccupied}
          style={{
            height: `${devHeight * 40}px`,
            borderLeft: '4px solid var(--color-neon)',
            cursor: 'grab',
            opacity: devIsDragged ? 0.35 : 1,
            border: overlapsWithDrag ? '2px dashed var(--color-neon)' : 'none',
            boxShadow: overlapsWithDrag ? '0 0 10px rgba(0, 240, 255, 0.4)' : 'none',
            transform: devIsDragged ? 'scale(0.98)' : 'scale(1)',
            transition: 'all 0.15s ease'
          }}
          draggable="true"
          onDragStart={(e) => {
            setDraggedDeviceId(device.id);
            e.dataTransfer.setData('text/plain', device.id);
          }}
          onDragEnd={() => {
            setDraggedDeviceId(null);
            setDraggedOverUSlot(null);
          }}
          onDragEnter={() => {
            setDraggedOverUSlot(u);
          }}
          onDragOver={(e) => {
            e.preventDefault();
            setDraggedOverUSlot(u);
          }}
          onDrop={async () => {
            if (draggedDeviceId && draggedDeviceId !== device.id) {
              await onDragMoveDevice(draggedDeviceId, u);
            }
            setDraggedDeviceId(null);
            setDraggedOverUSlot(null);
          }}
        >
          <div className={styles.slotLabel}>U{u}</div>
          <div className={styles.slotDeviceInfo}>
            <span className={styles.slotDeviceName}>{device.name}</span>
            <span className={styles.slotDeviceModel}>{device.assetModel?.name} ({devHeight}U)</span>
          </div>
          <div className={styles.listActions}>
            <button
              className={styles.btnSmall}
              style={{ padding: '2px 6px', fontSize: '0.6rem', minWidth: '20px', display: 'flex', alignItems: 'center', justifyContent: 'center' }}
              onClick={() => onFocusDevice(device)}
              title="Edit Device"
            >
              <EditIcon size={10} />
            </button>
            <button
              className={`${styles.btnSmall} ${styles.btnDanger}`}
              style={{ padding: '2px 6px', fontSize: '0.6rem', minWidth: '20px', display: 'flex', alignItems: 'center', justifyContent: 'center' }}
              onClick={() => onDeleteDevice(device.id)}
              title="Delete Device"
            >
              <CloseIcon size={8} />
            </button>
          </div>
        </div>
      );
    } else {
      // Visual highlighting: if this empty slot falls within the dragged range, highlight it in neon cyan!
      const isInPreviewRange = draggedOverUSlot !== null &&
        u >= draggedOverUSlot &&
        u < draggedOverUSlot + draggedHeight;

      elements.push(
        <div
          key={u} data-tour="rack-empty"
          className={styles.rackSlotEmpty}
          style={{
            background: isInPreviewRange ? 'rgba(0, 240, 255, 0.25)' : 'none',
            borderColor: isInPreviewRange ? 'var(--color-neon)' : 'rgba(255,255,255,0.05)',
            boxShadow: isInPreviewRange ? '0 0 12px rgba(0, 240, 255, 0.5)' : 'none',
            transition: 'all 0.15s ease'
          }}
          onClick={() => {
            setDeviceForm(prev => ({
              ...prev,
              rackId: selectedRackId,
              uPosition: String(u)
            }));
          }}
          onDragEnter={() => {
            setDraggedOverUSlot(u);
          }}
          onDragOver={(e) => {
            e.preventDefault();
            setDraggedOverUSlot(u);
          }}
          onDrop={async () => {
            if (draggedDeviceId) {
              await onDragMoveDevice(draggedDeviceId, u);
            }
            setDraggedDeviceId(null);
            setDraggedOverUSlot(null);
          }}
        >
          <div className={styles.slotLabel}>U{u}</div>
          <span className={styles.slotEmptyText}>[ EMPTY SLOT - CLICK OR DRAG TO ALLOCATE ]</span>
        </div>
      );
    }
  }

  return <div className={styles.rackElevationStack}>{elements}</div>;
}
