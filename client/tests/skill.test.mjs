// The skill: how to play, as a file for AI programs of any company
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { addSkill, skillState, SKILL } = require('../electron/skill.cjs');
const { GUIDE, INSTRUCTIONS, TOOLS } = require('../electron/mcpTools.cjs');
const inHome = (run) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'skill-'));
  try { return run(home, (dir) => path.join(home, dir, 'skills', 'macro-control', 'SKILL.md')); } finally { fs.rmSync(home, { recursive: true, force: true }); }
};

test('it has the head that every program expects', () => {
  const [, head] = /^---\n([\s\S]*?)\n---\n/.exec(SKILL);
  assert.match(head, /^name: macro-control$/m);
  const description = /^description: (.*)$/m.exec(head)[1];
  assert.ok(description.length > 50 && description.length <= 1024);
  assert.ok(!/: /.test(description), 'a colon with a space would end the text in YAML');
});

test('programs without skills get the same text from how_to', () => {
  assert.ok(GUIDE.startsWith('# Playing with Macro Control Center'));
  assert.ok(GUIDE.includes(SKILL.split('---\n').slice(2).join('---\n').trim()));
  assert.match(INSTRUCTIONS, /mode "pc"/);
});

test('it only names tools that exist, and no company', () => {
  const names = new Set(TOOLS.map((tool) => tool.name));
  for (const [, name] of SKILL.matchAll(/"([a-z]+_[a-z_]+)"/g)) assert.ok(names.has(name) || ['made_by'].includes(name), `there is no tool ${name}`);
  for (const name of ['status', 'look', 'act', 'test_input', 'focus', 'how_to']) assert.ok(names.has(name) && SKILL.includes(`"${name}"`), name);
  assert.doesNotMatch(SKILL.replace(/^---[\s\S]*?\n---\n/, ''), /claude|codex|openai|anthropic|gemini/i);
});

test('it goes to the common folder, and to the one of Claude Code only when that is there', () => {
  inHome((home, file) => {
    assert.ok(addSkill({ USERPROFILE: home }).success);
    assert.equal(fs.readFileSync(file('.agents'), 'utf8'), SKILL);
    assert.ok(!fs.existsSync(path.join(home, '.claude')));
    fs.mkdirSync(path.join(home, '.claude'));
    fs.writeFileSync(file('.agents'), SKILL.replace('Playing', 'Older'));
    assert.equal(addSkill({ USERPROFILE: home }).folders.length, 2);
    assert.equal(fs.readFileSync(file('.agents'), 'utf8'), SKILL, 'an older one is replaced');
    assert.equal(fs.readFileSync(file('.claude'), 'utf8'), SKILL);
  });
});

test('an older one is noticed, and only looked at', () => {
  inHome((home, file) => {
    const env = { USERPROFILE: home };
    assert.deepEqual(skillState(env), { isThere: false, isOld: false });
    addSkill(env);
    assert.deepEqual(skillState(env), { isThere: true, isOld: false });
    fs.writeFileSync(file('.agents'), SKILL.replace(/\n/g, '\r\n'));
    assert.equal(skillState(env).isOld, false, 'other line ends are not another text');
    const older = SKILL.replace('Playing', 'Older');
    fs.writeFileSync(file('.agents'), older);
    assert.deepEqual(skillState(env), { isThere: true, isOld: true });
    assert.equal(fs.readFileSync(file('.agents'), 'utf8'), older);
    fs.writeFileSync(file('.agents'), 'mine');
    assert.deepEqual(skillState(env), { isThere: false, isOld: false }, 'one of somebody else is none of ours');
  });
});

test('a skill of somebody else with the same name stays', () => {
  inHome((home, file) => {
    fs.mkdirSync(path.dirname(file('.agents')), { recursive: true });
    fs.writeFileSync(file('.agents'), 'mine');
    const { success, error } = addSkill({ USERPROFILE: home });
    assert.ok(!success && error.includes('SKILL.md'));
    assert.equal(fs.readFileSync(file('.agents'), 'utf8'), 'mine');
  });
});
