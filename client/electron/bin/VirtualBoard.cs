// Stands in for the ESP32. It speaks the same lines as the firmware (see README, "Protocol"), but on
// stdin and stdout, and presses the keys on this PC. Started by virtual.cjs.
//
//   --mode pc      the mouse and keyboard of this PC (SendInput)
//   --mode window  messages to one window, which may be behind others. The real mouse stays free.
//   --mode mumu    touches and keys in a MuMu player. The real mouse stays free.
//   --mode test    only writes down what it would do
//   --blocked      programs it never plays, as a regular expression
//
// Like the board it lets go of everything on STOP, when the app is silent for 2 seconds, and when the
// app is gone. It only ever releases what it pressed itself.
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
using System.Text.RegularExpressions;
using System.Threading;
using System.Web.Script.Serialization;
using System.Windows.Forms;

/// <summary>One key: how a real keyboard, Windows and Android each call it</summary>
class Key {
    public ushort Scan, Vk;
    public int Android;
    public bool IsExtended, IsChar;
    public Key Shift; // also needed for this character

    static readonly Dictionary<int, Key> All = new Dictionary<int, Key>();
    public static readonly Key LeftShift = new Key { Scan = 42, Vk = 0xA0, Android = 42 };

    static void Add(int code, int scan, int vk, int android = 0, bool isExtended = false) {
        // For most keys Android uses the number that keyboards have sent since the first PC
        All[code] = new Key { Scan = (ushort)scan, Vk = (ushort)vk, Android = android == 0 ? scan : android, IsExtended = isExtended };
    }

    static Key() {
        string[] rows = { "1234567890-=", "qwertyuiop[]", "asdfghjkl;'`", "\\zxcvbnm,./" };
        string[] upper = { "!@#$%^&*()_+", "QWERTYUIOP{}", "ASDFGHJKL:\"~", "|ZXCVBNM<>?" };
        int[] first = { 2, 16, 30, 43 };
        for (int r = 0; r < rows.Length; r++) {
            for (int i = 0; i < rows[r].Length; i++) {
                char c = rows[r][i];
                Key key = new Key { Scan = (ushort)(first[r] + i), Android = first[r] + i, IsChar = true };
                key.Vk = (ushort)(VkKeyScanEx(c, English) & 0xFF);
                All[c] = key;
                All[upper[r][i]] = new Key { Scan = key.Scan, Android = key.Android, Vk = key.Vk, IsChar = true, Shift = LeftShift };
            }
        }
        All[0x20] = new Key { Scan = 57, Vk = 0x20, Android = 57, IsChar = true };

        Add(0x80, 29, 0xA2); Add(0x81, 42, 0xA0); Add(0x82, 56, 0xA4); Add(0x83, 0x5B, 0x5B, 125, true);
        Add(0x84, 29, 0xA3, 97, true); Add(0x85, 54, 0xA1); Add(0x86, 56, 0xA5, 100, true); Add(0x87, 0x5C, 0x5C, 126, true);
        Add(0xDA, 72, 0x26, 103, true); Add(0xD9, 80, 0x28, 108, true); Add(0xD8, 75, 0x25, 105, true); Add(0xD7, 77, 0x27, 106, true);
        Add(0xD3, 73, 0x21, 104, true); Add(0xD6, 81, 0x22, 109, true); Add(0xD2, 71, 0x24, 102, true); Add(0xD5, 79, 0x23, 107, true);
        Add(0xD1, 82, 0x2D, 110, true); Add(0xD4, 83, 0x2E, 111, true);
        Add(0xB0, 28, 0x0D); Add(0xB1, 1, 0x1B, 158); Add(0xB2, 14, 0x08); Add(0xB3, 15, 0x09); // Esc is "back" on Android
        Add(0xC1, 58, 0x14); Add(0xCE, 55, 0x2C, 99, true); Add(0xCF, 70, 0x91); Add(0xD0, 69, 0x13, 119); Add(0xDB, 69, 0x90, 69, true);
        Add(0xED, 0x5D, 0x5D, 127, true);
        for (int i = 0; i < 10; i++) Add(0xC2 + i, 59 + i, 0x70 + i);
        Add(0xCC, 87, 0x7A); Add(0xCD, 88, 0x7B);
        int[] pad = { 79, 80, 81, 75, 76, 77, 71, 72, 73 };
        for (int i = 0; i < 9; i++) Add(0xE1 + i, pad[i], 0x61 + i);
        Add(0xEA, 82, 0x60); Add(0xEB, 83, 0x6E); Add(0xE0, 28, 0x0D, 96, true);
        Add(0xDF, 78, 0x6B); Add(0xDE, 74, 0x6D); Add(0xDD, 55, 0x6A); Add(0xDC, 53, 0x6F, 98, true);
    }

    [DllImport("user32.dll")] static extern IntPtr LoadKeyboardLayout(string id, uint flags);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern short VkKeyScanEx(char c, IntPtr layout);
    // Loaded for this program only. The languages of the user stay as they are.
    static readonly IntPtr English = LoadKeyboardLayout("00000409", 0x80);

    public static Key Of(int code) {
        Key key;
        if (!All.TryGetValue(code, out key)) throw new Fail("BAD_VALUE");
        return key;
    }
    public bool IsModifier { get { return (Vk >= 0xA0 && Vk <= 0xA5) || Vk == 0x5B || Vk == 0x5C; } }
}

/// <summary>What the board does through Bluetooth. Every call happens under the lock of the engine.</summary>
abstract class Hands {
    public abstract void Check();                       // throws when keys would go nowhere
    public abstract void Press(Key key, bool isDown);
    public abstract void Button(int button, bool isDown);
    public abstract void MoveTo(int x, int y);
    public virtual void PassBy(int x, int y) { MoveTo(x, y); } // on the way to somewhere else
    public abstract void Move(int dx, int dy);
    public abstract void Wheel(int amount);
    public virtual void Aim(Dictionary<string, object> at) { }
    public virtual void Done() { }                      // everything was released, nothing runs any more
}

