// Runs a flow. It sees through `eyes` (the screen finder) and acts through `hands` (the board, or
// nothing at all when only trying it out), so it can be tested without either.
//
// Rules it never breaks:
//  - it only acts while the chosen window is in front; otherwise it lets go of all keys and waits
//  - before a click on a found picture it checks once more that the picture is still there
//  - it ends by itself after the flow's time limit
import { mouseButtonOf, resolveKey } from './keyCatalog.js';
import { IN_TEXT, compileFor, findFunction, isValueCondition, livePlan, loopLeftBy, loopNumbers, sourceOf, toQuery, toSensors } from './flowModel.js';
import { evaluate, showValue } from './formula.js';
import { t } from './language.js';

export const BUTTON_CODES = { left: 1, right: 2, middle: 4 };
const CLICK_TEXTS = { left: 'Click on {0} ({1}, {2})', right: 'Click (right) on {0} ({1}, {2})', middle: 'Click (middle) on {0} ({1}, {2})' };

const POLL_MS = 250;         // between two looks while waiting for a picture
const SURE_POLL_MS = 60;     // between the looks of a check that has to be true several times in a row
const LIVE_POLL_MS = 60;     // between two looks at how live control is doing
const FRONT_POLL_MS = 200;   // between two looks at which window is in front
const SLICE_MS = 40;         // waiting is cut into pieces this long, so a stop works at once
const HOVER_MS = 60;         // buttons may change when the mouse arrives
const CLICK_MS = 60;
const DOUBLE_GAP_MS = 90;
const MIN_ROUND_MS = 50;     // an empty loop must not use all of the processor
const MACRO_STEP_GAP_MS = 5; // same as the board
const DRAG_STEP_PX = 30;     // for hands that can put the mouse exactly somewhere
const DRAG_STEP_MS = 10;
const MAX_WAY_STEPS = 25;    // on the way to a click
const NUDGE_MS = 15;         // long enough for a game to notice each one
const APPEAR_MS = 400;       // what only just appeared may still be moving, and not react yet
const NOT_THERE = new Set(['NOT_FRONT', 'NO_WINDOW', 'MINIMIZED', 'NO_PLAYER']); // the window may come back
const LOWER_FOR_RECHECK = 0.1; // the button may look a little different under the mouse
const RECHECK_REACH = 8;

const MAX_STEP = 300;        // largest mouse movement sent at once
const MAX_TRIES = 60;
const MAX_TRIES_AROUND = 110; // with a way around a corner in it
const NEAR_PX = 4;           // from here on the mouse goes in the smallest steps there are
const SETTLE_MS = 150;
const SETTLE_NEAR_MS = 60;
const BLOCKED_AFTER = 2;     // this many pushes without any effect mean that something is in the way
const SMALL_BLOCKED_AFTER = 8; // the same for small pushes, which a slow pointer speed can swallow
const BACK_OFF = 60;         // how far to push the mouse away from the corner of a screen
const SMALL_PUSH = 20;       // a push this small may have no effect without anything in the way

/**
 * Windows does not let the mouse change screens within a few pixels of a screen corner. A slanting
 * way easily ends up there: it slides along the top edge into the corner. The way around is to step
 * back from that edge and then to go along one axis only. These are the ways to do that, the likely
 * one first. An axis without any distance to go is no way.
 */
const waysAround = (dx, dy) => {
  const x = Math.sign(dx) || 1;
  const y = Math.sign(dy) || 1;
  // The second try also has to undo the step of the first
  return [
    ...(dx ? [{ along: 'x', back: -y }, { along: 'x', back: 2 * y }] : []),
    ...(dy ? [{ along: 'y', back: -x }, { along: 'y', back: 2 * x }] : [])
  ];
};

export class FlowEnd extends Error {
  constructor(message, isError = true) {
    super(message);
    this.isError = isError;
  }
}
/** Leaves the rest of the current list of blocks */
class SkipRest extends Error {}
/** Leaves a loop (or a function), and everything that is inside of it */
class LeaveLoop extends Error {
  constructor(loopId, isLate = false) {
    super('left a loop');
    this.loopId = loopId;
    this.isLate = isLate;
  }
}
/** Goes on with the next round of a loop, or of the whole flow when `loopId` is null */
class NextRound extends Error {
  constructor(loopId) {
    super('next round');
    this.loopId = loopId;
  }
}
/** Does one round. Whoever asks for the next round has done this one. */
const roundOf = async (loopId, work) => {
  try {
    await work();
  } catch (err) {
    if (!(err instanceof NextRound) || err.loopId !== loopId) throw err;
  }
};

