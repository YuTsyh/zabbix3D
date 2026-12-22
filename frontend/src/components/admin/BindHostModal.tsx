import { commonText } from '../../i18n/common';
import { zabbixText } from '../../i18n/zabbix';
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
      id, technical && String(host?.status) === '1' && (zabbixText(language, 'bindHostModal.disabled'))].filter(Boolean).join(' · ');
  };
  const toggle = (id: string) => setBindSelectedIds(prev =>
    prev.includes(id) ? prev.filter(item => item !== id) : [...prev, id]);
  const apply = () => {
    setDeviceForm(form => ({ ...form, zabbixHostId: joinHostIds(ids), zabbixHostName: joinHostNames(ids.map(originalFor)) }));
    onClose();
  };
  return <OrderDialog title={zabbixText(language, 'bindHostModal.linkZabbixHosts')} wide close={onClose}>
    <div className={css.panes}>
      <section>
        <h3>{zabbixText(language, 'bindHostModal.available')} · {filteredHosts.length} / {zabbixHosts.length}</h3>
        <input type="search" autoFocus value={bindSearch} onChange={e => setBindSearch(e.target.value)}
          placeholder={zabbixText(language, 'bindHostModal.searchAliasNameIpOrId')} aria-label={zabbixText(language, 'bindHostModal.searchHosts')} />
        {hostState === 'loading' && <p role="status">{zabbixText(language, 'bindHostModal.loading')}</p>}
        {hostState === 'error' && <p role="alert">{zabbixText(language, 'bindHostModal.couldNotRefreshHosts')}
          <button type="button" onClick={retry}>{zabbixText(language, 'bindHostModal.retry')}</button></p>}
        {hostState === 'ready' && !filteredHosts.length && <p>{zabbixText(language, 'bindHostModal.noMatchingHosts')}</p>}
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
        <h3 aria-live="polite">{zabbixText(language, 'bindHostModal.selected')} · {ids.length}</h3>
        <p>{zabbixText(language, 'bindHostModal.theFirstHostIsPrimaryOthersAppear')}</p>
        {!ids.length && <p>{zabbixText(language, 'bindHostModal.checkAHostToAddItHere')}</p>}
        <ol className={css.list}>
          {ids.map((id, i) => {
            const name = nameFor(id);
            const move = (to: number) => {
              setBindSelectedIds(moveTo(ids, i, to));
              requestAnimationFrame(() => document.getElementById('host-' + id)?.scrollIntoView({ block: 'nearest' }));
            };
            return <li key={id} id={'host-' + id}>
              <span>{i + 1}. {name}<small>{subtitle(id)}
                {hostState === 'ready' && !hosts.has(id) && (zabbixText(language, 'bindHostModal.missing'))}
              </small></span>
              {i === 0 ? <b>{zabbixText(language, 'bindHostModal.primary')}</b> :
                <button type="button" aria-label={(zabbixText(language, 'bindHostModal.makePrimary')) + name}
                  onClick={() => move(0)}>{zabbixText(language, 'bindHostModal.primary2')}</button>}
              <MoveButtons lang={language} name={name} index={i} length={ids.length} move={move} />
              <button type="button" aria-label={(zabbixText(language, 'bindHostModal.remove')) + name} onClick={() => toggle(id)}>×</button>
            </li>;
          })}
        </ol>
      </section>
    </div>
    <footer>
      <button type="button" disabled={!ids.length} onClick={() => setBindSelectedIds([])}>{zabbixText(language, 'bindHostModal.clear')}</button>
      <p>{zabbixText(language, 'bindHostModal.saveTheDeviceAfterApplying')}</p>
      <button type="button" onClick={onClose}>{commonText(language, 'cancel')}</button>
      <button type="button" className={css.save} onClick={apply}>{zabbixText(language, 'bindHostModal.apply')} · {ids.length}</button>
    </footer>
  </OrderDialog>;
}
