import { adminText } from '../../i18n/admin';
import { useLanguage } from '../../context/LanguageContext';
import { CableIcon, InfoIcon, LightningIcon, PowerIcon } from '../Icons';
import styles from '../AdminEditor.module.css';

export interface FocusBreadcrumbProps {
  rooms: any[];
  assetModels: any[];
  editingDeviceObj: any;
  onEditRoom: (room: any) => void;
  onEditRack: (rack: any) => void;
  onEditDevice: (device: any) => void;
  onEditModel: (model: any) => void;
  setActiveTab: (tab: 'rooms' | 'racks' | 'devices' | 'models' | 'zabbix') => void;
}

export function FocusBreadcrumb({
  rooms,
  assetModels,
  editingDeviceObj,
  onEditRoom,
  onEditRack,
  onEditDevice,
  onEditModel,
  setActiveTab,
}: FocusBreadcrumbProps) {
  const { language } = useLanguage();

  return (
    <div className={styles.contextCard}>
      <div className={styles.contextCardTitle}>
        <InfoIcon size={14} /> {adminText(language, 'focusBreadcrumb.selected')}
      </div>
      {/* C: Breadcrumb — Room › Rack › Device › Model */}
      <nav className={styles.breadcrumb} aria-label={adminText(language, 'focusBreadcrumb.context')}>
        {(() => {
          const roomId = editingDeviceObj.roomId || editingDeviceObj.rack?.roomId;
          const room = rooms.find((r: any) => r.id === roomId) || editingDeviceObj.room;
          const roomName = room?.name || editingDeviceObj.roomName || '—';
          const fullModel =
            assetModels.find((m: any) => m.id === (editingDeviceObj.assetModelId || editingDeviceObj.assetModel?.id))
            || editingDeviceObj.assetModel;
          const crumbs: { key: string; label: string; onClick: () => void }[] = [
            {
              key: 'room',
              label: roomName,
              onClick: () => {
                if (room) {
                  setActiveTab('rooms');
                  onEditRoom(room);
                }
              },
            },
          ];
          if (editingDeviceObj.rack) {
            crumbs.push({
              key: 'rack',
              label: `${editingDeviceObj.rack.name} · U${editingDeviceObj.uPosition ?? '?'}`,
              onClick: () => {
                setActiveTab('racks');
                onEditRack(editingDeviceObj.rack);
              },
            });
          } else {
            crumbs.push({
              key: 'floor',
              label: adminText(language, 'focusBreadcrumb.onFloor'),
              onClick: () => {
                setActiveTab('devices');
                onEditDevice(editingDeviceObj);
              },
            });
          }
          crumbs.push({
            key: 'device',
            label: editingDeviceObj.name,
            onClick: () => {
              setActiveTab('devices');
              onEditDevice(editingDeviceObj);
            },
          });
          crumbs.push({
            key: 'model',
            label: fullModel?.name || '—',
            onClick: () => {
              if (fullModel) {
                setActiveTab('models');
                onEditModel(fullModel);
              }
            },
          });
          return crumbs.map((c, i) => (
            <span key={c.key} className={styles.breadcrumbItem}>
              {i > 0 && <span className={styles.breadcrumbSep} aria-hidden>›</span>}
              <button type="button" className={styles.breadcrumbLink} onClick={c.onClick} title={adminText(language, 'focusBreadcrumb.clickToEdit')}>
                {c.label}
              </button>
            </span>
          ));
        })()}
      </nav>
      <div className={styles.breadcrumbHint}>
        {adminText(language, 'focusBreadcrumb.clickAStepToEdit3dDrag')}
      </div>
      <div style={{ display: 'flex', gap: '12px', fontSize: '0.7rem', color: 'var(--text-muted)', borderTop: '1px dashed rgba(255,255,255,0.05)', paddingTop: '6px', marginTop: '6px', flexWrap: 'wrap' }}>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', color: 'var(--tone-warn)' }}><PowerIcon size={12} /> In: {editingDeviceObj.assetModel?.powerInputs || 0}</span>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', color: 'var(--tone-warn)' }}><LightningIcon size={12} /> Out: {editingDeviceObj.assetModel?.powerOutlets || 0}</span>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', color: 'var(--color-neon)' }}><CableIcon size={12} /> Net: {editingDeviceObj.assetModel?.networkPorts || 0}</span>
      </div>
    </div>
  );
}
