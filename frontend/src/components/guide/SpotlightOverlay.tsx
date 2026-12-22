import { toursText } from '../../i18n/tours';
import { usePanelDialog } from '../usePanelDialog';
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { useLanguage } from '../../context/LanguageContext';
import type { SpotlightStep } from './spotlightTypes';
import styles from './SpotlightOverlay.module.css';

type Rect = { top: number; left: number; width: number; height: number };

function measure(el: Element, pad: number): Rect {
  const r = el.getBoundingClientRect();
  return {
    top: Math.max(0, r.top - pad),
    left: Math.max(0, r.left - pad),
    width: Math.max(0, Math.min(window.innerWidth, r.right + pad) - Math.max(0, r.left - pad)),
    height: Math.max(0, Math.min(window.innerHeight, r.bottom + pad) - Math.max(0, r.top - pad)),
  };
}

function tipPosition(r: Rect, w: number, h: number): CSSProperties {
  const gap = 12;
  const below = innerHeight - r.top - r.height - gap - 8;
  const above = r.top - gap - 8;
  const left = Math.max(8, Math.min(innerWidth - w - 8, r.left + (r.width - w) / 2));
  if (below >= h) return { left, top: r.top + r.height + gap };
  if (above >= h) return { left, top: r.top - h - gap };
  const top = Math.max(8, Math.min(innerHeight - h - 8, r.top + (r.height - h) / 2));
  if (innerWidth - r.left - r.width >= w + gap + 8) return { top, left: r.left + r.width + gap };
  if (r.left >= w + gap + 8) return { top, left: r.left - w - gap };
  return below >= above ? { left, top: r.top + r.height + gap, maxHeight: below }
    : { left, top: 8, maxHeight: above };
}

export default function SpotlightOverlay({ steps, index, onStep, onClose, notice }: {
  steps: SpotlightStep[];
  index: number;
  onStep: (n: number) => void;
  onClose: () => void;
  notice?: string;
}) {
  const zh = useLanguage().language === 'zh';
  const step = steps[index];
  const { dialog, dismiss, onCancel } = usePanelDialog(onClose);
  const card = useRef<HTMLDivElement>(null);
  const primary = useRef<HTMLButtonElement>(null);
  const [layout, setLayout] = useState<{ rect: Rect; style: CSSProperties }>();
  const [missing, setMissing] = useState(false);
  const last = !!notice || index === steps.length - 1;
  const next = () => last ? dismiss() : onStep(index + 1);
  const action = last ? (toursText(zh, 'cableWalkthrough.done')) : (toursText(zh, 'navigationPractice.next'));

  const ready = !!layout || missing;
  useEffect(() => {
    if (ready) primary.current?.focus({ preventScroll: true });
  }, [ready, index]);

  // Keep the same overlay between steps so the dimmed room never flashes.
  useLayoutEffect(() => {
    if (notice) {
      primary.current?.focus({ preventScroll: true });
      return;
    }
    let previous = '';
    let frame = 0, timer = 0;
    let opened: HTMLDetailsElement | undefined;
    let current: Element | null = null;
    const started = performance.now();
    const track = () => {
      const el = current?.isConnected ? current : document.querySelector(step.selector);
      if (el && current !== el) {
        current = el;
        if (!el.matches('summary')) {
          const fold = el.closest('details');
          if (fold && !fold.open) { opened = fold; fold.open = true; }
        }
        // Includes scrolling nested rails and the search results, even within the viewport.
        if (!el.matches('[data-tour="guide-device"]')) {
          el.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' });
        }
      }
      const tip = card.current!;
      const r = el && measure(el, step.pad ?? 6);
      if (r && el?.getClientRects().length && r.width > 0 && r.height > 0) {
        const w = tip.offsetWidth, h = tip.scrollHeight + 2;
        const signature = [r.left, r.top, r.width, r.height, w, h, innerWidth, innerHeight].map(Math.round).join(',');
        if (previous !== signature) {
          previous = signature;
          setMissing(false);
          setLayout({ rect: r, style: tipPosition(r, w, h) });
        }
      } else if (performance.now() - started > 1200) {
        setLayout(undefined);
        setMissing(true);
        previous = '';
      }
      // Follow the initial 3D camera flight, then only check for slow layout changes.
      if (performance.now() - started < 650) frame = requestAnimationFrame(track);
      else timer = window.setTimeout(schedule, 300);
    };
    const schedule = () => {
      clearTimeout(timer);
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(track);
    };
    track();
    window.addEventListener('resize', schedule);
    window.addEventListener('scroll', schedule, true);
    return () => {
      window.removeEventListener('resize', schedule);
      window.removeEventListener('scroll', schedule, true);
      clearTimeout(timer);
      cancelAnimationFrame(frame);
      if (opened) opened.open = false;
    };
  }, [step, notice]);

  return <dialog data-fullscreen="" ref={dialog} className={styles.root} aria-labelledby="guide-title" aria-describedby="guide-copy"
    data-guide-selector={step?.selector} data-ready={layout ? 'target' : missing || notice ? 'notice' : 'loading'}
    onCancel={onCancel}
    onKeyDown={e => {
      e.stopPropagation();
      if (e.repeat) return;
      if (e.key === 'ArrowLeft' && index > 0) onStep(index - 1);
      if (e.key === 'ArrowRight' && !last) next();
    }}>
    {layout ? <button type="button" className={styles.hole} style={layout.rect} onClick={next}
      aria-label={action} tabIndex={-1} /> : <div className={styles.backdrop} />}
    <div ref={card} className={styles.card} style={layout?.style ?? { top: 24, right: 16, visibility: missing || notice ? 'visible' : 'hidden' }}>
      <div className={styles.stepMeta}>
        {notice ? (toursText(zh, 'spotlightOverlay.walkthrough')) :
          <>{index + 1} / {steps.length} · {last ? (toursText(zh, 'spotlightOverlay.clickTheHighlightToFinish'))
            : (toursText(zh, 'spotlightOverlay.clickTheHighlightToContinue'))}</>}
      </div>
      <h3 className={styles.cardTitle} id="guide-title">{(zh ? step?.titleZh : step?.titleEn) ?? toursText(zh, 'navigation.title')}</h3>
      <p className={styles.cardBody} id="guide-copy">{notice || (zh ? step.bodyZh : step.bodyEn)}
        {missing && <strong role="status">{toursText(zh, 'spotlightOverlay.noMatchingItemIsVisibleYouCan')}</strong>}
      </p>
      <div className={styles.cardActions}>
        <button type="button" className={styles.btnGhost} onClick={dismiss}>{toursText(zh, 'spotlightOverlay.exit')} · Esc</button>
        <div className={styles.cardActionsRight}>
          {index > 0 && <button type="button" className={styles.btnGhost} onClick={() => onStep(index - 1)}>
            {toursText(zh, 'cableWalkthrough.back')}
          </button>}
          <button ref={primary} type="button" className={styles.btnPrimary} onClick={next}>{action}</button>
        </div>
      </div>
    </div>
  </dialog>;
}
