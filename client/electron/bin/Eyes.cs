// Reads numbers from a window: how full a bar is, where something is, how much of a color there is.
// Part of ScreenFinder.exe. Fast enough to look 60 times a second, see Live.cs.
using System;
using System.Collections;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Imaging;
using System.Linq;
using System.Runtime.InteropServices;

/// <summary>A small piece of a picture, 4 bytes per pixel: blue, green, red, nothing</summary>
class Pix {
    public int W, H;
    public byte[] D;
    public Pix(int w, int h) { W = w; H = h; D = new byte[w * h * 4]; }

    /// <summary>Made smaller by averaging, or larger by repeating</summary>
    public Pix Resize(int w, int h) {
        Pix r = new Pix(w, h);
        for (int y = 0; y < h; y++) {
            int y0 = y * H / h, y1 = Math.Max(y0 + 1, (y + 1) * H / h);
            for (int x = 0; x < w; x++) {
                int x0 = x * W / w, x1 = Math.Max(x0 + 1, (x + 1) * W / w), n = (y1 - y0) * (x1 - x0), b = 0, g = 0, e = 0;
                for (int j = y0; j < y1; j++) for (int i = (j * W + x0) * 4, end = (j * W + x1) * 4; i < end; i += 4) { b += D[i]; g += D[i + 1]; e += D[i + 2]; }
                int o = (y * w + x) * 4;
                r.D[o] = (byte)(b / n); r.D[o + 1] = (byte)(g / n); r.D[o + 2] = (byte)(e / n);
            }
        }
        return r;
    }
}

static class Clock {
    static readonly Stopwatch watch = Stopwatch.StartNew();
    static readonly double startedAt = (DateTime.UtcNow - new DateTime(1970, 1, 1)).TotalSeconds;
    /// <summary>Seconds</summary>
    public static double Now { get { return watch.Elapsed.TotalSeconds; } }
    /// <summary>Milliseconds on the clock that the app uses too</summary>
    public static double Wall(double at) { return (startedAt + at) * 1000; }
}

/// <summary>What a window looked like at one moment. Only good until the camera takes the next one.</summary>
unsafe class Shot {
    public Size Window;
    public Rectangle Have; // the part of the window there is a picture of
    public double At;
    public int Dpi;
    public byte* Bits;
    public int Stride;

    public Pix Cut(Rectangle r) {
        r = Rectangle.Intersect(r, Have);
        if (r.Width < 1 || r.Height < 1) return new Pix(1, 1);
        Pix p = new Pix(r.Width, r.Height);
        for (int y = 0; y < r.Height; y++) Marshal.Copy(new IntPtr(Bits + (r.Y - Have.Y + y) * Stride + (r.X - Have.X) * 4), p.D, y * r.Width * 4, r.Width * 4);
        return p;
    }

    /// <summary>A bitmap on the same memory, so also only good for now</summary>
    public Bitmap AsBitmap() { return new Bitmap(Have.Width, Have.Height, Stride, PixelFormat.Format32bppRgb, new IntPtr(Bits)); }
}

/// <summary>Takes pictures of a window again and again without asking for new memory each time</summary>
unsafe class Camera {
    [StructLayout(LayoutKind.Sequential)] struct Head { public int Size, W, H; public short Planes, Bits; public int Compression, ImageSize, X, Y, Used, Important; }
    [DllImport("gdi32.dll")] static extern IntPtr CreateDIBSection(IntPtr dc, ref Head head, uint usage, out IntPtr bits, IntPtr section, uint offset);
    [DllImport("gdi32.dll")] static extern IntPtr CreateCompatibleDC(IntPtr dc);
    [DllImport("gdi32.dll")] static extern bool DeleteDC(IntPtr dc);
    [DllImport("gdi32.dll")] static extern IntPtr SelectObject(IntPtr dc, IntPtr o);
    [DllImport("gdi32.dll")] static extern bool DeleteObject(IntPtr o);
    [DllImport("gdi32.dll")] static extern bool BitBlt(IntPtr to, int x, int y, int w, int h, IntPtr from, int fx, int fy, uint how);
    [DllImport("gdi32.dll")] static extern bool GdiFlush();
    [DllImport("user32.dll")] static extern IntPtr GetDC(IntPtr h);
    [DllImport("user32.dll")] static extern int ReleaseDC(IntPtr h, IntPtr dc);
    [DllImport("user32.dll")] static extern bool PrintWindow(IntPtr h, IntPtr dc, uint flags);

