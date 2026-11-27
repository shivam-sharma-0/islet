param([string]$Title, [ValidateSet("ctrl-enter", "enter", "ctrl-alt-n", "text", "ctrl-c", "ctrl-d")][string]$Keys, [string]$Text = "")
Add-Type @"
using System;
using System.Text;
using System.Runtime.InteropServices;
public static class Keys {
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern int GetWindowText(IntPtr h, StringBuilder text, int max);
  [DllImport("user32.dll")] public static extern void keybd_event(byte vk, byte scan, uint flags, UIntPtr extra);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint id);
  public static string ForegroundTitle() { var text = new StringBuilder(512); GetWindowText(GetForegroundWindow(), text, 512); return text.ToString(); }
  public static uint ForegroundProcess() { uint id; GetWindowThreadProcessId(GetForegroundWindow(), out id); return id; }
}
"@
if (Get-Process -Name LogonUI -ErrorAction SilentlyContinue) { "unsafe-foreground: screen locked"; exit 3 }
$owner = Get-Process -Id ([Keys]::ForegroundProcess()) -ErrorAction SilentlyContinue
if (-not $owner -or $owner.ProcessName -match '^(Idle|AnyDesk|mstsc|TeamViewer|rustdesk|msrdc|vncviewer)$') { "unsafe-foreground: " + $owner.ProcessName; exit 3 }
$ctrl = 0x11; $alt = 0x12; $enter = 0x0D; $n = 0x4E; $up = 2
if ($Keys -eq "ctrl-alt-n") {
  [Keys]::keybd_event($ctrl, 0, 0, [UIntPtr]::Zero)
  [Keys]::keybd_event($alt, 0, 0, [UIntPtr]::Zero)
  [Keys]::keybd_event($n, 0, 0, [UIntPtr]::Zero)
  Start-Sleep -Milliseconds 40
  [Keys]::keybd_event($n, 0, $up, [UIntPtr]::Zero)
  [Keys]::keybd_event($alt, 0, $up, [UIntPtr]::Zero)
  [Keys]::keybd_event($ctrl, 0, $up, [UIntPtr]::Zero)
  "pressed $Keys"
  exit 0
}
if (-not [Keys]::ForegroundTitle().Contains($Title)) { "wrong-window: " + [Keys]::ForegroundTitle(); exit 2 }
if ($Keys -eq "ctrl-c" -or $Keys -eq "ctrl-d") {
  $letter = if ($Keys -eq "ctrl-c") { 0x43 } else { 0x44 }
  [Keys]::keybd_event($ctrl, 0, 0, [UIntPtr]::Zero)
  [Keys]::keybd_event($letter, 0, 0, [UIntPtr]::Zero)
  Start-Sleep -Milliseconds 40
  [Keys]::keybd_event($letter, 0, $up, [UIntPtr]::Zero)
  [Keys]::keybd_event($ctrl, 0, $up, [UIntPtr]::Zero)
  "pressed $Keys"
  exit 0
}
if ($Keys -eq "text") {
  Add-Type -AssemblyName System.Windows.Forms
  foreach ($char in $Text.ToCharArray()) {
    if (-not [Keys]::ForegroundTitle().Contains($Title)) { "wrong-window: " + [Keys]::ForegroundTitle(); exit 2 }
    $send = if ('+^%~(){}[]'.Contains([string]$char)) { "{$char}" } else { [string]$char }
    [System.Windows.Forms.SendKeys]::SendWait($send)
    Start-Sleep -Milliseconds 60
  }
  "typed"
  exit 0
}
if ($Keys -eq "ctrl-enter") { [Keys]::keybd_event($ctrl, 0, 0, [UIntPtr]::Zero) }
[Keys]::keybd_event($enter, 0, 0, [UIntPtr]::Zero)
Start-Sleep -Milliseconds 40
[Keys]::keybd_event($enter, 0, $up, [UIntPtr]::Zero)
if ($Keys -eq "ctrl-enter") { [Keys]::keybd_event($ctrl, 0, $up, [UIntPtr]::Zero) }
"pressed $Keys"
