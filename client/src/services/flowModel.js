// Rules for what a flow is: cleaning up loaded data, checking it, and editing the tree of blocks.
// No UI, no hardware and no screen access in here.
import { MAX_JITTER_MS, MAX_LOOPS, LOOP_MODES, analyzeProfile, clampInt, needsKey, newId, usesMouse } from './macroModel.js';
import { mouseButtonOf, resolveKey } from './keyCatalog.js';
import { t } from './language.js';

export const MAX_BLOCKS = 200;
export const MAX_DEPTH = 6;
export const MAX_CONDITIONS = 6;
export const MAX_LOOKS = 8;
export const MAX_WAIT_MS = 600000;
export const MAX_MINUTES = 720;
export const MAX_OFFSET = 4000;
export const MAX_SCROLL = 50;
export const DEFAULT_MIN = 0.9;

/** The lists of blocks that a block can hold */
export const BRANCHES = { IF: ['then', 'else'], REPEAT: ['body'] };
export const BUTTONS = ['left', 'right', 'middle'];

const num = (value, min, max, fallback) => {
  const n = Number(value);
  return value === null || value === undefined || value === '' || !Number.isFinite(n) ? fallback : Math.min(max, Math.max(min, n));
};
const oneOf = (value, list) => (list.includes(value) ? value : list[0]);
const text = (value, max, fallback = '') => (typeof value === 'string' ? value : fallback).slice(0, max);
const idOf = (raw, prefix) => (typeof raw?.id === 'string' && raw.id ? raw.id : newId(prefix));

function normalizeLook(raw) {
  if (!raw || !/^[a-f0-9]{16}$/.test(raw.id)) return null;
  return { id: raw.id, dpi: clampInt(raw.dpi, 48, 960, 96), w: clampInt(raw.w, 1, 20000, 1), h: clampInt(raw.h, 1, 20000, 1) };
}

export function normalizeCondition(raw) {
  const near = raw?.near;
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

function normalizeRect(raw) {
  if (!raw) return null;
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

const FIELDS = {
  IF: (r) => ({
    match: oneOf(r.match, ['all', 'any']),
    waitMs: clampInt(r.waitMs, 0, MAX_WAIT_MS, 0),
    area: normalizeRect(r.area),
    conditions: (Array.isArray(r.conditions) ? r.conditions : []).map(normalizeCondition).slice(0, MAX_CONDITIONS)
  }),
  REPEAT: (r) => ({ forever: r.forever === true, count: clampInt(r.count, 1, MAX_LOOPS, 5) }),
  CLICK: (r) => ({ place: normalizePlace(r.place), button: oneOf(r.button, BUTTONS), double: r.double === true }),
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
  STOP: () => ({})
};
export const BLOCK_TYPES = Object.keys(FIELDS);

export function createBlock(type, fields = {}) {
  const block = { id: newId('block'), type, ...FIELDS[type](fields) };
  for (const branch of BRANCHES[type] || []) block[branch] = [];
  return block;
}

export function normalizeFlow(raw) {
  const f = raw && typeof raw === 'object' ? raw : {};
  const seen = new Set();
  let count = 0;
  const list = (blocks, depth) => {
    const out = [];
    for (const b of Array.isArray(blocks) && depth <= MAX_DEPTH ? blocks : []) {
      if (!b || !FIELDS[b.type] || count >= MAX_BLOCKS) continue;
      count += 1;
      const id = seen.has(b.id) ? newId('block') : idOf(b, 'block');
      seen.add(id);
      const block = { id, type: b.type, ...FIELDS[b.type](b) };
      for (const branch of BRANCHES[b.type] || []) block[branch] = list(b[branch], depth + 1);
      out.push(block);
    }
    return out;
  };
  return {
    id: idOf(f, 'flow'),
    name: text(f.name, 60).trim() ? text(f.name, 60) : 'Unnamed flow',
    process: text(f.process, 200),
    loopMode: LOOP_MODES.includes(f.loopMode) ? f.loopMode : 'once',
    targetLoops: clampInt(f.targetLoops, 1, MAX_LOOPS, 10),
    maxMinutes: clampInt(f.maxMinutes, 1, MAX_MINUTES, 10),
    blocks: list(f.blocks, 1)
  };
}

// --- Walking and editing the tree ---

/** Calls visit(block, { parent, branch, index, list, depth }) for every block, in reading order */
export function walk(flow, visit) {
  const go = (list, parent, branch, depth) => list.forEach((block, index) => {
    visit(block, { parent, branch, index, list, depth });
    for (const name of BRANCHES[block.type] || []) go(block[name], block, name, depth + 1);
  });
  go(flow.blocks, null, 'blocks', 1);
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
  return { ...flow, blocks: go(flow.blocks, null, 'blocks') };
}

export const updateBlock = (flow, id, fields) => mapLists(flow, (list) => list.map((b) => (b.id === id ? { ...b, ...fields } : b)));
export const removeBlock = (flow, id) => mapLists(flow, (list) => list.filter((b) => b.id !== id));

/** Puts blocks into the list `branch` of block `parentId` (null: the flow itself) */
export const insertBlocks = (flow, blocks, { parentId = null, branch = 'blocks', index = Infinity } = {}) =>
  mapLists(flow, (list, id, name) => (id === parentId && name === branch ? [...list.slice(0, index), ...blocks, ...list.slice(index)] : list));

const depthOf = (block) => 1 + Math.max(0, ...(BRANCHES[block.type] || []).flatMap((name) => block[name].map(depthOf)));
const contains = (block, id) => block.id === id || (BRANCHES[block.type] || []).some((name) => block[name].some((b) => contains(b, id)));

/** Same flow when the move is not possible: into itself, or nested too deep */
export function moveBlock(flow, id, { parentId = null, branch = 'blocks', index = Infinity }) {
  const from = findBlock(flow, id);
  if (!from || (parentId && contains(from.block, parentId))) return flow;
  const parent = parentId ? findBlock(flow, parentId) : null;
  if (parentId && !parent) return flow;
  if ((parent ? parent.depth : 0) + depthOf(from.block) > MAX_DEPTH) return flow;
  const isSameList = (from.parent?.id ?? null) === parentId && from.branch === branch;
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
  return insertBlocks(flow, [copy(at.block)], { parentId: at.parent?.id ?? null, branch: at.branch, index: at.index + 1 });
}

// --- Conditions ---

/** The picture that decides the position: the first one that has to be seen */
export const anchorOf = (block) => block.conditions.find((c) => !c.not) || null;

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
    rules: block.conditions.map((c) => ({
      looks: c.looks.map(({ id, dpi }) => ({ id, dpi })),
      min: Math.max(0.5, c.min - (c.not ? 0 : lower)),
      not: c.not,
      color: c.color,
      near: isNearUsed(block, c) ? { dx: c.near.dx, dy: c.near.dy } : null
    }))
  };
}

