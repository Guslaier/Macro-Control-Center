// What came out of each run of a flow: how long it took, what it counted, and why it ended.
import { storage } from './storage.js';

const KEY = 'macro_control_run_history_v1';
const MAX_RUNS = 200;

const list = () => {
  const saved = storage.getJson(KEY, []);
  return Array.isArray(saved) ? saved.filter((r) => r && typeof r === 'object' && r.startedAt) : [];
};

export const runHistory = {
  /** Newest first */
  of: (flowId) => list().filter((r) => r.flowId === flowId),
  add(run) { storage.setJson(KEY, [run, ...list()].slice(0, MAX_RUNS)); },
  clear(flowId) { storage.setJson(KEY, list().filter((r) => r.flowId !== flowId)); },
  onChange: (callback) => storage.onChange(KEY, callback)
};

/** All of these runs together: { runs, ms, counts } */
export function sumUp(runs) {
  const counts = {};
  for (const r of runs) for (const [name, n] of Object.entries(r.counts || {})) counts[name] = (counts[name] || 0) + n;
  return { runs: runs.length, ms: runs.reduce((ms, r) => ms + Math.max(0, r.endedAt - r.startedAt), 0), counts };
}
