import { defineCatalog } from './runtime';
import zh from './zh-TW/systemLog.json';
import en from './en/systemLog.json';

export const systemLogText = defineCatalog('systemLog', zh, en);
