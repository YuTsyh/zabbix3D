import { defineCatalog } from './runtime';
import zh from './zh-TW/common.json';
import en from './en/common.json';

export const commonText = defineCatalog('common', zh, en);
