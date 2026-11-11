/**
 * Linux computer use driver (X11): xdotool sends input through the XTest extension and
 * lists windows; xprop (optional) gives each window's WM_CLASS, the app's name.
 * Wayland sessions only expose XWayland apps to X11 tools, so the driver says so.
 */

import { readFile } from 'node:fs/promises'
import type { ComputerUseMouseButton, ComputerUseScrollDirection, ComputerUseWindow } from '@nexgile/shared/computer-use/types'
import { hasProgram, run, runBuffer, type ComputerUseDriver } from './driver'
import type { KeyCombo } from './keys'

const XDOTOOL = 'xdotool'
const MIN_WINDOW_SIZE = 20

const BUTTON: Record<ComputerUseMouseButton, string> = { left: '1', middle: '2', right: '3' }
const SCROLL_BUTTON: Record<ComputerUseScrollDirection, string> = { up: '4', down: '5', left: '6', right: '7' }
const MODIFIER: Record<string, string> = { ctrl: 'ctrl', alt: 'alt', shift: 'shift', meta: 'super' }

/** xdotool keysym for a canonical key (see keys.ts). */
export function linuxKeysym(combo: KeyCombo): string {
  const key = MODIFIER[combo.key] ?? (combo.key.length === 1 ? charKeysym(combo.key) : combo.key)
  return [...combo.modifiers.map(m => MODIFIER[m]!), key].join('+')
}

function charKeysym(char: string): string {
  const names: Record<string, string> = {
    '+': 'plus', '-': 'minus', '=': 'equal', ',': 'comma', '.': 'period', '/': 'slash', '\\': 'backslash',
    ';': 'semicolon', "'": 'apostrophe', '[': 'bracketleft', ']': 'bracketright', '`': 'grave',
  }
  return names[char] ?? char
}

/** Parse `xdotool getwindowgeometry --shell` / `getmouselocation --shell` output. */
export function parseShellVars(output: string): Record<string, number> {
  const vars: Record<string, number> = {}
  for (const line of output.split('\n')) {
    const match = /^([A-Z]+)=(-?\d+)$/.exec(line.trim())
    if (match) vars[match[1]!] = Number(match[2])
  }
  return vars
}

/** App name from `xprop -id <id> WM_CLASS` output: the class (second string), e.g. "Gedit". */
export function parseWmClass(output: string): string | null {
  const strings = [...output.matchAll(/"([^"]*)"/g)].map(m => m[1]!)
  return strings[1] || strings[0] || null
}

export class LinuxComputerUseDriver implements ComputerUseDriver {
  private hasXprop: Promise<boolean> | null = null

  async unavailableReason(): Promise<string | null> {
    if (!process.env.DISPLAY) {
      return 'Computer use on Linux needs an X11 display (DISPLAY is not set). Wayland-only sessions are not supported.'
    }
    if (!(await hasProgram(XDOTOOL, ['version']))) {
      return 'Computer use on Linux needs xdotool. Ask the user to install it (for example `sudo apt install xdotool`), then try again.'
    }
    return null
  }

  private xprop(): Promise<boolean> {
    this.hasXprop ??= hasProgram('xprop', ['-version'])
    return this.hasXprop
  }

  private async describeWindow(id: string, focusedId: string | null): Promise<ComputerUseWindow | null> {
    const [title, pidText, geometry, wmClass] = await Promise.all([
      run(XDOTOOL, ['getwindowname', id]).catch(() => ''),
      run(XDOTOOL, ['getwindowpid', id]).catch(() => ''),
      run(XDOTOOL, ['getwindowgeometry', '--shell', id]).catch(() => ''),
      this.xprop().then(ok => (ok ? run('xprop', ['-id', id, 'WM_CLASS']).catch(() => '') : '')),
    ])
    const g = parseShellVars(geometry)
    if (!(g.WIDTH! >= MIN_WINDOW_SIZE && g.HEIGHT! >= MIN_WINDOW_SIZE)) return null
    const pid = Number(pidText.trim()) || undefined
    let app = parseWmClass(wmClass)
    if (!app && pid) app = (await readFile(`/proc/${pid}/comm`, 'utf8').catch(() => '')).trim() || null
    const name = title.trim()
    if (!app && !name) return null
    return {
      id,
      app: app || name,
      title: name,
      pid,
      bounds: { x: g.X ?? 0, y: g.Y ?? 0, width: g.WIDTH!, height: g.HEIGHT! },
      focused: id === focusedId,
    }
  }

