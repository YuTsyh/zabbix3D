import { defineCatalog } from './runtime';
import zh from './zh-TW/tours.json';
import en from './en/tours.json';

export const toursText = defineCatalog('tours', zh, en);
