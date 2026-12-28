import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import { buildOperations } from '../../lib/operations';
import OperationsPanel from './OperationsPanel';

afterEach(cleanup);

test('a large inspection queue expands in order and restores the page of the last inspected device', () => {
  const devices = Array.from({length:1000}, (_,index) => ({
    id:'unit-'+index, name:'Unit '+index, zabbixHostId:String(index+1), zabbixHostName:null, uPosition:null, status:'OK' as const,
    assetModel:{name:'Blade',type:'SERVER',heightU:1,glbPath:null},
  }));
  const data = buildOperations([{id:'a',name:'Room',width:8,depth:6,racks:[],devices}],0,30,{});
  const onOpen = vi.fn();
  const props = {lang:'en',data,onOpen,onFilter:vi.fn(),days:30,snapshot:'',stale:false,demo:false};
  const view = render(<OperationsPanel {...props} filter="all"/>);
  const ids = () => Array.from(view.container.querySelectorAll<HTMLButtonElement>('[data-device]'),el=>el.dataset.device);
  const order = data.lists.all.map(row=>row.id);
  expect(order).toHaveLength(1000);
  expect(ids()).toEqual(order.slice(0,50));
  fireEvent.click(screen.getByRole('button',{name:/Show more/}));
  expect(ids()).toEqual(order.slice(0,100));
  expect(document.activeElement).toHaveAttribute('data-device',order[50]);
  fireEvent.click(document.activeElement!);
  expect(onOpen).toHaveBeenCalledWith(data.lists.all[50], data.lists.all);
  view.unmount();
  render(<OperationsPanel {...props} filter="all" restoreId={order[50]}/>);
  expect(document.querySelector('[data-device="'+order[50]+'"]')).toBeInTheDocument();
  expect(screen.getAllByRole('listitem')).toHaveLength(100);
});
