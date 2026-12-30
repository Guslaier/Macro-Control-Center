// Sees and touches a MuMu player through the library that MuMu itself brings along for this. Works while
// the player is covered or minimized, and never uses the mouse of this PC.
// Part of ScreenFinder.exe (pictures) and VirtualBoard.exe (touches and keys).
using System;
using System.Drawing;
using System.Drawing.Imaging;
using System.IO;
using System.Runtime.InteropServices;

unsafe static class MuMu {
    const string Dll = "external_renderer_ipc.dll";
    const CallingConvention C = CallingConvention.Cdecl;
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)] static extern IntPtr LoadLibrary(string file);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern IntPtr CreateFile(string name, uint access, uint share, IntPtr security, uint how, uint flags, IntPtr template);
    [DllImport("kernel32.dll")] static extern bool SetStdHandle(int which, IntPtr handle);
    [DllImport(Dll, CallingConvention = C, CharSet = CharSet.Unicode)] static extern int nemu_connect(string root, int player);
    [DllImport(Dll, CallingConvention = C)] static extern void nemu_disconnect(int handle);
    [DllImport(Dll, CallingConvention = C)] static extern int nemu_capture_display(int handle, uint display, int size, ref int w, ref int h, byte* pixels);
    [DllImport(Dll, CallingConvention = C)] static extern int nemu_input_event_touch_down(int handle, int display, int x, int y);
    [DllImport(Dll, CallingConvention = C)] static extern int nemu_input_event_touch_up(int handle, int display);
    [DllImport(Dll, CallingConvention = C)] static extern int nemu_input_event_key_down(int handle, int display, int key);
    [DllImport(Dll, CallingConvention = C)] static extern int nemu_input_event_key_up(int handle, int display, int key);

    static bool isLoaded;
    static int handle;
    static string openRoot;
    static int openPlayer;
    static byte[] pixels = new byte[0];

    static void Load(string root) {
        if (isLoaded) return;
        // The library prints notes. They must not get between the answers of this program.
        IntPtr nowhere = CreateFile("NUL", 0x40000000, 3, IntPtr.Zero, 3, 0, IntPtr.Zero);
        SetStdHandle(-11, nowhere);
        SetStdHandle(-12, nowhere);
        foreach (string part in new[] { @"nx_main\sdk\", @"shell\sdk\" }) {
            string file = Path.Combine(root, part + Dll);
            if (File.Exists(file) && LoadLibrary(file) != IntPtr.Zero) { isLoaded = true; return; }
        }
        throw new Fail("NO_PLAYER");
    }

    public static void Open(string root, int player) {
        if (handle > 0 && root == openRoot && player == openPlayer) return;
        Close();
        Load(root);
        handle = nemu_connect(root, player);
        openRoot = root;
        openPlayer = player;
        if (handle <= 0) throw new Fail("NO_PLAYER");
    }

    public static void Close() {
        if (handle > 0) nemu_disconnect(handle);
        handle = 0;
    }

    // After the player was closed and opened again, the old connection is dead. One new try.
    static void Do(Func<int> call) {
        for (int i = 0; ; i++) {
            if (handle > 0 && call() == 0) return;
            if (i == 1 || openRoot == null) { Close(); throw new Fail("NO_PLAYER"); }
            Close();
            Open(openRoot, openPlayer);
        }
    }

    public static Size ScreenSize() {
        int w = 0, h = 0;
        Do(() => nemu_capture_display(handle, 0, 0, ref w, ref h, null));
        if (w < 8 || h < 8) throw new Fail("NO_PLAYER");
        return new Size(w, h);
    }

    public static Bitmap Capture() {
        for (int i = 0; ; i++) {
            Size size = ScreenSize();
            int w = size.Width, h = size.Height;
            if (pixels.Length != w * h * 4) pixels = new byte[w * h * 4];
            Do(() => { fixed (byte* p = pixels) return nemu_capture_display(handle, 0, pixels.Length, ref w, ref h, p); });
            if (w != size.Width || h != size.Height) { // turned at this very moment
                if (i == 3) throw new Fail("NO_PLAYER");
                continue;
            }
            Bitmap b = new Bitmap(w, h, PixelFormat.Format32bppRgb);
            BitmapData d = b.LockBits(new Rectangle(0, 0, w, h), ImageLockMode.WriteOnly, PixelFormat.Format32bppRgb);
            fixed (byte* p = pixels) {
                for (int y = 0; y < h; y++) { // it comes bottom row first, red before blue
                    uint* from = (uint*)p + (h - 1 - y) * w;
                    uint* to = (uint*)((byte*)d.Scan0 + y * d.Stride);
                    for (int x = 0; x < w; x++) {
                        uint v = from[x];
                        to[x] = 0xFF000000 | ((v & 0xFF) << 16) | (v & 0xFF00) | ((v >> 16) & 0xFF);
                    }
                }
            }
            b.UnlockBits(d);
            return b;
        }
    }

    /// <summary>Pictures only fit the resolution they were captured in. This stands in for the screen scale.</summary>
    public static int Dpi(Size s) { return Math.Max(48, Math.Min(960, (int)Math.Round(Math.Min(s.Width, s.Height) * 96 / 900.0))); }

    public static void Touch(int x, int y) { Do(() => nemu_input_event_touch_down(handle, 0, x, y)); }
    public static void Lift() { if (handle > 0) nemu_input_event_touch_up(handle, 0); }
    public static void Key(int code, bool isDown) {
        if (isDown) Do(() => nemu_input_event_key_down(handle, 0, code));
        else if (handle > 0) nemu_input_event_key_up(handle, 0, code);
    }
}
