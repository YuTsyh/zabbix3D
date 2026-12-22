import { commonText } from '../../i18n/common';
import { dashboardText } from '../../i18n/dashboard';
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type PointerEvent } from 'react';
import { snapSheet, type Sheet } from './sheetMotion';
import css from './MobileRoom.module.css';

const query = '(max-width:760px), (max-width:960px) and (max-height:540px) and (pointer:coarse)';

export function useMobileRoom() {
  const [small, setSmall] = useState(() => !!window.matchMedia?.(query).matches);
  const [sheet, setSheet] = useState<Sheet>('peek');
  const [menu, setMenu] = useState(false);
  const [focus, setFocus] = useState(false);
  const [pan, setPan] = useState(false);
  useEffect(() => {
    const media = window.matchMedia?.(query);
    const change = () => setSmall(media.matches);
    media?.addEventListener?.('change', change);
    return () => media?.removeEventListener?.('change', change);
  }, []);
  const reveal = useCallback(() => {
    setMenu(false);
    setFocus(false);
    setSheet(previous => previous === 'full' ? previous : 'half');
  }, []);
  const fold = useCallback(() => {
    setMenu(false);
    setSheet('peek');
  }, []);
  return { small, menu, setMenu, sheet, setSheet, focus, setFocus, pan, setPan, reveal, fold };
}

type Mobile = ReturnType<typeof useMobileRoom>;
type Base = { mobile: Mobile; lang: string };

function Icon({ path }: { path: string }) {
  return <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor"
    strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={path}/></svg>;
}

export function RoomTools({ mobile, lang }: Base) {
  return <>
    <button type="button" className={css.menu} aria-expanded={mobile.menu}
      aria-label={dashboardText(lang, 'mobileRoom.roomsAndTools')} onClick={() => mobile.setMenu(!mobile.menu)}>
      <Icon path={mobile.menu ? 'M6 6L18 18M18 6L6 18' : 'M3 5H21M3 12H21M3 19H21'} />
    </button>
    <button type="button" className={css.hide} aria-label={dashboardText(lang, 'mobileRoom.hideAllPanels')}
      onClick={() => { mobile.setMenu(false); mobile.setFocus(true); }}>
      <Icon path="M9 4H4V9M15 4H20V9M4 15V20H9M20 15V20H15"/>
    </button>
  </>;
}

export function CameraPad({ mobile, lang, zoom, fit }: Base & {zoom: (scale: number) => void; fit: () => void}) {
  if (mobile.focus) return <button type="button" className={css.restore} onClick={() => mobile.setFocus(false)}
    aria-label={dashboardText(lang, 'mobileRoom.restorePanels')}><Icon path="M4 9H9V4M15 4V9H20M4 15H9V20M15 20V15H20"/></button>;
  return <div className={css.pad} role="group" data-camera-pad="" aria-label={dashboardText(lang, 'mobileRoom.oneFingerControls')}>
    <button type="button" aria-pressed={!mobile.pan} onClick={() => mobile.setPan(false)}>{dashboardText(lang, 'mobileRoom.orbit')}</button>
    <button type="button" aria-pressed={mobile.pan} onClick={() => mobile.setPan(true)}>{dashboardText(lang, 'mobileRoom.pan')}</button>
    <button type="button" data-zoom="" aria-label={dashboardText(lang, 'mobileRoom.zoomOut')} onClick={() => zoom(1.32)}>
      <Icon path="M5 12H19"/></button>
    <button type="button" data-zoom="" aria-label={dashboardText(lang, 'mobileRoom.zoomIn')} onClick={() => zoom(1 / 1.32)}>
      <Icon path="M5 12H19M12 5V19"/></button>
    <button type="button" aria-label={dashboardText(lang, 'mobileRoom.fitRoom')} onClick={fit}>
      <Icon path="M3 11L12 3L21 11M5 10V21H19V10M10 21V14H14V21"/></button>
  </div>;
}

