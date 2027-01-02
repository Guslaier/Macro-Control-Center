// Looks for small pictures inside one window. Started by finder.cjs.
//
// Reads one JSON request per line and answers each with one JSON line that has the same "id".
// Only the chosen window's part of the screen is ever captured, and nothing is written to disk
// except the files the app asks for. All positions are real pixels, also on scaled screens.
//
// Pictures are compared by their outlines, not their colors, so a dark theme still matches.
// "--test-frame file.png --process name" uses an image instead of the screen (for the tests).
using System;
using System.Collections;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading.Tasks;
using System.Web.Script.Serialization;

/// <summary>One number per pixel</summary>
class Map {
    public int W, H;
    public float[] D;
    public Map(int w, int h) { W = w; H = h; D = new float[w * h]; }
}

struct Spot {
    public int X, Y;
    public double Score;
}

class Match {
    public int X, Y, W, H;
    public double Score, Scale;
}

unsafe static class Vision {
    const int MaxCandidates = 40;   // windows are full of buttons that look alike when made small
    const int MinCoarseSide = 9;    // a picture is never made smaller than this for the first pass
    static readonly int[] Factors = { 9, 6, 3, 2, 1 };
    static readonly ParallelOptions Threads = new ParallelOptions {
        MaxDegreeOfParallelism = Math.Max(1, Math.Min(6, Environment.ProcessorCount / 2)) // leave room for other programs
    };

    /// <summary>An image prepared for searching</summary>
    public class Img {
        public int W, H;
        public byte[] Bgr;           // 4 bytes per pixel
        public Map Edges;
        readonly Dictionary<int, Map> small = new Dictionary<int, Map>();

        public Img(Pix p, bool isPicture) {
            W = p.W; H = p.H; Bgr = p.D;
            Edges = FindEdges();
            if (isPicture) Edges = Inner(Edges);
        }

        public Img(Bitmap b, bool isPicture) {
            W = b.Width; H = b.Height;
            Bgr = new byte[W * H * 4];
            BitmapData d = b.LockBits(new Rectangle(0, 0, W, H), ImageLockMode.ReadOnly, PixelFormat.Format32bppRgb);
            for (int y = 0; y < H; y++) Marshal.Copy(IntPtr.Add(d.Scan0, y * d.Stride), Bgr, y * W * 4, W * 4);
            b.UnlockBits(d);
            Edges = FindEdges();
            // The outermost pixels of a picture have no neighbours, so they would never match
            if (isPicture) Edges = Inner(Edges);
        }

        Map FindEdges() {
            Map gray = new Map(W, H), e = new Map(W, H);
            Parallel.For(0, H, Threads, y => {
                for (int i = y * W, end = i + W; i < end; i++)
                    gray.D[i] = 0.114f * Bgr[i * 4] + 0.587f * Bgr[i * 4 + 1] + 0.299f * Bgr[i * 4 + 2];
            });
            int w = W;
            Parallel.For(1, Math.Max(1, H - 1), Threads, y => {
                for (int i = y * w + 1, end = y * w + w - 1; i < end; i++)
                    e.D[i] = Math.Abs(gray.D[i + 1] - gray.D[i - 1]) + Math.Abs(gray.D[i + w] - gray.D[i - w]);
            });
            return e;
        }

        static Map Inner(Map a) {
            Map m = new Map(a.W - 2, a.H - 2);
            for (int y = 0; y < m.H; y++) Array.Copy(a.D, (y + 1) * a.W + 1, m.D, y * m.W, m.W);
            return m;
        }

        public Map At(int factor) {
            if (factor == 1) return Edges;
            Map m;
            if (small.TryGetValue(factor, out m)) return m;
            Map a = Edges;
            m = new Map(a.W / factor, a.H / factor);
            Map o = m;
            Parallel.For(0, o.H, Threads, y => {
                for (int x = 0; x < o.W; x++) {
                    float s = 0;
                    for (int j = 0; j < factor; j++)
                        for (int i = 0; i < factor; i++) s += a.D[(y * factor + j) * a.W + x * factor + i];
                    o.D[y * o.W + x] = s / (factor * factor);
                }
            });
            small[factor] = m;
            return m;
        }
    }

    /// <summary>A picture with its average taken out, ready to be compared</summary>
    class Pattern {
        public int W, H;
        public float[] Z;
        public double Norm;
        public Pattern(Map m) {
            W = m.W; H = m.H;
            double mean = 0;
            foreach (float v in m.D) mean += v;
            mean /= m.D.Length;
            Z = new float[m.D.Length];
            double n = 0;
            for (int i = 0; i < Z.Length; i++) { Z[i] = (float)(m.D[i] - mean); n += (double)Z[i] * Z[i]; }
            Norm = Math.Sqrt(n);
        }
    }

    public class Picture {
        public Img Image;
        public string Key;   // for remembering which size fits, see LooksOf
        public double Scale;
        readonly Dictionary<int, Pattern> patterns = new Dictionary<int, Pattern>();
        public Picture(Bitmap b) { Image = new Img(b, true); }
        public int Factor {
            get { int side = Math.Min(Image.Edges.W, Image.Edges.H); return Factors.First(f => f == 1 || side / f >= MinCoarseSide); }
        }
    
        public double Norm { get { return Get(1).Norm; } }
        Pattern Get(int f) {
            Pattern p;
            if (!patterns.TryGetValue(f, out p)) patterns[f] = p = new Pattern(Image.At(f));
            return p;
        }

        // How alike the picture and the image are at one place: 1 is identical, 0 is unrelated
        static double Compare(Map im, Pattern t, int x, int y) {
            if (x < 0 || y < 0 || x + t.W > im.W || y + t.H > im.H) return -1;
            double sum = 0, sq = 0, dot = 0;
            fixed (float* I = im.D, Z = t.Z) {
                for (int j = 0; j < t.H; j++) {
                    float* a = I + (y + j) * im.W + x;
                    float* z = Z + j * t.W;
                    float s = 0, q = 0, d = 0;
                    for (int i = 0; i < t.W; i++) { float v = a[i]; s += v; q += v * v; d += v * z[i]; }
                    sum += s; sq += q; dot += d;
                }
            }
            double spread = sq - sum * sum / t.Z.Length;
            return spread < 1 || t.Norm < 1 ? -1 : dot / (Math.Sqrt(spread) * t.Norm);
        }

