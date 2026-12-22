import { defineCatalog } from './runtime';
import zh from './zh-TW/cabling.json';
import en from './en/cabling.json';

export const cablingText = defineCatalog('cabling', zh, en);
