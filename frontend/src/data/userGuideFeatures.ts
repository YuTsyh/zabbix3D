import type { GuideFeature } from './userGuideContent';
import zh from '../i18n/zh-TW/handbook.json';
import en from '../i18n/en/handbook.json';

// IDs are persisted by the guide override API. Order and access stay independent of copy.
const sections = [
  {id: 'overview', mode: 'view', glyph: '◎'},
  {id: 'operations', mode: 'view', glyph: '≡'},
  {id: 'nav3d', mode: 'view', glyph: '🕹'},
  {id: 'select', mode: 'view', glyph: '🖱'},
  {id: 'hover', mode: 'view', glyph: '◉'},
  {id: 'labels', mode: 'view', glyph: '🏷'},
  {id: 'env', mode: 'view', glyph: '⌂'},
  {id: 'search', mode: 'view', glyph: '🔍'},
  {id: 'statusBar', mode: 'view', glyph: '●'},
  {id: 'sync', mode: 'view', glyph: '↻', adminOnly: true},
  {id: 'lang', mode: 'view', glyph: '文'},
  {id: 'font', mode: 'view', glyph: 'A'},
  {id: 'help', mode: 'view', glyph: '📖'},
  {id: 'panelBasic', mode: 'view', glyph: 'ℹ'},
  {id: 'panelNotes', mode: 'view', glyph: '✎'},
  {id: 'panelTelemetry', mode: 'view', glyph: '📈'},
  {id: 'panelPinned', mode: 'view', glyph: '★'},
  {id: 'panelAlerts', mode: 'view', glyph: '⚠'},
  {id: 'panelKeys', mode: 'view', glyph: '☰'},
  {id: 'panelVm', mode: 'view', glyph: '☁'},
  {id: 'cabling', mode: 'view', glyph: '⌁'},
  {id: 'topo', mode: 'view', glyph: '↯'},
  {id: 'cable3d', mode: 'view', glyph: '〰'},
  {id: 'adminEnter', mode: 'edit', glyph: '⚙'},
  {id: 'systemLog', mode: 'edit', glyph: '▤', adminOnly: true},
  {id: 'adminLayout', mode: 'edit', glyph: '▤'},
  {id: 'rooms', mode: 'edit', glyph: '⌂'},
  {id: 'racks', mode: 'edit', glyph: '▣'},
  {id: 'devices', mode: 'edit', glyph: '🖥'},
  {id: 'elevation', mode: 'edit', glyph: '↕'},
  {id: 'models', mode: 'edit', glyph: '▤'},
  {id: 'zabbixAdmin', mode: 'edit', glyph: '☁'},
  {id: 'importExport', mode: 'edit', glyph: '⬇'},
  {id: 'undo', mode: 'edit', glyph: '↩'},
  {id: 'drag3d', mode: 'edit', glyph: '✥'},
  {id: 'context', mode: 'edit', glyph: '›'},
] as const;

export const DEFAULT_GUIDE_FEATURES: GuideFeature[] = sections.map(section => ({
  ...section,
  titleZh: zh[section.id].title, titleEn: en[section.id].title,
  controlZh: zh[section.id].control, controlEn: en[section.id].control,
  pointsZh: zh[section.id].points, pointsEn: en[section.id].points,
}));
