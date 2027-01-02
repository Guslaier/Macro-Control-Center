// Keeps what a run looked like: small jpg files, named by the milliseconds since the start, and
// values.jsonl with everything that was read. Part of ScreenFinder.exe. recordings.cjs owns the folder.
// With "keep" nothing is written at first: only the last seconds stay in memory, until Clip() saves them.
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Imaging;
using System.IO;
using System.Linq;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;

static class Recorder {
    const double SlowEvery = 0.5, LiveEvery = 0.2; // seconds between two pictures
    const int MaxWaiting = 6;
    const long Quality = 82, MaxKeptBytes = 120000000;

    class Item { public int Ms; public Bitmap Picture; }
    class Kept { public int Ms; public byte[] Jpg; }
    class Noted { public int Ms; public Dictionary<string, object> Fields; }

    static readonly object gate = new object();
    static readonly Camera camera = new Camera();
    static readonly Queue<Item> waiting = new Queue<Item>();
    static readonly ImageCodecInfo jpg = ImageCodecInfo.GetImageEncoders().First(c => c.FormatID == ImageFormat.Jpeg.Guid);
    static readonly JavaScriptSerializer json = new JavaScriptSerializer();
    static readonly LinkedList<Kept> kept = new LinkedList<Kept>();
    static readonly LinkedList<Noted> keptLines = new LinkedList<Noted>();
    static int keepMs; // 0: all of it goes to the folder
    static bool isWriting;
    static string folder;
    static StreamWriter lines;
    static double startedAt, pictureAt, slowEvery = SlowEvery;
    static long bytes, maxBytes;
    static int count, sameCount, dpi;
    static long lastSum;
    static volatile bool isOn;
    static Thread writer, looker;

    public static object Start(Dictionary<string, object> q) {
        Stop();
        folder = Ask.Str(q, "folder");
        maxBytes = (long)Ask.Num(q, "maxBytes", 250e6);
        slowEvery = Math.Max(LiveEvery, Ask.Num(q, "every", SlowEvery));
        keepMs = (int)(Ask.Num(q, "keep", 0) * 1000);
        kept.Clear();
        keptLines.Clear();
        lines = keepMs > 0 ? null : LinesIn(folder);
        startedAt = Clock.Now;
        pictureAt = -99;
        bytes = count = sameCount = 0;
        lastSum = -1;
        isOn = true;
        writer = new Thread(Write) { IsBackground = true, Priority = ThreadPriority.BelowNormal };
        writer.Start();
        Target target = new Target(q, camera);
        looker = new Thread(() => Look(target)) { IsBackground = true, Priority = ThreadPriority.BelowNormal };
        looker.Start();
        return new { startedAt = Math.Round(Clock.Wall(startedAt)) };
    }

    public static object Stop() {
        if (!isOn) return new { pictures = count, bytes, dpi };
        isOn = false;
        looker.Join(3000);
        lock (gate) Monitor.PulseAll(gate);
        writer.Join(5000);
        lock (gate) { if (lines != null) lines.Dispose(); lines = null; kept.Clear(); keptLines.Clear(); }
        return new { pictures = count, bytes, dpi };
    }

    static StreamWriter LinesIn(string folder) { return new StreamWriter(Path.Combine(folder, "values.jsonl"), false, new UTF8Encoding(false)); }

    /// <summary>Writes the last seconds that are in memory into a folder, as if they had been recorded there</summary>
    public static object Clip(Dictionary<string, object> q) {
        string to = Ask.Str(q, "folder");
        int now = Ms(Clock.Now), from = Math.Max(0, now - (int)(Ask.Num(q, "seconds", 30) * 1000));
        Kept[] pictures;
        Noted[] notes;
        lock (gate) {
            // What was seen last is still on its way
            for (int i = 0; i < 20 && isOn && (waiting.Count > 0 || isWriting); i++) Monitor.Wait(gate, 100);
            pictures = kept.Where(p => p.Ms >= from).ToArray();
            Kept before = kept.LastOrDefault(p => p.Ms < from); // what it looked like at the start
            if (before != null) pictures = new[] { before }.Concat(pictures).ToArray();
            notes = keptLines.Where(n => n.Ms >= from).ToArray();
        }
        long size = 0;
        foreach (Kept p in pictures) { File.WriteAllBytes(Path.Combine(to, Name(p.Ms - from)), p.Jpg); size += p.Jpg.Length; }
        using (StreamWriter w = LinesIn(to)) foreach (Noted n in notes) w.Write(Text(n.Ms - from, n.Fields));
        return new { from, ms = now - from, pictures = pictures.Length, bytes = size, dpi };
    }
    static string Name(int ms) { return Math.Max(0, ms).ToString("D8") + ".jpg"; }

