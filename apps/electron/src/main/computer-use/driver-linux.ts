/**
 * Linux computer use driver (X11): xdotool sends input through the XTest extension and
 * lists windows; xprop (optional) gives each window's WM_CLASS, the app's name.
 * Wayland sessions only expose XWayland apps to X11 tools, so the driver says so.
 */

import { readFile } from 'node:fs/promises'
import type { ComputerUseMouseButton, ComputerUseScrollDirection, ComputerUseWindow } from '@nexgile/shared/computer-use/types'
import { hasProgram, run, runBuffer, type ComputerUseDriver } from './driver'
import type { KeyCombo } from '@nexgile/shared/computer-use/keys'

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

export interface XTreeEntry {
  /** Front-to-back position of the top-level window (a window manager's frame) it is in. */
  position: number
  /** Absolute bounds of the window itself. */
  bounds: { x: number; y: number; width: number; height: number }
  /** Absolute bounds of that top-level window (with a window manager: the frame around it). */
  frame: { x: number; y: number; width: number; height: number }
}

/**
 * Every window in `xwininfo -root -tree` output, keyed by decimal id (xdotool's ids): its absolute
 * bounds, and the position and bounds of the top-level window it sits in. xwininfo prints the
 * root's children top first. Absolute positions come from here because `xdotool
 * getwindowgeometry` adds the frame offset twice under a reparenting window manager.
 */
export function parseXwininfoTree(output: string): Map<string, XTreeEntry> {
  const entries = new Map<string, XTreeEntry>()
  const lines = [...output.matchAll(/^( +)(0x[0-9a-fA-F]+)\b.*?\s(\d+)x(\d+)[+-]-?\d+[+-]-?\d+\s+([+-]-?\d+)([+-]-?\d+)\s*$/gm)]
  if (lines.length === 0) return entries
  const topIndent = Math.min(...lines.map(m => m[1]!.length))
  let position = -1
  let frame = { x: 0, y: 0, width: 0, height: 0 }
  for (const match of lines) {
    // "+-100" is a negative position.
    const signed = (text: string) => Number(text.replace(/^\+/, ''))
    const bounds = { x: signed(match[5]!), y: signed(match[6]!), width: Number(match[3]), height: Number(match[4]) }
    if (match[1]!.length === topIndent) {
      position++
      frame = bounds
    }
    if (position >= 0) entries.set(String(Number.parseInt(match[2]!, 16)), { position, bounds, frame })
  }
  return entries
}

/** Front-to-back position of every window from `xwininfo -root -tree` output (see parseXwininfoTree). */
export function parseXwininfoTreeOrder(output: string): Map<string, number> {
  return new Map([...parseXwininfoTree(output)].map(([id, entry]) => [id, entry.position]))
}

/** Absolute bounds from `xwininfo -id <id>` output. */
export function parseXwininfoWindow(output: string): { x: number; y: number; width: number; height: number } | null {
  const n = (re: RegExp) => {
    const m = re.exec(output)
    return m ? Number(m[1]) : Number.NaN
  }
  const rect = { x: n(/Absolute upper-left X:\s+(-?\d+)/), y: n(/Absolute upper-left Y:\s+(-?\d+)/), width: n(/Width:\s+(\d+)/), height: n(/Height:\s+(\d+)/) }
  return Object.values(rect).every(Number.isFinite) ? rect : null
}

/** Front-to-back position from `xprop -root _NET_CLIENT_LIST_STACKING` (listed bottom to top). */
export function parseClientListStacking(output: string): Map<string, number> {
  const order = new Map<string, number>()
  const hash = output.indexOf('#')
  if (hash < 0) return order
  const ids = [...output.slice(hash).matchAll(/0x[0-9a-fA-F]+/g)].map(m => String(Number.parseInt(m[0], 16)))
  ids.reverse().forEach((id, index) => order.set(id, index))
  return order
}

/** Sort `windows` front to back by `order`; unordered when any window has no position. */
export function stackWindows(windows: ComputerUseWindow[], order: Map<string, number> | null): { windows: ComputerUseWindow[]; ordered: boolean } {
  if (!order || windows.some(w => !order.has(w.id))) return { windows, ordered: false }
  return { windows: [...windows].sort((a, b) => order.get(a.id)! - order.get(b.id)!), ordered: true }
}

/**
 * Environment for xdotool: `type` needs a UTF-8 locale to type non-ASCII text ("Invalid
 * multi-byte sequence" otherwise), so a non-UTF-8 locale gets C.UTF-8.
 */
