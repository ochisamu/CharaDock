// SPDX-License-Identifier: Apache-2.0
const { execFile } = require("node:child_process");

const ALLOWED_KEYS = new Set([
  "CTRL", "ALT", "SHIFT", "WIN", "ENTER", "TAB", "ESC", "SPACE", "BACKSPACE", "DELETE",
  "UP", "DOWN", "LEFT", "RIGHT", "HOME", "END", "PAGEUP", "PAGEDOWN",
  "A", "C", "V", "X", "Z", "F4", "F5",
]);

function normalizedComputerInput(action, raw = {}) {
  const args = raw && typeof raw === "object" ? raw : {};
  if (action === "click") {
    const x = Math.round(Number(args.x));
    const y = Math.round(Number(args.y));
    if (!Number.isFinite(x) || !Number.isFinite(y)) throw new Error("クリック座標が正しくありません。");
    return { action, x, y, button: ["left", "right"].includes(args.button) ? args.button : "left", clicks: Number(args.clicks) === 2 ? 2 : 1 };
  }
  if (action === "drag") {
    const coordinates = [args.x, args.y, args.toX, args.toY];
    if (!coordinates.every(Number.isFinite)) throw Error("Invalid drag coordinates.");
    const [x, y, toX, toY] = coordinates.map(Math.round);
    return { action, x, y, toX, toY };
  }
  if (action === "scroll") {
    const x = Math.round(Number(args.x));
    const y = Math.round(Number(args.y));
    const delta = Math.max(-1200, Math.min(1200, Math.round(Number(args.delta) || 0)));
    if (!Number.isFinite(x) || !Number.isFinite(y) || !delta) throw new Error("スクロール位置または量が正しくありません。");
    return { action, x, y, delta, ...(args.axis === "horizontal" ? { axis: "horizontal" } : {}) };
  }
  if (action === "type") {
    const text = String(args.text || "").slice(0, 2000);
    if (!text) throw new Error("入力する文字がありません。");
    return { action, text };
  }
  if (action === "key") {
    const keys = (Array.isArray(args.keys) ? args.keys : []).map((key) => String(key || "").toUpperCase()).filter(Boolean);
    if (!keys.length || keys.length > 4 || keys.some((key) => !ALLOWED_KEYS.has(key))) throw new Error("未対応のキー操作です。");
    return { action, keys };
  }
  throw new Error(`未対応のWindows入力です: ${action}`);
}

const windowHelper = require("node:fs").readFileSync(require("node:path").join(__dirname, "control-window.ps1"), "utf8");

