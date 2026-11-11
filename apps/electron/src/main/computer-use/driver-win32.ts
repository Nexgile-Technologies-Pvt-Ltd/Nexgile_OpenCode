/**
 * Windows computer use driver: Win32 calls (EnumWindows, SetForegroundWindow, SendInput)
 * from a small C# helper. PowerShell compiles it once into a DLL in the temp folder;
 * every action then loads the DLL and calls one method. No native Node module needed.
 *
 * Win32 works in physical pixels; the host converts to and from Electron's logical pixels.
 */

import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import type { ComputerUseMouseButton, ComputerUseScrollDirection, ComputerUseWindow } from '@nexgile/shared/computer-use/types'
import { run, type ComputerUseDriver } from './driver'
import type { KeyCombo } from './keys'

const HELPER_SOURCE = String.raw`
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;

public static class NexgileComputerUse {
  delegate bool EnumProc(IntPtr hWnd, IntPtr lParam);
  [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc cb, IntPtr lParam);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr hWnd);
  [DllImport("user32.dll")] static extern bool IsIconic(IntPtr hWnd);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr hWnd, StringBuilder sb, int max);
  [DllImport("user32.dll")] static extern int GetWindowLong(IntPtr hWnd, int index);
  [DllImport("user32.dll")] static extern IntPtr GetWindow(IntPtr hWnd, uint cmd);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint pid);
  [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr hWnd);
  [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr hWnd, int cmd);
  [DllImport("user32.dll")] static extern bool BringWindowToTop(IntPtr hWnd);
  [DllImport("user32.dll")] static extern bool AttachThreadInput(uint a, uint b, bool attach);
  [DllImport("kernel32.dll")] static extern uint GetCurrentThreadId();
  [DllImport("user32.dll")] static extern bool SetProcessDPIAware();
  [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr hWnd, int attr, out RECT rect, int size);
  [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr hWnd, out RECT rect);
  [DllImport("user32.dll")] static extern bool GetCursorPos(out POINT p);
  [DllImport("user32.dll")] static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] static extern uint SendInput(uint n, INPUT[] inputs, int size);
  [DllImport("user32.dll")] static extern short VkKeyScan(char c);

  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left, Top, Right, Bottom; }
  [StructLayout(LayoutKind.Sequential)] public struct POINT { public int X, Y; }
  [StructLayout(LayoutKind.Sequential)] struct MOUSEINPUT { public int dx, dy; public int mouseData; public uint dwFlags, time; public IntPtr extra; }
  [StructLayout(LayoutKind.Sequential)] struct KEYBDINPUT { public ushort wVk, wScan; public uint dwFlags, time; public IntPtr extra; }
  [StructLayout(LayoutKind.Explicit)] struct UNION { [FieldOffset(0)] public MOUSEINPUT mi; [FieldOffset(0)] public KEYBDINPUT ki; }
  [StructLayout(LayoutKind.Sequential)] struct INPUT { public uint type; public UNION u; }

  static string Esc(string s) { return s.Replace("\\", "\\\\").Replace("\"", "\\\"").Replace("\n", " ").Replace("\r", " ").Replace("\t", " "); }

  static string Describe(IntPtr h, IntPtr fg) {
    var sb = new StringBuilder(512); GetWindowText(h, sb, 512);
    uint pid; GetWindowThreadProcessId(h, out pid);
    string app = "";
    try { app = Process.GetProcessById((int)pid).ProcessName; } catch {}
    RECT r;
    if (DwmGetWindowAttribute(h, 9, out r, Marshal.SizeOf(typeof(RECT))) != 0) GetWindowRect(h, out r);
    return "{\"id\":\"" + h.ToInt64() + "\",\"app\":\"" + Esc(app) + "\",\"title\":\"" + Esc(sb.ToString()) + "\",\"pid\":" + pid
      + ",\"bounds\":{\"x\":" + r.Left + ",\"y\":" + r.Top + ",\"width\":" + (r.Right - r.Left) + ",\"height\":" + (r.Bottom - r.Top) + "}"
      + ",\"focused\":" + (h == fg ? "true" : "false") + "}";
  }

  public static string ListWindows() {
    SetProcessDPIAware();
    var fg = GetForegroundWindow();
    var items = new List<string>();
    EnumWindows((h, l) => {
      if (!IsWindowVisible(h) || IsIconic(h)) return true;
      if (GetWindow(h, 4) != IntPtr.Zero) return true; // owned popups
      if ((GetWindowLong(h, -20) & 0x80) != 0) return true; // WS_EX_TOOLWINDOW
      var sb = new StringBuilder(8); if (GetWindowText(h, sb, 8) == 0) return true;
      items.Add(Describe(h, fg));
      return true;
    }, IntPtr.Zero);
    return "[" + string.Join(",", items) + "]";
  }

  public static string ActiveWindow() {
    SetProcessDPIAware();
    var fg = GetForegroundWindow();
    return fg == IntPtr.Zero ? "null" : Describe(fg, fg);
  }

  public static void Focus(long id) {
    var h = new IntPtr(id);
    if (IsIconic(h)) ShowWindow(h, 9);
    uint pid; var fgThread = GetWindowThreadProcessId(GetForegroundWindow(), out pid);
    var me = GetCurrentThreadId();
    AttachThreadInput(me, fgThread, true);
    BringWindowToTop(h); SetForegroundWindow(h);
    AttachThreadInput(me, fgThread, false);
  }

  public static string Pointer() { SetProcessDPIAware(); POINT p; GetCursorPos(out p); return "{\"x\":" + p.X + ",\"y\":" + p.Y + "}"; }

  static void Mouse(uint flags, int data) {
    var i = new INPUT[1]; i[0].type = 0; i[0].u.mi.dwFlags = flags; i[0].u.mi.mouseData = data;
    SendInput(1, i, Marshal.SizeOf(typeof(INPUT)));
  }

  public static void Move(int x, int y) { SetProcessDPIAware(); SetCursorPos(x, y); }

  public static void Click(int x, int y, string button, int count) {
    SetProcessDPIAware(); SetCursorPos(x, y); Thread.Sleep(30);
    uint down = 0x2, up = 0x4;
    if (button == "right") { down = 0x8; up = 0x10; } else if (button == "middle") { down = 0x20; up = 0x40; }
    for (int c = 0; c < count; c++) { Mouse(down, 0); Mouse(up, 0); Thread.Sleep(60); }
  }

  public static void Drag(int x1, int y1, int x2, int y2) {
    SetProcessDPIAware(); SetCursorPos(x1, y1); Thread.Sleep(30); Mouse(0x2, 0); Thread.Sleep(80);
    for (int s = 1; s <= 10; s++) { SetCursorPos(x1 + (x2 - x1) * s / 10, y1 + (y2 - y1) * s / 10); Thread.Sleep(15); }
    Mouse(0x4, 0);
  }

  public static void Scroll(int x, int y, string direction, int amount) {
    SetProcessDPIAware(); SetCursorPos(x, y); Thread.Sleep(30);
    bool horizontal = direction == "left" || direction == "right";
    int delta = (direction == "up" || direction == "right") ? 120 : -120;
    for (int i = 0; i < amount; i++) { Mouse(horizontal ? 0x1000u : 0x800u, delta); Thread.Sleep(20); }
  }

  static void Key(ushort vk, bool up) {
    var i = new INPUT[1]; i[0].type = 1; i[0].u.ki.wVk = vk; i[0].u.ki.dwFlags = up ? 2u : 0u;
    SendInput(1, i, Marshal.SizeOf(typeof(INPUT)));
  }

  public static void TypeText(string text) {
    foreach (char ch in text) {
      if (ch == '\r') continue;
      if (ch == '\n') { Key(0x0D, false); Key(0x0D, true); Thread.Sleep(10); continue; }
      if (ch == '\t') { Key(0x09, false); Key(0x09, true); Thread.Sleep(10); continue; }
      var i = new INPUT[2];
      i[0].type = 1; i[0].u.ki.wScan = ch; i[0].u.ki.dwFlags = 0x4;
      i[1].type = 1; i[1].u.ki.wScan = ch; i[1].u.ki.dwFlags = 0x4 | 0x2;
      SendInput(2, i, Marshal.SizeOf(typeof(INPUT)));
      Thread.Sleep(8);
    }
  }

  /** modifiers: comma list of virtual-key codes; key: a virtual-key code, or a character (prefixed "c:"). */
  public static void PressKey(string modifiers, string key) {
    var mods = new List<ushort>();
    foreach (var m in modifiers.Split(new[] { ',' }, StringSplitOptions.RemoveEmptyEntries)) mods.Add(ushort.Parse(m));
    ushort vk;
    if (key.StartsWith("c:")) {
      short scan = VkKeyScan(key[2]);
      vk = (ushort)(scan & 0xff);
      if ((scan & 0x100) != 0 && !mods.Contains(0x10)) mods.Add(0x10);
    } else vk = ushort.Parse(key);
    foreach (var m in mods) Key(m, false);
    Key(vk, false); Key(vk, true);
    for (int k = mods.Count - 1; k >= 0; k--) Key(mods[k], true);
  }
}
`

