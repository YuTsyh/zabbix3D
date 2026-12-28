import { dashboardText } from '../i18n/dashboard';
import { useEffect, useId, useRef, type PointerEvent } from 'react';
import { useLanguage } from '../context/LanguageContext';
import { useTheme } from '../context/ThemeContext';
import styles from './PendantLamp.module.css';

interface Pull {
  id: number; x: number; y: number; anchorX: number; anchorY: number; rest: number;
}

export function PendantLamp({ login = false }: { login?: boolean }) {
  const { light, toggle } = useTheme();
  const lang = useLanguage().language;
  const steel = useId();
  const fixture = useRef<SVGSVGElement>(null);
  const cord = useRef<SVGPathElement>(null);
  const grip = useRef<HTMLSpanElement>(null);
  const drag = useRef<Pull | null>(null);
  const ignoreClick = useRef(false);
  const label = light ? (dashboardText(lang, 'pendantLamp.switchToDarkMode')) : (dashboardText(lang, 'pendantLamp.switchToLightMode'));
  const reduced = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

  const motion = useRef(0);
  const pending = useRef(false);
  useEffect(() => () => cancelAnimationFrame(motion.current), []);

  function draw(x: number, y: number, rest: number, bow: number) {
    const length = Math.hypot(x, y) || 1;
    // Bend perpendicular to tension. Orient the brass ring along the tangent
    // at the heavy end, not along the straight line to the ceiling.
    const bx = -y / length * bow, by = x / length * bow;
    const scale = 24 / rest;
    const cx = (x*.44 + bx)*scale, cy = (y*.44 + by)*scale;
    cord.current!.setAttribute('d', `M0 0 Q${cx} ${cy} ${x*scale} ${y*scale}`);
    const tilt = -Math.atan2(x*scale-cx, y*scale-cy);
    grip.current!.style.transform = `translate3d(${x}px,${y-rest}px,0) rotate(${tilt}rad)`;
  }

  function settle() {
    if (motion.current) cancelAnimationFrame(motion.current);
    motion.current = 0;
    cord.current!.setAttribute('d','M0 0 V24');
    grip.current!.style.transform = '';
    if (pending.current) { pending.current=false; toggle(); }
  }

  function release(x: number, y: number, rest: number, flip: boolean) {
    settle();
    const reach = Math.hypot(x,y);
    if (reduced() || typeof cord.current!.getTotalLength !== 'function') {
      if (flip) toggle();
      return;
    }
    const start = performance.now();
    const angle = Math.atan2(x,y);
    const direction = Math.abs(x) < 2 ? 1 : Math.sign(x);
    const speed = Math.min(1,reach/280);
    // The reel only takes 120ms. Let the heavy ring lag behind the cord
    // during that stroke, then model a short, underdamped pendulum.
    const tick = (now: number) => {
      const t = Math.max(0,(now-start)/1000);
      if (t >= .72) { settle(); return; }
      const u = Math.min(1,t/.12);
      const tail = Math.max(0,t-.12);
      const decay = Math.exp(-7*tail);
      const swing = direction*(.28+speed*.46);
      const tilt = angle*(1-u*u) + swing*u*u*decay*Math.cos(26*tail);
      const radius = rest+(reach-rest)*(1-u)**2
        - rest*.36*Math.sin(43*tail)*Math.exp(-12*tail);
      const bow = direction*(Math.sin(u*Math.PI)*Math.min(90,radius*.65)
        + rest*.33*decay*Math.sin(31*tail));
      draw(radius*Math.sin(tilt),radius*Math.cos(tilt),rest,bow);
      // Don't freeze a fully extended cord in the browser's theme snapshot.
      if (pending.current && u===1) { pending.current=false; toggle(); }
      motion.current=requestAnimationFrame(tick);
    };
    pending.current=flip;
    tick(start);
  }

  function start(e: PointerEvent<HTMLButtonElement>) {
    if (drag.current || e.button !== 0 || e.isPrimary === false) return;
    ignoreClick.current = false;
    e.currentTarget.setPointerCapture?.(e.pointerId);
    settle();
    const box = fixture.current!.getBoundingClientRect();
    drag.current = { id:e.pointerId, x:e.clientX, y:e.clientY,
      anchorX:box.left + box.width/2, anchorY:box.top + box.height*.48, rest:box.height*.37 || 22 };
  }

  function move(e: PointerEvent<HTMLButtonElement>, end = false) {
    const origin = drag.current;
    if (!origin || e.pointerId !== origin.id) return;
    const dx = e.clientX - origin.x, dy = e.clientY - origin.y;
    const distance = Math.hypot(dx,dy);
    const x = e.clientX - origin.anchorX, y = e.clientY - origin.anchorY;
    if (!end) {
      if (distance >= 3) draw(x,y,origin.rest,Math.sign(x)*Math.min(Math.abs(x)*.045,24));
      return;
    }
    drag.current = null;
    ignoreClick.current = true;
    const tap = distance < 6;
    release(tap ? 0 : x, tap ? origin.rest + 14 : y, origin.rest,
      tap || distance >= 64 || (dy >= 15 && dy > Math.abs(dx) * .6));
  }

  function cancel(e: PointerEvent<HTMLButtonElement>) {
    if (drag.current?.id !== e.pointerId) return;
    drag.current = null;
    ignoreClick.current = true;
    settle();
  }

  return <button type="button" className={styles.lamp} data-tour="header-theme" data-login={login}
    aria-label={label} aria-pressed={light}
    aria-description={dashboardText(lang, 'pendantLamp.pullTheCordInAnyDirectionOr')}
    onPointerDown={start} onPointerMove={e => move(e)} onPointerUp={e => move(e,true)}
    onPointerCancel={cancel} onLostPointerCapture={cancel}
    onClick={e => {
      if (e.detail === 0) {
        settle();
        toggle(true);
      } else if (!ignoreClick.current) {
        const rest = (fixture.current?.getBoundingClientRect().height || 60) * .37;
        release(0,rest + 14,rest,true);
      }
      ignoreClick.current = false;
    }}>
    <span className={styles.beam} />
    <svg ref={fixture} className={styles.fixture} viewBox="0 0 260 232" aria-hidden="true">
      <defs><linearGradient id={steel}>
        {['#223143','#7690a5','#e9f7ff','#50647c','#152239','#8097b3','#25364a'].map((color,i)=>
          <stop key={color} offset={i/6} stopColor={color}/>)}
      </linearGradient></defs>
      <path d="M130 -5V111 M118 25L47 94 M142 25L213 94" stroke={light?'#435875':'#9cafc3'} strokeWidth="3.3" fill="none"/>
      <rect x="125" y="-2" width="10" height="20" fill={`url(#${steel})`}/>
      <rect x="112" y="10" width="36" height="18" rx="4" fill={`url(#${steel})`}/>
      {[18,-18].map(angle=><g key={angle} transform={`rotate(${angle} 130 113)`}>
        <g fill="none">
          <ellipse cx="130" cy="113" rx="87" ry="27" stroke="#0a1a2e" strokeWidth="15"/>
          <ellipse cx="130" cy="113" rx="87" ry="27" stroke={`url(#${steel})`} strokeWidth="12"/>
          <ellipse className={styles.led} cx="130" cy="114" rx="87" ry="27" strokeWidth="5"/>
        </g>
      </g>)}
      <circle cx="130" cy="111" r="10" fill={`url(#${steel})`}/>
      <circle cx="130" cy="111" r="6" fill="#effaff"/>
    </svg>
    <svg className={styles.cord} viewBox="0 0 24 24" aria-hidden="true">
      <path ref={cord} d="M0 0 V24" stroke={light?'#446281':'#bacee3'} fill="none" strokeWidth="1.65"
        strokeLinecap="round" vectorEffect="non-scaling-stroke"/>
    </svg>
    <span ref={grip} className={styles.grip} />
  </button>;
}