/**
 * Which IF an action "on the found picture" refers to. That is the closest one before it that has an
 * empty Then branch (a plain check or wait), or else the IF whose Then branch it is in.
 */
export function sourceOf(flow, id) {
  let at = findBlock(flow, id);
  while (at) {
    for (let i = at.index - 1; i >= 0; i--) {
      const b = at.list[i];
      if (b.type === 'IF' && b.then.length === 0 && anchorOf(b)) return b;
    }
    if (at.parent?.type === 'IF' && at.branch === 'then' && anchorOf(at.parent)) return at.parent;
    at = at.parent ? findBlock(flow, at.parent.id) : null;
  }
  return null;
}

export const picturesOf = (flow) => {
  const ids = [];
  walk(flow, (b) => { if (b.type === 'IF') b.conditions.forEach((c) => c.looks.forEach((l) => ids.push(l.id))); });
  return ids;
};
export const macrosOf = (flow) => {
  const ids = [];
  walk(flow, (b) => { if (b.type === 'MACRO') ids.push(b.macroId); });
  return ids;
};

/** Everything that keeps the flow from running: [{ blockId, text }] */
export function analyzeFlow(flow, { profiles = [], mode = 'board' } = {}) {
  const problems = [];
  const add = (blockId, message) => problems.push({ blockId, text: message });
  if (!flow.process && mode !== 'mumu') add(null, t('Choose the window this flow is for.'));
  if (flow.blocks.length === 0) add(null, t('This flow has no blocks yet.'));

  walk(flow, (b) => {
    if (b.type === 'IF') {
      if (b.conditions.length === 0) add(b.id, t('Capture a picture for this check.'));
      else if (b.conditions.some((c) => c.looks.length === 0)) add(b.id, t('A picture is missing. Capture it again.'));
    }
    if (b.place) {
      if (b.place.kind === 'found' && !sourceOf(flow, b.id)) add(b.id, t('There is no found picture to use here. Put this inside "Then" of a check, or choose a fixed spot.'));
      if (b.place.kind === 'point' && !b.place.point) add(b.id, t('Choose the spot in the window.'));
    }
    if (b.type === 'CLICK' && b.button !== 'left' && mode === 'mumu') add(b.id, t('Android only knows taps. Choose the left click for MuMu.'));
    if (b.type === 'DRAG' && b.to.kind === 'point' && !b.to.point) add(b.id, t('Choose where to drag to.'));
    if (b.type === 'KEY' && (!resolveKey(b.key).code || mouseButtonOf(resolveKey(b.key).code))) add(b.id, t('Choose a key.'));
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
