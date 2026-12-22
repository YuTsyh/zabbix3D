import { defineCatalog } from './runtime';
import zh from './zh-TW/monitoring.json';
import en from './en/monitoring.json';

export const monitoringText = defineCatalog('monitoring', zh, en);
