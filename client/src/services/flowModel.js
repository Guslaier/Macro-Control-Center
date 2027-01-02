// Rules for what a flow is: cleaning up loaded data, checking it, and editing the tree of blocks.
// No UI, no hardware and no screen access in here.
import { MAX_JITTER_MS, MAX_LOOPS, LOOP_MODES, analyzeProfile, clampInt, needsKey, newId, usesMouse } from './macroModel.js';
import { mouseButtonOf, resolveKey } from './keyCatalog.js';
import { MAX_FORMULA, compile, isName, renameIn } from './formula.js';
import { INPUT_MODES } from './inputMode.js';
import { t } from './language.js';

export const MAX_BLOCKS = 200;
export const MAX_DEPTH = 8;
export const MAX_CONDITIONS = 6;
export const MAX_CASES = 8;
export const MAX_SENSORS = 20;
export const MAX_COLORS = 8;
export const MAX_RULES = 8;
export const MAX_ALERT = 120;
export const MAX_FUNCTIONS = 10;
export const MAX_SURE = 20;
export const DEFAULT_TOLERANCE = 40;
const NUMBER_TOLERANCE = 50; // digits are only a few pixels wide, and their edges are paler
const MAX_SHAPES = 6;        // of one sign. It looks a little different in other light.
const MAX_SIGNS = 90;
export const MAX_LOOKS = 8;
export const MAX_WAIT_MS = 600000;
export const MAX_MINUTES = 720;
export const MAX_OFFSET = 4000;
export const MAX_SCROLL = 50;
export const DEFAULT_MIN = 0.9;

/** The lists of blocks that a block can hold */
export const BRANCHES = { IF: ['then', 'else'], REPEAT: ['body'], SELECT: ['cases', 'else'], CASE: ['then'], LIVE: ['else'] };
export const BUTTONS = ['left', 'right', 'middle'];
/** What can be read from the screen. All of them are 0 to 100. */
export const SENSOR_KINDS = ['bar', 'spot', 'share', 'number', 'picture', 'copy'];
/** Those that are found by their color */
export const COLOR_KINDS = ['bar', 'spot', 'share', 'number'];
export const DIRECTIONS = ['right', 'left', 'up', 'down'];
export const RULE_KINDS = ['follow', 'when', 'release'];
/** A formula in the text of an alert: "{count} fish" */
export const IN_TEXT = /\{([^{}]+)\}/g;

/** Checks with pictures and values: an IF, or one of several things to wait for */
export const isCheck = (block) => block.type === 'IF' || block.type === 'CASE';
/** The same, and loops that go on until something is there */
export const hasConditions = (block) => isCheck(block) || (block.type === 'REPEAT' && block.until);
/** The choices of a SELECT stay in it, and nothing else goes there */
const fits = (type, parentType, branch) => (type === 'CASE') === (parentType === 'SELECT' && branch === 'cases');

const num = (value, min, max, fallback) => {
  const n = Number(value);
  return value === null || value === undefined || value === '' || !Number.isFinite(n) ? fallback : Math.min(max, Math.max(min, n));
};
const oneOf = (value, list) => (list.includes(value) ? value : list[0]);
const text = (value, max, fallback = '') => (typeof value === 'string' ? value : fallback).slice(0, max);
const idOf = (raw, prefix) => (typeof raw?.id === 'string' && raw.id ? raw.id : newId(prefix));

function normalizeLook(raw) {
  if (!raw || !/^[a-f0-9]{16}$/.test(raw.id)) return null;
  const look = { id: raw.id, dpi: clampInt(raw.dpi, 48, 960, 96), w: clampInt(raw.w, 1, 20000, 1), h: clampInt(raw.h, 1, 20000, 1) };
  // The size of the window it was captured in. Pictures from before 2.9 do not have it.
  return raw.winW > 0 && raw.winH > 0 ? { ...look, winW: clampInt(raw.winW, 1, 20000, 1), winH: clampInt(raw.winH, 1, 20000, 1) } : look;
}

/** A condition about values instead of a picture */
export const isValueCondition = (c) => typeof c.formula === 'string';

export function normalizeCondition(raw) {
  const near = raw?.near;
  if (raw && isValueCondition(raw)) return { id: idOf(raw, 'cond'), formula: text(raw.formula, MAX_FORMULA), not: raw.not === true };
  return {
    id: idOf(raw, 'cond'),
    looks: (Array.isArray(raw?.looks) ? raw.looks : []).map(normalizeLook).filter(Boolean).slice(0, MAX_LOOKS),
    not: raw?.not === true,
    min: num(raw?.min, 0.5, 0.99, DEFAULT_MIN),
    color: raw?.color === true,
    // Where this picture is, seen from picture `from`, in widths of that picture
    near: near && typeof near.from === 'string' && Number.isFinite(near.dx) && Number.isFinite(near.dy)
      ? { from: near.from, dx: near.dx, dy: near.dy, on: near.on !== false }
      : null
  };
}

