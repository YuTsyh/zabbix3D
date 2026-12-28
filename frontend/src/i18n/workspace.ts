import { defineCatalog } from './runtime';
import zh from './zh-TW/workspace.json';
import en from './en/workspace.json';

export const workspaceText = defineCatalog('workspace', zh, en);