    IntPtr dc, bitmap, old, bits;
    Size size;
    double checkedAt = -1;
    IntPtr checkedWindow;
    bool isClear;
    /// <summary>How long a picture of the last kind takes to arrive</summary>
    public double Delay = 0.017;

    void Prepare(int w, int h) {
        if (size.Width == w && size.Height == h) return;
        if (dc != IntPtr.Zero) { SelectObject(dc, old); DeleteObject(bitmap); DeleteDC(dc); }
        dc = CreateCompatibleDC(IntPtr.Zero);
        Head head = new Head { Size = 40, W = w, H = -h, Planes = 1, Bits = 32 };
        bitmap = CreateDIBSection(dc, ref head, 0, out bits, IntPtr.Zero, 0);
        if (bitmap == IntPtr.Zero) { DeleteDC(dc); dc = IntPtr.Zero; size = Size.Empty; throw new Fail("FAILED"); }
        old = SelectObject(dc, bitmap);
        size = new Size(w, h);
    }

    Shot Make(Size window, Rectangle have, int dpi, double at, int x = 0, int y = 0) {
        GdiFlush();
        return new Shot { Window = window, Have = have, Dpi = dpi, At = at, Stride = size.Width * 4, Bits = (byte*)bits + y * size.Width * 4 + x * 4 };
    }

    public Shot FromScreen(Rectangle window, Rectangle part, int dpi) {
        Prepare(part.Width, part.Height);
        double at = Clock.Now; // what is on the screen is copied at once
        // Asked for each time: Windows takes it back when the thread that asked for it ends, such as the one that records
        IntPtr screen = GetDC(IntPtr.Zero);
        bool isCopied = BitBlt(dc, 0, 0, part.Width, part.Height, screen, window.X + part.X, window.Y + part.Y, 0xCC0020);
        ReleaseDC(IntPtr.Zero, screen);
        if (!isCopied) throw new Fail("FAILED");
        Delay = 0.017;
        return Make(window.Size, part, dpi, at);
    }

    /// <summary>Of a window that may be covered. Faster straight from the screen while nothing is in front of it.</summary>
    public Shot FromWindow(IntPtr h, Rectangle part) {
        Rectangle whole = Win.Whole(h);
        int dpi = Win.Dpi(h);
        if (part.IsEmpty) part = new Rectangle(Point.Empty, whole.Size);
        if (Clock.Now - checkedAt > 0.4 || checkedWindow != h) { checkedAt = Clock.Now; checkedWindow = h; isClear = Win.IsUncovered(h, whole); }
        if (isClear) return FromScreen(whole, part, dpi);
        if (Win.OwnScale(h) != 1) using (Bitmap b = Win.Print(h, whole)) return FromBitmap(b, dpi);
        Rectangle outer = Win.Outer(h);
        Prepare(outer.Width, outer.Height);
        if (!PrintWindow(h, dc, 2)) throw new Fail("NO_WINDOW");
        Delay = 0.036; // it waits for the window to draw itself, so the picture is from just now
        return Make(whole.Size, new Rectangle(Point.Empty, whole.Size), dpi, Clock.Now, whole.X - outer.X, whole.Y - outer.Y);
    }

    public Shot FromBitmap(Bitmap b, int dpi) {
        Prepare(b.Width, b.Height);
        BitmapData d = b.LockBits(new Rectangle(0, 0, b.Width, b.Height), ImageLockMode.ReadOnly, PixelFormat.Format32bppRgb);
        for (int y = 0; y < b.Height; y++) Copy((byte*)d.Scan0 + y * d.Stride, (byte*)bits + y * b.Width * 4, b.Width);
        b.UnlockBits(d);
        return Make(b.Size, new Rectangle(Point.Empty, b.Size), dpi, Clock.Now);
    }
    static void Copy(byte* from, byte* to, int count) { uint* f = (uint*)from, t = (uint*)to; for (int i = 0; i < count; i++) t[i] = f[i]; }
}

/// <summary>A part of the window: always at the same place in it, or next to a picture</summary>
class Area {
    public double X, Y, W, H;
    public Anchor On;