/** A part of the window, as fractions of its size. With `on` it is next to a picture instead, in pixels of when that was captured. */
function normalizeRect(raw) {
  if (!raw) return null;
  const on = normalizeLook(raw.on);
  if (on) {
    const [x, y] = [raw.x, raw.y].map((v) => num(v, -20000, 20000, 0));
    const [w, h] = [raw.w, raw.h].map((v) => num(v, 0, 20000, 0));
    return w > 0 && h > 0 ? { x, y, w, h, on: { ...on, winW: clampInt(raw.on.winW, 1, 20000, 1), winH: clampInt(raw.on.winH, 1, 20000, 1) } } : null;
  }
  const x = num(raw.x, 0, 1, 0);
  const y = num(raw.y, 0, 1, 0);
  const w = num(raw.w, 0, 1 - x, 0);
  const h = num(raw.h, 0, 1 - y, 0);
  return w > 0 && h > 0 ? { x, y, w, h } : null;
}
const normalizePoint = (raw) => (raw && Number.isFinite(raw.x) && Number.isFinite(raw.y) ? { x: num(raw.x, 0, 1, 0), y: num(raw.y, 0, 1, 0) } : null);

const normalizePlace = (raw) => ({
  kind: oneOf(raw?.kind, ['found', 'point', 'here']),
  point: normalizePoint(raw?.point),
  dx: clampInt(raw?.dx, -MAX_OFFSET, MAX_OFFSET, 0),
  dy: clampInt(raw?.dy, -MAX_OFFSET, MAX_OFFSET, 0)
});

const normalizeColor = (raw) => (Array.isArray(raw) && raw.length === 3 ? raw.map((v) => clampInt(v, 0, 255, 0)) : null);

/** What one sign of a number looks like, see electron/bin/Digits.cs */
const normalizeSign = (raw) => (/^\S$/u.test(raw?.text) && /^(\d{1,4}\.){3}[0-9a-f]{140}$/.test(raw?.shape) ? { text: raw.text, shape: raw.shape } : null);

/** A number value that also knows these signs, and not any more the ones that turned out to be wrong */
export function withSigns(sensor, learned, wrong = []) {
  const count = new Map();
  const gone = new Set(wrong.map((w) => w.shape));
  const signs = [...(sensor.signs || []).filter((s) => !gone.has(s?.shape)), ...learned].map(normalizeSign).filter(Boolean).reverse().filter(({ text }) => {
    count.set(text, (count.get(text) || 0) + 1);
    return count.get(text) <= MAX_SHAPES;
  });
  return { ...sensor, signs: signs.slice(0, MAX_SIGNS).reverse() };
}
/** { known: "0123", missing: "456789" } */
export function digitsOf(sensor) {
  const known = new Set((sensor.signs || []).map((s) => s.text));
  const digits = [...'0123456789'];
  return { known: digits.filter((d) => known.has(d)).join(''), missing: digits.filter((d) => !known.has(d)).join('') };
}

/** Something that is read from the screen again each time a formula needs it */
export function normalizeSensor(raw) {
  const kind = oneOf(raw?.kind, SENSOR_KINDS);
  return {
    id: idOf(raw, 'read'),
    name: text(raw?.name, 24),
    kind,
    area: normalizeRect(raw?.area),
    dir: oneOf(raw?.dir, kind === 'bar' ? DIRECTIONS : ['up', 'right', 'down', 'left']),
    colors: (Array.isArray(raw?.colors) ? raw.colors : []).map(normalizeColor).filter(Boolean).slice(0, MAX_COLORS),
    tolerance: clampInt(raw?.tolerance, 2, 160, kind === 'number' ? NUMBER_TOLERANCE : DEFAULT_TOLERANCE),
    looks: (Array.isArray(raw?.looks) ? raw.looks : []).map(normalizeLook).filter(Boolean).slice(0, MAX_LOOKS),
    min: num(raw?.min, 0.5, 0.99, 0.8),
    from: normalizeRect(raw?.from), // "copy": where the picture is taken from, each time anew
    size: clampInt(raw?.size, 0, 300, 0), // "copy": how large it is in the area, in percent. 0 finds out.
    ...(kind === 'number' ? { signs: (Array.isArray(raw?.signs) ? raw.signs : []).map(normalizeSign).filter(Boolean).slice(0, MAX_SIGNS) } : {})
  };
}

const normalizeRule = (raw) => ({
  id: idOf(raw, 'rule'),
  kind: oneOf(raw?.kind, RULE_KINDS),
  key: typeof raw?.key === 'number' || typeof raw?.key === 'string' ? raw.key : 'MOUSE_LEFT',
  // follow: keeps `value` at `target`. release: lets go when `value` reaches `level`.
  value: text(raw?.value, 24),
  target: text(raw?.target, MAX_FORMULA),
  up: raw?.up !== false, // holding the key makes the value larger
  lead: clampInt(raw?.lead, 0, 2000, 150),
  targetLead: clampInt(raw?.targetLead, 0, 2000, 80),
  shift: num(raw?.shift, -100, 100, 0),
  dead: num(raw?.dead, 0, 50, 1.2),
  level: num(raw?.level, 0, 100, 100),
  late: clampInt(raw?.late, -500, 500, 0),
  // when: held while `on` is true, and until `off` is, if there is one
  on: text(raw?.on, MAX_FORMULA),
  off: text(raw?.off, MAX_FORMULA),
  sure: clampInt(raw?.sure, 1, 20, 1)
});

