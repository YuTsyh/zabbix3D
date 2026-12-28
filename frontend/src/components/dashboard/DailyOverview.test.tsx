import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import type { CapacityRow } from '../../hooks/useCapacity';
import { buildOperations, type Health } from '../../lib/operations';
import DailyOverview from './DailyOverview';

afterEach(cleanup);
const now = 1_800_000_000_000;

function device(id: string, status: Health, age = 0) {
  const problems = status === 'CRITICAL' ? [{name:'Storage full', severity:5, clock:1}] : [];
  const host = { hostId:id, status, cachedAt:now-age*1000, metrics:{} };
  return { id, name:'Node ' + id, zabbixHostId:id, zabbixHostName:null, uPosition:null, status,
    assetModel:{ name:'Blade', type:'SERVER', heightU:1, glbPath:null },
    metrics:{ linkedHosts:[host], problems, cpu:null, memory:null, disk:null, netIn:null, netOut:null } };
}

function setup(devices: ReturnType<typeof device>[]) {
  const data = buildOperations([{ id:'a', name:'Room', width:8, depth:6, racks:[], devices }],0,30,{});
  return { lang:'en', workspace:'abc', source:'live' as const, data, pins:[] as string[],
    capacity:new Map<string, CapacityRow>(), now, maxAge:90, storageError:false,
    onOpen:vi.fn(), onDiagnose:vi.fn(), togglePin:vi.fn(), clearPins:vi.fn() };
}
const button = (name: string | RegExp) => screen.getByRole('button', {name});

test('daily alerts distinguish pending, expired and offline readings from verified current alerts', () => {
  const props = setup([device('1','CRITICAL',90),device('2','CRITICAL',91),device('3','UNKNOWN')]);
  const view = render(<DailyOverview {...props}/>);
  expect(button('1 Alerts')).toHaveAttribute('aria-pressed','true');
  expect(button('2 Data gaps')).toBeVisible();
  expect(screen.getByText('Storage full')).toBeVisible();
  fireEvent.click(button('Diagnose · Node 1'));
  expect(props.onDiagnose).toHaveBeenCalledWith('1');
  fireEvent.click(button('Locate · Node 1'));
  expect(props.onOpen).toHaveBeenCalledWith(props.data.byId.get('1'));
  fireEvent.click(button('Pin device · Node 1'));
  expect(props.togglePin).toHaveBeenCalledWith('1');
  fireEvent.click(button('2 Data gaps'));
  expect(screen.getByText('Stale · Previous alert · Storage full')).toBeVisible();
  expect(button('Locate · Node 3')).toBeVisible();
  for (const source of ['offline','pending','stale'] as const) {
    view.rerender(<DailyOverview {...props} source={source}/>);
    expect(button('— Alerts')).toBeVisible();
    expect(button('3 Data gaps')).toBeVisible();
  }
  fireEvent.click(button('— Alerts'));
  expect(screen.getByText(/Current alerts cannot be verified/)).toBeVisible();
});

test('a stale primary alert cannot mask or replace a fresh warning on a linked host', () => {
  const item = device('1','CRITICAL',1000);
  item.zabbixHostId = '1,2';
  item.metrics.linkedHosts.push(...device('2','WARNING').metrics.linkedHosts);
  const props = setup([item]);
  render(<DailyOverview {...props}/>);
  expect(button('1 Alerts')).toBeVisible();
  expect(button('Locate · Node 1')).toHaveAccessibleDescription('Warning');
  expect(screen.queryByText('Storage full')).toBeNull();
  fireEvent.click(button('1 Data gaps'));
  expect(button('Locate · Node 1')).toHaveAccessibleDescription('Stale');
});

test('capacity includes reached thresholds and the earliest forecast per pinned primary within seven days', () => {
  const props = setup(['1','2','3','4','5','6'].map(id => device(id,'OK')));
  props.pins = ['1','2','3','4','5','deleted'];
  function forecast(id: string, hours: number) {
    props.capacity.set(id, {id, binding:id, forecasts:[
      {metric:'cpu', quality:'ready', current:80, criticalHours:169},
      {metric:'memory', quality:'ready', current:90, criticalHours:hours},
      {metric:'disk', quality:'ready', current:10, criticalHours:null},
    ]});
  }
  forecast('1',168);
  forecast('2',40);
  props.capacity.get('2')!.forecasts[2] = {metric:'disk', quality:'sparse', current:97, criticalHours:0};
  forecast('3',169);
  forecast('4',24);
  props.capacity.get('4')!.forecasts[1].quality = 'noisy';
  forecast('5',24);
  props.capacity.get('5')!.binding = 'old';
  forecast('6',18);
  const view = render(<DailyOverview {...props}/>);
  expect(button('2 Capacity')).toHaveAttribute('aria-pressed','true');
  expect(screen.getByText('Disk · At or above 95%')).toBeVisible();
  expect(screen.getByText('Memory · 95% in ~168 h')).toBeVisible();
  expect(screen.getAllByRole('button',{name:/^Locate/})).toEqual([button('Locate · Node 2'), button('Locate · Node 1')]);
  fireEvent.click(button('Pinned 5'));
  fireEvent.click(button(/View more/));
  expect(button('Locate · Node 3')).toHaveFocus();
  fireEvent.click(button('Unpin device · Node 4'));
  expect(props.togglePin).toHaveBeenCalledWith('4');
  view.rerender(<DailyOverview {...props} pins={['1','2','3','5']}/>);
  expect(button('Locate · Node 5')).toHaveFocus();
  fireEvent.click(button('Clear pins'));
  expect(props.clearPins).toHaveBeenCalledOnce();
  view.rerender(<DailyOverview {...props} pins={[]}/>);
  expect(button('Pinned 0')).toHaveFocus();
});

test('incomplete or missing readings never report zero forecast risk', () => {
  const item = device('4','OK');
  item.metrics.linkedHosts = [];
  const props = setup([item,device('5','OK')]);
  props.pins = ['4','5'];
  props.capacity.set('4',{id:'4', binding:'4', forecasts:[{metric:'disk',current:96,quality:'ready',criticalHours:0}]});
  props.capacity.set('5',{id:'5', binding:'5', forecasts:[]});
  render(<DailyOverview {...props} storageError/>);
  expect(screen.getByText('Missing readings')).toBeVisible();
  expect(screen.getByRole('status')).toHaveTextContent('could not be saved');
  fireEvent.click(button('— Capacity'));
  expect(screen.getByText(/Incomplete trends · 2/)).toBeVisible();
  expect(screen.queryByText(/No 95% crossings/)).toBeNull();
  fireEvent.click(button('Daily overview'));
  expect(button('Daily overview')).toHaveAttribute('aria-expanded','false');
  expect(screen.queryByRole('button',{name:/Capacity/})).toBeNull();
});

test('sample devices do not validate offline hosts and the pin limit leaves unpin available', () => {
  const samples = Array.from({length:13},(_,i) => device('demo:'+i,'CRITICAL',86400));
  const props = setup([...samples,device('9','CRITICAL')]);
  props.pins = samples.slice(1).map(row=>row.id);
  render(<DailyOverview {...props} lang="zh" source="demo"/>);
  expect(button('13 需要處理')).toBeVisible();
  expect(button('1 過期或缺漏')).toBeVisible();
  expect(button('最多可釘選 12 台設備 · Node demo:0')).toBeDisabled();
  expect(button('取消釘選 · Node demo:1')).toBeEnabled();
});