    public static Area From(Dictionary<string, object> a) {
        if (a == null) return null;
        var on = Ask.Get(a, "on") as Dictionary<string, object>;
        return new Area { X = Ask.Num(a, "x", 0), Y = Ask.Num(a, "y", 0), W = Ask.Num(a, "w", 1), H = Ask.Num(a, "h", 1), On = on == null ? null : Anchor.Of(on) };
    }

    /// <summary>Where it is now. Empty when the picture it belongs to is not there.</summary>
    public Rectangle In(Shot shot) {
        Rectangle all = new Rectangle(Point.Empty, shot.Window);
        if (On == null) return InWindow(all);
        Match m = On.Find(shot);
        if (m == null) return Rectangle.Empty;
        return Rectangle.Intersect(all, new Rectangle(m.X + (int)Math.Round(X * m.Scale), m.Y + (int)Math.Round(Y * m.Scale), (int)Math.Round(W * m.Scale), (int)Math.Round(H * m.Scale)));
    }

    public Rectangle InWindow(Rectangle window) {
        return Rectangle.Intersect(window, new Rectangle(window.X + (int)(X * window.Width), window.Y + (int)(Y * window.Height), (int)Math.Ceiling(W * window.Width), (int)Math.Ceiling(H * window.Height)));
    }
    public double Scale { get { return On == null ? 1 : On.Scale; } }
}

/// <summary>
/// A picture that never changes, such as the corner of a panel. Areas next to it move and grow with it,
/// so a game can be resized. Once its size is known, looking for it again is quick.
/// </summary>
class Anchor {
    const double Enough = 0.8, EnoughLikely = 0.75; // less is asked for at a size that makes sense
    const double SearchEvery = 0.15, KnownEvery = 0.5, AgainEvery = 6, AllEvery = 20, Slice = 0.03;
    static readonly Dictionary<string, Anchor> All = new Dictionary<string, Anchor>();
    /// <summary>A look of many: then it searches a few sizes now and goes on at the next look, so that nothing stands still</summary>
    public static bool IsHurried;

    string file;
    Size madeIn;          // the window it was captured in
    Size window;          // the one the size below was found in
    double foundScale;    // 0: not known for this window yet
    Match home;           // where it is, or was the last time
    Queue<double> sizes;  // still to be tried
    double lookedAt, knownAt, allAt;
    public double Scale { get { return foundScale == 0 ? 1 : foundScale; } }

    public static Anchor Of(Dictionary<string, object> on) {
        string file = Ask.Str(on, "file");
        Anchor a;
        if (!All.TryGetValue(file, out a)) {
            if (All.Count > 100) All.Clear();
            All[file] = a = new Anchor { file = file, madeIn = new Size(Math.Max(1, Ask.Int(on, "winW")), Math.Max(1, Ask.Int(on, "winH"))) };
        }
        return a;
    }
    void Reset() { home = null; sizes = null; lookedAt = knownAt = allAt = -99; }
    /// <summary>For single pictures from a file, which have nothing to do with each other</summary>
    public static void Forget() { foreach (Anchor a in All.Values) a.Reset(); }

    Match Best(Vision.Img image, double scale, double enough = Enough) {
        Vision.Picture p = Program.Load(file, scale);
        if (p == null || p.Image.W > image.W || p.Image.H > image.H) return null;
        Spot s = p.Search(image, false).FirstOrDefault();
        return s.Score < enough ? null : new Match { X = s.X, Y = s.Y, W = p.Image.W, H = p.Image.H, Score = s.Score, Scale = scale };
    }