const same = (a, b) => (a || '').toLowerCase() === (b || '').toLowerCase();
const percent = (v) => `${Math.floor((v || 0) * 100)}%`;

export class FlowRunner {
  constructor({ eyes, hands, profiles = [], onChange = () => {}, onLog = () => {}, onAlert = () => {}, onClip = () => {}, sleep, now = () => performance.now(), random = Math.random }) {
    Object.assign(this, { eyes, hands, profiles, onChange, onLog, onAlert, onClip, now, random });
    this.sleep = sleep || ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
    this.end = null;
    this.isPaused = false;
    this.awayMs = 0;       // time spent paused or waiting for the window
    this.released = 0;     // how often keys had to be let go on the way
    this.keys = new Set(); // keys that are held down
    this.button = 0;
    this.heldAt = new Map(); // mouse buttons that a block holds -> where in the window, as fractions
    this.found = new Map();
    this.values = new Map(); // name -> number, for formulas
    this.seenAt = new Map(); // the ones read from the screen -> when they were last there
    this.deadlines = [];     // loops with a time limit that are running: { id, hasPassed }
    this.calls = [];         // the functions it is in
    this.state = { mode: 'run', blockId: null, round: 0 };
  }

  // --- From outside ---
  stop(message = t('Stopped.'), isError = false) {
    if (!this.end) this.end = new FlowEnd(message, isError);
  }
  pause() { this.isPaused = true; }
  resume() { this.isPaused = false; }

  /** Resolves to { ok, text } and never throws */
  async run(flow) {
    this.flow = flow;
    this.startedAt = this.now();
    let result;
    try {
      await this.hands.start();
      const rounds = flow.loopMode === 'infinite' ? Infinity : flow.loopMode === 'count' ? flow.targetLoops : 1;
      for (let round = 1; round <= rounds; round++) {
        this.set({ round });
        await this.runRound(round);
      }
      result = { ok: true, text: t('Finished.') };
    } catch (err) {
      if (!(err instanceof FlowEnd)) console.error('[Flow]', err);
      result = { ok: !(err instanceof FlowEnd) ? false : !err.isError, text: err.message };
    }
    this.end ||= new FlowEnd(result.text, !result.ok);
    this.heldAt.clear();
    try { await this.hands.stop(); } catch (e) {}
    this.log(result.text, result.ok ? 'end' : 'error', null);
    return result;
  }

  runRound() { return this.atLeast(MIN_ROUND_MS, () => roundOf(null, () => this.runList(this.flow.blocks))); }

  // --- Small helpers ---
  log(text, type = 'do', blockId = this.state.blockId) { this.onLog({ text, type, blockId }); }

  set(fields) {
    const next = { ...this.state, ...fields };
    if (Object.keys(next).every((k) => next[k] === this.state[k])) return;
    this.state = next;
    this.onChange(next);
  }

  check() {
    if (this.end) throw this.end;
    if (this.now() - this.startedAt > this.flow.maxMinutes * 60000) {
      throw new FlowEnd(t('Stopped: the time limit of {0} min is over.', this.flow.maxMinutes), false);
    }
  }

  async nap(ms) {
    const until = this.now() + ms;
    for (;;) {
      this.check();
      const left = until - this.now();
      if (left <= 0) return;
      await this.sleep(Math.min(SLICE_MS, left));
    }
  }

  async atLeast(ms, work) {
    await this.gate();
    const startedAt = this.now();
    await work();
    await this.nap(ms - (this.now() - startedAt));
  }

  /** Is the right window in front? */
  async isInPlace() {
    const front = await this.see(() => this.eyes.front(this.flow.process));
    if (!front || !same(front.process, this.flow.process) || !(front.w > 0)) return false;
    // Games let go of everything when another window comes to the front. In the background that does
    // not stop the flow, so what it holds is pressed once more.
    const hasChanged = this.window?.isFront !== undefined && this.window.isFront !== front.isFront;
    this.window = front;
    if (hasChanged && (this.keys.size || this.button)) {
      for (const code of this.keys) await this.send(code, true);
      for (const code of [1, 2, 4]) if (this.button & code && ![...this.keys].some((k) => mouseButtonOf(k) === code)) await this.hands.button(code, true);
    }
    return true;
  }