  private async focusedWindowId(): Promise<string | null> {
    // getactivewindow needs a window manager (EWMH); getwindowfocus works without one.
    const active = await run(XDOTOOL, ['getactivewindow']).catch(() => run(XDOTOOL, ['getwindowfocus']).catch(() => ''))
    return active.trim() || null
  }

  async listWindows(): Promise<ComputerUseWindow[]> {
    const ids = (await run(XDOTOOL, ['search', '--onlyvisible', '--name', '']).catch(() => ''))
      .split('\n').map(s => s.trim()).filter(Boolean).slice(0, 200)
    const focusedId = await this.focusedWindowId()
    const windows = await Promise.all(ids.map(id => this.describeWindow(id, focusedId)))
    return windows.filter((w): w is ComputerUseWindow => w !== null)
  }

  async activeWindow(): Promise<ComputerUseWindow | null> {
    const id = await this.focusedWindowId()
    return id ? this.describeWindow(id, id) : null
  }

  async focusWindow(window: ComputerUseWindow): Promise<void> {
    try {
      await run(XDOTOOL, ['windowactivate', '--sync', window.id], { timeoutMs: 3_000 })
    } catch {
      // No window manager: raise and focus directly.
      await run(XDOTOOL, ['windowraise', window.id, 'windowfocus', window.id])
    }
    await new Promise(resolve => setTimeout(resolve, 50))
  }

  async pointerPosition(): Promise<{ x: number; y: number }> {
    const vars = parseShellVars(await run(XDOTOOL, ['getmouselocation', '--shell']))
    return { x: vars.X ?? 0, y: vars.Y ?? 0 }
  }

  async mouseMove(x: number, y: number): Promise<void> {
    await run(XDOTOOL, ['mousemove', '--sync', String(x), String(y)])
  }

  async click(x: number, y: number, button: ComputerUseMouseButton, count: number): Promise<void> {
    await run(XDOTOOL, ['mousemove', '--sync', String(x), String(y), 'click', '--repeat', String(count), '--delay', '80', BUTTON[button]])
  }

  async drag(fromX: number, fromY: number, toX: number, toY: number): Promise<void> {
    await run(XDOTOOL, [
      'mousemove', '--sync', String(fromX), String(fromY), 'mousedown', '1', 'sleep', '0.1',
      'mousemove', '--sync', String(Math.round((fromX + toX) / 2)), String(Math.round((fromY + toY) / 2)), 'sleep', '0.05',
      'mousemove', '--sync', String(toX), String(toY), 'sleep', '0.1', 'mouseup', '1',
    ])
  }

  async scroll(x: number, y: number, direction: ComputerUseScrollDirection, amount: number): Promise<void> {
    await run(XDOTOOL, ['mousemove', '--sync', String(x), String(y), 'click', '--repeat', String(amount), '--delay', '30', SCROLL_BUTTON[direction]])
  }

  async typeText(text: string): Promise<void> {
    await run(XDOTOOL, ['type', '--delay', '12', '--', text], { timeoutMs: 60_000 })
  }

  async pressKey(combo: KeyCombo): Promise<void> {
    await run(XDOTOOL, ['key', '--', linuxKeysym(combo)])
  }

  async captureScreenFallback(): Promise<Buffer | null> {
    // ImageMagick's `import`, when installed.
    return runBuffer('import', ['-window', 'root', 'png:-'], 15_000).catch(() => null)
  }
}
