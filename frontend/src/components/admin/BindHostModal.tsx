import type { Dispatch, SetStateAction } from 'react';
import { useMemo } from 'react';
import { useLanguage } from '../../context/LanguageContext';
import { joinHostIds, joinHostNames, splitHostIds, splitHostNames } from '../../utils/hostIds';
import { filterZabbixHostsBySearch } from '../../utils/zabbixHostSearch';
import { MoveButtons, moveTo, OrderDialog } from '../OrderDialog';
import css from '../OrderDialog.module.css';
import type { DeviceFormState } from './adminTypes';

export interface BindHostModalProps {
  zabbixHosts: any[];
  deviceForm: DeviceFormState;
  hostState: 'loading' | 'error' | 'ready';
  retry: () => void;
  bindSearch: string;
  setBindSearch: (value: string) => void;
  bindSelectedIds: string[];
  setBindSelectedIds: Dispatch<SetStateAction<string[]>>;
  setDeviceForm: Dispatch<SetStateAction<DeviceFormState>>;
  onClose: () => void;
}

export function BindHostModal({
  zabbixHosts, deviceForm, hostState, retry,
  bindSearch,
  setBindSearch,
  bindSelectedIds,
  setBindSelectedIds,
  setDeviceForm,
  onClose,
}: BindHostModalProps) {
  const { language } = useLanguage();

  const filteredHosts = useMemo(
    () => filterZabbixHostsBySearch(zabbixHosts, bindSearch),
    [zabbixHosts, bindSearch]
  );

  const zh = language === 'zh';
  const ids = bindSelectedIds;
  const chosen = new Set(ids);
  const oldIds = splitHostIds(deviceForm.zabbixHostId);
  const oldNames = oldIds.length === 1 ? [deviceForm.zabbixHostName] : splitHostNames(deviceForm.zabbixHostName);
  const hosts = new Map(zabbixHosts.map(host => [String(host.hostid), host]));
  const originalFor = (id: string) => {
    const host = hosts.get(id);
    return String(host?.name || host?.host || oldNames[oldIds.indexOf(id)] || id);
  };
  const nameFor = (id: string) => hosts.get(id)?.alias || originalFor(id);
  const subtitle = (id: string, technical = false) => {
    const host = hosts.get(id);
    const original = originalFor(id);
    return [host?.alias && original, technical && host?.host !== original && host?.host,
      id, technical && String(host?.status) === '1' && (zh ? '已停用' : 'Disabled')].filter(Boolean).join(' · ');
  };
  const toggle = (id: string) => setBindSelectedIds(prev =>
    prev.includes(id) ? prev.filter(item => item !== id) : [...prev, id]);
  const apply = () => {
    setDeviceForm(form => ({ ...form, zabbixHostId: joinHostIds(ids), zabbixHostName: joinHostNames(ids.map(originalFor)) }));
    onClose();
  };
  return <OrderDialog title={zh ? '綁定 Zabbix 主機' : 'Link Zabbix hosts'} wide close={onClose}>
    <div className={css.panes}>
      <section>
        <h3>{zh ? '可選主機' : 'Available'} · {filteredHosts.length} / {zabbixHosts.length}</h3>
        <input type="search" autoFocus value={bindSearch} onChange={e => setBindSearch(e.target.value)}
          placeholder={zh ? '搜尋顯示名稱、原名、IP 或 ID' : 'Search alias, name, IP or ID'} aria-label={zh ? '搜尋主機' : 'Search hosts'} />
        {hostState === 'loading' && <p role="status">{zh ? '載入中…' : 'Loading…'}</p>}
        {hostState === 'error' && <p role="alert">{zh ? '無法更新主機清單。' : 'Could not refresh hosts. '}
          <button type="button" onClick={retry}>{zh ? '重試' : 'Retry'}</button></p>}
        {hostState === 'ready' && !filteredHosts.length && <p>{zh ? '沒有符合的主機' : 'No matching hosts'}</p>}
        <ul className={css.list}>
          {filteredHosts.map(host => {
            const id = String(host.hostid);
            return <li key={id} data-selected={chosen.has(id)}>
              <label><input type="checkbox" checked={chosen.has(id)} onChange={() => toggle(id)} />
                <span>{nameFor(id)}<small>{subtitle(id, true)}</small></span>
              </label>
            </li>;
          })}
        </ul>
      </section>
      <section>
        <h3 aria-live="polite">{zh ? '已選取' : 'Selected'} · {ids.length}</h3>
        <p>{zh ? '第一台為主機，其餘依序顯示在虛擬機清單。' : 'The first host is primary. Others appear as VMs in order.'}</p>
        {!ids.length && <p>{zh ? '勾選主機加入清單' : 'Check a host to add it here.'}</p>}
        <ol className={css.list}>
          {ids.map((id, i) => {
            const name = nameFor(id);
            const move = (to: number) => {
              setBindSelectedIds(moveTo(ids, i, to));
              requestAnimationFrame(() => document.getElementById('host-' + id)?.scrollIntoView({ block: 'nearest' }));
            };
            return <li key={id} id={'host-' + id}>
              <span>{i + 1}. {name}<small>{subtitle(id)}
                {hostState === 'ready' && !hosts.has(id) && (zh ? ' · 清單中找不到' : ' · Missing')}
              </small></span>
              {i === 0 ? <b>{zh ? '主機' : 'Primary'}</b> :
                <button type="button" aria-label={(zh ? '設為主機 ' : 'Make primary ') + name}
                  onClick={() => move(0)}>{zh ? '設為主機' : 'Primary'}</button>}
              <MoveButtons zh={zh} name={name} index={i} length={ids.length} move={move} />
              <button type="button" aria-label={(zh ? '移除 ' : 'Remove ') + name} onClick={() => toggle(id)}>×</button>
            </li>;
          })}
        </ol>
      </section>
    </div>
    <footer>
      <button type="button" disabled={!ids.length} onClick={() => setBindSelectedIds([])}>{zh ? '清空' : 'Clear'}</button>
      <p>{zh ? '套用後請儲存設備' : 'Save the device after applying.'}</p>
      <button type="button" onClick={onClose}>{zh ? '取消' : 'Cancel'}</button>
      <button type="button" className={css.save} onClick={apply}>{zh ? '套用' : 'Apply'} · {ids.length}</button>
    </footer>
  </OrderDialog>;
}