  /** Returns when it may act: not paused, not stopped, and in the right place */
  async gate() {
    let since = null;
    for (;;) {
      this.check();
      let mode = 'pause';
      if (!this.isPaused) {
        const isInPlace = await this.isInPlace();
        this.check();
        if (isInPlace) break;
        mode = 'away';
      }
      if (since === null) {
        since = this.now();
        if (this.keys.size || this.button) {
          await this.hands.release();
          this.button = 0;
          this.released += 1;
        }
      }
      this.set({ mode });
      await this.nap(FRONT_POLL_MS);
    }
    this.set({ mode: 'run' });
    if (since !== null) {
      this.awayMs += this.now() - since;
      for (const code of this.keys) await this.send(code, true);
      // Buttons that a block holds. Without one the mouse may be anywhere by now.
      for (const [code, spot] of this.heldAt) {
        if (spot) {
          const { x, y } = this.pointInWindow(spot);
          await this.moveTo(x, y);
          await this.checkUnder(x, y);
        }
        await this.press(code);
      }
    }
  }

  /** How long something has taken, without the time paused or away */
  stopwatch() {
    const startedAt = this.now();
    const before = this.awayMs;
    return () => this.now() - startedAt - (this.awayMs - before);
  }

  /** Leaves a loop whose time is over. Only asked where nothing is half done. */
  checkDeadlines() {
    const late = this.deadlines.find((d) => d.hasPassed());
    if (late) throw new LeaveLoop(late.id, true);
  }

  // --- Values ---
  setValue(name, value) {
    this.values.set(name, value);
    this.set({ values: Object.fromEntries(this.values) });
  }

  /** The result of a formula. Reads what it needs from the screen first. */
  async work(formula, isHurried = false) {
    const { ok, error, steps, names } = compileFor(this.flow, formula);
    if (!ok) throw new FlowEnd(error);
    const sensors = toSensors(this.flow, names);
    if (sensors.length) this.take(await this.look({ sensors, isHurried }, 'read'));
    const isUnknown = sensors.some((s) => s.kind === 'number' && !this.seenAt.has(s.name));
    const value = evaluate(steps, {
      random: this.random,
      value: (name) => (name === 'time' ? (this.now() - this.startedAt) / 1000 : name === 'rounds' ? this.state.round : this.values.get(name) ?? 0),
      about: (what, name) => (what === 'seen' ? Number(this.seenAt.get(name) === this.readAt) : (this.now() - (this.seenAt.get(name) ?? this.startedAt)) / 1000)
    });
    return { value, isUnknown, read: sensors.map((s) => `${s.name} = ${s.kind === 'share' || this.seenAt.get(s.name) === this.readAt ? showValue(this.values.get(s.name)) : t('not seen')}`) };
  }

  /** Something that is not there keeps its last value */
  take(readings) {
    this.readAt = this.now();
    for (const [name, { value, seen }] of Object.entries(readings)) {
      if (seen) this.seenAt.set(name, this.readAt);
      if (value !== null && value !== undefined) this.values.set(name, value);
      else if (!this.values.has(name)) this.values.set(name, 0);
    }
    this.set({ values: Object.fromEntries(this.values) });
  }

  /** Runs a finder call. Answers null when the window is just not there right now. */
  async see(call) {
    try {
      return await call();
    } catch (err) {
      if (NOT_THERE.has(err.code)) return null;
      throw new FlowEnd(err.message);
    }
  }

  /** Waits, not counting the time while the flow is paused or its window is away */
  async rest(ms) {
    let left = ms;
    while (left > 0) {
      await this.gate();
      const startedAt = this.now();
      await this.nap(Math.min(left, FRONT_POLL_MS));
      left -= Math.max(1, this.now() - startedAt);
    }
  }

  async look(query, how = 'find') {
    for (;;) {
      await this.gate();
      const result = await this.see(() => this.eyes[how]({ process: this.flow.process, ...query }));
      this.check();
      if (result) return result;
      await this.nap(FRONT_POLL_MS);
    }
  }

  // --- Blocks ---
  async runList(blocks) {
    try {
      for (const block of blocks) {
        if (block.off) continue;
        await this.gate();
        this.checkDeadlines();
        this.set({ blockId: block.id });
        await this[`do${block.type}`](block);
      }
    } catch (err) {
      if (!(err instanceof SkipRest)) throw err;
      this.log(err.message, 'skip');
    }
  }