const normalizeChecks = (r) => ({
  match: oneOf(r.match, ['all', 'any']),
  area: normalizeRect(r.area),
  conditions: (Array.isArray(r.conditions) ? r.conditions : []).map(normalizeCondition).slice(0, MAX_CONDITIONS),
  sure: clampInt(r.sure, 1, MAX_SURE, 1) // looks in a row that have to agree
});

/** A loop that goes on until its conditions are met. Somebody may also write them as one formula. */
function normalizeUntil(r) {
  if (typeof r.until === 'string' && r.until.trim()) return { until: true, ...normalizeChecks({ ...r, conditions: [{ formula: r.until }] }) };
  return r.until === true ? { until: true, ...normalizeChecks(r) } : { until: false };
}

const FIELDS = {
  IF: (r) => ({ ...normalizeChecks(r), waitMs: clampInt(r.waitMs, 0, MAX_WAIT_MS, 0) }),
  SELECT: (r) => ({ waitMs: clampInt(r.waitMs, 0, MAX_WAIT_MS, 10000) }),
  CASE: normalizeChecks,
  SET: (r) => ({ name: text(r.name, 24), formula: text(r.formula, MAX_FORMULA) }),
  LIVE: (r) => ({
    maxMs: clampInt(r.maxMs, 100, MAX_WAIT_MS, 60000),
    until: text(r.until, MAX_FORMULA),
    sure: clampInt(r.sure, 1, 60, 2), // looks in a row before `until` counts
    rules: (Array.isArray(r.rules) ? r.rules : []).slice(0, MAX_RULES).map(normalizeRule)
  }),
  REPEAT: (r) => ({ forever: r.forever === true, count: clampInt(r.count, 1, MAX_LOOPS, 5), maxMs: clampInt(r.maxMs, 0, MAX_MINUTES * 60000, 0), ...normalizeUntil(r) }),
  CLICK: (r) => ({ place: normalizePlace(r.place), button: oneOf(r.button, BUTTONS), double: r.double === true, action: oneOf(r.action, ['CLICK', 'DOWN', 'UP']) }),
  MOVE: (r) => ({ place: normalizePlace(r.place) }),
  DRAG: (r) => ({
    place: normalizePlace(r.place),
    button: oneOf(r.button, BUTTONS),
    to: { kind: oneOf(r.to?.kind, ['by', 'point']), point: normalizePoint(r.to?.point), dx: clampInt(r.to?.dx, -MAX_OFFSET, MAX_OFFSET, 100), dy: clampInt(r.to?.dy, -MAX_OFFSET, MAX_OFFSET, 0) }
  }),
  SCROLL: (r) => ({ amount: clampInt(r.amount, -MAX_SCROLL, MAX_SCROLL, -3) }),
  KEY: (r) => ({
    action: oneOf(r.action, ['TAP', 'DOWN', 'UP']),
    key: typeof r.key === 'number' || typeof r.key === 'string' ? r.key : '1',
    duration: clampInt(r.duration, 5, 60000, 60)
  }),
  WAIT: (r) => ({ ms: clampInt(r.ms, 0, MAX_WAIT_MS, 500), jitter: clampInt(r.jitter, 0, MAX_JITTER_MS, 0) }),
  MACRO: (r) => ({ macroId: text(r.macroId, 100), loops: clampInt(r.loops, 1, MAX_LOOPS, 1) }),
  BREAK: (r) => ({ levels: clampInt(r.levels, 1, MAX_DEPTH, 1) }), // 1 leaves the loop it is in, 2 also the one around that
  NEXT: (r) => ({ levels: clampInt(r.levels, 1, MAX_DEPTH, 1) }), // goes on with the next round of that loop
  CALL: (r) => ({ functionId: text(r.functionId, 100) }),
  STOP: () => ({}),
  NOTIFY: (r) => ({ text: text(r.text, MAX_ALERT), sound: r.sound !== false }), // {name} in the text becomes the value
  CLIP: (r) => ({ text: text(r.text, MAX_ALERT) }) // saves the last half minute of pictures
};
export const BLOCK_TYPES = Object.keys(FIELDS);

export function createBlock(type, fields = {}) {
  const block = { id: newId('block'), type, ...FIELDS[type](fields) };
  for (const branch of BRANCHES[type] || []) block[branch] = [];
  return block;
}

export const createRule = (fields = {}) => normalizeRule(fields);

