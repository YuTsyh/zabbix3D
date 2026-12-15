import { hasDuplexFace } from '../../lib/devicePorts';
import type { Dispatch, SetStateAction } from 'react';
import { useLanguage } from '../../context/LanguageContext';
import type { PortFace, PortLayoutConfig } from '../../utils';
import { CloseIcon, EditIcon } from '../Icons';
import styles from '../AdminEditor.module.css';
import type { ModelFormState } from './adminTypes';

export interface ModelsLeftProps {
  assetModels: any[];
  onStartEditModel: (model: any) => void;
  onDeleteModel: (id: string) => void;
  onNew: () => void;
}

export function ModelsLeft({
  assetModels,
  onStartEditModel,
  onDeleteModel,
  onNew,
}: ModelsLeftProps) {
  const { language } = useLanguage();

  return (
    <div data-tour="admin-models-list">
      <div className={styles.listHeaderRow}>
        <div className={styles.sectionTitle} style={{ margin: 0 }}>{language === 'zh' ? '現有型號列表' : 'Existing Models'}</div>
        <button type="button" className={`${styles.btnSmall} ${styles.btnPrimary}`} onClick={onNew}>
          + {language === 'zh' ? '新增' : 'New'}
        </button>
      </div>
      <div style={{ maxHeight: 'min(55vh, 480px)', overflowY: 'auto', border: '1px solid var(--border-glass)', borderRadius: '4px', padding: '4px', background: 'rgba(0,0,0,0.2)' }}>
        {assetModels.map(m => (
          <div key={m.id} className={styles.listItem}>
            <div style={{ flex: 1, cursor: 'pointer' }} onClick={() => onStartEditModel(m)}>
              <div className={styles.listItemName}>{m.name}</div>
              <div className={styles.listItemMeta}>
                {m.type} | {m.heightU}U | {m.width}x{m.depth}x{m.height}m | {language === 'zh' ? '接口' : 'Ports'}: In:{m.powerInputs}/Out:{m.powerOutlets}/Net:{m.networkPorts}
              </div>
            </div>
            <div className={styles.listActions}>
              <button className={`${styles.btnSmall} ${styles.btnPrimary}`} style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', minWidth: 'auto', padding: '4px 6px' }} onClick={() => onStartEditModel(m)}>
                <EditIcon size={10} />
              </button>
              <button className={`${styles.btnSmall} ${styles.btnDanger}`} style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', minWidth: 'auto', padding: '4px 6px' }} onClick={() => onDeleteModel(m.id)}>
                <CloseIcon size={10} />
              </button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

export interface ModelsRightProps {
  modelForm: ModelFormState;
  setModelForm: Dispatch<SetStateAction<ModelFormState>>;
  editingModelId: string | null;
  onCreateModel: () => void;
  onResetModelForm: () => void;
}

export function ModelsRight({
  modelForm,
  setModelForm,
  editingModelId,
  onCreateModel,
  onResetModelForm,
}: ModelsRightProps) {
  const { t, language } = useLanguage();

  const updatePortLayoutGroup = (
    group: keyof PortLayoutConfig,
    patch: Partial<{ face: PortFace; rows: number; cols?: number }>
  ) => {
    setModelForm(prev => {
      const nextGroup = { ...prev.portLayout[group], ...patch };
      // Empty/invalid cols → drop so layout falls back to ceil(count/rows)
      if (patch.cols !== undefined && (!patch.cols || patch.cols < 1)) {
        const { cols: _drop, ...rest } = nextGroup as any;
        return {
          ...prev,
          portLayout: { ...prev.portLayout, [group]: rest }
        };
      }
      return {
        ...prev,
        portLayout: {
          ...prev.portLayout,
          [group]: nextGroup
        }
      };
    });
  };

  const faceOptions: { value: PortFace; label: string }[] = [
    { value: 'front', label: language === 'zh' ? '前方 (Front)' : 'Front' },
    { value: 'rear', label: language === 'zh' ? '後方 (Rear)' : 'Rear' },
    { value: 'left', label: language === 'zh' ? '左側 (Left)' : 'Left' },
    { value: 'right', label: language === 'zh' ? '右側 (Right)' : 'Right' },
  ];

  return (
    <div data-tour="admin-models-form">
      <div id="modelFormAnchor" className={styles.sectionTitle}>
        {editingModelId ? (language === 'zh' ? '編輯型號' : 'Edit Model') : t('createModel')}
      </div>
      <div className={styles.formGroup}>
        <div className={styles.formHelpText}>
          <strong>{t('modelName')}</strong>: {language === 'zh' ? '設備廠牌與型號名稱。' : 'Brand or model name.'}
        </div>
        <input className={styles.formInput} placeholder={language === 'zh' ? '型號名稱 (例如: Compute 2U)' : 'Model Name (e.g. Compute 2U)'} value={modelForm.name} onChange={e => setModelForm({ ...modelForm, name: e.target.value })} />

        <div style={{ display: 'flex', gap: '8px', flexFlow: 'row wrap', marginTop: '8px' }}>
          <div style={{ flex: 1.5 }}>
            <div className={styles.formHelpText}>{language === 'zh' ? '型號類別' : 'Model Category'}</div>
            <select className={styles.formSelect} value={modelForm.type} onChange={e => setModelForm({ ...modelForm, type: e.target.value })}>
              <option value="SERVER">SERVER</option>
              <option value="SWITCH">SWITCH</option>
              <option value="ROUTER">ROUTER</option>
              <option value="UPS">UPS</option>
              <option value="PDU">PDU / {t('outletStrips')}</option>
              <option value="OTHER">{language === 'zh' ? '其它' : 'OTHER'}</option>
            </select>
          </div>
          <div style={{ flex: 1 }}>
            <div className={styles.formHelpText}>{language === 'zh' ? '高度尺寸 (U)' : 'Height size (U)'}</div>
            <input className={styles.formInput} placeholder="Height Units" type="number" min="1" value={modelForm.heightU} onChange={e => setModelForm({ ...modelForm, heightU: e.target.value })} />
          </div>
        </div>

        <div style={{ display: 'flex', gap: '8px', flexFlow: 'row wrap', marginTop: '8px' }}>
          <div style={{ flex: 1 }}>
            <div className={styles.formHelpText}>{language === 'zh' ? '預設寬度 (米)' : 'Default Width (m)'}</div>
            <input className={styles.formInput} type="number" step="0.01" min="0.01" value={modelForm.width} onChange={e => setModelForm({ ...modelForm, width: e.target.value })} />
          </div>
          <div style={{ flex: 1 }}>
            <div className={styles.formHelpText}>{language === 'zh' ? '預設深度 (米)' : 'Default Depth (m)'}</div>
            <input className={styles.formInput} type="number" step="0.01" min="0.01" value={modelForm.depth} onChange={e => setModelForm({ ...modelForm, depth: e.target.value })} />
          </div>
          <div style={{ flex: 1 }}>
            <div className={styles.formHelpText}>{language === 'zh' ? '預設高度 (米)' : 'Default Height (m)'}</div>
            <input className={styles.formInput} type="number" step="0.01" min="0.01" value={modelForm.height} onChange={e => setModelForm({ ...modelForm, height: e.target.value })} />
          </div>
        </div>

        <div style={{ display: 'flex', gap: '8px', flexFlow: 'row wrap', marginTop: '8px' }}>
          <div style={{ flex: 1 }}>
            <div className={styles.formHelpText}>{language === 'zh' ? '電源輸入' : 'Power Inputs'}</div>
            <input className={styles.formInput} type="number" min="0" value={modelForm.powerInputs} onChange={e => setModelForm({ ...modelForm, powerInputs: e.target.value })} />
          </div>
          <div style={{ flex: 1 }}>
            <div className={styles.formHelpText}>{language === 'zh' ? '電源輸出' : 'Power Outlets'}</div>
            <input className={styles.formInput} type="number" min="0" value={modelForm.powerOutlets} onChange={e => setModelForm({ ...modelForm, powerOutlets: e.target.value })} />
          </div>
          <div style={{ flex: 1 }}>
            <div className={styles.formHelpText}>{language === 'zh' ? '網路埠口' : 'Network Ports'}</div>
            <input className={styles.formInput} type="number" min="0" data-tour="model-network" value={modelForm.networkPorts} onChange={e => setModelForm({ ...modelForm, networkPorts: e.target.value })} />
          </div>
        </div>

        <div data-tour="admin-models-ports">
        <div className={styles.sectionTitle} style={{ marginTop: '16px' }}>
          {language === 'zh' ? '埠口 3D 排版與面向' : 'Port 3D Layout & Facing'}
        </div>
        <div className={styles.formHelpText} style={{ marginBottom: '8px' }}>
          {language === 'zh'
            ? '面向 = 孔在哪一面；排數 × 每排孔數 = 面板網格（例：2 排 × 6 孔 = 2×6）。同類埠口會排在一起。'
            : 'Face = which side; Rows × Cols = panel grid (e.g. 2×6). Same-kind ports stay grouped.'}
        </div>
        {([
          { key: 'powerInputs' as const, labelZh: '電源輸入', labelEn: 'Power In', count: modelForm.powerInputs },
          { key: 'powerOutlets' as const, labelZh: '電源輸出', labelEn: 'Outlets', count: modelForm.powerOutlets },
          { key: 'networkPorts' as const, labelZh: '網路埠', labelEn: 'Network', count: modelForm.networkPorts },
        ]).map(group => {
          const duplex = group.key === 'powerOutlets' && hasDuplexFace({
            type: modelForm.type, glbPath: null, portLayout: JSON.stringify(modelForm.portLayout),
            powerInputs: Number(modelForm.powerInputs), powerOutlets: Number(modelForm.powerOutlets),
            networkPorts: Number(modelForm.networkPorts),
          });
          const rows = modelForm.portLayout[group.key].rows || 1;
          const cols = modelForm.portLayout[group.key].cols;
          const count = parseInt(String(group.count || '0'), 10) || 0;
          const effCols = cols && cols > 0 ? cols : (rows > 0 ? Math.ceil(Math.max(count, 1) / rows) : count);
          return (
            <div key={group.key} style={{ marginBottom: '12px', paddingBottom: '8px', borderBottom: '1px dashed rgba(255,255,255,0.06)' }}>
              <div className={styles.formHelpText} style={{ marginBottom: '4px', fontWeight: 600 }}>
                {language === 'zh' ? group.labelZh : group.labelEn}
                {duplex ? (language === 'zh' ? '（雙聯插座，6 組 × 2 孔）' : ' (6 duplex outlets)') : count > 0 ? ` (${count} → ${rows}×${effCols})` : ''}
              </div>
              <div className={styles.formRow}>
                <div className={styles.formField}>
                  <div className={styles.formHelpText}>{language === 'zh' ? '面向' : 'Face'}</div>
                  <select
                    className={styles.formSelect}
                    value={modelForm.portLayout[group.key].face}
                    onChange={e => updatePortLayoutGroup(group.key, { face: e.target.value as PortFace })}
                  >
                    {faceOptions.map(o => (
                      <option key={o.value} value={o.value}>{o.label}</option>
                    ))}
                  </select>
                </div>
                <div className={styles.formField}>
                  <div className={styles.formHelpText}>{language === 'zh' ? '排數 (高)' : 'Rows'}</div>
                  <input
                    className={styles.formInput}
                    type="number"
                    min={1}
                    max={48}
                    value={rows}
                    onChange={e => updatePortLayoutGroup(group.key, { rows: parseInt(e.target.value || '1', 10) })}
                  />
                </div>
              </div>
              <div className={styles.formRow} style={{ marginTop: '4px' }}>
                <div className={styles.formField}>
                  <div className={styles.formHelpText}>{language === 'zh' ? '每排孔數 (寬)' : 'Cols / per row'}</div>
                  <input
                    className={styles.formInput}
                    type="number"
                    min={0}
                    max={48}
                    placeholder={language === 'zh' ? '自動' : 'auto'}
                    value={cols ?? ''}
                    onChange={e => {
                      const v = e.target.value.trim();
                      if (!v) {
                        updatePortLayoutGroup(group.key, { cols: undefined as any });
                      } else {
                        updatePortLayoutGroup(group.key, { cols: parseInt(v, 10) });
                      }
                    }}
                  />
                </div>
                <div className={styles.formField} style={{ justifyContent: 'flex-end' }}>
                  <div className={styles.formHelpText} style={{ opacity: 0.75 }}>
                    {duplex ? (language === 'zh' ? '左右兩孔一組，由左至右編號 1–12。' : 'Six side-by-side pairs, numbered 1–12 from left to right.') : language === 'zh'
                      ? (cols ? `固定 ${rows}×${cols}` : `自動 ${rows} 排`)
                      : (cols ? `Fixed ${rows}×${cols}` : `Auto ${rows} row(s)`)}
                  </div>
                </div>
              </div>
            </div>
          );
        })}
        </div>

        <div style={{ display: 'flex', gap: '8px', marginTop: '12px' }}>
          <button className={`${styles.btnSmall} ${styles.btnPrimary}`} data-tour="model-submit" onClick={onCreateModel} style={{ flex: 1 }}>
            {editingModelId ? (language === 'zh' ? '儲存型號' : 'Save Model') : `+ ${language === 'zh' ? '新增型號' : 'Add Model'}`}
          </button>
          {editingModelId && (
            <button
              className={styles.btnSmall}
              onClick={() => onResetModelForm()}
              style={{ flex: 1 }}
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
