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
        <div className={styles.sectionTitle} style={{ margin: 0 }}>{language === 'zh' ? '現有機房區域' : 'Existing Rooms'}</div>
        <button type="button" className={`${styles.btnSmall} ${styles.btnPrimary}`} onClick={onNew}>
          + {language === 'zh' ? '新增' : 'New'}
        </button>
      </div>
      <div className={styles.formHelpText} style={{ marginBottom: '8px' }}>
        {language === 'zh' ? '點列表切換 3D 機房；按編輯按鈕修改設定。' : 'Click row to switch 3D room; use Edit to change settings.'}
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
          title={language === 'zh' ? '切換到此機房' : 'Switch to this room'}
        >
          <div>
            <div className={styles.listItemName}>{room.name}</div>
            <div className={styles.listItemMeta}>{room.width}m × {room.depth}m × {room.height}m | {(room.racks || []).length} {language === 'zh' ? '個機櫃' : 'racks'}</div>
          </div>
          <div className={styles.listActions} style={{ display: 'flex', gap: '4px' }}>
            <button
              className={styles.btnSmall}
              onClick={(e) => { e.stopPropagation(); onStartEditRoom(room); }}
              style={{ display: 'flex', alignItems: 'center', justifyContent: 'center' }}
              type="button"
              title={language === 'zh' ? '編輯' : 'Edit'}
            >
              <EditIcon size={12} />
            </button>
            <button
              className={`${styles.btnSmall} ${styles.btnDanger}`}
              onClick={(e) => { e.stopPropagation(); onDeleteRoom(room.id); }}
              style={{ display: 'flex', alignItems: 'center', justifyContent: 'center' }}
              type="button"
              title={language === 'zh' ? '刪除' : 'Delete'}
            >
              <CloseIcon size={10} />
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
        {editingRoomId ? (language === 'zh' ? '編輯機房設定' : 'Edit Room Settings') : t('createRoom')}
      </div>
      <div className={styles.formGroup}>
        <div className={styles.formHelpText}>
          <strong>{t('roomName')}</strong>: {language === 'zh' ? '機房地板的顯示標籤名稱。' : 'Display label of the datacenter floor.'}
        </div>
        <input className={styles.formInput} placeholder={language === 'zh' ? '機房名稱 (例如: 主伺服器機房)' : 'Room Name (e.g. Primary Server Room)'} value={roomForm.name} onChange={e => setRoomForm({ ...roomForm, name: e.target.value })} />

        <div className={styles.formRow} style={{ marginTop: '8px' }}>
          <div style={{ flex: 1 }}>
            <div className={styles.formHelpText}>{t('widthMeters')}</div>
            <input className={styles.formInput} placeholder={language === 'zh' ? '寬度' : 'Width'} type="number" value={roomForm.width} onChange={e => setRoomForm({ ...roomForm, width: e.target.value })} />
          </div>
          <div style={{ flex: 1 }}>
            <div className={styles.formHelpText}>{t('depthMeters')}</div>
            <input className={styles.formInput} placeholder={language === 'zh' ? '深度' : 'Depth'} type="number" value={roomForm.depth} onChange={e => setRoomForm({ ...roomForm, depth: e.target.value })} />
          </div>
          <div style={{ flex: 1 }}>
            <div className={styles.formHelpText}>{t('heightMeters')}</div>
            <input className={styles.formInput} placeholder={language === 'zh' ? '高度' : 'Height'} type="number" value={roomForm.height} onChange={e => setRoomForm({ ...roomForm, height: e.target.value })} />
          </div>
        </div>

        <div style={{ display: 'flex', gap: '8px', marginTop: '12px' }}>
          <button className={`${styles.btnSmall} ${styles.btnPrimary}`} onClick={onCreateRoom} style={{ flex: 1 }}>
            {editingRoomId ? (language === 'zh' ? '儲存變更' : 'Save Changes') : `+ ${t('createRoom')}`}
          </button>
          {editingRoomId && (
            <button
              className={styles.btnSmall}
              style={{ flex: 1 }}
              onClick={() => onResetRoomForm()}
              type="button"
            >
              {language === 'zh' ? '改為新增' : 'Switch to New'}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
