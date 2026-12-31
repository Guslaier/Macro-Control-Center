// What F6 and Start run: one macro or one flow. Chosen on the Run page and kept for the next start.
// The chosen macro is kept by profileStorage. Here is the chosen flow, or '' while a macro is chosen.
import { storage } from './storage.js';

const STORAGE_KEY = 'macro_control_run_flow_v1';

export const runTarget = {
  getFlowId: () => storage.getItem(STORAGE_KEY) || null,
  setFlowId: (id) => storage.setItem(STORAGE_KEY, id || ''),
  onChange: (callback) => storage.onChange(STORAGE_KEY, callback),

  /** The first time nothing is chosen yet: the macro as before, unless only the flow has something to run */
  load(profile, flow) {
    if (storage.getItem(STORAGE_KEY) === null) this.setFlowId(profile.steps.length === 0 && flow.blocks.length > 0 ? flow.id : '');
    return this.getFlowId();
  }
};
