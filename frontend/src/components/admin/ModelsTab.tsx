import { adminText } from '../../i18n/admin';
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
        <div className={styles.sectionTitle} style={{ margin: 0 }}>{adminText(language, 'modelsTab.existingModels')}</div>
        <button type="button" className={`${styles.btnSmall} ${styles.btnPrimary}`} onClick={onNew}>
          + {adminText(language, 'devicesLeft.new')}
        </button>
      </div>
      <div>
        {assetModels.map(m => (
          <div key={m.id} className={styles.listItem}>
            <div style={{ flex: 1, cursor: 'pointer' }} onClick={() => onStartEditModel(m)}>
              <div className={styles.listItemName}>{m.name}</div>
              <div className={styles.listItemMeta}>
                {m.type} | {m.heightU}U | {m.width}x{m.depth}x{m.height}m | {adminText(language, 'modelsTab.ports')}: In:{m.powerInputs}/Out:{m.powerOutlets}/Net:{m.networkPorts}
              </div>
            </div>
            <div className={styles.listActions}>
              <button title={adminText(language, 'devicesLeft.edit')} className={styles.btnSmall} onClick={() => onStartEditModel(m)}>
                <EditIcon size={14} />
              </button>
              <button className={`${styles.btnSmall} ${styles.btnDanger}`} title={adminText(language, 'devicesLeft.delete')} onClick={() => onDeleteModel(m.id)}>
                <CloseIcon size={14} />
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
    { value: 'front', label: adminText(language, 'modelsTab.front') },
    { value: 'rear', label: adminText(language, 'modelsTab.rear') },
    { value: 'left', label: adminText(language, 'modelsTab.left') },
    { value: 'right', label: adminText(language, 'modelsTab.right') },
  ];

  return (
    <div data-tour="admin-models-form">
      <div id="modelFormAnchor" className={styles.sectionTitle}>
        {editingModelId ? (adminText(language, 'modelsTab.editModel')) : t('createModel')}
      </div>
      <div className={styles.formGroup}>
        <div className={styles.formHelpText}>
          <strong>{t('modelName')}</strong>: {adminText(language, 'modelsTab.brandOrModelName')}
        </div>
        <input className={styles.formInput} placeholder={adminText(language, 'modelsTab.modelNameEGCompute2u')} value={modelForm.name} onChange={e => setModelForm({ ...modelForm, name: e.target.value })} />

        <div className={styles.formRow} style={{ marginTop: '8px' }}>
          <div style={{ flex: 1.5 }}>
            <div className={styles.formHelpText}>{adminText(language, 'modelsTab.modelCategory')}</div>
            <select className={styles.formSelect} value={modelForm.type} onChange={e => setModelForm({ ...modelForm, type: e.target.value })}>
              <option value="SERVER">{adminText(language, 'model.server')}</option>
              <option value="SWITCH">{adminText(language, 'model.switch')}</option>
              <option value="ROUTER">{adminText(language, 'model.router')}</option>
              <option value="UPS">UPS</option>
              <option value="PDU">PDU / {t('outletStrips')}</option>
              <option value="OTHER">{adminText(language, 'modelsTab.other')}</option>
            </select>
          </div>
          <div style={{ flex: 1 }}>
            <div className={styles.formHelpText}>{adminText(language, 'modelsTab.heightSizeU')}</div>
            <input className={styles.formInput} placeholder={adminText(language, 'model.height')} type="number" min="1" value={modelForm.heightU} onChange={e => setModelForm({ ...modelForm, heightU: e.target.value })} />
          </div>
        </div>

        <div className={styles.formRow} style={{ marginTop: '8px' }}>
          <div style={{ flex: 1 }}>
            <div className={styles.formHelpText}>{adminText(language, 'modelsTab.defaultWidthM')}</div>
            <input className={styles.formInput} type="number" step="0.01" min="0.01" value={modelForm.width} onChange={e => setModelForm({ ...modelForm, width: e.target.value })} />
          </div>
          <div style={{ flex: 1 }}>
            <div className={styles.formHelpText}>{adminText(language, 'modelsTab.defaultDepthM')}</div>
            <input className={styles.formInput} type="number" step="0.01" min="0.01" value={modelForm.depth} onChange={e => setModelForm({ ...modelForm, depth: e.target.value })} />
          </div>
          <div style={{ flex: 1 }}>
            <div className={styles.formHelpText}>{adminText(language, 'modelsTab.defaultHeightM')}</div>
            <input className={styles.formInput} type="number" step="0.01" min="0.01" value={modelForm.height} onChange={e => setModelForm({ ...modelForm, height: e.target.value })} />
          </div>
        </div>

        <div className={styles.formRow} style={{ marginTop: '8px' }}>
          <div style={{ flex: 1 }}>
            <div className={styles.formHelpText}>{adminText(language, 'modelsTab.powerInputs')}</div>
            <input className={styles.formInput} type="number" min="0" value={modelForm.powerInputs} onChange={e => setModelForm({ ...modelForm, powerInputs: e.target.value })} />
          </div>
          <div style={{ flex: 1 }}>
            <div className={styles.formHelpText}>{adminText(language, 'modelsTab.powerOutlets')}</div>
            <input className={styles.formInput} type="number" min="0" value={modelForm.powerOutlets} onChange={e => setModelForm({ ...modelForm, powerOutlets: e.target.value })} />
          </div>
          <div style={{ flex: 1 }}>
            <div className={styles.formHelpText}>{adminText(language, 'modelsTab.networkPorts')}</div>
            <input className={styles.formInput} type="number" min="0" data-tour="model-network" value={modelForm.networkPorts} onChange={e => setModelForm({ ...modelForm, networkPorts: e.target.value })} />
          </div>
        </div>

        <div data-tour="admin-models-ports">
        <div className={styles.sectionTitle} style={{ marginTop: '16px' }}>
          {adminText(language, 'modelsTab.port3dLayoutFacing')}
        </div>
        <div className={styles.formHelpText} style={{ marginBottom: '8px' }}>
          {adminText(language, 'modelsTab.faceWhichSideRowsColsPanelGrid')}
        </div>
        {([
          { key: 'powerInputs' as const, count: modelForm.powerInputs },
          { key: 'powerOutlets' as const, count: modelForm.powerOutlets },
          { key: 'networkPorts' as const, count: modelForm.networkPorts },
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
                {adminText(language, `port.${group.key}`)}
                {duplex ? (adminText(language, 'modelsTab.6DuplexOutlets')) : count > 0 ? ` (${count} → ${rows}×${effCols})` : ''}
              </div>
              <div className={styles.formRow}>
                <div className={styles.formField}>
                  <div className={styles.formHelpText}>{adminText(language, 'modelsTab.face')}</div>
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
                  <div className={styles.formHelpText}>{adminText(language, 'modelsTab.rows')}</div>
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
                  <div className={styles.formHelpText}>{adminText(language, 'modelsTab.colsPerRow')}</div>
                  <input
                    className={styles.formInput}
                    type="number"
                    min={0}
                    max={48}
                    placeholder={adminText(language, 'modelsTab.auto')}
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
                    {duplex ? (adminText(language, 'modelsTab.sixSideBySidePairsNumbered1')) : cols
                      ? adminText(language, 'model.fixed', { rows, cols })
                      : adminText(language, 'model.auto', { count: Number(rows) })}
                  </div>
                </div>
              </div>
            </div>
          );
        })}
        </div>

        <div style={{ display: 'flex', gap: '8px', marginTop: '12px' }}>
          <button className={`${styles.btnSmall} ${styles.btnPrimary}`} data-tour="model-submit" onClick={onCreateModel} style={{ flex: 1 }}>
            {editingModelId ? (adminText(language, 'modelsTab.saveModel')) : `+ ${adminText(language, 'modelsTab.addModel')}`}
          </button>
          {editingModelId && (
            <button
              className={styles.btnSmall}
              onClick={() => onResetModelForm()}
              style={{ flex: 1 }}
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
