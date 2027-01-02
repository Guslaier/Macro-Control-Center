// Keeps what a run looked like: small jpg files, named by the milliseconds since the start, and
// values.jsonl with everything that was read. Part of ScreenFinder.exe. recordings.cjs owns the folder.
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
    const long Quality = 82;

    class Item { public string File; public Bitmap Picture; }

    static readonly object gate = new object();
    static readonly Camera camera = new Camera();
    static readonly Queue<Item> waiting = new Queue<Item>();
    static readonly ImageCodecInfo jpg = ImageCodecInfo.GetImageEncoders().First(c => c.FormatID == ImageFormat.Jpeg.Guid);
    static readonly JavaScriptSerializer json = new JavaScriptSerializer();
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
        lines = new StreamWriter(Path.Combine(folder, "values.jsonl"), false, new UTF8Encoding(false));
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
        lock (gate) { if (lines != null) lines.Dispose(); lines = null; }
        return new { pictures = count, bytes, dpi };
    }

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
        string name = Math.Max(0, Ms(shot.At)).ToString("D8");
        lock (gate) { waiting.Enqueue(new Item { File = Path.Combine(folder, name + ".jpg"), Picture = copy }); Monitor.PulseAll(gate); }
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
            }
            try {
                item.Picture.Save(item.File, jpg, how);
                bytes += new FileInfo(item.File).Length;
                count++;
            } catch (Exception) { bytes = long.MaxValue; } // the disk is full: no more pictures, the run goes on
            item.Picture.Dispose();
        }
    }

    static void Line(object o) {
        lock (gate) {
            if (!isOn || lines == null) return;
            try { lines.Write(json.Serialize(o) + "\n"); } catch (IOException) { }
        }
    }
    static int Ms(double at) { return (int)Math.Round((at - startedAt) * 1000); }

    public static void Values(double at, IEnumerable<Sensor> sensors, IEnumerable<int> held) {
        if (!isOn) return;
        Line(new { t = Ms(at), v = sensors.ToDictionary(s => s.Name, s => s.Value == null ? (double?)null : Math.Round(s.Value.Value, 2)), seen = sensors.Where(s => s.Seen).Select(s => s.Name).ToArray(), held = held == null ? null : held.ToArray() });
    }
    public static void Note(string kind, string text) { if (isOn) Line(new { t = Ms(Clock.Now), kind, text }); }
}