  /** Looks once at everything a check asks for: { met, spot, notes }. Hurried: it will look again soon. */
  async judge(block, isHurried = false) {
    const query = toQuery(this.flow, block);
    const seen = query.rules.length ? await this.look(query) : null;
    const notes = (seen?.scores || []).map((s, i) => t('picture {0}: {1}', i + 1, percent(s)));
    const results = seen ? [seen.met] : [];
    for (const c of block.conditions.filter(isValueCondition)) {
      const { value, read, isUnknown } = await this.work(c.formula, isHurried);
      results.push(!isUnknown && !!value !== c.not);
      notes.push(...(read.length ? read : [c.formula]));
    }
    const met = block.match === 'any' ? results.some(Boolean) : results.every(Boolean);
    return { met, spot: met && seen?.met ? seen.spot : null, notes: [...new Set(notes)].join(', ') };
  }

  /** The same, but it only counts when several looks in a row agree, for what flickers. { ..., isShort }: it was there, but not long enough. */
  async judgeSurely(block, isHurried = false) {
    let result = await this.judge(block, isHurried || block.sure > 1);
    if (!result.met) return result;
    for (let n = 1; n < (block.sure || 1); n++) {
      await this.nap(SURE_POLL_MS);
      this.checkDeadlines();
      const next = await this.judge(block, n < block.sure - 1);
      if (!next.met) return { ...next, isShort: true };
      result = next;
    }
    return result;
  }

  /** What a check has seen, for the log */
  seenText(block, { notes }, shorts) {
    return [notes, block.sure > 1 && t('{0} times in a row', block.sure), shorts && t('{0} times not long enough', shorts)].filter(Boolean).join(', ');
  }

  /** What was found while waiting may still be moving. Looks again a little later. */
  async settled(block, result, hasWaited) {
    if (!hasWaited || !this.hands.showsWay || !result.spot) return result;
    await this.rest(APPEAR_MS);
    const later = await this.judge(block);
    return later.met ? later : result;
  }

  keepSpot(block, { met, spot }) {
    if (met && spot) this.found.set(block.id, spot);
    else this.found.delete(block.id);
  }

  async doIF(block) {
    const waited = this.stopwatch();
    let result;
    let hasWaited = false;
    let shorts = 0;
    for (;;) {
      result = await this.judgeSurely(block, block.waitMs > 0);
      if (result.isShort) shorts += 1;
      const ms = waited();
      if (result.met || ms >= block.waitMs) break;
      hasWaited = true;
      this.checkDeadlines();
      await this.nap(Math.min(POLL_MS, block.waitMs - ms));
    }
    if (result.met) result = await this.settled(block, result, hasWaited);
    this.log(t(result.met ? 'Yes ({0})' : 'No ({0})', this.seenText(block, result, shorts)), result.met ? 'yes' : 'no');
    this.keepSpot(block, result);
    await this.runList(result.met ? block.then : block.else);
  }

  /** Waits for several things. The first one that is there decides how it goes on. */
  async doSELECT(block) {
    const waited = this.stopwatch();
    const shorts = new Map();
    for (let hasWaited = false; ; hasWaited = true) {
      for (const [i, choice] of block.cases.entries()) {
        if (choice.off) continue;
        let result = await this.judgeSurely(choice, block.waitMs > 0);
        if (result.isShort) shorts.set(i, (shorts.get(i) || 0) + 1);
        if (!result.met) continue;
        result = await this.settled(choice, result, hasWaited);
        this.keepSpot(choice, result);
        this.log(t('Choice {0} came ({1})', i + 1, this.seenText(choice, result, shorts.get(i))), 'yes');
        await this.runList(choice.then);
        return;
      }
      const ms = waited();
      if (ms >= block.waitMs) break;
      this.checkDeadlines();
      await this.nap(Math.min(POLL_MS, block.waitMs - ms));
    }
    this.log([t('None of the {0} choices came', block.cases.filter((c) => !c.off).length), ...[...shorts].map(([i, n]) => t('choice {0}: {1} times not long enough', i + 1, n))].join(', '), 'no');
    await this.runList(block.else);
  }

  async doSET(block) {
    const { value, isUnknown, read } = await this.work(block.formula);
    if (isUnknown) {
      this.log(`${block.name}: ${read.join(', ')}`, 'value');
      return;
    }
    this.setValue(block.name, value);
    this.log(`${block.name} = ${showValue(value)}`, 'value');
  }