    public Match Find(Shot shot) {
        if (window != shot.Window) { window = shot.Window; foundScale = 0; Reset(); }
        if (home != null) { // panels mostly come back to the same place
            Vision.Picture p = Program.Load(file, home.Scale);
            Rectangle r = Rectangle.Intersect(shot.Have, new Rectangle(home.X - 4, home.Y - 4, p.Image.W + 8, p.Image.H + 8));
            if (r.Width >= p.Image.W && r.Height >= p.Image.H) {
                Spot s = p.Near(new Vision.Img(shot.Cut(r), false), home.X - r.X, home.Y - r.Y, 3, false);
                if (s.Score >= EnoughLikely) { knownAt = shot.At; return home = new Match { X = s.X + r.X, Y = s.Y + r.Y, W = p.Image.W, H = p.Image.H, Score = s.Score, Scale = home.Scale }; }
            }
        }
        bool isAll = !IsHurried && shot.At - allAt > AllEvery;
        if (!isAll && shot.At - lookedAt < (home != null && IsHurried ? KnownEvery : SearchEvery)) return null;
        lookedAt = shot.At;
        double started = Clock.Now;
        Vision.Img image = new Vision.Img(shot.Cut(shot.Have), false);
        if (foundScale != 0) {
            Match m = Best(image, foundScale, EnoughLikely);
            if (m != null) { knownAt = shot.At; return home = Moved(m, shot); }
            // Games can also change the size of their panels in a window that stays as it is
            if (!isAll && shot.At - knownAt < AgainEvery) return null;
        }
        if (isAll) { allAt = shot.At; sizes = null; }
        // Most games grow with their window, or not at all. These are tried each time, the others in turn, the nearest first.
        double[] likely = new[] { 1, shot.Window.Height / (double)madeIn.Height, shot.Window.Width / (double)madeIn.Width }.Select(x => Math.Round(x, 2)).Distinct().ToArray();
        if (sizes == null || sizes.Count == 0) sizes = new Queue<double>(Program.AllSizes.Except(likely).OrderBy(x => likely.Min(y => Math.Abs(Math.Log(x / y)))));
        for (int i = 0; i < likely.Length || sizes.Count > 0; i++) {
            if (i == likely.Length) started = Clock.Now;
            Match m = i < likely.Length ? Best(image, likely[i], EnoughLikely) : Best(image, sizes.Dequeue());
            if (m != null) {
                // A neighbouring size may fit better still
                double scale = m.Scale;
                foreach (double near in new[] { 0.97, 0.985, 1.015, 1.03 }) {
                    Match n = Best(image, scale * near);
                    if (n != null && n.Score > m.Score) m = n;
                }
                foundScale = m.Scale;
                knownAt = shot.At;
                sizes = null;
                return home = Moved(m, shot);
            }
            if (!isAll && i >= likely.Length && Clock.Now - started > Slice) break;
        }
        if (sizes.Count == 0) knownAt = shot.At;
        return null;
    }
    static Match Moved(Match m, Shot shot) { if (m != null) { m.X += shot.Have.X; m.Y += shot.Have.Y; } return m; }
}

/// <summary>One number that is read from the window</summary>
class Sensor {
    const double BarLine = 0.35;  // share of a line of a bar that has to have the color
    const double SpotLine = 0.08; // the same for something small

    public string Name, Kind, Dir;
    Area area, from;
    int[][] colors;
    int tolerance, sizePercent;
    double min;
    List<Dictionary<string, object>> looks;
    readonly CopyFinder copy = new CopyFinder();
    Digits digits;

    // The result
    public double? Value;
    public bool Seen;
    public Rectangle Where;       // the area it was read in
    public Rectangle Hit;         // what was found in there, if it has a place

    /// <summary>"copy": how large it turned out to be, in percent</summary>
    /// <summary>"number": what is written there, with ? for a sign that is not known</summary>
    public string Text { get { return Kind == "number" ? digits.Text : null; } }
    public int Size { get { return Kind == "copy" ? (sizePercent > 0 ? sizePercent : (int)Math.Round(copy.Size * 100)) : 0; } }
    bool IsUpright { get { return Dir == "up" || Dir == "down"; } }
    bool IsBackwards { get { return Dir == "up" || Dir == "left"; } }
    public bool NeedsAll { get { return Kind == "picture" || (area != null && area.On != null) || (from != null && from.On != null); } }
    public IEnumerable<Area> Areas { get { return new[] { area, from }.Where(a => a != null); } }

    public static Sensor From(Dictionary<string, object> q) {
        return new Sensor {
            Name = Ask.Str(q, "name"), Kind = Ask.Str(q, "kind"), Dir = Ask.Str(q, "dir"),
            area = Area.From(Ask.Get(q, "area") as Dictionary<string, object>), from = Area.From(Ask.Get(q, "from") as Dictionary<string, object>),
            colors = ((IEnumerable)Ask.Get(q, "colors") ?? new object[0]).Cast<IEnumerable>().Select(c => c.Cast<object>().Select(Convert.ToInt32).ToArray()).ToArray(),
            digits = Ask.Str(q, "kind") == "number" ? new Digits(Ask.List(q, "signs")) : null,
            tolerance = Ask.Int(q, "tolerance"), sizePercent = Ask.Int(q, "size"), min = Ask.Num(q, "min", 0.8), looks = Ask.List(q, "looks")
        };
    }