    // While nothing else looks at the window, this does
    static void Look(Target target) {
        while (isOn) {
            Thread.Sleep(50);
            if (Clock.Now - pictureAt < slowEvery) continue;
            try { lock (Program.Looking) Offer(target.Take(Rectangle.Empty), false); } catch (Exception) { Thread.Sleep(300); } // the window is away
        }
    }

    public static bool Wants(bool isLive) { return isOn && bytes <= maxBytes && Clock.Now - pictureAt >= (isLive ? LiveEvery : slowEvery); }

    /// <summary>Takes this picture of the whole window if it is time for the next one</summary>
    public static void Offer(Shot shot, bool isLive) {
        if (!Wants(isLive) || shot.Have.Size != shot.Window) return;
        pictureAt = Clock.Now;
        dpi = shot.Dpi;
        lock (gate) if (waiting.Count >= MaxWaiting) return; // the disk is slow
        long sum = Sum(shot);
        // A window that stands still does not need the same picture over and over
        if (sum == lastSum && ++sameCount < 20) return;
        lastSum = sum;
        sameCount = 0;
        Bitmap copy;
        using (Bitmap b = shot.AsBitmap()) copy = new Bitmap(b);
        lock (gate) { waiting.Enqueue(new Item { Ms = Ms(shot.At), Picture = copy }); Monitor.PulseAll(gate); }
    }

    static unsafe long Sum(Shot s) {
        long sum = 17;
        for (int y = 0; y < s.Have.Height; y += 7) { uint* row = (uint*)(s.Bits + y * s.Stride); for (int x = y % 5; x < s.Have.Width; x += 5) sum = sum * 31 + (row[x] & 0xFFFFFF); }
        return sum;
    }

    static void Write() {
        EncoderParameters how = new EncoderParameters(1);
        how.Param[0] = new EncoderParameter(System.Drawing.Imaging.Encoder.Quality, Quality);
        while (true) {
            Item item;
            lock (gate) {
                while (waiting.Count == 0 && isOn) Monitor.Wait(gate, 200);
                if (waiting.Count == 0) return;
                item = waiting.Dequeue();
                isWriting = true;
            }
            try {
                if (keepMs > 0) Keep(item, how);
                else {
                    string file = Path.Combine(folder, Name(item.Ms));
                    item.Picture.Save(file, jpg, how);
                    bytes += new FileInfo(file).Length;
                }
                count++;
            } catch (Exception) { if (keepMs == 0) bytes = long.MaxValue; } // the disk is full: no more pictures, the run goes on
            item.Picture.Dispose();
            lock (gate) { isWriting = false; Monitor.PulseAll(gate); }
        }
    }

    static void Keep(Item item, EncoderParameters how) {
        MemoryStream to = new MemoryStream();
        item.Picture.Save(to, jpg, how);
        lock (gate) {
            kept.AddLast(new Kept { Ms = item.Ms, Jpg = to.ToArray() });
            bytes += to.Length;
            // One older than that stays, it shows how things were at the start
            while (kept.Count > 2 && (kept.First.Next.Value.Ms < item.Ms - keepMs || bytes > MaxKeptBytes)) { bytes -= kept.First.Value.Jpg.Length; kept.RemoveFirst(); }
        }
    }

    static string Text(int ms, Dictionary<string, object> fields) {
        Dictionary<string, object> all = new Dictionary<string, object> { { "t", Math.Max(0, ms) } };
        foreach (KeyValuePair<string, object> f in fields) all[f.Key] = f.Value;
        return json.Serialize(all) + "\n";
    }
    static void Line(double at, Dictionary<string, object> fields) {
        int ms = Ms(at);
        lock (gate) {
            if (!isOn) return;
            if (keepMs > 0) {
                keptLines.AddLast(new Noted { Ms = ms, Fields = fields });
                while (keptLines.First.Value.Ms < ms - keepMs) keptLines.RemoveFirst();
            } else if (lines != null) {
                try { lines.Write(Text(ms, fields)); } catch (IOException) { }
            }
        }
    }
    static int Ms(double at) { return (int)Math.Round((at - startedAt) * 1000); }

    public static void Values(double at, IEnumerable<Sensor> sensors, IEnumerable<int> held) {
        if (!isOn) return;
        Line(at, new Dictionary<string, object> {
            { "v", sensors.ToDictionary(s => s.Name, s => s.Value == null ? (double?)null : Math.Round(s.Value.Value, 2)) },
            { "seen", sensors.Where(s => s.Seen).Select(s => s.Name).ToArray() }, { "held", held == null ? null : held.ToArray() }
        });
    }
    public static void Note(string kind, string text) { if (isOn) Line(Clock.Now, new Dictionary<string, object> { { "kind", kind }, { "text", text } }); }
}
