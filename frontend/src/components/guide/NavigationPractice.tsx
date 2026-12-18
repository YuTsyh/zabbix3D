import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import type { CameraViewState } from '../scene/cameraTypes';
import { navigationPose } from './spotlightTypes';
import css from './NavigationPractice.module.css';

function relative(view: CameraViewState) {
  return view.position.map((v, i) => v - view.target[i]);
}

export function motionKind(a: CameraViewState, b: CameraViewState) {
  const from = relative(a), to = relative(b);
  const length = Math.hypot(...from), end = Math.hypot(...to);
  if (Math.abs(end - length) > .015 * length) return 2;
  if (Math.hypot(...a.target.map((n, i) => n - b.target[i])) > length * .008) return 1;
  if (Math.hypot(...from.map((n, i) => n - to[i])) > length * .025) return 0;
  return -1;
}

export const NEXT_DELAY = 800;
export const practiceKey = (username: string) => 'twin.intro.v1.' + encodeURIComponent(username);
export function needsPractice(username: string) {
  try { return localStorage.getItem(practiceKey(username)) !== 'seen'; }
  catch { return true; }
}

const selectors = [
  '[data-tour="ops-filters"] [data-filter="all"]', '[data-tour="operations"] button[data-device]',
  '[data-tour="ops-fit"]', '[data-tour="ops-back"]',
];

