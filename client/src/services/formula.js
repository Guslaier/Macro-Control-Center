// Formulas that the user types, such as "bar < 30 and count >= 2". They are turned into a list of
// steps for a small calculator, never into program code, because flows can come from a file.
// The same list is understood by electron/bin/Live.cs, which controls keys many times a second.
//
// Steps: a number, "$name" (a value), "@speed name" (about a reading), or an operator or function.
import { t } from './language.js';

export const MAX_FORMULA = 300;
export const NAME = /^[\p{L}_][\p{L}\p{M}\p{N}_]{0,23}$/u;

const WORDS = { and: 'and', or: 'or', not: 'not', และ: 'and', หรือ: 'or', ไม่: 'not', true: 1, false: 0 };
const FUNCTIONS = { min: 2, max: 2, abs: 1, round: 1, floor: 1, ceil: 1, random: 2, clamp: 3, if: 3 };
/** About a reading. The ones with `live` need many looks in a row. Number: how many more arguments they take. */
const READINGS = { seen: { more: 0 }, age: { more: 0 }, speed: { more: 0, live: true }, ahead: { more: 1, live: true }, eta: { more: 1, live: true } };
/** Values that are always there */
export const BUILT_IN = ['time', 'rounds'];
const LEVELS = [['or'], ['and'], ['=', '!=', '<', '<=', '>', '>='], ['+', '-'], ['*', '/', '%']];
const SAME = { '==': '=', '≠': '!=', '<>': '!=', '≤': '<=', '≥': '>=', '×': '*', '÷': '/', '&&': 'and', '||': 'or' };
const TOKEN = /\s*(?:(\d+\.?\d*|\.\d+)|([\p{L}_][\p{L}\p{M}\p{N}_]*)|(==|!=|<>|<=|>=|&&|\|\||[≠≤≥×÷+\-*/%^<>=(),!]))/uy;

const isReserved = (name) => name in WORDS || name in FUNCTIONS || name in READINGS || BUILT_IN.includes(name);
export const isName = (name) => NAME.test(name) && !isReserved(name);

function tokensOf(text) {
  const tokens = [];
  let at = 0;
  const end = text.trimEnd().length;
  while (at < end) {
    TOKEN.lastIndex = at;
    const m = TOKEN.exec(text);
    if (!m) throw new Error(t('"{0}" is not understood.', text.slice(at).trim().slice(0, 12)));
    at = TOKEN.lastIndex;
    if (m[1]) tokens.push({ kind: 'number', value: Number(m[1]) });
    else if (m[2]) tokens.push(Object.hasOwn(WORDS, m[2]) ? (typeof WORDS[m[2]] === 'number' ? { kind: 'number', value: WORDS[m[2]] } : { kind: 'op', value: WORDS[m[2]] }) : { kind: 'name', value: m[2] });
    else tokens.push({ kind: 'op', value: m[3] === '!' ? 'not' : SAME[m[3]] || m[3] });
  }
  return tokens;
}

/**
 * { ok, error, steps, names }. `names` are the values it needs.
 * `known`: all names there are. `readings`: the ones read from the screen. `live`: speed and so on may be used.
 */
