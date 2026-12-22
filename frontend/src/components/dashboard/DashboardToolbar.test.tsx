import { fireEvent, render, screen } from '@testing-library/react';
import { expect, test, vi } from 'vitest';
import DashboardToolbar from './DashboardToolbar';
import { LanguageProvider } from '../../context/LanguageContext';

test('search never sends a prompt, even when switching into AI, until the operator submits', async () => {
  HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  HTMLDialogElement.prototype.close = function () { this.open = false; };
  const fetcher = vi.fn(async (path: string, _init?: RequestInit) => Response.json(
    path === '/api/assistant' ? { enabled:true, revision:'rev', model:'unit', origin:'https://example.org' }
    : { answer:'Inspect [D1] and [D999]', conversation:'turn', observed:'2026-01-01T10:00:00Z',
      total:1, devices:[{ref:'D1',id:'dev'}] }));
  vi.stubGlobal('fetch', fetcher);
  const locate = vi.fn(), camera = vi.fn();
  try {
    render(<LanguageProvider><DashboardToolbar language="en" t={key => key}
      rooms={[{id:'lab', name:'Lab',width:5,depth:4}]} selectedRoomId="lab"
      onSelectRoom={vi.fn()} showDeviceLabels onToggleLabels={vi.fn()} canSync={false}
      syncComplete={false} syncingZabbix={false} onSyncZabbix={vi.fn()}
      searchQuery="What needs attention?" onSearchChange={vi.fn()} filteredDevices={[]}
      onSelectDeviceFromList={locate} getStatusColor={()=>'white'}
      assistant={{admin:false, deviceName:()=> 'Host A', camera, hasRack:()=>true}}
      overview={{ok:1,warning:0,critical:0,unknown:0}} /></LanguageProvider>);
    const input = screen.getByRole('combobox', { name:'searchPlaceholder' });
    fireEvent.focus(input);
    fireEvent.keyDown(input,{key:'Enter'});
    expect(fetcher).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button',{name:'Ask AI'}));
    const draft = await screen.findByRole('textbox',{name:'Question'});
    expect(draft).toHaveValue('What needs attention?');
    expect(screen.queryByRole('button',{name:'AI settings'})).toBeNull();
    expect(fetcher).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(draft,{key:'Enter',isComposing:true});
    expect(fetcher).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button',{name:'Send'}));
    await screen.findByText(/Inspect/);
    const [path, init] = fetcher.mock.calls[1];
    expect(path).toBe('/api/assistant/chat');
    expect(JSON.parse(String(init?.body))).toEqual({question:'What needs attention?',roomId:'lab',language:'en',revision:'rev'});
    expect(screen.queryByRole('button',{name:/D999/})).toBeNull();
    expect(camera).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button',{name:'Rear'}));
    expect(camera).toHaveBeenCalledWith('rear','dev');
    expect(locate).not.toHaveBeenCalled();
  } finally { vi.unstubAllGlobals(); }
});

test('a locked provider can be cleared by an admin only after explicit confirmation', async () => {
  HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  HTMLDialogElement.prototype.close = function () { this.open = false; };
  const fetcher = vi.fn(async (_path:string, init?:RequestInit) => init?.method === 'DELETE'
    ? Response.json({enabled:false,revision:'rev'}) : Response.json({error:'locked'},{status:503}));
  vi.stubGlobal('fetch',fetcher);
  try {
    const {default:AssistantPanel} = await import('./AssistantPanel');
    render(<LanguageProvider><AssistantPanel admin lang="en" initial="" deviceName={()=>undefined}
      locate={vi.fn()} close={vi.fn()}/></LanguageProvider>);
    await screen.findByRole('alert');
    fireEvent.click(screen.getByRole('button',{name:'Remove settings'}));
    expect(fetcher).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button',{name:'Confirm removal of settings and key'}));
    await screen.findByText('AI is currently off.');
    expect(fetcher.mock.calls[1][1]?.method).toBe('DELETE');
  } finally {vi.unstubAllGlobals();}
});

test('three status counts preview monitored devices and preserve click-to-filter', () => {
  const filter=vi.fn(), locate=vi.fn();
  render(<DashboardToolbar t={key=>key} language="en" rooms={[]} selectedRoomId="" onSelectRoom={vi.fn()}
    showDeviceLabels onToggleLabels={vi.fn()} canSync={false} syncComplete={false}
    syncingZabbix={false} onSyncZabbix={vi.fn()} searchQuery="" onSearchChange={vi.fn()} filteredDevices={[]}
    onSelectDeviceFromList={locate} getStatusColor={()=>'white'} onFilterStatus={filter}
    overview={{ok:0,warning:1,critical:0,unknown:25}}
    statusRows={{OK:[],CRITICAL:[],WARNING:[{id:'a',name:'Server A',room:{name:'Demo'},uPosition:2} as any]}}/>);
  const group=screen.getByRole('group',{name:'Device status across all rooms'});
  expect([...group.querySelectorAll('[data-health]')].map(node=>node.getAttribute('data-health'))).toEqual(['OK','WARNING','CRITICAL']);
  const warning=group.querySelector('[data-health=WARNING]')!;
  fireEvent.focus(warning);
  fireEvent.click(screen.getByRole('button',{name:/Server A/}));
  expect(locate).toHaveBeenCalledWith({id:'a'});
  fireEvent.click(warning);
  expect(filter).toHaveBeenCalledWith('WARNING');
});
test('viewer search supports keyboard selection, Escape, and floor devices', () => {
  const select = vi.fn();
  const change = vi.fn();
  render(<DashboardToolbar
    t={key => key} language="en" rooms={[]} selectedRoomId="" onSelectRoom={vi.fn()}
    showDeviceLabels onToggleLabels={vi.fn()} canSync={false} syncComplete={false}
    syncingZabbix={false} onSyncZabbix={vi.fn()} searchQuery="server" onSearchChange={change}
    filteredDevices={[
      { id: 'a', name: 'Server A', rackName: 'Rack A', uPosition: 2 },
      { id: 'b', name: 'Server B', rackName: 'Floor', uPosition: null },
    ]}
    onSelectDeviceFromList={select} getStatusColor={() => 'white'}
    overview={{ ok: 2, warning: 0, critical: 0, unknown: 0 }}
  />);
  expect(screen.queryByText('syncZabbix')).toBeNull();
  const input = screen.getByRole('combobox', { name: 'searchPlaceholder' });
  fireEvent.focus(input);
  fireEvent.keyDown(input, { key: 'ArrowUp' });
  const selected = screen.getByRole('option', { selected: true, name: /Server B/ });
  expect(input).toHaveAttribute('aria-activedescendant', selected.id);
  expect(selected).not.toHaveTextContent('null');
  fireEvent.keyDown(input, { key: 'Enter' });
  expect(select).toHaveBeenCalledWith(expect.objectContaining({ id: 'b' }));
  fireEvent.keyDown(input, { key: 'Escape' });
  expect(change).toHaveBeenLastCalledWith('');
  fireEvent.blur(input);
  expect(input).toHaveAttribute('aria-expanded', 'false');
});
