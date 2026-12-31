/**
 * macOS computer use driver: windows from CGWindowListCopyWindowInfo, mouse input as
 * CoreGraphics events and keyboard input through System Events, all run with
 * JavaScript for Automation (`osascript -l JavaScript`). No native module needed.
 *
 * macOS asks the user to allow Nexgile Code under Privacy & Security: Accessibility
 * (input) and Screen Recording (screenshots, window titles).
 */

import type { ComputerUseMouseButton, ComputerUseScrollDirection, ComputerUseWindow } from '@nexgile/shared/computer-use/types'
import { run, type ComputerUseDriver } from './driver'
import type { KeyCombo } from '@nexgile/shared/computer-use/keys'

/** macOS virtual key codes for named keys (System Events `key code`). */
const KEY_CODES: Record<string, number> = {
  Return: 36, Tab: 48, space: 49, BackSpace: 51, Escape: 53, Delete: 117,
  Left: 123, Right: 124, Down: 125, Up: 126, Home: 115, End: 119, Page_Up: 116, Page_Down: 121,
  F1: 122, F2: 120, F3: 99, F4: 118, F5: 96, F6: 97, F7: 98, F8: 100, F9: 101, F10: 109, F11: 103, F12: 111,
}
const MODIFIER_USING: Record<string, string> = { ctrl: 'control down', alt: 'option down', shift: 'shift down', meta: 'command down' }
const MODIFIER_KEY_CODES: Record<string, number> = { meta: 55, shift: 56, alt: 58, ctrl: 59 }

/** AppleScript string literal. */
export function appleScriptString(text: string): string {
  return `"${text.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`
}

/** The System Events statement for a key combination. */
export function macKeyStatement(combo: KeyCombo): string {
  const using = combo.modifiers.length > 0 ? ` using {${combo.modifiers.map(m => MODIFIER_USING[m]).join(', ')}}` : ''
  const code = KEY_CODES[combo.key] ?? MODIFIER_KEY_CODES[combo.key]
  if (code !== undefined) return `key code ${code}${using}`
  return `keystroke ${appleScriptString(combo.key)}${using}`
}

function jxa(script: string, timeoutMs = 10_000): Promise<string> {
  return run('osascript', ['-l', 'JavaScript', '-e', script], { timeoutMs })
}

function appleScript(script: string, timeoutMs = 30_000): Promise<string> {
  return run('osascript', ['-e', script], { timeoutMs })
}

const LIST_WINDOWS_JXA = `
ObjC.import('CoreGraphics');
ObjC.import('AppKit');
var front = $.NSWorkspace.sharedWorkspace.frontmostApplication;
var frontPid = front ? front.processIdentifier : -1;
var list = ObjC.deepUnwrap($.CGWindowListCopyWindowInfo(1 | 16 /* OnScreenOnly | ExcludeDesktopElements */, 0)) || [];
var out = []; var focusedSet = false;
for (var i = 0; i < list.length; i++) {
  var w = list[i];
  if (w.kCGWindowLayer !== 0) continue;
  var b = w.kCGWindowBounds || {};
  var focused = !focusedSet && w.kCGWindowOwnerPID === frontPid;
  if (focused) focusedSet = true;
  out.push({ id: String(w.kCGWindowNumber), app: w.kCGWindowOwnerName || '', title: w.kCGWindowName || '', pid: w.kCGWindowOwnerPID,
    bounds: { x: b.X || 0, y: b.Y || 0, width: b.Width || 0, height: b.Height || 0 }, focused: focused });
}
JSON.stringify(out);
`

function mouseJxa(body: string): string {
  return `ObjC.import('CoreGraphics');
function post(type, x, y, button, clicks) {
  var e = $.CGEventCreateMouseEvent(null, type, { x: x, y: y }, button);
  if (clicks) $.CGEventSetIntegerValueField(e, 1 /* kCGMouseEventClickState */, clicks);
  $.CGEventPost(0 /* kCGHIDEventTap */, e);
}
function pause(ms) { delay(ms / 1000); }
${body}
'ok';`
}

const MOUSE_TYPES: Record<ComputerUseMouseButton, { down: string; up: string; button: string }> = {
  left: { down: '1', up: '2', button: '0' },
  right: { down: '3', up: '4', button: '1' },
  middle: { down: '25', up: '26', button: '2' },
}

