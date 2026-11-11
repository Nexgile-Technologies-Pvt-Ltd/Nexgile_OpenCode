/**
 * Computer use (issue #73, rows CW-47..CW-50): app policy, the controller's modes and per-app
 * prompts against a fake desktop host, the tool adapter, tool visibility and Explore mode.
 */
import { describe, expect, it } from 'bun:test'
import { mkdtempSync, existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { pathToFileURL } from 'node:url'
import { getSessionToolDefs } from '@nexgile/session-tools-core'
import {
  ComputerUseController,
  DEFAULT_COMPUTER_USE_SETTINGS,
  ENTIRE_SCREEN_APP,
  appListIncludes,
  createSessionAppGrants,
  decideAppAccess,
  extractComputerUseScreenshotPath,
  isComputerUseToolName,
  normalizeAppName,
  normalizeComputerUseSettings,
  parseComputerUseRequest,
  resolveTargetWindow,
  runComputerUseTool,
  type ComputerUseHost,
  type ComputerUsePermissionAnswer,
  type ComputerUsePermissionPrompt,
  type ComputerUseSettings,
  type ComputerUseWindow,
} from '../index.ts'
import { shouldAllowToolInMode } from '../../agent/mode-manager.ts'

const TARGET: ComputerUseWindow = { id: '42', app: 'TextEdit', title: 'Notes', pid: 100, bounds: { x: 100, y: 50, width: 400, height: 300 } }
const OTHER: ComputerUseWindow = { id: '7', app: 'Terminal', title: 'zsh', pid: 200, bounds: { x: 0, y: 0, width: 800, height: 600 }, focused: true }
const BLOCKED: ComputerUseWindow = { id: '9', app: '1Password', title: 'Vault', pid: 300, bounds: { x: 0, y: 0, width: 500, height: 500 } }

class FakeHost implements ComputerUseHost {
  calls: string[] = []
  idle = 10
  pointer = { x: 5, y: 6 }
  windows = [TARGET, OTHER, BLOCKED]
  active: ComputerUseWindow | null = OTHER
  async unavailableReason() { return null }
  async listWindows() { return this.windows }
  async activeWindow() { return this.active }
  async focusWindow(id: string) { this.calls.push(`focus ${id}`) }
  async captureScreen() { this.calls.push('captureScreen'); return { png: Buffer.from('screen'), width: 1280, height: 800, bounds: { x: 0, y: 0, width: 1280, height: 800 } } }
  async captureWindow(w: ComputerUseWindow) { this.calls.push(`captureWindow ${w.id}`); return { png: Buffer.from('window'), width: w.bounds.width, height: w.bounds.height, bounds: w.bounds } }
  async pointerPosition() { return this.pointer }
  async mouseMove(x: number, y: number) { this.calls.push(`move ${x},${y}`) }
  async click(x: number, y: number, o?: { button?: string; count?: number }) { this.calls.push(`click ${x},${y} ${o?.button} x${o?.count}`) }
  async drag(a: number, b: number, c: number, d: number) { this.calls.push(`drag ${a},${b}->${c},${d}`) }
  async scroll(x: number, y: number, dir: string, n: number) { this.calls.push(`scroll ${x},${y} ${dir} ${n}`) }
  async typeText(text: string) { this.calls.push(`type ${text}`) }
  async pressKey(combo: string) { this.calls.push(`key ${combo}`) }
  userIdleSeconds() { return this.idle }
}

function setup(overrides: Partial<ComputerUseSettings> = {}, answers: ComputerUsePermissionAnswer[] = []) {
  const host = new FakeHost()
  const settings: ComputerUseSettings = { ...DEFAULT_COMPUTER_USE_SETTINGS, enabled: true, ...overrides }
  const prompts: ComputerUsePermissionPrompt[] = []
  const remembered: string[] = []
  const controller = new ComputerUseController({
    host,
    getSettings: () => settings,
    requestPermission: async (prompt) => {
      prompts.push(prompt)
      return answers.shift() ?? 'deny'
    },
    rememberAllowedApp: (app) => { remembered.push(app) },
    sleep: async () => {},
    maxIdleWaitMs: 1000,
  })
  return { host, settings, prompts, remembered, controller }
}

describe('app policy', () => {
  it('matches app names case-insensitively, ignoring .app/.exe', () => {
    expect(normalizeAppName(' Visual_Studio-Code.app ')).toBe('visual studio code')
    expect(appListIncludes(['Code'], 'code.exe')).toBe(true)
    expect(appListIncludes(['Code'], 'Xcode')).toBe(false)
  })

  it('blocklist beats session and saved grants (CW-49)', () => {
    const grants = createSessionAppGrants()
    grants.allowed.add('1password')
    const settings = { ...DEFAULT_COMPUTER_USE_SETTINGS, allowedApps: ['1Password'] }
    expect(decideAppAccess('1Password', settings, grants)).toBe('blocked')
    expect(decideAppAccess('TextEdit', settings, grants)).toBe('ask')
    grants.denied.add('textedit')
    expect(decideAppAccess('TextEdit', settings, grants)).toBe('denied')
  })

  it('finds the target window by id, name, prefix or title', () => {
    expect(resolveTargetWindow([TARGET, OTHER], { window: '7' })?.id).toBe('7')
    expect(resolveTargetWindow([TARGET, OTHER], { app: 'textedit' })?.id).toBe('42')
    expect(resolveTargetWindow([TARGET, OTHER], { app: 'Term' })?.id).toBe('7')
    expect(resolveTargetWindow([TARGET, OTHER], { app: 'notes' })?.id).toBe('42')
    expect(resolveTargetWindow([TARGET, OTHER], { app: 'Nope' })).toBeNull()
  })

  it('settings default to off, background mode and the sensitive-app blocklist', () => {
    const s = normalizeComputerUseSettings(undefined)
    expect(s.enabled).toBe(false)
    expect(s.mode).toBe('background')
    expect(s.blockedApps).toContain('1Password')
    expect(s.blockedApps).toContain('Coinbase')
    const custom = normalizeComputerUseSettings({ enabled: true, mode: 'full', blockedApps: ['A', 'a', 'B'], allowedApps: [1 as unknown as string] })
    expect(custom).toEqual({ enabled: true, mode: 'full', blockedApps: ['A', 'B'], allowedApps: [] })
  })
})

describe('ComputerUseController', () => {
  it('refuses everything while computer use is off', async () => {
    const { controller } = setup({ enabled: false })
    await expect(controller.execute({ action: 'list_apps' })).rejects.toThrow(/turned off/)
  })

  it('lists apps with their status and marks blocked ones without window details', async () => {
    const { controller } = setup({ allowedApps: ['Terminal'] })
    const { text } = await controller.execute({ action: 'list_apps' })
    expect(text).toContain('- TextEdit [asks the user first]')
    expect(text).toContain('window 42: "Notes" 400x300 at (100,50)')
    expect(text).toContain('- Terminal [allowed]')
    expect(text).toContain('- 1Password [blocked: never use]')
    expect(text).not.toContain('Vault')
  })

  it('asks once per app; "Allow" lasts for the session (CW-49)', async () => {
    const { controller, prompts, host, remembered } = setup({}, ['once'])
    const shot = await controller.execute({ action: 'screenshot', app: 'TextEdit' })
    expect(shot.image?.width).toBe(400)
    expect(shot.text).toContain('relative to this image')
    await controller.execute({ action: 'screenshot', app: 'TextEdit' })
    expect(prompts).toHaveLength(1)
    expect(prompts[0]!.app).toBe('TextEdit')
    expect(remembered).toEqual([])
    expect(host.calls.filter(c => c.startsWith('captureWindow'))).toHaveLength(2)
  })

  it('"Always allow" saves the app; "Deny" blocks it for the session', async () => {
    const always = setup({}, ['always'])
    await always.controller.execute({ action: 'screenshot', app: 'TextEdit' })
    expect(always.remembered).toEqual(['TextEdit'])

    const deny = setup({}, ['deny'])
    await expect(deny.controller.execute({ action: 'click', app: 'TextEdit', x: 1, y: 1 })).rejects.toThrow(/denied/)
    await expect(deny.controller.execute({ action: 'click', app: 'TextEdit', x: 1, y: 1 })).rejects.toThrow(/denied/)
    expect(deny.prompts).toHaveLength(1)
    expect(deny.host.calls.some(c => c.startsWith('click'))).toBe(false)
  })

  it('blocked apps fail without a prompt (CW-49)', async () => {
    const { controller, prompts } = setup()
    await expect(controller.execute({ action: 'screenshot', app: '1Password' })).rejects.toThrow(/blocklist/)
    // Refused by name even when the app has no open window.
    await expect(controller.execute({ action: 'click', app: 'Bitwarden', x: 1, y: 1 })).rejects.toThrow(/blocklist/)
    expect(prompts).toHaveLength(0)
  })

  it('background mode: window-relative input, waits for the user, gives focus and pointer back (CW-48)', async () => {
    const { controller, host } = setup({ allowedApps: ['TextEdit'] })
    let checks = 0
    host.userIdleSeconds = () => (++checks < 3 ? 0 : 10)
    const result = await controller.execute({ action: 'click', app: 'TextEdit', x: 10, y: 20 })
    expect(checks).toBe(3)
    expect(host.calls).toEqual(['focus 42', 'click 110,70 left x1', 'focus 7', 'move 5,6'])
    expect(result.text).toContain('Click at (10,20) in TextEdit')
  })

  it('background mode: gives up when the user keeps typing', async () => {
    const { controller, host } = setup({ allowedApps: ['TextEdit'] })
    host.userIdleSeconds = () => 0
    await expect(controller.execute({ action: 'type', app: 'TextEdit', text: 'hi' })).rejects.toThrow(/using the keyboard/)
    expect(host.calls).toEqual([])
  })

  it('background mode: every input names its app; the entire screen needs a once-per-session OK', async () => {
    const { controller, prompts, host } = setup({}, ['once'])
    await expect(controller.execute({ action: 'click', x: 1, y: 1 })).rejects.toThrow(/names its app/)
    await controller.execute({ action: 'screenshot' })
    await controller.execute({ action: 'screenshot' })
    expect(prompts.map(p => p.app)).toEqual([ENTIRE_SCREEN_APP])
    expect(host.calls).toEqual(['captureScreen', 'captureScreen'])
  })

  it('rejects coordinates outside the window', async () => {
    const { controller } = setup({ allowedApps: ['TextEdit'] })
    await expect(controller.execute({ action: 'click', app: 'TextEdit', x: 400, y: 10 })).rejects.toThrow(/outside/)
  })

  it('full control: screen coordinates checked against the frontmost app, no give-back (CW-48)', async () => {
    const { controller, host, prompts } = setup({ mode: 'full', allowedApps: ['Terminal'] })
    await controller.execute({ action: 'screenshot' })
    await controller.execute({ action: 'drag', x: 1, y: 2, to_x: 30, to_y: 40 })
    await controller.execute({ action: 'key', keys: 'ctrl+c' })
    expect(prompts).toHaveLength(0)
    expect(host.calls).toEqual(['captureScreen', 'drag 1,2->30,40', 'key ctrl+c'])

    host.active = { ...BLOCKED, focused: true }
    await expect(controller.execute({ action: 'type', text: 'x' })).rejects.toThrow(/blocklist/)
    host.active = { ...OTHER, own: true }
    await expect(controller.execute({ action: 'type', text: 'x' })).rejects.toThrow(/Nexgile Code window is in front/)
  })

  it('full control: focus brings the window forward', async () => {
    const { controller, host } = setup({ mode: 'full', allowedApps: ['TextEdit'] })
    await controller.execute({ action: 'focus', app: 'TextEdit' })
    expect(host.calls).toEqual(['focus 42'])
  })

  it('validates action arguments before acting', async () => {
    const { controller, host } = setup({ allowedApps: ['TextEdit'] })
    await expect(controller.execute({ action: 'type', app: 'TextEdit' })).rejects.toThrow(/needs `text`/)
    await expect(controller.execute({ action: 'click', app: 'TextEdit' })).rejects.toThrow(/"x" is required/)
    expect(host.calls).toEqual([])
  })
})

describe('computer_use tool adapter', () => {
  it('parses requests and rejects unknown actions', () => {
    expect(parseComputerUseRequest({ action: 'scroll', app: ' Mail ', direction: 'up', amount: 2, x: 1, y: 2 }))
      .toMatchObject({ action: 'scroll', app: 'Mail', direction: 'up', amount: 2 })
    expect(() => parseComputerUseRequest({ action: 'explode' })).toThrow(/must be one of/)
  })

  it('saves screenshots to the session folder and links them for the transcript (CW-49)', async () => {
    const sessionPath = mkdtempSync(join(tmpdir(), 'cu-session-'))
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47])
    const output = await runComputerUseTool({
      input: { action: 'screenshot', app: 'TextEdit' },
      fns: { execute: async () => ({ text: 'Screenshot of TextEdit', image: { data: png.toString('base64'), mimeType: 'image/png', width: 1, height: 1 } }) },
      sessionPath,
    })
    expect(output.isError).toBe(false)
    expect(output.image?.mimeType).toBe('image/png')
    const saved = extractComputerUseScreenshotPath(output.text)
    expect(saved).not.toBeNull()
    expect(saved!.startsWith(join(sessionPath, 'downloads'))).toBe(true)
    expect(existsSync(saved!)).toBe(true)
    expect(readFileSync(saved!)).toEqual(png)
  })

  it('turns failures into error results', async () => {
    const missing = await runComputerUseTool({ input: { action: 'list_apps' }, fns: undefined, sessionPath: tmpdir() })
    expect(missing.isError).toBe(true)
    const failing = await runComputerUseTool({
      input: { action: 'list_apps' },
      fns: { execute: async () => { throw new Error('boom') } },
      sessionPath: tmpdir(),
    })
    expect(failing).toEqual({ text: 'boom', isError: true })
  })

  it('recognises the tool name with or without a namespace', () => {
    expect(isComputerUseToolName('computer_use')).toBe(true)
    expect(isComputerUseToolName('mcp__session__computer_use')).toBe(true)
    expect(isComputerUseToolName('computer_user')).toBe(false)
  })
})

