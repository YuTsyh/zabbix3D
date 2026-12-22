import { defineCatalog } from './runtime';
import zh from './zh-TW/admin.json';
import en from './en/admin.json';

export const adminText = defineCatalog('admin', zh, en);
