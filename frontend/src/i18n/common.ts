import { defineCatalog } from './runtime';
import type { Language } from './packs';
import zh from './zh-TW/common.json';
import en from './en/common.json';

export const commonText = defineCatalog('common', zh, en);
export const appTitle = (language: Language) => import.meta.env.VITE_APP_TITLE?.trim() || commonText(language, 'app.title');
