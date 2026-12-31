import { storage } from './storage.js';
import { newId } from './macroModel.js';
import { macrosOf, normalizeFlow, picturesOf, walk } from './flowModel.js';
import { t } from './language.js';

const STORAGE_KEY = 'macro_control_flows_v1';
const ACTIVE_KEY = 'macro_control_active_flow_v1';

const uniqueName = (name, flows) => {
  const taken = new Set(flows.map((f) => f.name));
  if (!taken.has(name)) return name;
  let n = 2;
  while (taken.has(`${name} ${n}`)) n += 1;
  return `${name} ${n}`;
};

export const flowStorage = {
  /** `isReadable` is false when the saved flows were damaged. Then no picture may be deleted. */
  load() {
    const saved = storage.getItem(STORAGE_KEY);
    if (saved) {
      try {
        const list = JSON.parse(saved);
        if (!Array.isArray(list)) throw new Error('not a list');
        const flows = list.filter((f) => f && typeof f === 'object').map(normalizeFlow);
        if (flows.length > 0) return { flows, isReadable: true };
      } catch (e) {
        console.error('Failed to load flows:', e);
        storage.setItem(`${STORAGE_KEY}_unreadable`, saved); // put aside instead of overwriting it
        return { flows: [normalizeFlow({ name: 'Flow 1' })], isReadable: false };
      }
    }
    const isReadable = !storage.getItem(`${STORAGE_KEY}_unreadable`);
    return { flows: [normalizeFlow({ name: 'Flow 1' })], isReadable };
  },
  save(flows) { storage.setJson(STORAGE_KEY, flows); },

  getActiveId: () => storage.getItem(ACTIVE_KEY),
  setActiveId: (id) => storage.setItem(ACTIVE_KEY, id),
  onChange: (callback) => storage.onChange(STORAGE_KEY, callback),

  create: (flows, fields = {}) => normalizeFlow({ ...fields, id: newId('flow'), name: uniqueName(fields.name || t('New flow'), flows) }),

  /** What goes into a file next to the macros: the flows, and the pictures they use */
  async pack(flows) {
    const ids = [...new Set(flows.flatMap(picturesOf))];
    const answer = ids.length ? await window.electronAPI.flow.exportPictures(ids) : { ok: true, result: {} };
    if (!answer.ok) throw new Error(answer.error);
    return { flows, pictures: answer.result };
  },

  /** Adds the flows of a file. `macroIds` maps macro ids in the file to the ids they got here. */
  async unpack(data, flows, macroIds = {}) {
    const incoming = (Array.isArray(data?.flows) ? data.flows : []).filter((f) => f && typeof f === 'object' && Array.isArray(f.blocks));
    if (incoming.length === 0) return [];
    if (data.pictures && Object.keys(data.pictures).length) {
      const answer = await window.electronAPI.flow.importPictures(data.pictures);
      if (!answer.ok) throw new Error(answer.error);
    }
    const added = [];
    for (const raw of incoming) {
      const flow = this.create([...flows, ...added], raw);
      walk(flow, (b) => { if (b.type === 'MACRO') b.macroId = macroIds[b.macroId] || b.macroId; });
      added.push(flow);
    }
    return added;
  },

  macrosOf
};
