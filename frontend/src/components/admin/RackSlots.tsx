import { useLanguage } from '../../context/LanguageContext';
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
  const zh = useLanguage().language === 'zh';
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
          style={{ minHeight: `calc(${devHeight} * var(--slot-height) + ${(devHeight - 1) * 3}px)` }}
          data-dragging={devIsDragged}
          data-preview={overlapsWithDrag}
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
          <span className={styles.slotLabel}>U{u}</span>
          <div className={styles.slotDeviceInfo} title={device.name}>
            <span className={styles.slotDeviceName}>{device.name}</span>
            <span className={styles.slotDeviceModel}>{device.assetModel?.name} ({devHeight}U)</span>
          </div>
          <div className={styles.listActions}>
            <button
              className={styles.btnSmall}
              onClick={() => onFocusDevice(device)}
              title={zh ? '編輯設備' : 'Edit device'}
            >
              <EditIcon size={14} />
            </button>
            <button
              className={`${styles.btnSmall} ${styles.btnDanger}`}
              onClick={() => onDeleteDevice(device.id)}
              title={zh ? '刪除設備' : 'Delete device'}
            >
              <CloseIcon size={14} />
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
        <button type="button"
          key={u} data-tour="rack-empty" data-preview={isInPreviewRange}
          className={styles.rackSlotEmpty}
          title={zh ? '點選或拖曳設備至此' : 'Select or drop a device here'}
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
          <span className={styles.slotLabel}>U{u}</span>
          <span className={styles.slotEmptyText}>{zh ? '空槽' : 'Available'}</span>
        </button>
      );
    }
  }

  return <div className={styles.rackElevationStack}>{elements}</div>;
}