/// <summary>For the tests</summary>
class TestHands : Hands {
    int x, y;
    static void Say(string what) { Program.Send("DID", what); }
    public override void Check() { }
    public override void Press(Key key, bool isDown) { Say("key " + key.Scan + (isDown ? " down" : " up")); }
    public override void Button(int button, bool isDown) { Say("button " + button + (isDown ? " down " : " up ") + x + " " + y); }
    public override void MoveTo(int toX, int toY) { x = toX; y = toY; Say("at " + x + " " + y); }
    public override void Move(int dx, int dy) { MoveTo(x + dx, y + dy); }
    public override void Wheel(int amount) { Say("wheel " + amount); }
    public override void Aim(Dictionary<string, object> at) { Say("aim " + (at.ContainsKey("process") ? at["process"] : "player " + at["player"])); }
}

static class Access {
    [DllImport("kernel32.dll")] static extern IntPtr OpenProcess(uint access, bool inherit, uint pid);
    [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr h);
    [DllImport("advapi32.dll", SetLastError = true)] static extern bool OpenProcessToken(IntPtr process, uint access, out IntPtr token);
    [DllImport("advapi32.dll")] static extern bool GetTokenInformation(IntPtr token, int what, out int value, int size, out int needed);
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);

    static readonly bool IsAdmin = IsElevated((uint)Process.GetCurrentProcess().Id);

    static bool IsElevated(uint pid) {
        IntPtr process = OpenProcess(0x1000, false, pid), token;
        if (process == IntPtr.Zero) return false; // cannot tell
        try {
            if (!OpenProcessToken(process, 8, out token)) return Marshal.GetLastWin32Error() == 5;
            int value, needed;
            bool ok = GetTokenInformation(token, 20, out value, 4, out needed);
            CloseHandle(token);
            return ok && value != 0;
        } finally { CloseHandle(process); }
    }

    /// <summary>Windows drops keys for programs that run as administrator, unless this one does too</summary>
    public static bool IsDenied(IntPtr window) {
        uint pid;
        GetWindowThreadProcessId(window, out pid);
        return !IsAdmin && pid != 0 && IsElevated(pid);
    }
}

/// <summary>The mouse and keyboard of this PC</summary>
class PcHands : Hands {
    [StructLayout(LayoutKind.Sequential)] struct MouseInput { public int X, Y; public uint Data, Flags, Time; public UIntPtr Extra; }
    [StructLayout(LayoutKind.Sequential)] struct KeyInput { public ushort Vk, Scan; public uint Flags, Time; public UIntPtr Extra; }
    [StructLayout(LayoutKind.Explicit)] struct Union { [FieldOffset(0)] public MouseInput Mouse; [FieldOffset(0)] public KeyInput Key; }
    [StructLayout(LayoutKind.Sequential)] struct Input { public uint Type; public Union U; }
    [DllImport("user32.dll", SetLastError = true)] static extern uint SendInput(uint count, Input[] inputs, int size);
    [DllImport("user32.dll")] static extern bool SetCursorPos(int x, int y);
    [DllImport("user32.dll")] static extern int GetSystemMetrics(int i);

    static void Send(params Input[] inputs) {
        if (SendInput((uint)inputs.Length, inputs, Marshal.SizeOf(typeof(Input))) != inputs.Length) throw new Fail("REFUSED");
    }
    static Input Mouse(uint flags, int x = 0, int y = 0, int data = 0) {
        return new Input { Type = 0, U = new Union { Mouse = new MouseInput { X = x, Y = y, Data = unchecked((uint)data), Flags = flags } } };
    }
    static Input KeyOf(ushort vk, ushort scan, uint flags) {
        return new Input { Type = 1, U = new Union { Key = new KeyInput { Vk = vk, Scan = scan, Flags = flags } } };
    }

    IntPtr checkedWindow;
    string problem;

    public override void Check() {
        IntPtr front = Win.Front;
        if (front != checkedWindow) {
            problem = Program.IsBlocked(Win.ProcessOf(front)) ? "BLOCKED" : Access.IsDenied(front) ? "NEEDS_ADMIN" : null;
            checkedWindow = front;
        }
        if (problem != null) throw new Fail(problem);
    }

    public override void Press(Key key, bool isDown) {
        if (isDown) Check();
        uint flags = (isDown ? 0u : 2u) | (key.IsExtended ? 1u : 0u);
        // By position, like a real keyboard. Three keys have no position of their own.
        bool byName = key.Vk == 0x13 || key.Vk == 0x2C || key.Vk == 0x90;
        Send(byName ? KeyOf(key.Vk, key.Scan, flags) : KeyOf(0, key.Scan, flags | 8));
    }

    public override void Button(int button, bool isDown) {
        if (isDown) Check();
        uint down = button == 1 ? 2u : button == 2 ? 8u : 0x20u;
        Send(Mouse(isDown ? down : down * 2));
    }

    public override void MoveTo(int x, int y) {
        Point now = Win.Cursor();
        if (now.X == x && now.Y == y) return;
        PassBy(x, y);
        // Rounding can be one pixel off
        for (int i = 0; i < 10; i++) {
            Point at = Win.Cursor();
            if (at.X == x && at.Y == y) return;
            if (i > 0) SetCursorPos(x, y);
            Thread.Sleep(1);
        }
        Point end = Win.Cursor();
        if (Math.Abs(end.X - x) > 2 || Math.Abs(end.Y - y) > 2) throw new Fail("NO_MOVE");
    }

    // Between two screens of different size there are places without any screen. Windows keeps the mouse
    // at the edge there, which is fine on the way.
    public override void PassBy(int x, int y) {
        int left = GetSystemMetrics(76), top = GetSystemMetrics(77), w = GetSystemMetrics(78), h = GetSystemMetrics(79);
        Send(Mouse(0xC001, (int)Math.Round((x - left) * 65535.0 / (w - 1)), (int)Math.Round((y - top) * 65535.0 / (h - 1))));
    }

    // A push, like the board. How far it goes depends on the pointer speed.
    public override void Move(int dx, int dy) { Send(Mouse(1, dx, dy)); }
    public override void Wheel(int amount) { Check(); Send(Mouse(0x800, 0, 0, amount * 120)); }
}

