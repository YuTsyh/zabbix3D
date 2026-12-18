import { useCallback, useEffect, useRef, useState } from 'react';
import css from './MobileRoom.module.css';

type Sheet = 'peek' | 'half' | 'full';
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
type Base = { mobile: Mobile; zh: boolean };

function Icon({ path }: { path: string }) {
  return <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor"
    strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={path}/></svg>;
}

export function RoomTools({ mobile, zh }: Base) {
  return <>
    <button type="button" className={css.menu} aria-expanded={mobile.menu}
      aria-label={zh ? '機房與工具' : 'Rooms and tools'} onClick={() => mobile.setMenu(!mobile.menu)}>
      <Icon path={mobile.menu ? 'M6 6L18 18M18 6L6 18' : 'M3 5H21M3 12H21M3 19H21'} />
    </button>
    <button type="button" className={css.hide} aria-label={zh ? '全部收起' : 'Hide all panels'}
      onClick={() => { mobile.setMenu(false); mobile.setFocus(true); }}>
      <Icon path="M9 4H4V9M15 4H20V9M4 15V20H9M20 15V20H15"/>
    </button>
  </>;
}

export function CameraPad({ mobile, zh, zoom, fit }: Base & {zoom: (scale: number) => void; fit: () => void}) {
  if (mobile.focus) return <button type="button" className={css.restore} onClick={() => mobile.setFocus(false)}
    aria-label={zh ? '恢復面板' : 'Restore panels'}><Icon path="M4 9H9V4M15 4V9H20M4 15H9V20M15 20V15H20"/></button>;
  return <div className={css.pad} role="group" data-camera-pad="" aria-label={zh ? '單指操作' : 'One-finger controls'}>
    <button type="button" aria-pressed={!mobile.pan} onClick={() => mobile.setPan(false)}>{zh ? '旋轉' : 'Orbit'}</button>
    <button type="button" aria-pressed={mobile.pan} onClick={() => mobile.setPan(true)}>{zh ? '平移' : 'Pan'}</button>
    <button type="button" data-zoom="" aria-label={zh ? '縮小' : 'Zoom out'} onClick={() => zoom(1.32)}>
      <Icon path="M5 12H19"/></button>
    <button type="button" data-zoom="" aria-label={zh ? '放大' : 'Zoom in'} onClick={() => zoom(1 / 1.32)}>
      <Icon path="M5 12H19M12 5V19"/></button>
    <button type="button" aria-label={zh ? '機房全景' : 'Fit room'} onClick={fit}>
      <Icon path="M3 11L12 3L21 11M5 10V21H19V10M10 21V14H14V21"/></button>
  </div>;
}

export function SheetHandle({ mobile, zh, name, context, counts }: Base & {
  name?: string; context?: string; counts: { critical: number; warning: number };
}) {
  const { sheet, setSheet } = mobile;
  const down = useRef<number | null>(null);
  const swiped = useRef(false);
  const peek = sheet === 'peek';
  const full = sheet === 'full';
  const label = peek ? (zh ? '展開資訊' : 'Open details') : (zh ? '收起資訊' : 'Collapse details');
  return <div className={css.handle} data-sheet-handle="">
    <button type="button" aria-expanded={!peek} aria-controls="room-details"
      aria-label={label + ' · ' + (name || (zh
        ? '維運總覽，嚴重 ' + counts.critical + '，警告 ' + counts.warning
        : 'Operations, critical ' + counts.critical + ', warnings ' + counts.warning))}
      onPointerDown={e => {
        if (!e.isPrimary || e.button !== 0) return;
        swiped.current = false;
        down.current = e.clientY;
        e.currentTarget.setPointerCapture(e.pointerId);
      }}
      onPointerCancel={() => { down.current = null; }}
      onPointerUp={e => {
        if (down.current === null || !e.isPrimary) return;
        const dy = e.clientY - down.current;
        down.current = null;
        if (Math.abs(dy) < 22) return;
        swiped.current = true;
        // Snap once on release, so a drag does not resize WebGL on each frame.
        setSheet(dy < 0 ? (peek && dy > -100 ? 'half' : 'full') : full && dy < 100 ? 'half' : 'peek');
      }}
      onClick={e => { if (!e.detail || !swiped.current) setSheet(peek ? 'half' : 'peek'); }}>
      <Icon path={peek ? 'M6 15L12 9L18 15' : 'M6 9L12 15L18 9'}/>
      <strong>{(!peek && context) || name || (zh ? '維運總覽' : 'Operations')}</strong>
      {!name && <><span>{zh ? '嚴重' : 'Critical'} {counts.critical}</span><span>{zh ? '警告' : 'Warn'} {counts.warning}</span></>}
    </button>
    {!peek && <button type="button" onClick={() => setSheet(full ? 'half' : 'full')}
      aria-label={full ? (zh ? '返回半屏' : 'Half height') : (zh ? '展開詳細資訊' : 'Expand details')}>
      <Icon path={full ? 'M6 5L12 11L18 5M6 13L12 19L18 13' : 'M6 11L12 5L18 11M6 19L12 13L18 19'}/>
    </button>}
  </div>;
}
