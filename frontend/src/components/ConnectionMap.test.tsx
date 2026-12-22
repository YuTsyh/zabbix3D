import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import ConnectionMap from './ConnectionMap';
import { ActiveAlerts } from './dashboard/viewLinks';
import type { Operations } from '../lib/operations';
import { LanguageProvider } from '../context/LanguageContext';

const id = 'switch';
const name = (n: number) => 'Peer ' + String(n).padStart(4, '0');
function fixture(count: number) {
  return {
    id, lang: 'zh', close: vi.fn(),
    index: new Map([[id, { name: 'Central switch' }],
      ...Array.from({ length: count }, (_, i) => ['peer-' + (i + 1), { name: name(i + 1) }] as const)]),
    cables: Array.from({ length: count }, (_, i) => ({
      sourceDeviceId: id, targetDeviceId: 'peer-' + (i + 1), sourcePort: 'Port ' + (i + 1), targetPort: 'Port 1',
    })),
  };
}
const button = (label: string | RegExp) => screen.getByRole('button', { name: label });

describe('ConnectionMap navigation', () => {
  beforeEach(() => {
    vi.stubGlobal('HTMLDialogElement', HTMLDialogElement);
    HTMLDialogElement.prototype.showModal = function () { this.open = true; };
    HTMLDialogElement.prototype.close = function () { this.open = false; };
  });
  afterEach(() => vi.unstubAllGlobals());

  it('restores the originating link, map zoom, filter and impact state after a peer visit', () => {
    render(<ConnectionMap {...fixture(13)} />, { wrapper: LanguageProvider });
    fireEvent.click(button('網路'));
    fireEvent.click(button('影響預覽'));
    fireEvent.click(button('全圖'));
    const original = button(/Peer 0009/);
    fireEvent.click(original);
    expect(screen.getByRole('heading', { name: 'Peer 0009' })).toHaveFocus();
    expect(button('影響預覽')).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(button('← 上一台'));
    expect(button(/Peer 0009/)).toHaveFocus();
    expect(button('網路')).toHaveAttribute('aria-pressed', 'true');
    expect(button('影響預覽')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.queryByText('下一頁')).not.toBeInTheDocument();
  });

  it('reveals connected devices beyond direct neighbors and restores port details on reset', () => {
    const data = fixture(3);
    data.cables.push({ ...data.cables[1], sourceDeviceId: 'peer-1', targetDeviceId: 'peer-4' });
    data.index.set('peer-4', { name: 'Second hop' });
    render(<ConnectionMap {...data} />, {wrapper: LanguageProvider});
    expect(screen.queryByText('Second hop')).toBeNull();
    fireEvent.click(button('全圖'));
    expect(button('經 Peer 0001 Second hop Port 2 ↔ Port 1')).toHaveTextContent('Second hop');
    expect(screen.queryByText(/本機 Port 1/)).toBeNull();
    fireEvent.click(button('重設線路圖'));
    expect(screen.queryByText('Second hop')).toBeNull();
    expect(screen.getByText(/本機 Port 1/)).toBeVisible();
  });

  it('reveals the next hop with keyboard panning alone and respects reduced motion', async () => {
    const data = fixture(1);
    data.cables.push({ ...data.cables[0], sourceDeviceId: 'peer-1', targetDeviceId: 'peer-2' });
    data.index.set('peer-2', { name: 'Far end' });
    vi.stubGlobal('matchMedia', () => ({ matches: true }));
    render(<ConnectionMap {...data} />, { wrapper: LanguageProvider });
    expect(screen.queryByText('Far end')).toBeNull();
    const before = button('重設線路圖').textContent;
    fireEvent.keyDown(screen.getByRole('group', { name: /拖曳/ }), { key: 'ArrowLeft' });
    expect(await screen.findByText('Far end')).toBeVisible();
    expect(button('重設線路圖')).toHaveTextContent(before!);
    fireEvent.click(button('重設線路圖'));
    expect(screen.queryByText('Far end')).toBeNull();
    fireEvent.click(button('縮小線路圖'));
    expect(button('重設線路圖')).toHaveTextContent('61%');
  });

  it('combines rapid zoom commands without losing the tween to a late first frame', () => {
    render(<ConnectionMap {...fixture(1)} />, { wrapper: LanguageProvider });
    let paint!: FrameRequestCallback;
    const queue = vi.fn((callback: FrameRequestCallback) => { paint = callback; return 1; });
    vi.stubGlobal('requestAnimationFrame', queue);
    vi.stubGlobal('matchMedia', () => ({ matches: false }));
    const out = button('縮小線路圖');
    fireEvent.click(out);
    fireEvent.click(out);
    expect(queue).toHaveBeenCalledTimes(1);
    const late = performance.now() + 250;
    act(() => paint(late));
    const mid = Number.parseInt(button('重設線路圖').textContent!);
    expect(mid).toBeLessThan(100);
    expect(mid).toBeGreaterThan(70);
    act(() => paint(late + 200));
    expect(button('重設線路圖')).toHaveTextContent('37%');
  });

  it('separates the two physical feeds and identifies the last recorded supply', () => {
    const data = fixture(0);
    for (const device of ['UPS', 'strip', 'unrelated']) data.index.set(device, { name: device });
    const lead = (sourceDeviceId: string, targetDeviceId: string, n: number) =>
      ({ sourceDeviceId, targetDeviceId, sourcePort: 'Outlet ' + n, targetPort: 'Power Input ' + n });
    data.cables.push(lead('strip',id,1),lead('strip',id,2),lead('strip','unrelated',3),lead('UPS','strip',1));
    const { container } = render(<ConnectionMap {...data} />, { wrapper: LanguageProvider });
    fireEvent.click(button('供電'));
    const arrows = [...container.querySelectorAll('path[marker-end]')];
    expect(arrows).toHaveLength(2);
    const ends = arrows.map(path => path.getAttribute('d')!.split(' ').slice(-2).join(' '));
    expect(ends[0]).not.toEqual(ends[1]);
    expect(screen.getByText(/已知上游源頭.*UPS/)).toBeVisible();
    fireEvent.click(button('全圖'));
    expect(container.querySelectorAll('path[marker-end]')).toHaveLength(3);
    expect(screen.queryByText('unrelated')).toBeNull();
    expect(button(/經 strip UPS/)).toBeVisible();
  });

  it('lazily renders at most one page at each level of a 999-component impact result', () => {
    const { container } = render(<ConnectionMap {...fixture(999)} />, { wrapper: LanguageProvider });
    fireEvent.click(button('影響預覽'));
    const result = within(container.querySelector<HTMLElement>('[data-tour="impact-results"]')!);
    expect(result.getAllByRole('button')).toHaveLength(3); // Three totals, no member buttons.
    fireEvent.click(result.getByRole('button', { name: '移除此節點後的網路分區 · 999' }));
    expect(result.getAllByRole('button', { name: /^分區 / })).toHaveLength(12);
    expect(result.queryByRole('button', { name: 'Peer 0001' })).not.toBeInTheDocument();
    fireEvent.click(result.getByRole('button', { name: '下一頁' }));
    const group = result.getByRole('button', { name: '分區 13 · 1 台設備' });
    fireEvent.click(group);
    fireEvent.click(result.getByRole('button', { name: 'Peer 0013' }));
    expect(screen.getByRole('heading', { name: 'Peer 0013' })).toHaveFocus();
    fireEvent.click(button('← 上一台'));
    const restored = within(container.querySelector<HTMLElement>('[data-tour="impact-results"]')!);
    expect(restored.getByRole('button', { name: 'Peer 0013' })).toHaveFocus();
    expect(restored.getByRole('button', { name: '分區 13 · 1 台設備' })).toHaveAttribute('aria-expanded', 'true');
  });
});