/// <summary>
/// Some programs bring themselves to the front when they are clicked. That would take the keyboard away
/// from the user, so the window that was in front gets it back, unless the user made the change.
/// </summary>
static class FrontGuard {
    [StructLayout(LayoutKind.Sequential)] struct LastInput { public int Size; public uint Time; }
    [DllImport("user32.dll")] static extern bool GetLastInputInfo(ref LastInput i);
    [DllImport("kernel32.dll")] static extern uint GetTickCount(); // the clock that LastInput.Time is taken from
    [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr h);
    [DllImport("user32.dll")] static extern bool IsWindow(IntPtr h);
    [DllImport("user32.dll")] static extern bool AttachThreadInput(uint me, uint other, bool isOn);
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, IntPtr pid);
    [DllImport("kernel32.dll")] static extern uint GetCurrentThreadId();

    const int PollMs = 15, ByUserMs = 200, MaxTries = 3;
    static volatile bool isOn;
    static IntPtr target;

    public static void Watch(IntPtr window) { target = window; isOn = true; }
    public static void End() { isOn = false; }

    public static void Start() {
        new Thread(() => {
            IntPtr last = IntPtr.Zero;
            int tries = 0;
            while (true) {
                Thread.Sleep(isOn ? PollMs : 60);
                IntPtr now = Win.Front;
                if (!isOn || now != target || last == target || !IsWindow(last) || IsByUser() || tries >= MaxTries) {
                    if (now != IntPtr.Zero && (now != target || !isOn || last == target || IsByUser() || tries >= MaxTries)) { last = now; tries = 0; }
                    continue;
                }
                tries++;
                uint me = GetCurrentThreadId(), other = GetWindowThreadProcessId(now, IntPtr.Zero);
                bool isAttached = AttachThreadInput(me, other, true); // whoever is in front may hand it on
                SetForegroundWindow(last);
                if (isAttached) AttachThreadInput(me, other, false);
            }
        }) { IsBackground = true }.Start();
    }

    static bool IsByUser() {
        LastInput i = new LastInput { Size = 8 };
        return GetLastInputInfo(ref i) && unchecked(GetTickCount() - i.Time) < ByUserMs;
    }
}