export function normalizeFlow(raw) {
  const f = raw && typeof raw === 'object' ? raw : {};
  const seen = new Set();
  let count = 0;
  const list = (blocks, depth, parentType = null, name = 'blocks') => {
    const out = [];
    for (const b of Array.isArray(blocks) && depth <= MAX_DEPTH ? blocks : []) {
      if (!b || !Object.hasOwn(FIELDS, b.type) || !fits(b.type, parentType, name) || count >= MAX_BLOCKS) continue;
      count += 1;
      const id = seen.has(b.id) ? newId('block') : idOf(b, 'block');
      seen.add(id);
      const block = { id, type: b.type, ...FIELDS[b.type](b) };
      if (b.off === true) block.off = true; // stays in the flow, but is not done
      for (const branch of BRANCHES[b.type] || []) block[branch] = list(b[branch], depth + 1, b.type, branch);
      out.push(block);
    }
    return out;
  };
  const functions = (names = new Set()) => (Array.isArray(f.functions) ? f.functions : []).slice(0, MAX_FUNCTIONS).map((raw) => {
    const id = seen.has(raw?.id) ? newId('fn') : idOf(raw, 'fn');
    seen.add(id);
    const name = freeIn(names, text(raw?.name, 40).trim() || t('Function'));
    names.add(name);
    return { id, name, blocks: list(raw?.blocks, 1) };
  });
  const flow = {
    id: idOf(f, 'flow'),
    name: text(f.name, 60).trim() ? text(f.name, 60) : 'Unnamed flow',
    process: text(f.process, 200),
    mode: INPUT_MODES.some((m) => m.id === f.mode) ? f.mode : '', // '' is the one chosen in Settings
    sensors: (Array.isArray(f.sensors) ? f.sensors : []).slice(0, MAX_SENSORS).map(normalizeSensor),
    loopMode: LOOP_MODES.includes(f.loopMode) ? f.loopMode : 'once',
    targetLoops: clampInt(f.targetLoops, 1, MAX_LOOPS, 10),
    maxMinutes: clampInt(f.maxMinutes, 1, MAX_MINUTES, 10),
    blocks: list(f.blocks, 1),
    functions: functions()
  };
  // Somebody may call a function by its name instead of its id
  const byName = new Map(flow.functions.map((fn) => [fn.name, fn.id]));
  walk(flow, (b) => { if (b.type === 'CALL' && byName.has(b.functionId)) b.functionId = byName.get(b.functionId); });
  return flow;
}

function freeIn(taken, wanted) {
  for (let n = 1; ; n++) {
    const name = n === 1 ? wanted : `${wanted} ${n}`;
    if (!taken.has(name)) return name;
  }
}

// --- Walking and editing the tree ---

/**
 * Calls visit(block, { parent, branch, index, list, depth, root }) for every block, in reading order.
 * `root` is the function it is in, or null. Does not go inside of a block when visit answers false.
 */
export function walk(flow, visit) {
  const go = (list, parent, branch, depth, root) => list.forEach((block, index) => {
    if (visit(block, { parent, branch, index, list, depth, root }) === false) return;
    for (const name of BRANCHES[block.type] || []) go(block[name], block, name, depth + 1, root);
  });
  go(flow.blocks, null, 'blocks', 1, null);
  for (const fn of flow.functions || []) go(fn.blocks, null, 'blocks', 1, fn);
}

export const findFunction = (flow, id) => (flow.functions || []).find((fn) => fn.id === id) || null;

/** Only what can be done when the flow runs: nothing that is switched off, and no function that nobody calls */
export function walkUsed(flow, visit) {
  const used = new Set();
  const go = (part) => {
    const called = [];
    walk(part, (b, at) => {
      if (b.off) return false;
      if (b.type === 'CALL') called.push(b.functionId);
      return visit(b, at);
    });
    for (const id of called) {
      const fn = findFunction(flow, id);
      if (!fn || used.has(id)) continue;
      used.add(id);
      go({ blocks: [], functions: [fn] });
    }
  };
  go({ blocks: flow.blocks });
}

/** Where a block is: the block or the function around it, null for the flow itself */
const homeOf = (at) => at.parent?.id ?? at.root?.id ?? null;
/** The same for the parentId of a place to put something: { parent, root }, or null when there is none */
function homeAt(flow, parentId) {
  if (parentId === null) return { parent: null, depth: 0 };
  if (findFunction(flow, parentId)) return { parent: null, depth: 0 };
  const at = findBlock(flow, parentId);
  return at && { parent: at.block, depth: at.depth };
}

export function countBlocks(flow) {
  let n = 0;
  walk(flow, () => { n += 1; });
  return n;
}

export function findBlock(flow, id) {
  let found = null;
  walk(flow, (block, at) => { if (block.id === id) found = { block, ...at }; });
  return found;
}

function mapLists(flow, change) {
  const go = (list, parentId, branch) => change(list, parentId, branch).map((block) => {
    const names = BRANCHES[block.type];
    if (!names) return block;
    const next = { ...block };
    for (const name of names) next[name] = go(block[name], block.id, name);
    return next;
  });
  const next = { ...flow, blocks: go(flow.blocks, null, 'blocks') };
  if (flow.functions) next.functions = flow.functions.map((fn) => ({ ...fn, blocks: go(fn.blocks, fn.id, 'blocks') }));
  return next;
}

export const updateBlock = (flow, id, fields) => mapLists(flow, (list) => list.map((b) => (b.id === id ? { ...b, ...fields } : b)));
export const removeBlock = (flow, id) => mapLists(flow, (list) => list.filter((b) => b.id !== id));

