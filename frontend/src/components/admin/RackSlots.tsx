import { adminShellText } from '../../i18n/adminShell';
import { adminText } from '../../i18n/admin';
import { commonText } from '../../i18n/common';
import { useLanguage } from '../../context/LanguageContext';
import { useState, type Dispatch, type DragEvent, type ReactElement, type SetStateAction } from 'react';
import { CloseIcon, EditIcon } from '../Icons';
import styles from '../AdminEditor.module.css';
import type { DeviceFormState } from './adminTypes';

export interface RackSlotsProps {
  allRacks: any[];
  selectedRackId: string;
  setDeviceForm: Dispatch<SetStateAction<DeviceFormState>>;
  onFocusDevice: (device: any) => void;
  onDeleteDevice: (id: string) => void;
  onDragMoveDevice: (deviceId: string, targetU: number) => Promise<void>;
}

type RackDevice = {
  id: string; name: string; uPosition: number; assetModel?: { name: string; heightU: number };
};
type Drag = {
  id: string; start: number; units: number; pitch: number; origin: number; target: number | null;
};

function position(stack: HTMLElement, y: number) {
  return y - stack.getBoundingClientRect().top + stack.scrollTop;
}

// Measure movement from the grab point, including scrolling. A drop can
// legitimately land inside the original card when only one U changes.
function destination(drag: Drag, y: number, height: number) {
  const delta = drag.origin - y;
  // Prefer the shorter move at a half-unit boundary (rounded client pixels).
  const steps = Math.floor((Math.abs(delta) + drag.pitch / 2 - 1) / drag.pitch);
  return Math.max(1, Math.min(height - drag.units + 1, drag.start + Math.sign(delta) * steps));
}

function slotRow(height: number, start: number, units = 1) {
  return { gridRow: (height - start - units + 2) + ' / span ' + units };
}

export function RackSlots({
  allRacks, selectedRackId, setDeviceForm, onFocusDevice, onDeleteDevice, onDragMoveDevice,
}: RackSlotsProps) {
  const lang = useLanguage().language;
  const [drag, setDrag] = useState<Drag | null>(null);
  const rack = allRacks.find(r => r.id === selectedRackId);
  if (!rack) return null;
  const height = rack.heightU || 42;
  const devices: RackDevice[] = rack.devices || [];
  const occupied = new Map<number, RackDevice>();
  for (const device of devices) {
    const units = device.assetModel?.heightU || 1;
    for (let offset = 0; offset < units; offset++) occupied.set(device.uPosition + offset, device);
  }

  function begin(event: DragEvent<HTMLDivElement>, device: RackDevice, units: number) {
    const card = event.currentTarget;
    const stack = card.parentElement!;
    const gap = Number.parseFloat(getComputedStyle(stack).rowGap) || 0;
    const pitch = (card.getBoundingClientRect().height + gap) / units;
    if (pitch <= 0) return;
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData('text/plain', device.id);
    const label = card.querySelector<HTMLElement>('[data-device-name]');
    if (label) event.dataTransfer.setDragImage?.(label, -12, -8);
    setDrag({ id: device.id, units, start: device.uPosition, target: device.uPosition, pitch,
      origin: position(stack, event.clientY) });
  }

  function track(event: DragEvent<HTMLDivElement>) {
    if (!drag) return;
    event.preventDefault();
    const target = destination(drag, position(event.currentTarget, event.clientY), height);
    if (event.type === 'drop') {
      setDrag(null);
      if (target !== drag.start) void onDragMoveDevice(drag.id, target);
    } else {
      event.dataTransfer.dropEffect = 'move';
      if (target !== drag.target) setDrag({ ...drag, target });
    }
  }

  const elements: ReactElement[] = [];
  for (let u = height; u >= 1; u--) {
    const device = occupied.get(u);
    if (!device) {
      elements.push(
        <button type="button" key={u} data-tour="rack-empty" data-rack-u={u}
          className={styles.rackSlotEmpty} style={slotRow(height, u)}
          title={adminText(lang, 'rackSlots.selectOrDropADeviceHere')}
          onClick={() => setDeviceForm(prev => ({ ...prev, rackId: selectedRackId, uPosition: String(u) }))}>
          <span className={styles.slotLabel}>U{u}</span>
          <span className={styles.slotEmptyText}>{adminText(lang, 'rackSlots.available')}</span>
        </button>
      );
      continue;
    }
    if (device.uPosition !== u) continue;
    const units = device.assetModel?.heightU || 1;
    elements.push(
      <div key={'device-' + device.id} className={styles.rackSlotOccupied}
        data-rack-u={u} data-dragging={device.id === drag?.id} draggable
        style={slotRow(height, u, units)} onDragStart={event => begin(event, device, units)}>
        <span className={styles.slotScale}>
          {Array.from({ length: units }, (_, i) => <span key={i} className={styles.slotLabel}>U{u + units - i - 1}</span>)}
        </span>
        <div className={styles.slotDeviceInfo} title={device.name}>
          <span className={styles.slotDeviceName} data-device-name="">{device.name}</span>
          <span className={styles.slotDeviceModel}>{device.assetModel?.name} ({units}U)</span>
        </div>
        <div className={styles.listActions}>
          <button type="button" className={styles.btnSmall} onClick={() => onFocusDevice(device)}
            title={commonText(lang, 'editDevice')}><EditIcon size={14} /></button>
          <button type="button" className={styles.btnSmall + ' ' + styles.btnDanger} onClick={() => onDeleteDevice(device.id)}
            title={adminShellText(lang, 'deviceHandlers.deleteDevice2')}><CloseIcon size={14} /></button>
        </div>
      </div>
    );
  }

  if (drag && drag.target !== null && drag.target !== drag.start) {
    const start = drag.target, end = start + drag.units - 1;
    const shifts = devices.some(d => d.id !== drag.id && d.uPosition <= end &&
      d.uPosition + (d.assetModel?.heightU || 1) > start);
    elements.push(
      <div key="preview" className={styles.slotPreview} style={slotRow(height, start, drag.units)}
        data-target-u={start} data-shifts={shifts} aria-hidden="true">
        <span>{shifts && (adminText(lang, 'rackSlots.overlap'))}U{start}{end > start && '–U' + end}</span>
      </div>
    );
  }

  return <div className={styles.rackElevationStack}
    onDragOver={track} onDrop={track} onDragEnd={() => setDrag(null)}
    onDragLeave={event => {
      if (drag && !event.currentTarget.contains(event.relatedTarget as Node | null)) setDrag({ ...drag, target: null });
    }}>
    {elements}
  </div>;
}