export function SheetHandle({ mobile, lang, name, context, counts }: Base & {
  name?: string; context?: string; counts: { critical: number; warning: number };
}) {
  const { sheet, setSheet } = mobile;
  const handleRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    // Restoring the sheet from the room-only view must not interpolate
    // from its unpositioned desktop layout at the top of the viewport.
    const body = handleRef.current!.closest<HTMLElement>('[data-room-body]')!;
    const frame = requestAnimationFrame(() => { body.dataset.sheetReady = ''; });
    return () => {
      cancelAnimationFrame(frame);
      delete body.dataset.sheetReady;
    };
  }, []);
  const drag = useRef<{
    id: number; body: HTMLElement; start: number; lift: number; travel: number; half: number;
    lastY: number; lastTime: number; velocity: number; frame: number;
  } | null>(null);
  const swiped = useRef(false);
  const cancel = useCallback(() => {
    const g = drag.current;
    if (!g) return;
    drag.current = null;
    cancelAnimationFrame(g.frame);
    g.body.style.removeProperty('--drag-lift');
    delete g.body.dataset.dragging;
  }, []);
  useLayoutEffect(() => {
    window.addEventListener('resize', cancel);
    return () => { window.removeEventListener('resize', cancel); cancel(); };
  }, [cancel, sheet]);

  function begin(e: PointerEvent<HTMLDivElement>) {
    if (!e.isPrimary || e.button !== 0 || drag.current) return;
    const body = e.currentTarget.closest<HTMLElement>('[data-room-body]')!;
    const handle = e.currentTarget.getBoundingClientRect();
    const bounds = body.getBoundingClientRect();
    const travel = bounds.height - handle.height;
    const side = window.matchMedia('(max-height:550px) and (orientation:landscape)').matches;
    if (travel <= 0) return;
    swiped.current = false;
    // Start from the visible edge even if the last transition is still moving.
    drag.current = { id: e.pointerId, body, start: e.clientY, lift: bounds.bottom - handle.bottom,
      travel, half: side ? travel : bounds.height * .46,
      lastY: e.clientY, lastTime: e.timeStamp, velocity: 0, frame: 0 };
    if (e.currentTarget.parentElement?.getAnimations().length) {
      body.dataset.dragging = '';
      body.style.setProperty('--drag-lift', drag.current.lift + 'px');
    }
    const target = (e.target as Element).closest('button') ?? e.currentTarget;
    target.setPointerCapture(e.pointerId);
  }

  function move(e: PointerEvent<HTMLDivElement>) {
    const g = drag.current;
    if (!g || g.id !== e.pointerId) return;
    if (!swiped.current && Math.abs(e.clientY - g.start) < 5) return;
    swiped.current = true;
    const elapsed = e.timeStamp - g.lastTime;
    if (elapsed > 0) {
      const speed = (g.lastY - e.clientY) / elapsed;
      g.velocity = elapsed > 80 || g.velocity * speed <= 0 ? speed : g.velocity * .4 + speed * .6;
    }
    g.lastY = e.clientY;
    g.lastTime = e.timeStamp;
    if (!g.frame) g.frame = requestAnimationFrame(() => {
      g.frame = 0;
      const lift = Math.max(0, Math.min(g.travel, g.lift + g.start - g.lastY));
      g.body.dataset.dragging = '';
      g.body.style.setProperty('--drag-lift', lift + 'px');
    });
  }

  function finish(e: PointerEvent<HTMLDivElement>) {
    const g = drag.current;
    if (!g || g.id !== e.pointerId) return;
    const delta = g.start - e.clientY;
    const velocity = e.timeStamp - g.lastTime > 80 ? 0 : g.velocity;
    cancel();
    if (!swiped.current) return;
    // In landscape both the side panel and full view sit at the top.
    if (g.half === g.travel) {
      const projected = g.lift + delta + (Math.abs(delta) > 16 ? velocity * 175 : 0);
      setSheet(projected < g.travel / 2 ? 'peek' : full ? 'full' : 'half');
      return;
    }
    const stop = snapSheet(g.travel, g.half, g.lift + delta, velocity, delta);
    setSheet(stop);
  }
  const peek = sheet === 'peek';
  const full = sheet === 'full';
  const label = peek ? (dashboardText(lang, 'mobileRoom.openDetails')) : (dashboardText(lang, 'mobileRoom.collapseDetails'));
  return <div ref={handleRef} className={css.handle} data-sheet-handle=""
    onPointerDown={begin} onPointerMove={move} onPointerUp={finish}
    onPointerCancel={cancel} onLostPointerCapture={cancel}
    onClickCapture={e => {
      if (e.detail && swiped.current) { e.stopPropagation(); e.preventDefault(); }
    }}>
    <button type="button" aria-expanded={!peek} aria-controls="room-details"
      aria-label={label + ' · ' + (name || (dashboardText(lang, 'mobileRoom.alertSummary', { critical: counts.critical, warning: counts.warning })))}
      onClick={() => setSheet(peek ? 'half' : 'peek')}>
      <Icon path={peek ? 'M6 15L12 9L18 15' : 'M6 9L12 15L18 9'}/>
      <strong>{(!peek && context) || name || (dashboardText(lang, 'mobileRoom.operations'))}</strong>
      {!name && <><span>{dashboardText(lang, 'mobileRoom.critical')} {counts.critical}</span><span>{commonText(lang, 'warn')} {counts.warning}</span></>}
    </button>
    {!peek && <button type="button" onClick={() => setSheet(full ? 'half' : 'full')}
      aria-label={full ? (dashboardText(lang, 'mobileRoom.halfHeight')) : (dashboardText(lang, 'mobileRoom.expandDetails'))}>
      <Icon path={full ? 'M6 5L12 11L18 5M6 13L12 19L18 13' : 'M6 11L12 5L18 11M6 19L12 13L18 19'}/>
    </button>}
  </div>;
}