/** Puts blocks into the list `branch` of block or function `parentId` (null: the flow itself) */
export const insertBlocks = (flow, blocks, { parentId = null, branch = 'blocks', index = Infinity } = {}) =>
  mapLists(flow, (list, id, name) => (id === parentId && name === branch ? [...list.slice(0, index), ...blocks, ...list.slice(index)] : list));

const depthOf = (block) => 1 + Math.max(0, ...(BRANCHES[block.type] || []).flatMap((name) => block[name].map(depthOf)));
const contains = (block, id) => block.id === id || (BRANCHES[block.type] || []).some((name) => block[name].some((b) => contains(b, id)));

/** Same flow when the move is not possible: into itself, or nested too deep */
export function moveBlock(flow, id, { parentId = null, branch = 'blocks', index = Infinity }) {
  const from = findBlock(flow, id);
  if (!from || (parentId && contains(from.block, parentId))) return flow;
  const home = homeAt(flow, parentId);
  if (!home) return flow;
  if (!fits(from.block.type, home.parent?.type ?? null, branch)) return flow;
  if (home.depth + depthOf(from.block) > MAX_DEPTH) return flow;
  const isSameList = homeOf(from) === parentId && from.branch === branch;
  const at = isSameList && index > from.index ? index - 1 : index;
  if (isSameList && at === from.index) return flow;
  return insertBlocks(removeBlock(flow, id), [from.block], { parentId, branch, index: at });
}

export function duplicateBlock(flow, id) {
  const at = findBlock(flow, id);
  if (!at || countBlocks(flow) + countBlocks({ blocks: [at.block] }) > MAX_BLOCKS) return flow;
  const copy = (block) => {
    const next = { ...block, id: newId('block') };
    for (const name of BRANCHES[block.type] || []) next[name] = block[name].map(copy);
    return next;
  };
  return insertBlocks(flow, [copy(at.block)], { parentId: homeOf(at), branch: at.branch, index: at.index + 1 });
}

// --- Functions ---

export function addFunction(flow, name = t('Function')) {
  const functions = flow.functions || [];
  if (functions.length >= MAX_FUNCTIONS) return { flow, fn: null };
  const fn = { id: newId('fn'), name: freeIn(new Set(functions.map((f) => f.name)), name), blocks: [] };
  return { flow: { ...flow, functions: [...functions, fn] }, fn };
}
export const updateFunction = (flow, id, fields) => ({ ...flow, functions: flow.functions.map((fn) => (fn.id === id ? { ...fn, ...fields } : fn)) });
export const removeFunction = (flow, id) => ({ ...flow, functions: flow.functions.filter((fn) => fn.id !== id) });
/** How often each function is called: id -> number */
export function callCounts(flow) {
  const counts = new Map();
  walk(flow, (b) => { if (b.type === 'CALL') counts.set(b.functionId, (counts.get(b.functionId) || 0) + 1); });
  return counts;
}
/** Does calling this function lead back to itself? Then it would never end. */
function callsItself(flow, id) {
  const seen = new Set();
  const go = (from) => {
    let isLoop = false;
    walk({ blocks: findFunction(flow, from)?.blocks || [] }, (b) => {
      if (b.off) return false;
      if (b.type !== 'CALL' || isLoop) return true;
      if (b.functionId === id) isLoop = true;
      else if (!seen.has(b.functionId)) {
        seen.add(b.functionId);
        isLoop = go(b.functionId);
      }
      return true;
    });
    return isLoop;
  };
  return go(id);
}

// --- Loops ---

/** The loops that a block is in, the innermost one first */
export function loopsAround(flow, id) {
  const loops = [];
  for (let at = findBlock(flow, id); at?.parent; at = findBlock(flow, at.parent.id)) {
    if (at.parent.type === 'REPEAT') loops.push(at.parent);
  }
  return loops;
}

/** What a BREAK can leave, the innermost one first: the loops around it, and then the function it is in */
export function leavable(flow, id) {
  const root = findBlock(flow, id)?.root;
  return [...loopsAround(flow, id), ...(root ? [root] : [])];
}

/** The loop (or function) that a BREAK leaves or that a NEXT goes on with, or null without any. After it was moved there may be fewer around it. */
export function loopLeftBy(flow, block) {
  const loops = block.type === 'NEXT' ? loopsAround(flow, block.id) : leavable(flow, block.id);
  return loops[Math.min(block.levels, loops.length) - 1] || null;
}
/** Outside of any loop a NEXT is about the rounds of the whole flow, if it has more than one */
export const isNextOfFlow = (flow, block) => flow.loopMode !== 'once' && !findBlock(flow, block.id)?.root && !loopsAround(flow, block.id).length;

/** What the loops are called on screen: id -> 1, 2, 3 in reading order */
export function loopNumbers(flow) {
  const numbers = new Map();
  walk(flow, (b) => { if (b.type === 'REPEAT') numbers.set(b.id, numbers.size + 1); });
  return numbers;
}

