// Windows and what is in them. Part of ScreenFinder.exe and VirtualBoard.exe.
using System;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.Runtime.InteropServices;

/// <summary>Something the app has a message for, see MESSAGES in finder.cjs</summary>
class Fail : Exception { public Fail(string code) : base(code) { } }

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

    [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr h);
    [DllImport("user32.dll")] static extern bool BringWindowToTop(IntPtr h);
    [DllImport("user32.dll")] static extern bool AttachThreadInput(uint from, uint to, bool isOn);
    [DllImport("kernel32.dll")] static extern uint GetCurrentThreadId();

    /// <summary>
    /// Brings a program to the front, right after the user has pressed a button in this app. Windows lets only the
    /// program in front do that, so for this moment this thread shares the input of the app.
    /// </summary>
    public static bool ToFront(string process) {
        IntPtr h = Find(process);
        if (IsIconic(h)) ShowWindow(h, 9);
        for (int i = 0; i < 4; i++) {
            IntPtr front = GetForegroundWindow();
            if (front == h) return true;
            uint pid, other = front == IntPtr.Zero ? 0 : GetWindowThreadProcessId(front, out pid), mine = GetCurrentThreadId();
            bool isShared = other != 0 && other != mine && AttachThreadInput(mine, other, true);
            try {
                BringWindowToTop(h);
                SetForegroundWindow(h);
            } finally {
                if (isShared) AttachThreadInput(mine, other, false);
            }
            for (int j = 0; j < 6 && GetForegroundWindow() != h; j++) System.Threading.Thread.Sleep(25);
        }
        return GetForegroundWindow() == h;
    }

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

    // --- Windows that may be behind others ---
    [DllImport("user32.dll")] static extern bool IsWindow(IntPtr h);
    [DllImport("user32.dll")] static extern bool IsHungAppWindow(IntPtr h);
    [DllImport("user32.dll")] static extern bool PrintWindow(IntPtr h, IntPtr dc, uint flags);
    [DllImport("user32.dll")] static extern uint GetDpiForWindow(IntPtr h);

    static string behindName;
    static IntPtr behind;

    /// <summary>The window of a program, wherever it is, as long as it is not minimized</summary>
    public static IntPtr Behind(string process) {
        if (!Is(behindName, process) || !IsWindow(behind) || !IsWindowVisible(behind) || IsIconic(behind)) {
            behind = Find(process);
            behindName = process;
        }
        if (IsIconic(behind)) throw new Fail("MINIMIZED");
        if (IsHungAppWindow(behind)) throw new Fail("NO_WINDOW");
        return behind;
    }

    /// <summary>All of the window without its invisible border, also the part outside of the screens</summary>
    public static Rectangle Whole(IntPtr h) {
        RECT r;
        if (DwmGetWindowAttribute(h, 9, out r, Marshal.SizeOf(typeof(RECT))) != 0 && !GetWindowRect(h, out r)) throw new Fail("NO_WINDOW");
        if (r.R - r.L < 8 || r.B - r.T < 8) throw new Fail("NO_WINDOW");
        return Rectangle.FromLTRB(r.L, r.T, r.R, r.B);
    }

    /// <summary>Below 1 for old programs that Windows enlarges on a scaled screen: they count in smaller steps</summary>
    public static double OwnScale(IntPtr h) {
        try { return GetDpiForWindow(h) / (double)Dpi(h); } catch (EntryPointNotFoundException) { return 1; }
    }

    static IntPtr woken;
    /// <summary>
    /// The very first picture of a covered window that does not move is black, because Windows has not put it
    /// together yet. So one is taken for nothing before the first one that counts.
    /// </summary>
    public static IntPtr Awake(IntPtr h) {
        if (h == woken) return h;
        using (Print(h, new Rectangle(0, 0, 1, 1))) { }
        System.Threading.Thread.Sleep(60);
        woken = h;
        return h;
    }

    /// <summary>Lets the window draw itself, so it does not matter what is in front of it</summary>
    public static Bitmap Print(IntPtr h, Rectangle part) {
        const uint WithEverything = 2;
        RECT r;
        if (!GetWindowRect(h, out r)) throw new Fail("NO_WINDOW");
        double own = OwnScale(h);
        using (Bitmap whole = new Bitmap(Math.Max(1, (int)((r.R - r.L) * own)), Math.Max(1, (int)((r.B - r.T) * own)), PixelFormat.Format32bppRgb)) {
            using (Graphics g = Graphics.FromImage(whole)) {
                IntPtr dc = g.GetHdc();
                bool isDrawn = PrintWindow(h, dc, WithEverything);
                g.ReleaseHdc(dc);
                if (!isDrawn) throw new Fail("NO_WINDOW");
            }
            Rectangle at = new Rectangle((int)((part.X - r.L) * own), (int)((part.Y - r.T) * own), (int)(part.Width * own), (int)(part.Height * own));
            Bitmap b = new Bitmap(part.Width, part.Height, PixelFormat.Format32bppRgb);
            using (Graphics g = Graphics.FromImage(b)) {
                g.InterpolationMode = InterpolationMode.HighQualityBicubic;
                if (own == 1) g.DrawImageUnscaled(whole, -at.X, -at.Y);
                else g.DrawImage(whole, new Rectangle(0, 0, part.Width, part.Height), at, GraphicsUnit.Pixel);
            }
            return b;
        }
    }

    /// <summary>With the invisible border that PrintWindow draws too</summary>
    public static Rectangle Outer(IntPtr h) {
        RECT r;
        if (!GetWindowRect(h, out r)) throw new Fail("NO_WINDOW");
        return Rectangle.FromLTRB(r.L, r.T, r.R, r.B);
    }

    /// <summary>True when the window is in front, all of it is on a screen, and nothing lies over it</summary>
    public static bool IsUncovered(IntPtr h, Rectangle r) {
        if (GetForegroundWindow() != h) return false;
        Rectangle all = new Rectangle(GetSystemMetrics(76), GetSystemMetrics(77), GetSystemMetrics(78), GetSystemMetrics(79));
        if (!all.Contains(r)) return false;
        for (int y = 1; y < 12; y++) for (int x = 1; x < 12; x++)
            if (GetAncestor(WindowFromPoint(new POINT { X = r.X + r.Width * x / 12, Y = r.Y + r.Height * y / 12 }), 2) != h) return false;
        return true;
    }

    public static Point Cursor() { POINT p; GetCursorPos(out p); return new Point(p.X, p.Y); }

    public static string ProcessAt(int x, int y) { return ProcessOf(GetAncestor(WindowFromPoint(new POINT { X = x, Y = y }), 2)); }

    public static Bitmap Capture(Rectangle r) {
        Bitmap b = new Bitmap(r.Width, r.Height, PixelFormat.Format32bppRgb);
        using (Graphics g = Graphics.FromImage(b)) g.CopyFromScreen(r.Location, Point.Empty, r.Size, CopyPixelOperation.SourceCopy);
        return b;
    }
}
