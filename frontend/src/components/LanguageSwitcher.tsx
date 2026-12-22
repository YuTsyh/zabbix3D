import { useLanguage } from '../context/LanguageContext';
import { packs } from '../i18n/packs';
import css from './LanguageSwitcher.module.css';

export default function LanguageSwitcher({ className, header = false }: { className: string; header?: boolean }) {
  const { language, setLanguage, t, loadingLanguage, languageError } = useLanguage();
  const tour = header ? 'header-lang' : undefined;
  if (packs.length === 2) {
    const next = language === 'zh' ? 'en' : 'zh';
    return <button type="button" className={className} data-tour={tour}
      lang={next === 'zh' ? 'zh-Hant' : 'en'} aria-label={t('loginView.switchLanguage')}
      onClick={() => setLanguage(next)}>{t('loginView.languageCode')}</button>;
  }
  const current = packs.find(pack => pack.id === language)!;
  const base = current.tag.split('-')[0];
  const short = packs.filter(pack => pack.tag.split('-')[0] === base).length > 1 ? current.tag : base.toUpperCase();
  return <>
    <label className={className + ' ' + css.picker} data-tour={tour} aria-busy={loadingLanguage}>
      <span aria-hidden="true">{loadingLanguage ? '…' : short + ' ▾'}</span>
      <select aria-label={t('language.choose')} value={language} onChange={event => setLanguage(event.target.value)}>
        {packs.map(pack => <option key={pack.id} value={pack.id} lang={pack.tag}>{pack.name}</option>)}
      </select>
    </label>
    {languageError && <span role="alert" className={css.error}>{t('language.unavailable')}</span>}
  </>;
}
