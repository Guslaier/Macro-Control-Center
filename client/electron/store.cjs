// Small key/value store kept in one JSON file inside the app's data folder.
// Writes go to a temp file first, and the previous good copy is kept as .bak, so a crash or
// power cut in the middle of a save cannot wipe the user's macros.
const fs = require('fs');
const path = require('path');

function readJsonObject(file) {
  const data = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw new Error('Unexpected file contents');
  }
  return data;
}

function createStore(file) {
  const backupFile = `${file}.bak`;
  const tempFile = `${file}.tmp`;
  let data = {};
  let recoveredFromBackup = false;

  fs.mkdirSync(path.dirname(file), { recursive: true });

  if (fs.existsSync(file)) {
    try {
      data = readJsonObject(file);
    } catch (err) {
      console.error('[Store] Data file is unreadable, trying the backup:', err.message);
      // Keep the damaged file so nothing is lost for good
      try { fs.copyFileSync(file, `${file}.corrupt-${Date.now()}`); } catch (e) {}
      try {
        data = readJsonObject(backupFile);
        recoveredFromBackup = true;
      } catch (e) {
        data = {};
      }
    }
  } else if (fs.existsSync(backupFile)) {
    try {
      data = readJsonObject(backupFile);
      recoveredFromBackup = true;
    } catch (e) {}
  }

  let currentFileIsGood = fs.existsSync(file) && !recoveredFromBackup;

  function save() {
    fs.writeFileSync(tempFile, JSON.stringify(data, null, 2), 'utf8');
    if (currentFileIsGood) {
      try { fs.copyFileSync(file, backupFile); } catch (e) {}
    }
    fs.renameSync(tempFile, file);
    currentFileIsGood = true;
  }

  return {
    recoveredFromBackup,
    all: () => ({ ...data }),
    get: (key) => (Object.prototype.hasOwnProperty.call(data, key) ? data[key] : null),
    set(key, value) {
      if (data[key] === value) return;
      const had = Object.prototype.hasOwnProperty.call(data, key);
      const previous = data[key];
      if (value === null || value === undefined) delete data[key];
      else data[key] = value;
      try {
        save();
      } catch (err) {
        // Keep memory and disk in step, and let the caller report the failure
        if (had) data[key] = previous; else delete data[key];
        throw err;
      }
    }
  };
}

module.exports = { createStore };
