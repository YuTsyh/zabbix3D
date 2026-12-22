import { adminText } from '../../i18n/admin';
import { useLanguage } from '../../context/LanguageContext';
import { CloseIcon, EditIcon } from '../Icons';
import styles from '../AdminEditor.module.css';
import type { RoomFormState } from './adminTypes';

export interface RoomsLeftProps {
  rooms: any[];
  selectedRoomId?: string | null;
  editingRoomId: string | null;
  onSelectRoomId?: (roomId: string) => void;
  onStartEditRoom: (room: any) => void;
  onDeleteRoom: (id: string) => void;
  onNew: () => void;
}

export function RoomsLeft({
  rooms,
  selectedRoomId,
  editingRoomId,
  onSelectRoomId,
  onStartEditRoom,
  onDeleteRoom,
  onNew,
}: RoomsLeftProps) {
  const { language } = useLanguage();

  return (
    <div>
      <div className={styles.listHeaderRow}>
        <div className={styles.sectionTitle} style={{ margin: 0 }}>{adminText(language, 'roomsTab.existingRooms')}</div>
        <button type="button" className={`${styles.btnSmall} ${styles.btnPrimary}`} onClick={onNew}>
          + {adminText(language, 'devicesLeft.new')}
        </button>
      </div>
      <div className={styles.formHelpText} style={{ marginBottom: '8px' }}>
        {adminText(language, 'roomsTab.clickRowToSwitch3dRoomUse')}
      </div>
      {rooms.map(room => (
        <div
          key={room.id}
          className={styles.listItem}
          style={{
            cursor: 'pointer',
            borderColor:
              selectedRoomId === room.id || editingRoomId === room.id
                ? 'var(--color-neon)'
                : undefined,
            background:
              selectedRoomId === room.id
                ? 'rgba(0, 240, 255, 0.08)'
                : editingRoomId === room.id
                  ? 'rgba(0, 240, 255, 0.05)'
                  : undefined
          }}
          onClick={() => onSelectRoomId?.(room.id)}
          title={adminText(language, 'roomsTab.switchToThisRoom')}
        >
          <div>
            <div className={styles.listItemName}>{room.name}</div>
            <div className={styles.listItemMeta}>{room.width}m × {room.depth}m × {room.height}m | {(room.racks || []).length} {adminText(language, 'roomsTab.racks')}</div>
          </div>
          <div className={styles.listActions} style={{ display: 'flex', gap: '4px' }}>
            <button
              className={styles.btnSmall}
              onClick={(e) => { e.stopPropagation(); onStartEditRoom(room); }}
              type="button"
              title={adminText(language, 'devicesLeft.edit')}
            >
              <EditIcon size={14} />
            </button>
            <button
              className={`${styles.btnSmall} ${styles.btnDanger}`}
              onClick={(e) => { e.stopPropagation(); onDeleteRoom(room.id); }}
              type="button"
              title={adminText(language, 'devicesLeft.delete')}
            >
              <CloseIcon size={14} />
            </button>
          </div>
        </div>
      ))}
    </div>
  );
}

export interface RoomsRightProps {
  roomForm: RoomFormState;
  setRoomForm: (form: RoomFormState) => void;
  editingRoomId: string | null;
  onCreateRoom: () => void;
  onResetRoomForm: () => void;
}

export function RoomsRight({
  roomForm,
  setRoomForm,
  editingRoomId,
  onCreateRoom,
  onResetRoomForm,
}: RoomsRightProps) {
  const { t, language } = useLanguage();

  return (
    <div>
      <div id="roomFormAnchor" className={styles.sectionTitle}>
        {editingRoomId ? (adminText(language, 'roomsTab.editRoomSettings')) : t('createRoom')}
      </div>
      <div className={styles.formGroup}>
        <div className={styles.formHelpText}>
          <strong>{t('roomName')}</strong>: {adminText(language, 'roomsTab.displayLabelOfTheDatacenterFloor')}
        </div>
        <input className={styles.formInput} placeholder={adminText(language, 'roomsTab.roomNameEGPrimaryServerRoom')} value={roomForm.name} onChange={e => setRoomForm({ ...roomForm, name: e.target.value })} />

        <div className={styles.formRow} style={{ marginTop: '8px' }}>
          <div style={{ flex: 1 }}>
            <div className={styles.formHelpText}>{t('widthMeters')}</div>
            <input className={styles.formInput} placeholder={adminText(language, 'roomsTab.width')} type="number" value={roomForm.width} onChange={e => setRoomForm({ ...roomForm, width: e.target.value })} />
          </div>
          <div style={{ flex: 1 }}>
            <div className={styles.formHelpText}>{t('depthMeters')}</div>
            <input className={styles.formInput} placeholder={adminText(language, 'roomsTab.depth')} type="number" value={roomForm.depth} onChange={e => setRoomForm({ ...roomForm, depth: e.target.value })} />
          </div>
          <div style={{ flex: 1 }}>
            <div className={styles.formHelpText}>{t('heightMeters')}</div>
            <input className={styles.formInput} placeholder={adminText(language, 'roomsTab.height')} type="number" value={roomForm.height} onChange={e => setRoomForm({ ...roomForm, height: e.target.value })} />
          </div>
        </div>

        <div style={{ display: 'flex', gap: '8px', marginTop: '12px' }}>
          <button className={`${styles.btnSmall} ${styles.btnPrimary}`} onClick={onCreateRoom} style={{ flex: 1 }}>
            {editingRoomId ? (adminText(language, 'racksTab.saveChanges')) : `+ ${t('createRoom')}`}
          </button>
          {editingRoomId && (
            <button
              className={styles.btnSmall}
              style={{ flex: 1 }}
              onClick={() => onResetRoomForm()}
              type="button"
            >
              {adminText(language, 'modelsTab.switchToNew')}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