it('returns to the same shared peer after its order changes, or to the heading if that peer is gone', () => {
  HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  HTMLDialogElement.prototype.close = function () { this.open = false; };
  const current = 'alarm-a';
  const inventory = [current, 'alarm-b', 'alarm-c'].map(id => ({ id, status: 'CRITICAL' as const }));
  const index = new Map([[current, { name: 'Alerting host A' }], ['switch-1', { name: 'Shared switch 1' }], ['switch-2', { name: 'Shared switch 2' }]]);
  const snapshot = (thirdPeer: string, includeFirst: boolean) => [
    ...(includeFirst ? [[current, 'switch-1'], ['alarm-b', 'switch-1']] : []),
    [current, 'switch-2'], ['alarm-b', 'switch-2'], ['alarm-c', thirdPeer],
  ].map(([sourceDeviceId, targetDeviceId], i) => ({ sourceDeviceId, targetDeviceId, sourcePort: 'Port ' + (i + 1), targetPort: 'Port ' + (i + 1) }));
  const view = (thirdPeer: string, includeFirst = true) =>
    <ActiveAlerts.Provider value={{ inventory } as unknown as Operations}>
      <ConnectionMap lang="zh" id={current} index={index} cables={snapshot(thirdPeer, includeFirst)} close={() => {}} />
    </ActiveAlerts.Provider>;
  const { rerender } = render(view('switch-1'), { wrapper: LanguageProvider });
  fireEvent.click(button('影響預覽'));
  fireEvent.click(button(/告警設備的共同連接點/));
  fireEvent.click(button(/網路 · Shared switch 1 · 3/));
  const shared = () => within(screen.getByRole('region', { name: /假設此設備離線/ }));
  fireEvent.click(shared().getByRole('button', { name: 'Shared switch 1' }));
  rerender(view('switch-2'));
  fireEvent.click(button('← 上一台'));
  expect(shared().getByRole('button', { name: 'Shared switch 1' })).toHaveFocus();

  fireEvent.click(shared().getByRole('button', { name: 'Shared switch 1' }));
  rerender(view('switch-2', false));
  fireEvent.click(button('← 上一台'));
  expect(screen.getByRole('heading', { name: 'Alerting host A' })).toHaveFocus();
});
