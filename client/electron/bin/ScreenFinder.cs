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

class Fail : Exception { public Fail(string code) : base(code) { } }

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

static class Win {
    [StructLayout(LayoutKind.Sequential)] public struct RECT { public int L, T, R, B; }
    [StructLayout(LayoutKind.Sequential)] public struct POINT { public int X, Y; }
    delegate bool EnumProc(IntPtr h, IntPtr l);
    [DllImport("user32.dll")] static extern bool SetProcessDpiAwarenessContext(IntPtr v);
    [DllImport("user32.dll")] static extern bool SetProcessDPIAware();
    [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc p, IntPtr l);
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
    [DllImport("user32.dll")] static extern bool IsIconic(IntPtr h);
    [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h, out RECT r);
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
    [DllImport("user32.dll")] static extern int GetWindowLong(IntPtr h, int i);
    [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr h, int c);
    [DllImport("user32.dll")] static extern bool SetWindowPos(IntPtr h, IntPtr after, int x, int y, int w, int t, uint flags);
    [DllImport("user32.dll")] static extern bool GetCursorPos(out POINT p);
    [DllImport("user32.dll")] static extern short GetAsyncKeyState(int vk);
    [DllImport("user32.dll")] static extern uint MapVirtualKey(uint code, uint type);
    [DllImport("user32.dll")] static extern void keybd_event(byte vk, byte scan, uint flags, UIntPtr extra);
    [DllImport("user32.dll")] static extern void mouse_event(uint flags, int x, int y, uint data, UIntPtr extra);

    static bool IsDown(int vk) { return (GetAsyncKeyState(vk) & 0x8000) != 0; }

    // When the board loses its power, it cannot tell Windows any more that a key went up, and Windows
    // keeps repeating that key. This lets go of everything that is down. It never presses anything.
    public static int LetGo() {
        int count = 0;
        int[,] buttons = { { 1, 0x0004 }, { 2, 0x0010 }, { 4, 0x0040 } }; // left, right, middle: up
        for (int i = 0; i < 3; i++) if (IsDown(buttons[i, 0])) { mouse_event((uint)buttons[i, 1], 0, 0, 0, UIntPtr.Zero); count++; }
        for (int vk = 8; vk < 255; vk++) {
            if (vk >= 16 && vk <= 18) continue; // Shift, Ctrl and Alt have their own left and right codes
            if (!IsDown(vk)) continue;
            bool isExtended = (vk >= 33 && vk <= 46) || (vk >= 91 && vk <= 93) || vk == 111 || vk == 144 || vk == 163 || vk == 165;
            keybd_event((byte)vk, (byte)MapVirtualKey((uint)vk, 0), isExtended ? 3u : 2u, UIntPtr.Zero);
            count++;
        }
        return count;
    }
    [DllImport("user32.dll")] static extern IntPtr WindowFromPoint(POINT p);
    [DllImport("user32.dll")] static extern IntPtr GetAncestor(IntPtr h, uint f);
    [DllImport("user32.dll")] static extern IntPtr MonitorFromWindow(IntPtr h, uint f);
    [DllImport("user32.dll")] static extern int GetSystemMetrics(int i);
    [DllImport("shcore.dll")] static extern int GetDpiForMonitor(IntPtr m, int type, out uint x, out uint y);
    [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr h, int a, out RECT r, int size);

    public static void UseRealPixels() {
        try { if (SetProcessDpiAwarenessContext(new IntPtr(-4))) return; } catch (EntryPointNotFoundException) { }
        SetProcessDPIAware();
    }

    public static string ProcessOf(IntPtr h) {
        uint pid;
        GetWindowThreadProcessId(h, out pid);
        if (pid == 0) return "";
        try { using (Process p = Process.GetProcessById((int)pid)) return p.ProcessName; } catch { return ""; }
    }

    public static IntPtr Front { get { return GetForegroundWindow(); } }

    public static bool Is(string a, string b) { return string.Equals(a, b, StringComparison.OrdinalIgnoreCase); }

    /// <summary>The part of the window that can be seen</summary>
    public static Rectangle Bounds(IntPtr h) {
        RECT r;
        if (DwmGetWindowAttribute(h, 9, out r, Marshal.SizeOf(typeof(RECT))) != 0 && !GetWindowRect(h, out r)) throw new Fail("NO_WINDOW");
        Rectangle all = new Rectangle(GetSystemMetrics(76), GetSystemMetrics(77), GetSystemMetrics(78), GetSystemMetrics(79));
        Rectangle seen = Rectangle.Intersect(Rectangle.FromLTRB(r.L, r.T, r.R, r.B), all);
        if (seen.Width < 8 || seen.Height < 8) throw new Fail("NO_WINDOW");
        return seen;
    }

    public static int Dpi(IntPtr h) {
        uint x, y;
        return GetDpiForMonitor(MonitorFromWindow(h, 2), 0, out x, out y) == 0 ? (int)x : 96;
    }

