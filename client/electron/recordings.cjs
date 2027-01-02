// Recordings of runs: pictures of the window and everything that was read and done, in one folder each.
// A clip is only the last half minute of a run, saved when something went wrong. Until then it is in memory.
// They stay on this PC. The oldest ones are deleted when there are too many.
const fs = require('fs');
const path = require('path');

const ID = /^\d{8}-\d{6}(-\d+)?$/;
const PICTURE = /^\d{8}\.jpg$/;
const MAX_RECORDINGS = 20;
const MAX_TOTAL_BYTES = 1e9;
const MAX_BYTES_EACH = 250e6;
const MAX_LINES = 40000;
const MAX_CLIPS = 20;
const MAX_CLIPS_BYTES = 400e6;
const LOOK_BACK_S = 30;
const LOOK_BACK_EVERY_S = 0.25;
const CLIP_GAP_MS = 5000; // what goes wrong again right away is in the last clip too
const AI_EVERY_S = 0.2; // an AI only has the pictures to find out what happened, and its runs are short

const two = (n) => String(n).padStart(2, '0');
const stamp = (d) => `${d.getFullYear()}${two(d.getMonth() + 1)}${two(d.getDate())}-${two(d.getHours())}${two(d.getMinutes())}${two(d.getSeconds())}`;

function createRecordings({ dir, ask }) {
  let current = null; // { id, folder, meta, startedAt, events }, without an id while only the last seconds are kept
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

  /** Whole runs and clips have a limit of their own, so that many clips never push out a run */
  function clean() {
    const sum = { run: { count: 0, bytes: 0 }, clip: { count: 0, bytes: 0 } };
    for (const id of ids()) {
      const folder = path.join(dir, id);
      const meta = readMeta(folder);
      const isClip = meta?.kind === 'clip';
      const so = sum[isClip ? 'clip' : 'run'];
      so.count += 1;
      if (id === current?.id) continue;
      const bytes = meta?.bytes ?? sizeOf(folder);
      so.bytes += bytes;
      if (meta?.isKept || (so.count <= (isClip ? MAX_CLIPS : MAX_RECORDINGS) && so.bytes <= (isClip ? MAX_CLIPS_BYTES : MAX_TOTAL_BYTES))) continue;
      fs.rmSync(folder, { recursive: true, force: true });
      so.bytes -= bytes;
    }
  }

  function newFolder() {
    const now = new Date();
    let id = stamp(now);
    for (let n = 2; fs.existsSync(path.join(dir, id)); n++) id = `${stamp(now)}-${n}`;
    const folder = path.join(dir, id);
    fs.mkdirSync(folder);
    return { id, folder };
  }

  return {
    folderOf,
    picturesOf: (id) => fs.readdirSync(folderOf(id)).filter((name) => PICTURE.test(name)).sort(),

    /** `isLookBack`: nothing is written until clip() is called. Then there is no id. */
    async start(target, { flow, mode, by = 'user', isLookBack = false }) {
      if (current) await this.stop({});
      const about = { mode, by, name: String(flow?.name || ''), process: target.process, flow };
      if (isLookBack) {
        const { startedAt } = await ask('rec-start', { ...target, keep: LOOK_BACK_S, every: LOOK_BACK_EVERY_S, maxBytes: Number.MAX_SAFE_INTEGER });
        current = { id: null, startedAt, last: [], about, clip: null };
        return { id: null };
      }
      const { id, folder } = newFolder();
      try {
        const { startedAt } = await ask('rec-start', { ...target, folder, maxBytes: MAX_BYTES_EACH, ...(by === 'ai' ? { every: AI_EVERY_S } : {}) });
        current = { id, folder, startedAt, events: fs.createWriteStream(path.join(folder, 'events.jsonl')), meta: { id, startedAt, endedAt: null, ...about } };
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
      const line = { t: Math.max(0, Date.now() - current.startedAt), ...entry };
      if (current.id) current.events.write(`${JSON.stringify(line)}\n`);
      else {
        current.last.push(line);
        while (current.last[0].t < line.t - LOOK_BACK_S * 1000) current.last.shift();
      }
      return true;
    },

    /** Saves the last seconds: { id, isNew }. A run that is recorded anyway only gets a mark at this moment. */
    async clip({ why = '' }) {
      const mine = current;
      if (!mine) return null;
      const text = String(why).slice(0, 200);
      if (mine.id) {
        this.event({ type: 'mark', text });
        return { id: mine.id, isNew: false };
      }
      if (mine.clip && Date.now() - mine.clip.at < CLIP_GAP_MS) return { id: await mine.clip.id, isNew: false };
      const save = async () => {
        const { id, folder } = newFolder();
        try {
          const { from, ms, pictures, dpi } = await ask('rec-clip', { folder, seconds: LOOK_BACK_S });
          fs.writeFileSync(path.join(folder, 'events.jsonl'), [...mine.last.filter((e) => e.t >= from), { t: from + ms, type: 'mark', text }].map((e) => `${JSON.stringify({ ...e, t: e.t - from })}\n`).join(''));
          const startedAt = Math.round(mine.startedAt + from);
          writeMeta({ folder, meta: { id, kind: 'clip', startedAt, endedAt: startedAt + ms, ...mine.about, result: text, isOk: true, pictures, dpi, bytes: sizeOf(folder) } });
        } catch (err) {
          fs.rmSync(folder, { recursive: true, force: true });
          throw err;
        }
        clean();
        return id;
      };
      mine.clip = { at: Date.now(), id: save() };
      return { id: await mine.clip.id, isNew: true };
    },

    async stop({ result = '', isOk = true }) {
      const mine = current;
      if (!mine) return null;
      current = null;
      await mine.clip?.id.catch(() => {});
      const { pictures = 0, dpi = 96 } = await ask('rec-stop').catch(() => ({}));
      if (!mine.id) return null;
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
