// Reads a number that is written on the screen. Part of ScreenFinder.exe.
// Games draw their digits only a few pixels wide and in fonts of their own, which text recognition cannot
// read. So each sign is learned once from the window itself: somebody says what is written there right now.
using System;
using System.Collections.Generic;
using System.Drawing;
using System.Globalization;
using System.Linq;
using System.Text;
using System.Text.RegularExpressions;
using Found = System.Text.RegularExpressions.Match;

/// <summary>The shape of one sign, no matter how large: how much of each cell of a grid has the color</summary>
class Sign {
    const int Columns = 10, Rows = 14, Steps = 15;
    const double Half = 0.5, Faint = 0.25;

    public string Text;
    double wide, top, high; // in heights of the line, so that a dot is not taken for a large block
    int[] cells;
    public Rectangle At;

    /// <summary>"wide.top.high.cells" in percent, then one hexadecimal digit for each cell</summary>
    public static Sign From(string text, string shape) {
        string[] parts = shape.Split('.');
        if (parts.Length != 4 || parts[3].Length != Columns * Rows) throw new Fail("BAD_SIGN");
        return new Sign { Text = text, wide = int.Parse(parts[0]) / 100.0, top = int.Parse(parts[1]) / 100.0, high = int.Parse(parts[2]) / 100.0, cells = parts[3].Select(c => Convert.ToInt32(c.ToString(), 16)).ToArray() };
    }
    public string Shape { get { return string.Format("{0}.{1}.{2}.{3}", Math.Round(wide * 100), Math.Round(top * 100), Math.Round(high * 100), string.Concat(cells.Select(c => c.ToString("x")))); } }

    static Sign Of(double[] on, int w, int h, Rectangle at, RectangleF r, double lineTop, double lineHigh) {
        Sign s = new Sign { At = at, wide = r.Width / lineHigh, top = (r.Y - lineTop) / lineHigh, high = r.Height / lineHigh, cells = new int[Columns * Rows] };
        for (int j = 0; j < Rows; j++) for (int i = 0; i < Columns; i++) {
            double x0 = r.X + r.Width * i / (double)Columns, x1 = r.X + r.Width * (i + 1) / (double)Columns, y0 = r.Y + r.Height * j / (double)Rows, y1 = r.Y + r.Height * (j + 1) / (double)Rows, sum = 0;
            for (int y = Math.Max(0, (int)y0); y < Math.Min(h, Math.Ceiling(y1 - 1e-6)); y++) for (int x = Math.Max(0, (int)x0); x < Math.Min(w, Math.Ceiling(x1 - 1e-6)); x++)
                sum += on[y * w + x] * (Math.Min(x + 1, x1) - Math.Max(x, x0)) * (Math.Min(y + 1, y1) - Math.Max(y, y0));
            s.cells[j * Columns + i] = (int)Math.Round(Steps * Math.Min(1, sum / ((x1 - x0) * (y1 - y0))));
        }
        return s;
    }

    /// <summary>Where a sign really begins and ends. Smooth letters are drawn between the pixels, and only the paleness of their edge tells.</summary>
    static RectangleF Exact(double[] on, int w, int h, Rectangle r) {
        Func<int, double> column = x => x < 0 || x >= w ? 0 : Enumerable.Range(r.Y, r.Height).Max(y => on[y * w + x]);
        Func<int, double> row = y => y < 0 || y >= h ? 0 : Enumerable.Range(r.X, r.Width).Max(x => on[y * w + x]);
        Func<double, double> faint = v => v < Faint || v >= Half ? 0 : v;
        return RectangleF.FromLTRB(
            (float)(r.Left + 1 - column(r.Left) - faint(column(r.Left - 1))), (float)(r.Top + 1 - row(r.Top) - faint(row(r.Top - 1))),
            (float)(r.Right - 1 + column(r.Right - 1) + faint(column(r.Right))), (float)(r.Bottom - 1 + row(r.Bottom - 1) + faint(row(r.Bottom))));
    }

