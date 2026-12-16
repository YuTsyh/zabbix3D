import type { GuideFeatureId } from './userGuideContent';

type Summary = { title: string; changes: string[] };
type Release = { date: string; zh: Summary; en: Summary; guide?: GuideFeatureId };

// Newest first, including the order of releases on the same day. Only publish
// user-visible changes here. Activity records belong in the admin log.
export const releaseNotes: Release[] = [
  {
    date: '2026-12-16',
    zh: { title: '管理介面與 3D 效能', changes: [
      '管理分頁、清單操作和表單採用一致的版面，空槽可用鍵盤選取。',
      '3D 畫面靜止時暫停重繪，新重大告警短暫閃動後保留紅色標示。回到分頁時自動更新監控資料。'
    ] },
    en: { title: 'Admin layout and 3D performance', changes: [
      'Aligned admin tabs, list actions and fields. Empty rack slots now support keyboard selection.',
      'Idle rooms pause rendering. New critical alerts pulse briefly and stay red. Monitoring refreshes when you return to the tab.'
    ] }
  },
  {
    date: '2026-12-16',
    zh: { title: '帳號管理與密碼變更', changes: [
      '管理員可在「管理」開啟帳號管理，新增帳號、調整權限、重設密碼及停用帳號。異動會寫入系統日誌。',
      '點標題列自己的帳號即可變更密碼。變更後請重新登入。'
    ] },
    en: { title: 'Accounts and passwords', changes: [
      'Admins can add accounts, change roles, reset passwords and disable accounts from Admin → Accounts. Changes appear in the system log.',
      'Select your username to change your password and sign in again.'
    ] }
  },
  {
    date: '2026-12-16', guide: 'nav3d',
    zh: { title: '機房導覽與 Zabbix 批次設定', changes: [
      '首次登入提供互動教學，成功後自動前進。手動巡檢保留設備順序，機櫃列表可看可用空間。',
      '展開連接關係可查看 2D 連接圖與離線影響，Zabbix 主機可從 CSV 選取。',
      '管理員可在網頁設定 API、診斷讀取權限、調整指標對應及批次匯入主機。',
      '告警可依處理狀態篩選，數值型監控項目可查歷史趨勢。Demo Lab 支援模擬主機、群組、標籤與趨勢。',
    ] },
    en: { title: 'Room navigation and Zabbix onboarding', changes: [
      'A skippable introduction advances after each action. Inspect devices manually and check free rack space.',
      'Explore a 2D map and potential outage impact in Connections. Select Zabbix hosts from a CSV.',
      'Admins can configure the API, test access, map metric keys and import multiple hosts.',
      'Filter alerts by state and inspect numeric history. Demo Lab includes simulated groups, tags and history.',
    ] },
  },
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
