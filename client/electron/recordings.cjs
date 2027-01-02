// Recordings of runs: pictures of the window and everything that was read and done, in one folder each.
// They stay on this PC. The oldest ones are deleted when there are too many.
const fs = require('fs');
const path = require('path');

const ID = /^\d{8}-\d{6}(-\d+)?$/;
const PICTURE = /^\d{8}\.jpg$/;
const MAX_RECORDINGS = 20;
const MAX_TOTAL_BYTES = 1e9;
const MAX_BYTES_EACH = 250e6;
const MAX_LINES = 40000;
const AI_EVERY_S = 0.2; // an AI only has the pictures to find out what happened, and its runs are short

const two = (n) => String(n).padStart(2, '0');
const stamp = (d) => `${d.getFullYear()}${two(d.getMonth() + 1)}${two(d.getDate())}-${two(d.getHours())}${two(d.getMinutes())}${two(d.getSeconds())}`;

function createRecordings({ dir, ask }) {
  let current = null; // { id, folder, meta, startedAt, events }
  fs.mkdirSync(dir, { recursive: true });

  // Ids come from the page and from the AI, so nothing else is ever turned into a path
  const folderOf = (id) => {
    if (typeof id !== 'string' || !ID.test(id)) throw new Error('Unknown recording');
    const folder = path.join(dir, id);
    if (!fs.existsSync(path.join(folder, 'meta.json'))) throw new Error('Unknown recording');
    return folder;
  };
  const readMeta = (folder) => { try { return JSON.parse(fs.readFileSync(path.join(folder, 'meta.json'), 'utf8')); } catch (e) { return null; } };
  const writeMeta = ({ folder, meta }) => fs.writeFileSync(path.join(folder, 'meta.json'), JSON.stringify(meta));
  const sizeOf = (folder) => fs.readdirSync(folder).reduce((sum, name) => sum + fs.statSync(path.join(folder, name)).size, 0);
  const linesOf = (file) => {
    if (!fs.existsSync(file)) return [];
    return fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).slice(0, MAX_LINES).map((l) => { try { return JSON.parse(l); } catch (e) { return null; } }).filter(Boolean);
  };
  const ids = () => fs.readdirSync(dir).filter((name) => ID.test(name)).sort().reverse();

  function clean() {
    let total = 0;
    ids().forEach((id, i) => {
      if (id === current?.id) return;
      const folder = path.join(dir, id);
      const meta = readMeta(folder);
      const bytes = meta?.bytes ?? sizeOf(folder);
      total += bytes;
      if (meta?.isKept || (i < MAX_RECORDINGS && total <= MAX_TOTAL_BYTES)) return;
      fs.rmSync(folder, { recursive: true, force: true });
      total -= bytes;
    });
  }

  return {
    folderOf,
    picturesOf: (id) => fs.readdirSync(folderOf(id)).filter((name) => PICTURE.test(name)).sort(),

    async start(target, { flow, mode, by = 'user' }) {
      if (current) await this.stop({});
      const now = new Date();
      let id = stamp(now);
      for (let n = 2; fs.existsSync(path.join(dir, id)); n++) id = `${stamp(now)}-${n}`;
      const folder = path.join(dir, id);
      fs.mkdirSync(folder);
      try {
        const { startedAt } = await ask('rec-start', { ...target, folder, maxBytes: MAX_BYTES_EACH, ...(by === 'ai' ? { every: AI_EVERY_S } : {}) });
        current = { id, folder, startedAt, events: fs.createWriteStream(path.join(folder, 'events.jsonl')), meta: { id, startedAt, endedAt: null, mode, by, name: String(flow?.name || ''), process: target.process, flow } };
        writeMeta(current);
      } catch (err) {
        fs.rmSync(folder, { recursive: true, force: true });
        throw err;
      }
      return { id };
    },

    /** Something that the flow did or calculated */
    event(entry) {
      if (!current || !entry || typeof entry !== 'object') return false;
      current.events.write(`${JSON.stringify({ t: Math.max(0, Date.now() - current.startedAt), ...entry })}\n`);
      return true;
    },

    async stop({ result = '', isOk = true }) {
      const mine = current;
      if (!mine) return null;
      current = null;
      const { pictures = 0, dpi = 96 } = await ask('rec-stop').catch(() => ({}));
      await new Promise((resolve) => mine.events.end(resolve));
      Object.assign(mine.meta, { endedAt: Date.now(), result: String(result).slice(0, 300), isOk: !!isOk, pictures, dpi });
      mine.meta.bytes = sizeOf(mine.folder);
      writeMeta(mine);
      clean();
      return { id: mine.id };
    },

    /** Newest first, without the flow that ran */
    list: () => ids().map((id) => readMeta(path.join(dir, id))).filter(Boolean).map(({ flow, ...meta }) => ({ ...meta, flowId: flow?.id || null, isRunning: meta.id === current?.id })),

    /** Everything but the pictures themselves: { meta, pictures: [ms], values: [{ t, v, seen, held }], events } */
    get(id) {
      const folder = folderOf(id);
      const notes = linesOf(path.join(folder, 'values.jsonl'));
      const events = [...linesOf(path.join(folder, 'events.jsonl')), ...notes.filter((l) => l.kind).map(({ t, kind, text }) => ({ t, type: kind, text }))].sort((a, b) => a.t - b.t);
      return { meta: readMeta(folder), pictures: this.picturesOf(id).map((name) => parseInt(name, 10)), values: notes.filter((l) => l.v), events };
    },

    pictureFile(id, ms) {
      const file = path.join(folderOf(id), `${String(Math.round(Number(ms))).padStart(8, '0')}.jpg`);
      if (!PICTURE.test(path.basename(file)) || !fs.existsSync(file)) throw new Error('Unknown picture');
      return file;
    },

    keep(id, isKept) {
      const folder = folderOf(id);
      writeMeta({ folder, meta: { ...readMeta(folder), isKept: !!isKept } });
      return true;
    },

    remove(id) {
      if (id === current?.id) throw new Error('Still recording');
      fs.rmSync(folderOf(id), { recursive: true, force: true });
      return true;
    },

    get isOn() { return !!current; }
  };
}

module.exports = { createRecordings };
