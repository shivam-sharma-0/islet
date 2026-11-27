param([string]$Process, [string]$Title)
Add-Type @"
using System;
using System.Text;
using System.Runtime.InteropServices;
public static class FocusWindow {
  public delegate bool EnumProc(IntPtr h, IntPtr p);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc f, IntPtr p);
  [DllImport("user32.dll")] public static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int c);
  [DllImport("user32.dll")] public static extern bool BringWindowToTop(IntPtr h);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, IntPtr pid);
  [DllImport("kernel32.dll")] public static extern uint GetCurrentThreadId();
  [DllImport("user32.dll")] public static extern bool AttachThreadInput(uint a, uint b, bool attach);
  public static IntPtr Find(string title, uint[] processIds) {
    IntPtr found = IntPtr.Zero;
    EnumWindows((h, p) => {
      if (!IsWindowVisible(h)) return true;
      var text = new StringBuilder(512);
      GetWindowText(h, text, 512);
      if (!text.ToString().Contains(title)) return true;
      uint owner;
      GetWindowThreadProcessId(h, out owner);
      if (Array.IndexOf(processIds, owner) < 0) return true;
      found = h;
      return false;
    }, IntPtr.Zero);
    return found;
  }
  public static bool Activate(IntPtr target) {
    uint foregroundThread = GetWindowThreadProcessId(GetForegroundWindow(), IntPtr.Zero);
    uint me = GetCurrentThreadId();
    AttachThreadInput(me, foregroundThread, true);
    ShowWindow(target, 9);
    BringWindowToTop(target);
    SetForegroundWindow(target);
    AttachThreadInput(me, foregroundThread, false);
    return GetForegroundWindow() == target;
  }
}
"@
$ids = [uint32[]]@(Get-Process $Process -ErrorAction SilentlyContinue | ForEach-Object { $_.Id })
if ($ids.Count -eq 0) { "missing"; exit 1 }
$window = [FocusWindow]::Find($Title, $ids)
if ($window -eq [IntPtr]::Zero) { "missing"; exit 1 }
if ([FocusWindow]::Activate($window)) { "focused" } else { "not-focused" }