/** Blocks after which something can never be reached: id -> text. The flow can still run. */
export function notesOf(flow) {
  const notes = new Map();
  const left = new Set();
  walk(flow, (b) => {
    if (b.off) return false;
    if (b.type === 'BREAK') left.add(loopLeftBy(flow, b)?.id);
    return true;
  });
  const isFollowed = (id) => {
    for (let at = findBlock(flow, id); at; at = at.parent && findBlock(flow, at.parent.id)) {
      if (at.index < at.list.length - 1 || at.parent?.type === 'REPEAT' || (!at.parent && at.root)) return true;
    }
    return false;
  };
  walk(flow, (b, { index, list }) => {
    if (b.off) return false;
    if (b.type === 'REPEAT' && b.forever && !b.until && !left.has(b.id) && isFollowed(b.id)) {
      notes.set(b.id, t('Nothing after this loop is ever done, because nothing leaves it. Put "Leave loop" inside, or set the number of rounds.'));
    } else if (['BREAK', 'STOP', 'NEXT'].includes(b.type) && list.slice(index + 1).some((other) => !other.off)) {
      notes.set(b.id, t('The blocks right below this one are never done.'));
    }
    return true;
  });
  return notes;
}

// --- Conditions ---

/** The picture that decides the position: the first one that has to be seen */
export const anchorOf = (block) => block.conditions.find((c) => !c.not && !isValueCondition(c)) || null;

export const isNearUsed = (block, condition) =>
  block.match === 'all' && !!condition.near?.on && condition.near.from === anchorOf(block)?.id && condition.id !== condition.near.from;

/**
 * Turns captured pictures into conditions that remember where they are next to the first one.
 * `anchor` ({ id, x, y, w }) is a picture the check already has, seen in the same capture.
 */
export function conditionsFromPictures(pictures, anchor = null) {
  const conditions = pictures.map((p) => normalizeCondition({ looks: [p] }));
  const first = anchor || { id: conditions[0].id, ...pick(pictures[0]) };
  return conditions.map((c, i) => (c.id === first.id ? c : {
    ...c,
    near: { from: first.id, dx: (pictures[i].x - first.x) / first.w, dy: (pictures[i].y - first.y) / first.w, on: true }
  }));
}
const pick = ({ x, y, w }) => ({ x, y, w });

/** What the screen finder needs to check an IF */
export function toQuery(flow, block, { lower = 0 } = {}) {
  return {
    process: flow.process,
    match: block.match,
    area: block.area,
    rules: block.conditions.filter((c) => !isValueCondition(c)).map((c) => ({
      looks: c.looks.map(({ id, dpi, winW, winH }) => ({ id, dpi, winW, winH })),
      min: Math.max(0.5, c.min - (c.not ? 0 : lower)),
      not: c.not,
      color: c.color,
      near: isNearUsed(block, c) ? { dx: c.near.dx, dy: c.near.dy } : null
    }))
  };
}

/**
 * Which IF an action "on the found picture" refers to. That is the closest one before it that has an
 * empty Then branch (a plain check or wait) or a loop until a picture, or else the IF whose Then branch it is in.
 */
export function sourceOf(flow, id) {
  let at = findBlock(flow, id);
  while (at) {
    for (let i = at.index - 1; i >= 0; i--) {
      const b = at.list[i];
      if (b.off) continue;
      if (((b.type === 'IF' && b.then.length === 0) || (b.type === 'REPEAT' && b.until)) && anchorOf(b)) return b;
    }
    if (at.parent && isCheck(at.parent) && at.branch === 'then' && anchorOf(at.parent)) return at.parent;
    at = at.parent ? findBlock(flow, at.parent.id) : null;
  }
  return null;
}

/** Every picture the flow needs. One that is not in here gets deleted. */
export const picturesOf = (flow) => {
  const ids = [];
  const add = (looks) => looks.forEach((l) => ids.push(l.id));
  const addOf = (area) => { if (area?.on) ids.push(area.on.id); };
  walk(flow, (b) => {
    if (!hasConditions(b)) return;
    addOf(b.area);
    b.conditions.forEach((c) => add(c.looks || []));
  });
  for (const s of flow.sensors) {
    add(s.looks);
    addOf(s.area);
    addOf(s.from);
  }
  return ids;
};

// --- Values ---

/** The values that blocks of the flow calculate, in reading order */
export function setNames(flow) {
  const names = new Set();
  walk(flow, (b) => { if (b.type === 'SET' && isName(b.name)) names.add(b.name); });
  return [...names];
}
/** What a flow counts: count = count + 1. These are the results of a run, other values are only needed on the way. */
export function counterNames(flow) {
  const names = new Set();
  walkUsed(flow, (b) => {
    if (b.type !== 'SET' || !isName(b.name)) return;
    const parts = b.formula.replace(/\s+/g, '').split('+');
    if (parts.length > 1 && parts.includes(b.name)) names.add(b.name);
  });
  return [...names];
}
export const sensorNames = (flow) => flow.sensors.map((s) => s.name).filter(isName);
export const valueNames = (flow) => [...new Set([...sensorNames(flow), ...setNames(flow)])];
export const compileFor = (flow, formula, live = false) => compile(formula, { known: valueNames(flow), readings: sensorNames(flow), live });

/** A name that is still free: bar, bar2, bar3 */
export function freeName(flow, wanted) {
  const taken = new Set([...valueNames(flow), ...flow.sensors.map((s) => s.name)]);
  for (let n = 1; ; n++) {
    const name = n === 1 ? wanted : `${wanted}${n}`;
    if (!taken.has(name) && isName(name)) return name;
  }
}

