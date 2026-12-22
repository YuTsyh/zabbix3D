import { defineCatalog } from './runtime';
import zh from './zh-TW/zabbix.json';
import en from './en/zabbix.json';

export const zabbixText = defineCatalog('zabbix', zh, en);
