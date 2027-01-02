// Live control: looks up to 60 times a second and holds or lets go of keys and mouse buttons right away.
// It never moves the mouse. The keys themselves are pressed by the board or VirtualBoard.exe: this
// only says so ("do" events), and main.cjs passes it on. Part of ScreenFinder.exe.
//
// It ends by itself when its time is over, and when the app has not asked for its state for a while.
using System;
using System.Collections;
using System.Collections.Generic;
using System.Drawing;
using System.Globalization;
using System.Linq;
using System.Runtime.InteropServices;
using System.Threading;

/// <summary>The small calculator for formulas. The steps are made by compile() in src/services/formula.js.</summary>
class Formula {
    class Step { public string Op, Name; public double Number; }
    readonly List<Step> steps = new List<Step>();
    static readonly Random random = new Random();

    public static Formula From(object raw) {
        IEnumerable list = raw as IEnumerable;
        if (list == null) return null;
        Formula f = new Formula();
        foreach (object o in list) {
            string s = o as string;
            if (s == null) f.steps.Add(new Step { Op = "#", Number = Convert.ToDouble(o, CultureInfo.InvariantCulture) });
            else if (s[0] == '$') f.steps.Add(new Step { Op = "$", Name = s.Substring(1) });
            else if (s[0] == '@') { string[] p = s.Split(' '); f.steps.Add(new Step { Op = p[0], Name = p[1] }); }
            else f.steps.Add(new Step { Op = s });
        }
        return f.steps.Count == 0 ? null : f;
    }

    public double Work(Func<string, double> value, Func<string, Track> track, double now) {
        double[] s = new double[steps.Count + 1];
        int n = 0;
        foreach (Step step in steps) {
            double a, b;
            switch (step.Op) {
                case "#": s[n++] = step.Number; break;
                case "$": s[n++] = value(step.Name); break;
                case "@seen": s[n++] = track(step.Name).IsSeen ? 1 : 0; break;
                case "@age": s[n++] = now - track(step.Name).SeenAt; break;
                case "@speed": s[n++] = track(step.Name).Speed; break;
                case "@ahead": s[n - 1] = track(step.Name).Value + track(step.Name).Speed * s[n - 1]; break;
                case "@eta": s[n - 1] = track(step.Name).TimeTo(s[n - 1]); break;
                case "neg": s[n - 1] = -s[n - 1]; break;
                case "not": s[n - 1] = s[n - 1] == 0 ? 1 : 0; break;
                case "abs": s[n - 1] = Math.Abs(s[n - 1]); break;
                case "round": s[n - 1] = Math.Floor(s[n - 1] + 0.5); break;
                case "floor": s[n - 1] = Math.Floor(s[n - 1]); break;
                case "ceil": s[n - 1] = Math.Ceiling(s[n - 1]); break;
                case "clamp": n -= 2; s[n - 1] = Math.Max(s[n], Math.Min(s[n + 1], s[n - 1])); break;
                case "if": n -= 2; s[n - 1] = s[n - 1] != 0 ? s[n] : s[n + 1]; break;
                default:
                    b = s[--n]; a = s[n - 1];
                    s[n - 1] = Two(step.Op, a, b);
                    break;
            }
            if (double.IsNaN(s[n - 1]) || double.IsInfinity(s[n - 1])) s[n - 1] = 0;
        }
        return n > 0 ? s[0] : 0;
    }

    static double Two(string op, double a, double b) {
        switch (op) {
            case "+": return a + b;
            case "-": return a - b;
            case "*": return a * b;
            case "/": return a / b;
            case "%": return a - b * Math.Floor(a / b);
            case "^": return Math.Pow(a, b);
            case "<": return a < b ? 1 : 0;
            case "<=": return a <= b ? 1 : 0;
            case ">": return a > b ? 1 : 0;
            case ">=": return a >= b ? 1 : 0;
            case "=": return Math.Abs(a - b) < 1e-9 ? 1 : 0;
            case "!=": return Math.Abs(a - b) >= 1e-9 ? 1 : 0;
            case "and": return a != 0 && b != 0 ? 1 : 0;
            case "or": return a != 0 || b != 0 ? 1 : 0;
            case "min": return Math.Min(a, b);
            case "max": return Math.Max(a, b);
            case "random": return a + random.NextDouble() * (b - a);
        }
        throw new Fail("FAILED");
    }
}

