import { useLanguage } from '../context/LanguageContext';
import { packs, type Pack } from '../i18n/packs';
import css from './LanguageSwitcher.module.css';

const sun = Array.from({ length: 24 }, (_, i) => {
  const r = i % 2 ? 2.6 : 4.5;
  return [9 + r * Math.sin(i * Math.PI / 12), 6 - r * Math.cos(i * Math.PI / 12)].join(',');
}).join(' ');

function Flag({ pack }: { pack: Pack }) {
  const code = pack.region ?? (pack.id === 'zh' ? 'TW' : pack.id === 'en' ? 'US' : new Intl.Locale(pack.tag).region);
  if (code === 'TW') return <svg aria-hidden="true" viewBox="0 0 36 24">
    <path fill="#e03738" d="M0 0h36v24H0z"/><path fill="#143c9e" d="M0 0h18v12H0z"/>
    <polygon fill="white" points={sun}/><circle cx="9" cy="6" r="2.35" fill="white" stroke="#143c9e" strokeWidth=".45"/>
  </svg>;
  if (code === 'US') return <svg aria-hidden="true" viewBox="0 0 36 24">
    <path fill="white" d="M0 0h36v24H0z"/>
    {Array.from({ length: 7 }, (_, i) => <rect key={i} y={48*i/13} width="36" height={24/13} fill="#cd344b"/>)}
    <path fill="#233f81" d="M0 0h16v12.93H0z"/>
    {Array.from({ length: 9 }, (_, i) => <path key={i} d={'M' + (i%2 ? 2.8 : 1.5) + ' ' + (1.1+i*1.34) + 'h' + (i%2 ? 11 : 13.5)}
      stroke="white" strokeWidth=".94" strokeDasharray=".2 2.4" strokeLinecap="round"/>)}
  </svg>;
  const text = code ? String.fromCodePoint(...Array.from(code, c => 127397 + c.charCodeAt(0))) : pack.tag.split('-')[0].toUpperCase();
  return <span aria-hidden="true">{text}</span>;
}

export default function LanguageSwitcher({ className = '', header = false }: { className?: string; header?: boolean }) {
  const { language, setLanguage, t, loadingLanguage, languageError } = useLanguage();
  const tour = header ? 'header-lang' : undefined;
  const style = css.picker + ' ' + className;
  if (packs.length === 2) {
    const next = packs.find(pack => pack.id !== language)!;
    return <button type="button" className={style} data-tour={tour}
      lang={next.tag} aria-label={t('loginView.switchLanguage')}
      onClick={() => setLanguage(next.id)}><Flag pack={next} /></button>;
  }
  const current = packs.find(pack => pack.id === language)!;
  return <>
    <label className={style} data-tour={tour} aria-busy={loadingLanguage}>
      {loadingLanguage ? <span aria-hidden="true">…</span> : <Flag pack={current} />}
      <select aria-label={t('language.choose')} value={language} onChange={event => setLanguage(event.target.value)}>
        {packs.map(pack => <option key={pack.id} value={pack.id} lang={pack.tag}>{pack.name}</option>)}
      </select>
    </label>
    {languageError && <span role="alert" className={css.error}>{t('language.unavailable')}</span>}
  </>;
}