export class DarwinComputerUseDriver implements ComputerUseDriver {
  async unavailableReason(options?: { prompt?: boolean }): Promise<string | null> {
    const { systemPreferences } = await import('electron')
    // Prompting once opens System Settings at the right pane; later calls just check. Settings only checks.
    if (!systemPreferences.isTrustedAccessibilityClient(options?.prompt !== false)) {
      return 'macOS has not allowed Nexgile Code to control the computer yet. Ask the user to turn on Nexgile Code in System Settings > Privacy & Security > Accessibility, then try again.'
    }
    if (systemPreferences.getMediaAccessStatus('screen') !== 'granted') {
      return 'macOS has not allowed Nexgile Code to record the screen yet. Ask the user to turn on Nexgile Code in System Settings > Privacy & Security > Screen Recording (then restart the app), and try again.'
    }
    return null
  }

  async listWindows(): Promise<ComputerUseWindow[]> {
    const raw = await jxa(LIST_WINDOWS_JXA)
    const windows = JSON.parse(raw.trim() || '[]') as ComputerUseWindow[]
    return windows.filter(w => w.app && w.bounds.width >= 20 && w.bounds.height >= 20)
  }

  /** CGWindowListCopyWindowInfo lists on-screen windows front to back. */
  async listStackedWindows(): Promise<{ windows: ComputerUseWindow[]; ordered: boolean }> {
    return { windows: await this.listWindows(), ordered: true }
  }

  async activeWindow(): Promise<ComputerUseWindow | null> {
    const windows = await this.listWindows()
    return windows.find(w => w.focused) ?? null
  }

  async focusWindow(window: ComputerUseWindow): Promise<void> {
    if (!window.pid) return
    await jxa(`ObjC.import('AppKit');
var app = $.NSRunningApplication.runningApplicationWithProcessIdentifier(${Number(window.pid)});
if (app) app.activateWithOptions(2 /* IgnoringOtherApps */);
'ok';`)
    // Raise the specific window when it has a title (needs Accessibility).
    if (window.title) {
      await appleScript(`tell application "System Events" to tell (first process whose unix id is ${Number(window.pid)})
  try
    perform action "AXRaise" of (first window whose name is ${appleScriptString(window.title)})
  end try
end tell`).catch(() => {})
    }
    await new Promise(resolve => setTimeout(resolve, 150))
  }

  async pointerPosition(): Promise<{ x: number; y: number }> {
    const raw = await jxa(`ObjC.import('CoreGraphics'); var p = $.CGEventGetLocation($.CGEventCreate(null)); JSON.stringify({ x: Math.round(p.x), y: Math.round(p.y) });`)
    return JSON.parse(raw.trim()) as { x: number; y: number }
  }

  async mouseMove(x: number, y: number): Promise<void> {
    await jxa(mouseJxa(`post(5, ${x}, ${y}, 0, 0);`))
  }

  async click(x: number, y: number, button: ComputerUseMouseButton, count: number): Promise<void> {
    const t = MOUSE_TYPES[button]
    await jxa(mouseJxa(`post(5, ${x}, ${y}, ${t.button}, 0); pause(30);
for (var c = 1; c <= ${count}; c++) { post(${t.down}, ${x}, ${y}, ${t.button}, c); post(${t.up}, ${x}, ${y}, ${t.button}, c); pause(60); }`))
  }

  async drag(fromX: number, fromY: number, toX: number, toY: number): Promise<void> {
    await jxa(mouseJxa(`post(5, ${fromX}, ${fromY}, 0, 0); pause(30);
post(1, ${fromX}, ${fromY}, 0, 1); pause(80);
for (var s = 1; s <= 10; s++) { post(6, ${fromX} + (${toX - fromX}) * s / 10, ${fromY} + (${toY - fromY}) * s / 10, 0, 1); pause(15); }
post(2, ${toX}, ${toY}, 0, 1);`))
  }

  async scroll(x: number, y: number, direction: ComputerUseScrollDirection, amount: number): Promise<void> {
    const dy = direction === 'up' ? amount : direction === 'down' ? -amount : 0
    const dx = direction === 'left' ? amount : direction === 'right' ? -amount : 0
    await jxa(mouseJxa(`post(5, ${x}, ${y}, 0, 0); pause(30);
var e = $.CGEventCreateScrollWheelEvent2(null, 1 /* kCGScrollEventUnitLine */, 2, ${dy}, ${dx}, 0);
$.CGEventPost(0 /* kCGHIDEventTap */, e);`))
  }

  async typeText(text: string): Promise<void> {
    // keystroke types the text as the user's keyboard would; newlines become Return.
    const lines = text.split('\n')
    const statements = lines.map((line, i) => [
      line ? `keystroke ${appleScriptString(line)}` : '',
      i < lines.length - 1 ? 'key code 36' : '',
    ].filter(Boolean).join('\n')).filter(Boolean)
    await appleScript(`tell application "System Events"\n${statements.join('\n')}\nend tell`, 60_000)
  }

  async pressKey(combo: KeyCombo): Promise<void> {
    await appleScript(`tell application "System Events" to ${macKeyStatement(combo)}`)
  }
}
