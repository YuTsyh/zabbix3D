import { useLanguage } from '../../context/LanguageContext';
import { CloseIcon, EditIcon } from '../Icons';
import styles from '../AdminEditor.module.css';
import type { RackFormState } from './adminTypes';

export function capacity(rack: { heightU: number; devices?: { uPosition: number; assetModel?: { heightU: number } }[] }) {
  let used = 0, largest = 0, top = 0;
  const ranges = (rack.devices || []).map(d => [d.uPosition, d.uPosition + (d.assetModel?.heightU || 1) - 1])
    .sort((a, b) => a[0] - b[0]);
  for (const [start, end] of ranges) {
    if (start < 1 || start > rack.heightU) continue;
    largest = Math.max(largest, start - top - 1);
    used += Math.max(0, Math.min(end, rack.heightU) - Math.max(start - 1, top));
    top = Math.max(top, end);
  }
  return { free: rack.heightU - used, largest: Math.max(largest, rack.heightU - top) };
}

function RackCapacity({ rack, zh }: { rack: Parameters<typeof capacity>[0]; zh: boolean }) {
  const { free, largest } = capacity(rack);
  return <div className={styles.listItemMeta}>
    {zh ? '可用 ' : 'Free '}{free}/{rack.heightU}U · {zh ? '最大連續 ' : 'Largest block '}{largest}U
  </div>;
}

export interface RacksLeftProps {
  allRacks: any[];
  editingRackId: string | null;
  onSelectRack: (rack: any) => void;
  onDeleteRack: (id: string) => void;
  onNew: () => void;
}

export function RacksLeft({
  allRacks,
  editingRackId,
  onSelectRack,
  onDeleteRack,
  onNew,
}: RacksLeftProps) {
  const { language } = useLanguage();

  return (
    <div>
      <div className={styles.listHeaderRow}>
        <div className={styles.sectionTitle} style={{ margin: 0 }}>{language === 'zh' ? '現有機櫃列表' : 'Existing Racks'}</div>
        <button type="button" className={`${styles.btnSmall} ${styles.btnPrimary}`} onClick={onNew}>
          + {language === 'zh' ? '新增' : 'New'}
        </button>
      </div>
      {allRacks.map((rack: any) => (
        <div
          key={rack.id}
          className={styles.listItem}
          style={{
            cursor: 'pointer',
            borderColor: editingRackId === rack.id ? 'var(--color-neon)' : undefined,
            background: editingRackId === rack.id ? 'rgba(0, 240, 255, 0.08)' : undefined
          }}
          onClick={() => onSelectRack(rack)}
          title={language === 'zh' ? '點擊編輯此機櫃' : 'Click to edit this rack'}
        >
          <div>
            <div className={styles.listItemName}>
              {rack.name}
            </div>
            <div className={styles.listItemMeta}>{rack.roomName} · {(rack.devices || []).length} {language === 'zh' ? '設備' : 'devices'}</div>
            <RackCapacity rack={rack} zh={language === 'zh'} />
          </div>
          <div className={styles.listActions} style={{ display: 'flex', gap: '4px' }}>
            <button type="button" className={styles.btnSmall} title={language === 'zh' ? '編輯' : 'Edit'}
              onClick={e => { e.stopPropagation(); onSelectRack(rack); }}>
              <EditIcon size={14} />
            </button>
            <button type="button" title={language === 'zh' ? '刪除' : 'Delete'}
              className={`${styles.btnSmall} ${styles.btnDanger}`}
              onClick={(e) => { e.stopPropagation(); onDeleteRack(rack.id); }}
            >
              <CloseIcon size={14} />
            </button>
          </div>
        </div>
      ))}
    </div>
  );
}

export interface RacksRightProps {
  rooms: any[];
  rackForm: RackFormState;
  setRackForm: (form: RackFormState) => void;
  editingRackId: string | null;
  onCreateRack: () => void;
  onResetRackForm: () => void;
}