        double ColorScore(Img im, int x, int y) {
            long diff = 0;
            for (int j = 0; j < Image.H; j++) {
                int a = ((y + j) * im.W + x) * 4, b = j * Image.W * 4;
                for (int i = 0; i < Image.W; i++, a += 4, b += 4)
                    diff += Math.Abs(im.Bgr[a] - Image.Bgr[b]) + Math.Abs(im.Bgr[a + 1] - Image.Bgr[b + 1]) + Math.Abs(im.Bgr[a + 2] - Image.Bgr[b + 2]);
            }
            return Math.Max(0, 1 - 4.0 * diff / (Image.W * Image.H * 3 * 255.0));
        }

        /// <summary>Best place within `reach` pixels of x,y (top left corner of the picture)</summary>
        public Spot Near(Img im, int x, int y, int reach, bool color) {
            Spot best = new Spot { X = x, Y = y, Score = -1 };
            Pattern t = Get(1);
            for (int j = y - reach; j <= y + reach; j++) {
                for (int i = x - reach; i <= x + reach; i++) {
                    if (i < 0 || j < 0 || i + Image.W > im.W || j + Image.H > im.H) continue;
                    double v = Compare(im.Edges, t, i + 1, j + 1);
                    if (v > best.Score) best = new Spot { X = i, Y = j, Score = v };
                }
            }
            if (color && best.Score > 0) best.Score = Math.Min(best.Score, ColorScore(im, best.X, best.Y));
            return best;
        }

        /// <summary>The most likely places in the whole image, best first</summary>
        public List<Spot> Search(Img im, bool color) {
            int f = Factor;
            List<Spot> spots = Scan(im.At(f), Get(f));
            // Look again around each candidate, with more and more detail
            while (f > 1) {
                int next = f == 9 ? 3 : f == 6 ? 2 : 1, step = f / next, keep = next == 1 ? 24 : MaxCandidates;
                Map level = im.At(next);
                Pattern t = Get(next);
                Spot[] from = spots.ToArray(), to = new Spot[from.Length];
                Parallel.For(0, from.Length, Threads, n => {
                    Spot best = new Spot { Score = -1 };
                    for (int y = from[n].Y * step - step; y <= from[n].Y * step + step; y++)
                        for (int x = from[n].X * step - step; x <= from[n].X * step + step; x++) {
                            double v = Compare(level, t, x, y);
                            if (v > best.Score) best = new Spot { X = x, Y = y, Score = v };
                        }
                    to[n] = best;
                });
                spots = Distinct(to, Math.Max(2, Math.Min(t.W, t.H) / 3)).Take(keep).ToList();
                f = next;
            }
            List<Spot> found = new List<Spot>();
            foreach (Spot s in spots) {
                Spot p = new Spot { X = s.X - 1, Y = s.Y - 1, Score = s.Score };
                if (p.X < 0 || p.Y < 0 || p.X + Image.W > im.W || p.Y + Image.H > im.H) continue;
                if (color) p.Score = Math.Min(p.Score, ColorScore(im, p.X, p.Y));
                found.Add(p);
            }
            return found.OrderByDescending(s => s.Score).ToList();
        }

        static List<Spot> Distinct(IEnumerable<Spot> spots, int apart) {
            List<Spot> kept = new List<Spot>();
            foreach (Spot s in spots.Where(s => s.Score > 0).OrderByDescending(s => s.Score))
                if (!kept.Any(k => Math.Abs(k.X - s.X) < apart && Math.Abs(k.Y - s.Y) < apart)) kept.Add(s);
            return kept;
        }

        static List<Spot> Scan(Map im, Pattern t) {
            List<Spot> result = new List<Spot>();
            int w = im.W - t.W + 1, h = im.H - t.H + 1;
            if (w < 1 || h < 1) return result;
            float[] scores = new float[w * h];
            Parallel.For(0, h, Threads, y => { for (int x = 0; x < w; x++) scores[y * w + x] = (float)Compare(im, t, x, y); });
            int reach = Math.Max(1, Math.Min(t.W, t.H) / 4);
            for (int n = 0; n < MaxCandidates; n++) {
                int b = 0;
                for (int i = 1; i < scores.Length; i++) if (scores[i] > scores[b]) b = i;
                if (scores[b] <= 0) break;
                int bx = b % w, by = b / w;
                result.Add(new Spot { X = bx, Y = by, Score = scores[b] });
                for (int y = Math.Max(0, by - reach); y <= Math.Min(h - 1, by + reach); y++)
                    for (int x = Math.Max(0, bx - reach); x <= Math.Min(w - 1, bx + reach); x++) scores[y * w + x] = -1;
            }
            return result;
        }
    }

    public static Bitmap Resize(Bitmap b, double scale) {
        Bitmap r = new Bitmap((int)Math.Round(b.Width * scale), (int)Math.Round(b.Height * scale), PixelFormat.Format32bppRgb);
        using (Graphics g = Graphics.FromImage(r)) using (ImageAttributes a = new ImageAttributes()) {
            g.InterpolationMode = InterpolationMode.HighQualityBicubic;
            g.PixelOffsetMode = PixelOffsetMode.HighQuality;
            a.SetWrapMode(WrapMode.TileFlipXY);
            g.DrawImage(b, new Rectangle(0, 0, r.Width, r.Height), 0, 0, b.Width, b.Height, GraphicsUnit.Pixel, a);
        }
        return r;
    }
}

