import type { GuideFeatureId } from './userGuideContent';

type Summary = { title: string; changes: string[] };
type Release = { date: string; zh: Summary; en: Summary; guide?: GuideFeatureId };

// Newest first, including the order of releases on the same day. Only publish
// user-visible changes here. Activity records belong in the admin log.
export const releaseNotes: Release[] = [
  {
    date: '2026-12-15', guide: 'overview',
    zh: { title: '公開版預覽', changes: [
      '首次啟動建立獨立管理帳號，可自訂標題和預設語言。',
      '可選擇連接 Zabbix，並從管理介面測試連線與調整同步參數。',
    ] },
    en: { title: 'Public preview', changes: [
      'Initialize a new administrator and customize the dashboard title and default language.',
      'Optionally connect Zabbix, verify host access and tune sync settings in Admin.',
    ] },
  },
];