/// <summary>A reading over time: how fast it changes, and when it will get somewhere</summary>
class Track {
    const double Smooth = 0.028;  // seconds. Keeps about half of the old speed from one look to the next.
    const double Line = 0.12;     // a straight line through this much of the past says where it goes
    const double Gone = 0.3;      // after this long without it, its old speed means nothing

    public double Value, SeenAt, Speed;
    public bool IsSeen;
    bool hasValue;
    readonly List<KeyValuePair<double, double>> past = new List<KeyValuePair<double, double>>();

    public Track(double now) { SeenAt = now; }

    public void Add(double? value, bool isSeen, double at) {
        IsSeen = isSeen;
        if (value == null) return;
        if (!isSeen) { Value = value.Value; return; }
        double dt = at - SeenAt;
        if (!hasValue || dt > Gone) { Speed = 0; past.Clear(); }
        else if (dt > 0.0005) {
            double raw = Math.Max(-500, Math.Min(500, (value.Value - Value) / dt)), keep = Math.Exp(-dt / Smooth);
            Speed = keep * Speed + (1 - keep) * raw;
        }
        hasValue = true;
        Value = value.Value;
        SeenAt = at;
        past.Add(new KeyValuePair<double, double>(at, Value));
        // A busy PC looks only every 70 ms or so. Three points are needed for the line, also then.
        past.RemoveAll(p => at - p.Key > Gone);
        while (past.Count > 3 && at - past[0].Key > Line) past.RemoveAt(0);
    }

    /// <summary>Seconds after the last look until it is at `level`. 999 when it does not go there.</summary>
    public double TimeTo(double level) {
        if (past.Count < 3) return 999;
        double span = past[past.Count - 1].Key - past[0].Key;
        if (span < Line / 2) return 999;
        double slope = (past[past.Count - 1].Value - past[0].Value) / span;
        if (Math.Abs(slope) < 1) return 999;
        double t = (level - Value) / slope;
        return t < 0 || t > 999 ? 999 : t;
    }
}

/// <summary>Where a look goes: the same window again and again</summary>
class Target {
    readonly Dictionary<string, object> q;
    readonly string process;
    readonly bool isMuMu;
    public readonly bool IsHidden;
    readonly Camera camera; // kept by whoever looks, because it holds memory of Windows
    IntPtr checkedFront;
    bool isFrontRight;
    public double Delay { get { return camera.Delay; } }

    public Target(Dictionary<string, object> q, Camera camera) {
        this.q = q;
        this.camera = camera;
        process = Ask.Str(q, "process");
        isMuMu = Ask.Str(q, "via") == "mumu";
        IsHidden = Ask.Str(q, "via") != "";
    }

    /// <summary>Is the window the one in front?</summary>
    public bool IsInFront {
        get {
            if (Program.testFrame != null) return Win.Is(Program.testFront, process);
            IntPtr front = Win.Front;
            if (front != checkedFront) { checkedFront = front; isFrontRight = Win.Is(Win.ProcessOf(front), process); }
            return isFrontRight;
        }
    }