export function RacksRight({
  rooms,
  rackForm,
  setRackForm,
  editingRackId,
  onCreateRack,
  onResetRackForm,
}: RacksRightProps) {
  const { t, language } = useLanguage();

  return (
    <div>
      <div id="rackFormAnchor" className={styles.sectionTitle}>
        {editingRackId ? (language === 'zh' ? '編輯機櫃設定' : 'Edit Rack Settings') : t('createRack')}
      </div>
      <div className={styles.formGroup}>
        <div className={styles.formHelpText}>
          <strong>{language === 'zh' ? '所屬機房' : 'Target Room'}</strong>: {language === 'zh' ? '此機櫃應放置在哪個機房中。' : 'Which room should house this rack.'}
        </div>
        <select className={styles.formSelect} value={rackForm.roomId} onChange={e => setRackForm({ ...rackForm, roomId: e.target.value })}>
          <option value="">{language === 'zh' ? '選擇所屬機房' : 'Select Room'}</option>
          {rooms.map(r => <option key={r.id} value={r.id}>{r.name}</option>)}
        </select>

        <div className={styles.formHelpText}>
          <strong>{t('rackName')}</strong>: {language === 'zh' ? '機櫃結構的標籤。' : 'Label of the rack structure.'}
        </div>
        <input className={styles.formInput} placeholder={language === 'zh' ? '機櫃名稱 (例如: 範例櫃 1)' : 'Rack Name (e.g. Sample Bay 1)'} value={rackForm.name} onChange={e => setRackForm({ ...rackForm, name: e.target.value })} />

        <div className={styles.formRow} style={{ marginTop: '8px' }}>
          <div style={{ flex: 1 }}>
            <div className={styles.formHelpText}>{language === 'zh' ? 'X 座標 (從機房左側起算米數)' : 'X Grid offset (meters from left)'}</div>
            <input className={styles.formInput} placeholder="X Coordinate" type="number" step="0.1" value={rackForm.x} onChange={e => setRackForm({ ...rackForm, x: e.target.value })} />
          </div>
          <div style={{ flex: 1 }}>
            <div className={styles.formHelpText}>{language === 'zh' ? 'Y 座標 (從機房下方起算米數)' : 'Y Grid offset (meters from bottom)'}</div>
            <input className={styles.formInput} placeholder="Y Coordinate" type="number" step="0.1" value={rackForm.y} onChange={e => setRackForm({ ...rackForm, y: e.target.value })} />
          </div>
        </div>

        <div className={styles.formRow} style={{ marginTop: '8px' }}>
          <div style={{ flex: 1 }}>
            <div className={styles.formHelpText}>{language === 'zh' ? '機櫃總容量 (U 單位)' : 'Rack height capacity (U units)'}</div>
            <input className={styles.formInput} placeholder="Rack Height" type="number" value={rackForm.heightU} onChange={e => setRackForm({ ...rackForm, heightU: e.target.value })} />
          </div>
          <div style={{ flex: 1 }}>
            <div className={styles.formHelpText}>{language === 'zh' ? '機櫃面向旋轉角度' : 'Orientation angle'}</div>
            <select className={styles.formSelect} value={rackForm.rotation} onChange={e => setRackForm({ ...rackForm, rotation: e.target.value })}>
              <option value="0">{language === 'zh' ? '0° (面向前)' : '0° (Face front)'}</option>
              <option value="90">{language === 'zh' ? '90° (面向右)' : '90° (Face right)'}</option>
              <option value="180">{language === 'zh' ? '180° (面向後)' : '180° (Face back)'}</option>
              <option value="270">{language === 'zh' ? '270° (面向左)' : '270° (Face left)'}</option>
            </select>
          </div>
        </div>

        <div style={{ display: 'flex', gap: '8px', marginTop: '12px' }}>
          <button className={`${styles.btnSmall} ${styles.btnPrimary}`} onClick={onCreateRack} style={{ flex: 1 }}>
            {editingRackId ? (language === 'zh' ? '儲存變更' : 'Save Changes') : `+ ${t('createRack')}`}
          </button>
          {editingRackId && (
            <button
              className={styles.btnSmall}
              style={{ flex: 1 }}
              onClick={() => onResetRackForm()}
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
