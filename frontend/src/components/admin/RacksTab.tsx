import { adminText } from '../../i18n/admin';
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
    {adminText(zh, 'racksTab.free')}{free}/{rack.heightU}U · {adminText(zh, 'racksTab.largestBlock')}{largest}U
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
        <div className={styles.sectionTitle} style={{ margin: 0 }}>{adminText(language, 'racksTab.existingRacks')}</div>
        <button type="button" className={`${styles.btnSmall} ${styles.btnPrimary}`} onClick={onNew}>
          + {adminText(language, 'devicesLeft.new')}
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
          title={adminText(language, 'racksTab.clickToEditThisRack')}
        >
          <div>
            <div className={styles.listItemName}>
              {rack.name}
            </div>
            <div className={styles.listItemMeta}>{rack.roomName} · {(rack.devices || []).length} {adminText(language, 'racksTab.devices')}</div>
            <RackCapacity rack={rack} zh={language === 'zh'} />
          </div>
          <div className={styles.listActions} style={{ display: 'flex', gap: '4px' }}>
            <button type="button" className={styles.btnSmall} title={adminText(language, 'devicesLeft.edit')}
              onClick={e => { e.stopPropagation(); onSelectRack(rack); }}>
              <EditIcon size={14} />
            </button>
            <button type="button" title={adminText(language, 'devicesLeft.delete')}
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
        {editingRackId ? (adminText(language, 'racksTab.editRackSettings')) : t('createRack')}
      </div>
      <div className={styles.formGroup}>
        <div className={styles.formHelpText}>
          <strong>{adminText(language, 'racksTab.targetRoom')}</strong>: {adminText(language, 'racksTab.whichRoomShouldHouseThisRack')}
        </div>
        <select className={styles.formSelect} value={rackForm.roomId} onChange={e => setRackForm({ ...rackForm, roomId: e.target.value })}>
          <option value="">{adminText(language, 'racksTab.selectRoom')}</option>
          {rooms.map(r => <option key={r.id} value={r.id}>{r.name}</option>)}
        </select>

        <div className={styles.formHelpText}>
          <strong>{t('rackName')}</strong>: {adminText(language, 'racksTab.labelOfTheRackStructure')}
        </div>
        <input className={styles.formInput} placeholder={adminText(language, 'racksTab.rackNameEGSampleBay1')} value={rackForm.name} onChange={e => setRackForm({ ...rackForm, name: e.target.value })} />

        <div className={styles.formRow} style={{ marginTop: '8px' }}>
          <div style={{ flex: 1 }}>
            <div className={styles.formHelpText}>{adminText(language, 'racksTab.xGridOffsetMetersFromLeft')}</div>
            <input className={styles.formInput} placeholder={adminText(language, 'racksTab.x')} type="number" step="0.1" value={rackForm.x} onChange={e => setRackForm({ ...rackForm, x: e.target.value })} />
          </div>
          <div style={{ flex: 1 }}>
            <div className={styles.formHelpText}>{adminText(language, 'racksTab.yGridOffsetMetersFromBottom')}</div>
            <input className={styles.formInput} placeholder={adminText(language, 'racksTab.y')} type="number" step="0.1" value={rackForm.y} onChange={e => setRackForm({ ...rackForm, y: e.target.value })} />
          </div>
        </div>

        <div className={styles.formRow} style={{ marginTop: '8px' }}>
          <div style={{ flex: 1 }}>
            <div className={styles.formHelpText}>{adminText(language, 'racksTab.rackHeightCapacityUUnits')}</div>
            <input className={styles.formInput} placeholder={adminText(language, 'racksTab.height')} type="number" value={rackForm.heightU} onChange={e => setRackForm({ ...rackForm, heightU: e.target.value })} />
          </div>
          <div style={{ flex: 1 }}>
            <div className={styles.formHelpText}>{adminText(language, 'racksTab.orientationAngle')}</div>
            <select className={styles.formSelect} value={rackForm.rotation} onChange={e => setRackForm({ ...rackForm, rotation: e.target.value })}>
              <option value="0">{adminText(language, 'racksTab.0FaceFront')}</option>
              <option value="90">{adminText(language, 'racksTab.90FaceRight')}</option>
              <option value="180">{adminText(language, 'racksTab.180FaceBack')}</option>
              <option value="270">{adminText(language, 'racksTab.270FaceLeft')}</option>
            </select>
          </div>
        </div>

        <div style={{ display: 'flex', gap: '8px', marginTop: '12px' }}>
          <button className={`${styles.btnSmall} ${styles.btnPrimary}`} onClick={onCreateRack} style={{ flex: 1 }}>
            {editingRackId ? (adminText(language, 'racksTab.saveChanges')) : `+ ${t('createRack')}`}
          </button>
          {editingRackId && (
            <button
              className={styles.btnSmall}
              style={{ flex: 1 }}
              onClick={() => onResetRackForm()}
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
