import { useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import { useLanguage } from '../context/LanguageContext';
import { packs, type Pack } from '../i18n/packs';
import css from './LanguageSwitcher.module.css';

const sun = Array.from({ length: 24 }, (_, i) => {
  const r = i % 2 ? 2.6 : 4.5;
  return [9 + r * Math.sin(i * Math.PI / 12), 6 - r * Math.cos(i * Math.PI / 12)].join(',');
}).join(' ');

function Flag({ pack }: { pack: Pack }) {
  const code = pack.region ?? new Intl.Locale(pack.tag).maximize().region;
  if (code === 'TW') return <svg aria-hidden="true" data-flag={code} viewBox="0 0 36 24">
    <path fill="#e03738" d="M0 0h36v24H0z"/><path fill="#143c9e" d="M0 0h18v12H0z"/>
    <polygon fill="white" points={sun}/><circle cx="9" cy="6" r="2.35" fill="white" stroke="#143c9e" strokeWidth=".45"/>
  </svg>;
  if (code === 'US') return <svg aria-hidden="true" data-flag={code} viewBox="0 0 36 24">
    <path fill="white" d="M0 0h36v24H0z"/>
    {Array.from({ length: 7 }, (_, i) => <rect key={i} y={48*i/13} width="36" height={24/13} fill="#cd344b"/>)}
    <path fill="#233f81" d="M0 0h16v12.93H0z"/>
    {Array.from({ length: 9 }, (_, i) => <path key={i} d={'M' + (i%2 ? 2.8 : 1.5) + ' ' + (1.1+i*1.34) + 'h' + (i%2 ? 11 : 13.5)}
      stroke="white" strokeWidth=".94" strokeDasharray=".2 2.4" strokeLinecap="round"/>)}
  </svg>;
  if (code === 'JP') return <svg aria-hidden="true" data-flag={code} viewBox="0 0 36 24">
    <path fill="white" d="M0 0h36v24H0z"/><circle cx="18" cy="12" r="7.2" fill="#bc002d"/>
  </svg>;
  const text = code && /^[A-Z]{2}$/.test(code)
    ? String.fromCodePoint(...Array.from(code, c => 127397 + c.charCodeAt(0)))
    : pack.tag.split('-')[0].toUpperCase();
  return <span aria-hidden="true" data-flag={code ?? pack.id}>{text}</span>;
}

// Keep the list beside the flag unless neither side fits (narrow screens).
function positionList(button: HTMLElement, list: HTMLElement) {
  const box = button.getBoundingClientRect();
  const gap = 4, edge = 8;
  const width = list.offsetWidth;
  const right = box.right + gap + width <= window.innerWidth - edge;
  const left = !right && box.left - gap - width >= edge;
  const x = right ? box.right + gap : left ? box.left - gap - width
    : Math.max(edge, Math.min(box.left, window.innerWidth - edge - width));
  const start = right || left ? box.top : box.bottom + gap;
  const y = Math.max(edge, Math.min(start, window.innerHeight - edge - list.offsetHeight));
  list.style.left = (x - box.left) + 'px';
  list.style.top = (y - box.top) + 'px';
  list.dataset.side = left ? 'left' : 'right';
}

export default function LanguageSwitcher({ className = '', header = false }: { className?: string; header?: boolean }) {
  const { language, setLanguage, t, loadingLanguage, languageError } = useLanguage();
  const current = packs.find(pack => pack.id === language)!;
  const multiple = packs.length > 2;
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const id = useId();

  useLayoutEffect(() => {
    if (!open || !trigger.current || !menu.current) return;
    const button = trigger.current, list = menu.current;
    const position = () => positionList(button, list);
    const outside = (event: PointerEvent) => {
      if (!button.parentElement?.contains(event.target as Node)) setOpen(false);
    };
    position();
    const selected = list.querySelector<HTMLButtonElement>('[aria-checked="true"]');
    selected?.focus({ preventScroll: true });
    if (selected) list.scrollTop = selected.offsetTop - (list.clientHeight - selected.offsetHeight) / 2;
    window.addEventListener('resize', position);
    document.addEventListener('pointerdown', outside, true);
    return () => {
      window.removeEventListener('resize', position);
      document.removeEventListener('pointerdown', outside, true);
    };
  }, [open]);

  const close = () => {
    setOpen(false);
    trigger.current?.focus({ preventScroll: true });
  };
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (!multiple) return;
    const { key } = event;
    if (!open && !['ArrowDown', 'ArrowUp'].includes(key)) return;
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End', 'Escape'].includes(key)) return;
    event.preventDefault();
    event.stopPropagation();
    if (!open) return setOpen(true);
    if (key === 'Escape') return close();
    const items = Array.from(menu.current!.querySelectorAll('button'));
    const index = items.indexOf(document.activeElement as HTMLButtonElement);
    const next = key === 'Home' ? 0 : key === 'End' ? items.length - 1
      : (index + (key === 'ArrowUp' ? -1 : 1) + items.length) % items.length;
    items[next].focus();
  };

  return <div className={css.anchor + ' ' + className} onKeyDown={onKeyDown}
    onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false); }}>
    <button type="button" className={css.picker} ref={trigger} data-tour={header ? 'header-lang' : undefined}
      data-language={language} aria-label={t('language.choose') + ' · ' + current.name} aria-busy={loadingLanguage}
      aria-description={multiple ? undefined : t('loginView.switchLanguage')}
      aria-haspopup={multiple ? 'menu' : undefined} aria-expanded={multiple ? open : undefined}
      aria-controls={multiple ? id : undefined}
      onClick={() => multiple ? setOpen(!open) : setLanguage(packs.find(pack => pack.id !== language)!.id)}>
      <Flag pack={current} />
    </button>
    {multiple && <div id={id} ref={menu} className={css.menu} role="menu" aria-label={t('language.choose')}
      aria-hidden={!open} inert={!open} data-open={open}>
      {packs.map(pack => <button type="button" key={pack.id} lang={pack.tag} role="menuitemradio"
        aria-checked={pack === current} tabIndex={-1} data-locale={pack.id}
        onClick={() => { close(); setLanguage(pack.id); }}>
        <Flag pack={pack} /><bdi>{pack.name}</bdi>
        {pack === current && <span aria-hidden="true" className={css.check}>✓</span>}
      </button>)}
    </div>}
    {languageError && <span role="alert" className={css.error}>{t('language.unavailable')}</span>}
  </div>;
}