/// <summary>Reading requests</summary>
static class Ask {
    public static object Get(Dictionary<string, object> q, string k) { object v; return q.TryGetValue(k, out v) ? v : null; }
    public static string Str(Dictionary<string, object> q, string k) { return Get(q, k) as string ?? ""; }
    public static double Num(Dictionary<string, object> q, string k, double other) { object v = Get(q, k); return v == null ? other : Convert.ToDouble(v, CultureInfo.InvariantCulture); }
    public static int Int(Dictionary<string, object> q, string k) { return (int)Math.Round(Num(q, k, 0)); }
    public static bool Yes(Dictionary<string, object> q, string k) { return Get(q, k) is bool && (bool)Get(q, k); }
    public static List<Dictionary<string, object>> List(Dictionary<string, object> q, string k) {
        IEnumerable a = Get(q, k) as IEnumerable;
        return a == null ? new List<Dictionary<string, object>>() : a.Cast<Dictionary<string, object>>().ToList();
    }
}

static class Program {
    /// <summary>Only one thread looks at a time. Live control and the recorder have their own.</summary>
    public static readonly object Looking = new object();
    static readonly object speaking = new object();
    static StreamWriter output;
    /// <summary>One line to the app: an answer, or something that just happened</summary>
    public static void Say(object o) { lock (speaking) try { output.WriteLine(Json.Serialize(o)); } catch (IOException) { } catch (ObjectDisposedException) { } }

    // 50% to 200% in steps small enough for a picture to still match in between
    public static readonly double[] AllSizes = Enumerable.Range(0, 25).Select(i => 0.5 * Math.Pow(4, i / 24.0)).Concat(new[] { 1, 1.25, 1.5, 1.75, 0.8, 2 / 3.0 }).ToArray();
    const double PlainNorm = 60; // below this a picture has practically no outlines

    static readonly JavaScriptSerializer Json = new JavaScriptSerializer { MaxJsonLength = 64 * 1024 * 1024 };
    static readonly Dictionary<string, Vision.Picture> Pictures = new Dictionary<string, Vision.Picture>();

    // The last window that was frozen for the user to look at
    static Bitmap frozen;
    static Rectangle frozenAt;
    static int frozenDpi;

    // Where a request looks. "" is the screen, "window" a window that may be covered, "mumu" a MuMu player.
    class View {
        public Rectangle At;
        public int Dpi;
        public Func<Rectangle, Bitmap> Capture;
        public IntPtr Window;
    }

    static View Look(Dictionary<string, object> q) {
        if (Str(q, "via") == "mumu") {
            MuMu.Open(Str(q, "root"), Int(q, "player"));
            Size size = MuMu.ScreenSize();
            return new View { At = new Rectangle(Point.Empty, size), Dpi = MuMu.Dpi(size), Capture = part => {
                Bitmap whole = MuMu.Capture();
                if (part.Location == Point.Empty && part.Size == whole.Size) return whole;
                using (whole) return whole.Clone(Rectangle.Intersect(part, new Rectangle(Point.Empty, whole.Size)), PixelFormat.Format32bppRgb);
            } };
        }
        IntPtr h = Win.Awake(Win.Behind(Str(q, "process")));
        return new View { At = Win.Whole(h), Dpi = Win.Dpi(h), Window = h, Capture = part => Win.Print(h, part) };
    }

    static bool IsHidden(Dictionary<string, object> q) { return testFrame == null && Str(q, "via") != ""; }

    // For trying out whether a program reacts: how many pixels changed
    static Vision.Img remembered;
    static object Compare(Dictionary<string, object> q) {
        View view = Look(q);
        using (Bitmap b = view.Capture(view.At)) {
            Vision.Img now = new Vision.Img(b, false);
            Vision.Img old = remembered;
            if (Yes(q, "remember")) remembered = now;
            if (old == null || old.W != now.W || old.H != now.H) return new { changed = now.W * now.H };
            int count = 0;
            for (int i = 0; i + 2 < now.Bgr.Length; i += 4) {
                if (Math.Abs(now.Bgr[i] - old.Bgr[i]) + Math.Abs(now.Bgr[i + 1] - old.Bgr[i + 1]) + Math.Abs(now.Bgr[i + 2] - old.Bgr[i + 2]) > 24) count++;
            }
            return new { changed = count };
        }
    }

    // Test mode
    public static string testFrame, testProcess, testFront;
    static Point testCursor = new Point(5, 5);
    public static int testDpi = 96, testDelay = 0;

    /// <summary>A picture of a flow, at another size if need be. Null when it would be too small then.</summary>
    public static Vision.Picture Load(string file, double scale = 1) {
        Vision.Picture p;
        string key = scale == 1 ? file : file + "@" + Math.Round(scale, 4);
        if (Pictures.TryGetValue(key, out p)) return p;
        try {
            using (MemoryStream m = new MemoryStream(File.ReadAllBytes(file))) using (Bitmap b = new Bitmap(m)) {
                if (b.Width < 8 || b.Height < 8) throw new Fail("BAD_PICTURE");
                if (scale == 1) p = new Vision.Picture(b);
                else if (Math.Min(b.Width, b.Height) * scale < 8) return null;
                else using (Bitmap sized = Vision.Resize(b, scale)) p = new Vision.Picture(sized);
            }
        } catch (Fail) { throw; } catch (Exception) { throw new Fail("BAD_PICTURE"); }
        if (Pictures.Count > 300) Pictures.Clear();
        return Pictures[key] = p;
    }

    static object Get(Dictionary<string, object> q, string k) { return Ask.Get(q, k); }
    static string Str(Dictionary<string, object> q, string k) { return Ask.Str(q, k); }
    static double Num(Dictionary<string, object> q, string k, double other) { return Ask.Num(q, k, other); }
    static int Int(Dictionary<string, object> q, string k) { return Ask.Int(q, k); }
    static bool Yes(Dictionary<string, object> q, string k) { return Ask.Yes(q, k); }
    static List<Dictionary<string, object>> List(Dictionary<string, object> q, string k) { return Ask.List(q, k); }

    // --- Values ---
    static readonly Camera still = new Camera(), eye = new Camera();
    // Kept from one look to the next, because some of them remember where something was
    static readonly Dictionary<string, Sensor> sensors = new Dictionary<string, Sensor>();