  /** The screen finder does this one: it looks and presses many times a second, see electron/bin/Live.cs */
  async doLIVE(block) {
    await this.gate();
    if (block.rules.some((rule) => mouseButtonOf(resolveKey(rule.key).code))) await this.beforeClick();
    const plan = livePlan(this.flow, block, this.values);
    this.log(t('Live control started'));
    await this.see(() => this.eyes.live({ process: this.flow.process, plan, isDry: this.hands.isDry }));
    let now;
    try {
      for (;;) {
        await this.nap(LIVE_POLL_MS);
        this.checkDeadlines();
        now = await this.see(() => this.eyes.liveState({ isPaused: this.isPaused }));
        if (!now) throw new FlowEnd(t('Live control ended unexpectedly.'));
        if (now.values) this.take(now.values);
        this.set({ mode: this.isPaused ? 'pause' : now.isAway ? 'away' : 'run', fps: Math.round(now.fps) });
        if (now.error) throw new FlowEnd(now.error);
        if (now.isOver) break;
      }
    } finally {
      await this.see(() => this.eyes.liveStop()).catch(() => {});
      this.set({ fps: 0 });
    }
    const isInTime = now.why !== 'time';
    const seconds = showValue(now.ms / 1000);
    this.log(isInTime ? t('Live control ended after {0} s, {1} looks a second', seconds, Math.round(now.fps)) : t('The time for live control is over ({0} s, {1} looks a second)', seconds, Math.round(now.fps)), isInTime ? 'yes' : 'no');
    if (!isInTime) await this.runList(block.else);
  }

  async doREPEAT(block) {
    const rounds = block.forever || block.until ? Infinity : block.count;
    const ms = this.stopwatch();
    const deadline = block.maxMs ? { id: block.id, hasPassed: () => ms() >= block.maxMs } : null;
    if (deadline) this.deadlines.push(deadline);
    try {
      for (let i = 1; i <= rounds; i++) {
        try {
          await this.atLeast(MIN_ROUND_MS, () => roundOf(block.id, () => this.runList(block.body)));
          if (block.until && (await this.isDone(block, i))) return;
        } catch (err) {
          if (!(err instanceof LeaveLoop) || err.loopId !== block.id) throw err;
          const number = loopNumbers(this.flow).get(block.id);
          this.log(err.isLate ? t('The time of loop {0} is over, in round {1}', number, i) : t('Left loop {0} in round {1}', number, i));
          return;
        }
      }
    } finally {
      if (deadline) this.deadlines.splice(this.deadlines.indexOf(deadline), 1);
    }
  }

  /** After each round of a loop that goes on until something is there */
  async isDone(block, round) {
    this.checkDeadlines();
    this.set({ blockId: block.id });
    const result = await this.judgeSurely(block);
    this.keepSpot(block, result);
    if (result.met) this.log(t('Loop {0} is done after round {1} ({2})', loopNumbers(this.flow).get(block.id), round, this.seenText(block, result)), 'yes');
    return result.met;
  }

  async doBREAK(block) {
    const loop = loopLeftBy(this.flow, block);
    if (loop) throw new LeaveLoop(loop.id);
  }

  async doNEXT(block) {
    throw new NextRound(loopLeftBy(this.flow, block)?.id ?? null);
  }

  async doCALL(block) {
    const fn = findFunction(this.flow, block.functionId);
    if (!fn) throw new FlowEnd(t('The function of this flow was deleted.'));
    if (this.calls.includes(fn.id)) throw new FlowEnd(t('The function "{0}" calls itself, so it would never end.', fn.name));
    this.log(t('Function "{0}"', fn.name));
    this.calls.push(fn.id);
    try {
      await this.runList(fn.blocks);
    } catch (err) {
      if (!(err instanceof LeaveLoop) || err.loopId !== fn.id) throw err;
      this.log(t('Left function "{0}"', fn.name));
    } finally {
      this.calls.pop();
    }
  }

  async doWAIT(block) {
    const ms = Math.max(0, Math.round(block.ms + (this.random() * 2 - 1) * block.jitter));
    this.log(t('Wait {0} ms', ms));
    const waited = this.stopwatch();
    while (waited() < ms) {
      this.checkDeadlines();
      await this.rest(Math.min(FRONT_POLL_MS, ms - waited()));
    }
  }

  /** A text with the values in it */
  async fill(text) {
    let filled = text;
    for (const [all, formula] of text.matchAll(IN_TEXT)) {
      if (compileFor(this.flow, formula).ok) filled = filled.replace(all, showValue((await this.work(formula)).value));
    }
    return filled;
  }

  async doNOTIFY(block) {
    const text = await this.fill(block.text);
    this.log(t('Alert: {0}', text));
    this.onAlert({ text, hasSound: block.sound });
  }

  /** Does not wait for it, because the game goes on */
  async doCLIP(block) {
    this.onClip(await this.fill(block.text));
  }

  async doSTOP() {
    throw new FlowEnd(t('Stopped by the Stop block.'), false);
  }

