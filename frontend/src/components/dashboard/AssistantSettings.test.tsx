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