    static List<Sensor> SensorsOf(Dictionary<string, object> q) {
        return List(q, "sensors").Select(s => {
            string key = Json.Serialize(s);
            Sensor known;
            if (sensors.TryGetValue(key, out known)) return known;
            if (sensors.Count > 100) sensors.Clear();
            return sensors[key] = Sensor.From(s);
        }).ToList();
    }
    static object Box(Rectangle r) { return r.Width < 1 ? null : new { x = r.X, y = r.Y, w = r.Width, h = r.Height }; }
    static Dictionary<string, object> Answer(List<Sensor> list) {
        return list.ToDictionary(s => s.Name, s => (object)new { value = s.Value == null ? (double?)null : Math.Round(s.Value.Value, 2), seen = s.Seen, area = Box(s.Where), hit = Box(s.Hit), size = s.Size, text = s.Text });
    }

    static object Read(Dictionary<string, object> q) {
        List<Sensor> list = SensorsOf(q);
        Shot shot;
        if (Yes(q, "frozen")) {
            if (frozen == null) throw new Fail("NO_FRAME");
            shot = still.FromBitmap(frozen, frozenDpi);
        } else shot = new Target(q, eye).TakeFor(list);
        Anchor.IsHurried = Yes(q, "isHurried");
        foreach (Sensor s in list) s.Read(shot);
        if (!Yes(q, "frozen")) Recorder.Values(shot.At, list, null);
        return Answer(list);
    }

    /// <summary>Learns the signs of a number from the window, or from a picture that was recorded</summary>
    static object Learn(Dictionary<string, object> q) {
        Sensor s = Sensor.From(List(q, "sensors")[0]); // not the one that is kept: it knows nothing of what is learned here
        Shot shot;
        if (Yes(q, "frozen")) {
            if (frozen == null) throw new Fail("NO_FRAME");
            shot = still.FromBitmap(frozen, frozenDpi);
        } else if (Str(q, "file") == "") shot = new Target(q, eye).Take(Rectangle.Empty);
        else using (Bitmap b = new Bitmap(Str(q, "file"))) shot = eye.FromBitmap(b, Int(q, "dpi"));
        Anchor.IsHurried = false;
        object learned = s.Learn(shot, Str(q, "says"));
        if (!Yes(q, "withImage")) return learned;
        // What it was really taught from, because it may have changed since somebody looked
        using (Bitmap whole = shot.AsBitmap()) {
            RectangleF part = new RectangleF(s.Where.X / (float)whole.Width, s.Where.Y / (float)whole.Height, s.Where.Width / (float)whole.Width, s.Where.Height / (float)whole.Height);
            return new { learned, image = Sheet(new[] { whole }, new[] { "taught as " + Str(q, "says") }, 1, part, 320) };
        }
    }

    /// <summary>What there is to see right now, small enough to be shown again and again</summary>
    static object Watch(Dictionary<string, object> q) {
        List<Sensor> list = SensorsOf(q);
        Shot shot = new Target(q, eye).Take(Rectangle.Empty);
        Anchor.IsHurried = Yes(q, "isHurried");
        foreach (Sensor s in list) s.Read(shot);
        using (Bitmap whole = shot.AsBitmap()) return new { image = Sheet(new[] { whole }, null, 1, Region(q), Int(q, "width")), w = shot.Window.Width, h = shot.Window.Height, dpi = shot.Dpi, values = Answer(list) };
    }

    /// <summary>"region" in fractions of the picture, or all of it</summary>
    static RectangleF Region(Dictionary<string, object> q) {
        var r = Get(q, "region") as Dictionary<string, object>;
        return r == null ? new RectangleF(0, 0, 1, 1) : RectangleF.Intersect(new RectangleF(0, 0, 1, 1), new RectangleF((float)Num(r, "x", 0), (float)Num(r, "y", 0), (float)Num(r, "w", 1), (float)Num(r, "h", 1)));
    }

    /// <summary>One or several pictures next to each other as a jpg, each at most `width` wide</summary>
    static string Sheet(IList<Bitmap> pictures, IList<string> labels, int columns, RectangleF region, int width) {
        const int Line = 20;
        if (region.Width <= 0 || region.Height <= 0) throw new Fail("BAD_AREA");
        int cw = Math.Max(1, (int)(pictures[0].Width * region.Width)), ch = Math.Max(1, (int)(pictures[0].Height * region.Height)), top = labels == null ? 0 : Line;
        double k = Math.Min(pictures.Count > 1 || labels != null ? 4 : 1, (width > 0 ? width : 640) / (double)cw);
        int w = Math.Max(1, (int)(cw * k)), h = Math.Max(1, (int)(ch * k)), rows = (pictures.Count + columns - 1) / columns;
        using (Bitmap b = new Bitmap(w * Math.Min(columns, pictures.Count), (h + top) * rows, PixelFormat.Format24bppRgb)) using (MemoryStream m = new MemoryStream()) {
            using (Graphics g = Graphics.FromImage(b)) using (Font font = new Font("Segoe UI", 11, FontStyle.Bold, GraphicsUnit.Pixel)) {
                g.InterpolationMode = k > 1.5 ? InterpolationMode.NearestNeighbor : k > 0.7 ? InterpolationMode.HighQualityBicubic : InterpolationMode.Bilinear;
                g.PixelOffsetMode = PixelOffsetMode.Half;
                for (int i = 0; i < pictures.Count; i++) {
                    int x = i % columns * w, y = i / columns * (h + top);
                    Bitmap p = pictures[i];
                    g.DrawImage(p, new Rectangle(x, y + top, w, h), p.Width * region.X, p.Height * region.Y, p.Width * region.Width, p.Height * region.Height, GraphicsUnit.Pixel);
                    if (labels != null) g.DrawString(labels[i], font, Brushes.White, x + 3, y + 3);
                }
            }
            b.Save(m, ImageFormat.Jpeg);
            return Convert.ToBase64String(m.ToArray());
        }
    }