    /// <summary>How far the background is from the color of the signs: the middle of all pixels, most of which are background</summary>
    static double Ground(Pix p, int[][] colors) {
        int[] count = new int[256];
        for (int i = 0; i < p.D.Length; i += 4) count[colors.Min(c => Math.Max(Math.Abs(p.D[i + 2] - c[0]), Math.Max(Math.Abs(p.D[i + 1] - c[1]), Math.Abs(p.D[i] - c[2]))))]++;
        int sum = 0, v = 0;
        while (v < 255 && (sum += count[v]) < p.W * p.H * 0.6) v++;
        return v;
    }

    /// <summary>
    /// 0 for the same. Only the gap at the top makes a 4 out of a 9 in some fonts, so the spot with the largest
    /// difference counts more than all of it together.
    /// </summary>
    public double From(Sign o) {
        const int H = 2, W = 3;
        int sum = 0, most = 0;
        for (int i = 0; i < cells.Length; i++) sum += Math.Abs(cells[i] - o.cells[i]);
        for (int y = 0; y + H <= Rows; y++) for (int x = 0; x + W <= Columns; x++) {
            int part = 0;
            for (int j = 0; j < H; j++) for (int i = 0; i < W; i++) part += cells[(y + j) * Columns + x + i] - o.cells[(y + j) * Columns + x + i];
            most = Math.Max(most, Math.Abs(part));
        }
        return sum / (double)(Steps * cells.Length) + 0.5 * most / (Steps * H * W) + 0.4 * (Math.Abs(wide - o.wide) + Math.Abs(top - o.top) + Math.Abs(high - o.high));
    }

    /// <summary>The signs of one line from left to right: everything of the color, with a gap between two signs</summary>
    public static List<Sign> Cut(Pix p, int[][] colors, int tolerance) {
        // How much of a pixel belongs to a sign: 1 in its color, 0 in the one of the background, and in between at a smooth edge
        double reach = Math.Max(2.0 * tolerance, Math.Min(5.0 * tolerance, 0.9 * Ground(p, colors)));
        double[] on = new double[p.W * p.H];
        int[] column = new int[p.W];
        int all = 0;
        for (int y = 0, i = 0, at = 0; y < p.H; y++) for (int x = 0; x < p.W; x++, i += 4, at++) {
            foreach (int[] c in colors) {
                int off = Math.Max(Math.Abs(p.D[i + 2] - c[0]), Math.Max(Math.Abs(p.D[i + 1] - c[1]), Math.Abs(p.D[i] - c[2])));
                on[at] = Math.Max(on[at], Math.Min(1, 1.1 - off / reach));
            }
            if (on[at] < Half) continue;
            column[x]++;
            all++;
        }
        List<Sign> signs = new List<Sign>();
        if (all == 0 || all > 0.75 * on.Length) return signs; // the background has the same color right now
        List<Rectangle> places = new List<Rectangle>();
        for (int x = 0; x < p.W; x++) {
            if (column[x] == 0) continue;
            int end = x;
            while (end < p.W && column[end] > 0) end++;
            int first = p.H, last = -1;
            for (int y = 0; y < p.H; y++) for (int k = x; k < end; k++) if (on[y * p.W + k] >= Half) { first = Math.Min(first, y); last = y; }
            places.Add(Rectangle.FromLTRB(x, first, end, last + 1));
            x = end;
        }
        List<RectangleF> exact = places.Select(r => Exact(on, p.W, p.H, r)).ToList();
        double top = exact.Min(r => r.Top), high = exact.Max(r => r.Bottom) - top;
        for (int i = 0; i < places.Count; i++) signs.Add(Of(on, p.W, p.H, places[i], exact[i], top, high));
        return signs;
    }
}

/// <summary>The signs that were learned for one value</summary>
class Digits {
    // In the font of Minecraft no two digits are nearer than 0.31 (4 and 9). A digit that was never learned
    // must not be taken for one that looks alike, so rather none than a wrong one.
    const double Same = 0.22;  // at most this far from a learned sign
    const double Clear = 0.05; // and so much nearer than to any other one
    const double Alike = 0.1;  // this near is the same sign, whatever it was called
    public const int Most = 24;