    /// <summary>The largest window of a program</summary>
    public static IntPtr Find(string process) {
        IntPtr best = IntPtr.Zero;
        long size = 0;
        EnumWindows((h, l) => {
            if (!IsWindowVisible(h) || (GetWindowLong(h, -20) & 0x80) != 0) return true;
            RECT r;
            bool small = IsIconic(h);
            if (!GetWindowRect(h, out r)) return true;
            long area = small ? 1 : (long)(r.R - r.L) * (r.B - r.T);
            if (area > size && Is(ProcessOf(h), process)) { best = h; size = area; }
            return true;
        }, IntPtr.Zero);
        if (best == IntPtr.Zero) throw new Fail("NO_WINDOW");
        return best;
    }

    /// <summary>Puts a window above the others without giving it the keyboard</summary>
    public static void Raise(IntPtr h) {
        const uint NoMoveSizeActivate = 0x13;
        if (IsIconic(h)) ShowWindow(h, 9);
        bool isTopmost = (GetWindowLong(h, -20) & 0x8) != 0;
        SetWindowPos(h, new IntPtr(-1), 0, 0, 0, 0, NoMoveSizeActivate);
        if (!isTopmost) SetWindowPos(h, new IntPtr(-2), 0, 0, 0, 0, NoMoveSizeActivate);
    }

    public static Point Cursor() { POINT p; GetCursorPos(out p); return new Point(p.X, p.Y); }

    public static string ProcessAt(int x, int y) { return ProcessOf(GetAncestor(WindowFromPoint(new POINT { X = x, Y = y }), 2)); }

    public static Bitmap Capture(Rectangle r) {
        Bitmap b = new Bitmap(r.Width, r.Height, PixelFormat.Format32bppRgb);
        using (Graphics g = Graphics.FromImage(b)) g.CopyFromScreen(r.Location, Point.Empty, r.Size, CopyPixelOperation.SourceCopy);
        return b;
    }
}

static class Program {
    // 50% to 200% in steps small enough for a picture to still match in between
    static readonly double[] AllSizes = Enumerable.Range(0, 25).Select(i => 0.5 * Math.Pow(4, i / 24.0)).Concat(new[] { 1, 1.25, 1.5, 1.75, 0.8, 2 / 3.0 }).ToArray();
    const double PlainNorm = 60; // below this a picture has practically no outlines

    static readonly JavaScriptSerializer Json = new JavaScriptSerializer { MaxJsonLength = 64 * 1024 * 1024 };
    static readonly Dictionary<string, Vision.Picture> Pictures = new Dictionary<string, Vision.Picture>();

    // The last window that was frozen for the user to look at
    static Bitmap frozen;
    static Rectangle frozenAt;
    static int frozenDpi;

    // Test mode
    static string testFrame, testProcess, testFront;
    static Point testCursor = new Point(5, 5);
    static int testDpi = 96;

    static Vision.Picture Load(string file) {
        Vision.Picture p;
        if (Pictures.TryGetValue(file, out p)) return p;
        try {
            using (MemoryStream m = new MemoryStream(File.ReadAllBytes(file))) using (Bitmap b = new Bitmap(m)) {
                if (b.Width < 8 || b.Height < 8) throw new Fail("BAD_PICTURE");
                p = new Vision.Picture(b);
            }
        } catch (Fail) { throw; } catch (Exception) { throw new Fail("BAD_PICTURE"); }
        if (Pictures.Count > 200) Pictures.Clear();
        return Pictures[file] = p;
    }

