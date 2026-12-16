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
  draggedDeviceId: string | null;
  setDraggedDeviceId: (id: string | null) => void;
  draggedOverUSlot: number | null;
  setDraggedOverUSlot: (u: number | null) => void;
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
  draggedDeviceId,
  setDraggedDeviceId,
  draggedOverUSlot,
  setDraggedOverUSlot,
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
            ? (language === 'zh' ? '機櫃高度插槽圖' : 'Rack elevation')
            : (language === 'zh' ? '地板設備列表' : 'Floor devices')}
        </div>
        <button
          type="button"
          className={`${styles.btnSmall} ${styles.btnPrimary}`}
          onClick={onNew}
        >
          + {language === 'zh' ? '新增' : 'New'}
        </button>
      </div>
      {isRackMode ? (
        <>
          <div className={styles.formHelpText} style={{ marginBottom: '8px' }}>
            <LightbulbIcon size={14} style={{ marginRight: '4px', verticalAlign: 'middle', color: 'var(--color-neon)' }} />
            {language === 'zh'
              ? '右側選擇目標機櫃後，點擊虛線 [空插槽] 可自動填入起始 U 位。'
              : 'Pick target rack on the right, then click a dotted empty slot to set start U.'}
          </div>
          {rackId ? (
            <div style={{ maxHeight: 'min(70vh, 640px)', overflowY: 'auto' }}>
              <RackSlots
                allRacks={allRacks}
                selectedRackId={rackId}
                draggedDeviceId={draggedDeviceId}
                setDraggedDeviceId={setDraggedDeviceId}
                draggedOverUSlot={draggedOverUSlot}
                setDraggedOverUSlot={setDraggedOverUSlot}
                setDeviceForm={setDeviceForm}
                onFocusDevice={onFocusDevice}
                onDeleteDevice={onDeleteDevice}
                onDragMoveDevice={onDragMoveDevice}
              />
            </div>
          ) : (
            <div className={styles.emptyMessage} style={{ padding: '16px' }}>
              {language === 'zh' ? '請先在右側選擇目標機櫃' : 'Select a target rack on the right first'}
            </div>
          )}
        </>
      ) : (
        <>
          <div className={styles.formHelpText} style={{ marginBottom: '8px' }}>
            {language === 'zh'
              ? '所有地板設備。點列表可編輯；右側可改機房與座標。'
              : 'All freestanding devices. Click to edit; set room/coords on the right.'}
          </div>
          <div style={{ maxHeight: 'min(62vh, 560px)', overflowY: 'auto' }}>
            {freestandingDevices.length === 0 ? (
              <div className={styles.emptyMessage} style={{ padding: '12px' }}>
                {language === 'zh' ? '目前沒有地板設備' : 'No freestanding devices'}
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
                      title={language === 'zh' ? '編輯' : 'Edit'}
                    >
                      <EditIcon size={14} />
                    </button>
                    <button
                      className={`${styles.btnSmall} ${styles.btnDanger}`}
                      type="button"
                      onClick={(e) => { e.stopPropagation(); onDeleteDevice(d.id); }}
                      title={language === 'zh' ? '刪除' : 'Delete'}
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
