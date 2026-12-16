import type { MouseEvent } from 'react';

const pending = new WeakMap<HTMLElement, AbortController>();

/** Scroll only the device rail, never the room or an enclosing page. */
export function revealSection(section: HTMLElement) {
  const rail = section.closest<HTMLElement>('[data-tour="info-panel"]');
  if (!rail || !rail.scrollBy) return;
  pending.get(rail)?.abort();
  const task = new AbortController();
  pending.set(rail, task);
  const stop = () => task.abort();
  for (const type of ['wheel', 'touchstart', 'pointerdown', 'keydown']) {
    rail.addEventListener(type, stop, { passive: true, signal: task.signal });
  }
  // Native details-content transitions are not returned by getAnimations()
  // in every browser. Wait for two stable frames, then scroll only once.
  let frame = 0;
  const afterResize = () => {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(() => { frame = requestAnimationFrame(reveal); });
  };
  const observer = new ResizeObserver(afterResize);
  task.signal.addEventListener('abort', () => {
    observer.disconnect();
    cancelAnimationFrame(frame);
    pending.delete(rail);
  });
  const reveal = () => {
    if (task.signal.aborted) return;
    stop();
    if (!section.isConnected || document.querySelector('dialog[open]')) return;
    const bounds = rail.getBoundingClientRect();
    const box = section.getBoundingClientRect();
    const top = box.top - bounds.top - 12;
    const bottom = box.bottom - bounds.bottom + 12;
    // For tall disclosures leave the heading and the first rows in view.
    const delta = Math.min(top, Math.max(0, bottom));
    if (Math.abs(delta) > 1) rail.scrollBy({
      top: delta, behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth',
    });
  };
  observer.observe(section);
}

export function revealOnExpand(event: MouseEvent<HTMLElement>) {
  const button = (event.target as Element).closest<HTMLElement>('summary, button');
  if (!button || button.closest('dialog')) return;
  if (button.tagName === 'SUMMARY') {
    const details = button.closest('details');
    if (details && !details.open) revealSection(details);
    return;
  }
  if (button.getAttribute('aria-expanded') !== 'false' && !button.hasAttribute('data-reveal')) return;
  const section = button.closest<HTMLElement>('[data-section], [data-tour="info-contract"], [data-tour="info-vms"], [data-tour="info-topo"]');
  if (section) revealSection(section);
}