    public void Read(Shot shot) {
        Seen = false;
        Hit = Rectangle.Empty;
        if (Kind == "share") Value = 0; // also when the panel it belongs to is gone. The others keep their last number.
        Where = area.In(shot);
        if (Where.Width < 2 || Where.Height < 2) return;
        if (Kind == "picture") ReadPicture(shot);
        else if (Kind == "copy") ReadCopy(shot);
        else if (Kind == "number") ReadNumber(shot);
        else ReadColor(shot.Cut(Where));
    }

    // 0 to 100 from where it begins
    double Percent(double at, double length) { return 100 * Math.Max(0, Math.Min(1, IsBackwards ? 1 - at / length : at / length)); }

    void ReadColor(Pix p) {
        int lines = IsUpright ? p.H : p.W, across = IsUpright ? p.W : p.H;
        int[] count = new int[lines];
        long all = 0;
        for (int y = 0, i = 0; y < p.H; y++) {
            for (int x = 0; x < p.W; x++, i += 4) {
                foreach (int[] c in colors) {
                    if (Math.Abs(p.D[i + 2] - c[0]) > tolerance || Math.Abs(p.D[i + 1] - c[1]) > tolerance || Math.Abs(p.D[i] - c[2]) > tolerance) continue;
                    count[IsUpright ? y : x]++;
                    all++;
                    break;
                }
            }
        }
        if (Kind == "share") {
            Value = 100.0 * all / (p.W * p.H);
            Seen = all > 0;
            return;
        }
        if (Kind == "bar") {
            // The line of the right color that is farthest from where the bar begins
            int far = -1;
            for (int i = 0; i < lines; i++) {
                int line = IsBackwards ? lines - 1 - i : i;
                if (count[line] >= Math.Max(1, BarLine * across)) far = i;
            }
            Value = 100.0 * (far + 1) / lines;
            Seen = far >= 0;
            return;
        }
        // The middle of the strongest band of lines
        int top = 0;
        for (int i = 1; i < lines; i++) if (count[i] > count[top]) top = i;
        if (all < 3 || count[top] < Math.Max(1, SpotLine * across)) return;
        int a = top, b = top;
        for (int i = top, gap = 0; i >= 0 && gap <= 2; i--) if (count[i] >= 0.35 * count[top]) { a = i; gap = 0; } else gap++;
        for (int i = top, gap = 0; i < lines && gap <= 2; i++) if (count[i] >= 0.35 * count[top]) { b = i; gap = 0; } else gap++;
        double sum = 0, weight = 0;
        for (int i = a; i <= b; i++) { sum += (i + 0.5) * count[i]; weight += count[i]; }
        Value = Percent(sum / weight, lines);
        Seen = true;
        Hit = IsUpright ? new Rectangle(Where.X, Where.Y + a, Where.Width, b - a + 1) : new Rectangle(Where.X + a, Where.Y, b - a + 1, Where.Height);
    }

    void ReadPicture(Shot shot) {
        var fitting = looks.Where(l => Ask.Int(l, "dpi") == shot.Dpi).ToList();
        if (fitting.Count == 0) throw new Fail("OTHER_SIZE");
        Vision.Img image = new Vision.Img(shot.Cut(Where), false);
        Match best = null;
        foreach (var look in fitting) {
            Vision.Picture p = Program.Load(Ask.Str(look, "file"), area.Scale);
            if (p == null || p.Image.W > image.W || p.Image.H > image.H) continue;
            Spot s = p.Search(image, false).FirstOrDefault();
            if (s.Score >= min && (best == null || s.Score > best.Score)) best = new Match { X = s.X, Y = s.Y, W = p.Image.W, H = p.Image.H, Score = s.Score };
        }
        if (best == null) return;
        Value = IsUpright ? Percent(best.Y + best.H / 2.0, Where.Height) : Percent(best.X + best.W / 2.0, Where.Width);
        Seen = true;
        Hit = new Rectangle(Where.X + best.X, Where.Y + best.Y, best.W, best.H);
    }

