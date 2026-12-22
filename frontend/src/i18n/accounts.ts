import { defineCatalog } from './runtime';
import zh from './zh-TW/accounts.json';
import en from './en/accounts.json';

export const accountsText = defineCatalog('accounts', zh, en);