  async key(code, isDown) {
    if (isDown) this.keys.add(code);
    else this.keys.delete(code);
    await this.send(code, isDown);
  }

  /** Macros hold mouse buttons like keys */
  async send(code, isDown) {
    const button = mouseButtonOf(code);
    if (!button) await this.hands.key(code, isDown);
    else if (isDown) await this.press(button);
    else await this.letGo(button);
  }

  async doKEY(block) {
    const { code, label } = resolveKey(block.key);
    this.log({ TAP: t('Press {0}', label), DOWN: t('Hold {0}', label), UP: t('Release {0}', label) }[block.action]);
    if (block.action !== 'UP') await this.key(code, true);
    if (block.action === 'TAP') await this.rest(block.duration);
    if (block.action !== 'DOWN') await this.key(code, false);
  }

  async doMACRO(block) {
    const macro = this.profiles.find((p) => p.id === block.macroId);
    if (!macro) throw new FlowEnd(t('The macro of this flow was deleted.'));
    this.log(block.loops > 1 ? t('Run macro "{0}", {1} times', macro.name, block.loops) : t('Run macro "{0}"', macro.name));
    for (let loop = 0; loop < block.loops; loop++) {
      for (const step of macro.steps) {
        await this.gate();
        await this.playStep(step);
      }
    }
    // The board does the same at the end of a macro
    for (const code of [...this.keys]) await this.key(code, false);
  }

  /** One step of a macro */
  async playStep(step) {
    if (step.action === 'MOVE') {
      await this.moveTo(step.x, step.y);
      await this.nap(HOVER_MS);
    } else if (step.action === 'SCROLL') {
      await this.beforeClick();
      await this.scroll(step.amount);
    } else {
      const { code } = resolveKey(step.key);
      const ms = Math.max(5, Math.round(step.duration + (this.random() * 2 - 1) * step.jitter));
      if (mouseButtonOf(code) && (step.action === 'TAP' || step.action === 'DOWN')) await this.beforeClick();
      if (step.action === 'TAP' || step.action === 'DOWN') await this.key(code, true);
      if (step.action === 'TAP' || step.action === 'DELAY') await this.rest(ms);
      if (step.action === 'TAP' || step.action === 'UP') await this.key(code, false);
    }
    await this.nap(MACRO_STEP_GAP_MS);
  }

  /** A macro clicks where the mouse is. That has to be in the window of the flow. */
  async beforeClick() {
    if (this.hands.isDry) return;
    const at = await this.see(() => this.eyes.cursor());
    if (at) await this.checkUnder(at.x, at.y);
  }

  async doSCROLL(block) {
    this.log(block.amount > 0 ? t('Scroll up {0}', block.amount) : t('Scroll down {0}', -block.amount));
    await this.scroll(block.amount);
  }

  async scroll(amount) {
    const step = Math.sign(amount);
    for (let i = 0; i < Math.abs(amount); i++) {
      await this.gate();
      await this.hands.wheel(step);
      await this.nap(20);
    }
  }

  async doMOVE(block) {
    const { x, y, name } = await this.reach(block);
    this.log(t('Move the mouse to {0} ({1}, {2})', name, x, y));
  }

  async doCLICK(block) {
    const code = BUTTON_CODES[block.button];
    if (block.action === 'UP') {
      this.heldAt.delete(code);
      await this.letGo(code);
      this.log(t('Let go of the mouse button'));
      return;
    }
    const { x, y, name } = await this.reach(block);
    await this.checkUnder(x, y);
    if (block.action === 'DOWN') {
      const w = this.window;
      await this.press(code);
      this.heldAt.set(code, this.hands.isDry ? null : { x: (x - w.x) / Math.max(1, w.w - 1), y: (y - w.y) / Math.max(1, w.h - 1) });
      this.log(t('Hold the mouse button on {0} ({1}, {2})', name, x, y));
      return;
    }
    for (let i = 0; i < (block.double ? 2 : 1); i++) {
      if (i > 0) await this.nap(DOUBLE_GAP_MS);
      await this.press(code);
      await this.nap(CLICK_MS);
      await this.letGo(code);
    }
    this.log(t(block.double ? 'Double-click on {0} ({1}, {2})' : CLICK_TEXTS[block.button], name, x, y));
  }

