import { defineCatalog } from './runtime';
import zh from './zh-TW/guide.json';
import en from './en/guide.json';

export const guideText = defineCatalog('guide', zh, en);