const VK_MODIFIER: Record<string, number> = { ctrl: 0x11, alt: 0x12, shift: 0x10, meta: 0x5b }
const VK_NAMED: Record<string, number> = {
  Return: 0x0d, Tab: 0x09, Escape: 0x1b, BackSpace: 0x08, Delete: 0x2e, space: 0x20,
  Left: 0x25, Up: 0x26, Right: 0x27, Down: 0x28, Home: 0x24, End: 0x23, Page_Up: 0x21, Page_Down: 0x22, Insert: 0x2d,
  F1: 0x70, F2: 0x71, F3: 0x72, F4: 0x73, F5: 0x74, F6: 0x75, F7: 0x76, F8: 0x77, F9: 0x78, F10: 0x79, F11: 0x7a, F12: 0x7b,
}

/** Arguments of the helper's PressKey(modifiers, key) for a combination. */
export function winKeyArgs(combo: KeyCombo): { modifiers: string; key: string } {
  const modifiers = combo.modifiers.map(m => String(VK_MODIFIER[m])).join(',')
  const named = VK_NAMED[combo.key] ?? VK_MODIFIER[combo.key]
  return { modifiers, key: named !== undefined ? String(named) : `c:${combo.key}` }
}

/** PowerShell single-quoted string literal. */
function psString(text: string): string {
  return `'${text.replace(/'/g, "''")}'`
}