    void ReadNumber(Shot shot) {
        Rectangle hit;
        double? number = digits.Read(shot.Cut(Where), colors, tolerance, out hit);
        if (hit.Width > 0) Hit = new Rectangle(Where.X + hit.X, Where.Y + hit.Y, hit.Width, hit.Height);
        if (number == null) return;
        Value = number;
        Seen = true;
    }
    /// <summary>"number": what is written there right now is `says`</summary>
    public object Learn(Shot shot, string says) {
        Where = area.In(shot);
        return digits.Learn(shot.Cut(Where), colors, tolerance, says);
    }

    void ReadCopy(Shot shot) {
        Rectangle source = from.In(shot);
        if (source.Width < 8 || source.Height < 8) return;
        RectangleF hit;
        double? at = copy.Find(shot.Cut(source), shot.Cut(Where), IsUpright, sizePercent / 100.0, colors, tolerance, shot.At, out hit);
        if (at == null) return;
        Value = Percent(at.Value, 1);
        Seen = true;
        Hit = new Rectangle(Where.X + (int)hit.X, Where.Y + (int)hit.Y, (int)hit.Width, (int)hit.Height);
    }
}

/// <summary>
/// Cuts a thing out of one part of the window, such as the fish that a game shows large, and finds the
/// same thing in another part. So nothing has to be captured before, and it may be another one each time.
/// </summary>
class CopyFinder {
    const int Work = 120;         // the longer side of the area is made this small: same work for any window
    const double TooDifferent = 60;
    static readonly double[] Sizes = { 0.28, 0.35, 0.43, 0.52, 0.64, 0.8, 1 };
    static readonly int[] Tilts = { 0, -18, 18 };

    double size;                  // found out by itself
    public double Size { get { return size; } }
    readonly Dictionary<double, double> sizeScores = new Dictionary<double, double>();
    double[] sizes = Sizes;       // the ones that are still possible
    int sizeLooks;
    double last, lastAt = -99;

    class Cut { public int W, H; public float[] D; public bool[] On; public int Count; }

    /// <summary>The middle of it along the area, 0 to 1, or null</summary>
    public double? Find(Pix source, Pix area, bool isUpright, double fixedSize, int[][] background, int tolerance, double now, out RectangleF hit) {
        hit = RectangleF.Empty;
        bool[] mask;
        Rectangle box;
        if (!CutOut(source, background, tolerance, out mask, out box)) return null;

        double k = Math.Min(1, Work / (double)Math.Max(area.W, area.H));
        Pix small = area.Resize(Math.Max(4, (int)Math.Round(area.W * k)), Math.Max(4, (int)Math.Round(area.H * k)));
        bool isNear = now - lastAt < 0.5;
        double use = fixedSize > 0 ? fixedSize : size;
        double best = double.MaxValue, bestError = double.MaxValue, bestAt = 0;
        RectangleF bestHit = RectangleF.Empty;
        foreach (double s in use > 0 ? new[] { use } : sizes) {
            Cut cut = Shrink(source, mask, box, s * k);
            if (cut == null || cut.W > small.W + 2) continue;
            double sizeBest = double.MaxValue, sizeSum = 0;
            int sizeCount = 0;
            foreach (int tilt in Tilts) {
                Cut c = tilt == 0 ? cut : Turn(cut, tilt);
                if (c.Count < 12) continue;
                // It may stick out a little at both ends
                int outX = isUpright ? 0 : c.W / 2, outY = isUpright ? c.H / 2 : 0;
                for (int y = -outY; y <= small.H - c.H + outY; y++) {
                    for (int x = -outX; x <= small.W - c.W + outX; x++) {
                        double at = isUpright ? (y + c.H / 2.0) / small.H : (x + c.W / 2.0) / small.W;
                        // Things do not jump. Something alike farther away has to fit much better.
                        double extra = isNear ? 80 * Math.Max(0, Math.Abs(at - last) - 0.04) : 0;
                        double limit = use > 0 ? Math.Min(255, best - extra) : 255;
                        if (limit <= 0) continue;
                        double error = Compare(small, c, x, y, limit);
                        sizeSum += error;
                        sizeCount++;
                        if (error < sizeBest) sizeBest = error;
                        if (error + extra >= best) continue;
                        best = error + extra;
                        bestError = error;
                        bestAt = at;
                        bestHit = new RectangleF((float)(x / k), (float)(y / k), (float)(c.W / k), (float)(c.H / k));
                    }
                }
            }
            if (use == 0 && sizeCount > 0) {
                // A small thing fits nearly anywhere. At the right size one place is much better than the others.
                double sum;
                sizeScores.TryGetValue(s, out sum);
                sizeScores[s] = sum + sizeBest * sizeBest / (sizeSum / sizeCount);
            }
        }
        // After a few looks it is clear how large the thing is in there
        if (use == 0 && bestError < TooDifferent && ++sizeLooks % 5 == 0) {
            double found = sizeScores.OrderBy(p => p.Value).First().Key;
            if (sizeLooks >= 10) size = found;
            else sizes = new[] { 0.88, 0.94, 1, 1.06, 1.13 }.Select(f => found * f).ToArray(); // and now more exactly
            sizeScores.Clear();
        }
        if (bestError >= TooDifferent) return null;
        last = bestAt;
        lastAt = now;
        hit = bestHit;
        return Math.Max(0, Math.Min(1, bestAt));
    }

