import { monitoringText } from '../../i18n/monitoring';
import { useMemo, useState } from 'react';
import { expression, formatReading, presets, type Draft, type Item, type compile } from './tableReadings';
import css from './ValueTables.module.css';

type Props = {
  lang: string; items: Item[]; tables: Draft[]; change: (tables: Draft[]) => void;
  result: ReturnType<typeof compile>;
};

export function TableEditor({ lang, items, tables, change, result }: Props) {
  const [index, select] = useState(0);
  const [row, setRow] = useState(0);
  const [col, setCol] = useState(0);
  const [query, search] = useState('');
  const [limit, more] = useState(35);
  const [append, combine] = useState(false);
  const [advanced, expand] = useState(false);
  const [confirm, ask] = useState(false);
  const byKey = useMemo(() => new Map(items.map(i => [i.key, i])), [items]);
  const templates = useMemo(() => presets(items, lang), [items, lang]);
  const blank = (n: number): Draft => ({ title: monitoringText(lang, 'tableEditor.readings') + ' ' + n, digits: 4, headers: [''], rows: [['']] });
  const table = tables[index] ?? blank(1);
  const selected = table.rows[row][col];
  const compiled = result.tables[index]?.rows[row][col] ?? [];
  const refs = compiled.flatMap(p => typeof p === 'string' ? [] : [p.key]);
  const problem = result.issues.find(i => i.table === index) ?? result.issues[0];
  const warnings = {
    host: monitoringText(lang, 'tableEditor.hostMismatchSelectFromTheCatalog'),
    invalid: monitoringText(lang, 'tableEditor.chooseAnItemOrCheckTheLast'),
    unknown: monitoringText(lang, 'tableEditor.itemNotFoundOnThisHost'),
    empty: monitoringText(lang, 'tableEditor.nameTheTableAndSelectAReading'),
    size: monitoringText(lang, 'tableEditor.splitThisContentIntoMultipleCells'),
  };
  const matches = useMemo(() => {
    const words = query.trim().toLowerCase().split(/\s+/);
    return items.filter(i => {
      const haystack = (i.name + ' ' + (i.originalName ?? '') + ' ' + i.key + ' ' + i.units).toLowerCase();
      return words.every(word => haystack.includes(word));
    });
  }, [query,items]);
  function focus(r: number, c: number) { setRow(r); setCol(c); combine(false); expand(false); ask(false); }
  function switchTo(i: number) { select(i); focus(0, 0); }
  function update(patch: Partial<Draft>) {
    ask(false);
    const next = tables.slice();
    next[index] = { ...table, ...patch };
    change(next);
  }
  function add(next: Draft) { change([...tables, next]); switchTo(tables.length); }
  function fill(text: string, label?: string) {
    const rows = table.rows.map(r => r.slice());
    const headers = [...table.headers];
    rows[row][col] = text;
    if (label && rows.length === 1 && (!headers[col] || headers[col] === byKey.get(refs[0])?.name.slice(0,64))) headers[col] = label.slice(0,64);
    update({ rows, headers });
  }
  function pick(item: Item) {
    const previous = byKey.get(refs[0])?.name || '';
    const group = previous.split(':')[0];
    const sameStore = item.datastore && item.datastore === byKey.get(refs[0])?.datastore;
    const label = !append ? item.name : sameStore ? item.datastore
      : group && item.name.startsWith(group + ':') ? group : previous + ' / ' + item.name;
    fill((append && selected ? selected + ' / ' : '') + expression(item.key), label);
    combine(false);
    if (!append) {
      const next = table.rows.flat().findIndex((s, i) => !s && i > row * table.headers.length + col);
      if (next >= 0) focus(Math.floor(next / table.headers.length), next % table.headers.length);
    }
  }
  function addPool(pool: Draft, poolRow: string[]) {
    const same = table.headers.join('|') === pool.headers.join('|') && table.rows.length < 64;
    if (same) {
      if (table.rows.some(r => r[2] === poolRow[2])) return;
      update({ rows: [...table.rows, poolRow] }); focus(table.rows.length, 0);
    } else if (tables.length < 8) add({ ...pool, rows: [poolRow] });
  }
  const pools = templates.filter(p => p.rows[0].some(s => s.includes(',pfree]')));
  const poolRows = pools.flatMap(p => p.rows.map(r => ({ p, r }))).filter(({ r }) =>
    r.join(' ').toLowerCase().includes(query.trim().toLowerCase()));
  const quick = templates.filter(p => !tables.some(saved => JSON.stringify(saved.rows) === JSON.stringify(p.rows)));
  return <div className={css.layout}>
    <div className={css.builder}>
      <div className={css.line}>
        {tables.map((table,i) => <button type="button" key={i} aria-pressed={i === index}
          onClick={() => switchTo(i)}>{table.title || i+1}</button>)}
        {tables.length > 0 && tables.length < 8 && <button type="button" onClick={() => add(blank(tables.length+1))}>{monitoringText(lang, 'tableEditor.table')}</button>}
      </div>
      {quick.length > 0 && tables.length < 8 && <div className={css.line}>
        <small>{monitoringText(lang, 'tableEditor.quickTables')}</small>
        {quick.map(p => <button type="button" key={p.title} onClick={() => add(p)}>＋ {p.title}</button>)}
      </div>}
      <div className={css.line}>
        <input aria-label={monitoringText(lang, 'tableEditor.tableName')} maxLength={80} value={table.title}
          onChange={e => update({ title: e.target.value })} />
        <select aria-label={monitoringText(lang, 'tableEditor.precision')} value={table.digits} onChange={e => update({ digits: Number(e.target.value) })}>
          {[0,1,2,3,4,5,6].map(n => <option value={n} key={n}>{monitoringText(lang, 'tableEditor.decimalLimit', { n })}</option>)}
        </select>
      </div>
      <small>{monitoringText(lang, 'tableEditor.selectACellThenAReadingClear')}</small>
      <div className={css.scroll}>
        <table className={css.grid}>
          <thead><tr>{table.headers.map((h,c) => <th scope="col" key={c}>
            <input placeholder={monitoringText(lang, 'tableEditor.heading')} value={h} maxLength={64} aria-label={monitoringText(lang, 'tableEditor.heading2')+(c+1)}
              onChange={e => update({ headers: table.headers.map((s,i) => i===c ? e.target.value : s) })}/>
          </th>)}</tr></thead>
          <tbody>{table.rows.map((cells,r) => <tr key={r}>{cells.map((cell,c) => {
            const parts = result.tables[index]?.rows[r][c];
            return <td key={c}><button type="button" aria-pressed={row === r && col === c}
              aria-label={monitoringText(lang, 'tableEditor.cellLocation', { r: r+1, c: c+1 })}
              onClick={() => focus(r,c)}>
              {!cell ? '＋' : !parts?.length ? '⚠' : parts.map((part,i) => typeof part === 'string' ? part :
                <strong key={i}>{formatReading(byKey.get(part.key) ?? null, table.digits)}</strong>)}
            </button></td>;
          })}</tr>)}</tbody>
        </table>
      </div>
      <div className={css.line}>
        <button type="button" disabled={table.rows.length>=64} onClick={() => {
          update({ rows: [...table.rows,table.headers.map(() => '')] }); focus(table.rows.length,0);
        }}>{monitoringText(lang, 'tableEditor.row')}</button>
        <button type="button" disabled={table.headers.length>=16} onClick={() => {
          update({ headers: [...table.headers,''], rows: table.rows.map(r => [...r,'']) }); focus(row,table.headers.length);
        }}>{monitoringText(lang, 'tableEditor.column')}</button>
        {table.rows.length>1 && <button type="button" onClick={() => {
          update({ rows: table.rows.filter((_,i) => i !== row) }); focus(Math.max(0,row-1), col);
        }}>{monitoringText(lang, 'tableEditor.removeRow')}</button>}
        {table.headers.length>1 && <button type="button" onClick={() => {
          update({ headers: table.headers.filter((_,i) => i !== col), rows: table.rows.map(r => r.filter((_,i) => i !== col)) });
          focus(row, Math.max(0,col-1));
        }}>{monitoringText(lang, 'tableEditor.removeColumn')}</button>}
      </div>
      {refs.length > 0 ? <div className={css.chosen}>
        {refs.map((key,i) => <span key={i}>{byKey.get(key)?.name || monitoringText(lang, 'tableEditor.sourceUnavailable')}</span>)}
        <div className={css.line}>
          <button type="button" aria-pressed={append} onClick={() => combine(!append)}>{monitoringText(lang, 'tableEditor.appendReading')}</button>
          <button type="button" onClick={() => { fill(''); combine(false); }}>{monitoringText(lang, 'tableEditor.clearCell')}</button>
        </div>
      </div> : !advanced && <input placeholder={monitoringText(lang, 'tableEditor.orEnterATextLabel')} aria-label={monitoringText(lang, 'tableEditor.cellLabel')}
        value={selected} maxLength={4096} onChange={e => fill(e.target.value)} />}
      <div className={css.line}>
        <button type="button" aria-expanded={advanced} onClick={() => expand(!advanced)}>{monitoringText(lang, 'tableEditor.advancedExpression')}</button>
        {tables.length > 0 && <button type="button" onClick={() => {
          if (!confirm) return ask(true);
          change(tables.filter((_,i) => i !== index)); switchTo(Math.max(0,index-1));
        }}>{confirm ? monitoringText(lang, 'tableEditor.confirmRemoval') : monitoringText(lang, 'tableEditor.removeTable')}</button>}
      </div>
      {advanced && <><textarea aria-label={monitoringText(lang, 'tableEditor.expression')} rows={3} value={selected} onChange={e => fill(e.target.value)}
        placeholder="{?last(//system.cpu.util)}" />
        <small>{monitoringText(lang, 'tableEditor.useLastForThisHostCombineText')}</small></>}
      {problem && <div role="alert">{tables[problem.table]?.title} [{problem.row+1}, {problem.col+1}] · {warnings[problem.reason]}</div>}
    </div>
    <div className={css.picker}>
      <input type="search" aria-label={monitoringText(lang, 'tableEditor.searchReadings')} placeholder={monitoringText(lang, 'tableEditor.searchNameMountOrUnit')}
        value={query} onChange={e => { search(e.target.value); more(35); }} />
      <small>{append ? monitoringText(lang, 'tableEditor.appendToThisCell') : monitoringText(lang, 'tableEditor.pickAReadingForThisCell')}</small>
      <div className={css.choices} key={query}>
        {poolRows.length>0 && <small>{monitoringText(lang, 'tableEditor.addACompleteRow')}</small>}
        {poolRows.slice(0,limit).map(({p,r}) => <button type="button" key={r[2]} onClick={() => addPool(p,r)}
          disabled={table.rows.some(row=>row[2]===r[2]) || (tables.length >= 8 && (table.rows.length>=64 || table.headers.join('|') !== p.headers.join('|')))}>
          <span>＋ {r[0]}</span><small>{monitoringText(lang, 'tableEditor.capacityAndFree')}</small>
        </button>)}
        {!matches.length && !poolRows.length && <p>{monitoringText(lang, 'tableEditor.noMatchingReadings')}</p>}
        {matches.slice(0,limit).map(i => <button type="button" key={i.key} aria-pressed={refs.includes(i.key)}
          onClick={() => pick(i)}><span>{i.name}</span><b>{formatReading(i,table.digits)}</b></button>)}
        {Math.max(matches.length, poolRows.length)>limit && <button type="button" onClick={()=>more(limit+35)}>{monitoringText(lang, 'tableEditor.more')}</button>}
      </div>
    </div>
  </div>;
}