    /// <summary>The colors at some points, and the most common ones in a region. Everything in fractions of the window.</summary>
    static object Colors(Dictionary<string, object> q) {
        string file = Str(q, "file");
        Shot shot;
        if (file == "") shot = new Target(q, eye).Take(Rectangle.Empty);
        else try { using (Bitmap b = new Bitmap(file)) shot = eye.FromBitmap(b, 96); } catch (ArgumentException) { throw new Fail("BAD_PICTURE"); }
        List<object> points = new List<object>();
        foreach (var at in List(q, "points")) {
            Pix p = shot.Cut(new Rectangle((int)(Num(at, "x", 0) * shot.Window.Width) - 1, (int)(Num(at, "y", 0) * shot.Window.Height) - 1, 3, 3));
            points.Add(new[] { 2, 1, 0 }.Select(c => (int)Enumerable.Range(0, p.W * p.H).Select(i => p.D[i * 4 + c]).OrderBy(v => v).ElementAt(p.W * p.H / 2)).ToArray());
        }
        RectangleF r = Region(q);
        Pix all = shot.Cut(new Rectangle((int)(r.X * shot.Window.Width), (int)(r.Y * shot.Window.Height), Math.Max(1, (int)(r.Width * shot.Window.Width)), Math.Max(1, (int)(r.Height * shot.Window.Height))));
        int[] count = new int[4096];
        long[] sums = new long[4096 * 3];
        for (int i = 0; i < all.W * all.H * 4; i += 4) {
            int cell = (all.D[i + 2] >> 4) << 8 | (all.D[i + 1] >> 4) << 4 | all.D[i] >> 4;
            count[cell]++;
            for (int c = 0; c < 3; c++) sums[cell * 3 + c] += all.D[i + 2 - c];
        }
        var common = Enumerable.Range(0, 4096).Where(c => count[c] > 0).OrderByDescending(c => count[c]).Take(12)
            .Select(c => new { rgb = new[] { (int)(sums[c * 3] / count[c]), (int)(sums[c * 3 + 1] / count[c]), (int)(sums[c * 3 + 2] / count[c]) }, percent = Math.Round(100.0 * count[c] / (all.W * all.H), 1) }).ToArray();
        return new { w = shot.Window.Width, h = shot.Window.Height, points, common };
    }

    /// <summary>Recorded pictures on one sheet</summary>
    static object SheetOf(Dictionary<string, object> q) {
        List<Bitmap> pictures = new List<Bitmap>();
        try {
            foreach (object file in (IEnumerable)Get(q, "files")) pictures.Add(new Bitmap((string)file));
            return new { image = Sheet(pictures, ((IEnumerable)Get(q, "labels")).Cast<string>().ToList(), Math.Max(1, Int(q, "columns")), Region(q), Int(q, "width")), w = pictures[0].Width, h = pictures[0].Height };
        } catch (ArgumentException) { throw new Fail("BAD_PICTURE"); } finally { pictures.ForEach(p => p.Dispose()); }
    }

    // The file that is measured right now, so that several checks do not each open it again
    static string openFile = "";
    static Bitmap openPicture;
    static Bitmap Opened(string file) { return file == openFile ? (Bitmap)openPicture.Clone() : new Bitmap(file); }
    static void Open(string file) {
        if (openPicture != null) openPicture.Dispose();
        openPicture = null;
        openFile = "";
        if (file == null) return;
        using (Bitmap b = new Bitmap(file)) openPicture = b.Clone(new Rectangle(Point.Empty, b.Size), PixelFormat.Format32bppRgb); // does not hold on to the file
        openFile = file;
    }

    /// <summary>Reads values and runs checks on pictures from files, as if each was the window</summary>
    static object Measure(Dictionary<string, object> q) {
        try { return MeasureAll(q); } catch (ArgumentException) { throw new Fail("BAD_PICTURE"); } finally { Open(null); }
    }
    static object MeasureAll(Dictionary<string, object> q) {
        int dpi = Int(q, "dpi");
        List<Sensor> list = List(q, "sensors").Select(Sensor.From).ToList(); // new ones, without a memory of something else
        List<object> rows = new List<object>();
        foreach (object file in (IEnumerable)Get(q, "files")) {
            Open((string)file);
            Shot shot = eye.FromBitmap(openPicture, dpi);
            shot.At = Clock.Now;
            Anchor.IsHurried = false;
            Anchor.Forget();
            foreach (Sensor s in list) s.Read(shot);
            List<object> checks = new List<object>();
            foreach (var check in List(q, "checks")) checks.Add(Find(new Dictionary<string, object>(check) { { "file", file }, { "dpi", dpi } }));
            rows.Add(new { values = Answer(list), checks, w = shot.Window.Width, h = shot.Window.Height });
        }
        return new { rows };
    }

    /// <summary>How fast pictures arrive, and whether they change at all. A game may give out the same one forever.</summary>
    static object Health(Dictionary<string, object> q) {
        Target target = new Target(q, eye);
        int count = 0, changes = 0;
        long last = 0;
        bool isBlack = true;
        double until = Clock.Now + Math.Min(5, Num(q, "ms", 2000) / 1000), started = Clock.Now;
        Shot shot = null;
        while (Clock.Now < until) {
            shot = target.Take(Rectangle.Empty);
            Pix p = shot.Cut(shot.Have).Resize(64, 36);
            long sum = 17;
            foreach (byte b in p.D) { sum = sum * 31 + b; if (b > 12) isBlack = false; }
            if (count > 0 && sum != last) changes++;
            last = sum;
            count++;
        }
        return new { fps = Math.Round(count / (Clock.Now - started), 1), changes, isBlack, w = shot.Window.Width, h = shot.Window.Height, dpi = shot.Dpi, isInFront = target.IsInFront };
    }

    static string FrontProcess() { return testFrame != null ? testFront : Win.ProcessOf(Win.Front); }

