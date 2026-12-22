import { adminText } from '../../i18n/admin';
import { commonText } from '../../i18n/common';
import type { Dispatch, SetStateAction } from 'react';
import { useLanguage } from '../../context/LanguageContext';
import { splitHostIds } from '../../utils/hostIds';
import styles from '../AdminEditor.module.css';
import type { DeviceFormState } from './adminTypes';

export interface DevicesRightProps {
  rooms: any[];
  allRacks: any[];
  assetModels: any[];
  deviceForm: DeviceFormState;
  setDeviceForm: Dispatch<SetStateAction<DeviceFormState>>;
  selectedRackId: string;
  setSelectedRackId: (id: string) => void;
  editingDeviceId: string | null;
  zabbixHosts: any[];
  fetchZabbixHosts: () => void;
  setBindSelectedIds: (ids: string[]) => void;
  setBindSearch: (value: string) => void;
  setShowBindModal: (show: boolean) => void;
  onCreateDevice: () => void;
  onClearDeviceFocus: () => void;
}

export function DevicesRight({
  rooms,
  allRacks,
  assetModels,
  deviceForm,
  setDeviceForm,
  selectedRackId,
  setSelectedRackId,
  editingDeviceId,
  zabbixHosts,
  fetchZabbixHosts,
  setBindSelectedIds,
  setBindSearch,
  setShowBindModal,
  onCreateDevice,
  onClearDeviceFocus,
}: DevicesRightProps) {
  const { t, language } = useLanguage();
  const rack = allRacks.find(r => r.id === (deviceForm.rackId || selectedRackId));
  const model = assetModels.find(m => m.id === deviceForm.assetModelId);
  const lastSlot = rack ? rack.heightU - (model?.heightU ?? 1) + 1 : undefined;

  return (
    <div>
      <div id="deviceFormAnchor" className={styles.formModeHeader}>
        <span className={styles.sectionTitle} style={{ margin: 0 }}>
          {editingDeviceId ? t('editDevice') : t('createDevice')}
        </span>
        <span className={editingDeviceId ? styles.modeBadgeEdit : styles.modeBadgeCreate}>
          {editingDeviceId
            ? (adminText(language, 'devicesRight.editing'))
            : (adminText(language, 'devicesRight.createMode'))}
        </span>
      </div>
      <div className={styles.formGroup}>
        <div className={styles.formHelpText}>
          <strong>{adminText(language, 'devicesRight.model')}</strong>: {adminText(language, 'devicesRight.setsSizeAndType')}
        </div>
        <select
          className={styles.formSelect}
          value={deviceForm.assetModelId}
          onChange={e => {
            const nextModelId = e.target.value;
            // Switching model: clear per-device size overrides so new model dims apply in 3D
            setDeviceForm({
              ...deviceForm,
              assetModelId: nextModelId,
              width: '',
              depth: '',
              height: '',
            });
          }}
        >
          <option value="">{t('selectModel')}</option>
          {assetModels.map(m => <option key={m.id} value={m.id}>{m.name} ({m.heightU}U, {m.type})</option>)}
        </select>

        <div className={styles.formHelpText} style={{ marginTop: '8px' }}>
          <strong>{t('deviceName')}</strong>: {adminText(language, 'devicesRight.shownInThe3dView')}
        </div>
        <input className={styles.formInput} placeholder={adminText(language, 'devicesRight.eGDbServer01')} value={deviceForm.name} onChange={e => setDeviceForm({ ...deviceForm, name: e.target.value })} />

        <div className={styles.formHelpText} style={{ marginTop: '8px' }}>
          <strong>{adminText(language, 'devicesRight.placement')}</strong>
        </div>
        <select
          className={styles.formSelect}
          data-tour="device-placement" value={deviceForm.placeMode}
          onChange={e => {
            const mode = e.target.value;
            setDeviceForm({
              ...deviceForm,
              placeMode: mode,
              rackId: mode === 'RACK' ? (selectedRackId || '') : '',
              roomId: mode === 'FLOOR' ? (rooms[0]?.id || '') : ''
            });
          }}
        >
          <option value="RACK">{adminText(language, 'devicesRight.inARack')}</option>
          <option value="FLOOR">{adminText(language, 'devicesRight.onTheFloor')}</option>
        </select>

        {deviceForm.placeMode === 'RACK' ? (
          <>
            <div className={styles.formHelpText} style={{ marginTop: '10px' }}>
              <strong>{adminText(language, 'devicesRight.targetRack')}</strong>
              {': '}
              {adminText(language, 'devicesRight.leftPanelShowsElevationClickEmptySlots')}
            </div>
            <select
              className={styles.formSelect}
              data-tour="device-rack" value={deviceForm.rackId || selectedRackId}
              onChange={e => {
                setSelectedRackId(e.target.value);
                setDeviceForm(prev => ({ ...prev, rackId: e.target.value, placeMode: 'RACK' }));
              }}
            >
              <option value="">-- {adminText(language, 'devicesRight.selectRack')} --</option>
              {allRacks.map((r: any) => (
                <option key={r.id} value={r.id}>{r.name} ({r.roomName})</option>
              ))}
            </select>

            <div className={styles.formRow} style={{ marginTop: '8px' }}>
              <div className={styles.formField}>
                <div className={styles.formHelpText}>{adminText(language, 'devicesRight.uSlot')}</div>
                <input className={styles.formInput} data-tour="device-slot" placeholder="U" type="number" min="1" max={lastSlot} aria-label={adminText(language, 'devicesRight.firstRackSlot')} value={deviceForm.uPosition} onChange={e => setDeviceForm({ ...deviceForm, uPosition: e.target.value })} />
              </div>
              <div className={styles.formField}>
                <div className={styles.formHelpText}>{adminText(language, 'devicesRight.zabbixHostId')}</div>
                <input className={styles.formInput} placeholder="401,402" value={deviceForm.zabbixHostId} onChange={e => setDeviceForm({ ...deviceForm, zabbixHostId: e.target.value })} title={adminText(language, 'devicesRight.commaSeparatedForMultiHost')} />
              </div>
            </div>
          </>
        ) : (
          <>
            <div className={styles.formHelpText} style={{ marginTop: '8px' }}>
              <strong>{adminText(language, 'devicesRight.roomLocation')}</strong>
            </div>
            <select className={styles.formSelect} value={deviceForm.roomId} onChange={e => setDeviceForm({ ...deviceForm, roomId: e.target.value })}>
              {rooms.map(r => <option key={r.id} value={r.id}>{r.name}</option>)}
            </select>

            <div className={styles.formHelpText} style={{ marginTop: '10px' }}>
              <strong>{adminText(language, 'devicesRight.floorPosition')}</strong>
            </div>
            <div className={styles.formRow}>
              <div className={styles.formField}>
                <div className={styles.formHelpText}>{adminText(language, 'devicesRight.xM')}</div>
                <input className={styles.formInput} type="number" step="0.05" value={deviceForm.x} onChange={e => setDeviceForm({ ...deviceForm, x: e.target.value })} />
              </div>
              <div className={styles.formField}>
                <div className={styles.formHelpText}>{adminText(language, 'devicesRight.yM')}</div>
                <input className={styles.formInput} type="number" step="0.05" value={deviceForm.y} onChange={e => setDeviceForm({ ...deviceForm, y: e.target.value })} />
              </div>
            </div>

            <div className={styles.formRow} style={{ marginTop: '4px' }}>
              <div className={styles.formField}>
                <div className={styles.formHelpText}>{adminText(language, 'devicesRight.placeHeightZM')}</div>
                <input
                  className={styles.formInput}
                  type="number"
                  step="0.05"
                  min="0"
                  value={deviceForm.z}
                  onChange={e => setDeviceForm({ ...deviceForm, z: e.target.value })}
                  title={adminText(language, 'devicesRight.heightAboveFloorSetToTopOf')}
                />
              </div>
              <div className={styles.formField}>
                <div className={styles.formHelpText}>{adminText(language, 'devicesRight.rotation')}</div>
                <select className={styles.formSelect} value={deviceForm.rotation} onChange={e => setDeviceForm({ ...deviceForm, rotation: e.target.value })}>
                  <option value="0">0°</option>
                  <option value="90">90°</option>
                  <option value="180">180°</option>
                  <option value="270">270°</option>
                </select>
              </div>
            </div>

            <div className={styles.formHelpText} style={{ marginTop: '8px' }}>
              <strong>{adminText(language, 'devicesRight.stackOnOptional')}</strong>
              {': '}
              {adminText(language, 'devicesRight.pickAnotherFloorDeviceZIsSet')}
            </div>
            <select
              className={styles.formSelect}
              value=""
              onChange={e => {
                const baseId = e.target.value;
                if (!baseId) return;
                const room = rooms.find(r => r.id === (deviceForm.roomId || rooms[0]?.id));
                const base = (room?.devices || []).find((d: any) => d.id === baseId);
                if (!base) return;
                const baseH = base.height ?? base.assetModel?.height ?? 1.8;
                const baseZ = base.z ?? 0;
                setDeviceForm({
                  ...deviceForm,
                  x: String(base.x ?? deviceForm.x),
                  y: String(base.y ?? deviceForm.y),
                  z: String(Number((baseZ + baseH).toFixed(3))),
                  rotation: String(base.rotation ?? deviceForm.rotation ?? 0),
                  roomId: base.roomId || deviceForm.roomId,
                });
              }}
            >
              <option value="">{adminText(language, 'devicesRight.noStackSetZManually')}</option>
              {(rooms.find(r => r.id === (deviceForm.roomId || rooms[0]?.id))?.devices || [])
                .filter((d: any) => d.id !== editingDeviceId)
                .map((d: any) => {
                  const h = d.height ?? d.assetModel?.height ?? 1.8;
                  const z = d.z ?? 0;
                  return (
                    <option key={d.id} value={d.id}>
                      {d.name} (top Z≈{(z + h).toFixed(2)}m)
                    </option>
                  );
                })}
            </select>

            <div className={styles.formHelpText} style={{ marginTop: '8px' }}>
              <strong>{adminText(language, 'devicesRight.zabbixHostId')}</strong>
            </div>
            <input
              className={styles.formInput}
              placeholder={adminText(language, 'devicesRight.hostIdMulti401402')}
              value={deviceForm.zabbixHostId}
              onChange={e => setDeviceForm({ ...deviceForm, zabbixHostId: e.target.value })}
            />
          </>
        )}

        <div className={styles.formHelpText} style={{ marginTop: '10px' }}>
          <strong>{adminText(language, 'devicesRight.customDimensionsOptional')}</strong>
          {adminText(language, 'devicesRight.leaveBlankToInheritModel')}
        </div>
        <div className={styles.formRow}>
          <div className={styles.formField}>
            <div className={styles.formHelpText}>{adminText(language, 'devicesRight.widthM')}</div>
            <input className={styles.formInput} placeholder="0.6" type="number" step="0.01" min="0.01" value={deviceForm.width} onChange={e => setDeviceForm({ ...deviceForm, width: e.target.value })} />
          </div>
          <div className={styles.formField}>
            <div className={styles.formHelpText}>{adminText(language, 'devicesRight.depthM')}</div>
            <input className={styles.formInput} placeholder="0.8" type="number" step="0.01" min="0.01" value={deviceForm.depth} onChange={e => setDeviceForm({ ...deviceForm, depth: e.target.value })} />
          </div>
        </div>
        <div className={styles.formRow} style={{ marginTop: '4px' }}>
          <div className={styles.formField}>
            <div className={styles.formHelpText}>{adminText(language, 'devicesRight.customHeightM')}</div>
            <input className={styles.formInput} placeholder="1.8" type="number" step="0.01" min="0.01" value={deviceForm.height} onChange={e => setDeviceForm({ ...deviceForm, height: e.target.value })} />
          </div>
          <div className={styles.formField} style={{ visibility: 'hidden' }} aria-hidden>
            <div className={styles.formHelpText}>&nbsp;</div>
            <input className={styles.formInput} disabled tabIndex={-1} />
          </div>
        </div>

        <div className={styles.formHelpText} style={{ marginTop: '8px' }}>
          <strong>{t('zabbixHostName')}</strong>
          {': '}
          {adminText(language, 'devicesRight.pickHostsToBindMultipleVmsThe')}
        </div>
        <input
          className={styles.formInput}
          placeholder={adminText(language, 'devicesRight.eGLab01VmAVm')}
          value={deviceForm.zabbixHostName}
          onChange={e => setDeviceForm({ ...deviceForm, zabbixHostName: e.target.value })}
        />

        <button data-tour="device-bind"
          type="button"
          className={styles.btnSmall}
          style={{
            marginTop: '10px',
            width: '100%',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            gap: '6px',
            padding: '6px 12px',
            fontSize: '0.75rem',
            cursor: 'pointer',
            background: 'rgba(0, 240, 255, 0.1)',
            borderColor: 'var(--color-neon)',
            color: 'var(--color-neon)'
          }}
          onClick={() => {
            setBindSelectedIds([...new Set(splitHostIds(deviceForm.zabbixHostId))]);
            setBindSearch('');
            if (zabbixHosts.length === 0) void fetchZabbixHosts();
            setShowBindModal(true);
          }}
        >
          {t('browseZabbixHosts')} · {adminText(language, 'devicesRight.selected')} {splitHostIds(deviceForm.zabbixHostId).length}
        </button>

        <div style={{ display: 'flex', gap: '8px', marginTop: '12px' }}>
          <button className={`${styles.btnSmall} ` + styles.btnPrimary} data-tour="device-submit" onClick={onCreateDevice} style={{ flex: 1 }}>
            {editingDeviceId ? (commonText(language, 'saveChanges')) : `+ ${t('addDevice')}`}
          </button>
          {editingDeviceId && (
            <button
              className={styles.btnSmall}
              style={{ flex: 1 }}
              onClick={() => onClearDeviceFocus()}
              type="button"
            >
              {adminText(language, 'devicesRight.newInstead')}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