export function compile(text, { known = null, readings = [], live = false } = {}) {
  const steps = [];
  const names = new Set();
  try {
    if (typeof text !== 'string' || !text.trim()) throw new Error(t('Type a formula.'));
    if (text.length > MAX_FORMULA) throw new Error(t('This formula is too long.'));
    const tokens = tokensOf(text);
    let i = 0;
    let depth = 0;
    const isOp = (...ops) => tokens[i]?.kind === 'op' && ops.includes(tokens[i].value);
    const need = (op) => {
      if (!isOp(op)) throw new Error(tokens[i] ? t('"{0}" is missing before "{1}".', op, tokens[i].value) : t('"{0}" is missing at the end.', op));
      i += 1;
    };

    const level = (n) => {
      if (n === LEVELS.length) return sign();
      level(n + 1);
      while (isOp(...LEVELS[n])) {
        const op = tokens[i++].value;
        level(n + 1);
        steps.push(op);
      }
      return undefined;
    };
    const sign = () => {
      if (isOp('-', 'not', '+')) {
        const op = tokens[i++].value;
        if (op === 'not') level(2); // "not a < b" is about the comparison
        else sign();
        if (op !== '+') steps.push(op === '-' ? 'neg' : 'not');
        return;
      }
      atom();
      if (isOp('^')) {
        i += 1;
        sign();
        steps.push('^');
      }
    };
    const inside = (work) => {
      depth += 1;
      if (depth > 30) throw new Error(t('This formula is too long.'));
      need('(');
      work();
      need(')');
      depth -= 1;
    };
    const atom = () => {
      const token = tokens[i];
      if (!token) throw new Error(t('Something is missing at the end.'));
      if (token.kind === 'number') {
        i += 1;
        steps.push(token.value);
      } else if (isOp('(')) inside(() => level(0));
      else if (token.kind === 'op') throw new Error(t('Something is missing before "{0}".', token.value));
      else if (Object.hasOwn(FUNCTIONS, token.value)) {
        i += 1;
        inside(() => {
          for (let n = 0; n < FUNCTIONS[token.value]; n++) {
            if (n) need(',');
            level(0);
          }
        });
        steps.push(token.value);
      } else if (Object.hasOwn(READINGS, token.value)) {
        const { more, live: needsLive } = READINGS[token.value];
        if (needsLive && !live) throw new Error(t('{0}() only works in the "Live control" block.', token.value));
        i += 1;
        let name;
        inside(() => {
          name = tokens[i]?.kind === 'name' ? tokens[i++].value : '';
          if (!readings.includes(name)) throw new Error(t('{0}() needs the name of something read from the screen.', token.value));
          names.add(name);
          for (let n = 0; n < more; n++) {
            need(',');
            level(0);
          }
        });
        steps.push(`@${token.value} ${name}`);
      } else {
        i += 1;
        if (!BUILT_IN.includes(token.value)) {
          if (known && !known.includes(token.value)) throw new Error(t('There is no value called "{0}".', token.value));
          names.add(token.value);
        }
        steps.push(`$${token.value}`);
      }
    };

    level(0);
    if (i < tokens.length) throw new Error(t('"{0}" does not fit here.', tokens[i].value));
    return { ok: true, error: null, steps, names: [...names] };
  } catch (err) {
    return { ok: false, error: err.message, steps: [], names: [] };
  }
}

const bool = (v) => (v ? 1 : 0);
const DO = {
  '+': (a, b) => a + b, '-': (a, b) => a - b, '*': (a, b) => a * b, '/': (a, b) => a / b, '%': (a, b) => a - b * Math.floor(a / b), '^': (a, b) => a ** b,
  '<': (a, b) => bool(a < b), '<=': (a, b) => bool(a <= b), '>': (a, b) => bool(a > b), '>=': (a, b) => bool(a >= b),
  '=': (a, b) => bool(Math.abs(a - b) < 1e-9), '!=': (a, b) => bool(Math.abs(a - b) >= 1e-9),
  and: (a, b) => bool(a && b), or: (a, b) => bool(a || b), not: (a) => bool(!a), neg: (a) => -a,
  min: Math.min, max: Math.max, abs: Math.abs, round: Math.round, floor: Math.floor, ceil: Math.ceil,
  clamp: (v, low, high) => Math.max(low, Math.min(high, v)), if: (a, b, c) => (a ? b : c)
};

/** A result without meaning, such as a division by 0, counts as 0 */
export function evaluate(steps, { value, about = () => 0, random = Math.random }) {
  const stack = [];
  const push = (v) => stack.push(Number.isFinite(v) ? v : 0);
  for (const step of steps) {
    if (typeof step === 'number') push(step);
    else if (step[0] === '$') push(value(step.slice(1)));
    else if (step[0] === '@') {
      const [what, name] = step.slice(1).split(' ');
      push(about(what, name, ...stack.splice(stack.length - READINGS[what].more)));
    } else if (step === 'random') {
      const [a, b] = stack.splice(-2);
      push(a + random() * (b - a));
    } else {
      const count = DO[step].length;
      push(DO[step](...stack.splice(-count)));
    }
  }
  return stack[0] ?? 0;
}

/** Writes another name everywhere a formula uses this one */
export const renameIn = (text, from, to) => text.replace(/[\p{L}_][\p{L}\p{M}\p{N}_]*/gu, (word) => (word === from ? to : word));

const SIMPLE = /^\s*([\p{L}_][\p{L}\p{M}\p{N}_]*)\s*(<=|>=|!=|<|>|=)\s*(-?\d+(?:\.\d+)?)\s*$/u;
/** { name, op, number } of a formula that only compares one value with a number, or null */
export function asComparison(text) {
  const m = SIMPLE.exec(text);
  return m && !(isReserved(m[1]) && !BUILT_IN.includes(m[1])) ? { name: m[1], op: m[2], number: Number(m[3]) } : null;
}

/** As short as possible on the screen: 3, 41.7 or 0.018 */
export const showValue = (v) => String(Math.abs(v) >= 100 ? Math.round(v) : Number(v.toPrecision(3)));