    // --- Commands ---
    static object Freeze(Dictionary<string, object> q) {
        Rectangle r;
        if (frozen != null) { frozen.Dispose(); frozen = null; }
        if (testFrame != null) {
            using (Bitmap b = new Bitmap(testFrame)) frozen = new Bitmap(b);
            r = new Rectangle(0, 0, frozen.Width, frozen.Height);
            frozenDpi = testDpi;
        } else if (IsHidden(q)) {
            View view = Look(q);
            r = view.At;
            frozen = view.Capture(r);
            frozenDpi = view.Dpi;
        } else {
            IntPtr h = Win.Find(Str(q, "process"));
            Win.Raise(h);
            System.Threading.Thread.Sleep(350); // windows fade in
            r = Win.Bounds(h);
            frozen = Win.Capture(r);
            frozenDpi = Win.Dpi(h);
        }
        frozenAt = r;
        frozen.Save(Str(q, "file"), ImageFormat.Png);
        return new { x = r.X, y = r.Y, w = r.Width, h = r.Height, dpi = frozenDpi };
    }

    static object Crop(Dictionary<string, object> q) {
        string from = Str(q, "from"); // a recorded picture instead of the frozen window
        if (from != "") using (Bitmap b = new Bitmap(from)) { if (frozen != null) frozen.Dispose(); frozen = new Bitmap(b); frozenDpi = Int(q, "dpi"); frozenAt = new Rectangle(Point.Empty, b.Size); }
        if (frozen == null) throw new Fail("NO_FRAME");
        if (Get(q, "region") != null) {
            RectangleF f = Region(q);
            q["x"] = (int)Math.Round(f.X * frozen.Width); q["y"] = (int)Math.Round(f.Y * frozen.Height); q["w"] = (int)Math.Round(f.Width * frozen.Width); q["h"] = (int)Math.Round(f.Height * frozen.Height);
        }
        Rectangle r = Rectangle.Intersect(new Rectangle(Int(q, "x"), Int(q, "y"), Int(q, "w"), Int(q, "h")), new Rectangle(Point.Empty, frozen.Size));
        if (r.Width < 8 || r.Height < 8) throw new Fail("TOO_SMALL");
        using (Bitmap b = frozen.Clone(r, PixelFormat.Format32bppRgb)) {
            if (new Vision.Picture(b).Norm < PlainNorm) throw new Fail("PLAIN");
            b.Save(Str(q, "file"), ImageFormat.Png);
        }
        return new { x = r.X, y = r.Y, w = r.Width, h = r.Height, dpi = frozenDpi, winW = frozen.Width, winH = frozen.Height };
    }

    /// <summary>Finds one picture in the frozen window, at any size if it is not there at its own</summary>
    static object Locate(Dictionary<string, object> q) {
        if (frozen == null) throw new Fail("NO_FRAME");
        double min = Num(q, "min", 0.9);
        bool color = Yes(q, "color");
        Vision.Img image = new Vision.Img(frozen, false);
        List<Match> found = new List<Match>();
        List<Dictionary<string, object>> looks = List(q, "looks");

        foreach (var look in looks.Where(l => Int(l, "dpi") == frozenDpi)) {
            Vision.Picture p = Load(Str(look, "file"));
            found.AddRange(p.Search(image, color).Select(s => new Match { X = s.X, Y = s.Y, W = p.Image.W, H = p.Image.H, Score = s.Score, Scale = 1 }));
        }
        bool isKnownSize = found.Any(m => m.Score >= min);
        if (!isKnownSize) {
            foreach (var look in looks) {
                using (Bitmap b = new Bitmap(Str(look, "file"))) {
                    foreach (double scale in AllSizes) {
                        if (Math.Min(b.Width, b.Height) * scale < 8 || b.Width * scale > image.W || b.Height * scale > image.H) continue;
                        using (Bitmap sized = Vision.Resize(b, scale)) {
                            Vision.Picture p = new Vision.Picture(sized);
                            found.AddRange(p.Search(image, color).Take(3).Select(s => new Match { X = s.X, Y = s.Y, W = sized.Width, H = sized.Height, Score = s.Score, Scale = scale }));
                        }
                    }
                }
            }
        }
        List<Match> best = new List<Match>();
        foreach (Match m in found.OrderByDescending(m => m.Score)) {
            if (best.Count == 6) break;
            if (!best.Any(b => Math.Abs(b.X + b.W / 2 - m.X - m.W / 2) < b.W / 2 + 2 && Math.Abs(b.Y + b.H / 2 - m.Y - m.H / 2) < b.H / 2 + 2)) best.Add(m);
        }
        return new { isKnownSize, matches = best.Select(m => new { x = m.X, y = m.Y, w = m.W, h = m.H, score = Math.Round(m.Score, 3), scale = Math.Round(m.Scale, 3) }).ToArray() };
    }

    class Rule {
        public List<Vision.Picture> Looks;
        public double Min, Score;
        public bool Not, Color, IsNear, Seen;
        public double Dx, Dy; // measured in widths of the first picture, so it also fits other sizes
    }

    static readonly Dictionary<string, KeyValuePair<double, double>> Fitting = new Dictionary<string, KeyValuePair<double, double>>(); // picture and window -> size, and when it was found

    /// <summary>
    /// The pictures of a rule. In a window of another size than the one they were captured in, the same picture is
    /// also tried larger or smaller with it, because games grow with their window. What fitted is remembered.
    /// </summary>
    static List<Vision.Picture> LooksOf(Dictionary<string, object> rule, int dpi, Size window, double scale) {
        List<Vision.Picture> list = new List<Vision.Picture>();
        foreach (var look in List(rule, "looks").Where(l => Int(l, "dpi") == dpi)) {
            string file = Str(look, "file");
            int w = Int(look, "winW"), h = Int(look, "winH");
            List<double> sizes = new List<double> { scale };
            string key = null;
            if (scale == 1 && w > 0 && h > 0) {
                sizes.AddRange(new[] { Math.Round(window.Height / (double)h, 2), Math.Round(window.Width / (double)w, 2) }.Where(s => Math.Abs(s - 1) > 0.02 && s > 0.2 && s < 5).Distinct());
                KeyValuePair<double, double> known;
                if (sizes.Count > 1) key = file + window;
                if (key != null && Fitting.TryGetValue(key, out known) && Clock.Now - known.Value < 10) sizes = new List<double> { known.Key };
            }
            foreach (double s in sizes) {
                Vision.Picture p = Load(file, s);
                if (p == null) continue;
                p.Key = key;
                p.Scale = s;
                list.Add(p);
            }
        }
        return list;
    }

