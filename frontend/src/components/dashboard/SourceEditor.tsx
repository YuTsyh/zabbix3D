import { commonText } from '../../i18n/common';
import { monitoringText } from '../../i18n/monitoring';
import { TableEditor } from './TableEditor';
import { compile, draft, itemLabel, type Item, type Definition, type Draft } from './tableReadings';
import { useEffect, useMemo, useState } from 'react';
import { OrderDialog } from '../OrderDialog';
import { formatMetricDisplay } from './deviceMetricUtils';
import css from './SourceEditor.module.css';

export type Field = 'cpu' | 'memory' | 'disk' | 'netIn' | 'netOut' | 'custom';
type Rule = { key: string; mode: 'raw' | 'used' | 'free' | 'ratio' | 'available'; totalKey?: string; label?: string };
type Rules = Partial<Record<Field, Rule>>;
type Catalog = { aliases: string[]; rules: Rules & { tables?: Definition[] }; items: Item[]; sources: Partial<Record<Field, { key: string }>>; unavailable: Field[] };
type Props = { startTables?: boolean; device: string; hostId: string; name: string; lang: string; initial: Field; close: () => void; saved: () => void };

export default function SourceEditor({ startTables = false, device, hostId, name, lang, initial, close, saved }: Props) {
  const [catalog, setCatalog] = useState<Catalog | null>();
  const [showTables, setShowTables] = useState(startTables);
  const [revision, resetEditor] = useState(0);
  const [tables, setTables] = useState<Draft[]>([]);
  const compiled = useMemo(() => compile(tables, catalog?.aliases ?? [hostId], catalog?.items ?? [], catalog?.rules.tables ?? []), [tables, catalog, hostId]);
  const [field, setField] = useState(initial);
  const [rules, update] = useState<Rules>({});
  const [retry, reload] = useState(0);
  const [query, search] = useState('');
  const [limit, more] = useState(35);
  const [busy, saving] = useState(false);
  const [error, fail] = useState('');
  const [total, chooseTotal] = useState(false);
  const path = '/api/admin/devices/' + encodeURIComponent(device) + '/sources/' + encodeURIComponent(hostId);
  const labels = { cpu: 'CPU', memory: commonText(lang, 'memoryUsage'), disk: commonText(lang, 'diskSpace'), netIn: monitoringText(lang, 'sourceEditor.inbound'), netOut: monitoringText(lang, 'sourceEditor.outbound'), custom: monitoringText(lang, 'sourceEditor.custom') };
  const fields = Object.keys(labels) as Field[];
  useEffect(() => {
    const controller = new AbortController();
    fetch(path, { signal: controller.signal }).then(async res => {
      if (!res.ok) throw Error();
      const data: Catalog = await res.json();
      if (!controller.signal.aborted) { const { tables = [], ...mapping } = data.rules;
        setCatalog(data); update(mapping); setTables(tables.map(draft)); }
    }).catch(() => { if (!controller.signal.aborted) setCatalog(null); });
    return () => controller.abort();
  }, [path, retry]);

  const rule = rules[field];
  const network = field === 'netIn' || field === 'netOut';
  const custom = field === 'custom';
  const items = useMemo(() => (catalog?.items ?? []).map(i => i.datastore
    ? { ...i, name: itemLabel(i, lang), originalName: i.name } : i), [catalog, lang]);
  const item = items.find(i => i.key === rule?.key);
  const ratio = rule?.mode === 'ratio' || rule?.mode === 'available';
  const matches = items.filter(i => {
    if (total) {
      if (i.key === rule?.key || Number(i.value) <= 0 || (network ? i.units !== 'bps' : ratio ? i.units !== item?.units : i.units === '%')) return false;
    } else if (network && !/^([KMGT]?[bB]ps|bits?\/s|bytes?\/s)$/.test(i.units)) return false;
    else if (!custom && Number(i.value) < 0) return false;
    return (i.name + ' ' + (i.originalName ?? '') + ' ' + i.key + ' ' + i.units).toLowerCase().includes(query.trim().toLowerCase());
  });
  const incomplete = fields.some(f => {
    const r = rules[f];
    return r && (r.mode === 'ratio' || r.mode === 'available') && !r.totalKey;
  });
  const payload = { ...rules, tables: compiled.tables };
  const dirty = JSON.stringify(payload) !== JSON.stringify({ ...catalog?.rules, tables: catalog?.rules.tables ?? [] });
  function navigate(next: Field, pickingTotal = false) {
    setShowTables(false); setField(next); chooseTotal(pickingTotal); search(''); more(35); fail('');
  }
  function change(next?: Rule) {
    const copy = { ...rules };
    if (next) copy[field] = next;
    else delete copy[field];
    update(copy); fail('');
  }
  function select(i: Item) {
    if (total && rule) { change({ ...rule, totalKey: i.key }); navigate(field); return; }
    const percent = i.units === '%' || (!i.units && Number(i.value) <= 100);
    const free = /p(?:available|free)\]|,free\]|\[(?:free|available)\]/i.test(i.key);
    const mode = network || custom ? 'raw' : percent ? (free ? 'free' : 'used') : free ? 'available' : 'ratio';
    const next: Rule = { key: i.key, mode };
    if (custom && rule?.label) next.label = rule.label;
    change(next);
    if (mode === 'ratio' || mode === 'available') navigate(field, true);
  }
  async function save() {
    saving(true); fail('');
    try {
      const res = await fetch(path, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
      if (!res.ok) {
        const message = await res.json().catch(() => ({}));
        if (message.error === 'unknownItem') {
          setShowTables(true); fail(monitoringText(lang, 'sourceEditor.aReadingIsUnavailableSelectAnotherItem'));
        } else if (res.status === 413) {
          fail(monitoringText(lang, 'sourceEditor.tablesTooLargeRemoveSomeEntries'));
        } else if (message.fields?.length) {
          navigate(message.fields[0]);
          fail(monitoringText(lang, 'sourceEditor.sourceUnavailableOrIncompatibleChooseAnotherOr'));
        } else fail(monitoringText(lang, 'sourceEditor.notSavedCheckConnectionAndRetry'));
        return;
      }
      saved();
    } catch { fail(monitoringText(lang, 'sourceEditor.saveFailedRetry')); }
    finally { saving(false); }
  }
  const current = rule ? item?.name || monitoringText(lang, 'sourceEditor.unavailable') : items.find(i => i.key === catalog?.sources[field]?.key)?.name;
  return <OrderDialog wide title={name + monitoringText(lang, 'sourceEditor.metricSources')} close={close} busy={busy}>
    {!catalog ? <p role="status">{catalog === null ? <>{monitoringText(lang, 'sourceEditor.couldNotLoadSources')}
      <button type="button" onClick={() => { setCatalog(undefined); reload(retry + 1); }}>{monitoringText(lang, 'metricHistory.retry')}</button></> : monitoringText(lang, 'sourceEditor.loadingNumericItems')}</p> :
      <fieldset disabled={busy} className={css.editor}>
        <small>{monitoringText(lang, 'sourceEditor.sharedForThisHostOnlyUnsetFields')}</small>
        <div className={css.tabs}>
          {fields.map(f => <button type="button" key={f} data-field={f} aria-pressed={!showTables && f === field} onClick={() => navigate(f)}>
            {labels[f]}{rules[f] ? ' •' : ''}</button>)}
          <button type="button" data-field="tables" aria-pressed={showTables} onClick={() => { setShowTables(true); fail(''); }}>
            {monitoringText(lang, 'sourceEditor.tables')}{tables.length ? ' · ' + tables.length : ''}
          </button>
        </div>
        {showTables ? <TableEditor key={revision} tables={tables} change={setTables} items={items} result={compiled} lang={lang}/> : <>
        <div className={css.line}>
          <span>{rule ? monitoringText(lang, 'sourceEditor.selected') : monitoringText(lang, 'sourceEditor.default')} · <b>{current || '—'}</b></span>
          {rule && <button type="button" onClick={() => { change(); navigate(field); }}>{monitoringText(lang, 'sourceEditor.resetField')}</button>}
        </div>
        {rule && custom && <input value={rule.label ?? ''} maxLength={32} aria-label={monitoringText(lang, 'sourceEditor.customLabel')}
          placeholder={monitoringText(lang, 'sourceEditor.optionalDisplayName')} onChange={e => change({ ...rule, label: e.target.value })} />}
        {rule && !custom && <div className={css.line}>
          {!network && <select aria-label={monitoringText(lang, 'sourceEditor.transform')} value={rule.mode} onChange={e => {
            change({ key: rule.key, mode: e.target.value as Rule['mode'] }); navigate(field);
          }}>
            {(!item?.units || item.units === '%') && <><option value="used">{monitoringText(lang, 'sourceEditor.used')}</option><option value="free">{monitoringText(lang, 'sourceEditor.free')}</option></>}
            {item?.units !== '%' && <><option value="ratio">{monitoringText(lang, 'sourceEditor.usedTotal')}</option><option value="available">{monitoringText(lang, 'sourceEditor.freeTotalInverted')}</option></>}
          </select>}
          <button type="button" aria-pressed={total} onClick={() => navigate(field,!total)}>
            {network ? monitoringText(lang, 'sourceEditor.speed') : monitoringText(lang, 'sourceEditor.total')} · {rule.totalKey ? items.find(i => i.key === rule.totalKey)?.name || monitoringText(lang, 'sourceEditor.unavailable') : ratio ? monitoringText(lang, 'sourceEditor.required') : monitoringText(lang, 'sourceEditor.optional')}
          </button>
          {rule.totalKey && <button type="button" onClick={() => { change({ ...rule, totalKey: undefined }); navigate(field); }}>{monitoringText(lang, 'sourceEditor.clearTotal')}</button>}
        </div>}
        <input type="search" value={query} aria-label={monitoringText(lang, 'sourceEditor.searchSources')} placeholder={total ? monitoringText(lang, 'sourceEditor.selectTotal') : monitoringText(lang, 'sourceEditor.searchNameKeyOrUnit')}
          onChange={e => { search(e.target.value); more(35); }} />
        <div className={css.results} key={field + query + total}>
          {!matches.length && <p>{monitoringText(lang, 'sourceEditor.noMatchingNumericItems')}</p>}
          {matches.slice(0,limit).map(i => <button type="button" key={i.key} aria-pressed={i.key === (total ? rule?.totalKey : rule?.key)}
            onClick={() => select(i)}><span title={i.key}>{i.name}</span><b>{formatMetricDisplay(i.value, i.units)}</b></button>)}
          {matches.length > limit && <button type="button" onClick={() => more(limit+35)}>{monitoringText(lang, 'keysSearchModal.showMore')}</button>}
        </div>
        {catalog.unavailable.includes(field) && rule?.key === catalog.rules[field]?.key && <small role="status">
          {monitoringText(lang, 'sourceEditor.thisSourceIsUnavailableChooseAnotherOr')}
        </small>}
        </>}
        {!showTables && !!compiled.issues.length && <div role="alert">{monitoringText(lang, 'sourceEditor.checkTableEntries')}</div>}
        {error && <div role="alert">{error}</div>}
        <footer>
          {showTables ? <button type="button" disabled={!dirty} onClick={() => { setTables((catalog.rules.tables ?? []).map(draft)); resetEditor(n => n+1); fail(''); }}>{monitoringText(lang, 'sourceEditor.undoTableEdits')}</button> :
          <button type="button" disabled={!Object.keys(rules).length} onClick={() => { update({}); navigate(field); }}>{monitoringText(lang, 'sourceEditor.resetAll')}</button>}
          <button type="button" className={css.save} disabled={!dirty || incomplete || !!compiled.issues.length} onClick={save}>{busy ? monitoringText(lang, 'deviceInfoPanel.saving') : monitoringText(lang, 'sourceEditor.saveChanges')}</button>
        </footer>
      </fieldset>}
  </OrderDialog>;
}
