import { storage } from './storage.js';
import { newId, normalizeProfile } from './macroModel.js';
import { t } from './language.js';

const STORAGE_KEY = 'macro_control_center_profiles_v2';
const ACTIVE_PROFILE_KEY = 'macro_control_center_active_id_v2';
const LEGACY_DEMO_IDS = ['prof_mmo_burst', 'prof_anti_detect_farm'];
export const BACKUP_TYPE = 'macro-control-center-backup';

const createDefaultProfile = () => normalizeProfile({ id: 'prof_custom_1', name: 'Profile 1', steps: [] });

const uniqueName = (name, profiles) => {
  const taken = new Set(profiles.map((p) => p.name));
  if (!taken.has(name)) return name;
  let n = 2;
  while (taken.has(`${name} ${n}`)) n += 1;
  return `${name} ${n}`;
};

export function downloadJson(data, fileName) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
  const a = document.createElement('a');
  a.href = url;
  // Windows does not allow these characters in file names
  a.download = `${fileName.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '').trim().replace(/\s+/g, '_') || 'macro'}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

export const profileStorage = {
  getProfiles() {
    const text = storage.getItem(STORAGE_KEY);
    if (text) {
      try {
        const saved = JSON.parse(text);
        if (!Array.isArray(saved)) throw new Error('not a list');
        const profiles = saved
          .filter((p) => p && typeof p === 'object' && !LEGACY_DEMO_IDS.includes(p.id))
          .map(normalizeProfile);
        if (profiles.length > 0) return profiles;
      } catch (e) {
        console.error('Failed to load profiles:', e);
        // Put the unreadable data aside instead of overwriting it
        storage.setItem(`${STORAGE_KEY}_unreadable`, text);
      }
    }
    const initial = [createDefaultProfile()];
    this.saveProfiles(initial);
    return initial;
  },

  saveProfiles(profiles) {
    storage.setJson(STORAGE_KEY, profiles);
  },

  getActiveProfileId() {
    const profiles = this.getProfiles();
    const id = storage.getItem(ACTIVE_PROFILE_KEY);
    return profiles.some((p) => p.id === id) ? id : profiles[0].id;
  },

  setActiveProfileId(id) {
    storage.setItem(ACTIVE_PROFILE_KEY, id);
  },

  // Tells the HUD when the main window saves or switches profiles
  onChange(callback) {
    const unsubs = [STORAGE_KEY, ACTIVE_PROFILE_KEY].map((key) => storage.onChange(key, callback));
    return () => unsubs.forEach((unsub) => unsub());
  },

  createProfile(name = 'New Macro Profile') {
    const profiles = this.getProfiles();
    const created = normalizeProfile({ id: newId('prof'), name: uniqueName(name, profiles), steps: [] });
    this.saveProfiles([...profiles, created]);
    return created;
  },

  duplicateProfile(id) {
    const profiles = this.getProfiles();
    const source = profiles.find((p) => p.id === id);
    if (!source) return null;
    const copy = normalizeProfile({ ...source, id: newId('prof'), name: uniqueName(t('{0} (Copy)', source.name), profiles) });
    this.saveProfiles([...profiles, copy]);
    return copy;
  },

  updateProfile(updated) {
    const clean = normalizeProfile(updated);
    this.saveProfiles(this.getProfiles().map((p) => (p.id === clean.id ? clean : p)));
    return clean;
  },

  deleteProfile(id) {
    let profiles = this.getProfiles().filter((p) => p.id !== id);
    if (profiles.length === 0) profiles = [createDefaultProfile()];
    this.saveProfiles(profiles);
    return profiles;
  },

  exportToJson(profile) {
    downloadJson(profile, profile.name);
  },

  /** `extra` is what else belongs in the backup: flows and their pictures */
  exportAll(extra = {}) {
    const profiles = this.getProfiles();
    downloadJson({ type: BACKUP_TYPE, version: 1, savedAt: new Date().toISOString(), profiles, ...extra },
      `macro-backup-${new Date().toISOString().slice(0, 10)}`);
    return profiles.length;
  },

  // Accepts one exported macro or a full backup. Always adds, never replaces what is there.
  // Each returned macro also says which id it had in the file (importedFrom).
  importFromJson(jsonString) {
    let parsed;
    try {
      parsed = JSON.parse(String(jsonString).replace(/^\uFEFF/, ''));
    } catch (e) {
      throw new Error(t('This file is not valid JSON.'));
    }
    const incoming = parsed?.type === BACKUP_TYPE ? parsed.profiles : [parsed];
    const valid = (Array.isArray(incoming) ? incoming : [])
      .filter((p) => p && typeof p === 'object' && typeof p.name === 'string' && Array.isArray(p.steps));
    if (valid.length === 0) {
      if (Array.isArray(parsed?.flows) && parsed.flows.length > 0) return []; // a file with only flows
      throw new Error(t('No macros found in this file.'));
    }

    const profiles = this.getProfiles();
    const imported = [];
    for (const raw of valid) {
      const clean = normalizeProfile({ ...raw, id: newId('prof') });
      clean.name = uniqueName(clean.name, [...profiles, ...imported]);
      imported.push(clean);
    }
    this.saveProfiles([...profiles, ...imported]);
    return imported.map((p, i) => ({ ...p, importedFrom: valid[i].id }));
  }
};
