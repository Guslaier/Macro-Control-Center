import { useCallback, useEffect, useRef, useState } from 'react';
import { flowStorage } from '../services/flowStorage.js';
import { picturesOf, toQuery } from '../services/flowModel.js';
import { t } from '../services/language.js';

const SAVE_DELAY_MS = 400;
const HISTORY_LIMIT = 100;
const COALESCE_MS = 800; // quick edits of one field undo together
const EMPTY_HISTORY = () => ({ past: [], future: [], group: null, at: 0 });

/** All flows, which one is open, and undo for it. Every change is saved by itself. */
export function useFlows() {
  const [initial] = useState(() => flowStorage.load());
  const [flows, setFlows] = useState(initial.flows);
  const [activeId, setActiveId] = useState(() => {
    const saved = flowStorage.getActiveId();
    return initial.flows.some((f) => f.id === saved) ? saved : initial.flows[0].id;
  });
  const flowsRef = useRef(flows); // always current, also inside one event
  const history = useRef(EMPTY_HISTORY());
  const timer = useRef(null);
  const flow = flows.find((f) => f.id === activeId) || flows[0];
  const activeRef = useRef(flow.id);
  activeRef.current = flow.id;

  const flush = useCallback(() => {
    if (!timer.current) return;
    clearTimeout(timer.current);
    timer.current = null;
    flowStorage.save(flowsRef.current);
  }, []);

  useEffect(() => {
    // Pictures that were captured and then removed from their flow. Only now, because undo needs them.
    if (initial.isReadable) window.electronAPI?.flow.cleanPictures(initial.flows.flatMap(picturesOf));
    window.addEventListener('beforeunload', flush);
    return () => {
      window.removeEventListener('beforeunload', flush);
      flush();
    };
  }, []);

  const change = (next) => {
    flowsRef.current = next;
    setFlows(next);
    clearTimeout(timer.current);
    timer.current = setTimeout(flush, SAVE_DELAY_MS);
  };
  const current = (id = activeRef.current) => flowsRef.current.find((f) => f.id === id);
  const replace = (next) => change(flowsRef.current.map((f) => (f.id === next.id ? next : f)));

  /** edit(fields or (flow) => flow, group). Edits of the same group shortly after each other undo as one. */
  const edit = useCallback((update, group = null) => {
    const before = current();
    const after = typeof update === 'function' ? update(before) : { ...before, ...update };
    if (after === before) return;
    const h = history.current;
    const now = Date.now();
    if (!(group && group === h.group && now - h.at < COALESCE_MS)) h.past = [...h.past.slice(-HISTORY_LIMIT + 1), before];
    Object.assign(h, { future: [], group, at: now });
    replace(after);
  }, []);

  const step = (from, to) => {
    const h = history.current;
    if (h[from].length === 0) return;
    const next = h[from].at(-1);
    h[from] = h[from].slice(0, -1);
    h[to] = [...h[to], current()];
    h.group = null;
    replace(next);
  };

  const select = (id) => {
    history.current = EMPTY_HISTORY();
    setActiveId(id);
    flowStorage.setActiveId(id);
  };
  const add = (added) => {
    change([...flowsRef.current, ...added]);
    select(added[0].id);
  };

  return {
    flows,
    flow,
    edit,
    flush,
    select,
    latest: current,
    toRules: (block) => toQuery(flow, block).rules,
    undo: () => step('past', 'future'),
    redo: () => step('future', 'past'),
    canUndo: history.current.past.length > 0,
    canRedo: history.current.future.length > 0,
    /** Saves a flow without opening it: in place of the one with `id`, or as a new one */
    put: (saved, id = null) => {
      const isThere = id && current(id);
      const flow = isThere ? { ...saved, id } : flowStorage.create(flowsRef.current, saved);
      if (isThere && id === activeRef.current) {
        const h = history.current;
        Object.assign(h, { past: [...h.past.slice(-HISTORY_LIMIT + 1), current(id)], future: [], group: null });
      }
      change(isThere ? flowsRef.current.map((f) => (f.id === id ? flow : f)) : [...flowsRef.current, flow]);
      return flow;
    },
    create: () => add([flowStorage.create(flowsRef.current)]),
    duplicate: () => add([flowStorage.create(flowsRef.current, { ...current(), name: t('{0} (Copy)', current().name) })]),
    remove: (id) => {
      const rest = flowsRef.current.filter((f) => f.id !== id);
      const next = rest.length ? rest : [flowStorage.create([], { name: 'Flow 1' })];
      change(next);
      select(next[0].id);
    },
    /** Adds the flows of a file. Resolves to how many there were. */
    importFrom: async (data, macroIds) => {
      const added = await flowStorage.unpack(data, flowsRef.current, macroIds);
      if (added.length) add(added);
      return added.length;
    }
  };
}
