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
            ? (language === 'zh' ? '編輯中' : 'Editing')
            : (language === 'zh' ? '新增模式' : 'Create mode')}
        </span>
      </div>
      <div className={styles.formGroup}>
        <div className={styles.formHelpText}>
          <strong>{language === 'zh' ? '設備型號' : 'Model'}</strong>: {language === 'zh' ? '決定外觀尺寸與類型。' : 'Sets size and type.'}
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
          <strong>{t('deviceName')}</strong>: {language === 'zh' ? '會顯示在 3D 畫面中。' : 'Shown in the 3D view.'}
        </div>
        <input className={styles.formInput} placeholder={language === 'zh' ? '例如：資料庫伺服器 01' : 'e.g. DB Server 01'} value={deviceForm.name} onChange={e => setDeviceForm({ ...deviceForm, name: e.target.value })} />

        <div className={styles.formHelpText} style={{ marginTop: '8px' }}>
          <strong>{language === 'zh' ? '擺放方式' : 'Placement'}</strong>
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
          <option value="RACK">{language === 'zh' ? '放在機櫃裡' : 'In a rack'}</option>
          <option value="FLOOR">{language === 'zh' ? '放在地板上' : 'On the floor'}</option>
        </select>

        {deviceForm.placeMode === 'RACK' ? (
          <>
            <div className={styles.formHelpText} style={{ marginTop: '10px' }}>
              <strong>{language === 'zh' ? '目標機櫃' : 'Target rack'}</strong>
              {': '}
              {language === 'zh' ? '選擇後左側顯示該機櫃插槽圖，可點空槽填 U 位。' : 'Left panel shows elevation; click empty slots for U.'}
            </div>
            <select
              className={styles.formSelect}
              data-tour="device-rack" value={deviceForm.rackId || selectedRackId}
              onChange={e => {
                setSelectedRackId(e.target.value);
                setDeviceForm(prev => ({ ...prev, rackId: e.target.value, placeMode: 'RACK' }));
              }}
            >
              <option value="">-- {language === 'zh' ? '請選擇機櫃' : 'Select Rack'} --</option>
              {allRacks.map((r: any) => (
                <option key={r.id} value={r.id}>{r.name} ({r.roomName})</option>
              ))}
            </select>

            <div className={styles.formRow} style={{ marginTop: '8px' }}>
              <div className={styles.formField}>
                <div className={styles.formHelpText}>{language === 'zh' ? '起始 U 位' : 'U Slot'}</div>
                <input className={styles.formInput} data-tour="device-slot" placeholder="U" type="number" min="1" max={lastSlot} aria-label={language === 'zh' ? '起始 U 位' : 'First rack slot'} value={deviceForm.uPosition} onChange={e => setDeviceForm({ ...deviceForm, uPosition: e.target.value })} />
              </div>
              <div className={styles.formField}>
                <div className={styles.formHelpText}>{language === 'zh' ? 'Zabbix 主機 ID' : 'Zabbix Host ID'}</div>
                <input className={styles.formInput} placeholder="401,402" value={deviceForm.zabbixHostId} onChange={e => setDeviceForm({ ...deviceForm, zabbixHostId: e.target.value })} title={language === 'zh' ? '可綁定多台，以逗號分隔' : 'Comma-separated for multi-host'} />
              </div>
            </div>
          </>
        ) : (
          <>
            <div className={styles.formHelpText} style={{ marginTop: '8px' }}>
              <strong>{language === 'zh' ? '所屬機房' : 'Room Location'}</strong>
            </div>
            <select className={styles.formSelect} value={deviceForm.roomId} onChange={e => setDeviceForm({ ...deviceForm, roomId: e.target.value })}>
              {rooms.map(r => <option key={r.id} value={r.id}>{r.name}</option>)}
            </select>

            <div className={styles.formHelpText} style={{ marginTop: '10px' }}>
              <strong>{language === 'zh' ? '地板座標' : 'Floor Position'}</strong>
            </div>
            <div className={styles.formRow}>
              <div className={styles.formField}>
                <div className={styles.formHelpText}>{language === 'zh' ? '座標 X (m)' : 'X (m)'}</div>
                <input className={styles.formInput} type="number" step="0.05" value={deviceForm.x} onChange={e => setDeviceForm({ ...deviceForm, x: e.target.value })} />
              </div>
              <div className={styles.formField}>
                <div className={styles.formHelpText}>{language === 'zh' ? '座標 Y (m)' : 'Y (m)'}</div>
                <input className={styles.formInput} type="number" step="0.05" value={deviceForm.y} onChange={e => setDeviceForm({ ...deviceForm, y: e.target.value })} />
              </div>
            </div>

            <div className={styles.formRow} style={{ marginTop: '4px' }}>
              <div className={styles.formField}>
                <div className={styles.formHelpText}>{language === 'zh' ? '放置高度 Z (m)' : 'Place Height Z (m)'}</div>
                <input
                  className={styles.formInput}
                  type="number"
                  step="0.05"
                  min="0"
                  value={deviceForm.z}
                  onChange={e => setDeviceForm({ ...deviceForm, z: e.target.value })}
                  title={language === 'zh' ? '相對地板高度，堆疊時設為下方設備頂部高度' : 'Height above floor; set to top of base device when stacking'}
                />
              </div>
              <div className={styles.formField}>
                <div className={styles.formHelpText}>{language === 'zh' ? '旋轉角度' : 'Rotation'}</div>
                <select className={styles.formSelect} value={deviceForm.rotation} onChange={e => setDeviceForm({ ...deviceForm, rotation: e.target.value })}>
                  <option value="0">0°</option>
                  <option value="90">90°</option>
                  <option value="180">180°</option>
                  <option value="270">270°</option>
                </select>
              </div>
            </div>

            <div className={styles.formHelpText} style={{ marginTop: '8px' }}>
              <strong>{language === 'zh' ? '疊放在（可選）' : 'Stack on (optional)'}</strong>
              {': '}
              {language === 'zh'
                ? '選下方另一台地板設備，自動把 Z 設為其頂部，實現堆疊。'
                : 'Pick another floor device; Z is set to its top for stacking.'}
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
              <option value="">{language === 'zh' ? '— 不疊放 / 手動設定 Z —' : '— No stack / set Z manually —'}</option>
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
              <strong>{language === 'zh' ? 'Zabbix 主機 ID' : 'Zabbix Host ID'}</strong>
            </div>
            <input
              className={styles.formInput}
              placeholder={language === 'zh' ? '主機 ID（多台用逗號：401,402）' : 'Host ID (multi: 401,402)'}
              value={deviceForm.zabbixHostId}
              onChange={e => setDeviceForm({ ...deviceForm, zabbixHostId: e.target.value })}
            />
          </>
        )}

        <div className={styles.formHelpText} style={{ marginTop: '10px' }}>
          <strong>{language === 'zh' ? '自訂外形尺寸（可選）' : 'Custom dimensions (optional)'}</strong>
          {language === 'zh' ? ' — 留空則用型號預設' : ' — leave blank to inherit model'}
        </div>
        <div className={styles.formRow}>
          <div className={styles.formField}>
            <div className={styles.formHelpText}>{language === 'zh' ? '寬度 (m)' : 'Width (m)'}</div>
            <input className={styles.formInput} placeholder="0.6" type="number" step="0.01" min="0.01" value={deviceForm.width} onChange={e => setDeviceForm({ ...deviceForm, width: e.target.value })} />
          </div>
          <div className={styles.formField}>
            <div className={styles.formHelpText}>{language === 'zh' ? '深度 (m)' : 'Depth (m)'}</div>
            <input className={styles.formInput} placeholder="0.8" type="number" step="0.01" min="0.01" value={deviceForm.depth} onChange={e => setDeviceForm({ ...deviceForm, depth: e.target.value })} />
          </div>
        </div>
        <div className={styles.formRow} style={{ marginTop: '4px' }}>
          <div className={styles.formField}>
            <div className={styles.formHelpText}>{language === 'zh' ? '自訂高度 (m)' : 'Custom Height (m)'}</div>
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
          {language === 'zh'
            ? '多台請用「選擇 Zabbix 主機」，第一台為主機。此欄保留綁定時的名稱，共用顯示名稱請到「管理 → Zabbix」更名。'
            : 'Pick hosts to bind multiple VMs. The first is primary. This field keeps the binding names. Set shared display names in Admin → Zabbix.'}
        </div>
        <input
          className={styles.formInput}
          placeholder={language === 'zh' ? '例: lab-01;;vm-a;;vm-b' : 'e.g. lab-01;;vm-a;;vm-b'}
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
          {t('browseZabbixHosts')} · {language === 'zh' ? '已選' : 'Selected'} {splitHostIds(deviceForm.zabbixHostId).length}
        </button>

        <div style={{ display: 'flex', gap: '8px', marginTop: '12px' }}>
          <button className={`${styles.btnSmall} ` + styles.btnPrimary} data-tour="device-submit" onClick={onCreateDevice} style={{ flex: 1 }}>
            {editingDeviceId ? (language === 'zh' ? '儲存' : 'Save') : `+ ${t('addDevice')}`}
          </button>
          {editingDeviceId && (
            <button
              className={styles.btnSmall}
              style={{ flex: 1 }}
              onClick={() => onClearDeviceFocus()}
              type="button"
            >
              {language === 'zh' ? '改為新增' : 'New instead'}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