    /// <summary>`part` in the window, or empty for all of it</summary>
    public Shot Take(Rectangle part) {
        if (Program.testFrame != null) {
            using (Bitmap b = new Bitmap(Program.testFrame)) {
                Shot shot = camera.FromBitmap(b, Program.testDpi);
                Thread.Sleep(Program.testDelay);
                return shot;
            }
        }
        if (isMuMu) {
            MuMu.Open(Ask.Str(q, "root"), Ask.Int(q, "player"));
            using (Bitmap b = MuMu.Capture()) return camera.FromBitmap(b, MuMu.Dpi(b.Size));
        }
        if (IsHidden) return camera.FromWindow(Win.Awake(Win.Behind(process)), part);
        if (!IsInFront) throw new Fail("NOT_FRONT");
        IntPtr h = Win.Front;
        Rectangle window = Win.Bounds(h);
        return camera.FromScreen(window, part.IsEmpty ? new Rectangle(Point.Empty, window.Size) : Rectangle.Intersect(part, new Rectangle(Point.Empty, window.Size)), Win.Dpi(h));
    }

    /// <summary>A shot with everything that these readings need</summary>
    public Shot TakeFor(IList<Sensor> sensors) {
        if (Program.testFrame != null || isMuMu || sensors.Any(s => s.NeedsAll)) return Take(Rectangle.Empty);
        Rectangle window = new Rectangle(Point.Empty, IsHidden ? Win.Whole(Win.Behind(process)).Size : Win.Bounds(Win.Front).Size), part = Rectangle.Empty;
        foreach (Area a in sensors.SelectMany(s => s.Areas)) part = part.IsEmpty ? a.InWindow(window) : Rectangle.Union(part, a.InWindow(window));
        return Take(part.Width < 1 || part.Height < 1 ? Rectangle.Empty : part);
    }
}

static class Live {
    class Rule {
        public int Code, Sure, Hits;
        public bool IsButton, IsOn, IsDone;
        public Formula On, Off, At;
        public double Late, Due = -1;
    }

    [DllImport("winmm.dll")] static extern uint timeBeginPeriod(uint ms);
    [DllImport("winmm.dll")] static extern uint timeEndPeriod(uint ms);

    const double Step = 1 / 60.0, AskedAtLeastEvery = 1.5;
    static readonly object gate = new object();
    static readonly Camera camera = new Camera();
    static Thread thread;
    static volatile bool isWanted, isPaused;
    static double askedAt;
    static Dictionary<string, object> state; // the latest news, replaced as a whole

    public static object Start(Dictionary<string, object> q) {
        Stop();
        var plan = (Dictionary<string, object>)Ask.Get(q, "plan");
        bool isDry = Ask.Yes(q, "isDry");
        isPaused = false;
        isWanted = true;
        askedAt = Clock.Now;
        state = News(false, "", 0, 0, false, 0, null, null);
        Target target = new Target(q, camera);
        thread = new Thread(() => Run(target, plan, isDry)) { IsBackground = true, Priority = ThreadPriority.AboveNormal };
        thread.Start();
        return new { };
    }

    /// <summary>Returns when everything is let go of</summary>
    public static object Stop() {
        isWanted = false;
        Thread t = thread;
        if (t != null && !t.Join(3000)) throw new Fail("FAILED");
        thread = null;
        return new { };
    }

    public static object State(Dictionary<string, object> q) {
        isPaused = Ask.Yes(q, "isPaused");
        askedAt = Clock.Now;
        if (thread == null) throw new Fail("FAILED");
        lock (gate) return state;
    }

    static Dictionary<string, object> News(bool isOver, string why, double seconds, double away, bool isAway, double fps, List<Sensor> sensors, string error) {
        var values = sensors == null ? null : sensors.ToDictionary(s => s.Name, s => (object)new { value = s.Value == null ? (double?)null : Math.Round(s.Value.Value, 2), seen = s.Seen });
        return new Dictionary<string, object> { { "isOver", isOver }, { "why", why }, { "ms", Math.Round(seconds * 1000) }, { "awayMs", Math.Round(away * 1000) }, { "isAway", isAway }, { "fps", Math.Round(fps, 1) }, { "values", values }, { "error", error } };
    }