    static double Compare(Pix area, Cut c, int x, int y, double limit) {
        double sum = 0, most = limit * limit * 3 * c.Count;
        int n = 0;
        for (int j = 0; j < c.H; j++) {
            int row = Math.Max(0, Math.Min(area.H - 1, y + j)) * area.W;
            for (int i = 0; i < c.W; i++) {
                int o = j * c.W + i;
                if (!c.On[o]) continue;
                int a = (row + Math.Max(0, Math.Min(area.W - 1, x + i))) * 4;
                float b = area.D[a] - c.D[o * 3], g = area.D[a + 1] - c.D[o * 3 + 1], r = area.D[a + 2] - c.D[o * 3 + 2];
                sum += b * b + g * g + r * r;
                n++;
            }
            if (sum > most) return 999;
        }
        return Math.Sqrt(sum / (3 * Math.Max(1, n)));
    }

    // What is in the middle and looks different from everything along the edge
    static bool CutOut(Pix p, int[][] background, int tolerance, out bool[] mask, out Rectangle box) {
        int w = p.W, h = p.H, ring = Math.Max(1, Math.Min(w, h) / 14), total = 0;
        box = Rectangle.Empty;
        int[] cells = new int[4096];
        long[] sums = new long[4096 * 3];
        for (int y = 0; y < h; y++) {
            for (int x = 0; x < w; x++) {
                if (x >= ring && x < w - ring && y >= ring && y < h - ring) { x = w - ring - 1; continue; }
                int i = (y * w + x) * 4, cell = (p.D[i] >> 4) << 8 | (p.D[i + 1] >> 4) << 4 | p.D[i + 2] >> 4;
                cells[cell]++;
                for (int c = 0; c < 3; c++) sums[cell * 3 + c] += p.D[i + c];
                total++;
            }
        }
        List<int[]> known = background.Select(c => new[] { c[2], c[1], c[0] }).ToList();
        for (int c = 0; c < 4096; c++) if (cells[c] >= Math.Max(2, total / 100)) known.Add(new[] { (int)(sums[c * 3] / cells[c]), (int)(sums[c * 3 + 1] / cells[c]), (int)(sums[c * 3 + 2] / cells[c]) });
        int reach = Math.Max(10, tolerance / 2);
        bool[] on = new bool[w * h];
        for (int n = 0, i = 0; n < on.Length; n++, i += 4) {
            bool isKnown = false;
            foreach (int[] c in known) if (Math.Abs(p.D[i] - c[0]) <= reach && Math.Abs(p.D[i + 1] - c[1]) <= reach && Math.Abs(p.D[i + 2] - c[2]) <= reach) { isKnown = true; break; }
            on[n] = !isKnown;
        }
        on = Grow(Grow(on, w, h, 1, false), w, h, 1, true); // single dots go
        on = Grow(Grow(on, w, h, 3, true), w, h, 3, false); // small holes close

        // The largest thing
        mask = null;
        int[] label = new int[w * h];
        Stack<int> open = new Stack<int>();
        int bestCount = 0, bestLabel = 0, next = 0;
        for (int s = 0; s < on.Length; s++) {
            if (!on[s] || label[s] != 0) continue;
            int count = 0, x0 = w, y0 = h, x1 = 0, y1 = 0;
            label[s] = ++next;
            open.Push(s);
            while (open.Count > 0) {
                int n = open.Pop(), x = n % w, y = n / w;
                count++;
                if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
                if (x > 0 && on[n - 1] && label[n - 1] == 0) { label[n - 1] = next; open.Push(n - 1); }
                if (x < w - 1 && on[n + 1] && label[n + 1] == 0) { label[n + 1] = next; open.Push(n + 1); }
                if (y > 0 && on[n - w] && label[n - w] == 0) { label[n - w] = next; open.Push(n - w); }
                if (y < h - 1 && on[n + w] && label[n + w] == 0) { label[n + w] = next; open.Push(n + w); }
            }
            if (count > bestCount) { bestCount = count; bestLabel = next; box = Rectangle.FromLTRB(x0, y0, x1 + 1, y1 + 1); }
        }
        if (bestCount < 0.02 * w * h) return false;
        mask = label.Select(l => l == bestLabel).ToArray();
        return true;
    }

