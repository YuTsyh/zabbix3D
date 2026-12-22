import { i18n } from '../i18n/runtime';
import { commonText } from '../i18n/common';
import css from './feedback.module.css';

const language = () => i18n.language;
let serial = 0;

function button(label: string, action: () => void) {
  const el = document.createElement('button');
  el.type = 'button';
  el.textContent = label;
  el.onclick = action;
  return el;
}

// Also used by non-React import handlers. Never interpolate filenames, labels or API errors as HTML.
function message(title: string, detail: string) {
  const content = document.createElement('div');
  const heading = document.createElement('strong');
  heading.textContent = title;
  heading.id = 'feedback-' + ++serial;
  const body = document.createElement('p');
  body.textContent = detail;
  body.id = heading.id + '-detail';
  content.append(heading, body);
  return { content, heading, body };
}

/** Only the explicit action button can approve a change. Escape and cancel resolve false. */
export function confirmAction(title: string, detail: string, action: string, destructive = true) {
  const dialog = document.createElement('dialog');
  const { content, heading, body } = message(title, detail);
  dialog.className = css.dialog;
  dialog.dataset.panelMotion = 'open';
  dialog.setAttribute('aria-labelledby', heading.id);
  dialog.setAttribute('aria-describedby', body.id);
  const controls = document.createElement('div');
  controls.className = css.controls;
  if (destructive) {
    const cancel = button(commonText(language(), 'cancel'), () => dialog.close());
    cancel.autofocus = true;
    controls.append(cancel);
  }
  const proceed = button(action, () => dialog.close('approved'));
  proceed.className = destructive ? css.danger : css.primary;
  controls.append(proceed);
  dialog.append(content, controls);
  return new Promise<boolean>(resolve => {
    dialog.onclose = () => {
      dialog.remove();
      resolve(dialog.returnValue === 'approved');
    };
    document.body.append(dialog);
    dialog.showModal();
  });
}

let dismissLast: (() => void) | undefined;
export function notify(title: string, detail = '', error = false) {
  dismissLast?.();
  const notice = document.createElement('div');
  notice.className = css.notice;
  const { content } = message(title, detail);
  content.setAttribute('role', error ? 'alert' : 'status');
  notice.dataset.error = String(error);
  let timer: number;
  const pause = () => window.clearTimeout(timer);
  function dismiss() {
    pause();
    notice.remove();
    if (dismissLast === dismiss) dismissLast = undefined;
  }
  function resume() {
    pause();
    if (!notice.matches(':hover, :focus-within')) timer = window.setTimeout(dismiss, error ? 10000 : 6500);
  }
  const close = button('×', dismiss);
  close.setAttribute('aria-label', commonText(language(), 'feedback.dismissMessage'));
  notice.append(content, close);
  notice.onpointerenter = pause;
  notice.addEventListener('focusin', pause);
  notice.onpointerleave = resume;
  notice.addEventListener('focusout', resume);
  dismissLast = dismiss;
  (Array.from(document.querySelectorAll('dialog[open]')).pop() ?? document.body).append(notice);
  resume();
}