/// <summary>Messages to a window, as if its own mouse and keyboard were used</summary>
class WindowHands : Hands {
    [StructLayout(LayoutKind.Sequential)] struct POINT { public int X, Y; }
    [StructLayout(LayoutKind.Sequential)] struct GuiInfo { public int Size, Flags; public IntPtr Active, Focus, Capture, Menu, MoveSize, Caret; public int L, T, R, B; }
    delegate bool EnumProc(IntPtr h, IntPtr l);
    [DllImport("user32.dll", SetLastError = true, CharSet = CharSet.Unicode)] static extern bool PostMessage(IntPtr h, uint message, IntPtr w, IntPtr l);
    [DllImport("user32.dll")] static extern bool ScreenToClient(IntPtr h, ref POINT p);
    [DllImport("user32.dll")] static extern IntPtr RealChildWindowFromPoint(IntPtr h, POINT p);
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
    [DllImport("user32.dll")] static extern bool GetGUIThreadInfo(uint thread, ref GuiInfo info);
    [DllImport("user32.dll")] static extern IntPtr GetKeyboardLayout(uint thread);
    [DllImport("user32.dll")] static extern uint MapVirtualKeyEx(uint code, uint type, IntPtr layout);
    [DllImport("user32.dll")] static extern bool AttachThreadInput(uint me, uint other, bool isOn);
    [DllImport("user32.dll")] static extern bool GetKeyboardState(byte[] keys);
    [DllImport("user32.dll")] static extern bool SetKeyboardState(byte[] keys);
    [DllImport("kernel32.dll")] static extern uint GetCurrentThreadId();
    [DllImport("user32.dll")] static extern IntPtr GetClassLongPtr(IntPtr h, int i);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder name, int max);
    [DllImport("user32.dll")] static extern bool EnumChildWindows(IntPtr h, EnumProc p, IntPtr l);
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
    [DllImport("user32.dll")] static extern bool IsWindowEnabled(IntPtr h);
    [DllImport("user32.dll")] static extern bool IsWindow(IntPtr h);
    [DllImport("user32.dll")] static extern bool IsChild(IntPtr parent, IntPtr h);
    [DllImport("user32.dll")] static extern uint GetDoubleClickTime();
    [DllImport("user32.dll")] static extern IntPtr SendMessageTimeout(IntPtr h, uint message, IntPtr w, IntPtr l, uint flags, uint ms, out IntPtr result);
    [DllImport("user32.dll")] static extern IntPtr WindowFromPoint(POINT p);
    [DllImport("user32.dll")] static extern bool PeekMessage(out Message m, IntPtr h, uint from, uint to, uint remove);

    static readonly Regex TextField = new Regex("edit|scintilla|RenderWidgetHost", RegexOptions.IgnoreCase);
    const uint HandledMs = 200; // longest wait for a window to deal with one message

    string process = "";
    IntPtr window;
    Point at;
    bool hasPlace;
    IntPtr pressedIn, clickedIn;
    int buttons;
    long lastDownAt;
    Point lastDown;
    int lastButton;
    readonly List<Key> modifiers = new List<Key>();

    public override void Aim(Dictionary<string, object> to) {
        process = to["process"] as string ?? "";
        window = IntPtr.Zero;
        hasPlace = false;
        clickedIn = IntPtr.Zero;
    }

    public override void Check() {
        if (process == "") throw new Fail("NO_TARGET");
        if (Program.IsBlocked(process)) throw new Fail("BLOCKED");
        IntPtr found = Win.Behind(process);
        if (found == window) { FrontGuard.Watch(window); return; }
        if (Access.IsDenied(found)) throw new Fail("NEEDS_ADMIN");
        window = found;
        FrontGuard.Watch(window);
        if (!hasPlace) {
            Rectangle r = Win.Whole(window);
            at = new Point(r.X + r.Width / 2, r.Y + r.Height / 2);
            hasPlace = true;
        }
    }

    static void Post(IntPtr h, uint message, long w, long l) {
        if (PostMessage(h, message, new IntPtr(w), new IntPtr(l))) return;
        throw new Fail(Marshal.GetLastWin32Error() == 5 ? "NEEDS_ADMIN" : "NO_WINDOW");
    }
    static long Pair(int x, int y) { return (uint)((y & 0xFFFF) << 16 | (x & 0xFFFF)); }

    static POINT InClient(IntPtr h, Point p) {
        POINT c = new POINT { X = p.X, Y = p.Y };
        ScreenToClient(h, ref c);
        double own = Win.OwnScale(h);
        return own == 1 ? c : new POINT { X = (int)(c.X * own), Y = (int)(c.Y * own) };
    }

    // The innermost part of the window at a place, no matter what is in front of the window
    IntPtr ChildAt(Point p) {
        IntPtr h = window;
        for (int depth = 0; depth < 32; depth++) {
            POINT c = new POINT { X = p.X, Y = p.Y };
            ScreenToClient(h, ref c);
            IntPtr child = RealChildWindowFromPoint(h, c);
            if (child == IntPtr.Zero || child == h || !IsWindowVisible(child) || !IsWindowEnabled(child)) break;
            h = child;
        }
        return h;
    }

    long HeldFlags() {
        long flags = (buttons & 1) != 0 ? 1 : 0;
        if ((buttons & 2) != 0) flags |= 2;
        if ((buttons & 4) != 0) flags |= 0x10;
        if (modifiers.Any(m => m.Vk == 0xA0 || m.Vk == 0xA1)) flags |= 4;
        if (modifiers.Any(m => m.Vk == 0xA2 || m.Vk == 0xA3)) flags |= 8;
        return flags;
    }

    void Show() { Ghost.Show(window, at, buttons != 0); }

    public override void MoveTo(int x, int y) {
        Check();
        at = new Point(x, y);
        IntPtr h = buttons != 0 && IsWindow(pressedIn) ? pressedIn : ChildAt(at);
        POINT c = InClient(h, at);
        PostWithKeys(h, 0x200, HeldFlags(), Pair(c.X, c.Y));
        Show();
    }
    public override void Move(int dx, int dy) { Check(); MoveTo(at.X + dx, at.Y + dy); }

    public override void Button(int button, bool isDown) {
        uint message = button == 1 ? 0x201u : button == 2 ? 0x204u : 0x207u;
        if (isDown) {
            Check();
            IntPtr h = ChildAt(at);
            long now = DateTime.UtcNow.Ticks / TimeSpan.TicksPerMillisecond; // TickCount turns negative after 25 days
            bool isDouble = h == clickedIn && button == lastButton && now - lastDownAt < GetDoubleClickTime() && Math.Abs(at.X - lastDown.X) < 4 && Math.Abs(at.Y - lastDown.Y) < 4
                && (GetClassLongPtr(h, -26).ToInt64() & 8) != 0;
            lastDownAt = isDouble ? 0 : now;
            lastDown = at;
            lastButton = button;
            pressedIn = clickedIn = h;
            buttons |= button;
            POINT c = InClient(h, at);
            PostWithKeys(h, isDouble ? message + 2 : message, HeldFlags(), Pair(c.X, c.Y));
        } else {
            buttons &= ~button;
            IntPtr h = pressedIn;
            if (IsWindow(h)) {
                POINT c = InClient(h, at);
                PostWithKeys(h, message + 1, HeldFlags(), Pair(c.X, c.Y));
                // A .NET button only counts a click when nothing covers it, but it can be told to act
                if (button == 1 && ChildAt(at) == h && WindowFromPoint(new POINT { X = at.X, Y = at.Y }) != h && ClassOf(h).Contains(".BUTTON.")) Post(h, 0xF5, 0, 0);
            }
        }
        Show();
    }

    public override void Wheel(int amount) {
        Check();
        Post(ChildAt(at), 0x20A, (long)(uint)((amount * 120) << 16) | HeldFlags(), Pair(at.X, at.Y));
        Show();
    }

    static string ClassOf(IntPtr h) {
        StringBuilder name = new StringBuilder(128);
        GetClassName(h, name, 128);
        return name.ToString();
    }

    // A window answers a question of another program before it takes the next message from its queue.
    // So after the second answer the message that was posted before has been dealt with.
    static void WaitUntilHandled(IntPtr h) {
        const uint AbortIfHung = 2;
        IntPtr result;
        for (int i = 0; i < 2; i++) {
            SendMessageTimeout(h, 0, IntPtr.Zero, IntPtr.Zero, AbortIfHung, HandledMs, out result);
            Thread.Sleep(5);
        }
    }

    // Programs ask Windows whether Ctrl or a mouse button is down. This says so to this one window only.
    void PostWithKeys(IntPtr h, uint message, long w, long l) {
        if (modifiers.Count == 0 && buttons == 0) { Post(h, message, w, l); return; }
        uint pid, me = GetCurrentThreadId(), thread = GetWindowThreadProcessId(h, out pid);
        Message ignored;
        PeekMessage(out ignored, IntPtr.Zero, 0, 0, 0); // gives this thread a message queue
        bool isAttached = AttachThreadInput(me, thread, true);
        byte[] before = new byte[256];
        try {
            if (isAttached && GetKeyboardState(before)) {
                byte[] with = (byte[])before.Clone();
                foreach (Key m in modifiers) {
                    with[m.Vk] |= 0x80;
                    if (m.Vk >= 0xA0 && m.Vk <= 0xA5) with[m.Vk < 0xA2 ? 0x10 : m.Vk < 0xA4 ? 0x11 : 0x12] |= 0x80;
                }
                foreach (int b in new[] { 1, 2, 4 }) if ((buttons & b) != 0) with[b] |= 0x80; // the same numbers as VK_LBUTTON and so on
                SetKeyboardState(with);
            }
            Post(h, message, w, l);
            WaitUntilHandled(h);
        } finally {
            if (isAttached) {
                SetKeyboardState(before);
                AttachThreadInput(me, thread, false);
            }
        }
    }

    // The part of the window that takes the keys: the one with the cursor in it, else the one last
    // clicked, else the first text field
    IntPtr KeyTarget(out uint thread) {
        uint pid;
        thread = GetWindowThreadProcessId(window, out pid);
        GuiInfo info = new GuiInfo { Size = Marshal.SizeOf(typeof(GuiInfo)) };
        if (GetGUIThreadInfo(thread, ref info) && info.Focus != IntPtr.Zero && (info.Focus == window || IsChild(window, info.Focus))) return info.Focus;
        if (clickedIn != IntPtr.Zero && IsWindow(clickedIn)) return clickedIn;
        IntPtr field = IntPtr.Zero;
        EnumChildWindows(window, (h, l) => {
            if (!IsWindowVisible(h) || !IsWindowEnabled(h) || !TextField.IsMatch(ClassOf(h))) return true;
            field = h;
            return false;
        }, IntPtr.Zero);
        return field == IntPtr.Zero ? window : field;
    }

    public override void Press(Key key, bool isDown) {
        if (isDown) Check();
        else if (!IsWindow(window)) { modifiers.Remove(key); return; }
        uint thread;
        IntPtr h = KeyTarget(out thread);
        IntPtr layout = GetKeyboardLayout(thread);
        uint vk = key.IsChar && key.Vk != 0x20 ? MapVirtualKeyEx(key.Scan, 1, layout) : key.Vk;
        if (vk >= 0xA0 && vk <= 0xA5) vk = vk < 0xA2 ? 0x10u : vk < 0xA4 ? 0x11u : 0x12u;

        bool hasAlt = modifiers.Any(m => m.Vk == 0xA4 || m.Vk == 0xA5) || (isDown && (key.Vk == 0xA4 || key.Vk == 0xA5));
        bool hasCtrl = modifiers.Any(m => m.Vk == 0xA2 || m.Vk == 0xA3);
        bool isSystem = (hasAlt && !hasCtrl) || vk == 0x79;
        uint message = (isDown ? 0x100u : 0x101u) + (isSystem ? 4u : 0u);
        long l = 1 | (long)key.Scan << 16 | (key.IsExtended ? 1L << 24 : 0) | (isSystem && hasAlt ? 1L << 29 : 0) | (isDown ? 0 : 3L << 30);

        if (key.IsModifier) {
            modifiers.RemoveAll(m => m.Vk == key.Vk);
            if (isDown) modifiers.Add(key);
        }
        if (key.IsModifier) Post(h, message, vk, l);
        else PostWithKeys(h, message, vk, l);
    }

    public override void Done() { modifiers.Clear(); buttons = 0; Ghost.Hide(); FrontGuard.End(); }
}

