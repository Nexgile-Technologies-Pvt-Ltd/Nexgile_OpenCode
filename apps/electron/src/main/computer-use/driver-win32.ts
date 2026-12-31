/**
 * Windows computer use driver: Win32 calls (EnumWindows, SetForegroundWindow, SendInput)
 * from a small C# helper. PowerShell compiles it once into a DLL in the temp folder;
 * every action then loads the DLL and calls one method. No native Node module needed.
 * The helper's source must stay C# 5 (what Windows PowerShell 5.1's Add-Type compiles) and
 * compile without warnings (Add-Type treats them as errors).
 *
 * The helper's answer is passed back as base64 of its UTF-8 bytes: PowerShell writes its output
 * in the console code page, which garbles every character outside it (window titles in any
 * language). Text to type goes in on stdin, also as base64, so its length is not limited by the
 * command line (about 32,000 characters).
 *
 * Win32 works in physical pixels; the host converts to and from Electron's logical pixels.
 */

import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import type { ComputerUseMouseButton, ComputerUseScrollDirection, ComputerUseTypeResult, ComputerUseWindow } from '@nexgile/shared/computer-use/types'
import { run, type ComputerUseDriver } from './driver'
import type { KeyCombo } from '@nexgile/shared/computer-use/keys'

export const WIN32_HELPER_SOURCE = String.raw`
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
  [DllImport("user32.dll")] static extern bool IsWindow(IntPtr hWnd);
  [DllImport("user32.dll")] static extern bool IsIconic(IntPtr hWnd);
  [DllImport("user32.dll")] static extern bool IsWindowEnabled(IntPtr hWnd);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr hWnd, StringBuilder sb, int max);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr hWnd, StringBuilder sb, int max);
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
  [DllImport("dwmapi.dll", EntryPoint = "DwmGetWindowAttribute")] static extern int DwmGetWindowAttributeInt(IntPtr hWnd, int attr, out int value, int size);
  [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr hWnd, out RECT rect);
  [DllImport("user32.dll")] static extern bool GetCursorPos(out POINT p);
  [DllImport("user32.dll")] static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] static extern uint SendInput(uint n, INPUT[] inputs, int size);
  [DllImport("user32.dll")] static extern short VkKeyScan(char c);
  [DllImport("user32.dll")] static extern uint MapVirtualKey(uint code, uint mapType);
  [DllImport("user32.dll")] static extern int GetSystemMetrics(int index);
  [DllImport("kernel32.dll")] static extern IntPtr OpenProcess(uint access, bool inherit, uint pid);
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern bool QueryFullProcessImageName(IntPtr process, uint flags, StringBuilder name, ref uint size);
  [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr handle);

  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left, Top, Right, Bottom; }
  [StructLayout(LayoutKind.Sequential)] public struct POINT { public int X, Y; }
  [StructLayout(LayoutKind.Sequential)] struct MOUSEINPUT { public int dx, dy; public int mouseData; public uint dwFlags, time; public IntPtr extra; }
  [StructLayout(LayoutKind.Sequential)] struct KEYBDINPUT { public ushort wVk, wScan; public uint dwFlags, time; public IntPtr extra; }
  [StructLayout(LayoutKind.Explicit)] struct UNION { [FieldOffset(0)] public MOUSEINPUT mi; [FieldOffset(0)] public KEYBDINPUT ki; }
  [StructLayout(LayoutKind.Sequential)] struct INPUT { public uint type; public UNION u; }

  const int GWL_EXSTYLE = -20;
  const int WS_EX_TRANSPARENT = 0x20, WS_EX_TOOLWINDOW = 0x80, WS_EX_LAYERED = 0x80000, WS_EX_NOREDIRECTIONBITMAP = 0x200000;
  const uint GW_OWNER = 4;
  const int DWMWA_EXTENDED_FRAME_BOUNDS = 9, DWMWA_CLOAKED = 14;

  /** JSON string content: every control character is escaped, so no title can break the output. */
  public static string Esc(string s) {
    var sb = new StringBuilder(s.Length + 16);
    foreach (char c in s) {
      if (c == '\\') sb.Append("\\\\");
      else if (c == '"') sb.Append("\\\"");
      else if (c == '\n' || c == '\r' || c == '\t') sb.Append(' ');
      else if (c < 0x20 || c == 0x7f || c == 0x2028 || c == 0x2029) sb.Append("\\u").Append(((int)c).ToString("x4"));
      else sb.Append(c);
    }
    return sb.ToString();
  }

  static string Text(IntPtr h) { var sb = new StringBuilder(512); GetWindowText(h, sb, 512); return sb.ToString(); }
  static string ClassOf(IntPtr h) { var sb = new StringBuilder(256); GetClassName(h, sb, 256); return sb.ToString(); }

  static bool Cloaked(IntPtr h) {
    int cloaked;
    return DwmGetWindowAttributeInt(h, DWMWA_CLOAKED, out cloaked, 4) == 0 && cloaked != 0;
  }

  /** Shown on screen: visible and not cloaked (a hidden Store app, a window on another virtual desktop). */
  static bool Shown(IntPtr h) { return h != IntPtr.Zero && IsWindowVisible(h) && !Cloaked(h); }

  static RECT Bounds(IntPtr h) {
    RECT r;
    if (DwmGetWindowAttribute(h, DWMWA_EXTENDED_FRAME_BOUNDS, out r, Marshal.SizeOf(typeof(RECT))) != 0) GetWindowRect(h, out r);
    return r;
  }

  sealed class Proc { public string Name = ""; public string Product = ""; }

  static Proc ProcessInfo(uint pid, Dictionary<uint, Proc> cache) {
    Proc info;
    if (cache.TryGetValue(pid, out info)) return info;
    info = new Proc();
    try { info.Name = Process.GetProcessById((int)pid).ProcessName; } catch {}
    try {
      // PROCESS_QUERY_LIMITED_INFORMATION works for most processes, also other users' and elevated ones.
      var handle = OpenProcess(0x1000, false, pid);
      if (handle != IntPtr.Zero) {
        try {
          var path = new StringBuilder(1024); uint size = 1024;
          if (QueryFullProcessImageName(handle, 0, path, ref size)) {
            var product = FileVersionInfo.GetVersionInfo(path.ToString()).ProductName;
            if (product != null) {
              product = product.Trim();
              if (product.Length > 0 && !string.Equals(product, info.Name, StringComparison.OrdinalIgnoreCase)) info.Product = product;
            }
          }
        } finally { CloseHandle(handle); }
      }
    } catch {}
    cache[pid] = info;
    return info;
  }

  static string Describe(IntPtr h, IntPtr fg, Dictionary<uint, Proc> cache, string appOverride, IntPtr owner, bool popup, bool seeThrough) {
    uint pid; GetWindowThreadProcessId(h, out pid);
    var info = ProcessInfo(pid, cache);
    RECT r = Bounds(h);
    var json = new StringBuilder(256);
    json.Append("{\"id\":\"").Append(h.ToInt64()).Append("\",\"app\":\"").Append(Esc(appOverride ?? info.Name))
      .Append("\",\"title\":\"").Append(Esc(Text(h))).Append("\",\"pid\":").Append(pid)
      .Append(",\"bounds\":{\"x\":").Append(r.Left).Append(",\"y\":").Append(r.Top)
      .Append(",\"width\":").Append(r.Right - r.Left).Append(",\"height\":").Append(r.Bottom - r.Top).Append('}')
      .Append(",\"focused\":").Append(h == fg ? "true" : "false");
    if (info.Product.Length > 0) json.Append(",\"product\":\"").Append(Esc(info.Product)).Append('"');
    if (IsIconic(h)) json.Append(",\"minimized\":true");
    if (!IsWindowEnabled(h)) json.Append(",\"disabled\":true");
    if (owner != IntPtr.Zero) json.Append(",\"ownerId\":\"").Append(owner.ToInt64()).Append('"');
    if (popup) json.Append(",\"popup\":true");
    if (seeThrough) json.Append(",\"seeThrough\":true");
    return json.Append('}').ToString();
  }

  /**
   * Top-level windows front to back. App windows include dialogs (owned windows, with the owner's id)
   * and minimized windows. With popups, also the taskbar, menus, tool and untitled windows: they are
   * never targets, but they cover what is behind them.
   */
  public static string Windows(bool popups) {
    SetProcessDPIAware();
    var fg = GetForegroundWindow();
    var cache = new Dictionary<uint, Proc>();
    var items = new List<string>();
    EnumWindows(delegate(IntPtr h, IntPtr l) {
      if (!Shown(h)) return true;
      int ex = GetWindowLong(h, GWL_EXSTYLE);
      // Click-through overlays draw nothing the user works with and take no input.
      if ((ex & WS_EX_TRANSPARENT) != 0 && (ex & WS_EX_LAYERED) != 0) return true;
      string cls = ClassOf(h);
      if (cls == "Shell_TrayWnd" || cls == "Shell_SecondaryTrayWnd") {
        if (popups) items.Add(Describe(h, fg, cache, "Windows taskbar", IntPtr.Zero, true, false));
        return true;
      }
      var owner = GetWindow(h, GW_OWNER);
      // An owner that is not shown (a hidden helper window some frameworks use) makes no dialog.
      if (owner != IntPtr.Zero && !Shown(owner) && !IsIconic(owner)) owner = IntPtr.Zero;
      bool titled = Text(h).Length > 0;
      bool tool = (ex & WS_EX_TOOLWINDOW) != 0;
      if (titled && !tool) {
        items.Add(Describe(h, fg, cache, null, owner, false, false));
      } else if (popups && !IsIconic(h)) {
        bool seeThrough = (ex & (WS_EX_LAYERED | WS_EX_NOREDIRECTIONBITMAP)) != 0;
        items.Add(Describe(h, fg, cache, null, owner, true, seeThrough));
      }
      return true;
    }, IntPtr.Zero);
    return "[" + string.Join(",", items) + "]";
  }

  public static string ActiveWindow() {
    SetProcessDPIAware();
    var fg = GetForegroundWindow();
    if (fg == IntPtr.Zero) return "null";
    var owner = GetWindow(fg, GW_OWNER);
    if (owner != IntPtr.Zero && !Shown(owner) && !IsIconic(owner)) owner = IntPtr.Zero;
    return Describe(fg, fg, new Dictionary<uint, Proc>(), null, owner, false, false);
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

  /** A real mouse move (apps see it, unlike SetCursorPos alone): absolute over the whole virtual desktop. */
  static void MoveInput(int x, int y) {
    int left = GetSystemMetrics(76), top = GetSystemMetrics(77);
    int width = Math.Max(2, GetSystemMetrics(78)), height = Math.Max(2, GetSystemMetrics(79));
    var i = new INPUT[1]; i[0].type = 0;
    i[0].u.mi.dx = (int)Math.Round((x - left) * 65535.0 / (width - 1));
    i[0].u.mi.dy = (int)Math.Round((y - top) * 65535.0 / (height - 1));
    i[0].u.mi.dwFlags = 0x0001 | 0x4000 | 0x8000; // MOVE | VIRTUALDESK | ABSOLUTE
    SendInput(1, i, Marshal.SizeOf(typeof(INPUT)));
  }

  public static void Move(int x, int y) { SetProcessDPIAware(); SetCursorPos(x, y); MoveInput(x, y); }

  public static void Click(int x, int y, string button, int count) {
    SetProcessDPIAware(); SetCursorPos(x, y); Thread.Sleep(30);
    uint down = 0x2, up = 0x4;
    if (button == "right") { down = 0x8; up = 0x10; } else if (button == "middle") { down = 0x20; up = 0x40; }
    for (int c = 0; c < count; c++) { Mouse(down, 0); Mouse(up, 0); Thread.Sleep(60); }
  }

  public static void Drag(int x1, int y1, int x2, int y2) {
    SetProcessDPIAware();
    SetCursorPos(x1, y1); MoveInput(x1, y1); Thread.Sleep(50);
    Mouse(0x2, 0); Thread.Sleep(100);
    const int steps = 20;
    for (int s = 1; s <= steps; s++) {
      int x = x1 + (x2 - x1) * s / steps, y = y1 + (y2 - y1) * s / steps;
      MoveInput(x, y); Thread.Sleep(15);
    }
    SetCursorPos(x2, y2); MoveInput(x2, y2); Thread.Sleep(80);
    Mouse(0x4, 0);
  }

  public static void Scroll(int x, int y, string direction, int amount) {
    SetProcessDPIAware(); SetCursorPos(x, y); Thread.Sleep(30);
    bool horizontal = direction == "left" || direction == "right";
    int delta = (direction == "up" || direction == "right") ? 120 : -120;
    for (int i = 0; i < amount; i++) { Mouse(horizontal ? 0x1000u : 0x800u, delta); Thread.Sleep(20); }
  }

  /**
   * Keys that sit outside the number pad (arrows, Home/End, Page Up/Down, Insert, Delete, the Windows
   * and menu keys, right Ctrl/Alt, NumLock, numpad divide) need the extended flag: without it Windows
   * takes them as number-pad keys, and with NumLock on Shift+arrow then selects nothing.
   */
  public static bool IsExtendedKey(ushort vk) {
    return (vk >= 0x21 && vk <= 0x28) || vk == 0x2D || vk == 0x2E || vk == 0x5B || vk == 0x5C || vk == 0x5D
      || vk == 0x6F || vk == 0x90 || vk == 0xA3 || vk == 0xA5;
  }

  static void Key(ushort vk, bool up) {
    var i = new INPUT[1]; i[0].type = 1; i[0].u.ki.wVk = vk;
    i[0].u.ki.wScan = (ushort)MapVirtualKey(vk, 0);
    uint flags = up ? 2u : 0u;
    if (IsExtendedKey(vk)) flags |= 1u;
    i[0].u.ki.dwFlags = flags;
    SendInput(1, i, Marshal.SizeOf(typeof(INPUT)));
  }

  /**
   * Types UTF-8 text given as base64 (read from stdin, so its length is not limited by the command
   * line). With a window id, checks before every character that this window still has the keyboard
   * focus and stops as soon as another window has it, so no keystroke goes to the user's window.
   * Returns {"typed":n,"total":m} plus "stoppedBy" (the window that took the focus) when it stopped.
   */
  public static string TypeText(string base64, long windowId) {
    var text = Encoding.UTF8.GetString(Convert.FromBase64String(base64.Trim()));
    var target = new IntPtr(windowId);
    int typed = 0;
    for (int n = 0; n < text.Length; n++) {
      char ch = text[n];
      if (windowId != 0 && !char.IsLowSurrogate(ch)) {
        var fg = GetForegroundWindow();
        if (fg != target) {
          string by = "";
          if (fg != IntPtr.Zero) {
            uint pid; GetWindowThreadProcessId(fg, out pid);
            string name = ""; try { name = Process.GetProcessById((int)pid).ProcessName; } catch {}
            string title = Text(fg);
            by = title.Length > 0 ? name + " \"" + title + "\"" : name;
          } else if (!IsWindow(target)) {
            by = "(the window was closed)";
          }
          return "{\"typed\":" + typed + ",\"total\":" + text.Length + ",\"stoppedBy\":\"" + Esc(by) + "\"}";
        }
      }
      if (ch == '\r') { typed++; continue; }
      if (ch == '\n') { Key(0x0D, false); Key(0x0D, true); Thread.Sleep(10); typed++; continue; }
      if (ch == '\t') { Key(0x09, false); Key(0x09, true); Thread.Sleep(10); typed++; continue; }
      var i = new INPUT[2];
      i[0].type = 1; i[0].u.ki.wScan = ch; i[0].u.ki.dwFlags = 0x4;
      i[1].type = 1; i[1].u.ki.wScan = ch; i[1].u.ki.dwFlags = 0x4 | 0x2;
      SendInput(2, i, Marshal.SizeOf(typeof(INPUT)));
      typed++;
      if (!char.IsHighSurrogate(ch)) Thread.Sleep(8);
    }
    return "{\"typed\":" + typed + ",\"total\":" + text.Length + "}";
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

/** The helper's answer: base64 of UTF-8 (see the note at the top), or nothing for a void method. */
export function decodeHelperOutput(stdout: string): string {
  const base64 = stdout.trim()
  return base64 ? Buffer.from(base64, 'base64').toString('utf8') : ''
}

/** Typing runs at roughly 10 ms per character; leave room for long text instead of cutting it off. */
export function typeTimeoutMs(length: number): number {
  return 20_000 + length * 30
}

/** The helper's TypeText answer as the host's result. */
export function parseTypeResult(raw: string): ComputerUseTypeResult {
  const result = JSON.parse(raw) as { typed: number; total: number; stoppedBy?: string }
  if (result.stoppedBy === undefined) return { typed: result.typed }
  return { typed: result.typed, interruptedBy: result.stoppedBy || 'another window' }
}

/** Windows smaller than this are not app windows (helper and tracking windows); minimized ones are kept. */
function usableSize(window: ComputerUseWindow): boolean {
  return window.minimized === true || (window.bounds.width >= 20 && window.bounds.height >= 20)
}

export class Win32ComputerUseDriver implements ComputerUseDriver {
  private readonly dllPath = join(tmpdir(), `nexgile-computer-use-${createHash('sha1').update(WIN32_HELPER_SOURCE).digest('hex').slice(0, 12)}.dll`)
  private compiling: Promise<void> | null = null

  private ensureHelper(): Promise<void> {
    if (existsSync(this.dllPath)) return Promise.resolve()
    this.compiling ??= run('powershell.exe', [
      '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command',
      `$src = [Console]::In.ReadToEnd(); Add-Type -TypeDefinition $src -Language CSharp -OutputAssembly ${psString(this.dllPath)} -OutputType Library`,
    ], { timeoutMs: 60_000, input: WIN32_HELPER_SOURCE }).then(() => undefined).finally(() => { this.compiling = null })
    return this.compiling
  }

  private async call(expression: string, options: { timeoutMs?: number; input?: string } = {}): Promise<string> {
    await this.ensureHelper()
    const stdout = await run('powershell.exe', [
      '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command',
      // Stop: an exception in the helper must fail the run (exit code 1), not be followed by an empty answer.
      `$ErrorActionPreference = 'Stop'; Add-Type -Path ${psString(this.dllPath)}; $r = ${expression}; `
        + 'if ($null -ne $r) { [Console]::Out.Write([Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes([string]$r))) }',
    ], { timeoutMs: options.timeoutMs ?? 15_000, ...(options.input !== undefined ? { input: options.input } : {}) })
    return decodeHelperOutput(stdout)
  }

  async unavailableReason(_options?: { prompt?: boolean }): Promise<string | null> {
    try {
      await this.ensureHelper()
      return null
    } catch (error) {
      return `Computer use could not start its Windows helper: ${error instanceof Error ? error.message : String(error)}`
    }
  }

  /** App windows: dialogs (with `ownerId`) and minimized windows included, pop-ups and the taskbar not. */
  async listWindows(): Promise<ComputerUseWindow[]> {
    const raw = await this.call('[NexgileComputerUse]::Windows($false)')
    return (JSON.parse(raw.trim() || '[]') as ComputerUseWindow[]).filter(usableSize)
  }

  /** EnumWindows walks top-level windows in Z order, top first; menus, pop-ups and the taskbar included. */
  async listStackedWindows(): Promise<{ windows: ComputerUseWindow[]; ordered: boolean }> {
    const raw = await this.call('[NexgileComputerUse]::Windows($true)')
    const windows = (JSON.parse(raw.trim() || '[]') as ComputerUseWindow[])
      .filter(w => (w.popup ? w.bounds.width > 0 && w.bounds.height > 0 : usableSize(w)))
    return { windows, ordered: true }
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

  /** With `windowId`, typing stops as soon as another window has the keyboard focus. */
  async typeText(text: string, options?: { windowId?: string }): Promise<ComputerUseTypeResult> {
    const windowId = options?.windowId && /^-?\d+$/.test(options.windowId) ? options.windowId : '0'
    const raw = await this.call(`[NexgileComputerUse]::TypeText([Console]::In.ReadToEnd(), ${windowId})`, {
      timeoutMs: typeTimeoutMs(text.length),
      input: Buffer.from(text, 'utf8').toString('base64'),
    })
    return parseTypeResult(raw)
  }

  async pressKey(combo: KeyCombo): Promise<void> {
    const { modifiers, key } = winKeyArgs(combo)
    await this.call(`[NexgileComputerUse]::PressKey(${psString(modifiers)}, ${psString(key)})`)
  }
}
