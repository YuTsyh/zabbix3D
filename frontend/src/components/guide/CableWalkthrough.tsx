import { toursText } from '../../i18n/tours';
import { usePanelDialog } from '../usePanelDialog';
import { useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import type { CableExample } from './cableExample';
import styles from './CableWalkthrough.module.css';

export type CableStage = 'device' | 'port' | 'trace' | 'compare';

interface Props {
  lang: string;
  sample: CableExample;
  device: string;
  peer: string;
  room: string;
  stage: CableStage;
  available: boolean;
  onStage: (stage: CableStage) => void;
  onClose: () => void;
}

type Layout = { card: CSSProperties; spot?: CSSProperties };

export default function CableWalkthrough({ lang, sample, device, peer, room, stage, available, onStage, onClose }: Props) {
  const { dialog, dismiss, onCancel } = usePanelDialog(onClose);
  const card = useRef<HTMLElement>(null);
  const primary = useRef<HTMLButtonElement>(null);
  const [layout, setLayout] = useState<Layout | null>(null);
  const [missing, setMissing] = useState(false);
  const first = stage === 'device', choosing = stage === 'port';
  const fullPath = !first && !choosing;
  const failed = missing || !available;
  const { socket, port, peerPort } = sample;

  useLayoutEffect(() => {
    const ports = document.querySelector<HTMLDetailsElement>('[data-tour="info-cabling"]');
    const wasOpen = ports?.open;
    return () => {
      if (ports?.isConnected) ports.open = !!wasOpen;
    };
  }, []);

  useLayoutEffect(() => {
    const panel = document.querySelector<HTMLElement>('[data-tour="info-panel"]');
    const ports = panel?.querySelector<HTMLDetailsElement>('[data-tour="info-cabling"]');
    if (ports && !socket) ports.open = !first;
    const selector = socket ? '[data-tour="cable-socket"]' : '[data-tour="cable-connection"]';
    const target = first
      ? panel?.querySelector<HTMLElement>(socket ? '[data-tour="outlet-map"]' : '[data-tour="info-cabling"] summary')
      : choosing ? Array.from(panel?.querySelectorAll<HTMLElement>(selector) ?? []).find(el => el.dataset.wire === sample.id)
      : null;
    setMissing(!fullPath && !target);
    if (target && panel) {
      const box = panel.getBoundingClientRect(), r = target.getBoundingClientRect();
      if (r.top < box.top + 8 || r.bottom > box.bottom - 8) {
        target.scrollIntoView({ block: 'center', behavior: 'instant' });
      }
    }
    primary.current?.focus({ preventScroll: true });
    const measure = () => {
      const box = card.current;
      if (!box || !panel) return;
      const bounds = panel.getBoundingClientRect();
      const rect = target?.getBoundingClientRect();
      const sideBySide = bounds.right < window.innerWidth - 30;
      const width = Math.min(346, (sideBySide ? bounds.width : window.innerWidth) - 24);
      const height = box.offsetHeight;
      const spot = rect && {
        left: rect.left - 4, top: rect.top - 4, width: rect.width + 8, height: rect.height + 8,
      };
      const maxHeight = !sideBySide && fullPath ? bounds.height - 16 : window.innerHeight - 16;
      let left = Math.max(8, bounds.left + (bounds.width - width) / 2);
      let top = bounds.top + (bounds.height - Math.min(height, maxHeight)) / 2;
      if (rect) {
        const below = (target?.closest('[data-tour="outlet-map"]')?.getBoundingClientRect().bottom ?? rect.bottom) + 20;
        const above = rect.top - height - 20;
        if ((sideBySide || above < 8) && below + height <= window.innerHeight - 8) top = below;
        else if (above >= 8) top = above;
        else if (sideBySide) left = bounds.right + 12;
        else top = 8;
      }
      top = Math.max(8, Math.min(window.innerHeight - height - 8, top));
      setLayout({ spot, card: { width, left, top, maxHeight } });
    };
    measure();
    const obs = new ResizeObserver(measure);
    if (panel) obs.observe(panel);
    if (target) obs.observe(target);
    if (card.current) obs.observe(card.current);
    window.addEventListener('resize', measure);
    window.addEventListener('scroll', measure, true);
    return () => {
      obs.disconnect();
      window.removeEventListener('resize', measure);
      window.removeEventListener('scroll', measure, true);
    };
  }, [stage, sample, socket, first, choosing, fullPath, available]);

  const next = () => failed || fullPath ? dismiss() : onStage(first ? 'port' : 'trace');
  const nextLabel = failed || fullPath ? (toursText(lang, 'cableWalkthrough.done'))
    : first ? (toursText(lang, 'cableWalkthrough.findACable')) : (toursText(lang, 'cableWalkthrough.pinCable'));
  const title = failed ? (toursText(lang, 'cableWalkthrough.connectionUnavailable'))
    : first ? (toursText(lang, 'cableWalkthrough.startWithAConnectedDevice'))
    : choosing ? (toursText(lang, 'cableWalkthrough.selectOneCable'))
    : stage === 'trace' ? (toursText(lang, 'cableWalkthrough.followTheHighlightedCable'))
    : (toursText(lang, 'cableWalkthrough.cableUnpinned'));
  const body = failed
    ? (toursText(lang, 'cableWalkthrough.closeTheWalkthroughAndReloadTheConnections'))
    : first ? socket
      ? (toursText(lang, 'cableWalkthrough.selectABankToSeeConnectedSockets'))
      : (toursText(lang, 'cableWalkthrough.afterSelectingADeviceOpenCablesAnd'))
    : choosing ? socket
      ? toursText(lang, 'cableWalkthrough.socket', { outlet: port.split(' ')[1] })
      : (toursText(lang, 'cableWalkthrough.pinConnection', { port }))
    : stage === 'trace'
      ? (toursText(lang, 'cableWalkthrough.bothEndsAreNowInViewClick'))
      : (toursText(lang, 'cableWalkthrough.allConnectionsAreBackToNormalPin'));

  return <dialog data-fullscreen="" ref={dialog} className={styles.overlay} data-tour="cable-walkthrough"
    aria-labelledby="trace-title" aria-describedby="trace-body"
    onCancel={onCancel}>
    {!failed && layout?.spot && <button className={styles.spot} type="button" style={layout.spot}
      aria-label={toursText(lang, 'cableWalkthrough.useHighlightedControl')} onClick={next} />}
    {(!layout?.spot || failed) && <div className={styles.shade} />}
    <section ref={card} className={styles.card} style={layout?.card} data-stage={stage}>
      <div className={styles.top}>
        <span>3D {toursText(lang, 'cableWalkthrough.cables')}　{first ? 1 : choosing ? 2 : 3} / 3</span>
        <button type="button" onClick={dismiss}>{toursText(lang, 'cableWalkthrough.exitTour')}</button>
      </div>
      <div aria-live="polite" aria-atomic="true">
        <h3 id="trace-title">{title}</h3>
        {!failed && !fullPath && <div className={styles.device}>{room} · {device}</div>}
        {!failed && fullPath && <div className={styles.ends}>
          <div><b>A</b><span>{device} · {port}</span></div>
          <div><b>B</b><span>{peer} · {peerPort}</span></div>
        </div>}
        <p id="trace-body">{body}</p>
      </div>
      <div className={styles.actions}>
        {!first && !failed && <button type="button" onClick={() => onStage(choosing ? 'device' : 'port')}>{toursText(lang, 'cableWalkthrough.back')}</button>}
        {fullPath && !failed && <button type="button" onClick={() => onStage(stage === 'trace' ? 'compare' : 'trace')}>
          {stage === 'trace' ? (toursText(lang, 'cableWalkthrough.unpin')) : (toursText(lang, 'cableWalkthrough.pinAgain'))}
        </button>}
        <button className={styles.primary} type="button" ref={primary} onClick={next}>{nextLabel}</button>
      </div>
    </section>
  </dialog>;
}