    // Everything within reach of a pixel becomes on (or off)
    static bool[] Grow(bool[] m, int w, int h, int reach, bool isOn) {
        bool[] a = (bool[])m.Clone(), b = new bool[m.Length];
        for (int y = 0; y < h; y++) for (int x = 0; x < w; x++) if (m[y * w + x] == isOn) for (int i = Math.Max(0, x - reach); i <= Math.Min(w - 1, x + reach); i++) a[y * w + i] = isOn;
        Array.Copy(a, b, a.Length);
        for (int y = 0; y < h; y++) for (int x = 0; x < w; x++) if (a[y * w + x] == isOn) for (int j = Math.Max(0, y - reach); j <= Math.Min(h - 1, y + reach); j++) b[j * w + x] = isOn;
        return b;
    }

    static Cut Shrink(Pix p, bool[] mask, Rectangle box, double k) {
        int w = Math.Max(5, (int)Math.Round(box.Width * k)), h = Math.Max(5, (int)Math.Round(box.Height * k));
        // A margin, so that it can be turned
        const int edge = 3;
        Cut c = new Cut { W = w + 2 * edge, H = h + 2 * edge };
        c.D = new float[c.W * c.H * 3];
        c.On = new bool[c.W * c.H];
        for (int y = 0; y < h; y++) {
            int y0 = box.Y + y * box.Height / h, y1 = Math.Max(y0 + 1, box.Y + (y + 1) * box.Height / h);
            for (int x = 0; x < w; x++) {
                int x0 = box.X + x * box.Width / w, x1 = Math.Max(x0 + 1, box.X + (x + 1) * box.Width / w), n = 0;
                float b = 0, g = 0, r = 0;
                for (int j = y0; j < y1; j++) for (int i = x0; i < x1; i++) {
                    if (!mask[j * p.W + i]) continue;
                    int o = (j * p.W + i) * 4;
                    b += p.D[o]; g += p.D[o + 1]; r += p.D[o + 2];
                    n++;
                }
                if (n * 2 < (y1 - y0) * (x1 - x0)) continue;
                int t = (y + edge) * c.W + x + edge;
                c.On[t] = true;
                c.Count++;
                c.D[t * 3] = b / n; c.D[t * 3 + 1] = g / n; c.D[t * 3 + 2] = r / n;
            }
        }
        return c.Count < 12 ? null : c;
    }

    static Cut Turn(Cut c, int degrees) {
        double a = degrees * Math.PI / 180, cos = Math.Cos(a), sin = Math.Sin(a), mx = (c.W - 1) / 2.0, my = (c.H - 1) / 2.0;
        Cut r = new Cut { W = c.W, H = c.H, D = new float[c.D.Length], On = new bool[c.On.Length] };
        for (int y = 0; y < c.H; y++) for (int x = 0; x < c.W; x++) {
            int fx = (int)Math.Round(mx + (x - mx) * cos - (y - my) * sin), fy = (int)Math.Round(my + (x - mx) * sin + (y - my) * cos);
            if (fx < 0 || fy < 0 || fx >= c.W || fy >= c.H || !c.On[fy * c.W + fx]) continue;
            int t = y * c.W + x, f = fy * c.W + fx;
            r.On[t] = true;
            r.Count++;
            for (int i = 0; i < 3; i++) r.D[t * 3 + i] = c.D[f * 3 + i];
        }
        return r;
    }
}
