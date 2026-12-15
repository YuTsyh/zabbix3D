import { useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import type { CableExample } from './cableExample';
import styles from './CableWalkthrough.module.css';

export type CableStage = 'device' | 'port' | 'trace' | 'compare';

interface Props {
  zh: boolean;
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

export default function CableWalkthrough({ zh, sample, device, peer, room, stage, available, onStage, onClose }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const card = useRef<HTMLElement>(null);
  const primary = useRef<HTMLButtonElement>(null);
  const [layout, setLayout] = useState<Layout | null>(null);
  const [missing, setMissing] = useState(false);
  const first = stage === 'device', choosing = stage === 'port';
  const fullPath = !first && !choosing;
  const failed = missing || !available;
  const { socket, port, peerPort } = sample;

  useLayoutEffect(() => {
    const modal = dialog.current!;
    const ports = document.querySelector<HTMLDetailsElement>('[data-tour="info-cabling"]');
    const wasOpen = ports?.open;
    modal.showModal();
    return () => {
      modal.close();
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

  const next = () => failed || fullPath ? onClose() : onStage(first ? 'port' : 'trace');
  const nextLabel = failed || fullPath ? (zh ? '完成' : 'Done')
    : first ? (zh ? '找接線' : 'Find a cable') : (zh ? '固定高亮' : 'Pin cable');
  const title = failed ? (zh ? '接線資料已變更' : 'Connection unavailable')
    : first ? (zh ? '從已接線的設備開始' : 'Start with a connected device')
    : choosing ? (zh ? '選取一條接線' : 'Select one cable')
    : stage === 'trace' ? (zh ? '沿著亮線看兩端' : 'Follow the highlighted cable')
    : (zh ? '已解除固定' : 'Cable unpinned');
  const body = failed
    ? (zh ? '目前無法顯示這條接線。請結束導覽，重新載入接線資料後再試。' : 'Close the walkthrough and reload the connections to try again.')
    : first ? socket
      ? (zh ? '選取插座排後，綠色編號表示有接線紀錄。點選框內區域，查看其中一孔。' : 'Select a bank to see connected sockets in green. Choose the highlighted area to inspect one.')
      : (zh ? '選取設備後，點「接線與連接埠」展開清單，查看已連接的埠。' : 'After selecting a device, open Cables and ports to see its connections.')
    : choosing ? socket
      ? (zh ? `點選框內的第 ${port.split(' ')[1]} 孔，固定這條線。其他線路會淡化。` : `Choose ${port} in the frame to pin its cable and fade the others.`)
      : (zh ? `點選框內的 ${port} 固定接線。平常也能直接點選 3D 線路。` : `Select ${port} to pin this connection. You can also click its cable in 3D.`)
    : stage === 'trace'
      ? (zh ? 'A 是選取的孔位，B 是對端。試按「解除固定」比較差異。平常也可以再點一次線路或空白地板。' : 'Both ends are now in view. Click the same cable or empty floor to unpin it.')
      : (zh ? '線路已恢復一般顯示。試試重新固定，比較前後的差異。' : 'All connections are back to normal. Pin the cable again to compare.');

  return <dialog ref={dialog} className={styles.overlay} data-tour="cable-walkthrough"
    aria-labelledby="trace-title" aria-describedby="trace-body"
    onCancel={e => { e.preventDefault(); onClose(); }}>
    {!failed && layout?.spot && <button className={styles.spot} type="button" style={layout.spot}
      aria-label={zh ? '點選框選位置' : 'Use highlighted control'} onClick={next} />}
    {(!layout?.spot || failed) && <div className={styles.shade} />}
    <section ref={card} className={styles.card} style={layout?.card} data-stage={stage}>
      <div className={styles.top}>
        <span>3D {zh ? '線路' : 'cables'}　{first ? 1 : choosing ? 2 : 3} / 3</span>
        <button type="button" onClick={onClose}>{zh ? '結束導覽' : 'Exit tour'}</button>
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
        {!first && !failed && <button type="button" onClick={() => onStage(choosing ? 'device' : 'port')}>{zh ? '上一步' : 'Back'}</button>}
        {fullPath && !failed && <button type="button" onClick={() => onStage(stage === 'trace' ? 'compare' : 'trace')}>
          {stage === 'trace' ? (zh ? '解除固定' : 'Unpin') : (zh ? '重新固定' : 'Pin again')}
        </button>}
        <button className={styles.primary} type="button" ref={primary} onClick={next}>{nextLabel}</button>
      </div>
    </section>
  </dialog>;
}
