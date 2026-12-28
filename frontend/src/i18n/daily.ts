import { defineCatalog } from './runtime';
import zh from './zh-TW/daily.json';
import en from './en/daily.json';

export const dailyText = defineCatalog('daily', zh, en);
