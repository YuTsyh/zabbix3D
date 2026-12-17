import { useLayoutEffect, useRef, type PointerEvent } from 'react';
import { useLanguage } from '../context/LanguageContext';
import { useTheme } from '../context/ThemeContext';
import styles from './PendantLamp.module.css';

// Orthographic surface of revolution. Shade the enamel from its surface normals
// once, without a second WebGL context or loading Three.js on the login screen.
function paintShade(canvas: HTMLCanvasElement) {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const { width, height } = canvas;
  const image = ctx.createImageData(width, height);
  for (let y = 0; y < height; y++) {
    const t = (y + .5) / height;
    const radius = .21 + .79 * Math.sqrt(1 - (1 - t) ** 2);
    const slope = .79 * (1 - t) / Math.sqrt(1 - (1 - t) ** 2) * width / (2 * height);
    const scale = 1 / Math.hypot(1, slope);
    for (let x = 0; x < width; x++) {
      const u = ((x + .5) * 2 / width - 1) / radius;
      if (Math.abs(u) > 1) continue;
      const nx = u * scale, ny = slope * scale, nz = Math.sqrt(1 - u * u) * scale;
      const key = Math.max(0, -.61 * nx + .68 * ny + .4 * nz);
      const specular = Math.max(0, -.49 * nx + .61 * ny + .62 * nz) ** 24;
      const edge = (1 - nz) ** 4;
      const reflection = 90 * specular + 50 * edge + 55 * Math.exp(-(((u - .8) * 12) ** 2));
      const i = (y * width + x) * 4;
      image.data[i] = 6 + key * 23 + reflection * .87;
      image.data[i + 1] = 28 + key * 78 + reflection;
      image.data[i + 2] = 40 + key * 88 + reflection;
      image.data[i + 3] = 255;
    }
  }
  ctx.putImageData(image, 0, 0);
}

function Shade() {
  const ref = useRef<HTMLCanvasElement>(null);
  useLayoutEffect(() => {
    if (ref.current && typeof CanvasRenderingContext2D !== 'undefined') paintShade(ref.current);
  }, []);
  return <canvas className={styles.shade} ref={ref} width={352} height={144} />;
}

const reduced = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

export function PendantLamp({ login = false }: { login?: boolean }) {
  const { light, toggle } = useTheme();
  const zh = useLanguage().language === 'zh';
  const handle = useRef<HTMLSpanElement>(null);
  const fixture = useRef<HTMLSpanElement>(null);
  const drag = useRef<{ id: number; x: number; y: number } | null>(null);
  const ignoreClick = useRef(false);
  const label = light ? (zh ? '切換至深色模式' : 'Switch to dark mode') : (zh ? '切換至亮色模式' : 'Switch to light mode');
  const hint = zh ? '下拉燈繩或點按吊燈' : 'Pull the cord or tap the lamp';

  function release(pull: number, lean: number, switchLight: boolean) {
    const cord = handle.current!, lamp = fixture.current!;
    cord.style.removeProperty('height');
    lamp.style.removeProperty('transform');
    if (!reduced() && cord.animate) {
      const travel = Math.max(pull, switchLight ? 15 : 0);
      const swing = lean || (switchLight ? (light ? -3 : 3) : 0);
      // The short chain rebounds faster than the heavier suspended shade.
      const frames = Array.from({ length: 45 }, (_, i) => {
        const t = i / 44;
        const spring = Math.exp(-6 * t) * Math.cos(13 * t);
        return { height: `calc(.35em + ${travel * spring}px)` };
      });
      if (pull < 5) frames.unshift({ height: '.35em' }, { height: 'calc(.35em + 6px)' });
      cord.animate(frames, { duration: 500 });
      lamp.animate(Array.from({ length: 61 }, (_, i) => {
        const t = i / 60;
        return { transform: `rotate(${swing * Math.exp(-4.8 * t) * Math.cos(12 * t)}deg)` };
      }), { duration: 870 });
    }
    if (switchLight) toggle();
  }

  function start(e: PointerEvent<HTMLButtonElement>) {
    if (drag.current || e.button !== 0 || e.isPrimary === false) return;
    ignoreClick.current = false;
    e.currentTarget.setPointerCapture?.(e.pointerId);
    drag.current = { id: e.pointerId, x: e.clientX, y: e.clientY };
    for (const part of [handle.current, fixture.current]) part?.getAnimations?.().forEach(a => a.cancel());
  }
  function move(e: PointerEvent<HTMLButtonElement>, end = false) {
    const origin = drag.current;
    if (!origin || e.pointerId !== origin.id) return;
    const dx = e.clientX - origin.x, dy = e.clientY - origin.y;
    const pull = Math.max(0, Math.min(dy, 26 + Math.max(0,dy-26) * .15, 45));
    const lean = Math.min(9, Math.max(-9, -dx / 4));
    if (!end) {
      handle.current!.style.height = `calc(.35em + ${pull}px)`;
      if (!reduced()) fixture.current!.style.transform = `rotate(${lean}deg)`;
      return;
    }
    drag.current = null;
    ignoreClick.current = true;
    const tap = Math.hypot(dx,dy) < 6;
    release(pull, lean, tap || (dy >= 15 && dy > Math.abs(dx) * .6));
  }
  function cancel(e: PointerEvent<HTMLButtonElement>) {
    if (drag.current?.id !== e.pointerId) return;
    drag.current = null;
    ignoreClick.current = true;
    release(0, 0, false);
  }
  return <button type="button" className={styles.lamp} data-tour="header-theme" data-login={login}
    aria-label={label} aria-pressed={light} title={hint + ' · ' + label}
    onPointerDown={start} onPointerMove={e => move(e)} onPointerUp={e => move(e,true)}
    onPointerCancel={cancel} onLostPointerCapture={cancel}
    onClick={e => {
      if (!ignoreClick.current || e.detail === 0) release(0,0,true);
      ignoreClick.current = false;
    }}>
    <span ref={fixture} aria-hidden="true" className={styles.fixture}>
      <span className={styles.beam} />
      <span className={styles.wire} />
      <span className={styles.cap} />
      <Shade />
      <span className={styles.rim} />
      <span className={styles.bulb} />
      <span ref={handle} className={styles.cord}><span /></span>
    </span>
  </button>;
}
