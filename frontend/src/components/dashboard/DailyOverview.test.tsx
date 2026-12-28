import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, expect, test, vi } from 'vitest';
import type { CapacityRow } from '../../hooks/useCapacity';
import type { DailySource, PanelFilter } from '../../lib/daily';
import { buildOperations, type Health, type OperationRow, type Operations } from '../../lib/operations';
import OperationsPanel from './OperationsPanel';

vi.mock('./OperationsCenter', () => ({
  default: ({ data, initialDevice, locate }: {
    data: Operations; initialDevice: string; locate: (row: OperationRow) => void;
  }) => <button onClick={() => locate(data.byId.get(initialDevice)!)}>Locate diagnosis {initialDevice}</button>,
}));

afterEach(cleanup);
const now = 1_800_000_000_000;

function device(id: string, status: Health, age = 0) {
  const problems = status === 'CRITICAL' ? [{name:'Storage full', severity:5, clock:1}] : [];
  const host = { hostId:id, status, cachedAt:now-age*1000, metrics:{} };
  return { id, name:'Node ' + id, zabbixHostId:id, zabbixHostName:null, uPosition:null, status,
    assetModel:{ name:'Blade', type:'SERVER', heightU:1, glbPath:null },
    metrics:{ linkedHosts:[host], problems, cpu:null, memory:null, disk:null, netIn:null, netOut:null } };
}

function setup(devices: Array<ReturnType<typeof device> & {contractEndDate?: string}>) {
  const data = buildOperations([{ id:'a', name:'Room', width:8, depth:6, racks:[], devices }],0,30,{});
  const daily = {
    source:'live' as DailySource, workspace:'abc', pins:[] as string[],
    capacity:new Map<string, CapacityRow>(), now, maxAge:90, storageError:false,
    togglePin:vi.fn(), clearPins:vi.fn(),
  };
  return { lang:'en', data, daily, days:30, snapshot:'', stale:false, demo:false, onOpen:vi.fn(), onLocate:vi.fn() };
}

function Panel(props: ReturnType<typeof setup>) {
  const [filter, setFilter] = useState<PanelFilter>('priority');
  return <OperationsPanel {...props} filter={filter} onFilter={setFilter}/>;
}

const filter = (name: PanelFilter) => document.querySelector<HTMLButtonElement>(
  name === 'pins' ? '[data-daily-filter="pins"]' : '[data-tour="ops-filters"] [data-filter="' + name + '"]',
)!;
const row = (id: string) => document.querySelector<HTMLElement>('[data-queue-row="' + id + '"]')!;
const ids = () => Array.from(document.querySelectorAll<HTMLButtonElement>('[data-device]'), b => b.dataset.device);

test('priority combines verified alerts and due contracts in one list keyed by device ID', () => {
  const both = { ...device('1','CRITICAL'), name:'Shared', contractEndDate:'1970-01-05' };
  const due = { ...device('2','OK'), name:'Shared', contractEndDate:'1970-01-02' };
  const props = setup([both, due, device('3','WARNING'), device('4','OK')]);
  render(<Panel {...props}/>);
  expect(filter('priority')).toHaveAttribute('aria-pressed','true');
  expect(document.querySelectorAll('[data-queue]')).toHaveLength(1);
  expect(ids()).toEqual(['1','3','2']);
  expect(screen.getAllByText('Shared')).toHaveLength(2);
  expect(screen.getAllByText(/Storage full/)).toHaveLength(1);
  expect(row('1')).toHaveTextContent('1970-01-05');
  expect(screen.queryByText(/Highest severity first/)).toBeNull();
  for (const [key, expected] of [
    ['attention', ['1','3']], ['contracts', ['2','1']], ['all', ['3','4','1','2']], ['priority', ['1','3','2']],
  ] as const) {
    fireEvent.click(filter(key));
    expect(filter(key)).toHaveAttribute('aria-pressed','true');
    expect(filter(key).querySelector('strong')).toHaveTextContent(String(expected.length));
    expect(ids()).toEqual(expected);
    expect(screen.getAllByRole('listitem')).toHaveLength(expected.length);
  }
});

test('daily alerts distinguish pending, expired and offline readings from current alerts', async () => {
  const props = setup([device('1','CRITICAL',90), device('2','CRITICAL',91), device('3','UNKNOWN')]);
  const view = render(<Panel {...props}/>);
  expect(filter('attention')).toHaveTextContent('1');
  expect(filter('issues')).toHaveTextContent('2');
  expect(ids()).toEqual(['1']);
  fireEvent.click(filter('attention'));
  expect(row('1')).toHaveTextContent('Storage full');
  fireEvent.click(row('1').querySelector('[data-queue-diagnose]')!);
  fireEvent.click(await screen.findByRole('button', {name:'Locate diagnosis 1'}));
  const first = props.data.byId.get('1');
  expect(props.onLocate).toHaveBeenCalledWith(first);
  fireEvent.click(row('1').querySelector('[data-device]')!);
  expect(props.onOpen).toHaveBeenCalledWith(first, [first]);
  fireEvent.click(row('1').querySelector('[data-pin-device]')!);
  expect(props.daily.togglePin).toHaveBeenCalledWith('1');
  fireEvent.click(filter('issues'));
  expect(ids()).toEqual(['2','3']);
  expect(row('2')).toHaveTextContent(/Stale.*Previous alert.*Storage full/);
  for (const source of ['offline','pending','stale'] as const) {
    view.rerender(<Panel {...props} daily={{...props.daily, source}}/>);
    expect(filter('attention')).toHaveTextContent('—');
    expect(filter('issues')).toHaveTextContent('3');
    expect(ids()).toEqual(['1','2','3']);
  }
  fireEvent.click(filter('attention'));
  expect(ids()).toEqual([]);
  expect(screen.getByText(/Current alerts cannot be verified/)).toBeVisible();
});