const mapBlocks = (flow, change) => mapLists(flow, (list) => list.map(change));

/** Another name for a value, in every formula too. Only when that name is free, otherwise formulas would mix them up. */
export function renameSensor(flow, id, name) {
  const sensor = flow.sensors.find((s) => s.id === id);
  const next = { ...flow, sensors: flow.sensors.map((s) => (s.id === id ? { ...s, name } : s)) };
  if (!isName(name) || !isName(sensor.name) || valueNames(flow).includes(name)) return next;
  const fix = (text) => renameIn(text, sensor.name, name);
  return mapBlocks(next, (b) => {
    if (hasConditions(b)) return { ...b, conditions: b.conditions.map((c) => (isValueCondition(c) ? { ...c, formula: fix(c.formula) } : c)) };
    if (b.type === 'SET') return { ...b, formula: fix(b.formula) };
    if (b.type === 'NOTIFY' || b.type === 'CLIP') return { ...b, text: b.text.replace(IN_TEXT, (all, formula) => `{${fix(formula)}}`) };
    if (b.type === 'LIVE') return { ...b, until: fix(b.until), rules: b.rules.map((r) => ({ ...r, value: fix(r.value), target: fix(r.target), on: fix(r.on), off: fix(r.off) })) };
    return b;
  });
}

/** What is still missing on something that is read from the screen, or null */
export function sensorProblem(flow, s) {
  if (!isName(s.name)) return t('Give it a name of letters and digits, without spaces.');
  if (flow.sensors.some((o) => o !== s && o.name === s.name) || setNames(flow).includes(s.name)) return t('The name "{0}" is used twice.', s.name);
  if (!s.area) return t('Choose the part of the window to read.');
  if (COLOR_KINDS.includes(s.kind) && !s.colors.length) return t('Choose the color to look for.');
  if (s.kind === 'number' && !s.signs.length) return t('Say once what is written there, so that it learns the digits.');
  if (s.kind === 'picture' && !s.looks.length) return t('Capture the picture to look for.');
  if (s.kind === 'copy' && !s.from) return t('Choose where the picture is taken from.');
  return null;
}

/** What the screen finder needs to read these values */
export const toSensors = (flow, names) => flow.sensors.filter((s) => names.includes(s.name)).map(({ id, ...s }) => s);

// --- Live control ---

const LOST_MS = 300; // without seeing the value for this long, nothing is held any more

/** The formulas behind a rule: { on, off } or { at } (seconds until letting go) */
export function ruleFormulas(rule) {
  if (rule.kind === 'when') return { on: rule.on, off: rule.off };
  if (rule.kind === 'release') return { at: `eta(${rule.value}, ${rule.level})` };
  const target = isName(rule.target) ? `ahead(${rule.target}, ${rule.targetLead / 1000})` : `(${rule.target || '?'})`;
  const error = `(ahead(${rule.value}, ${rule.lead / 1000}) - (${target} + ${rule.shift}))`;
  const [low, high] = [`${error} < -${rule.dead}`, `${error} > ${rule.dead}`];
  const isLost = `age(${rule.value}) > ${LOST_MS / 1000}`;
  return { on: `${rule.up ? low : high} and not (${isLost})`, off: `${rule.up ? high : low} or ${isLost}` };
}

function ruleProblem(flow, rule) {
  const key = resolveKey(rule.key);
  if (!key.code) return t('Choose a key.');
  const readings = sensorNames(flow);
  if (rule.kind !== 'when' && !readings.includes(rule.value)) return t('Choose which value to watch.');
  if (rule.kind === 'follow' && !rule.target.trim()) return t('Choose the target.');
  if (rule.kind === 'follow') {
    const target = compileFor(flow, rule.target, true);
    if (!target.ok) return target.error;
  }
  const parts = ruleFormulas(rule);
  for (const formula of [parts.on, parts.off, parts.at]) {
    const c = formula ? compileFor(flow, formula, true) : null;
    if (c && !c.ok) return c.error;
  }
  return rule.kind === 'when' && !rule.on.trim() ? t('Say when the key is held.') : null;
}

/** For electron/bin/Live.cs: the whole block with its formulas as steps. `values` are the ones already calculated. */
export function livePlan(flow, block, values = new Map()) {
  const names = new Set();
  const stepsOf = (formula) => {
    if (!formula?.trim()) return null;
    const c = compileFor(flow, formula, true);
    c.names.forEach((n) => names.add(n));
    return c.steps;
  };
  const rules = block.rules.map((rule) => {
    const { on, off, at } = ruleFormulas(rule);
    const { code } = resolveKey(rule.key);
    const button = mouseButtonOf(code);
    return { code: button || code, isButton: !!button, on: stepsOf(on), off: stepsOf(off), at: stepsOf(at), late: rule.late, sure: rule.sure };
  });
  const until = stepsOf(block.until);
  const sensors = toSensors(flow, [...names]);
  const fixed = Object.fromEntries([...names].filter((n) => !sensors.some((s) => s.name === n)).map((n) => [n, values.get(n) ?? 0]));
  return { rules, until, sure: block.sure, maxMs: block.maxMs, sensors, values: fixed };
}
export const macrosOf = (flow) => {
  const ids = [];
  walk(flow, (b) => { if (b.type === 'MACRO') ids.push(b.macroId); });
  return ids;
};