  async doDRAG(block) {
    const from = await this.reach(block);
    await this.checkUnder(from.x, from.y);
    const { to } = block;
    const end = to.kind === 'point' ? this.pointInWindow(to.point) : { x: from.x + to.dx, y: from.y + to.dy };
    const code = BUTTON_CODES[block.button];
    const releasedBefore = this.released;
    await this.press(code);
    await this.nap(CLICK_MS);
    await this.moveTo(end.x, end.y);
    await this.nap(CLICK_MS);
    if (this.released !== releasedBefore) throw new SkipRest(t('The drag was interrupted. The rest of this part is skipped.'));
    await this.letGo(code);
    this.log(t('Drag from {0} ({1}, {2}) to ({3}, {4})', from.name, from.x, from.y, end.x, end.y));
  }

  // --- Mouse ---
  async press(code) {
    this.button |= code;
    await this.hands.button(code, true);
  }
  async letGo(code) {
    this.button &= ~code;
    await this.hands.button(code, false);
  }

  pointInWindow({ x, y }) {
    const w = this.window;
    return { x: Math.round(w.x + x * (w.w - 1)), y: Math.round(w.y + y * (w.h - 1)) };
  }

  /** Brings the mouse to the block's place and answers where that is */
  async reach(block) {
    const { place } = block;
    if (place.kind === 'here') {
      await this.gate();
      return { ...(await this.see(() => this.eyes.cursor())), name: t('the mouse position') };
    }
    if (place.kind === 'point') {
      await this.gate();
      const spot = this.pointInWindow(place.point);
      await this.moveTo(spot.x, spot.y);
      return { ...spot, name: t('the fixed spot') };
    }

    const source = sourceOf(this.flow, block.id);
    if (!source || !this.found.has(source.id)) throw new SkipRest(t('No picture was found before this. The rest of this part is skipped.'));
    const query = toQuery(this.flow, source, { lower: LOWER_FOR_RECHECK });
    for (let attempt = 0; attempt < 3; attempt++) {
      const spot = this.found.get(source.id);
      const x = Math.round(spot.x + spot.w / 2 + place.dx);
      const y = Math.round(spot.y + spot.h / 2 + place.dy);
      await this.moveTo(x, y);
      await this.nap(HOVER_MS);

      const still = await this.look({ ...query, at: { x: spot.x, y: spot.y, reach: RECHECK_REACH } });
      if (still.met) return { x, y, name: t('the found picture') };
      // It may have moved, for example because a list scrolled
      const again = await this.look(toQuery(this.flow, source));
      if (!again.met || !again.spot) break;
      this.found.set(source.id, again.spot);
    }
    this.found.delete(source.id);
    throw new SkipRest(t('The picture is gone, so nothing was clicked. The rest of this part is skipped.'));
  }

  async checkUnder(x, y) {
    await this.gate();
    const at = await this.see(() => this.eyes.at(x, y));
    this.check();
    if (at?.isOutside) throw new SkipRest(t('That spot is outside of the window, so nothing was clicked. The rest of this part is skipped.'));
    if (!at || !same(at.process, this.flow.process)) {
      throw new SkipRest(t('{0} covers that spot, so nothing was clicked. The rest of this part is skipped.', at?.process ? `"${at.process}"` : t('Something else')));
    }
  }

  /**
   * For hands that can put the mouse exactly somewhere. While a button is down it takes a way there,
   * because programs only follow a drag that they see moving. Games are like that with every click:
   * they miss a mouse that is suddenly somewhere else, so `showsWay` asks for a way each time.
   */
  async putAt(x, y) {
    await this.gate();
    const isDrag = !!this.button;
    const showsWay = !isDrag && this.hands.showsWay;
    if (isDrag || showsWay) {
      const from = await this.see(() => this.eyes.cursor());
      // A second mouse that was not used yet is nowhere, so there is no way to show
      const all = !from ? 0 : Math.ceil(Math.hypot(x - from.x, y - from.y) / DRAG_STEP_PX);
      const steps = isDrag ? all : Math.min(all, MAX_WAY_STEPS);
      for (let i = 1; i < steps; i++) {
        await this.hands.passBy(Math.round(from.x + ((x - from.x) * i) / steps), Math.round(from.y + ((y - from.y) * i) / steps));
        await this.nap(DRAG_STEP_MS);
        await this.gate();
        if (isDrag && !this.button) return; // let go, because the window went away
      }
    }
    await this.hands.moveTo(x, y);
    if (!showsWay) return;
    // The mouse may have been there already. A step aside and back shows the game where it is.
    for (const step of [-1, 1]) {
      await this.hands.move(step, 0);
      await this.nap(NUDGE_MS);
    }
    await this.gate();
    await this.hands.moveTo(x, y);
  }

