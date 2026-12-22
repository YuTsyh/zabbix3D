import { commonText } from '../i18n/common';
import type { MouseEvent } from 'react';
import { notify } from './feedback';
import css from './quickMenu.module.css';

type Action = { label: string; run: () => void };
let dismiss: (() => void) | undefined;

export function copyAction(lang: string, label: string, value: string): Action {
  return { label, async run() {
    try {
      if (navigator.clipboard?.writeText) await navigator.clipboard.writeText(value);
      else {
        const field = document.createElement('textarea');
        field.value = value;
        field.style.cssText = 'position:fixed;top:0;left:0;opacity:0';
        const trigger = document.activeElement;
        (document.activeElement?.closest('dialog') ?? document.body).append(field);
        try {
          field.select();
          if (!document.execCommand('copy')) throw Error();
        } finally {
          field.remove();
          if (trigger instanceof HTMLElement) trigger.focus({ preventScroll: true });
        }
      }
      notify(commonText(lang, 'quickMenu.copied'));
    } catch { notify(commonText(lang, 'quickMenu.checkClipboardPermissions'), '', true); }
  } };
}

// Opt in per target. Native menus on inputs, links and the 3D scene are untouched.
export function quickMenu(event: MouseEvent<HTMLElement>, title: string, actions: Action[]) {
  if (!actions.length || event.defaultPrevented) return;
  event.preventDefault();
  event.stopPropagation();
  dismiss?.();
  const trigger = event.currentTarget;
  const menu = document.createElement('div');
  menu.setAttribute('role', 'menu');
  menu.setAttribute('aria-label', title);
  menu.className = css.menu;
  const controller = new AbortController();
  const options = { capture: true, signal: controller.signal };
  function close(restore = true) {
    controller.abort();
    dismiss = undefined;
    menu.remove();
    if (restore && trigger.isConnected) trigger.focus({ preventScroll: true });
  }
  dismiss = () => close(false);
  const heading = document.createElement('strong');
  heading.textContent = title;
  menu.append(heading);
  const buttons = actions.map(({ label, run }) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.setAttribute('role', 'menuitem');
    button.tabIndex = -1;
    button.textContent = label;
    button.onclick = () => {
      const active = trigger.isConnected;
      close();
      if (active) run();
    };
    menu.append(button);
    return button;
  });
  menu.addEventListener('contextmenu', e => e.preventDefault());
  const host = trigger.closest('dialog') ?? document.body;
  host.append(menu);
  if (menu.showPopover) {
    menu.popover = 'manual';
    menu.showPopover();
  }
  const anchor = trigger.getBoundingClientRect();
  const keyboard = !event.clientX && !event.clientY;
  const x = keyboard ? anchor.left : event.clientX, y = keyboard ? anchor.bottom : event.clientY;
  menu.style.left = Math.max(6, Math.min(x, innerWidth - menu.offsetWidth - 6)) + 'px';
  menu.style.top = Math.max(6, Math.min(y, innerHeight - menu.offsetHeight - 6)) + 'px';
  buttons[0].focus({ preventScroll: true });
  function outside(e: Event) {
    if (!menu.contains(e.target as Node)) close(false);
  }
  document.addEventListener('pointerdown', outside, options);
  document.addEventListener('focusin', outside, options);
  document.addEventListener('scroll', outside, options);
  window.addEventListener('resize', dismiss, options);
  // A capture listener here would also receive focus changes between menu items.
  window.addEventListener('blur', dismiss, { signal: controller.signal });
  host.addEventListener('close', dismiss, options);
  window.addEventListener('keydown', e => {
    const i = buttons.indexOf(document.activeElement as HTMLButtonElement);
    const n = buttons.length;
    const next: Record<string, number> = { ArrowUp: (i + n - 1) % n, ArrowDown: (i + 1) % n, Home: 0, End: n - 1 };
    if (e.key === 'Tab') { close(); return; }
    if (e.key !== 'Escape' && !Object.hasOwn(next, e.key)) return;
    e.preventDefault();
    e.stopPropagation();
    if (e.key === 'Escape') close();
    else buttons[next[e.key]].focus();
  }, options);
}