/** Everything that keeps the flow from running: [{ blockId, text }] */
export function analyzeFlow(flow, { profiles = [], mode = 'board' } = {}) {
  const problems = [];
  const add = (blockId, message) => problems.push({ blockId, text: message });
  const addFormula = (blockId, formula, live = false) => {
    const { ok, error } = compileFor(flow, formula, live);
    if (!ok) add(blockId, error);
  };
  if (!flow.process && mode !== 'mumu') add(null, t('Choose the window this flow is for.'));
  for (const s of flow.sensors) {
    const text = sensorProblem(flow, s);
    if (text) problems.push({ blockId: null, sensorId: s.id, text: t('Value "{0}": {1}', s.name || '?', text) });
  }
  if (flow.blocks.length === 0) add(null, t('This flow has no blocks yet.'));

  walkUsed(flow, (b, { root }) => {
    if (hasConditions(b)) {
      if (b.conditions.length === 0) add(b.id, b.type === 'REPEAT' ? t('Say when this loop is done.') : t('Capture a picture for this check.'));
      else if (b.conditions.some((c) => !isValueCondition(c) && c.looks.length === 0)) add(b.id, t('A picture is missing. Capture it again.'));
      else b.conditions.filter(isValueCondition).forEach((c) => addFormula(b.id, c.formula));
    }
    if (b.type === 'NOTIFY' && !b.text.trim()) add(b.id, t('Write what the alert should say.'));
    if (b.type === 'SELECT' && b.cases.every((c) => c.off)) add(b.id, t('Add something to wait for.'));
    if (b.type === 'SET') {
      if (!isName(b.name)) add(b.id, t('Give it a name of letters and digits, without spaces.'));
      else if (flow.sensors.some((s) => s.name === b.name)) add(b.id, t('"{0}" is read from the screen, so it cannot be calculated too.', b.name));
      else addFormula(b.id, b.formula);
    }
    if (b.type === 'LIVE') {
      if (b.rules.length === 0 && !b.until.trim()) add(b.id, t('Add a key to control.'));
      if (b.until.trim()) addFormula(b.id, b.until, true);
      for (const rule of b.rules) {
        const text = ruleProblem(flow, rule);
        if (text) add(b.id, text);
        else if (mode === 'mumu' && mouseButtonOf(resolveKey(rule.key).code) > 1) add(b.id, t('Android only knows taps. Choose the left click for MuMu.'));
      }
    }
    if (b.place && !(b.type === 'CLICK' && b.action === 'UP')) {
      if (b.place.kind === 'found' && !sourceOf(flow, b.id)) add(b.id, t('There is no found picture to use here. Put this inside "Then" of a check, or choose a fixed spot.'));
      if (b.place.kind === 'point' && !b.place.point) add(b.id, t('Choose the spot in the window.'));
    }
    if (b.type === 'CLICK' && b.button !== 'left' && mode === 'mumu') add(b.id, t('Android only knows taps. Choose the left click for MuMu.'));
    if (b.type === 'BREAK' && !loopLeftBy(flow, b)) add(b.id, t('There is no loop to leave here. Move this into a loop, or use "Stop the flow".'));
    if (b.type === 'NEXT' && !loopLeftBy(flow, b) && !isNextOfFlow(flow, b)) add(b.id, t('There is no loop here. Move this into a loop.'));
    if (b.type === 'CALL') {
      const fn = findFunction(flow, b.functionId);
      if (!fn) add(b.id, t('Choose a function.'));
      else if (fn.blocks.length === 0) add(b.id, t('The function "{0}" has no blocks yet.', fn.name));
      else if (root && callsItself(flow, root.id)) add(b.id, t('The function "{0}" calls itself, so it would never end.', root.name));
    }
    if (b.type === 'DRAG' && b.to.kind === 'point' && !b.to.point) add(b.id, t('Choose where to drag to.'));
    if (b.type === 'KEY' && mouseButtonOf(resolveKey(b.key).code)) add(b.id, t('This block presses keyboard keys. For the mouse use a click.'));
    else if (b.type === 'KEY' && !resolveKey(b.key).code) add(b.id, t('Choose a key.'));
    if (b.type === 'MACRO') {
      const macro = profiles.find((p) => p.id === b.macroId);
      if (!macro) add(b.id, t('Choose a macro.'));
      else if (macro.steps.length === 0) add(b.id, t('"{0}" has no steps.', macro.name));
      else if (macro.steps.some((s) => needsKey(s) && !resolveKey(s.key).code)) add(b.id, t('"{0}" has a key that cannot be sent.', macro.name));
      else if (usesMouse(macro)) analyzeProfile(macro, undefined, mode).errors.slice(0, 1).forEach((text) => add(b.id, `"${macro.name}": ${text}`));
    }
  });
  return problems;
}
