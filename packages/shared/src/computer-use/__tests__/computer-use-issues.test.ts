/**
 * Computer use: the issues found testing on Windows Server 2025 (12 Nov 2026), one block per issue
 * number of that report. Platform code is faked; what is checked here is the shared logic each fix
 * relies on (the Windows helper itself is covered in apps/electron's driver tests).
 */
import { describe, expect, it } from 'bun:test'
import { mkdtempSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import {
  ComputerUseController,
  DEFAULT_COMPUTER_USE_SETTINGS,
  blocklistIncludes,
  decideAppAccess,
  createSessionAppGrants,
  maskWindowsInBitmap,
  resolveTargetWindow,
  runComputerUseTool,
  screenshotFileName,
  type ComputerUseCaptureOptions,
  type ComputerUseHost,
  type ComputerUsePermissionAnswer,
  type ComputerUsePermissionPrompt,
  type ComputerUseSettings,
  type ComputerUseTypeResult,
  type ComputerUseWindow,
} from '../index.ts'

const NOTEPAD: ComputerUseWindow = { id: '100', app: 'notepad', title: 'notes.txt - Notepad', pid: 10, bounds: { x: 100, y: 100, width: 600, height: 400 } }
const PAINT: ComputerUseWindow = { id: '200', app: 'mspaint', title: 'Untitled - Paint', pid: 20, bounds: { x: 0, y: 0, width: 1280, height: 800 }, focused: true }
const OWN: ComputerUseWindow = { id: '1', app: 'Nexgile Code', title: 'Nexgile Code', pid: 1, bounds: { x: 1000, y: 0, width: 280, height: 800 }, own: true }

class FakeHost implements ComputerUseHost {
  calls: string[] = []
  moveIndicators: Array<boolean | undefined> = []
  windows: ComputerUseWindow[] = [NOTEPAD, PAINT]
  /** Front to back; default: the listed windows, then OWN. */
  stack: ComputerUseWindow[] | null = null
  screen = { x: 0, y: 0, width: 1280, height: 800 }
  displays: Array<{ x: number; y: number; width: number; height: number }> | null = null
  active: ComputerUseWindow | null = PAINT
  pointer = { x: 819.2000122070312, y: 339.20001220703125 }
  /** What typeText answers (a platform that stops when the focus moves). */
  typeResult: ComputerUseTypeResult | void = undefined
  /** Milliseconds each input action takes (to see whether two run at once). */
  inputDelayMs = 0
  running = 0
  maxRunning = 0
  async unavailableReason() { return null }
  async listWindows() { return this.windows }
  async stackedWindows() { return { windows: this.stack ?? [...this.windows, OWN], ordered: true } }
  async activeWindow() { return this.active }
  async focusWindow(id: string) {
    this.calls.push(`focus ${id}`)
    this.active = [...this.windows, OWN].find(w => w.id === id) ?? this.active
  }
  async screenBounds() { return this.screen }
  async displayBounds() { return this.displays ?? [this.screen] }
  async captureScreen(options?: ComputerUseCaptureOptions) {
    return { png: Buffer.from('screen'), width: options?.size?.width ?? 1, height: options?.size?.height ?? 1, bounds: this.screen, hidden: [] }
  }
  async captureWindow(w: ComputerUseWindow, options?: ComputerUseCaptureOptions) {
    this.calls.push(`captureWindow ${w.id}`)
    return { png: Buffer.from('window'), width: options?.size?.width ?? 1, height: options?.size?.height ?? 1, bounds: w.bounds, hidden: [] }
  }
  async pointerPosition() { return this.pointer }
  private async act(what: string) {
    this.running++
    this.maxRunning = Math.max(this.maxRunning, this.running)
    this.calls.push(`${what} start`)
    if (this.inputDelayMs) await new Promise(resolve => setTimeout(resolve, this.inputDelayMs))
    this.calls.push(`${what} end`)
    this.running--
  }
  async mouseMove(x: number, y: number, options?: { indicate?: boolean }) {
    this.calls.push(`move ${x},${y}`)
    this.moveIndicators.push(options?.indicate)
  }
  async click(x: number, y: number) { await this.act(`click ${x},${y}`) }
  async drag(a: number, b: number, c: number, d: number) { await this.act(`drag ${a},${b}->${c},${d}`) }
  async scroll() { await this.act('scroll') }
  async typeText(text: string, options?: { windowId?: string }) {
    await this.act(`type ${text} @${options?.windowId ?? '-'}`)
    return this.typeResult
  }
  async pressKey(combo: string) { await this.act(`key ${combo}`) }
  userIdleSeconds() { return 10 }
}

function setup(overrides: Partial<ComputerUseSettings> = {}, answers: ComputerUsePermissionAnswer[] = []) {
  const host = new FakeHost()
  const settings: ComputerUseSettings = { ...DEFAULT_COMPUTER_USE_SETTINGS, enabled: true, ...overrides }
  const prompts: ComputerUsePermissionPrompt[] = []
  const controller = new ComputerUseController({
    host,
    getSettings: () => settings,
    requestPermission: async (prompt) => {
      prompts.push(prompt)
      return answers.shift() ?? 'deny'
    },
    rememberAllowedApp: () => {},
    sleep: async () => {},
    maxIdleWaitMs: 1000,
  })
  return { host, settings, prompts, controller }
}

const inputCalls = (host: FakeHost) => host.calls.filter(c => !c.startsWith('focus') && !c.startsWith('move') && !c.startsWith('captureWindow'))

describe('#1 dialogs, menus and the taskbar are checked like app windows', () => {
  it('a dialog of a blocked app is blacked out with its app', () => {
    const dialog: ComputerUseWindow = { id: '101', app: 'notepad', title: 'Open', pid: 10, bounds: { x: 0, y: 0, width: 2, height: 2 }, ownerId: '100' }
    const bitmap = new Uint8Array(4 * 4 * 4).fill(200)
    const hidden = maskWindowsInBitmap(bitmap, 4, 4, { x: 0, y: 0, width: 4, height: 4 }, { windows: [dialog], ordered: true }, w => w.app === 'notepad')
    expect(hidden.map(w => w.id)).toEqual(['101'])
    expect(bitmap[0]).toBe(0)
  })

  it('a click on a blocked app\'s dialog is refused, not asked for the window behind it', async () => {
    const { host, controller, prompts } = setup({ mode: 'full', blockedApps: ['notepad'] })
    const dialog: ComputerUseWindow = { id: '101', app: 'notepad', title: 'Open', pid: 10, bounds: { x: 300, y: 300, width: 300, height: 200 }, ownerId: '100' }
    host.stack = [dialog, PAINT]
    await expect(controller.execute({ action: 'click', x: 350, y: 350 })).rejects.toThrow(/blocklist/)
    expect(prompts).toHaveLength(0)
    expect(inputCalls(host)).toEqual([])
  })

  it('a click on the taskbar asks for permission first', async () => {
    const { host, controller, prompts } = setup({ mode: 'full', allowedApps: ['mspaint'] }, ['deny'])
    const taskbar: ComputerUseWindow = { id: '300', app: 'Windows taskbar', title: '', pid: 30, bounds: { x: 0, y: 752, width: 1280, height: 48 }, popup: true }
    host.stack = [taskbar, PAINT]
    await expect(controller.execute({ action: 'click', x: 20, y: 790 })).rejects.toThrow(/denied/)
    expect(prompts.map(p => p.app)).toEqual(['Windows taskbar'])
    expect(inputCalls(host)).toEqual([])
  })

  it('pop-ups are never targets and are not listed as apps', async () => {
    const menu: ComputerUseWindow = { id: '400', app: 'explorer', title: '', pid: 40, bounds: { x: 0, y: 0, width: 50, height: 50 }, popup: true }
    expect(resolveTargetWindow([menu], { app: 'explorer' })).toBeNull()
    const { host, controller } = setup()
    host.windows = [NOTEPAD, menu]
    const listed = await controller.execute({ action: 'list_apps' })
    expect(listed.text).not.toContain('explorer')
  })
})

describe('#2 an app waiting for its dialog: the agent is told, nothing is reported as done', () => {
  it('lists the dialog with its owner, and refuses input to the disabled main window naming the dialog', async () => {
    const { host, controller } = setup({ allowedApps: ['notepad'] })
    const main = { ...NOTEPAD, disabled: true }
    const dialog: ComputerUseWindow = { id: '101', app: 'notepad', title: 'Open', pid: 10, bounds: { x: 200, y: 150, width: 400, height: 300 }, ownerId: '100' }
    host.windows = [dialog, main, PAINT]
    const listed = await controller.execute({ action: 'list_apps' })
    expect(listed.text).toContain('window 101 (dialog of window 100)')
    expect(listed.text).toContain('window 100 (waiting for its dialog)')
    await expect(controller.execute({ action: 'type', app: 'notepad', window: '100', text: 'hello' })).rejects.toThrow(/waiting for its dialog "Open" \(window 101\)/)
    expect(inputCalls(host)).toEqual([])
    // The dialog itself takes the input.
    await controller.execute({ action: 'type', app: 'notepad', window: '101', text: 'hello' })
    expect(inputCalls(host)).toEqual(['type hello @101 start', 'type hello @101 end'])
  })
})

describe('#3 typing stops when another window takes the focus, and says so', () => {
  it('passes the target window to the host and reports a partial result as an error', async () => {
    const { host, controller } = setup({ allowedApps: ['notepad'] })
    host.typeResult = { typed: 393, interruptedBy: 'mspaint "Untitled - Paint"' }
    const text = 'x'.repeat(1500)
    await expect(controller.execute({ action: 'type', app: 'notepad', text })).rejects.toThrow(
      'Typed only 393 of 1500 characters in notepad, then stopped: mspaint "Untitled - Paint" took the keyboard focus.')
    expect(inputCalls(host)[0]).toBe(`type ${text} @100 start`)
  })

  it('a different window of the same app holding the focus stops typing before it starts', async () => {
    const { host, controller } = setup({ allowedApps: ['notepad'] })
    const second = { ...NOTEPAD, id: '102', title: 'other.txt - Notepad', bounds: { ...NOTEPAD.bounds, width: 100 } }
    host.windows = [NOTEPAD, second, PAINT]
    host.focusWindow = async (id: string) => { host.calls.push(`focus ${id}`); host.active = second }
    await expect(controller.execute({ action: 'type', app: 'notepad', window: '100', text: 'hi' })).rejects.toThrow(/its window 102 .* has the keyboard focus/)
    expect(inputCalls(host)).toEqual([])
  })
})

describe('#4 actions of one session run one after another', () => {
  it('two type actions started together do not overlap', async () => {
    const { host, controller } = setup({ allowedApps: ['notepad'] })
    host.inputDelayMs = 30
    await Promise.all([
      controller.execute({ action: 'type', app: 'notepad', text: 'AAAA' }),
      controller.execute({ action: 'type', app: 'notepad', text: 'BBBB' }),
    ])
    expect(host.maxRunning).toBe(1)
    expect(inputCalls(host)).toEqual(['type AAAA @100 start', 'type AAAA @100 end', 'type BBBB @100 start', 'type BBBB @100 end'])
  })

  it('a failed action does not stop the next one', async () => {
    const { host, controller } = setup({ allowedApps: ['notepad'] })
    const first = controller.execute({ action: 'type', app: 'nope', text: 'A' })
    const second = controller.execute({ action: 'type', app: 'notepad', text: 'B' })
    await expect(first).rejects.toThrow(/No open window/)
    await second
    expect(inputCalls(host)).toEqual(['type B @100 start', 'type B @100 end'])
  })
})

describe('#6 a minimized or closed window is never swapped for another', () => {
  it('a window id that has closed is an error, not another window of the app', async () => {
    const { host, controller } = setup({ allowedApps: ['notepad'] })
    await expect(controller.execute({ action: 'type', app: 'notepad', window: '999', text: 'hi' })).rejects.toThrow('Window 999 is no longer open')
    expect(inputCalls(host)).toEqual([])
  })

  it('"notepad" does not find "notepad++"', () => {
    const plus: ComputerUseWindow = { ...NOTEPAD, id: '500', app: 'notepad++', title: 'new 1 - Notepad++' }
    expect(resolveTargetWindow([plus], { app: 'notepad' })).toBeNull()
  })

  it('a minimized window is refused with a clear message', async () => {
    const { host, controller } = setup({ allowedApps: ['notepad'] })
    host.windows = [{ ...NOTEPAD, minimized: true }, PAINT]
    await expect(controller.execute({ action: 'type', app: 'notepad', text: 'hi' })).rejects.toThrow(/is minimized/)
    await expect(controller.execute({ action: 'screenshot', app: 'notepad' })).rejects.toThrow(/is minimized/)
    expect(inputCalls(host)).toEqual([])
    expect(host.calls).not.toContain('captureWindow 100')
  })

  it('an app\'s minimized window is used only when it has no other, and another shown window is preferred', () => {
    const minimized = { ...NOTEPAD, id: '600', minimized: true, bounds: { x: -32000, y: -32000, width: 160, height: 28 } }
    const shown = { ...NOTEPAD, id: '601', bounds: { ...NOTEPAD.bounds, width: 10, height: 10 } }
    expect(resolveTargetWindow([minimized, shown], { app: 'notepad' })?.id).toBe('601')
    expect(resolveTargetWindow([minimized], { app: 'notepad' })?.id).toBe('600')
  })
})

describe('#7 the blocklist also matches program and product names', () => {
  const blocked = DEFAULT_COMPUTER_USE_SETTINGS.blockedApps
  it('MetaTrader 5 (terminal64) and Trader Workstation (tws) are blocked by default', () => {
    expect(blocklistIncludes(blocked, ['terminal64'])).toBe(true)
    expect(blocklistIncludes(blocked, ['tws'])).toBe(true)
    expect(blocklistIncludes(blocked, ['someapp', 'MetaTrader 5'])).toBe(true)
    expect(decideAppAccess('terminal64', DEFAULT_COMPUTER_USE_SETTINGS, createSessionAppGrants())).toBe('blocked')
  })

  it('does not block unrelated apps', () => {
    expect(blocklistIncludes(blocked, ['notepad', 'Microsoft® Windows® Operating System'])).toBe(false)
    expect(blocklistIncludes(blocked, ['WindowsTerminal'])).toBe(false)
    expect(blocklistIncludes(blocked, ['terminal'])).toBe(false)
  })

  it('removing the entry in Settings unblocks its program names too', () => {
    expect(blocklistIncludes(blocked.filter(b => b !== 'MetaTrader'), ['terminal64'])).toBe(false)
  })

  it('a window whose product name is blocked is refused and blacked out', async () => {
    const { host, controller } = setup({ allowedApps: ['strangename'] })
    host.windows = [{ ...NOTEPAD, app: 'strangename', product: 'MetaTrader 5' }, PAINT]
    const listed = await controller.execute({ action: 'list_apps' })
    expect(listed.text).toContain('strangename [blocked: never use]')
    await expect(controller.execute({ action: 'type', app: 'strangename', text: 'x' })).rejects.toThrow(/blocklist/)
  })
})

describe('#8 Stop or an unanswered card is not a denial', () => {
  it('"dismissed" fails this action and asks again next time', async () => {
    const { controller, prompts } = setup({}, ['dismissed', 'once'])
    await expect(controller.execute({ action: 'type', app: 'notepad', text: 'x' })).rejects.toThrow(/was not answered/)
    await controller.execute({ action: 'type', app: 'notepad', text: 'x' })
    expect(prompts).toHaveLength(2)
  })

  it('a real "deny" is still remembered', async () => {
    const { controller, prompts } = setup({}, ['deny'])
    await expect(controller.execute({ action: 'type', app: 'notepad', text: 'x' })).rejects.toThrow(/denied/)
    await expect(controller.execute({ action: 'type', app: 'notepad', text: 'x' })).rejects.toThrow(/denied access to "notepad" for this session/)
    expect(prompts).toHaveLength(1)
  })
})

describe('#14 a point in the off-screen part of a window is refused', () => {
  it('refuses instead of letting the click land at the screen edge', async () => {
    const { host, controller } = setup({ allowedApps: ['notepad'] })
    host.windows = [{ ...NOTEPAD, bounds: { x: -200, y: 100, width: 600, height: 400 } }, PAINT]
    await expect(controller.execute({ action: 'click', app: 'notepad', x: 54, y: 59 })).rejects.toThrow(/off the screen/)
    expect(inputCalls(host)).toEqual([])
    await controller.execute({ action: 'click', app: 'notepad', x: 300, y: 59 })
    expect(inputCalls(host)).toEqual(['click 100,159 start', 'click 100,159 end'])
  })

  it('a point on a second display is fine', async () => {
    const { host, controller } = setup({ allowedApps: ['notepad'] })
    host.displays = [host.screen, { x: -1920, y: 0, width: 1920, height: 1080 }]
    host.windows = [{ ...NOTEPAD, bounds: { x: -200, y: 100, width: 600, height: 400 } }, PAINT]
    await controller.execute({ action: 'click', app: 'notepad', x: 54, y: 59 })
    expect(inputCalls(host)).toEqual(['click -146,159 start', 'click -146,159 end'])
  })
})

describe('#15 every screenshot gets a file of its own', () => {
  it('names never repeat, so more than 100 screenshots are all saved', async () => {
    const now = new Date('2026-11-12T12:00:00Z')
    const names = new Set(Array.from({ length: 150 }, () => screenshotFileName(now)))
    expect(names.size).toBe(150)
    const sessionPath = mkdtempSync(join(tmpdir(), 'cu-shots-'))
    const fns = { execute: async () => ({ text: 'ok', image: { data: Buffer.from('png').toString('base64'), mimeType: 'image/png' as const, width: 1, height: 1 } }) }
    for (let i = 0; i < 110; i++) {
      const out = await runComputerUseTool({ input: { action: 'screenshot' }, fns, sessionPath })
      expect(out.text).toContain('image-preview')
    }
    expect(readdirSync(join(sessionPath, 'downloads')).filter(f => f.startsWith('computer-use-screenshot')).length).toBe(110)
  })
})

describe('#16 removing an app from "Always allowed" applies to open sessions', () => {
  it('revokeAppGrants makes the session ask again', async () => {
    const { controller, prompts, settings } = setup({}, ['always', 'once'])
    await controller.execute({ action: 'type', app: 'notepad', text: 'x' })
    expect(prompts).toHaveLength(1)
    settings.allowedApps = [] // what "Always allow" saved is removed in Settings
    controller.revokeAppGrants(['Notepad'])
    await controller.execute({ action: 'type', app: 'notepad', text: 'x' })
    expect(prompts).toHaveLength(2)
  })
})

describe('#19 windows in front of a blacked-out window stay visible', () => {
  const area = { x: 0, y: 0, width: 4, height: 1 }
  const blocked: ComputerUseWindow = { id: 'b', app: 'notepad', title: '', bounds: { x: 0, y: 0, width: 4, height: 1 } }
  it('an opaque menu in front is put back; a pop-up that may be transparent is not', () => {
    const menu: ComputerUseWindow = { id: 'm', app: 'explorer', title: '', bounds: { x: 0, y: 0, width: 2, height: 1 }, popup: true }
    let bitmap = new Uint8Array(16).fill(200)
    maskWindowsInBitmap(bitmap, 4, 1, area, { windows: [menu, blocked], ordered: true }, w => w.id === 'b')
    expect([...bitmap.slice(0, 4)]).toEqual([200, 200, 200, 200])
    expect([...bitmap.slice(8, 12)]).toEqual([0, 0, 0, 255])
    bitmap = new Uint8Array(16).fill(200)
    maskWindowsInBitmap(bitmap, 4, 1, area, { windows: [{ ...menu, seeThrough: true }, blocked], ordered: true }, w => w.id === 'b')
    expect([...bitmap.slice(0, 4)]).toEqual([0, 0, 0, 255])
  })
})

describe('#21 "move" leaves the pointer where it was sent', () => {
  it('background mode gives the pointer back after a click, not after a move', async () => {
    const { host, controller } = setup({ allowedApps: ['notepad'] })
    host.pointer = { x: 5, y: 6 }
    await controller.execute({ action: 'move', app: 'notepad', x: 10, y: 10 })
    expect(host.calls.filter(c => c.startsWith('move'))).toEqual(['move 110,110'])
    host.calls = []
    await controller.execute({ action: 'click', app: 'notepad', x: 10, y: 10 })
    expect(host.calls.filter(c => c.startsWith('move'))).toEqual(['move 5,6'])
    expect(host.moveIndicators).toEqual([undefined, false])
  })
})

describe('#22 the pointer position is in whole pixels', () => {
  it('rounds a scaled position', async () => {
    const { controller } = setup()
    const result = await controller.execute({ action: 'cursor_position' })
    expect(result.text).toBe('Pointer at screen (819,339).')
  })
})
