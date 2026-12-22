import { adminText } from '../../i18n/admin';
import type { Dispatch, SetStateAction } from 'react';
import { useLanguage } from '../../context/LanguageContext';
import { CloseIcon, EditIcon, LightbulbIcon } from '../Icons';
import styles from '../AdminEditor.module.css';
import type { DeviceFormState } from './adminTypes';
import { RackSlots } from './RackSlots';

export interface DevicesLeftProps {
  deviceForm: DeviceFormState;
  setDeviceForm: Dispatch<SetStateAction<DeviceFormState>>;
  selectedRackId: string;
  allRacks: any[];
  freestandingDevices: any[];
  focusDeviceId: string | null | undefined;
  onNew: () => void;
  onFocusDevice: (device: any) => void;
  onDeleteDevice: (id: string) => void;
  onDragMoveDevice: (deviceId: string, targetU: number) => Promise<void>;
}

export function DevicesLeft({
  deviceForm,
  setDeviceForm,
  selectedRackId,
  allRacks,
  freestandingDevices,
  focusDeviceId,
  onNew,
  onFocusDevice,
  onDeleteDevice,
  onDragMoveDevice,
}: DevicesLeftProps) {
  const { language } = useLanguage();
  const isRackMode = deviceForm.placeMode === 'RACK';
  const rackId = deviceForm.rackId || selectedRackId;

  return (
    <div>
      <div className={styles.listHeaderRow}>
        <div className={styles.sectionTitle} style={{ margin: 0 }}>
          {isRackMode
            ? (adminText(language, 'devicesLeft.rackElevation'))
            : (adminText(language, 'devicesLeft.floorDevices'))}
        </div>
        <button
          type="button"
          className={`${styles.btnSmall} ${styles.btnPrimary}`}
          onClick={onNew}
        >
          + {adminText(language, 'devicesLeft.new')}
        </button>
      </div>
      {isRackMode ? (
        <>
          <div className={styles.formHelpText} style={{ marginBottom: '8px' }}>
            <LightbulbIcon size={14} style={{ marginRight: '4px', verticalAlign: 'middle', color: 'var(--color-neon)' }} />
            {adminText(language, 'devicesLeft.clickAnEmptySlotToSetThe')}
          </div>
          {rackId ? (
            <div style={{ maxHeight: 'min(70vh, 640px)', overflowY: 'auto' }}>
              <RackSlots key={rackId}
                allRacks={allRacks}
                selectedRackId={rackId}
                setDeviceForm={setDeviceForm}
                onFocusDevice={onFocusDevice}
                onDeleteDevice={onDeleteDevice}
                onDragMoveDevice={onDragMoveDevice}
              />
            </div>
          ) : (
            <div className={styles.emptyMessage} style={{ padding: '16px' }}>
              {adminText(language, 'devicesLeft.selectATargetRackOnTheRight')}
            </div>
          )}
        </>
      ) : (
        <>
          <div className={styles.formHelpText} style={{ marginBottom: '8px' }}>
            {adminText(language, 'devicesLeft.allFreestandingDevicesClickToEditSet')}
          </div>
          <div style={{ maxHeight: 'min(62vh, 560px)', overflowY: 'auto' }}>
            {freestandingDevices.length === 0 ? (
              <div className={styles.emptyMessage} style={{ padding: '12px' }}>
                {adminText(language, 'devicesLeft.noFreestandingDevices')}
              </div>
            ) : (
              freestandingDevices.map((d: any) => (
                <div
                  key={d.id}
                  className={styles.listItem}
                  style={{
                    cursor: 'pointer',
                    borderColor: focusDeviceId === d.id ? 'var(--color-neon)' : undefined,
                    background: focusDeviceId === d.id ? 'rgba(0, 240, 255, 0.08)' : undefined
                  }}
                  onClick={() => {
                    setDeviceForm(prev => ({ ...prev, placeMode: 'FLOOR' }));
                    onFocusDevice(d);
                  }}
                >
                  <div>
                    <div className={styles.listItemName}>{d.name}</div>
                    <div className={styles.listItemMeta}>
                      {d.roomName} · X:{d.x ?? 0} Y:{d.y ?? 0} Z:{d.z ?? 0}
                    </div>
                  </div>
                  <div className={styles.listActions}>
                    <button
                      className={styles.btnSmall}
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setDeviceForm(prev => ({ ...prev, placeMode: 'FLOOR' }));
                        onFocusDevice(d);
                      }}
                      title={adminText(language, 'devicesLeft.edit')}
                    >
                      <EditIcon size={14} />
                    </button>
                    <button
                      className={`${styles.btnSmall} ${styles.btnDanger}`}
                      type="button"
                      onClick={(e) => { e.stopPropagation(); onDeleteDevice(d.id); }}
                      title={adminText(language, 'devicesLeft.delete')}
                    >
                      <CloseIcon size={14} />
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        </>
      )}
    </div>
  );
}
