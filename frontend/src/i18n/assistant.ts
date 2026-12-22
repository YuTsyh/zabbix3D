import { defineCatalog } from './runtime';
import zh from './zh-TW/assistant.json';
import en from './en/assistant.json';

export const assistantText = defineCatalog('assistant', zh, en);
export type AssistantKey = keyof typeof en;
