import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import ts from 'typescript';

const root = fileURLToPath(new URL('../src/i18n/', import.meta.url));
const files = lang => readdirSync(join(root, lang)).filter(name => name.endsWith('.json')).sort();
const names = files('zh-TW').filter(name => name !== 'locale.json');
assert(names.length, 'Missing catalogs');
assert.deepEqual(files('en'), files('zh-TW'), 'Catalog names must match');
const keys = obj => Object.keys(obj).sort();
const catalogs = new Map();
let messages = 0;

function read(lang, name) {
  const path = join(root, lang, name);
  const source = readFileSync(path, 'utf8');
  const data = JSON.parse(source);
  // JSON.parse silently accepts duplicate keys, including escaped duplicates.
  function visit(node) {
    if (ts.isObjectLiteralExpression(node)) {
      const seen = new Set();
      for (const prop of node.properties) {
        const key = prop.name.text;
        assert(!seen.has(key), path + ': duplicate ' + key);
        seen.add(key);
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(ts.parseJsonText(path, source));
  return data;
}

function variables(text, path) {
  assert(typeof text === 'string' && text.trim(), path + ': empty or non-string message');
  const names = [];
  const rest = text.replace(/{{\s*([a-zA-Z_]\w*)\s*}}/g, (_, name) => {
    names.push(name);
    return '';
  });
  assert(!/{{|}}/.test(rest), path + ': malformed placeholder');
  return names.sort();
}

function checkArticle(item, id) {
  assert.deepEqual(keys(item), ['control', 'points', 'title'], id);
  assert(Array.isArray(item.points) && item.points.length, id);
  for (const text of [item.control, item.title, ...item.points]) {
    assert(typeof text === 'string' && text.trim(), id + ': blank guide content');
  }
}

for (const file of names) {
  const zh = read('zh-TW', file);
  const en = read('en', file);
  assert.deepEqual(keys(en), keys(zh), file + ': mismatched keys');
  const ns = file.slice(0, -5);
  if (ns === 'handbook') {
    // The same section can be written with different paragraph breaks.
    for (const [id, article] of Object.entries(zh)) {
      checkArticle(article, id);
      checkArticle(en[id], id);
    }
    continue;
  }
  const catalog = new Map();
  catalogs.set(ns + 'Text', catalog);
  for (const key of keys(zh)) {
    const path = ns + '.' + key;
    const params = variables(zh[key], path);
    assert.deepEqual(variables(en[key], path), params, path + ': mismatched placeholders');
    const base = key.replace(/_(one|other)$/, '');
    if (base !== key) {
      assert(Object.hasOwn(zh, base + '_one') && Object.hasOwn(zh, base + '_other') && !Object.hasOwn(zh, base), path);
      params.push('count');
    }
    const required = [...new Set(params)].sort();
    if (catalog.has(base)) assert.deepEqual(catalog.get(base), required, path + ': inconsistent plural forms');
    catalog.set(base, required);
    messages++;
  }
}

// The original pair stays complete. Other locales can be contributed in
// stages and fall back to English one key (or handbook article) at a time.
const folders = readdirSync(root, { withFileTypes: true }).filter(entry => entry.isDirectory());
const english = new Map(names.map(file => [file, read('en', file)]));
for (const { name: lang } of folders) {
  assert(/^[a-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/.test(lang) && lang !== 'zh'
    && Intl.getCanonicalLocales(lang)[0] === lang, lang + ': use a canonical locale tag, e.g. ja or pt-BR');
  const manifest = read(lang, 'locale.json');
  assert(keys(manifest).every(k => k === 'name' || k === 'region'), lang + ': unexpected locale field');
  assert(manifest.region === undefined || /^[A-Z]{2}$/.test(manifest.region), lang + ': expected a two-letter region');
  assert(typeof manifest.name === 'string' && manifest.name.trim(), lang + ': missing name');
  if (lang === 'en' || lang === 'zh-TW') continue;
  const pluralRules = new Intl.PluralRules(lang).resolvedOptions().pluralCategories;
  let translated = 0;
  for (const file of files(lang)) {
    if (file === 'locale.json') continue;
    const reference = english.get(file);
    assert(reference, lang + ': unknown catalog ' + file);
    const values = read(lang, file);
    assert(values && typeof values === 'object' && !Array.isArray(values), lang + '/' + file);
    for (const [key, text] of Object.entries(values)) {
      const path = lang + '/' + file + ': ' + key;
      if (file === 'handbook.json') {
        assert(Object.hasOwn(reference, key), path + ': unknown article');
        checkArticle(text, path);
      } else {
        const plural = /_(zero|one|two|few|many|other)$/.exec(key);
        const base = plural && key.slice(0, -plural[0].length);
        const source = plural ? base + '_other' : key;
        assert(Object.hasOwn(reference, source), path + ': unknown key');
        assert.deepEqual(variables(text, path), variables(reference[source], source), path + ': mismatched placeholders');
        if (plural) {
          for (const category of pluralRules) {
            assert(Object.hasOwn(values, base + '_' + category), path + ': missing _' + category);
          }
        }
      }
      translated++;
    }
  }
  assert(translated, lang + ': include at least one translation');
  console.log(lang + ': ' + translated + ' translated entries (English fallback for omitted entries).');
}

// TypeScript validates literal keys. Compare interpolated calls with their JSON
// arguments too, including the implicit count used by i18next plural rules.
function checkSource(path) {
  const file = ts.createSourceFile(path, readFileSync(path, 'utf8'), ts.ScriptTarget.Latest, true);
  function visit(node) {
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression)) {
      const catalog = catalogs.get(node.expression.text);
      const [, key, args] = node.arguments;
      if (catalog && key && ts.isStringLiteral(key)) {
        const required = catalog.get(key.text);
        const location = path + ':' + (file.getLineAndCharacterOfPosition(node.getStart()).line + 1) + ' ' + key.text;
        assert(required, location);
        assert(!args || ts.isObjectLiteralExpression(args), location);
        const provided = args ? args.properties.map(prop => prop.name.text).sort() : [];
        assert.deepEqual(provided, required, location + ': mismatched arguments');
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(file);
}
const src = join(root, '..');
for (const file of readdirSync(src, { recursive: true })) {
  if (/\.tsx?$/.test(file) && !/\.(test|d)\.tsx?$/.test(file)) checkSource(join(src, file));
}
console.log('Validated ' + messages + ' messages across ' + catalogs.size + ' namespaces and the bilingual handbook.');