    static void Run(Target target, Dictionary<string, object> plan, bool isDry) {
        List<Rule> rules = Ask.List(plan, "rules").Select(r => new Rule {
            Code = Ask.Int(r, "code"), IsButton = Ask.Yes(r, "isButton"), Sure = Math.Max(1, Ask.Int(r, "sure")), Late = Ask.Num(r, "late", 0) / 1000,
            On = Formula.From(Ask.Get(r, "on")), Off = Formula.From(Ask.Get(r, "off")), At = Formula.From(Ask.Get(r, "at"))
        }).ToList();
        Formula until = Formula.From(Ask.Get(plan, "until"));
        int sure = Math.Max(1, Ask.Int(plan, "sure")), hits = 0;
        double limit = Ask.Num(plan, "maxMs", 60000) / 1000;
        var given = (Dictionary<string, object>)Ask.Get(plan, "values") ?? new Dictionary<string, object>();
        Dictionary<string, double> values = given.ToDictionary(p => p.Key, p => Convert.ToDouble(p.Value, CultureInfo.InvariantCulture));
        List<Sensor> sensors = null;
        Dictionary<string, Track> tracks = new Dictionary<string, Track>();
        HashSet<int> held = new HashSet<int>(); // buttons as negative numbers

        double started = Clock.Now, away = 0, last = started, fps = 0;
        Queue<double> gaps = new Queue<double>(); // between the last looks
        string why = null, error = null;
        bool wasInFront = target.IsInFront;

        Action<int, bool> press = (key, isDown) => {
            if (isDown) held.Add(key); else held.Remove(key);
            if (!isDry) Program.Say(new { ev = "do", verb = key < 0 ? (isDown ? "MDOWN" : "MUP") : (isDown ? "KDOWN" : "KUP"), code = Math.Abs(key) });
            Recorder.Note("do", (key < 0 ? "mouse " : "key ") + Math.Abs(key) + (isDown ? " down" : " up"));
        };
        Action letGo = () => { foreach (int key in held.ToArray()) press(key, false); };
        Func<Rule, int> keyOf = r => r.IsButton ? -r.Code : r.Code;
        Action apply = () => {
            foreach (int key in rules.Select(keyOf).Distinct()) {
                bool isDown = rules.Any(r => keyOf(r) == key && r.IsOn);
                if (isDown != held.Contains(key)) press(key, isDown);
            }
        };

        timeBeginPeriod(1); // otherwise a short sleep takes up to 15 ms
        try {
            sensors = Ask.List(plan, "sensors").Select(Sensor.From).ToList();
            foreach (Sensor s in sensors) tracks[s.Name] = new Track(started);
            while (isWanted) {
                double now = Clock.Now, sinceLast = now - last;
                last = now;
                if (now - askedAt > AskedAtLeastEvery) { why = "lost"; break; }

                bool isInFront = target.IsInFront, isAway = !target.IsHidden && !isInFront;
                Shot shot = null;
                // These are held from the start. What they wait for may only show up then.
                if (!isPaused && !isAway && rules.Any(r => r.At != null && !r.IsDone && !r.IsOn)) { foreach (Rule r in rules) if (r.At != null && !r.IsDone) r.IsOn = true; apply(); }
                lock (Program.Looking) {
                    Anchor.IsHurried = true;
                    if (!isPaused && !isAway) {
                        try { shot = Recorder.Wants(true) ? target.Take(Rectangle.Empty) : target.TakeFor(sensors); } catch (Fail e) {
                            if (e.Message != "NOT_FRONT" && e.Message != "NO_WINDOW" && e.Message != "MINIMIZED" && e.Message != "NO_PLAYER") throw;
                            isAway = true;
                        }
                    }
                    if (shot != null) {
                        foreach (Sensor s in sensors) { s.Read(shot); tracks[s.Name].Add(s.Value, s.Seen, shot.At); }
                        Recorder.Offer(shot, true);
                    }
                }
                if (shot == null) { // paused, or the window is away
                    letGo();
                    foreach (Rule r in rules) { r.IsOn = false; r.Hits = 0; r.Due = -1; }
                    away += sinceLast;
                    lock (gate) state = News(false, "", now - started - away, away, isAway, fps, sensors, null);
                    wasInFront = isInFront;
                    Thread.Sleep(40);
                    continue;
                }
                // Games let go of everything when another window comes to the front
                if (target.IsHidden && isInFront != wasInFront) foreach (int key in held.ToArray()) press(key, true);
                wasInFront = isInFront;
                fps = fps == 0 ? 1 / Math.Max(0.001, sinceLast) : 0.9 * fps + 0.1 / Math.Max(0.001, sinceLast);

                double seconds = now - started - away;
                Func<string, double> value = name => {
                    Track t;
                    double v;
                    return tracks.TryGetValue(name, out t) ? t.Value : values.TryGetValue(name, out v) ? v : name == "time" ? seconds : 0;
                };
                Func<Formula, double> work = f => f.Work(value, name => tracks[name], Clock.Now);

                // Before a number was read for the first time it is unknown, and not 0
                bool isUnknown = sensors.Any(s => s.Kind == "number" && s.Value == null);
                foreach (Rule r in rules) {
                    if (r.At != null) {
                        if (r.IsDone) continue;
                        r.IsOn = true;
                        double left = work(r.At);
                        // Close to the end the line bends, so then the last good guess counts
                        if (left < 5 && (left > 0.03 || r.Due < 0)) r.Due = shot.At + left + r.Late;
                        continue;
                    }
                    if (isUnknown) continue;
                    bool isOn = r.On != null && work(r.On) != 0, isOff = r.Off == null ? !isOn : work(r.Off) != 0;
                    bool isChange = r.IsOn ? isOff : isOn && !(r.Off != null && isOff);
                    r.Hits = isChange ? r.Hits + 1 : 0;
                    if (r.Hits < r.Sure) continue;
                    r.IsOn = !r.IsOn;
                    r.Hits = 0;
                }
                apply();

                // Letting go at the right moment is too exact to wait for the next look, if
                // that could be as slow as the slowest of the last ones.
                gaps.Enqueue(sinceLast);
                if (gaps.Count > 10) gaps.Dequeue();
                double gap = Math.Max(target.Delay, 1.1 * Math.Min(0.15, gaps.Max())) + 0.003;
                foreach (Rule r in rules.Where(x => x.At != null && !x.IsDone && x.Due > 0 && x.Due - Clock.Now <= gap).OrderBy(x => x.Due)) {
                    while (isWanted && r.Due - Clock.Now > 0.002) Thread.Sleep(1);
                    while (isWanted && r.Due > Clock.Now) Thread.SpinWait(50);
                    r.IsOn = false;
                    r.IsDone = true;
                    apply();
                    Recorder.Note("note", "let go " + Math.Round((Clock.Now - r.Due) * 1000, 1).ToString(CultureInfo.InvariantCulture) + " ms after the moment");
                }

                hits = until != null && !isUnknown && work(until) != 0 ? hits + 1 : 0;
                if (hits >= sure) why = "until";
                else if (rules.Any(r => r.At != null) && rules.All(r => r.At == null || r.IsDone)) why = "release";
                else if (seconds >= limit) why = "time";
                Recorder.Values(shot.At, sensors, held);
                lock (gate) state = News(false, "", seconds, away, false, fps, sensors, null);
                if (why != null) break;

                double spare = Step - (Clock.Now - now);
                if (spare > 0.001) Thread.Sleep((int)(spare * 1000));
            }
        } catch (Fail e) { error = e.Message; } catch (Exception e) { error = "FAILED"; Program.Say(new { ev = "error", detail = e.GetType().Name + ": " + e.Message + e.StackTrace }); }
        letGo();
        timeEndPeriod(1);
        lock (gate) state = News(true, why ?? "stopped", Clock.Now - started - away, away, false, fps, sensors, error);
    }
}