    /// <summary>
    /// Checks all rules of one IF against a single capture, so they are all true at the same moment.
    /// The first "is seen" rule decides the position. Rules marked near must be at their usual place next to it.
    /// </summary>
    static object Find(Dictionary<string, object> q) {
        Stopwatch clock = Stopwatch.StartNew();
        string process = Str(q, "process");
        bool isFrozen = Yes(q, "frozen"); // the test button looks at the frozen window
        if (isFrozen && frozen == null) throw new Fail("NO_FRAME");
        string file = Str(q, "file"); // a picture that was recorded
        View view = !isFrozen && file == "" && IsHidden(q) ? Look(q) : null;
        if (!isFrozen && file == "" && view == null && (process == "" || !Win.Is(FrontProcess(), process))) throw new Fail("NOT_FRONT");

        Rectangle window;
        int dpi;
        if (isFrozen) {
            window = frozenAt;
            dpi = frozenDpi;
        } else if (file != "") {
            if (file == openFile) window = new Rectangle(Point.Empty, openPicture.Size);
            else using (Bitmap b = new Bitmap(file)) window = new Rectangle(Point.Empty, b.Size);
            dpi = Int(q, "dpi");
        } else if (view != null) {
            window = view.At;
            dpi = view.Dpi;
        } else if (testFrame != null) {
            using (Bitmap b = new Bitmap(testFrame)) window = new Rectangle(0, 0, b.Width, b.Height);
            dpi = testDpi;
        } else {
            IntPtr h = Win.Front;
            window = Win.Bounds(h);
            dpi = Win.Dpi(h);
        }

        var a = Get(q, "area") as Dictionary<string, object>;
        Rectangle part = window;
        double scale = 1;
        Vision.Img image = null;
        if (a != null && Get(a, "on") != null) {
            // Next to a picture, so look at everything to find that one first
            Area area = Area.From(a);
            Shot shot;
            if (isFrozen) shot = still.FromBitmap(frozen, dpi);
            else if (file != "") using (Bitmap b = Opened(file)) shot = still.FromBitmap(b, dpi);
            else shot = new Target(q, eye).Take(Rectangle.Empty);
            Rectangle r = area.In(shot);
            scale = area.Scale;
            image = new Vision.Img(r.Width < 8 || r.Height < 8 ? new Pix(8, 8) : shot.Cut(r), false); // nothing is there without it
            part = new Rectangle(window.X + r.X, window.Y + r.Y, r.Width, r.Height);
        } else if (a != null) {
            part = Rectangle.Intersect(window, new Rectangle(
                window.X + (int)(Num(a, "x", 0) * window.Width), window.Y + (int)(Num(a, "y", 0) * window.Height),
                (int)Math.Ceiling(Num(a, "w", 1) * window.Width), (int)Math.Ceiling(Num(a, "h", 1) * window.Height)));
            if (part.Width < 8 || part.Height < 8) throw new Fail("BAD_AREA");
        }

        List<Rule> rules = new List<Rule>();
        foreach (var r in List(q, "rules")) {
            Rule rule = new Rule { Min = Num(r, "min", 0.9), Not = Yes(r, "not"), Color = Yes(r, "color"), Score = 0 };
            if (!List(r, "looks").Any(l => Int(l, "dpi") == dpi)) throw new Fail("OTHER_SIZE");
            rule.Looks = LooksOf(r, dpi, window.Size, scale);
            var near = Get(r, "near") as Dictionary<string, object>;
            if (near != null) { rule.IsNear = true; rule.Dx = Num(near, "dx", 0); rule.Dy = Num(near, "dy", 0); }
            rules.Add(rule);
        }
        if (rules.Count == 0) throw new Fail("NO_RULES");

        if (image != null) { } else if (file != "" && file == openFile) {
            using (Bitmap b = openPicture.Clone(new Rectangle(part.X - window.X, part.Y - window.Y, part.Width, part.Height), PixelFormat.Format32bppRgb)) image = new Vision.Img(b, false);
        } else if (isFrozen || file != "" || testFrame != null) {
            using (Bitmap whole = isFrozen ? new Bitmap(frozen) : new Bitmap(file != "" ? file : testFrame))
            using (Bitmap b = whole.Clone(new Rectangle(part.X - window.X, part.Y - window.Y, part.Width, part.Height), PixelFormat.Format32bppRgb)) image = new Vision.Img(b, false);
        } else {
            using (Bitmap b = view != null ? view.Capture(part) : Win.Capture(part)) image = new Vision.Img(b, false);
        }

        bool isAny = Str(q, "match") == "any";
        Rule first = rules.FirstOrDefault(r => !r.Not);
        var at = Get(q, "at") as Dictionary<string, object>;
        Match hit = null;
        bool ok = !isAny;