export default function NavigationPractice({ zh, mobile, camera, initial, preview, close, full, hasDevices }: {
  zh: boolean; mobile?: boolean; camera: RefObject<CameraViewState | null>; initial: CameraViewState | null;
  preview: (view: CameraViewState | null) => void; close: () => void;
  full: boolean; hasDevices: boolean;
}) {
  const [step, setStep] = useState(0);
  const [done, setDone] = useState(false);
  const [demo, setDemo] = useState(false);
  const [unavailable, setUnavailable] = useState(false);
  const count = full && hasDevices ? 7 : 3;
  const panel = useRef<HTMLDivElement>(null);
  const target = useRef<HTMLElement | null>(null);
  const exit = useRef(close);
  exit.current = close;
  const advance = () => {
    if (step + 1 >= count) return exit.current();
    if (step === 2) preview(initial);
    setStep(step + 1); setDemo(false); setDone(false);
  };
  const next = useRef(advance);
  next.current = advance;
  useEffect(() => {
    if (!done) return;
    const timer = setTimeout(() => next.current(), NEXT_DELAY);
    return () => clearTimeout(timer);
  }, [done, step]);

  useLayoutEffect(() => {
    const root = panel.current!;
    const viewport = root.parentElement!;
    const focus = done ? null : step < 3 ? viewport : document.querySelector<HTMLElement>(selectors[step - 3]);
    target.current = focus;
    setUnavailable(!focus);
    const locked: HTMLElement[] = [];
    const restrict = (container: HTMLElement) => {
      for (const el of container.children) {
        if (!(el instanceof HTMLElement) || el === focus || el === root || el.inert) continue;
        if (el.contains(root) || el.contains(focus)) restrict(el);
        else { el.inert = true; locked.push(el); }
      }
    };
    const dashboard = viewport.closest<HTMLElement>('[data-dashboard]');
    if (dashboard) restrict(dashboard);
    const success = () => setDone(true);
    if (focus && step >= 3) {
      focus.scrollIntoView({ block: 'nearest' });
      focus.addEventListener('click', success, { once: true });
      focus.focus({ preventScroll: true });
    } else root.focus({ preventScroll: true });
    focus?.classList.add(step < 3 ? css.frame : css.spot);
    const escape = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.stopPropagation(); exit.current(); }
    };
    window.addEventListener('keydown', escape, true);
    return () => {
      locked.forEach(item => { item.inert = false; });
      focus?.classList.remove(css.spot, css.frame);
      focus?.removeEventListener('click', success);
      window.removeEventListener('keydown', escape, true);
    };
  }, [step, done]);
  useEffect(() => {
    const viewport = panel.current?.parentElement;
    if (!viewport || done || step >= 3) return;
    let start: CameraViewState | null = null;
    let frame = 0;
    let ready = !demo;
    const timer = window.setTimeout(() => { ready = true; }, 550);
    const begin = (e: Event) => {
      if (ready && e.target instanceof HTMLCanvasElement) start = camera.current;
    };
    const check = () => {
      const previous = start;
      start = null;
      if (!previous) return;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        if (camera.current && motionKind(previous, camera.current) === step) setDone(true);
      });
    };
    const wheel = (e: WheelEvent) => { if (step === 2) { begin(e); check(); } };
    const zoomTap = (e: MouseEvent) => {
      if (ready && step === 2 && e.target instanceof Element && e.target.closest('[data-zoom]')) setDone(true);
    };
    viewport.addEventListener('click', zoomTap);
    viewport.addEventListener('pointerdown', begin, true);
    window.addEventListener('pointerup', check, true);
    viewport.addEventListener('wheel', wheel, { capture: true, passive: true });
    return () => {
      clearTimeout(timer);
      cancelAnimationFrame(frame);
      viewport.removeEventListener('click', zoomTap);
      viewport.removeEventListener('pointerdown', begin, true);
      window.removeEventListener('pointerup', check, true);
      viewport.removeEventListener('wheel', wheel, true);
    };
  }, [camera, step, done, demo]);

  const labels = zh ? ['旋轉', '平移', '縮放', '巡檢清單', '定位設備', '機房全景', '返回總覽']
    : ['Orbit', 'Pan', 'Zoom', 'Inspection', 'Find a device', 'Room view', 'Overview'];
  const tips = zh ? ['在機房內按住左鍵拖曳，或用單指滑動。', '按住右鍵拖曳，或用雙指同向滑動。', '滾動滑鼠滾輪，或用雙指捏合、張開。',
    '總覽會列出告警與到期合約。點亮框中的「巡檢」，查看監控設備。', '點亮框中的設備，查看位置、數值和告警。也可用上方搜尋找設備。',
    '鏡頭已定位設備。點「全景」看它在機房裡的位置。', '點「總覽」回到清單。需要接線或更多操作時，請開啟「說明」。']
    : ['Left-drag or swipe with one finger in the room.', 'Right-drag or slide two fingers together.', 'Scroll the wheel or pinch with two fingers.',
    'Overview lists alerts and expiring contracts. Select Inspect to see monitored devices.', 'Pick the highlighted device to view metrics and alerts. Search also finds devices.',
    'Select Fit to see where this device sits in the room.', 'Select List to return. Open Help for cabling and other walkthroughs.'];
  if (mobile) {
    tips[0] = zh ? '點上方「旋轉」，單指拖動機房。' : 'Choose Orbit and drag with one finger.';
    tips[1] = zh ? '點「平移」，單指拖動機房。' : 'Choose Pan and drag with one finger.';
    tips[2] = zh ? '點上方 ＋ 或 −，也可以用雙指縮放。' : 'Tap + or − above, or pinch to zoom.';
  }
  return <div ref={panel} tabIndex={-1} role="region" aria-label={zh ? '視角練習' : 'Camera practice'}
    className={css.panel} data-tour="camera-practice" data-step={step} data-done={done}>
    <div aria-live="polite" aria-atomic="true">
      <strong>{full && !step && (zh ? '歡迎使用 · ' : 'Welcome · ')}{step + 1} / {count} · {labels[step]} {done && '✓'}</strong>
      <span>{done ? (step + 1 === count ? (zh ? '教學完成' : 'Tour complete') : (zh ? '操作成功' : 'Success'))
        : unavailable ? (zh ? '目前沒有可練習的項目，可結束教學。' : 'No practice target available.') : tips[step]}</span>
    </div>
    {!done && step < 3 && <div className={css.motion} aria-hidden="true"><i /><b>{['↻','↔','↕'][step]}</b></div>}
    <footer>
      <button data-tour="practice-exit" onClick={close}>{full ? (zh ? '跳過教學' : 'Skip tour') : (zh ? '退出' : 'Exit')}</button>
      {!done && !unavailable && (step < 3 ? <>
        <button onClick={() => { const view = initial ?? camera.current; if (view) { setDemo(true); preview(navigationPose(view, step)); } }}>{zh ? '看示範' : 'Demo'}</button>
        <button onClick={advance}>{demo ? (zh ? '下一步' : 'Next') : (zh ? '略過此步' : 'Skip step')}</button>
      </> : <button onClick={() => target.current?.click()}>{zh ? '幫我示範' : 'Show me'}</button>)}
    </footer>
  </div>;
}