function windowsInputScript() {
  return `
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
$payload = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String([Console]::In.ReadToEnd())) | ConvertFrom-Json
${windowHelper}
if ($payload.action -eq 'browserTabs') { Get-BrowserTabInventory | ConvertTo-Json -Compress -Depth 7; exit }
if ($payload.action -eq 'tabs') { Invoke-WindowTabs | ConvertTo-Json -Compress -Depth 4; exit }
if ($payload.action -eq 'state') {
  $state = Get-WindowState
  if ($payload.desktop) { $state | Add-Member -NotePropertyName windows -NotePropertyValue ([ControlWindow]::VisibleBounds()) }
  $state | ConvertTo-Json -Compress; exit
}
if ($payload.action -eq 'capture') { Get-WindowImage (Get-WindowState) | ConvertTo-Json -Compress; exit }
Add-Type -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
public static class CharaDockInput {
  [StructLayout(LayoutKind.Sequential)] public struct INPUT { public UInt32 type; public InputUnion U; }
  [StructLayout(LayoutKind.Explicit)] public struct InputUnion { [FieldOffset(0)] public MOUSEINPUT mi; [FieldOffset(0)] public KEYBDINPUT ki; }
  [StructLayout(LayoutKind.Sequential)] public struct MOUSEINPUT { public Int32 dx; public Int32 dy; public UInt32 mouseData; public UInt32 dwFlags; public UInt32 time; public IntPtr dwExtraInfo; }
  [StructLayout(LayoutKind.Sequential)] public struct KEYBDINPUT { public UInt16 wVk; public UInt16 wScan; public UInt32 dwFlags; public UInt32 time; public IntPtr dwExtraInfo; }
  [DllImport("user32.dll")] static extern bool SetCursorPos(int X, int Y);
  [DllImport("user32.dll")] static extern void mouse_event(UInt32 flags, UInt32 dx, UInt32 dy, UInt32 data, UIntPtr extraInfo);
  [DllImport("user32.dll", SetLastError=true)] static extern UInt32 SendInput(UInt32 count, INPUT[] inputs, Int32 size);
  static readonly Dictionary<string, UInt16> Keys = new Dictionary<string, UInt16>(StringComparer.OrdinalIgnoreCase) {
    {"CTRL",0x11},{"ALT",0x12},{"SHIFT",0x10},{"WIN",0x5B},{"ENTER",0x0D},{"TAB",0x09},{"ESC",0x1B},{"SPACE",0x20},{"BACKSPACE",0x08},{"DELETE",0x2E},
    {"UP",0x26},{"DOWN",0x28},{"LEFT",0x25},{"RIGHT",0x27},{"HOME",0x24},{"END",0x23},{"PAGEUP",0x21},{"PAGEDOWN",0x22},
    {"A",0x41},{"C",0x43},{"V",0x56},{"X",0x58},{"Z",0x5A},{"F4",0x73},{"F5",0x74}
  };
  static INPUT Key(UInt16 vk, UInt16 scan, UInt32 flags) { return new INPUT { type=1, U=new InputUnion { ki=new KEYBDINPUT { wVk=vk, wScan=scan, dwFlags=flags } } }; }
  public static void Click(int x, int y, string button, int clicks) { SetCursorPos(x,y); UInt32 down=button=="right"?0x0008u:0x0002u, up=button=="right"?0x0010u:0x0004u; for(int i=0;i<clicks;i++){ mouse_event(down,0,0,0,UIntPtr.Zero); mouse_event(up,0,0,0,UIntPtr.Zero); } }
  [StructLayout(LayoutKind.Sequential)] struct Point { public int x,y; }
  [DllImport("user32.dll")] static extern IntPtr WindowFromPoint(Point p);
  [DllImport("user32.dll")] static extern IntPtr GetAncestor(IntPtr h,uint flag);
  [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
  public static void Drag(int x, int y, int toX, int toY, IntPtr window, string lease) {
    if (!System.IO.Directory.Exists(lease)) throw new OperationCanceledException();
    SetCursorPos(x,y);
    mouse_event(2,0,0,0,UIntPtr.Zero);
    try {
      for (int i=1;i<=16;i++) {
        int px=x+(toX-x)*i/16, py=y+(toY-y)*i/16;
        var p=new Point { x=px, y=py };
        if (!System.IO.Directory.Exists(lease)) throw new OperationCanceledException();
        if (GetForegroundWindow()!=window || GetAncestor(WindowFromPoint(p),2)!=window)
          throw new InvalidOperationException("Drag target changed.");
        SetCursorPos(px,py);
        System.Threading.Thread.Sleep(8);
      }
    } finally { mouse_event(4,0,0,0,UIntPtr.Zero); }
  }
  public static void Scroll(int x, int y, int delta, bool horizontal) { SetCursorPos(x,y); mouse_event(horizontal ? 0x1000u : 0x0800u,0,0,unchecked((UInt32)delta),UIntPtr.Zero); }
  public static void TypeText(string text) {
    var inputs = new List<INPUT>(text.Length * 2);
    foreach (char ch in text) { inputs.Add(Key(0,ch,0x0004u)); inputs.Add(Key(0,ch,0x0006u)); }
    if (SendInput((uint)inputs.Count,inputs.ToArray(),Marshal.SizeOf(typeof(INPUT))) != inputs.Count) throw new InvalidOperationException("SendInput failed");
  }
  public static void Hotkey(string[] names) { var down=new List<INPUT>(); foreach(var name in names) down.Add(Key(Keys[name],0,0)); var all=new List<INPUT>(down); for(int i=down.Count-1;i>=0;i--) all.Add(Key(down[i].U.ki.wVk,0,0x0002u)); if(SendInput((UInt32)all.Count,all.ToArray(),Marshal.SizeOf(typeof(INPUT)))!=all.Count) throw new InvalidOperationException("SendInput failed"); }
}
'@
$state = Get-WindowState
if ($payload.action -eq 'activate' -or ($payload.action -eq 'click' -and $payload.windowId -and !$state.foreground)) {
  if ($state.identity -ne $payload.expected.identity -or $state.frontHwnd -ne $payload.expected.frontHwnd) { throw 'Window changed. Refresh the view.' }
  [ControlWindow]::Activate([IntPtr]([long]$state.hwnd))
  $state = Get-WindowState
  if ($payload.action -eq 'activate' -and $state.foreground) { exit }
}
if (!$state.foreground -or $state.identity -ne $payload.expected.identity) { throw 'Window changed. Inspect the intended window again.' }
if ($payload.action -in 'type','key') {
  if (!$state.focus -or $state.focus -ne $payload.expected.focus) { throw 'Focused field changed. Inspect it again.' }
} else {
  $point = New-Object ControlWindow+Point
  $point.x = $payload.x
  $point.y = $payload.y
  $hit = [ControlWindow]::GetAncestor([ControlWindow]::WindowFromPoint($point),2)
  if ($payload.expectedHit) {
    $bounds = New-Object ControlWindow+Rect
    [uint32]$hitPid = 0
    [void][ControlWindow]::GetWindowThreadProcessId($hit,[ref]$hitPid)
    [void][ControlWindow]::GetWindowRect($hit,[ref]$bounds)
    if ("$hit/$hitPid/$($bounds.left)/$($bounds.top)/$($bounds.right)/$($bounds.bottom)" -ne $payload.expectedHit) { throw 'Target under pointer changed. Inspect the screen again.' }
  } elseif ($hit.ToInt64().ToString() -ne $state.hwnd) { throw 'Point is outside the observed window. Inspect the intended window.' }
}
switch ($payload.action) {
  'click' { [CharaDockInput]::Click([int]$payload.x,[int]$payload.y,[string]$payload.button,[int]$payload.clicks) }
  'drag' { if (([DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()) -gt $payload.deadline) {throw 'Gesture expired.'}; [CharaDockInput]::Drag([int]$payload.x,[int]$payload.y,[int]$payload.toX,[int]$payload.toY,[IntPtr]([long]$state.hwnd),[string]$payload.lease) }
  'scroll' { [CharaDockInput]::Scroll([int]$payload.x,[int]$payload.y,[int]$payload.delta,($payload.axis -eq 'horizontal')) }
  'type' { [CharaDockInput]::TypeText([string]$payload.text) }
  'key' { [CharaDockInput]::Hotkey([string[]]$payload.keys) }
  default { throw 'Unsupported input action' }
}
`;
}

