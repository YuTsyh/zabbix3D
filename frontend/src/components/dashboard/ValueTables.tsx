import { monitoringText } from '../../i18n/monitoring';
import { useState } from 'react';
import { createPortal } from 'react-dom';
import { OrderDialog } from '../OrderDialog';
import { formatReading, type Snapshot } from './tableReadings';
import css from './ValueTables.module.css';

function Values({ table, lang }: { table: Snapshot; lang: string }) {
  return <div className={css.scroll} tabIndex={0} role="region" aria-label={table.title}>
    <table className={css.values} aria-label={table.title}>
      {table.headers.some(Boolean) && <thead><tr>{table.headers.map((h,i) => <th key={i} scope="col">{h}</th>)}</tr></thead>}
      <tbody>{table.rows.map((row,r) => <tr key={r}>{row.map((cell,c) =>
        <td key={c}>{cell.map((part,i) => typeof part === 'string' ? part :
          <strong key={i} title={part ? undefined : monitoringText(lang, 'valueTables.unavailable')}>{formatReading(part,table.digits)}</strong>)}</td>
      )}</tr>)}</tbody>
    </table>
  </div>;
}

export function ValueTables({ tables, name, lang, tools }: {
  tables: Snapshot[]; name: string; lang: string; tools?: React.ReactNode;
}) {
  const [large, open] = useState(false);
  return <div className={css.cards}>
    {tables.map((table,i) => <section key={i}>
      <button type="button" className={css.title} aria-haspopup="dialog" onClick={()=>open(true)}>
        {table.title}<span aria-hidden="true">⤢</span>
      </button>
      <Values table={table} lang={lang}/>
    </section>)}
    {large && createPortal(<OrderDialog wide tools={tools} title={name + (monitoringText(lang, 'valueTables.readings'))} close={() => open(false)}>
      <div className={css.full}>{tables.map((table,i) => <section key={i}>
        <h3>{table.title}</h3><Values table={table} lang={lang}/>
      </section>)}</div>
    </OrderDialog>,document.body)}
  </div>;
}
