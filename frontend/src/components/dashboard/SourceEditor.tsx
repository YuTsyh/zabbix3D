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
type Props = { startTables?: boolean; device: string; hostId: string; name: string; zh: boolean; initial: Field; close: () => void; saved: () => void };

export default function SourceEditor({ startTables = false, device, hostId, name, zh, initial, close, saved }: Props) {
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
  const t = (a: string, b: string) => zh ? a : b;
  const path = '/api/admin/devices/' + encodeURIComponent(device) + '/sources/' + encodeURIComponent(hostId);
  const labels = { cpu: 'CPU', memory: t('記憶體','Memory'), disk: t('磁碟','Disk'), netIn: t('接收','Inbound'), netOut: t('傳送','Outbound'), custom: t('自訂項目','Custom') };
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
    ? { ...i, name: itemLabel(i, zh), originalName: i.name } : i), [catalog, zh]);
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
          setShowTables(true); fail(t('項目已失效，請重新選擇。','A reading is unavailable. Select another item.'));
        } else if (res.status === 413) {
          fail(t('表格內容太大，請減少項目。','Tables too large. Remove some entries.'));
        } else if (message.fields?.length) {
          navigate(message.fields[0]);
          fail(t('來源已失效或單位不符，請重新選擇或恢復預設。','Source unavailable or incompatible. Choose another or reset.'));
        } else fail(t('未儲存，請確認連線後重試。','Not saved. Check connection and retry.'));
        return;
      }
      saved();
    } catch { fail(t('儲存失敗，請重試。','Save failed. Retry.')); }
    finally { saving(false); }
  }
  const current = rule ? item?.name || t('來源暫無資料','Unavailable') : items.find(i => i.key === catalog?.sources[field]?.key)?.name;
  return <OrderDialog wide title={name + t(' · 指標來源',' · Metric sources')} close={close} busy={busy}>
    {!catalog ? <p role="status">{catalog === null ? <>{t('無法載入來源','Could not load sources')}
      <button type="button" onClick={() => { setCatalog(undefined); reload(retry + 1); }}>{t('重試','Retry')}</button></> : t('讀取可用數值…','Loading numeric items…')}</p> :
      <fieldset disabled={busy} className={css.editor}>
        <small>{t('只套用到這台主機，所有使用者共用。未指定的欄位沿用系統預設。','Shared for this host only. Unset fields inherit system defaults.')}</small>
        <div className={css.tabs}>
          {fields.map(f => <button type="button" key={f} data-field={f} aria-pressed={!showTables && f === field} onClick={() => navigate(f)}>
            {labels[f]}{rules[f] ? ' •' : ''}</button>)}
          <button type="button" data-field="tables" aria-pressed={showTables} onClick={() => { setShowTables(true); fail(''); }}>
            {t('數值表格','Tables')}{tables.length ? ' · ' + tables.length : ''}
          </button>
        </div>
        {showTables ? <TableEditor key={revision} tables={tables} change={setTables} items={items} result={compiled} zh={zh}/> : <>
        <div className={css.line}>
          <span>{rule ? t('指定','Selected') : t('預設','Default')} · <b>{current || '—'}</b></span>
          {rule && <button type="button" onClick={() => { change(); navigate(field); }}>{t('恢復此欄','Reset field')}</button>}
        </div>
        {rule && custom && <input value={rule.label ?? ''} maxLength={32} aria-label={t('自訂名稱','Custom label')}
          placeholder={t('顯示名稱，留空沿用項目名稱','Optional display name')} onChange={e => change({ ...rule, label: e.target.value })} />}
        {rule && !custom && <div className={css.line}>
          {!network && <select aria-label={t('計算方式','Transform')} value={rule.mode} onChange={e => {
            change({ key: rule.key, mode: e.target.value as Rule['mode'] }); navigate(field);
          }}>
            {(!item?.units || item.units === '%') && <><option value="used">{t('已用 %','Used %')}</option><option value="free">{t('剩餘 %','Free %')}</option></>}
            {item?.units !== '%' && <><option value="ratio">{t('用量 ÷ 總量','Used / total')}</option><option value="available">{t('剩餘量 ÷ 總量，反算已用','Free / total, inverted')}</option></>}
          </select>}
          <button type="button" aria-pressed={total} onClick={() => navigate(field,!total)}>
            {network ? t('頻寬','Speed') : t('總量','Total')} · {rule.totalKey ? items.find(i => i.key === rule.totalKey)?.name || t('來源暫無資料','Unavailable') : ratio ? t('必選','Required') : t('選用','Optional')}
          </button>
          {rule.totalKey && <button type="button" onClick={() => { change({ ...rule, totalKey: undefined }); navigate(field); }}>{t('移除總量','Clear total')}</button>}
        </div>}
        <input type="search" value={query} aria-label={t('搜尋來源','Search sources')} placeholder={total ? t('選擇總量項目','Select total') : t('搜尋名稱、Key 或單位','Search name, key or unit')}
          onChange={e => { search(e.target.value); more(35); }} />
        <div className={css.results} key={field + query + total}>
          {!matches.length && <p>{t('沒有符合的數值項目','No matching numeric items')}</p>}
          {matches.slice(0,limit).map(i => <button type="button" key={i.key} aria-pressed={i.key === (total ? rule?.totalKey : rule?.key)}
            onClick={() => select(i)}><span title={i.key}>{i.name}</span><b>{formatMetricDisplay(i.value, i.units)}</b></button>)}
          {matches.length > limit && <button type="button" onClick={() => more(limit+35)}>{t('顯示更多','Show more')}</button>}
        </div>
        {catalog.unavailable.includes(field) && rule?.key === catalog.rules[field]?.key && <small role="status">
          {t('目前無法使用這個來源，請重新選擇或恢復預設。','This source is unavailable. Choose another or reset.')}
        </small>}
        </>}
        {!showTables && !!compiled.issues.length && <div role="alert">{t('請檢查數值表格。','Check table entries.')}</div>}
        {error && <div role="alert">{error}</div>}
        <footer>
          {showTables ? <button type="button" disabled={!dirty} onClick={() => { setTables((catalog.rules.tables ?? []).map(draft)); resetEditor(n => n+1); fail(''); }}>{t('還原表格','Undo table edits')}</button> :
          <button type="button" disabled={!Object.keys(rules).length} onClick={() => { update({}); navigate(field); }}>{t('全部恢復預設','Reset all')}</button>}
          <button type="button" className={css.save} disabled={!dirty || incomplete || !!compiled.issues.length} onClick={save}>{busy ? t('儲存中…','Saving…') : t('儲存設定','Save changes')}</button>
        </footer>
      </fieldset>}
  </OrderDialog>;
}
