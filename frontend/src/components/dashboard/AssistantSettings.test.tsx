import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { expect, test, vi } from 'vitest';
import AssistantSettings from './AssistantSettings';

test('model lookup is explicit, supports keys and manual IDs, and does not save or send a question', async () => {
  const saved = vi.fn();
  const fetcher = vi.fn(async (path: string, _init?: RequestInit) => Response.json(
    path.endsWith('/models') ? { models:['alpha','beta','beta-lite'] } : {enabled:false}));
  vi.stubGlobal('fetch', fetcher);
  try {
    render(<AssistantSettings config={{enabled:false,revision:'v1',hasKey:true,endpoint:'https://example.org/v1'}}
      saved={saved} back={vi.fn()} t={key=>key}/>);
    const input = screen.getByRole('combobox');
    const info=screen.getByRole('button',{name:/endpoint ·/});
    fireEvent.click(info);
    expect(screen.getByText('LLM_ALLOWED_ORIGINS=https://example.org')).toBeVisible();
    fireEvent.keyDown(info,{key:'Escape'});
    expect(info).toHaveAttribute('aria-expanded','false');
    expect(screen.getByText('parameterHint')).not.toBeVisible();
    const key = screen.getByLabelText('key');
    fireEvent.change(key,{target:{value:'temporary'}});
    expect(fetcher).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button',{name:'detect'}));
    await screen.findByRole('option',{name:'beta-lite'});
    const [path, options] = fetcher.mock.calls[0];
    expect(path).toBe('/api/admin/assistant/models');
    expect(JSON.parse(String(options?.body))).toEqual({endpoint:'https://example.org/v1',apiKey:'temporary',clearKey:false});
    expect(saved).not.toHaveBeenCalled();
    fireEvent.change(input,{target:{value:'beta'}});
    expect(screen.getAllByRole('option')).toHaveLength(2);
    fireEvent.keyDown(input,{key:'ArrowDown'});
    fireEvent.keyDown(input,{key:'Enter'});
    expect(input).toHaveValue('beta');
    fireEvent.change(key,{target:{value:''}});
    fireEvent.focus(input);
    expect(screen.queryByRole('listbox')).toBeNull();
    fireEvent.change(input,{target:{value:'custom-model'}});
    fireEvent.change(screen.getByLabelText('temperature'),{target:{value:'0'}});
    fireEvent.click(screen.getByRole('button',{name:'save'}));
    await waitFor(()=>expect(saved).toHaveBeenCalledTimes(1));
    expect(fetcher.mock.calls[1][0]).toBe('/api/admin/assistant');
    expect(JSON.parse(String(fetcher.mock.calls[1][1]?.body))).toMatchObject({
      model:'custom-model',temperature:0,timeoutSeconds:45,historyTurns:3,apiKey:''
    });
  } finally { vi.unstubAllGlobals(); }
});

test('a stored key is never prefilled and clearing is reversible until save', async () => {
  const fetcher = vi.fn(async (_path: string, _init?: RequestInit) => Response.json({enabled:true}));
  vi.stubGlobal('fetch', fetcher);
  try {
    const saved = vi.fn();
    render(<AssistantSettings config={{enabled:true, revision:'v2', hasKey:true, model:'sample',
      endpoint:'https://example.org/v1', modelRouting:false, legacyTokens:true}}
      t={key=>key} saved={saved} back={vi.fn()}/>);
    const key = screen.getByLabelText('key');
    const press = (name:string) => fireEvent.click(screen.getByRole('button',{name}));
    const body = (i:number) => JSON.parse(String(fetcher.mock.calls[i][1]?.body));
    expect(key).toHaveAttribute('type','password');
    expect(key).toHaveValue('');
    expect(key).toHaveAttribute('placeholder','••••••••••••');
    press('clearKey');
    expect(screen.getByText('pendingRemoval')).toBeVisible();
    press('undoKey');
    expect(fetcher).not.toHaveBeenCalled();
    press('test');
    await screen.findByText('success');
    expect(body(0)).toMatchObject({apiKey:'', clearKey:false, legacyTokens:true, modelRouting:false});
    press('clearKey');
    fireEvent.change(key,{target:{value:'replaced'}});
    press('test');
    await screen.findByText('success');
    expect(body(1)).toMatchObject({apiKey:'replaced', clearKey:false});
    press('clearKey');
    expect(key).toHaveValue('');
    expect(saved).not.toHaveBeenCalled();
    press('save');
    await waitFor(()=>expect(saved).toHaveBeenCalledTimes(1));
    expect(body(2)).toMatchObject({apiKey:'',clearKey:true});
  } finally { vi.unstubAllGlobals(); }
});

test('switching tabs keeps edits, only contextual help opens, and zero turns is saved', async () => {
  const fetcher = vi.fn(async (_path: string, _init?: RequestInit) => Response.json({enabled:false}));
  vi.stubGlobal('fetch',fetcher);
  try {
    const saved = vi.fn();
    render(<AssistantSettings config={{enabled:false,revision:'v1',model:'one',endpoint:'https://example.org/v1'}}
      saved={saved} back={vi.fn()} t={key=>key}/>);
    const key = screen.getByLabelText('key');
    const first = screen.getByRole('tab',{name:'connection'});
    expect(first).toHaveFocus();
    fireEvent.change(key,{target:{value:'draft'}});
    fireEvent.click(screen.getByRole('button',{name:'clearKey'}));
    expect(key).toHaveValue('');
    expect(screen.queryByRole('button',{name:'clearKey'})).toBeNull();
    expect(key).toHaveFocus();
    first.focus();
    fireEvent.keyDown(first,{key:'ArrowRight'});
    expect(screen.getByRole('tab',{name:'advanced'})).toHaveFocus();
    expect(screen.getAllByRole('button',{name:/ⓘ/})).toHaveLength(1);
    expect(screen.getAllByRole('checkbox')).toHaveLength(1);
    const info = screen.getByRole('button',{name:/temperature ·/});
    fireEvent.click(info);
    expect(screen.getByRole('tooltip')).toHaveTextContent('parameterHint');
    fireEvent.pointerDown(document.body);
    expect(info).toHaveAttribute('aria-expanded','false');
    fireEvent.click(screen.getByRole('radio',{name:'0'}));
    fireEvent.click(first);
    fireEvent.click(screen.getByRole('button',{name:'save'}));
    await waitFor(()=>expect(saved).toHaveBeenCalledTimes(1));
    const payload = JSON.parse(String(fetcher.mock.calls[0][1]?.body));
    expect(payload).toMatchObject({clearKey:false,apiKey:'',historyTurns:0});
    expect(payload).not.toHaveProperty('legacyTokens');
    expect(payload).not.toHaveProperty('modelRouting');
  } finally { vi.unstubAllGlobals(); }
});
