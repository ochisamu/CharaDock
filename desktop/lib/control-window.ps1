# SPDX-License-Identifier: Apache-2.0
# Invoked inside the input helper so target validation and dispatch run together.
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes, System.Drawing
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public static class ControlWindow {
  [StructLayout(LayoutKind.Sequential)] public struct Rect { public int left, top, right, bottom; }
  [StructLayout(LayoutKind.Sequential)] public struct Point { public int x, y; }
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern IntPtr GetLastActivePopup(IntPtr hwnd);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hwnd);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hwnd, out uint pid);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hwnd, out Rect rect);
  [DllImport("user32.dll")] public static extern IntPtr WindowFromPoint(Point point);
  [DllImport("user32.dll")] public static extern IntPtr GetAncestor(IntPtr hwnd, uint flags);
  [DllImport("user32.dll")] public static extern bool PrintWindow(IntPtr hwnd, IntPtr dc, uint flags);
  delegate bool EnumWindow(IntPtr hwnd, IntPtr data);
  [DllImport("user32.dll")] static extern bool EnumWindows(EnumWindow callback, IntPtr data);
  [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr hwnd, uint attribute, out int value, int size);
  [DllImport("user32.dll")] static extern bool IsIconic(IntPtr hwnd);
  public static string[] VisibleBounds() {
    var rows = new System.Collections.Generic.List<string>();
    EnumWindows(delegate(IntPtr hwnd, IntPtr unused) {
      Rect r; int cloaked; uint pid;
      if (IsWindowVisible(hwnd) && !IsIconic(hwnd) && GetWindowRect(hwnd, out r) && r.right > r.left && r.bottom > r.top &&
          (DwmGetWindowAttribute(hwnd, 14, out cloaked, 4) != 0 || cloaked == 0)) {
        GetWindowThreadProcessId(hwnd, out pid);
        rows.Add(String.Join("/", new object[]{hwnd,pid,r.left,r.top,r.right,r.bottom}));
      }
      return true;
    }, IntPtr.Zero);
    return rows.ToArray();
  }
  [DllImport("kernel32.dll")] static extern uint GetCurrentThreadId();
  [DllImport("user32.dll")] static extern bool AttachThreadInput(uint source, uint target, bool attach);
  [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr hwnd);
  [DllImport("user32.dll")] static extern bool BringWindowToTop(IntPtr hwnd);
  public static void Activate(IntPtr hwnd) {
    uint pid;
    uint own = GetCurrentThreadId(), front = GetWindowThreadProcessId(GetForegroundWindow(), out pid);
    bool attached = front != 0 && own != front && AttachThreadInput(own, front, true);
    try { BringWindowToTop(hwnd); SetForegroundWindow(hwnd); }
    finally { if (attached) AttachThreadInput(own, front, false); }
  }
  [DllImport("user32.dll")] public static extern IntPtr SetThreadDpiAwarenessContext(IntPtr mode);
}
"@
[void][ControlWindow]::SetThreadDpiAwarenessContext([IntPtr](-4))
function Get-WindowState {
  $foreground = [ControlWindow]::GetForegroundWindow()
  $hwnd = $foreground
  $base = $foreground
  if ($payload.windowId) {
    $base = [IntPtr]([long]($payload.windowId -replace '^w-', ''))
    [uint32]$basePid = 0
    [void][ControlWindow]::GetWindowThreadProcessId($base,[ref]$basePid)
    if (!$basePid -or $basePid -ne $payload.pid) { throw 'Selected window closed.' }
    $hwnd = [ControlWindow]::GetLastActivePopup($base)
    if (![ControlWindow]::IsWindowVisible($hwnd)) { $hwnd = $base }
  }
  [uint32]$windowPid = 0
  [void][ControlWindow]::GetWindowThreadProcessId($hwnd,[ref]$windowPid)
  if (!$windowPid -or ($payload.pid -and $payload.pid -ne $windowPid)) { throw 'Window changed.' }
  $rect = New-Object ControlWindow+Rect
  if (![ControlWindow]::GetWindowRect($hwnd,[ref]$rect)) { throw 'Window is unavailable.' }
  $process = Get-Process -Id $windowPid -ErrorAction Stop
  $identity = "$hwnd/$windowPid/$($process.StartTime.ToUniversalTime().Ticks)/$($rect.left)/$($rect.top)/$($rect.right)/$($rect.bottom)"
  $focus = ''
  if ($hwnd -eq $foreground) {
    $element = [Windows.Automation.AutomationElement]::FocusedElement
    if ($element) { $focus = $element.GetRuntimeId() -join '.' }
  }
  [pscustomobject]@{ appName=($process.ProcessName + ".exe"); baseIdentity="$base/$windowPid/$($process.StartTime.ToUniversalTime().Ticks)/"; hwnd=$hwnd.ToInt64().ToString(); windowId="w-$hwnd"; pid=$windowPid; identity=$identity; focus=$focus; frontHwnd=$foreground.ToInt64().ToString(); foreground=($hwnd -eq $foreground); x=$rect.left; y=$rect.top; width=$rect.right-$rect.left; height=$rect.bottom-$rect.top }
}
function Invoke-WindowTabs($request = $payload) {
  $hwnd = [IntPtr]([long]($request.windowId -replace '^w-', ''))
  [uint32]$windowPid = 0
  [void][ControlWindow]::GetWindowThreadProcessId($hwnd,[ref]$windowPid)
  if (!$windowPid -or $windowPid -ne $request.pid) { throw 'Selected window changed.' }
  $root = [Windows.Automation.AutomationElement]::FromHandle($hwnd)
  $condition = New-Object Windows.Automation.PropertyCondition([Windows.Automation.AutomationElement]::ControlTypeProperty,[Windows.Automation.ControlType]::TabItem)
  $tabs = $root.FindAll([Windows.Automation.TreeScope]::Descendants,$condition)
  $items = @()
  foreach ($tab in $tabs) {
    # A web page can have its own ARIA tab strip. Only browser chrome belongs
    # in the window picker.
    $ancestor = [Windows.Automation.TreeWalker]::ControlViewWalker.GetParent($tab)
    $inDocument = $false
    while ($ancestor -and !$ancestor.Equals($root)) {
      if ($ancestor.Current.ControlType -eq [Windows.Automation.ControlType]::Document) { $inDocument = $true; break }
      $ancestor = [Windows.Automation.TreeWalker]::ControlViewWalker.GetParent($ancestor)
    }
    if ($inDocument) { continue }
    $id = $tab.GetRuntimeId() -join '.'
    if ($request.tabId -and $id -eq $request.tabId) {
      $pattern = $tab.GetCurrentPattern([Windows.Automation.SelectionItemPattern]::Pattern)
      if ($request.verifyOnly) {
        if (!$pattern.Current.IsSelected) { throw 'Browser tab changed. Inspect the intended tab again.' }
      } elseif (!$pattern.Current.IsSelected) { $pattern.Select() }
      return $true
    }
    $pattern = $tab.GetCurrentPattern([Windows.Automation.SelectionItemPattern]::Pattern)
    $items += [pscustomobject]@{id=$id;name=$tab.Current.Name;selected=$pattern.Current.IsSelected}
  }
  if ($request.tabId) { throw 'The selected tab was closed. Select it again.' }
  return @{tabs=$items}
}
function Get-BrowserTabInventory {
  $rows = @()
  $unavailable = 0
  $foreground = [ControlWindow]::GetForegroundWindow()
  $order = @([ControlWindow]::VisibleBounds() | ForEach-Object { ($_ -split '/')[0] })
  foreach ($window in $payload.windows) {
    try {
      $found = Invoke-WindowTabs $window
      $handle = $window.windowId.Substring(2)
      $rows += @{windowId=$window.windowId;tabs=$found.tabs;foreground=($handle -eq $foreground.ToString());order=[array]::IndexOf($order,$handle)}
    } catch { $unavailable++ }
  }
  return @{windows=$rows;unavailable=$unavailable}
}
function Get-WindowImage($state) {
  if ($state.width -le 0 -or $state.height -le 0 -or $state.width * $state.height -gt 32000000) { throw 'Invalid window bounds.' }
  $image = New-Object Drawing.Bitmap($state.width,$state.height)
  try {
    $graphics = [Drawing.Graphics]::FromImage($image)
    try {
      $dc = $graphics.GetHdc()
      try { if (![ControlWindow]::PrintWindow([IntPtr]([long]$state.hwnd),$dc,2)) { throw 'Window capture unavailable.' } }
      finally { $graphics.ReleaseHdc($dc) }
    } finally { $graphics.Dispose() }
    $scale = [Math]::Min(1,1400.0/[Math]::Max($image.Width,$image.Height))
    $preview = New-Object Drawing.Bitmap($image,[int]($image.Width*$scale),[int]($image.Height*$scale))
    $stream = New-Object IO.MemoryStream
    try {
      $preview.Save($stream,[Drawing.Imaging.ImageFormat]::Jpeg)
      return @{ image='data:image/jpeg;base64,'+[Convert]::ToBase64String($stream.ToArray()); width=$state.width; height=$state.height }
    } finally { $preview.Dispose(); $stream.Dispose() }
  } finally { $image.Dispose() }
}