    // --- Reading requests ---
    static object Get(Dictionary<string, object> q, string k) { object v; return q.TryGetValue(k, out v) ? v : null; }
    static string Str(Dictionary<string, object> q, string k) { return Get(q, k) as string ?? ""; }
    static double Num(Dictionary<string, object> q, string k, double other) { object v = Get(q, k); return v == null ? other : Convert.ToDouble(v, CultureInfo.InvariantCulture); }
    static int Int(Dictionary<string, object> q, string k) { return (int)Math.Round(Num(q, k, 0)); }
    static bool Yes(Dictionary<string, object> q, string k) { return Get(q, k) is bool && (bool)Get(q, k); }
    static List<Dictionary<string, object>> List(Dictionary<string, object> q, string k) {
        IEnumerable a = Get(q, k) as IEnumerable;
        return a == null ? new List<Dictionary<string, object>>() : a.Cast<Dictionary<string, object>>().ToList();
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
        if (frozen == null) throw new Fail("NO_FRAME");
        Rectangle r = Rectangle.Intersect(new Rectangle(Int(q, "x"), Int(q, "y"), Int(q, "w"), Int(q, "h")), new Rectangle(Point.Empty, frozen.Size));
        if (r.Width < 8 || r.Height < 8) throw new Fail("TOO_SMALL");
        using (Bitmap b = frozen.Clone(r, PixelFormat.Format32bppRgb)) {
            if (new Vision.Picture(b).Norm < PlainNorm) throw new Fail("PLAIN");
            b.Save(Str(q, "file"), ImageFormat.Png);
        }
        return new { x = r.X, y = r.Y, w = r.Width, h = r.Height, dpi = frozenDpi };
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

    /// <summary>
    /// Checks all rules of one IF against a single capture, so they are all true at the same moment.
    /// The first "is seen" rule decides the position. Rules marked near must be at their usual place next to it.
    /// </summary>
    static object Find(Dictionary<string, object> q) {
        Stopwatch clock = Stopwatch.StartNew();
        string process = Str(q, "process");
        bool isFrozen = Yes(q, "frozen"); // the test button looks at the frozen window
        if (isFrozen && frozen == null) throw new Fail("NO_FRAME");
        if (!isFrozen && (process == "" || !Win.Is(FrontProcess(), process))) throw new Fail("NOT_FRONT");

        Rectangle window;
        int dpi;
        if (isFrozen) {
            window = frozenAt;
            dpi = frozenDpi;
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
        if (a != null) {
            part = Rectangle.Intersect(window, new Rectangle(
                window.X + (int)(Num(a, "x", 0) * window.Width), window.Y + (int)(Num(a, "y", 0) * window.Height),
                (int)Math.Ceiling(Num(a, "w", 1) * window.Width), (int)Math.Ceiling(Num(a, "h", 1) * window.Height)));
            if (part.Width < 8 || part.Height < 8) throw new Fail("BAD_AREA");
        }

        List<Rule> rules = new List<Rule>();
        foreach (var r in List(q, "rules")) {
            Rule rule = new Rule { Min = Num(r, "min", 0.9), Not = Yes(r, "not"), Color = Yes(r, "color"), Score = 0 };
            rule.Looks = List(r, "looks").Where(l => Int(l, "dpi") == dpi).Select(l => Load(Str(l, "file"))).ToList();
            if (rule.Looks.Count == 0) throw new Fail("OTHER_SIZE");
            var near = Get(r, "near") as Dictionary<string, object>;
            if (near != null) { rule.IsNear = true; rule.Dx = Num(near, "dx", 0); rule.Dy = Num(near, "dy", 0); }
            rules.Add(rule);
        }
        if (rules.Count == 0) throw new Fail("NO_RULES");

        Vision.Img image;
        if (isFrozen || testFrame != null) {
            using (Bitmap whole = isFrozen ? new Bitmap(frozen) : new Bitmap(testFrame))
            using (Bitmap b = whole.Clone(new Rectangle(part.X - window.X, part.Y - window.Y, part.Width, part.Height), PixelFormat.Format32bppRgb)) image = new Vision.Img(b, false);
        } else {
            using (Bitmap b = Win.Capture(part)) image = new Vision.Img(b, false);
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
                places.AddRange(spots.Select(s => new Match { X = s.X, Y = s.Y, W = p.Image.W, H = p.Image.H, Score = s.Score }));
            }
            places = places.OrderByDescending(m => m.Score).ToList();
            rule.Score = places.Count > 0 ? Math.Max(0, places[0].Score) : 0;
            rule.Seen = rule.Score >= rule.Min;

            if (rule == first && !isAny) {
                Rule[] beside = rules.Where(r => r.IsNear && r != first).ToArray();
                Match chosen = null;
                double chosenWorst = -1;
                foreach (Match m in places.Where(m => m.Score >= rule.Min)) {
                    double[] scores = beside.Select(r => Math.Max(0, r.Looks.Max(p => p.Near(image, m.X + (int)Math.Round(r.Dx * m.W), m.Y + (int)Math.Round(r.Dy * m.W), 6, r.Color).Score))).ToArray();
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
                if (testFrame != null) using (Bitmap b = new Bitmap(testFrame)) return new { process = testFront, x = 0, y = 0, w = b.Width, h = b.Height };
                IntPtr h = Win.Front;
                string name = Win.ProcessOf(h);
                if (!Win.Is(name, Str(q, "process"))) return new { process = name, x = 0, y = 0, w = 0, h = 0 };
                Rectangle r = Win.Bounds(h);
                return new { process = name, x = r.X, y = r.Y, w = r.Width, h = r.Height };
            }
            case "cursor": {
                Point c = testFrame != null ? testCursor : Win.Cursor();
                return new { x = c.X, y = c.Y };
            }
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
        StreamWriter output = new StreamWriter(Console.OpenStandardOutput(), new UTF8Encoding(false)) { AutoFlush = true };
        string line;
        while ((line = input.ReadLine()) != null) { // ends when the app closes
            if (line.Length == 0) continue;
            object id = null;
            object answer;
            try {
                var q = Json.Deserialize<Dictionary<string, object>>(line);
                id = Get(q, "id");
                answer = new { id, ok = true, result = Handle(q) };
            } catch (Fail e) {
                answer = new { id, ok = false, error = e.Message };
            } catch (Exception e) {
                answer = new { id, ok = false, error = "FAILED", detail = e.GetType().Name + ": " + e.Message };
            }
            try { output.WriteLine(Json.Serialize(answer)); } catch (IOException) { return; }
        }
    }
}
