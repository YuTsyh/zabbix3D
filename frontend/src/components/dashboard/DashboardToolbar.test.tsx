import { fireEvent, render, screen } from '@testing-library/react';
import { expect, test, vi } from 'vitest';
import DashboardToolbar from './DashboardToolbar';
import {ViewTools} from './ViewTools';
import { LanguageProvider } from '../../context/LanguageContext';

test('search shortcut and manual AI switch do not send a prompt until submitted', async () => {
  HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  HTMLDialogElement.prototype.close = function () { this.open = false; };
  const fetcher = vi.fn(async (path: string, _init?: RequestInit) => Response.json(
    path === '/api/assistant?roomId=lab' ? { enabled:true, revision:'rev', model:'unit', origin:'https://example.org' }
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
    fireEvent.keyDown(document,{key:'/'});
    expect(input).toHaveFocus();
    fireEvent.keyDown(input,{key:'Enter',isComposing:true});
    expect(fetcher).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button',{name:'Ask AI'}));
    const draft = await screen.findByRole('textbox',{name:'Question'});
    expect(draft.closest('[data-tour="toolbar-search"]')).toBeTruthy();
    expect(screen.queryByRole('dialog')).toBeNull();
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
  fireEvent.keyDown(input, { key: 'Tab' });
  expect(screen.getByRole('option',{selected:true,name:/Server A/})).toHaveTextContent('Server A');
  fireEvent.keyDown(input, { key: 'Tab' });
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

test('camera restores the per-room home only, context menu edits that home', () => {
  HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  HTMLDialogElement.prototype.close = function () { this.open = false; };
  const fit=vi.fn(), go=vi.fn();
  const view={position:[1,2,3],target:[1,1,1]};
  const tools=(id:string,workspace='a'.repeat(64))=><ViewTools key={id+workspace} workspace={workspace} lang="en" admin={false} fit={fit} go={go}
    room={{id,name:id,racks:[]} as any} camera={{current:view as any}}/>;
  const {rerender,container}=render(tools('Lab'));
  const trigger=()=>container.querySelector('button')!;
  fireEvent.click(trigger());
  expect(fit).toHaveBeenCalledOnce();
  expect(screen.queryByRole('dialog')).toBeNull();
  fireEvent.contextMenu(trigger());
  fireEvent.click(screen.getByRole('button',{name:'Set current view as default'}));
  rerender(tools('Other'));
  fireEvent.click(trigger());
  expect(fit).toHaveBeenCalledTimes(2);
  rerender(tools('Lab','b'.repeat(64)));
  fireEvent.click(trigger());
  expect(fit).toHaveBeenCalledTimes(3);
  rerender(tools('Lab'));
  fireEvent.click(trigger());
  expect(go).toHaveBeenCalledWith(view);
  fireEvent.keyDown(trigger(),{key:'F10',shiftKey:true});
  fireEvent.click(screen.getByRole('button',{name:'Reset default'}));
  (screen.getByRole('dialog') as HTMLDialogElement).close();
  fireEvent.click(trigger());
  expect(fit).toHaveBeenCalledTimes(4);
});

test('AI placeholder fills with Tab once, never posts and restores search with Escape', async()=>{
  const fetcher=vi.fn(async()=>Response.json({enabled:true,revision:'rev',model:'unit',origin:'https://example.org'}));
  vi.stubGlobal('fetch',fetcher);
  try {
    render(<LanguageProvider><DashboardToolbar t={key=>key} language="en" rooms={[{id:'lab', name:'Lab',width:5,depth:4}]} selectedRoomId="lab"
      onSelectRoom={vi.fn()} showDeviceLabels onToggleLabels={vi.fn()} canSync={false} syncComplete={false}
      syncingZabbix={false} onSyncZabbix={vi.fn()} searchQuery="" onSearchChange={vi.fn()} filteredDevices={[]}
      assistant={{admin:false,deviceName:()=>undefined}} onSelectDeviceFromList={vi.fn()} getStatusColor={()=>'white'}
      overview={{ok:0,warning:0,critical:0,unknown:0}}/></LanguageProvider>);
    fireEvent.click(screen.getByRole('button',{name:'Ask AI'}));
    const draft=await screen.findByRole('textbox',{name:'Question'});
    const hint=draft.getAttribute('placeholder');
    expect(hint).toBeTruthy();
    fireEvent.keyDown(draft,{key:'Tab',shiftKey:true});
    expect(draft).toHaveValue('');
    fireEvent.keyDown(draft,{key:'Tab'});
    expect(draft).toHaveValue(hint);
    expect(fireEvent.keyDown(draft,{key:'Tab'})).toBe(true);
    fireEvent.keyDown(draft,{key:'Escape'});
    expect(screen.getByRole('combobox',{name:'searchPlaceholder'})).toBeVisible();
    expect(fetcher).toHaveBeenCalledTimes(1);
  } finally {vi.unstubAllGlobals();}
});

test.each([true,false])('no matches: Enter submits once only if enabled (%s)', async enabled=>{
  const fetcher=vi.fn(async(path:string)=>Response.json(path==='/api/assistant?roomId=lab'?
    {enabled,model:'local',origin:'https://example.org',revision:'abc'}:
    {answer:'Done',conversation:'turn',devices:[],total:0,observed:'2026-01-01T10:00:00Z'}));
  vi.stubGlobal('fetch',fetcher);
  try {
    render(<LanguageProvider><DashboardToolbar t={key=>key} language="en" rooms={[{id:'lab',name:'Lab',width:5,depth:4}]}
      selectedRoomId="lab" onSelectRoom={vi.fn()} showDeviceLabels onToggleLabels={vi.fn()} canSync={false} syncComplete={false}
      syncingZabbix={false} onSyncZabbix={vi.fn()} searchQuery="Anything urgent?" onSearchChange={vi.fn()} filteredDevices={[]}
      assistant={{admin:false,deviceName:()=>undefined}} onSelectDeviceFromList={vi.fn()} getStatusColor={()=>'white'}
      overview={{ok:0,warning:0,critical:0,unknown:0}}/></LanguageProvider>);
    const input=screen.getByRole('combobox',{name:'searchPlaceholder'});
    fireEvent.focus(input);
    fireEvent.keyDown(input,{key:'Enter',repeat:true});
    expect(fetcher).not.toHaveBeenCalled();
    fireEvent.keyDown(input,{key:'Enter'});
    await screen.findByRole('textbox',{name:'Question'});
    if(enabled) await screen.findByText('Done');
    expect(fetcher).toHaveBeenCalledTimes(enabled?2:1);
  }finally{vi.unstubAllGlobals();}
});

test('navigation preserves room chat, while explicit scope changes isolate model context', async () => {
  const sent: Record<string,string>[]=[];
  const fetcher=vi.fn(async(path:string,init?:RequestInit)=>{
    if(path.startsWith('/api/assistant?roomId='))return Response.json({enabled:true,revision:'rev',model:'local'});
    if(init?.method==='DELETE')return Response.json({});
    const body=JSON.parse(String(init?.body));
    sent.push(body);
    return Response.json({conversation:'thread'+sent.length,observed:'2026-01-01T10:00:00Z',
      ...(body.deviceId ? {answer:'',kind:'noCritical',devices:[],total:0} :
        {answer:'Alert '+sent.length+' [D1]',devices:[{id:'a',ref:'D1'}],total:2})});
  });
  vi.stubGlobal('fetch',fetcher);
  const locate=vi.fn();
  const view=(id:string,query='',room='lab')=><LanguageProvider><DashboardToolbar language="en" t={key=>key}
    rooms={[{id:room,name:'Lab',width:5,depth:4}]} selectedRoomId={room}
    onSelectRoom={vi.fn()} showDeviceLabels onToggleLabels={vi.fn()} canSync={false}
    syncComplete={false} syncingZabbix={false} onSyncZabbix={vi.fn()}
    searchQuery={query} onSearchChange={vi.fn()} filteredDevices={[]}
    onSelectDeviceFromList={locate} getStatusColor={()=>'white'}
    assistant={{admin:false,device:{id,name:'Server '+id},deviceName:d=>'Server '+d}}
    overview={{ok:1,warning:0,critical:1,unknown:0}}/></LanguageProvider>;
  const ask=()=>fireEvent.click(screen.getByRole('button',{name:'Ask AI'}));
  const searchEnter=()=>{
    const field=screen.getByRole('combobox',{name:'searchPlaceholder'});
    fireEvent.focus(field);
    fireEvent.keyDown(field,{key:'Enter'});
  };
  const scope=()=>screen.getByRole('combobox',{name:'Scope'});
  try {
    const {rerender}=render(view('b','說明現有嚴重警告'));
    searchEnter();
    fireEvent.click(await screen.findByRole('button',{name:/Server a · D1/}));
    expect(locate).toHaveBeenCalledWith({id:'a'});
    expect(sent[0]).not.toHaveProperty('deviceId');
    rerender(view('a'));
    ask();
    expect(await screen.findByText(/Alert 1/)).toBeVisible();
    expect(sent).toHaveLength(1);
    fireEvent.keyDown(screen.getByRole('textbox',{name:'Question'}),{key:'Escape'});
    rerender(view('a','Why?'));
    searchEnter();
    await screen.findByText(/Alert 2/);
    expect(sent[1]).toMatchObject({conversation:'thread1',question:'Why?'});
    expect(screen.getByText(/Alert 1/)).toBeVisible();
    fireEvent.change(scope(),{target:{value:'a'}});
    const text=screen.getByRole('textbox',{name:'Question'});
    fireEvent.change(text,{target:{value:'Critical alerts'}});
    fireEvent.keyDown(text,{key:'Enter'});
    await screen.findByText(/No unsuppressed/);
    expect(sent[2].deviceId).toBe('a');
    expect(sent[2]).not.toHaveProperty('conversation');
    expect(screen.getByRole('log')).toHaveTextContent('Device · Server a');
    expect(screen.getByText(/Alert 1/)).toBeVisible();
    rerender(view('b'));
    expect(scope()).toHaveValue('a');
    fireEvent.click(screen.getByRole('button',{name:'New chat'}));
    expect(screen.queryByRole('log')).toBeNull();
    expect(scope()).toHaveValue('');
    fireEvent.keyDown(text,{key:'Escape'});
    rerender(view('a','Next'));
    searchEnter();
    await screen.findByText(/Alert 4/);
    rerender(view('a','','other-room'));
    ask();
    await screen.findByRole('textbox',{name:'Question'});
    expect(screen.queryByText(/Alert 4/)).toBeNull();
  }finally{vi.unstubAllGlobals();}
});

test('critical alert evidence resolves plain and emphasized refs without linking unknown devices', async () => {
  const {default:AssistantPanel}=await import('./AssistantPanel');
  const camera=vi.fn(), locate=vi.fn();
  const fetcher=vi.fn(async (path:string)=>Response.json(path==='/api/assistant?roomId=r'
    ? {enabled:true,revision:'v1',model:'example'}
    : {answer:'Check **D28**, then D28 and [D28]. Unknown D99.',observed:'2026-01-02T11:44:51Z',
      total:30,devices:[{ref:'D28',id:'asset'}],topics:['alerts'],
      localAlerts:[{ref:'D28',title:'Example service unavailable',host:'Example worker',severity:4,
        startedAt:'2026-01-02T10:00:00Z',ageMinutes:103,acknowledged:false}]}));
  vi.stubGlobal('fetch',fetcher);
  try {
    render(<LanguageProvider><AssistantPanel admin={false} room={{id:'r',name:'Lab'}} lang="en" initial="Current critical alerts"
      deviceName={id=>id==='asset'?'Example server':undefined} locate={locate} camera={camera} close={vi.fn()}/></LanguageProvider>);
    fireEvent.click(await screen.findByRole('button',{name:'Send'}));
    expect(await screen.findByText('Example service unavailable')).toBeVisible();
    expect(screen.getByText(/Example worker/)).toBeVisible();
    expect(screen.getByText(/1h 43m/)).toBeVisible();
    expect(screen.getByText('Unacknowledged')).toBeVisible();
    const links=screen.getAllByRole('button',{name:/Example server/});
    expect(links).toHaveLength(4);
    fireEvent.click(links[1]);
    expect(locate).toHaveBeenCalledWith('asset');
    expect(screen.queryByRole('button',{name:/D99/})).toBeNull();
    fireEvent.click(screen.getByRole('button',{name:'Front'}));
    expect(camera).toHaveBeenCalledWith('front','asset');
  } finally {vi.unstubAllGlobals();}
});

test('restored replies never submit, new chat folds them and only confirmed deletion removes them',async()=>{
  const {default:AssistantPanel}=await import('./AssistantPanel');
  let fail=true;
  const fetcher=vi.fn(async(_path:string,init?:RequestInit)=>{
    if(init?.method==='DELETE')return fail ? Response.json({error:'unavailable'},{status:500}) : new Response(null,{status:204});
    return Response.json({revision:'rev',enabled:true,model:'test',history:[{
      question:'Previous question',answer:'Saved answer',devices:[],total:1,scope:'room',scopeName:'Lab',observed:'2026-01-01T00:00:00Z',
    }]});
  });
  vi.stubGlobal('fetch',fetcher);
  try{
    render(<AssistantPanel admin={false} room={{id:'r 1',name:'Lab'}} lang="en" initial=""
      deviceName={()=>undefined} locate={vi.fn()} close={vi.fn()}/>);
    expect(await screen.findByText('Saved answer')).toBeVisible();
    expect(fetcher.mock.calls[0][0]).toBe('/api/assistant?roomId=r%201');
    fireEvent.click(screen.getByRole('button',{name:'New chat'}));
    expect(screen.queryByText('Saved answer')).toBeNull();
    fireEvent.click(screen.getByRole('button',{name:/Earlier replies/}));
    const clear=screen.getByRole('button',{name:'Clear history'});
    fireEvent.click(clear);
    fireEvent.click(screen.getByRole('button',{name:'Cancel'}));
    expect(fetcher).toHaveBeenCalledTimes(1);
    fireEvent.click(clear);
    fireEvent.click(screen.getAllByRole('button',{name:'Clear history'})[1]);
    await screen.findByRole('alert');
    expect(screen.getByText('Saved answer')).toBeVisible();
    fail=false;
    fireEvent.click(screen.getAllByRole('button',{name:'Clear history'})[1]);
    await screen.findByRole('button',{name:/Example question/});
    expect(screen.queryByText('Saved answer')).toBeNull();
    expect(fetcher.mock.calls[2][0]).toBe('/api/assistant/history/r%201');
    expect(fetcher.mock.calls[2][1]?.method).toBe('DELETE');
  }finally{vi.unstubAllGlobals();}
});