/// <summary>A MuMu player. The left mouse button is a finger.</summary>
class MuMuHands : Hands {
    [StructLayout(LayoutKind.Sequential)] struct RECT { public int L, T, R, B; }
    [StructLayout(LayoutKind.Sequential)] struct POINT { public int X, Y; }
    [DllImport("user32.dll")] static extern bool GetClientRect(IntPtr h, out RECT r);
    [DllImport("user32.dll")] static extern bool ClientToScreen(IntPtr h, ref POINT p);

    string root = "";
    int player;
    IntPtr window, screen;
    Size size;
    Point at;
    bool hasPlace, isTouching;

    public override void Aim(Dictionary<string, object> to) {
        root = to["root"] as string ?? "";
        player = Convert.ToInt32(to["player"]);
        window = new IntPtr(Convert.ToInt64(to["window"]));
        screen = new IntPtr(Convert.ToInt64(to["screen"]));
        hasPlace = false;
        // If an earlier helper was killed while touching, its finger is still down
        try { Check(); MuMu.Lift(); } catch (Fail) { }
    }

    public override void Check() {
        if (root == "") throw new Fail("NO_PLAYER");
        MuMu.Open(root, player);
        size = MuMu.ScreenSize();
        if (!hasPlace) at = new Point(size.Width / 2, size.Height / 2);
        hasPlace = true;
    }

    void Show() {
        RECT r;
        POINT p = new POINT();
        if (!GetClientRect(screen, out r) || r.R < 8 || !ClientToScreen(screen, ref p)) { Ghost.Hide(); return; }
        Ghost.Show(window, new Point(p.X + at.X * r.R / size.Width, p.Y + at.Y * r.B / size.Height), isTouching);
    }

    public override void MoveTo(int x, int y) {
        Check();
        at = new Point(Math.Max(0, Math.Min(size.Width - 1, x)), Math.Max(0, Math.Min(size.Height - 1, y)));
        if (isTouching) MuMu.Touch(at.X, at.Y);
        Show();
    }
    public override void Move(int dx, int dy) { Check(); MoveTo(at.X + dx, at.Y + dy); }

    public override void Button(int button, bool isDown) {
        if (button != 1) { if (isDown) throw new Fail("LEFT_ONLY"); return; }
        if (isDown) {
            Check();
            MuMu.Touch(at.X, at.Y);
        } else {
            MuMu.Lift();
        }
        isTouching = isDown;
        Show();
    }

    public override void Press(Key key, bool isDown) {
        if (isDown) Check();
        MuMu.Key(key.Android, isDown);
    }

    // There is no wheel. A finger moves instead, and stands still at the end so that the list does not run on.
    public const int SwipeSteps = 8, SwipeStepMs = 12, NotchPx = 90;
    public override void Wheel(int amount) { throw new InvalidOperationException(); } // see Engine.Swipe
    public int SwipeLength(int amount) {
        Check();
        int length = amount * NotchPx * size.Height / 900;
        int edge = size.Height / 10;
        int start = Math.Max(edge, Math.Min(size.Height - edge, at.Y));
        int end = Math.Max(2, Math.Min(size.Height - 3, start + length));
        MoveTo(at.X, start);
        return end - start;
    }
    public Point At { get { return at; } }
    public override void Done() { isTouching = false; Ghost.Hide(); }
}