export function xdotoolEnv(env: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv | undefined {
  const locale = env.LC_ALL || env.LC_CTYPE || env.LANG || ''
  if (/utf-?8/i.test(locale)) return undefined
  return { ...env, LC_ALL: 'C.UTF-8' }
}

/** App name from `xprop -id <id> WM_CLASS` output: the class (second string), e.g. "Gedit". */
export function parseWmClass(output: string): string | null {
  const strings = [...output.matchAll(/"([^"]*)"/g)].map(m => m[1]!)
  return strings[1] || strings[0] || null
}

export class LinuxComputerUseDriver implements ComputerUseDriver {
  private hasXprop: Promise<boolean> | null = null

  async unavailableReason(_options?: { prompt?: boolean }): Promise<string | null> {
    if (!process.env.DISPLAY) {
      return 'Computer use on Linux needs an X11 display (DISPLAY is not set). Wayland-only sessions are not supported.'
    }
    if (!(await hasProgram(XDOTOOL, ['version']))) {
      return 'Computer use on Linux needs xdotool. Ask the user to install it (for example `sudo apt install xdotool`), then try again.'
    }
    // Without xprop every app is named by its process (all Electron apps would be "electron",
    // so an allowed app could not be told from another), and xwininfo gives exact window bounds
    if (!(await this.xprop())) {
      return 'Computer use on Linux needs xprop and xwininfo (the x11-utils package) to tell apps apart. Ask the user to install it (for example `sudo apt install x11-utils`), then try again.'
    }
    return null
  }

  private xprop(): Promise<boolean> {
    this.hasXprop ??= hasProgram('xprop', ['-version'])
    return this.hasXprop
  }

  private async describeWindow(id: string, focusedId: string | null, tree?: Map<string, XTreeEntry>): Promise<ComputerUseWindow | null> {
    const [title, pidText, geometry, wmClass] = await Promise.all([
      run(XDOTOOL, ['getwindowname', id]).catch(() => ''),
      run(XDOTOOL, ['getwindowpid', id]).catch(() => ''),
      this.windowBounds(id, tree),
      this.xprop().then(ok => (ok ? run('xprop', ['-id', id, 'WM_CLASS']).catch(() => '') : '')),
    ])
    if (!geometry || !(geometry.width >= MIN_WINDOW_SIZE && geometry.height >= MIN_WINDOW_SIZE)) return null
    const pid = Number(pidText.trim()) || undefined
    let app = parseWmClass(wmClass)
    if (!app && pid) app = (await readFile(`/proc/${pid}/comm`, 'utf8').catch(() => '')).trim() || null
    const name = title.trim()
    if (!app && !name) return null
    const frame = tree?.get(id)?.frame
    const framed = frame && (frame.width > geometry.width || frame.height > geometry.height) ? { frame: { ...frame } } : {}
    return {
      id,
      app: app || name,
      title: name,
      pid,
      bounds: geometry,
      ...framed,
      focused: id === focusedId,
    }
  }

  /** Absolute bounds: from the xwininfo tree, else `xwininfo -id`, else xdotool (off by the frame under a window manager). */
  private async windowBounds(id: string, tree?: Map<string, XTreeEntry>): Promise<{ x: number; y: number; width: number; height: number } | null> {
    const fromTree = tree?.get(id)?.bounds
    if (fromTree) return { ...fromTree }
    const info = await run('xwininfo', ['-id', id], { timeoutMs: 5_000 }).catch(() => '')
    const fromInfo = info ? parseXwininfoWindow(info) : null
    if (fromInfo) return fromInfo
    const g = parseShellVars(await run(XDOTOOL, ['getwindowgeometry', '--shell', id]).catch(() => ''))
    if (g.WIDTH === undefined || g.HEIGHT === undefined) return null
    return { x: g.X ?? 0, y: g.Y ?? 0, width: g.WIDTH, height: g.HEIGHT }
  }

  private async focusedWindowId(): Promise<string | null> {
    // getactivewindow needs a window manager (EWMH); getwindowfocus works without one.
    const active = await run(XDOTOOL, ['getactivewindow']).catch(() => run(XDOTOOL, ['getwindowfocus']).catch(() => ''))
    return active.trim() || null
  }

  /** The visible windows, with the X server's window tree (geometry and stacking) when xwininfo is installed. */
  private async snapshot(): Promise<{ windows: ComputerUseWindow[]; tree: Map<string, XTreeEntry> | null }> {
    const [idsText, treeText, focusedId] = await Promise.all([
      run(XDOTOOL, ['search', '--onlyvisible', '--name', '']).catch(() => ''),
      run('xwininfo', ['-root', '-tree'], { timeoutMs: 5_000 }).catch(() => ''),
      this.focusedWindowId(),
    ])
    const ids = idsText.split('\n').map(s => s.trim()).filter(Boolean).slice(0, 200)
    const tree = treeText ? parseXwininfoTree(treeText) : null
    const windows = await Promise.all(ids.map(id => this.describeWindow(id, focusedId, tree ?? undefined)))
    return { windows: windows.filter((w): w is ComputerUseWindow => w !== null), tree }
  }

  async listWindows(): Promise<ComputerUseWindow[]> {
    return (await this.snapshot()).windows
  }

  async listStackedWindows(): Promise<{ windows: ComputerUseWindow[]; ordered: boolean }> {
    const { windows, tree } = await this.snapshot()
    if (windows.length === 0) return { windows, ordered: true }
    // The X server's own stacking (works with and without a window manager), else the window manager's list.
    let stacked = stackWindows(windows, tree ? new Map([...tree].map(([id, entry]) => [id, entry.position])) : null)
    if (!stacked.ordered && (await this.xprop())) {
      const list = await run('xprop', ['-root', '_NET_CLIENT_LIST_STACKING']).catch(() => '')
      stacked = stackWindows(windows, list ? parseClientListStacking(list) : null)
    }
    return stacked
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
    await run(XDOTOOL, ['type', '--delay', '12', '--', text], { timeoutMs: 60_000, env: xdotoolEnv() })
  }

  async pressKey(combo: KeyCombo): Promise<void> {
    await run(XDOTOOL, ['key', '--', linuxKeysym(combo)], { env: xdotoolEnv() })
  }

  async captureScreenFallback(): Promise<Buffer | null> {
    // ImageMagick's `import`, when installed.
    return runBuffer('import', ['-window', 'root', 'png:-'], 15_000).catch(() => null)
  }
}
