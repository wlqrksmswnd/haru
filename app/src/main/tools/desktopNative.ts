/**
 * The desktop helper's code (tools/desktopHost.ts): C# compiled once by Add-Type, and the
 * PowerShell loop that reads one JSON request per stdin line and writes one JSON reply line.
 * index.ts writes HOST_SCRIPT to userData\desktop-host.ps1 and runs it with -File: a multi-line
 * here-string sent through -Command - would be run line by line and break.
 *
 * Keep both ASCII only: Windows PowerShell 5.1 reads a -File script without a BOM as ANSI.
 * Coordinates are physical pixels: the helper is per-monitor DPI aware (v2) from the start.
 */
export const NATIVE_CS = `
using System;
using System.Collections;
using System.Collections.Generic;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Windows.Automation;

[ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")]
class HaruMMDeviceEnumerator {}

[Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IHaruMMDeviceEnumerator {
  [PreserveSig] int EnumAudioEndpoints(int dataFlow, int stateMask, out IntPtr devices);
  [PreserveSig] int GetDefaultAudioEndpoint(int dataFlow, int role, out IHaruMMDevice device);
}

[Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IHaruMMDevice {
  [PreserveSig] int Activate(ref Guid iid, int clsCtx, IntPtr activationParams, [MarshalAs(UnmanagedType.IUnknown)] out object iface);
}

[Guid("5CDF2C82-841E-4546-9722-0CF74078229A"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IHaruAudioEndpointVolume {
  [PreserveSig] int RegisterControlChangeNotify(IntPtr notify);
  [PreserveSig] int UnregisterControlChangeNotify(IntPtr notify);
  [PreserveSig] int GetChannelCount(out int count);
  [PreserveSig] int SetMasterVolumeLevel(float levelDB, ref Guid ctx);
  [PreserveSig] int SetMasterVolumeLevelScalar(float level, ref Guid ctx);
  [PreserveSig] int GetMasterVolumeLevel(out float levelDB);
  [PreserveSig] int GetMasterVolumeLevelScalar(out float level);
  [PreserveSig] int SetChannelVolumeLevel(uint channel, float levelDB, ref Guid ctx);
  [PreserveSig] int SetChannelVolumeLevelScalar(uint channel, float level, ref Guid ctx);
  [PreserveSig] int GetChannelVolumeLevel(uint channel, out float levelDB);
  [PreserveSig] int GetChannelVolumeLevelScalar(uint channel, out float level);
  [PreserveSig] int SetMute([MarshalAs(UnmanagedType.Bool)] bool mute, ref Guid ctx);
  [PreserveSig] int GetMute([MarshalAs(UnmanagedType.Bool)] out bool mute);
}

public static class HaruNative {
  [StructLayout(LayoutKind.Sequential)]
  public struct RECT { public int Left, Top, Right, Bottom; }

  [DllImport("user32.dll")] static extern bool SetProcessDpiAwarenessContext(IntPtr value);
  [DllImport("user32.dll")] static extern bool IsWindow(IntPtr h);
  [DllImport("user32.dll")] static extern bool IsIconic(IntPtr h);
  [DllImport("user32.dll")] static extern bool IsZoomed(IntPtr h);
  [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr h, int cmd);
  [DllImport("user32.dll")] static extern bool SetWindowPos(IntPtr h, IntPtr after, int x, int y, int cx, int cy, uint flags);
  [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] static extern bool BringWindowToTop(IntPtr h);
  [DllImport("user32.dll")] static extern bool PostMessage(IntPtr h, uint msg, IntPtr w, IntPtr l);
  [DllImport("user32.dll")] static extern bool PrintWindow(IntPtr h, IntPtr hdc, uint flags);
  [DllImport("user32.dll")] static extern void keybd_event(byte vk, byte scan, uint flags, UIntPtr extra);
  [DllImport("user32.dll")] static extern IntPtr MonitorFromWindow(IntPtr h, uint flags);
  [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr h, int attr, out RECT r, int size);

  const int SW_MAXIMIZE = 3, SW_MINIMIZE = 6, SW_RESTORE = 9;
  const uint SWP_NOZORDER = 0x0004, SWP_NOACTIVATE = 0x0010;
  const uint WM_CLOSE = 0x0010;
  const uint KEYEVENTF_EXTENDEDKEY = 0x1, KEYEVENTF_KEYUP = 0x2;
  const byte VK_MENU = 0x12;

  public static void Init() {
    try { SetProcessDpiAwarenessContext(new IntPtr(-4)); } catch {}
  }

  static IntPtr Win(long hwnd) {
    IntPtr h = new IntPtr(hwnd);
    if (!IsWindow(h)) throw new Exception("no window");
    return h;
  }

  // x, y, w, h: the visible frame. Windows 10/11 windows carry invisible resize borders
  // outside it, so the window rect is grown by those borders. A window that lands on a monitor
  // with another scale resizes itself (WM_DPICHANGED) and its borders change: place it again.
  public static void Move(long hwnd, int x, int y, int w, int h) {
    IntPtr win = Win(hwnd);
    if (IsIconic(win) || IsZoomed(win)) ShowWindow(win, SW_RESTORE);
    IntPtr before = MonitorFromWindow(win, 2);
    Place(win, x, y, w, h);
    if (MonitorFromWindow(win, 2) != before) Place(win, x, y, w, h);
  }

  static void Place(IntPtr win, int x, int y, int w, int h) {
    RECT outer, frame;
    int l = 0, t = 0, r = 0, b = 0;
    if (GetWindowRect(win, out outer) && DwmGetWindowAttribute(win, 9, out frame, Marshal.SizeOf(typeof(RECT))) == 0) {
      l = frame.Left - outer.Left; t = frame.Top - outer.Top;
      r = outer.Right - frame.Right; b = outer.Bottom - frame.Bottom;
    }
    if (!SetWindowPos(win, IntPtr.Zero, x - l, y - t, w + l + r, h + t + b, SWP_NOZORDER | SWP_NOACTIVATE))
      throw new Exception("move failed");
  }

  public static void Show(long hwnd, string state) {
    IntPtr win = Win(hwnd);
    if (state == "max") ShowWindow(win, SW_MAXIMIZE);
    else if (state == "min") ShowWindow(win, SW_MINIMIZE);
    else if (state == "restore") ShowWindow(win, SW_RESTORE);
    else if (state == "front") Front(win);
    else throw new Exception("bad state");
  }

  static void Front(IntPtr win) {
    if (IsIconic(win)) ShowWindow(win, SW_RESTORE);
    if (SetForegroundWindow(win) && GetForegroundWindow() == win) return;
    // A background process may not take the foreground: a key press first lifts that lock.
    keybd_event(VK_MENU, 0, KEYEVENTF_EXTENDEDKEY, UIntPtr.Zero);
    keybd_event(VK_MENU, 0, KEYEVENTF_EXTENDEDKEY | KEYEVENTF_KEYUP, UIntPtr.Zero);
    BringWindowToTop(win);
    SetForegroundWindow(win);
  }

  // The window drawn by itself (PW_RENDERFULLCONTENT: also when covered), as PNG bytes in memory.
  public static byte[] Capture(long hwnd) {
    IntPtr h = Win(hwnd);
    if (IsIconic(h)) throw new Exception("minimized");
    RECT r;
    if (!GetWindowRect(h, out r)) throw new Exception("no window");
    int w = r.Right - r.Left, ht = r.Bottom - r.Top;
    if (w <= 0 || ht <= 0) throw new Exception("minimized");
    using (var bmp = new System.Drawing.Bitmap(w, ht)) {
      using (var g = System.Drawing.Graphics.FromImage(bmp)) {
        IntPtr dc = g.GetHdc();
        try { PrintWindow(h, dc, 2); } finally { g.ReleaseHdc(dc); }
      }
      using (var ms = new System.IO.MemoryStream()) {
        bmp.Save(ms, System.Drawing.Imaging.ImageFormat.Png);
        return ms.ToArray();
      }
    }
  }

  public static bool Exists(long hwnd) {
    return IsWindow(new IntPtr(hwnd));
  }

  public static void Close(long hwnd) {
    if (!PostMessage(Win(hwnd), WM_CLOSE, IntPtr.Zero, IntPtr.Zero)) throw new Exception("close failed");
  }

  public static void Key(int vk) {
    keybd_event((byte)vk, 0, KEYEVENTF_EXTENDEDKEY, UIntPtr.Zero);
    keybd_event((byte)vk, 0, KEYEVENTF_EXTENDEDKEY | KEYEVENTF_KEYUP, UIntPtr.Zero);
  }

  // ---- Stage 3.5-7: the front window, typing and fixed keys ----

  [StructLayout(LayoutKind.Sequential)]
  struct MOUSEINPUT { public int dx, dy; public uint mouseData, dwFlags, time; public IntPtr extra; }
  [StructLayout(LayoutKind.Sequential)]
  struct KEYBDINPUT { public ushort wVk, wScan; public uint dwFlags, time; public IntPtr extra; }
  // The union is as big as MOUSEINPUT: with KEYBDINPUT alone the size is wrong on x64 and
  // SendInput sends nothing.
  [StructLayout(LayoutKind.Explicit)]
  struct INPUTUNION { [FieldOffset(0)] public MOUSEINPUT mi; [FieldOffset(0)] public KEYBDINPUT ki; }
  [StructLayout(LayoutKind.Sequential)]
  struct INPUT { public uint type; public INPUTUNION u; }

  [DllImport("user32.dll", SetLastError = true)] static extern uint SendInput(uint n, INPUT[] inputs, int size);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder s, int max);
  [DllImport("user32.dll")] static extern int GetWindowTextLength(IntPtr h);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder s, int max);
  [DllImport("kernel32.dll")] static extern IntPtr OpenProcess(uint access, bool inherit, uint pid);
  [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr h);
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern bool QueryFullProcessImageName(IntPtr p, uint flags, StringBuilder s, ref uint size);
  [DllImport("advapi32.dll")] static extern bool OpenProcessToken(IntPtr p, uint access, out IntPtr token);
  [DllImport("advapi32.dll")] static extern bool GetTokenInformation(IntPtr token, int cls, out int value, int size, out int ret);
  [DllImport("imm32.dll")] static extern IntPtr ImmGetDefaultIMEWnd(IntPtr h);
  [DllImport("user32.dll")] static extern IntPtr SendMessageTimeout(IntPtr h, uint msg, IntPtr w, IntPtr l, uint flags, uint ms, out IntPtr result);

  const uint INPUT_KEYBOARD = 1, KEYEVENTF_UNICODE = 0x4;
  const uint PROCESS_QUERY_LIMITED_INFORMATION = 0x1000, TOKEN_QUERY = 0x8;
  const int TOKEN_ELEVATION = 20;
  const uint WM_IME_CONTROL = 0x283, SMTO_ABORTIFHUNG = 0x2;
  const int IMC_GETCONVERSIONMODE = 1, IMC_GETOPENSTATUS = 5, IMC_SETOPENSTATUS = 6;
  const long IME_CMODE_NATIVE = 1;
  static readonly bool selfElevated = Elevated((uint)Process.GetCurrentProcess().Id);

  public static string ClassOf(IntPtr h) {
    StringBuilder s = new StringBuilder(256);
    GetClassName(h, s, s.Capacity);
    return s.ToString();
  }

  static string TitleOf(IntPtr h) {
    StringBuilder s = new StringBuilder(GetWindowTextLength(h) + 1);
    GetWindowText(h, s, s.Capacity);
    return s.ToString();
  }

  static string ExeOf(uint pid) {
    IntPtr p = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid);
    if (p != IntPtr.Zero) {
      try {
        StringBuilder s = new StringBuilder(1024);
        uint size = (uint)s.Capacity;
        if (QueryFullProcessImageName(p, 0, s, ref size)) return System.IO.Path.GetFileName(s.ToString());
      } finally { CloseHandle(p); }
    }
    try { return Process.GetProcessById((int)pid).ProcessName + ".exe"; } catch { return ""; }
  }

  // A process whose token cannot be read counts as elevated: Windows drops input sent to it.
  static bool Elevated(uint pid) {
    IntPtr p = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid);
    if (p == IntPtr.Zero) return true;
    try {
      IntPtr t;
      if (!OpenProcessToken(p, TOKEN_QUERY, out t)) return true;
      try {
        int v, ret;
        if (!GetTokenInformation(t, TOKEN_ELEVATION, out v, 4, out ret)) return true;
        return v != 0;
      } finally { CloseHandle(t); }
    } finally { CloseHandle(p); }
  }

  public static Hashtable FrontInfo() {
    IntPtr h = GetForegroundWindow();
    Hashtable t = new Hashtable();
    uint pid = 0;
    if (h != IntPtr.Zero) GetWindowThreadProcessId(h, out pid);
    t["hwnd"] = h.ToInt64();
    t["pid"] = (long)pid;
    t["exe"] = pid == 0 ? "" : ExeOf(pid);
    t["title"] = h == IntPtr.Zero ? "" : TitleOf(h);
    t["className"] = h == IntPtr.Zero ? "" : ClassOf(h);
    t["elevated"] = pid != 0 && Elevated(pid);
    return t;
  }

  // Keys go only to the window in front, and not into an elevated one we cannot reach.
  static IntPtr Typable(long hwnd) {
    IntPtr h = new IntPtr(hwnd);
    if (!IsWindow(h)) throw new Exception("gone");
    if (GetForegroundWindow() != h) throw new Exception("not front");
    uint pid;
    GetWindowThreadProcessId(h, out pid);
    if (!selfElevated && Elevated(pid)) throw new Exception("elevated");
    return h;
  }

  static INPUT KeyInput(ushort vk, ushort scan, uint flags) {
    INPUT i = new INPUT();
    i.type = INPUT_KEYBOARD;
    i.u.ki.wVk = vk;
    i.u.ki.wScan = scan;
    i.u.ki.dwFlags = flags;
    return i;
  }

  static void Send(List<INPUT> list) {
    INPUT[] a = list.ToArray();
    if (SendInput((uint)a.Length, a, Marshal.SizeOf(typeof(INPUT))) != a.Length) throw new Exception("input blocked");
  }

  // False when the message did not get through (hung window, timeout): not the same as a 0 answer.
  static bool ImeControl(IntPtr ime, int cmd, long value, out long result) {
    IntPtr r;
    bool sent = SendMessageTimeout(ime, WM_IME_CONTROL, new IntPtr(cmd), new IntPtr(value), SMTO_ABORTIFHUNG, 200, out r) != IntPtr.Zero;
    result = r.ToInt64();
    return sent;
  }

  // A Hangul syllable still being composed would land after the typed text (seen in the
  // stage 3.5-7 test). ImmGetContext gives nothing for another process's window, so the IME of
  // a window in Hangul mode is closed and opened again: that commits the syllable where it is
  // and leaves the mode as it was. (Switching the conversion mode instead also commits, but
  // then the IME reports its state wrongly.) English mode has nothing to commit. The IME takes
  // the close a moment later: opened at once, it stayed closed (English) in the test.
  // False when the IME could not be asked, or stays closed: then nothing may be typed (it would
  // mix, and the user's Hangul mode would be lost without a word). No IME window: nothing to do.
  static bool CommitComposition(IntPtr h) {
    IntPtr ime = ImmGetDefaultIMEWnd(h);
    if (ime == IntPtr.Zero) return true;
    long open, conv, ignored;
    if (!ImeControl(ime, IMC_GETOPENSTATUS, 0, out open)) return false;
    if (open == 0) return true;
    if (!ImeControl(ime, IMC_GETCONVERSIONMODE, 0, out conv)) return false;
    if ((conv & IME_CMODE_NATIVE) == 0) return true;
    if (!ImeControl(ime, IMC_SETOPENSTATUS, 0, out ignored)) return false;
    for (int i = 0; i < 5; i++) {
      Thread.Sleep(30);
      ImeControl(ime, IMC_SETOPENSTATUS, 1, out ignored);
      Thread.Sleep(30);
      if (ImeControl(ime, IMC_GETOPENSTATUS, 0, out open) && open != 0) return true;
    }
    ImeControl(ime, IMC_SETOPENSTATUS, 1, out ignored); // one last try to leave it as it was
    return false;
  }

  // Unicode key input (VK_PACKET), 50 UTF-16 units at a time with 10 ms between. Never a line
  // break: in a chat app that is Enter, which sends. The front window is checked before every
  // chunk, so a switch while typing stops there.
  public static void TypeText(long hwnd, string text) {
    if (text.IndexOf((char)13) >= 0 || text.IndexOf((char)10) >= 0) throw new Exception("newline");
    IntPtr h = Typable(hwnd);
    if (!CommitComposition(h)) throw new Exception("ime");
    int i = 0;
    while (i < text.Length) {
      int end = Math.Min(text.Length, i + 50);
      if (end < text.Length && char.IsHighSurrogate(text[end - 1])) end++;
      if (i > 0) Thread.Sleep(10);
      // Also before the first chunk: committing the IME above can take up to 300 ms.
      if (GetForegroundWindow() != h) throw new Exception("not front");
      List<INPUT> list = new List<INPUT>();
      for (int k = i; k < end; k++) {
        list.Add(KeyInput(0, text[k], KEYEVENTF_UNICODE));
        list.Add(KeyInput(0, text[k], KEYEVENTF_UNICODE | KEYEVENTF_KEYUP));
      }
      Send(list);
      i = end;
    }
  }

  // Only these four: Ctrl+F (KakaoTalk search), Ctrl+K (Discord quick switcher), Esc, Enter.
  public static void Chord(long hwnd, string keys) {
    ushort mod = 0, vk;
    if (keys == "ctrl+f") { mod = 0x11; vk = 0x46; }
    else if (keys == "ctrl+k") { mod = 0x11; vk = 0x4B; }
    else if (keys == "escape") vk = 0x1B;
    else if (keys == "enter") vk = 0x0D;
    else throw new Exception("bad keys");
    Typable(hwnd);
    List<INPUT> list = new List<INPUT>();
    if (mod != 0) list.Add(KeyInput(mod, 0, 0));
    list.Add(KeyInput(vk, 0, 0));
    list.Add(KeyInput(vk, 0, KEYEVENTF_KEYUP));
    if (mod != 0) list.Add(KeyInput(mod, 0, KEYEVENTF_KEYUP));
    Send(list);
  }

  static IHaruAudioEndpointVolume Endpoint() {
    IHaruMMDeviceEnumerator en = (IHaruMMDeviceEnumerator)(new HaruMMDeviceEnumerator());
    IHaruMMDevice dev;
    Marshal.ThrowExceptionForHR(en.GetDefaultAudioEndpoint(0, 1, out dev));
    Guid iid = typeof(IHaruAudioEndpointVolume).GUID;
    object o;
    Marshal.ThrowExceptionForHR(dev.Activate(ref iid, 23, IntPtr.Zero, out o));
    return (IHaruAudioEndpointVolume)o;
  }

  public static int GetVolume() {
    float v;
    Marshal.ThrowExceptionForHR(Endpoint().GetMasterVolumeLevelScalar(out v));
    return (int)Math.Round(v * 100);
  }

  public static void SetVolume(int level) {
    Guid g = Guid.Empty;
    float v = Math.Max(0, Math.Min(100, level)) / 100f;
    Marshal.ThrowExceptionForHR(Endpoint().SetMasterVolumeLevelScalar(v, ref g));
  }

  public static bool GetMute() {
    bool m;
    Marshal.ThrowExceptionForHR(Endpoint().GetMute(out m));
    return m;
  }

  public static void SetMute(bool on) {
    Guid g = Guid.Empty;
    Marshal.ThrowExceptionForHR(Endpoint().SetMute(on, ref g));
  }
}

// Stage 3.5-7: the focused element and pressing controls by UI Automation, without the mouse.
// Values (ValuePattern) of text boxes are never read.
public static class HaruUi {
  [StructLayout(LayoutKind.Sequential)]
  struct POINT { public int X, Y; }

  [DllImport("user32.dll")] static extern bool IsWindow(IntPtr h);
  [DllImport("user32.dll")] static extern IntPtr GetAncestor(IntPtr h, uint flags);
  [DllImport("oleacc.dll")] static extern int AccessibleObjectFromWindow(IntPtr h, uint id, ref Guid iid, [MarshalAs(UnmanagedType.Interface)] out object acc);
  [DllImport("oleacc.dll")] static extern int AccessibleObjectFromPoint(POINT pt, [MarshalAs(UnmanagedType.Interface)] out object acc, out object child);

  const int LIST_MAX = 200, LIST_MS = 3000, NAME_MAX = 100, DUMP_MS = 20000, DUMP_LINES = 5000;
  const uint GA_ROOT = 2, OBJID_CLIENT = 0xFFFFFFFC;

  static AutomationElement Root(long hwnd) {
    IntPtr h = new IntPtr(hwnd);
    if (!IsWindow(h)) throw new Exception("gone");
    try { return AutomationElement.FromHandle(h); } catch { throw new Exception("gone"); }
  }

  static string TypeName(ControlType t) {
    string n = t.ProgrammaticName;
    return n.StartsWith("ControlType.") ? n.Substring(12) : n;
  }

  static readonly ControlType[] NotText = {
    ControlType.Button, ControlType.CheckBox, ControlType.RadioButton, ControlType.ComboBox,
    ControlType.List, ControlType.ListItem, ControlType.Tree, ControlType.TreeItem,
    ControlType.Menu, ControlType.MenuBar, ControlType.MenuItem, ControlType.Tab, ControlType.TabItem,
    ControlType.Hyperlink, ControlType.Slider, ControlType.ScrollBar, ControlType.SplitButton,
    ControlType.DataGrid, ControlType.DataItem, ControlType.Spinner, ControlType.Header,
    ControlType.HeaderItem, ControlType.Table, ControlType.Calendar, ControlType.Image,
    ControlType.ToolBar, ControlType.TitleBar
  };

  static bool ReadOnlyValue(AutomationElement e) {
    object p;
    if (!e.TryGetCurrentPattern(ValuePattern.Pattern, out p)) return false;
    return ((ValuePattern)p).Current.IsReadOnly;
  }

  // edit: a text box (a read-only one, or a page that is not editable, is other);
  // unknown: UI Automation cannot tell (games, self-drawn apps), so typing is tried.
  public static Hashtable Focus(long hwnd) {
    Root(hwnd);
    Hashtable t = new Hashtable();
    t["kind"] = "unknown"; t["name"] = ""; t["className"] = ""; t["topHwnd"] = 0L;
    AutomationElement e;
    try { e = AutomationElement.FocusedElement; } catch { return t; }
    if (e == null) return t;
    try {
      AutomationElement.AutomationElementInformation c = e.Current;
      t["name"] = Short(c.Name);
      t["className"] = c.ClassName ?? "";
      string kind = "unknown";
      if (c.IsPassword) kind = "password";
      else if (c.ControlType == ControlType.Edit) kind = ReadOnlyValue(e) ? "other" : "edit";
      else if (c.ControlType == ControlType.Document) kind = ReadOnlyValue(e) ? "other" : "edit";
      else if (Array.IndexOf(NotText, c.ControlType) >= 0) kind = "other";
      t["kind"] = kind;
      t["topHwnd"] = TopOf(e);
    } catch (ElementNotAvailableException) {}
    return t;
  }

  // Up to the nearest element with a window handle, then its top-level window.
  static long TopOf(AutomationElement e) {
    TreeWalker w = TreeWalker.RawViewWalker;
    for (int i = 0; e != null && i < 200; i++) {
      int h = e.Current.NativeWindowHandle;
      if (h != 0) return GetAncestor(new IntPtr(h), GA_ROOT).ToInt64();
      e = w.GetParent(e);
    }
    return 0;
  }

  static string Short(string s) {
    if (s == null) return "";
    return s.Length > NAME_MAX ? s.Substring(0, NAME_MAX) : s;
  }

  static CacheRequest Cache() {
    CacheRequest cr = new CacheRequest();
    cr.Add(AutomationElement.ControlTypeProperty);
    cr.Add(AutomationElement.NameProperty);
    cr.Add(AutomationElement.ClassNameProperty);
    cr.Add(AutomationElement.RuntimeIdProperty);
    cr.Add(AutomationElement.IsTogglePatternAvailableProperty);
    cr.Add(TogglePattern.ToggleStateProperty);
    return cr;
  }

  // Depth-first (pre-order) over the control view below root, children cached in one call each.
  // visit returns false to stop. Returns false only when the time ran out.
  static bool Walk(AutomationElement root, int maxDepth, Stopwatch sw, int ms, Func<AutomationElement, int, bool> visit) {
    TreeWalker w = TreeWalker.ControlViewWalker;
    CacheRequest cr = Cache();
    Stack<KeyValuePair<AutomationElement, int>> stack = new Stack<KeyValuePair<AutomationElement, int>>();
    stack.Push(new KeyValuePair<AutomationElement, int>(root, 0));
    while (stack.Count > 0) {
      if (sw.ElapsedMilliseconds > ms) return false;
      KeyValuePair<AutomationElement, int> top = stack.Pop();
      if (top.Value > 0 && !visit(top.Key, top.Value)) return true;
      if (top.Value >= maxDepth) continue;
      List<AutomationElement> kids = new List<AutomationElement>();
      try {
        for (AutomationElement k = w.GetFirstChild(top.Key, cr); k != null; k = w.GetNextSibling(k, cr)) {
          kids.Add(k);
          if (sw.ElapsedMilliseconds > ms) break;
        }
      } catch (ElementNotAvailableException) { continue; }
      for (int i = kids.Count - 1; i >= 0; i--) stack.Push(new KeyValuePair<AutomationElement, int>(kids[i], top.Value + 1));
    }
    return true;
  }

  static string Toggle(AutomationElement e, bool cached) {
    object v = cached ? e.GetCachedPropertyValue(TogglePattern.ToggleStateProperty, true) : e.GetCurrentPropertyValue(TogglePattern.ToggleStateProperty, true);
    if (!(v is ToggleState)) return null;
    ToggleState s = (ToggleState)v;
    return s == ToggleState.On ? "on" : s == ToggleState.Off ? "off" : null;
  }

  static string ListType(AutomationElement e) {
    ControlType t = e.Cached.ControlType;
    if (t == ControlType.Button) return (bool)e.GetCachedPropertyValue(AutomationElement.IsTogglePatternAvailableProperty) ? "ToggleButton" : "Button";
    if (t == ControlType.MenuItem || t == ControlType.CheckBox || t == ControlType.TabItem || t == ControlType.ListItem || t == ControlType.Hyperlink) return TypeName(t);
    return null;
  }

  // Up to 200 named controls in 3 seconds; past the time, what was gathered.
  public static object[] List(long hwnd) {
    AutomationElement root = Root(hwnd);
    List<object> found = new List<object>();
    HashSet<string> seen = new HashSet<string>();
    Walk(root, 64, Stopwatch.StartNew(), LIST_MS, (e, depth) => {
      string type = ListType(e);
      string name = e.Cached.Name;
      if (type == null || string.IsNullOrWhiteSpace(name)) return true;
      // The same element can be reached twice (a WinForms title bar was).
      string id = string.Join(".", e.GetRuntimeId());
      if (!seen.Add(id)) return true;
      Hashtable c = new Hashtable();
      c["id"] = id;
      c["name"] = Short(name.Trim());
      c["type"] = type;
      string tg = (type == "ToggleButton" || type == "CheckBox") ? Toggle(e, true) : null;
      if (tg != null) c["toggle"] = tg;
      found.Add(c);
      return found.Count < LIST_MAX;
    });
    return found.ToArray();
  }

  static AutomationElement Find(AutomationElement root, string id) {
    string[] parts = id.Split('.');
    int[] want = new int[parts.Length];
    for (int i = 0; i < parts.Length; i++) {
      if (!int.TryParse(parts[i], out want[i])) throw new Exception("gone");
    }
    AutomationElement hit = null;
    bool done = Walk(root, 64, Stopwatch.StartNew(), LIST_MS, (e, depth) => {
      int[] rid = e.GetRuntimeId();
      if (rid.Length != want.Length) return true;
      for (int i = 0; i < rid.Length; i++) if (rid[i] != want[i]) return true;
      hit = e;
      return false;
    });
    if (hit != null) return hit;
    throw new Exception(done ? "gone" : "timeout");
  }

  // on/off: a toggle already in that state is left alone, and a control without a toggle is not
  // pressed at all (no pattern). press: Invoke, Toggle, SelectionItem,
  // ExpandCollapse, then the MSAA default action. Returns the toggle state, if it has one.
  public static string Press(long hwnd, string id, string action) {
    AutomationElement e = Find(Root(hwnd), id);
    object p;
    if (action == "on" || action == "off") {
      if (!e.TryGetCurrentPattern(TogglePattern.Pattern, out p)) throw new Exception("no pattern");
      TogglePattern tp = (TogglePattern)p;
      for (int i = 0; i < 2 && Toggle(e, false) != action; i++) {
        tp.Toggle();
        Thread.Sleep(150);
      }
      return Toggle(e, false);
    }
    if (e.TryGetCurrentPattern(InvokePattern.Pattern, out p)) ((InvokePattern)p).Invoke();
    else if (e.TryGetCurrentPattern(TogglePattern.Pattern, out p)) ((TogglePattern)p).Toggle();
    else if (e.TryGetCurrentPattern(SelectionItemPattern.Pattern, out p)) ((SelectionItemPattern)p).Select();
    else if (e.TryGetCurrentPattern(ExpandCollapsePattern.Pattern, out p)) {
      ExpandCollapsePattern ec = (ExpandCollapsePattern)p;
      if (ec.Current.ExpandCollapseState == ExpandCollapseState.Expanded) ec.Collapse(); else ec.Expand();
    }
    else if (!DefaultAction(e)) throw new Exception("no pattern");
    if (!(bool)e.GetCurrentPropertyValue(AutomationElement.IsTogglePatternAvailableProperty)) return null;
    Thread.Sleep(150);
    return Toggle(e, false);
  }

  // LegacyIAccessible has no managed wrapper: MSAA from the element's own window, or from its
  // clickable point (only read, the mouse does not move) when the name matches.
  static bool DefaultAction(AutomationElement e) {
    Guid iid = new Guid("618736E0-3C3D-11CF-810C-00AA00389B71");
    try {
      int h = e.Current.NativeWindowHandle;
      if (h != 0) {
        object acc;
        if (AccessibleObjectFromWindow(new IntPtr(h), OBJID_CLIENT, ref iid, out acc) == 0 && acc != null) {
          ((Accessibility.IAccessible)acc).accDoDefaultAction(0);
          return true;
        }
      }
      System.Windows.Point pt;
      if (!e.TryGetClickablePoint(out pt)) return false;
      POINT q = new POINT(); q.X = (int)pt.X; q.Y = (int)pt.Y;
      object a, child;
      if (AccessibleObjectFromPoint(q, out a, out child) != 0 || a == null) return false;
      Accessibility.IAccessible ia = (Accessibility.IAccessible)a;
      if (ia.get_accName(child) != e.Current.Name) return false;
      ia.accDoDefaultAction(child);
      return true;
    } catch (COMException) { return false; }
  }

  // ControlType "Name" (ClassName), indented by depth: for app profiles, nothing else is read.
  public static string Dump(long hwnd, int depth) {
    AutomationElement root = Root(hwnd);
    StringBuilder s = new StringBuilder();
    int lines = 0;
    AutomationElement.AutomationElementInformation rc = root.Current;
    s.Append(TypeName(rc.ControlType) + " '" + rc.Name + "' (" + rc.ClassName + ")");
    bool done = Walk(root, Math.Max(1, depth), Stopwatch.StartNew(), DUMP_MS, (e, d) => {
      s.Append((char)10);
      s.Append(new string(' ', d * 2));
      s.Append(TypeName(e.Cached.ControlType) + " '" + e.Cached.Name + "' (" + e.Cached.ClassName + ")");
      return ++lines < DUMP_LINES;
    });
    if (!done) s.Append((char)10).Append("(stopped: 20 seconds)");
    else if (lines >= DUMP_LINES) s.Append((char)10).Append("(stopped: 5000 lines)");
    return s.ToString();
  }
}
`

