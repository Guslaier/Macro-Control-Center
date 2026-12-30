using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;
using System.Diagnostics;
using System.IO;
using System.Windows.Forms;

class Program {
    delegate void WinEventDelegate(IntPtr hWinEventHook, uint eventType, IntPtr hwnd, int idObject, int idChild, uint dwEventThread, uint dwmsEventTime);
    delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);

    [DllImport("user32.dll")]
    static extern IntPtr SetWinEventHook(uint eventMin, uint eventMax, IntPtr hmodWinEventProc, WinEventDelegate lpfnWinEventProc, uint idProcess, uint idThread, uint dwFlags);

    [DllImport("user32.dll")]
    static extern bool UnhookWinEvent(IntPtr hWinEventHook);

    [DllImport("user32.dll")]
    static extern IntPtr GetForegroundWindow();

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    static extern int GetWindowText(IntPtr hWnd, StringBuilder text, int count);

    [DllImport("user32.dll")]
    static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint processId);

    [DllImport("user32.dll")]
    static extern bool EnumWindows(EnumWindowsProc enumProc, IntPtr lParam);

    [DllImport("user32.dll")]
    static extern IntPtr OpenDesktop(string lpszDesktop, uint dwFlags, bool fInherit, uint dwDesiredAccess);

    [DllImport("user32.dll")]
    static extern bool EnumDesktopWindows(IntPtr hDesktop, EnumWindowsProc lpfn, IntPtr lParam);

    [DllImport("user32.dll")]
    static extern bool CloseDesktop(IntPtr hDesktop);

    [DllImport("user32.dll")]
    static extern bool IsWindowVisible(IntPtr hWnd);

    [DllImport("user32.dll")]
    static extern IntPtr GetWindow(IntPtr hWnd, uint uCmd);
    const uint GW_OWNER = 4;

    [DllImport("user32.dll")]
    static extern int GetWindowLong(IntPtr hWnd, int nIndex);
    const int GWL_EXSTYLE = -20;
    const int WS_EX_TOOLWINDOW = 0x00000080;

    const uint EVENT_SYSTEM_FOREGROUND = 3;
    const uint WINEVENT_OUTOFCONTEXT = 0;

    static WinEventDelegate procDelegate;
    static string lastOutput = "";

    static void PrintWindow(IntPtr hwnd) {
        if (hwnd == IntPtr.Zero) return;
        StringBuilder sb = new StringBuilder(512);
        GetWindowText(hwnd, sb, 512);
        // One line per event, so a title must never contain a line break
        string title = sb.ToString().Replace('\r', ' ').Replace('\n', ' ').Trim();

        uint pid = 0;
        GetWindowThreadProcessId(hwnd, out pid);
        string proc = "";
        try {
            if (pid > 0) {
                Process p = Process.GetProcessById((int)pid);
                proc = p.ProcessName;
            }
        } catch {}

        if (string.IsNullOrEmpty(title) && string.IsNullOrEmpty(proc)) return;
        
        string combined = proc + "|||" + title;
        if (combined == lastOutput) return;
        lastOutput = combined;

        try {
            Console.WriteLine(combined);
        } catch (IOException) {
            // The app that started us is gone
            Environment.Exit(0);
        }
    }

    static string EscapeJson(string value) {
        StringBuilder sb = new StringBuilder(value.Length + 8);
        foreach (char c in value) {
            if (c == '"' || c == '\\') sb.Append('\\').Append(c);
            else if (c < ' ') sb.Append("\\u").Append(((int)c).ToString("x4"));
            else sb.Append(c);
        }
        return sb.ToString();
    }

    static void WinEventProc(IntPtr hWinEventHook, uint eventType, IntPtr hwnd, int idObject, int idChild, uint dwEventThread, uint dwmsEventTime) {
        PrintWindow(hwnd);
    }

    static void ListAllWindows() {
        Dictionary<string, string> winMap = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);

        EnumWindowsProc enumHandler = (hWnd, lParam) => {
            if (!IsWindowVisible(hWnd)) return true;
            int exStyle = GetWindowLong(hWnd, GWL_EXSTYLE);
            if ((exStyle & WS_EX_TOOLWINDOW) != 0) return true;

            StringBuilder sb = new StringBuilder(512);
            GetWindowText(hWnd, sb, 512);
            string title = sb.ToString().Trim();
            if (string.IsNullOrEmpty(title)) return true;

            // Filter out system background shell titles
            if (title == "OleMainThreadWndName" || title == "Default IME" || title == "MSCTFIME UI" ||
                title == "DWM Notification Window" || title == "Settings" || title == "Program Manager") return true;

            uint pid = 0;
            GetWindowThreadProcessId(hWnd, out pid);
            string proc = "";
            try {
                if (pid > 0) {
                    Process p = Process.GetProcessById((int)pid);
                    proc = p.ProcessName;
                }
            } catch {}

            if (string.IsNullOrEmpty(proc)) return true;
            if (proc.Equals("electron", StringComparison.OrdinalIgnoreCase) || 
                proc.Equals("System", StringComparison.OrdinalIgnoreCase)) return true;

            if (!winMap.ContainsKey(proc)) {
                winMap[proc] = title;
            }
            return true;
        };

        IntPtr hDesk = OpenDesktop("default", 0, false, 0x0100 /* DESKTOP_ENUMERATE */);
        if (hDesk != IntPtr.Zero) {
            EnumDesktopWindows(hDesk, enumHandler, IntPtr.Zero);
            CloseDesktop(hDesk);
        } else {
            EnumWindows(enumHandler, IntPtr.Zero);
        }

        // Output as JSON
        StringBuilder json = new StringBuilder();
        json.Append("[");
        bool first = true;
        foreach (KeyValuePair<string, string> kvp in winMap) {
            if (!first) json.Append(",");
            first = false;
            json.Append("{\"process\":\"" + EscapeJson(kvp.Key) + "\",\"title\":\"" + EscapeJson(kvp.Value) + "\"}");
        }
        json.Append("]");
        Console.WriteLine(json.ToString());
    }

    static void Main(string[] args) {
        // The app reads UTF-8. The default here is the system code page, which breaks Thai titles.
        StreamWriter utf8Out = new StreamWriter(Console.OpenStandardOutput(), new UTF8Encoding(false));
        utf8Out.AutoFlush = true;
        Console.SetOut(utf8Out);

        if (args.Length > 0 && args[0].Equals("list", StringComparison.OrdinalIgnoreCase)) {
            ListAllWindows();
            return;
        }

        procDelegate = new WinEventDelegate(WinEventProc);
        IntPtr hook = SetWinEventHook(EVENT_SYSTEM_FOREGROUND, EVENT_SYSTEM_FOREGROUND, IntPtr.Zero, procDelegate, 0, 0, WINEVENT_OUTOFCONTEXT);

        Timer timer = new Timer();
        timer.Interval = 400;
        timer.Tick += (s, e) => {
            PrintWindow(GetForegroundWindow());
        };
        timer.Start();

        PrintWindow(GetForegroundWindow());

        Application.Run();

        if (hook != IntPtr.Zero) {
            UnhookWinEvent(hook);
        }
    }
}