  /**
   * The board can only push the mouse by some distance, and Windows changes that distance (pointer
   * speed, acceleration). So push, look where the mouse really is, and correct until it is there.
   */
  async moveTo(x, y) {
    if (this.hands.isDry) return;
    if (this.hands.moveTo) {
      await this.putAt(x, y);
      return;
    }
    let gain = 1;
    let stuck = 0;
    let slides = 0;  // pushes in a row that only slid along the edge of a screen
    let nearTries = 0;
    let ways = null; // ways around a corner that were not tried yet
    let way = null;  // the one being used
    for (let tries = 0; tries < (ways ? MAX_TRIES_AROUND : MAX_TRIES); tries++) {
      await this.gate();
      const at = await this.see(() => this.eyes.cursor());
      const dx = x - at.x;
      const dy = y - at.y;
      const distance = Math.hypot(dx, dy);
      // At a high pointer speed the smallest push is already 3 pixels, so "exact" may not exist
      const allowed = nearTries < 8 ? 0 : nearTries < 16 ? 1 : 2;
      if (Math.max(Math.abs(dx), Math.abs(dy)) <= allowed) return;

      const isNear = distance <= NEAR_PX;
      // Going along one axis ends when the place is reached or passed there, so surely on its screen
      if (way && !way.back && Math.sign(way.along === 'x' ? dx : dy) !== way.sign) way = null;
      let px;
      let py;
      if (way?.back) {
        const push = way.back * BACK_OFF;
        px = way.along === 'x' ? 0 : push;
        py = way.along === 'x' ? push : 0;
        way = { along: way.along, sign: Math.sign(way.along === 'x' ? dx : dy) };
      } else if (isNear) {
        nearTries += 1;
        const step = 1 + Math.floor(stuck / 4);
        px = Math.abs(dx) > allowed ? Math.sign(dx) * step : 0;
        py = Math.abs(dy) > allowed ? Math.sign(dy) * step : 0;
      } else {
        const wx = way?.along === 'y' ? 0 : dx;
        const wy = way?.along === 'x' ? 0 : dy;
        const length = Math.hypot(wx, wy);
        // A little short on purpose: coming back from too far takes longer
        // After a push without effect a shorter one: a long one may end outside of all screens
        const push = Math.min((0.85 * length) / gain, MAX_STEP / (1 + stuck));
        px = Math.round((wx / length) * push);
        py = Math.round((wy / length) * push);
        if (!px && !py) {
          if (Math.abs(wx) >= Math.abs(wy)) px = Math.sign(wx);
          else py = Math.sign(wy);
        }
      }
      await this.hands.move(px, py);
      const next = await this.settle(at, isNear ? SETTLE_NEAR_MS : SETTLE_MS);
      const moved = Math.hypot(next.x - at.x, next.y - at.y);
      // Sliding along an edge: go all the way in that direction first. The next screen may only begin there.
      const isXBlocked = Math.abs(px) >= SMALL_PUSH && next.x === at.x;
      const isYBlocked = Math.abs(py) >= SMALL_PUSH && next.y === at.y;
      slides = moved > 0 && (isXBlocked || isYBlocked) ? slides + 1 : 0;
      if (slides >= BLOCKED_AFTER && !way) way = isXBlocked ? { along: 'y', sign: Math.sign(dy) } : { along: 'x', sign: Math.sign(dx) };
      if (moved === 0) {
        stuck += 1;
        const isSmall = Math.hypot(px, py) < SMALL_PUSH;
        if (isSmall) gain = Math.max(0.1, gain / 2);
        if (stuck >= (isSmall ? SMALL_BLOCKED_AFTER : BLOCKED_AFTER)) {
          ways ||= waysAround(dx, dy);
          if (!ways.length) break;
          way = ways.shift();
          stuck = 0;
          gain = 1;
        }
      } else {
        stuck = 0;
        if (!isNear) gain = Math.min(8, Math.max(0.1, moved / Math.hypot(px, py)));
      }
    }
    throw new FlowEnd(t('The mouse did not get to its place. Check that the board is paired with this PC, and that nothing else moves the mouse.'));
  }

  /** Waits until a push has arrived and the mouse stands still again */
  async settle(before, ms) {
    const until = this.now() + ms;
    let last = before;
    while (this.now() < until) {
      await this.sleep(8);
      this.check();
      const at = await this.see(() => this.eyes.cursor());
      const hasMoved = at.x !== before.x || at.y !== before.y;
      if (hasMoved && at.x === last.x && at.y === last.y) return at;
      last = at;
    }
    return last;
  }
}