/// <summary>The second mouse: a drawing on top of the window it works in, never in the way of the real one</summary>
class Ghost : Form {
    [StructLayout(LayoutKind.Sequential)] struct POINT { public int X, Y; }
    [StructLayout(LayoutKind.Sequential)] struct SIZE { public int W, H; }
    [StructLayout(LayoutKind.Sequential, Pack = 1)] struct Blend { public byte Op, Flags, Alpha, Format; }
    [DllImport("user32.dll")] static extern bool UpdateLayeredWindow(IntPtr h, IntPtr screen, ref POINT at, ref SIZE size, IntPtr dc, ref POINT from, uint key, ref Blend blend, uint flags);
    [DllImport("user32.dll")] static extern IntPtr GetDC(IntPtr h);
    [DllImport("user32.dll")] static extern int ReleaseDC(IntPtr h, IntPtr dc);
    [DllImport("gdi32.dll")] static extern IntPtr CreateCompatibleDC(IntPtr dc);
    [DllImport("gdi32.dll")] static extern bool DeleteDC(IntPtr dc);
    [DllImport("gdi32.dll")] static extern IntPtr SelectObject(IntPtr dc, IntPtr o);
    [DllImport("gdi32.dll")] static extern bool DeleteObject(IntPtr o);
    [DllImport("user32.dll")] static extern IntPtr GetWindow(IntPtr h, uint which);
    [DllImport("user32.dll")] static extern bool SetWindowPos(IntPtr h, IntPtr after, int x, int y, int w, int t, uint flags);
    [DllImport("user32.dll")] static extern bool IsIconic(IntPtr h);
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);

    const int Side = 56, Tip = 18; // where the point of the arrow is in the drawing
    static readonly object gate = new object();
    static Ghost form;
    static IntPtr over;
    static Point target;
    static bool isWanted, isPressed;
    static long pressedAt;

    public static void Start() {
        Thread t = new Thread(() => { form = new Ghost(); IntPtr h = form.Handle; Application.Run(); }) { IsBackground = true };
        t.SetApartmentState(ApartmentState.STA);
        t.Start();
    }
    public static void Show(IntPtr window, Point at, bool pressed) {
        lock (gate) {
            over = window;
            target = at;
            isWanted = true;
            isPressed = pressed;
            if (pressed) pressedAt = Environment.TickCount;
        }
    }
    public static new void Hide() { lock (gate) isWanted = false; }

    double x, y;
    bool isShown;
    string drawn = "";

    Ghost() {
        FormBorderStyle = FormBorderStyle.None;
        ShowInTaskbar = false;
        Text = "Second mouse";
        var timer = new System.Windows.Forms.Timer { Interval = 15 };
        timer.Tick += (s, e) => Follow();
        timer.Start();
    }
    protected override bool ShowWithoutActivation { get { return true; } }
    protected override CreateParams CreateParams {
        get { var p = base.CreateParams; p.ExStyle |= 0x80000 | 0x20 | 0x80 | 0x8000000; return p; } // layered, click-through, not in Alt+Tab, never active
    }

    void Follow() {
        IntPtr window; Point to; bool on, down;
        lock (gate) {
            window = over;
            to = target;
            down = isPressed || Environment.TickCount - pressedAt < 160; // a click is too short to see
            on = isWanted && IsWindowVisible(window) && !IsIconic(window);
        }
        if (!on) {
            if (isShown) SetWindowPos(Handle, IntPtr.Zero, 0, 0, 0, 0, 0x97); // hide
            isShown = false;
            return;
        }
        if (!isShown) { x = to.X; y = to.Y; }
        x += (to.X - x) * 0.45;
        y += (to.Y - y) * 0.45;
        if (Math.Abs(to.X - x) + Math.Abs(to.Y - y) < 1.5) { x = to.X; y = to.Y; }
        string now = (int)x + "," + (int)y + down;
        if (now != drawn || !isShown) Draw((int)x - Tip, (int)y - Tip, down);
        drawn = now;
        // Directly above its window, so whatever covers the window covers this too
        IntPtr above = GetWindow(window, 3);
        if (above != Handle || !isShown) SetWindowPos(Handle, above, 0, 0, 0, 0, 0x253);
        isShown = true;
    }

    void Draw(int left, int top, bool down) {
        using (Bitmap b = new Bitmap(Side, Side, PixelFormat.Format32bppPArgb)) {
            using (Graphics g = Graphics.FromImage(b)) {
                g.SmoothingMode = SmoothingMode.AntiAlias;
                if (down) {
                    using (Brush fill = new SolidBrush(Color.FromArgb(90, 86, 201, 144))) g.FillEllipse(fill, Tip - 14, Tip - 14, 28, 28);
                    using (Pen ring = new Pen(Color.FromArgb(255, 86, 201, 144), 3)) g.DrawEllipse(ring, Tip - 14, Tip - 14, 28, 28);
                }
                PointF[] arrow = { new PointF(0, 0), new PointF(0, 23), new PointF(5.5f, 18), new PointF(9.5f, 27), new PointF(13.5f, 25.2f), new PointF(9.6f, 16.5f), new PointF(17, 16.5f) };
                for (int i = 0; i < arrow.Length; i++) arrow[i] = new PointF(arrow[i].X + Tip, arrow[i].Y + Tip);
                using (Pen edge = new Pen(Color.FromArgb(255, 16, 25, 46), 4) { LineJoin = LineJoin.Round }) g.DrawPolygon(edge, arrow);
                using (Brush fill = new SolidBrush(Color.FromArgb(255, 143, 179, 255))) g.FillPolygon(fill, arrow);
                using (Pen edge = new Pen(Color.White, 1.4f) { LineJoin = LineJoin.Round }) g.DrawPolygon(edge, arrow);
            }
            IntPtr screen = GetDC(IntPtr.Zero), dc = CreateCompatibleDC(screen), bitmap = b.GetHbitmap(Color.FromArgb(0)), old = SelectObject(dc, bitmap);
            POINT at = new POINT { X = left, Y = top }, from = new POINT();
            SIZE size = new SIZE { W = Side, H = Side };
            Blend blend = new Blend { Alpha = 255, Format = 1 };
            UpdateLayeredWindow(Handle, screen, ref at, ref size, dc, ref from, 0, ref blend, 2);
            SelectObject(dc, old);
            DeleteObject(bitmap);
            DeleteDC(dc);
            ReleaseDC(IntPtr.Zero, screen);
        }
    }
}

/// <summary>The same rules as macro_engine.h in the firmware</summary>
class Engine {
    class Step { public string Action = "TAP"; public int Key; public int Duration = 50, Jitter; }

    const int HostTimeoutMs = 2000, StatusMs = 1000, StepGapMs = 5, MaxSteps = 128, MaxLine = 65536;
    static readonly JavaScriptSerializer Json = new JavaScriptSerializer { MaxJsonLength = 1024 * 1024 };

    readonly object gate = new object();
    readonly Hands hands;
    readonly Random random = new Random();
    readonly Stopwatch clock = Stopwatch.StartNew();

    List<Step> steps = new List<Step>();
    string loopMode = "inf";
    int targetLoops, restEvery;

    string state = "idle";
    int version;                    // goes up with every change of the state
    int step, loop, lastDelay;
    long lastHost, lastStatus;
    readonly List<int> pressed = new List<int>(); // down right now
    readonly List<int> held = new List<int>();    // held by the macro itself, pressed again after a pause
    int buttons;

    public Engine(Hands hands) { this.hands = hands; }

    bool IsActive { get { return state == "run" || state == "pause" || state == "live"; } }

    // --- State. Always under the lock. ---
    void Set(string next) {
        state = next;
        version++;
        Monitor.PulseAll(gate);
        Status();
    }

    void Status() {
        lastStatus = clock.ElapsedMilliseconds;
        bool isReady = true;
        if (!IsActive) try { hands.Check(); } catch (Exception) { isReady = false; }
        Program.Send("STAT", string.Format(CultureInfo.InvariantCulture, "{{\"st\":\"{0}\",\"step\":{1},\"total\":{2},\"loop\":{3},\"target\":{4},\"j_ms\":{5},\"ble\":{6}}}",
            state, step + 1, steps.Count, loop, targetLoops, lastDelay, isReady ? 1 : 0));
    }

