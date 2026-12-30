// Every text of the app has to exist in Thai, with the same {0} in it
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { getLanguage, setLanguage, t } from '../src/services/language.js';
import { INPUT_MODES } from '../src/services/inputMode.js';
import { serialManager } from '../src/services/serialManager.js';
import { analyzeProfile } from '../src/services/macroModel.js';

const ROOT = path.join(import.meta.dirname, '..');
const th = JSON.parse(fs.readFileSync(path.join(ROOT, 'locales/th.json'), 'utf8'));
const filesIn = (dir) => fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true }).flatMap((e) => {
  const file = `${dir}/${e.name}`;
  if (e.isDirectory()) return e.name === 'bin' ? [] : filesIn(file);
  return /\.(jsx?|cjs|html)$/.test(e.name) ? [file] : [];
});
const sources = [...filesIn('src'), ...filesIn('electron')].map((file) => [file, fs.readFileSync(path.join(ROOT, file), 'utf8')]);
const unquote = (text) => text.replace(/\\n/g, '\n').replace(/\\(.)/g, '$1');
const placesIn = (text) => (text.match(/\{\d\}/g) || []).sort().join();

test('every text in t() has a Thai translation', () => {
  const missing = [];
  for (const [file, code] of sources) {
    if (/language\.(js|cjs)$/.test(file)) continue;
    for (const [, text] of code.matchAll(/(?<![\w.])t\('((?:[^'\\]|\\.)*)'/g)) {
      if (!(unquote(text) in th)) missing.push(`${file}: ${unquote(text)}`);
    }
  }
  assert.deepEqual(missing, []);
});

test('no translation is left over from a text that was changed', () => {
  const all = sources.map(([, code]) => unquote(code)).join('\n');
  assert.deepEqual(Object.keys(th).filter((text) => !all.includes(text)), []);
});

test('the parts that change are the same in both languages', () => {
  const different = Object.entries(th).filter(([en, thai]) => placesIn(en) !== placesIn(thai) || !thai.trim());
  assert.deepEqual(different, []);
});

test('texts in constants are translated too', () => {
  const texts = INPUT_MODES.flatMap((m) => [m.name, m.help]);
  assert.deepEqual(texts.filter((text) => !(text in th)), []);
  const { finder } = { finder: sources.find(([file]) => file.endsWith('finder.cjs'))[1] };
  const messages = [...finder.slice(finder.indexOf('const MESSAGES'), finder.indexOf('const failure')).matchAll(/: '((?:[^'\\]|\\.)*)'/g)].map(([, text]) => unquote(text));
  assert.ok(messages.length > 10);
  assert.deepEqual(messages.filter((text) => !(text in th)), []);
});

test('starts in English and switches at once', () => {
  assert.equal(getLanguage(), 'en');
  assert.equal(t('Imported {0}.', 'x'), 'Imported x.');
  setLanguage('th');
  try {
    assert.equal(t('Imported {0}.', 'x'), 'นำเข้า x แล้ว');
    assert.equal(t('not a known text'), 'not a known text');
    assert.equal(t('Imported {0}.', '{0} $& {1}'), 'นำเข้า {0} $& {1} แล้ว'); // a name is never read as a pattern
    assert.equal(analyzeProfile({ steps: [] }).errors[0], 'มาโครนี้ยังไม่มีขั้นตอน');
    assert.equal(serialManager.textOf('EMPTY_PROFILE'), 'บอร์ดยังไม่มีมาโคร');
    assert.equal(serialManager.textOf('SOMETHING_NEW'), undefined);
  } finally {
    setLanguage('en');
  }
  assert.equal(serialManager.textOf('EMPTY_PROFILE'), 'The board has no macro loaded.');
});

test('the Electron side uses the same texts', () => {
  const language = createRequire(import.meta.url)('../electron/language.cjs');
  assert.equal(language.t('The search area is too small.'), 'The search area is too small.');
  language.useLanguageOf(() => 'th');
  assert.equal(language.t('The search area is too small.'), 'พื้นที่ค้นหาเล็กเกินไป');
  language.useLanguageOf(() => null);
  assert.deepEqual(language.getWords(), {});
});