export class Win32ComputerUseDriver implements ComputerUseDriver {
  private readonly dllPath = join(tmpdir(), `nexgile-computer-use-${createHash('sha1').update(HELPER_SOURCE).digest('hex').slice(0, 12)}.dll`)
  private compiling: Promise<void> | null = null

  private ensureHelper(): Promise<void> {
    if (existsSync(this.dllPath)) return Promise.resolve()
    this.compiling ??= run('powershell.exe', [
      '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command',
      `$src = [Console]::In.ReadToEnd(); Add-Type -TypeDefinition $src -Language CSharp -OutputAssembly ${psString(this.dllPath)} -OutputType Library`,
    ], { timeoutMs: 60_000, input: HELPER_SOURCE }).then(() => undefined).finally(() => { this.compiling = null })
    return this.compiling
  }

  private async call(expression: string, timeoutMs = 15_000): Promise<string> {
    await this.ensureHelper()
    return run('powershell.exe', [
      '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command',
      `Add-Type -Path ${psString(this.dllPath)}; ${expression}`,
    ], { timeoutMs })
  }

  async unavailableReason(_options?: { prompt?: boolean }): Promise<string | null> {
    try {
      await this.ensureHelper()
      return null
    } catch (error) {
      return `Computer use could not start its Windows helper: ${error instanceof Error ? error.message : String(error)}`
    }
  }

  async listWindows(): Promise<ComputerUseWindow[]> {
    const raw = await this.call('[NexgileComputerUse]::ListWindows()')
    return (JSON.parse(raw.trim() || '[]') as ComputerUseWindow[]).filter(w => w.bounds.width >= 20 && w.bounds.height >= 20)
  }

  /** EnumWindows walks top-level windows in Z order, top first. */
  async listStackedWindows(): Promise<{ windows: ComputerUseWindow[]; ordered: boolean }> {
    return { windows: await this.listWindows(), ordered: true }
  }

  async activeWindow(): Promise<ComputerUseWindow | null> {
    const raw = (await this.call('[NexgileComputerUse]::ActiveWindow()')).trim()
    return raw && raw !== 'null' ? (JSON.parse(raw) as ComputerUseWindow) : null
  }

  async focusWindow(window: ComputerUseWindow): Promise<void> {
    await this.call(`[NexgileComputerUse]::Focus(${Number(window.id)})`)
    await new Promise(resolve => setTimeout(resolve, 100))
  }

  async pointerPosition(): Promise<{ x: number; y: number }> {
    return JSON.parse((await this.call('[NexgileComputerUse]::Pointer()')).trim()) as { x: number; y: number }
  }

  async mouseMove(x: number, y: number): Promise<void> {
    await this.call(`[NexgileComputerUse]::Move(${x}, ${y})`)
  }

  async click(x: number, y: number, button: ComputerUseMouseButton, count: number): Promise<void> {
    await this.call(`[NexgileComputerUse]::Click(${x}, ${y}, '${button}', ${count})`)
  }

  async drag(fromX: number, fromY: number, toX: number, toY: number): Promise<void> {
    await this.call(`[NexgileComputerUse]::Drag(${fromX}, ${fromY}, ${toX}, ${toY})`)
  }

  async scroll(x: number, y: number, direction: ComputerUseScrollDirection, amount: number): Promise<void> {
    await this.call(`[NexgileComputerUse]::Scroll(${x}, ${y}, '${direction}', ${amount})`)
  }

  async typeText(text: string): Promise<void> {
    await this.call(`[NexgileComputerUse]::TypeText(${psString(text)})`, 60_000)
  }

  async pressKey(combo: KeyCombo): Promise<void> {
    const { modifiers, key } = winKeyArgs(combo)
    await this.call(`[NexgileComputerUse]::PressKey(${psString(modifiers)}, ${psString(key)})`)
  }
}