    void KeyDown(int code) {
        Key key = Key.Of(code);
        if (key.Shift != null) hands.Press(key.Shift, true);
        if (!pressed.Contains(code)) pressed.Add(code); // first, so that it is released even if this fails half way
        hands.Press(key, true);
    }

    void KeyUp(int code) {
        pressed.Remove(code);
        Key key = Key.Of(code);
        hands.Press(key, false);
        if (key.Shift != null) hands.Press(key.Shift, false);
    }

    void ReleaseAll() {
        for (int i = pressed.Count - 1; i >= 0; i--) try { KeyUp(pressed[i]); } catch (Exception) { }
        pressed.Clear();
        foreach (int b in new[] { 1, 2, 4 }) if ((buttons & b) != 0) try { hands.Button(b, false); } catch (Exception) { }
        buttons = 0;
    }

    void End(string next) {
        ReleaseAll();
        held.Clear();
        hands.Done();
        Set(next);
    }

    static string CodeOf(Exception e) { return e is Fail ? e.Message : "FAILED"; }

    // --- The macro ---
    public void Run() {
        while (true) {
            try { Cycle(); } catch (Exception e) {
                lock (gate) {
                    if (state == "run") End("stop");
                    Program.Send("ERR", CodeOf(e));
                }
            }
        }
    }

    /// <summary>False when something else happened meanwhile</summary>
    bool Wait(int ms, int started) {
        long until = clock.ElapsedMilliseconds + ms;
        while (version == started) {
            long left = until - clock.ElapsedMilliseconds;
            if (left <= 0) return true;
            Monitor.Wait(gate, (int)left);
        }
        return false;
    }

    void Cycle() {
        lock (gate) {
            while (state != "run") Monitor.Wait(gate);
            int started = version;
            Step s = steps[step];
            int ms = s.Jitter == 0 ? s.Duration : Math.Max(5, s.Duration + random.Next(2 * s.Jitter + 1) - s.Jitter);
            bool isTimed = s.Action == "TAP" || s.Action == "DELAY";
            if (isTimed) lastDelay = ms;

            if (s.Action == "TAP") KeyDown(s.Key);
            else if (s.Action == "DOWN") { if (!held.Contains(s.Key)) held.Add(s.Key); KeyDown(s.Key); }
            else if (s.Action == "UP") { held.Remove(s.Key); KeyUp(s.Key); }
            // Whoever changed the state has released the keys. After a pause this step starts again.
            if (isTimed && !Wait(ms, started)) return;
            if (s.Action == "TAP") KeyUp(s.Key);

            step++;
            if (step >= steps.Count) {
                step = 0;
                loop++;
                if (loopMode == "once" || (loopMode == "count" && loop >= targetLoops)) { End("idle"); return; }
                if (restEvery > 0 && loop % restEvery == 0) {
                    lastDelay = 1000 + random.Next(2001);
                    if (!Wait(lastDelay, started)) return;
                }
            }
            Wait(StepGapMs, started);
        }
    }

    // --- Every tenth of a second ---
    public void Tick() {
        lock (gate) {
            long now = clock.ElapsedMilliseconds;
            if (IsActive && now - lastHost > HostTimeoutMs) {
                End("idle");
                step = loop = lastDelay = 0;
                Program.Send("WARN", "HOST_TIMEOUT_IDLE");
            }
            if (now - lastStatus >= StatusMs) Status();
        }
    }

    /// <summary>The app is gone</summary>
    public void Quit() { lock (gate) { ReleaseAll(); hands.Done(); } }

    // --- Lines from the app ---
    static void Reply(string error, string ok) { if (error == null) Program.Send("ACK", ok); else Program.Send("ERR", error); }

    public void Handle(string line) {
        if (line.Length >= MaxLine) { Program.Send("ERR", "RX_BUF_OVERFLOW"); return; }
        int colon = line.IndexOf(':');
        string header = colon < 0 ? line : line.Substring(0, colon), rest = colon < 0 ? "" : line.Substring(colon + 1);
        lock (gate) {
            lastHost = clock.ElapsedMilliseconds;
            switch (header) {
                case "PING": Program.Send("ACK", "PONG"); break;
                case "CMD": Command(rest); break;
                case "SYNC": Reply(Load(rest), "SYNC_OK"); break;
                case "DO": Live(rest); break;
                case "AIM":
                    if (IsActive) { Program.Send("ERR", "BUSY"); break; }
                    hands.Aim(Json.Deserialize<Dictionary<string, object>>(rest));
                    Status();
                    break;
                default: Program.Send("ERR", "UNKNOWN_HEADER"); break;
            }
        }
    }

    string Problem() { try { hands.Check(); return null; } catch (Exception e) { return CodeOf(e); } }

    void Command(string name) {
        switch (name) {
            case "INFO": Program.Send("INFO", "{\"fw\":\"virtual\",\"maxSteps\":" + MaxSteps + ",\"rx\":" + MaxLine + ",\"live\":1,\"abs\":1}"); break;
            case "STATUS": Status(); break;
            case "STOP": End("stop"); Program.Send("ACK", "STOP_OK"); break;
            case "UNSTICK": case "RELEASE": held.Clear(); ReleaseAll(); Program.Send("ACK", "UNSTICK_OK"); break;
            case "RUN": {
                string error = state == "live" ? "BUSY" : steps.Count == 0 ? "EMPTY_PROFILE" : Problem();
                if (error == null) {
                    ReleaseAll();
                    held.Clear();
                    step = loop = 0;
                    Set("run");
                }
                Reply(error, "RUN_OK");
                break;
            }
            case "LIVE": {
                string error = state == "run" || state == "pause" ? "BUSY" : Problem();
                if (error == null) {
                    ReleaseAll();
                    held.Clear();
                    Set("live");
                }
                Reply(error, "LIVE_OK");
                break;
            }
            case "PAUSE":
                if (state != "run") { Program.Send("ERR", "NOT_RUNNING"); break; }
                ReleaseAll();
                Set("pause");
                Program.Send("ACK", "PAUSE_OK");
                break;
            case "RESUME": {
                string error = state != "pause" ? "NOT_PAUSED" : Problem();
                if (error == null) {
                    foreach (int code in held) KeyDown(code);
                    Set("run");
                }
                Reply(error, "RESUME_OK");
                break;
            }
            default: Program.Send("ERR", "UNKNOWN_CMD"); break;
        }
    }