test('a fresh linked warning appears once even when the overall device state is unknown', () => {
  const mixed = device('1','UNKNOWN');
  mixed.zabbixHostId = '1,2';
  mixed.metrics.linkedHosts.push(...device('2','WARNING').metrics.linkedHosts);
  const props = setup([{ ...mixed, contractEndDate:'1970-01-05' }, device('3','CRITICAL')]);
  render(<Panel {...props}/>);
  expect(ids()).toEqual(['3','1']);
  expect(row('1')).toHaveTextContent('Warning');
  expect(row('1')).toHaveTextContent('1970-01-05');
  fireEvent.click(filter('attention'));
  expect(ids()).toEqual(['3','1']);
  fireEvent.click(filter('issues'));
  expect(ids()).toEqual(['1']);
});

test('a stale primary alert cannot mask or replace a fresh warning on a linked host', () => {
  const item = device('1','CRITICAL',1000);
  item.zabbixHostId = '1,2';
  item.metrics.linkedHosts.push(...device('2','WARNING').metrics.linkedHosts);
  render(<Panel {...setup([item])}/>);
  expect(filter('attention')).toHaveTextContent('1');
  fireEvent.click(filter('attention'));
  expect(row('1')).toHaveTextContent('Warning');
  expect(row('1')).not.toHaveTextContent('Storage full');
  fireEvent.click(filter('issues'));
  expect(row('1')).toHaveTextContent('Stale');
});

test('capacity includes reached thresholds and the earliest forecast per pinned primary within seven days', () => {
  const props = setup(['1','2','3','4','5','6'].map(id => device(id,'OK')));
  const { daily } = props;
  daily.pins = ['1','2','3','4','5','deleted'];
  function forecast(id: string, hours: number) {
    daily.capacity.set(id, {id, binding:id, forecasts:[
      {metric:'cpu', quality:'ready', current:80, criticalHours:169},
      {metric:'memory', quality:'ready', current:90, criticalHours:hours},
      {metric:'disk', quality:'ready', current:10, criticalHours:null},
    ]});
  }
  forecast('1',168);
  forecast('2',40);
  daily.capacity.get('2')!.forecasts[2] = {metric:'disk', quality:'sparse', current:97, criticalHours:0};
  forecast('3',169);
  forecast('4',24);
  daily.capacity.get('4')!.forecasts[1].quality = 'noisy';
  forecast('5',24);
  daily.capacity.get('5')!.binding = 'old';
  forecast('6',18);
  const view = render(<Panel {...props}/>);
  expect(filter('capacity')).toHaveTextContent('2');
  fireEvent.click(filter('capacity'));
  expect(ids()).toEqual(['2','1']);
  expect(row('2')).toHaveTextContent('Disk · At or above 95%');
  expect(row('1')).toHaveTextContent('Memory · 95% in ~168 h');
  expect(filter('pins')).toHaveTextContent('5');
  fireEvent.click(filter('pins'));
  expect(ids()).toEqual(['1','2','3','4','5']);
  fireEvent.click(row('4').querySelector('[data-pin-device]')!);
  expect(daily.togglePin).toHaveBeenCalledWith('4');
  view.rerender(<Panel {...props} daily={{...daily, pins:['1','2','3','5']}}/>);
  expect(row('5').querySelector('[data-device]')).toHaveFocus();
  fireEvent.click(screen.getByRole('button', {name:'Clear pins'}));
  expect(daily.clearPins).toHaveBeenCalledOnce();
  view.rerender(<Panel {...props} daily={{...daily, pins:[]}}/>);
  expect(filter('pins')).toHaveFocus();
  expect(ids()).toEqual([]);
});

test('incomplete or missing readings never report zero forecast risk', () => {
  const item = device('4','OK');
  item.metrics.linkedHosts = [];
  const { daily, ...props } = setup([item,device('5','OK')]);
  daily.pins = ['4','5'];
  daily.capacity.set('4',{id:'4', binding:'4', forecasts:[{metric:'disk',current:96,quality:'ready',criticalHours:0}]});
  daily.capacity.set('5',{id:'5', binding:'5', forecasts:[]});
  render(<Panel {...props} daily={{...daily, storageError:true}}/>);
  fireEvent.click(filter('issues'));
  expect(row('4')).toHaveTextContent('Missing readings');
  expect(screen.getByText(/could not be saved/)).toBeVisible();
  expect(filter('capacity')).toHaveTextContent('—');
  fireEvent.click(filter('capacity'));
  expect(screen.getByText(/Incomplete trends · 2/)).toBeVisible();
  expect(screen.queryByText(/No 95% crossings/)).toBeNull();
});

test('sample devices do not validate offline hosts and the pin limit leaves unpin available', () => {
  const samples = Array.from({length:13},(_,i) => device('demo:'+i,'CRITICAL',86400));
  const { daily, ...props } = setup([...samples,device('9','CRITICAL')]);
  daily.pins = samples.slice(1).map(row=>row.id);
  render(<Panel {...props} lang="zh" daily={{...daily, source:'demo'}}/>);
  expect(filter('attention')).toHaveTextContent('13');
  expect(filter('issues')).toHaveTextContent('1');
  expect(row('demo:0').querySelector('[data-pin-device]')).toBeDisabled();
  expect(row('demo:1').querySelector('[data-pin-device]')).toBeEnabled();
});
