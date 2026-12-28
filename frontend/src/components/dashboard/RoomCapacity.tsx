import { useId, useMemo, useState } from 'react';
import { rackCapacityText as text } from '../../i18n/rackCapacity';
import type { RoomData } from '../scene/roomTypes';
import { capacity, unitRange, type Occupied } from './capacity';
import css from './RoomCapacity.module.css';

type Search = { units: string; network: string };
type Props = {
  room: RoomData;
  lang: string;
  ports?: Occupied;
  initial?: Search;
  onRack: (id: string, search: Search) => void;
};

export default function RoomCapacity(props: Props) {
  return <Planner key={props.room.id} {...props}/>;
}

function Planner({ room, lang, ports, initial, onRack }: Props) {
  const [open, setOpen] = useState(!!initial);
  const [units, setUnits] = useState(initial?.units ?? '1');
  const [network, setNetwork] = useState(initial?.network ?? '0');
  const panel = useId();
  const racks = useMemo(() => open ? room.racks.map(rack => ({
    id: rack.id, name: rack.name, ...capacity(rack, ports),
  })) : [], [open, room.racks, ports]);
  const badPlacement = racks.filter(r => r.free === null).length;
  const missingPorts = racks.filter(r => r.freePorts === null).length;
  const summary = [
    ['space', badPlacement ? '—' : racks.reduce((sum, r) => sum + (r.free ?? 0), 0) + 'U'],
    ['largest', badPlacement ? '—' : racks.reduce((best, r) => Math.max(best, r.largest ?? 0), 0) + 'U'],
    ['ports', missingPorts ? '—' : racks.reduce((sum, r) => sum + (r.freePorts ?? 0), 0)],
  ] as const;
  const size = Number(units), needed = Number(network);
  const valid = network !== '' && Number.isSafeInteger(size) && size >= 1 && Number.isSafeInteger(needed) && needed >= 0;
  const matches = valid ? racks.filter(r => r.largest !== null && r.largest >= size &&
    (!needed || (r.freePorts !== null && r.freePorts >= needed))) : [];

  return <section className={css.planner} data-room-capacity="">
    <button type="button" data-capacity-toggle="" className={css.toggle} aria-expanded={open}
      aria-controls={panel} onClick={() => setOpen(!open)}>
      <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
        <path d={open ? 'm2 4 4 4 4-4' : 'm4 2 4 4-4 4'} fill="none" stroke="currentColor" strokeWidth="1.6"/>
      </svg>
      {text(lang, 'title')}
      <span title={room.name}>{room.name}</span>
    </button>
    <div id={panel} hidden={!open}>
      {!racks.length ? <p>{text(lang, 'empty')}</p> : <>
        <dl data-capacity-summary="" className={css.summary}>
          {summary.map(([key, value]) => <div key={key}>
            <dt>{text(lang, key)}</dt><dd>{value}</dd>
          </div>)}
        </dl>
        <div className={css.filters}>
          <label>{text(lang, 'units')}
            <input type="number" min="1" inputMode="numeric" data-capacity-u=""
              value={units} onChange={e => setUnits(e.target.value)}/>
          </label>
          <label>{text(lang, 'needed')}
            <input type="number" min="0" inputMode="numeric" data-capacity-ports=""
              value={network} onChange={e => setNetwork(e.target.value)}/>
          </label>
        </div>
        <p>{text(lang, 'scope')}</p>
        {!!badPlacement && <p className={css.warning}>{text(lang, 'excluded', { n: badPlacement })}</p>}
        {!!missingPorts && <p className={css.warning}>{ports
          ? text(lang, 'unknown', { n: missingPorts }) : text(lang, 'offline')}</p>}
        <p role="status">{valid ? text(lang, 'match', { n: matches.length, total: racks.length }) : text(lang, 'invalid')}</p>
        <ul className={css.racks}>
          {matches.map(r => <li key={r.id}>
            <button type="button" data-capacity-rack={r.id} onClick={() => onRack(r.id, { units, network })}>
              <strong>{r.name}</strong>
              <span>{text(lang, 'locate')} <span aria-hidden="true">↗</span></span>
              <small>{unitRange(r.start, r.start + (r.largest ?? 0) - 1)} · {text(lang, 'free', { n: r.free })}
                {' · '}{text(lang, 'portCount', { n: r.freePorts ?? '—' })}</small>
            </button>
          </li>)}
        </ul>
      </>}
    </div>
  </section>;
}