    static int Number(Dictionary<string, object> o, string name, int other) { object v; return o.TryGetValue(name, out v) && v != null ? Convert.ToInt32(v, CultureInfo.InvariantCulture) : other; }

    string Load(string json) {
        if (IsActive) return "BUSY";
        try {
            var p = Json.Deserialize<Dictionary<string, object>>(json);
            List<Step> next = new List<Step>();
            foreach (Dictionary<string, object> s in (IEnumerable)p["s"]) {
                Step one = new Step { Key = Number(s, "k", 0), Duration = Number(s, "d", 50), Jitter = Number(s, "j", 0) };
                object action;
                if (s.TryGetValue("a", out action)) one.Action = (string)action;
                if (!new[] { "TAP", "DOWN", "UP", "DELAY" }.Contains(one.Action)) return "INVALID_JSON";
                if (one.Action != "DELAY") Key.Of(one.Key);
                next.Add(one);
            }
            if (next.Count == 0) return "EMPTY_STEPS";
            if (next.Count > MaxSteps) return "MAX_STEPS_EXCEEDED";
            steps = next;
            loopMode = (string)p["m"];
            targetLoops = Number(p, "tl", 1);
            restEvery = Number(p, "mp", 0);
            step = loop = 0;
            return null;
        } catch (Fail e) { return e.Message; } catch (Exception) { return "INVALID_JSON"; }
    }

    // DO:<number> <verb> <a> <b>
    void Live(string rest) {
        string[] parts = rest.Split(' ');
        string number = parts[0], verb = parts.Length > 1 ? parts[1] : "";
        try {
            if (state != "live") throw new Fail("NOT_LIVE");
            int a = 0, b = 0;
            if (parts.Length > 2) int.TryParse(parts[2], out a);
            if (parts.Length > 3) int.TryParse(parts[3], out b);
            switch (verb) {
                case "KDOWN": KeyDown(a); break;
                case "KUP": KeyUp(a); break;
                case "MDOWN": case "MUP":
                    if (a != 1 && a != 2 && a != 4) throw new Fail("BAD_VALUE");
                    if (verb == "MDOWN") { buttons |= a; hands.Button(a, true); } else { buttons &= ~a; hands.Button(a, false); }
                    break;
                case "MOVE": hands.Move(a, b); break;
                case "MOVETO": hands.MoveTo(a, b); break;
                case "PASSBY": hands.PassBy(a, b); break;
                case "WHEEL":
                    if (Math.Abs(a) > 50) throw new Fail("BAD_VALUE");
                    if (hands is MuMuHands) { new Thread(() => Swipe((MuMuHands)hands, a, number)) { IsBackground = true }.Start(); return; }
                    hands.Wheel(a);
                    break;
                default: throw new Fail("UNKNOWN_ACTION");
            }
            Program.Send("DONE", number);
        } catch (Exception e) {
            string code = CodeOf(e);
            Program.Send("FAIL", number + " " + code);
            if (state == "live" && code != "BAD_VALUE" && code != "UNKNOWN_ACTION") End("stop");
        }
    }

    // Takes a while, so it must not keep a STOP waiting
    void Swipe(MuMuHands finger, int amount, string number) {
        try {
            lock (gate) {
                int started = version;
                int length = finger.SwipeLength(amount), x = finger.At.X, y = finger.At.Y;
                if (state != "live") throw new Fail("NOT_LIVE");
                buttons |= 1;
                finger.Button(1, true);
                for (int i = 1; i <= MuMuHands.SwipeSteps; i++) {
                    if (!Wait(MuMuHands.SwipeStepMs, started)) throw new Fail("NOT_LIVE");
                    finger.MoveTo(x, y + length * i / MuMuHands.SwipeSteps);
                }
                if (!Wait(80, started)) throw new Fail("NOT_LIVE");
                buttons &= ~1;
                finger.Button(1, false);
                finger.MoveTo(x, y);
            }
            Program.Send("DONE", number);
        } catch (Exception e) {
            lock (gate) if (state == "live") End("stop");
            Program.Send("FAIL", number + " " + CodeOf(e));
        }
    }
}

static class Program {
    [DllImport("winmm.dll")] static extern uint timeBeginPeriod(uint ms);

    static readonly object gate = new object();
    static StreamWriter output;
    static Regex blocked;

    public static void Send(string header, string payload) {
        lock (gate) try { output.Write(header + ":" + payload + "\n"); } catch (IOException) { } catch (ObjectDisposedException) { }
    }
    public static bool IsBlocked(string process) { return blocked != null && blocked.IsMatch(process ?? ""); }

    static void Main(string[] args) {
        string mode = "test";
        for (int i = 0; i + 1 < args.Length; i++) {
            if (args[i] == "--mode") mode = args[i + 1];
            if (args[i] == "--blocked") blocked = new Regex(args[i + 1], RegexOptions.IgnoreCase);
        }
        StreamReader input = new StreamReader(Console.OpenStandardInput(), new UTF8Encoding(false));
        output = new StreamWriter(Console.OpenStandardOutput(), new UTF8Encoding(false)) { AutoFlush = true };
        if (mode != "test") Win.UseRealPixels();
        timeBeginPeriod(1);
        if (mode == "window" || mode == "mumu") Ghost.Start();
        if (mode == "window") FrontGuard.Start();

        Hands hands = mode == "pc" ? new PcHands() : mode == "window" ? new WindowHands() : mode == "mumu" ? (Hands)new MuMuHands() : new TestHands();
        Engine engine = new Engine(hands);
        AppDomain.CurrentDomain.ProcessExit += (s, e) => engine.Quit();
        new Thread(engine.Run) { IsBackground = true, Priority = ThreadPriority.AboveNormal }.Start();
        new Thread(() => { while (true) { engine.Tick(); Thread.Sleep(100); } }) { IsBackground = true }.Start();

        string line;
        while ((line = input.ReadLine()) != null) { // ends when the app closes, also after a crash
            if (line.Length == 0) continue;
            try { engine.Handle(line); } catch (Exception e) { Send("ERR", "FAILED " + e.GetType().Name); }
        }
        engine.Quit();
        Environment.Exit(0);
    }
}
