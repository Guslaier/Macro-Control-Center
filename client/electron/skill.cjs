// Puts the skill where AI programs look for it, so that they know how to play without being told.
// Only runs when the user presses the button for it. There is no secret in it.
const fs = require('fs');
const path = require('path');
const { SKILL } = require('./mcpTools.cjs');
const { t } = require('./language.cjs');

const NAME = 'macro-control';
const MARK = 'made-by: Macro Control Center';

/** .agents/skills is the folder of no company in particular. Claude Code only looks in its own. */
function foldersFor(home) {
  const claude = path.join(home, '.claude');
  return [path.join(home, '.agents', 'skills'), ...(fs.existsSync(claude) ? [path.join(claude, 'skills')] : [])].map((dir) => path.join(dir, NAME));
}

/** Answers { success, folders } or { success: false, error }. A skill of the same name by somebody else stays as it is. */
function addSkill(env = process.env) {
  try {
    const folders = foldersFor(env.USERPROFILE);
    const files = folders.map((dir) => path.join(dir, 'SKILL.md'));
    const foreign = files.find((file) => fs.existsSync(file) && !fs.readFileSync(file, 'utf8').includes(MARK));
    if (foreign) return { success: false, error: `${t('There is another skill with this name already. Nothing was changed.')} ${foreign}` };
    files.forEach((file, i) => {
      fs.mkdirSync(folders[i], { recursive: true });
      fs.writeFileSync(file, SKILL);
    });
    return { success: true, folders };
  } catch (err) {
    return { success: false, error: err.message };
  }
}

/** { isThere, isOld }: an older text of ours lies in a folder. Only looks, and changes nothing. */
function skillState(env = process.env) {
  try {
    const ours = foldersFor(env.USERPROFILE).map((dir) => path.join(dir, 'SKILL.md')).filter((file) => fs.existsSync(file))
      .map((file) => fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n')).filter((text) => text.includes(MARK));
    return { isThere: ours.length > 0, isOld: ours.some((text) => text !== SKILL) };
  } catch (err) {
    return { isThere: false, isOld: false };
  }
}

module.exports = { addSkill, skillState, SKILL };