function windowCommand(payload, signal) {
  if (process.platform !== "win32") return Promise.reject(Error("Windows control is unavailable."));
  return new Promise((resolve, reject) => {
    const child = execFile("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", windowsInputScript()], {
      windowsHide: true, timeout: 15000, maxBuffer: 6 * 1024 * 1024, signal,
    }, (error, stdout, stderr) => {
      if (error) return reject(Error(String(stderr || error.message).split("\\n")[0].trim()));
      try { resolve(stdout.trim() ? JSON.parse(stdout) : true); } catch { reject(Error("Invalid Windows observation.")); }
    });
    child.stdin.on("error", () => {});
    child.stdin.end(Buffer.from(JSON.stringify(payload), "utf8").toString("base64"));
  });
}

function runWindowsInput(action, args, expected, signal) {
  if (!expected?.identity) throw Error("Inspect the intended window first.");
  const input = normalizedComputerInput(action, args);
  const { windows, ...target } = expected;
  const expectedHit = windows && ["click", "scroll"].includes(action) ? windows.find(row => {
    const [, , left, top, right, bottom] = row.split("/").map(Number);
    return input.x >= left && input.x < right && input.y >= top && input.y < bottom;
  }) : undefined;
  const command = { ...input, expected:target, expectedHit };
  if (action !== "drag") return windowCommand(command, signal);
  signal?.throwIfAborted();
  // Terminating a helper between pointer-down and pointer-up can leave the
  // system button held. Cancel cooperatively so the native finally releases it.
  const fs = require("node:fs");
  const lease = fs.mkdtempSync(require("node:path").join(require("node:os").tmpdir(), "charadock-drag-"));
  const release = () => {
    try { fs.rmdirSync(lease); } catch (error) { if (error.code !== "ENOENT") throw error; }
  };
  signal?.addEventListener("abort", release, { once: true });
  return windowCommand({ ...command, lease, deadline: Date.now() + 10000 }).finally(() => {
    signal?.removeEventListener("abort", release);
    release();
  });
}

module.exports = { ALLOWED_KEYS, normalizedComputerInput, runWindowsInput, windowsInputScript, windowCommand };
