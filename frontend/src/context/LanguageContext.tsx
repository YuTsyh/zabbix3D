import { createContext, useContext, useState, ReactNode } from 'react';

type Language = 'en' | 'zh';

interface Translations {
  [key: string]: { en: string; zh: string };
}

/**
 * UI copy — prefer plain words operators understand at a glance.
 * Convention: 設備 = twin device; Zabbix 主機 = Zabbix host binding;
 * 同步數值 = last Zabbix sync snapshot (not live stream).
 */
const translations: Translations = {
  // Dashboard status (short chips)
  ok: { en: 'OK', zh: '正常' },
  warn: { en: 'Warn', zh: '警告' },
  crit: { en: 'Crit', zh: '嚴重' },
  unkn: { en: 'Unknown', zh: '未知' },
  // Top bar
  environment: { en: 'Room', zh: '機房' },
  show3DLabels: { en: '3D labels', zh: '3D 名稱' },
  fontSize: { en: 'Text size', zh: '文字大小' },
  fontSizeSm: { en: 'S', zh: '小' },
  fontSizeMd: { en: 'M', zh: '中' },
  fontSizeLg: { en: 'L', zh: '大' },
  syncing: { en: 'Syncing…', zh: '同步中…' },
  syncZabbix: { en: 'Sync Zabbix', zh: '同步 Zabbix' },
  searchPlaceholder: { en: 'Device, host, rack, alert…', zh: '搜尋設備、主機、機櫃、告警…' },
  noMatchingDevices: { en: 'No matching devices', zh: '找不到符合的設備' },
  // 3D help overlay
  helpNavTitle: { en: '3D controls', zh: '3D 操作' },
  helpRotate: { en: 'Left drag', zh: '左鍵拖曳' },
  helpRotateVal: { en: 'Rotate view', zh: '旋轉視角' },
  helpPan: { en: 'Right drag', zh: '右鍵拖曳' },
  helpPanVal: { en: 'Pan camera', zh: '移動視角' },
  helpZoom: { en: 'Scroll', zh: '滾輪' },
  helpZoomVal: { en: 'Zoom', zh: '放大縮小' },
  helpSelect: { en: 'Click device', zh: '點設備' },
  helpSelectVal: { en: 'Select', zh: '選擇設備' },
  helpDragFloor: { en: 'Drag floor device', zh: '拖曳地板設備' },
  helpDragFloorVal: { en: 'Move on floor', zh: '移動位置' },
  helpDragRack: { en: 'Drag rack device', zh: '拖曳機櫃設備' },
  helpDragRackVal: { en: 'Change U position', zh: '調整 U 位置' },
  helpDeselect: { en: 'Click empty floor', zh: '點空白處' },
  helpDeselectVal: { en: 'Clear selection', zh: '取消選擇' },
  // Device details panel
  uPosition: { en: 'U position', zh: 'U 位置' },
  slot: { en: 'U', zh: 'U' },
  zabbixHostId: { en: 'Zabbix host ID', zh: 'Zabbix 主機編號' },
  selectDevicePrompt: {
    en: 'Click a device in the 3D view to see details.',
    zh: '請在 3D 畫面中點選設備，查看詳細資訊。',
  },
  // Metrics
  cpuLoad: { en: 'CPU', zh: 'CPU' },
  memoryUsage: { en: 'Memory', zh: '記憶體' },
  diskSpace: { en: 'Disk', zh: '磁碟' },
  netIn: { en: 'Net in', zh: '網路接收' },
  netOut: { en: 'Net out', zh: '網路傳送' },
  upsLoad: { en: 'UPS load', zh: 'UPS 負載' },
  batteryLevel: { en: 'Battery', zh: '電池電量' },
  customTelemetry: { en: 'Pinned items', zh: '常用監控' },
  // Cabling
  cablingOutletMappings: { en: 'Ports & cables', zh: '接線埠' },
  suppliedFrom: { en: 'From', zh: '來自' },
  // Keys modal — last sync snapshot, not a live stream
  zabbixStatusKeyValuePairs: {
    en: 'Zabbix items (last sync)',
    zh: 'Zabbix 監控項目（最近同步）',
  },
  searchMonitoredKey: { en: 'Search items…', zh: '搜尋監控項目…' },
  snapshotValue: { en: 'Synced value', zh: '同步數值' },
  // Admin header
  adminControl: { en: 'Admin', zh: '管理' },
  exitAdmin: { en: 'Exit admin', zh: '離開管理' },
  // Expand
  expand: { en: 'Expand', zh: '放大' },
  // Admin tabs
  tabRooms: { en: 'Rooms', zh: '機房' },
  tabRacks: { en: 'Racks', zh: '機櫃' },
  tabDevices: { en: 'Devices', zh: '設備' },
  tabModels: { en: 'Models', zh: '型號' },
  tabZabbix: { en: 'Zabbix', zh: 'Zabbix' },
  // Admin — room
  roomName: { en: 'Room name', zh: '機房名稱' },
  widthMeters: { en: 'Width (m)', zh: '寬度（公尺）' },
  depthMeters: { en: 'Depth (m)', zh: '深度（公尺）' },
  heightMeters: { en: 'Height (m)', zh: '高度（公尺）' },
  createRoom: { en: 'Create room', zh: '新增機房' },
  cancel: { en: 'Cancel', zh: '取消' },
  // Admin — rack
  rackName: { en: 'Rack name', zh: '機櫃名稱' },
  createRack: { en: 'Create rack', zh: '新增機櫃' },
  // Admin — device
  deviceName: { en: 'Device name', zh: '設備名稱' },
  selectModel: { en: '-- Select model --', zh: '-- 請選擇型號 --' },
  zabbixHostName: { en: 'Zabbix host name', zh: 'Zabbix 主機名稱' },
  browseZabbixHosts: { en: 'Pick Zabbix hosts', zh: '選擇 Zabbix 主機' },
  saveChanges: { en: 'Save', zh: '儲存' },
  addDevice: { en: 'Add device', zh: '新增設備' },
  createDevice: { en: 'Add device', zh: '新增設備' },
  editDevice: { en: 'Edit device', zh: '編輯設備' },
  // Admin — connections
  targetDevice: { en: 'Target device', zh: '目標設備' },
  addLink: { en: 'Add cable', zh: '新增線路' },
  noConnections: { en: 'No cables yet.', zh: '目前沒有線路。' },
  // Admin — model
  createModel: { en: 'Model settings', zh: '型號設定' },
  modelName: { en: 'Model name', zh: '型號名稱' },
  outletStrips: { en: 'Power outlets', zh: '電源插座' },
};

interface LanguageContextType {
  language: Language;
  setLanguage: (lang: Language) => void;
  t: (key: string) => string;
}

const LanguageContext = createContext<LanguageContextType | null>(null);

export function LanguageProvider({ children }: { children: ReactNode }) {
  const [language, setLanguage] = useState<Language>(() => {
    const saved = localStorage.getItem('app_language');
    return saved === 'zh' || saved === 'en' ? saved :
      import.meta.env.VITE_DEFAULT_LANGUAGE === 'en' ? 'en' : 'zh';
  });

  const handleSetLanguage = (lang: Language) => {
    setLanguage(lang);
    localStorage.setItem('app_language', lang);
  };

  const t = (key: string): string => {
    const entry = translations[key];
    if (!entry) return key;
    return entry[language] || entry.en || key;
  };

  return (
    <LanguageContext.Provider value={{ language, setLanguage: handleSetLanguage, t }}>
      {children}
    </LanguageContext.Provider>
  );
}

export function useLanguage(): LanguageContextType {
  const ctx = useContext(LanguageContext);
  if (!ctx) throw new Error('useLanguage must be used within a LanguageProvider');
  return ctx;
}