        foreach (Rule rule in rules) {
            if (rule.IsNear && !isAny && first != null && rule != first) continue; // checked below, next to the first picture
            List<Match> places = new List<Match>();
            foreach (Vision.Picture p in rule.Looks) {
                IEnumerable<Spot> spots = at != null && rule == first
                    ? new[] { p.Near(image, Int(at, "x") - part.X, Int(at, "y") - part.Y, Int(at, "reach"), rule.Color) }
                    : (IEnumerable<Spot>)p.Search(image, rule.Color);
                List<Match> found = spots.Select(s => new Match { X = s.X, Y = s.Y, W = p.Image.W, H = p.Image.H, Score = s.Score }).ToList();
                if (p.Key != null && found.Any(m => m.Score >= rule.Min)) Fitting[p.Key] = new KeyValuePair<double, double>(p.Scale, Clock.Now);
                places.AddRange(found);
            }
            places = places.OrderByDescending(m => m.Score).ToList();
            rule.Score = places.Count > 0 ? Math.Max(0, places[0].Score) : 0;
            rule.Seen = rule.Score >= rule.Min;

            if (rule == first && !isAny) {
                Rule[] beside = rules.Where(r => r.IsNear && r != first).ToArray();
                Match chosen = null;
                double chosenWorst = -1;
                foreach (Match m in places.Where(m => m.Score >= rule.Min)) {
                    double[] scores = beside.Select(r => Math.Max(0, r.Looks.DefaultIfEmpty(rule.Looks[0]).Max(p => p.Near(image, m.X + (int)Math.Round(r.Dx * m.W), m.Y + (int)Math.Round(r.Dy * m.W), 6, r.Color).Score))).ToArray();
                    bool all = true;
                    double worst = m.Score;
                    for (int i = 0; i < beside.Length; i++) {
                        bool seen = scores[i] >= beside[i].Min;
                        if (seen == beside[i].Not) all = false;
                        if (!beside[i].Not) worst = Math.Min(worst, scores[i]);
                    }
                    // Without a full match, still report the scores of the likeliest place
                    if (chosen == null || (all && worst > chosenWorst)) {
                        for (int i = 0; i < beside.Length; i++) { beside[i].Score = scores[i]; beside[i].Seen = scores[i] >= beside[i].Min; }
                        chosen = m;
                    }
                    if (all && worst > chosenWorst) { chosenWorst = worst; hit = m; }
                }
                if (hit == null) ok = false;
            } else if (isAny) {
                if (rule.Seen != rule.Not) {
                    ok = true;
                    if (hit == null && !rule.Not) hit = places[0];
                }
            } else if (rule.Seen == rule.Not) {
                ok = false;
            }
        }
        if (!ok) hit = null;
        return new {
            met = ok,
            spot = hit == null ? null : new { x = part.X + hit.X, y = part.Y + hit.Y, w = hit.W, h = hit.H },
            scores = rules.Select(r => Math.Round(r.Score, 3)).ToArray(),
            ms = clock.ElapsedMilliseconds
        };
    }

    static object Handle(Dictionary<string, object> q) {
        switch (Str(q, "cmd")) {
            case "find": return Find(q);
            case "freeze": return Freeze(q);
            case "crop": return Crop(q);
            case "locate": return Locate(q);
            case "front": {
                if (IsHidden(q)) {
                    View view = Look(q);
                    return new { process = Str(q, "process"), x = view.At.X, y = view.At.Y, w = view.At.Width, h = view.At.Height, isFront = view.Window != IntPtr.Zero && Win.Front == view.Window };
                }
                if (testFrame != null) using (Bitmap b = new Bitmap(testFrame)) return new { process = testFront, x = 0, y = 0, w = b.Width, h = b.Height };
                IntPtr h = Win.Front;
                string name = Win.ProcessOf(h);
                if (!Win.Is(name, Str(q, "process"))) return new { process = name, x = 0, y = 0, w = 0, h = 0 };
                Rectangle r = Win.Bounds(h);
                return new { process = name, x = r.X, y = r.Y, w = r.Width, h = r.Height };
            }
            case "to-front": {
                if (testFrame == null) return new { isFront = Win.ToFront(Str(q, "process")) };
                testFront = Str(q, "process");
                return new { isFront = true };
            }
            case "cursor": {
                Point c = testFrame != null ? testCursor : Win.Cursor();
                return new { x = c.X, y = c.Y };
            }
            case "compare": return Compare(q);
            case "read": return Read(q);
            case "learn": return Learn(q);
            case "watch": return Watch(q);
            case "measure": return Measure(q);
            case "sheet": return SheetOf(q);
            case "colors": return Colors(q);
            case "health": return Health(q);
            case "live": return Live.Start(q);
            case "live-state": return Live.State(q);
            case "live-stop": return Live.Stop();
            case "rec-start": return Recorder.Start(q);
            case "rec-note": Recorder.Note(Str(q, "kind"), Str(q, "text")); return new { };
            case "rec-stop": return Recorder.Stop();
            case "rec-clip": return Recorder.Clip(q);
            case "let-go": return new { count = testFrame != null ? 0 : Win.LetGo() };
            case "at": { // which program would get a click here?
                string under = testFrame != null ? testProcess : Win.ProcessAt(Int(q, "x"), Int(q, "y"));
                return new { process = under, front = FrontProcess() };
            }
        }
        if (testFrame != null) {
            switch (Str(q, "cmd")) {
                case "test-frame": testFrame = Str(q, "file"); return new { };
                case "test-front": testFront = Str(q, "process"); return new { };
                case "test-dpi": testDpi = Int(q, "dpi"); return new { };
                case "test-delay": testDelay = Int(q, "ms"); return new { };
                case "test-cursor": testCursor = new Point(Int(q, "x"), Int(q, "y")); return new { };
            }
        }
        throw new Fail("UNKNOWN");
    }

    static void Main(string[] args) {
        for (int i = 0; i + 1 < args.Length; i++) {
            if (args[i] == "--test-frame") testFrame = args[i + 1];
            if (args[i] == "--process") testProcess = testFront = args[i + 1];
        }
        if (testFrame == null) Win.UseRealPixels();

        StreamReader input = new StreamReader(Console.OpenStandardInput(), new UTF8Encoding(false));
        output = new StreamWriter(Console.OpenStandardOutput(), new UTF8Encoding(false)) { AutoFlush = true };
        string line;
        while ((line = input.ReadLine()) != null) { // ends when the app closes
            if (line.Length == 0) continue;
            object id = null;
            object answer;
            try {
                var q = Json.Deserialize<Dictionary<string, object>>(line);
                id = Get(q, "id");
                // These only talk to the threads that look, and must not wait for them
                string cmd = Str(q, "cmd");
                if (cmd.StartsWith("live") || cmd.StartsWith("rec") || cmd == "cursor" || cmd == "at" || cmd == "let-go") answer = new { id, ok = true, result = Handle(q) };
                else lock (Looking) answer = new { id, ok = true, result = Handle(q) };
            } catch (Fail e) {
                answer = new { id, ok = false, error = e.Message };
            } catch (Exception e) {
                answer = new { id, ok = false, error = "FAILED", detail = e.GetType().Name + ": " + e.Message };
            }
            Say(answer);
        }
        Live.Stop();
        Recorder.Stop();
    }
}
