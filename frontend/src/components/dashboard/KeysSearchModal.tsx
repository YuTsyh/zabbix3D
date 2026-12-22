import type { CommonTranslator } from '../../context/LanguageContext';
import { monitoringText } from '../../i18n/monitoring';
import MetricHistory from './MetricHistory';
import { useState } from 'react';
import { OrderDialog } from '../OrderDialog';
import css from '../OrderDialog.module.css';
import type { DeviceData } from '../../domain/device';
import { formatMetricDisplay } from './deviceMetricUtils';

export interface KeysSearchModalProps {
  selectedDevice: DeviceData;
  initialKey?: string;
  language: string;
  t: CommonTranslator;
  keysSearchQuery: string;
  setKeysSearchQuery: (q: string) => void;
  pinnedKeys: string[];
  pinError?: string;
  togglePinKey: (key: string) => void;
  onClose: () => void;
}

export default function KeysSearchModal({
  selectedDevice,
  initialKey,
  language,
  t,
  keysSearchQuery,
  setKeysSearchQuery,
  pinnedKeys,
  pinError,
  togglePinKey,
  onClose,
}: KeysSearchModalProps) {

  const [historyKey, setHistoryKey] = useState(initialKey ?? '');
  const [limit, setLimit] = useState(50);
  const [pinnedOnly, setPinnedOnly] = useState(false);
  const items = selectedDevice.metrics?.items ?? [];
  const history = items.find(i => i.numeric && i.key === historyKey);
  const term = keysSearchQuery.toLowerCase().trim();
  const results = items.filter(item => (!pinnedOnly || pinnedKeys.includes(item.key))
    && [item.name, item.key, item.value].some(value => String(value ?? '').toLowerCase().includes(term)));
  const host = selectedDevice.metrics?.linkedHosts?.[0]?.hostName;
  const skipped = selectedDevice.metrics?.itemsSkipped;
  return <OrderDialog title={t('zabbixStatusKeyValuePairs')} close={onClose} wide>
    <p>{selectedDevice.name}{host && host !== selectedDevice.name && ' · ' + host}</p>
    {pinError && <p role="alert">{pinError}</p>}
    <input data-tour="metric-search" type="search" autoFocus={!initialKey && !window.matchMedia?.('(pointer: coarse)')?.matches} value={keysSearchQuery} aria-label={monitoringText(language, 'keysSearchModal.searchMetrics')}
      placeholder={monitoringText(language, 'keysSearchModal.searchNameKeyOrValue')}
      onChange={event => { setKeysSearchQuery(event.target.value); setLimit(50); }} />
    <header>
      <p role="status">{results.length} / {items.length}
        {!!skipped && (monitoringText(language, 'keysSearchModal.skippedAtSync')) + skipped}
      </p>
      <button type="button" data-tour="metric-only" aria-pressed={pinnedOnly} onClick={() => setPinnedOnly(!pinnedOnly)}>
        {pinnedOnly ? '★ ' : '☆ '}{monitoringText(language, 'keysSearchModal.pinnedOnly')}
      </button>
    </header>
    {history && <MetricHistory key={JSON.stringify([selectedDevice.id, history.key])} lang={language} device={selectedDevice.id}
      item={history} close={() => setHistoryKey('')} />}
    {!results.length && <p>{monitoringText(language, 'keysSearchModal.noMatchingItems')}</p>}
    <ul className={css.list}>
      {results.slice(0, limit).map(item => {
        const pinned = pinnedKeys.includes(item.key);
        return <li key={item.key}>
          <button type="button" data-tour="metric-star" aria-pressed={pinned} aria-label={(monitoringText(language, 'deviceVMList.pin')) + (item.name || item.key)}
            onClick={() => togglePinKey(item.key)}>{pinned ? '★' : '☆'}</button>
          <span>{item.name}<small>{item.key}</small></span>
          {item.numeric ? <button type="button" className={css.value} aria-pressed={historyKey === item.key}
            aria-label={(monitoringText(language, 'keysSearchModal.history')) + item.name}
            onClick={() => setHistoryKey(historyKey === item.key ? '' : item.key)}>
            {formatMetricDisplay(item.value, item.units)} ↗</button> : <b className={css.value}>{formatMetricDisplay(item.value, item.units)}</b>}
        </li>;
      })}
      {results.length > limit && <li><button type="button" onClick={() => setLimit(limit + 50)}>
        {monitoringText(language, 'keysSearchModal.showMore')} · +{results.length - limit}
      </button></li>}
    </ul>
  </OrderDialog>;
}