describe('order of preference and visibility (CW-50)', () => {
  it('computer_use is offered only when turned on, and its description puts it last', () => {
    expect(getSessionToolDefs().some(d => d.name === 'computer_use')).toBe(false)
    const def = getSessionToolDefs({ includeComputerUse: true }).find(d => d.name === 'computer_use')
    expect(def).toBeDefined()
    const order = ['Connectors first', 'Then the browser', 'Then the screen'].map(s => def!.description.indexOf(s))
    expect(order.every(i => i >= 0)).toBe(true)
    expect(order).toEqual([...order].sort((a, b) => a - b))
    // Coding sessions never get it.
    expect(getSessionToolDefs({ includeComputerUse: true, profile: 'coding' }).some(d => d.name === 'computer_use')).toBe(false)
  })

  it('Explore mode allows looking but not input', () => {
    for (const name of ['computer_use', 'mcp__session__computer_use']) {
      expect(shouldAllowToolInMode(name, { action: 'screenshot' }, 'safe').allowed).toBe(true)
      expect(shouldAllowToolInMode(name, { action: 'list_apps' }, 'safe').allowed).toBe(true)
      expect(shouldAllowToolInMode(name, { action: 'click', x: 1, y: 1 }, 'safe').allowed).toBe(false)
      expect(shouldAllowToolInMode(name, { action: 'click', x: 1, y: 1 }, 'allow-all').allowed).toBe(true)
    }
  })

  it('the system prompt carries the order of preference only while computer use is on', () => {
    const configDir = mkdtempSync(join(tmpdir(), 'cu-config-'))
    const systemModule = pathToFileURL(join(import.meta.dir, '..', '..', 'prompts', 'system.ts')).href
    const CONFIG_DEFAULTS = join(import.meta.dir, '..', '..', '..', '..', '..', 'apps', 'electron', 'resources', 'config-defaults.json')
    const settingsModule = pathToFileURL(join(import.meta.dir, '..', 'settings.ts')).href
    const run = Bun.spawnSync([
      process.execPath,
      '--eval',
      `import { readFileSync, writeFileSync } from 'fs'
       import { getSystemPrompt } from '${systemModule}'
       import { setComputerUseSettings, getComputerUseSettings } from '${settingsModule}'
       writeFileSync(${JSON.stringify(join(configDir, 'config.json'))}, JSON.stringify({ workspaces: [], activeWorkspaceId: null, activeSessionId: null }))
       writeFileSync(${JSON.stringify(join(configDir, 'config-defaults.json'))}, readFileSync(${JSON.stringify(CONFIG_DEFAULTS)}, 'utf8'))
       const off = getSystemPrompt()
       setComputerUseSettings({ enabled: true })
       const on = getSystemPrompt()
       console.log(JSON.stringify({ off: off.includes('## Computer Use'), on: on.includes('## Computer Use'), order: on.includes('**Connectors (sources) first.**'), saved: getComputerUseSettings().enabled }))`,
    ], { env: { ...process.env, NEXGILE_CONFIG_DIR: configDir }, stdout: 'pipe', stderr: 'pipe' })
    if (run.exitCode !== 0) throw new Error(run.stderr.toString())
    const lines = run.stdout.toString().trim().split('\n')
    expect(JSON.parse(lines[lines.length - 1]!)).toEqual({ off: false, on: true, order: true, saved: true })
  })
})