    readonly List<Sign> known;
    public string Text = ""; // what was read, with ? for what is not known

    public Digits(List<Dictionary<string, object>> signs) { known = signs.Select(s => Sign.From(Ask.Str(s, "text"), Ask.Str(s, "shape"))).ToList(); }

    string Name(Sign s) {
        Sign best = null;
        double near = Same, next = 9;
        foreach (var group in known.GroupBy(k => k.Text)) {
            double d = group.Min(k => s.From(k));
            if (d < near) { if (best != null) next = Math.Min(next, near); near = d; best = group.First(); } else next = Math.Min(next, d);
        }
        return best == null || next - near < Clear ? null : best.Text;
    }

    /// <summary>The number, or null when something is there that is not known</summary>
    public double? Read(Pix p, int[][] colors, int tolerance, out Rectangle hit) {
        List<Sign> signs = Sign.Cut(p, colors, tolerance);
        hit = Rectangle.Empty;
        Text = "";
        if (signs.Count == 0 || signs.Count > Most) return null;
        hit = signs.Select(s => s.At).Aggregate(Rectangle.Union);
        foreach (Sign s in signs) Text += Name(s) ?? "?";
        return Text.Contains("?") ? null : Number(Text);
    }

    /// <summary>"x1,250" is 1250, "1.5K" is 1500, "12/20" is 12, and "1:05" is 65 seconds</summary>
    public static double? Number(string text) {
        Found m = Regex.Match(text, @"(\d+):(\d\d)(?::(\d\d))?");
        if (m.Success) {
            double a = double.Parse(m.Groups[1].Value), b = double.Parse(m.Groups[2].Value);
            return m.Groups[3].Success ? (a * 60 + b) * 60 + double.Parse(m.Groups[3].Value) : a * 60 + b;
        }
        m = Regex.Match(text, @"(-?)(\d[\d,]*(?:\.\d+)?)([KkMmBb]?)");
        double v;
        if (!m.Success || !double.TryParse(m.Groups[2].Value.Replace(",", ""), NumberStyles.AllowDecimalPoint, CultureInfo.InvariantCulture, out v)) return null;
        string unit = m.Groups[3].Value.ToUpperInvariant();
        return (m.Groups[1].Value == "-" ? -v : v) * (unit == "K" ? 1e3 : unit == "M" ? 1e6 : unit == "B" ? 1e9 : 1);
    }

    /// <summary>
    /// What is written there right now is `says`. Answers the signs that were not known yet. A number can change
    /// between looking and teaching, so the same sign may come under another name: then the newer one counts,
    /// and "wrong" has what it was called before. With both names it would never be read again.
    /// </summary>
    public object Learn(Pix p, int[][] colors, int tolerance, string says) {
        List<Sign> signs = Sign.Cut(p, colors, tolerance);
        string[] texts = says.Where(c => !char.IsWhiteSpace(c)).Select(c => c.ToString()).ToArray();
        object[] none = new object[0];
        if (signs.Count != texts.Length) return new { count = signs.Count, signs = none, wrong = none };
        for (int i = 0; i < texts.Length; i++) for (int j = i + 1; j < texts.Length; j++)
            if (texts[i] != texts[j] && signs[i].From(signs[j]) < Alike) return new { count = signs.Count, signs = none, wrong = none, alike = texts[i] + texts[j] };
        List<object> learned = new List<object>(), wrong = new List<object>();
        for (int i = 0; i < texts.Length; i++) {
            foreach (Sign k in known.Where(k => k.Text != texts[i] && signs[i].From(k) < Alike).ToList()) {
                known.Remove(k);
                wrong.Add(new { text = texts[i], was = k.Text, shape = k.Shape });
            }
            if (Name(signs[i]) == texts[i]) continue;
            signs[i].Text = texts[i];
            known.Add(signs[i]); // the same sign may come again in this number
            learned.Add(new { text = texts[i], shape = signs[i].Shape });
        }
        return new { count = signs.Count, signs = learned, wrong };
    }
}