/** The loop: one request per line, `{"id":n,...}` in, `{"id":n,"ok":...}` out. */
export const HOST_SCRIPT =
  `$ErrorActionPreference = 'Stop'
try { [Console]::InputEncoding = New-Object System.Text.UTF8Encoding $false } catch {}
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding $false
Add-Type -ReferencedAssemblies System.Drawing, UIAutomationClient, UIAutomationTypes, WindowsBase, Accessibility -TypeDefinition @'
` +
  NATIVE_CS +
  `
'@
[HaruNative]::Init()
$shell = $null
$search = $null
$ocr = $null
$asTask = $null
function Wait-Op($op, $type) {
  $t = $asTask.MakeGenericMethod($type).Invoke($null, @($op))
  if (-not $t.Wait(4000)) { throw 'ocr timeout' }
  $t.Result
}
while ($true) {
  $line = [Console]::In.ReadLine()
  if ($line -eq $null) { break }
  if ($line.Trim() -eq '') { continue }
  $id = $null
  try {
    $r = ConvertFrom-Json $line
    $id = $r.id
    $out = @{ id = $id; ok = $true }
    switch ($r.op) {
      'move' { [HaruNative]::Move([long]$r.hwnd, [int]$r.x, [int]$r.y, [int]$r.w, [int]$r.h) }
      'show' { [HaruNative]::Show([long]$r.hwnd, [string]$r.state) }
      'close' { [HaruNative]::Close([long]$r.hwnd) }
      'exists' { $out.exists = [HaruNative]::Exists([long]$r.hwnd) }
      'ocr' {
        $png = [HaruNative]::Capture([long]$r.hwnd)
        if ($ocr -eq $null) {
          Add-Type -AssemblyName System.Runtime.WindowsRuntime
          $null = [Windows.Media.Ocr.OcrEngine,Windows.Foundation,ContentType=WindowsRuntime]
          $null = [Windows.Graphics.Imaging.BitmapDecoder,Windows.Foundation,ContentType=WindowsRuntime]
          $asTask = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
            $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -like 'IAsyncOperation?1'
          } | Select-Object -First 1
          $engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages()
          if ($engine -eq $null) { throw 'no ocr' }
          $ocr = $engine
        }
        $ms = New-Object System.IO.MemoryStream(, $png)
        $stream = [System.IO.WindowsRuntimeStreamExtensions]::AsRandomAccessStream($ms)
        $decoder = Wait-Op ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])
        $bitmap = Wait-Op ($decoder.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])
        $result = Wait-Op ($ocr.RecognizeAsync($bitmap)) ([Windows.Media.Ocr.OcrResult])
        $text = (@($result.Lines | ForEach-Object { $_.Text }) -join [string][char]10)
        if ($text.Length -gt 20000) { $text = $text.Substring(0, 20000) }
        $out.text = $text
        $bitmap.Dispose()
        $stream.Dispose()
        $ms.Dispose()
      }
      'key' { [HaruNative]::Key([int]$r.vk) }
      'front' { $out.front = [HaruNative]::FrontInfo() }
      'focusInfo' { $out.focus = [HaruUi]::Focus([long]$r.hwnd) }
      'typeText' { [HaruNative]::TypeText([long]$r.hwnd, [string]$r.text) }
      'chord' { [HaruNative]::Chord([long]$r.hwnd, [string]$r.keys) }
      'uiaList' { $out.controls = [HaruUi]::List([long]$r.hwnd) }
      'uiaPress' {
        $t = [HaruUi]::Press([long]$r.hwnd, [string]$r.element, [string]$r.action)
        if ($t -ne $null) { $out.toggle = $t }
      }
      'uiaDump' { $out.dump = [HaruUi]::Dump([long]$r.hwnd, [int]$r.depth) }
      'volume' { $out.level = [HaruNative]::GetVolume(); $out.muted = [HaruNative]::GetMute() }
      'setVolume' { [HaruNative]::SetVolume([int]$r.level); $out.level = [HaruNative]::GetVolume() }
      'mute' { [HaruNative]::SetMute([bool]$r.on); $out.muted = [HaruNative]::GetMute() }
      'lnkTarget' {
        if ($shell -eq $null) { $shell = New-Object -ComObject WScript.Shell }
        $out.target = [string]$shell.CreateShortcut([string]$r.path).TargetPath
      }
      'search' {
        if ($search -eq $null) {
          $c = New-Object -ComObject ADODB.Connection
          try { $c.Open("Provider=Search.CollatorDSO;Extended Properties='Application=Windows';") } catch { throw 'no index' }
          $search = $c
        }
        $rs = New-Object -ComObject ADODB.Recordset
        try { $rs.Open([string]$r.sql, $search) } catch { throw 'no index' }
        $rows = New-Object System.Collections.ArrayList
        while (-not $rs.EOF) {
          $m = $rs.Fields.Item('System.DateModified').Value
          $k = $rs.Fields.Item('System.Kind').Value
          [void]$rows.Add(@{
            path = ([string]$rs.Fields.Item('System.ItemUrl').Value -replace '^file:', '' -replace '/', [string][char]92)
            name = [string]$rs.Fields.Item('System.ItemNameDisplay').Value
            modified = $(if ($m -ne $null -and $m -isnot [DBNull]) { ([datetime]$m).ToUniversalTime().ToString('o') } else { '' })
            kind = $(if ($k -ne $null -and $k -isnot [DBNull]) { (@($k) -join ',') } else { '' })
          })
          $rs.MoveNext()
        }
        $rs.Close()
        $out.rows = $rows.ToArray()
      }
      default { throw 'unknown op' }
    }
  } catch {
    $e = $_.Exception
    if ($e.InnerException -ne $null) { $e = $e.InnerException }
    $out = @{ id = $id; ok = $false; error = [string]$e.Message }
  }
  [Console]::Out.WriteLine((ConvertTo-Json $out -Compress -Depth 4))
  [Console]::Out.Flush()
}
`
