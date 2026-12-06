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
using System.Runtime.InteropServices;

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
`

/** The loop: one request per line, `{"id":n,...}` in, `{"id":n,"ok":...}` out. */
export const HOST_SCRIPT =
  `$ErrorActionPreference = 'Stop'
try { [Console]::InputEncoding = New-Object System.Text.UTF8Encoding $false } catch {}
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding $false
Add-Type -ReferencedAssemblies System.Drawing -TypeDefinition @'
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
