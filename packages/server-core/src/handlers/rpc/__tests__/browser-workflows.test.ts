/**
 * RUN-18 step 6: Record workflow and Record test's handlers in server-core, with the host's recorder,
 * pages and chat folders injected (the desktop gives one recorder and a tab's WebContents; the runner
 * one recorder per member and a Playwright page).
 *
 * - START asks the host for the page (its error, such as a member who may not control that browser,
 *   is thrown and nothing records) and records it with the caller's recorder; STOP and STATUS use the
 *   same recorder, so two members' recordings never mix.
 * - SAVE writes the skill into the caller's workspace; SAVE_TEST the journey into the chat's folder.
 *
 * `@nexgile/shared/config` resolves CONFIG_DIR at import, so each case runs in a subprocess with its
 * own config dir (as `browser-settings.test.ts` next to this one does).
 */

import { describe, expect, it } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { pathToFileURL } from 'node:url'
import { createProject } from '@nexgile/shared/projects'
import { projectBrowserDockId } from '@nexgile/shared/projects/browser-dock'
import { HANDLED_CHANNELS, isUnderFolder } from '../browser-workflows'

const HANDLERS = pathToFileURL(join(import.meta.dir, '..', 'browser-workflows.ts')).href
const RECORDER = pathToFileURL(join(import.meta.dir, '..', '..', '..', 'browser', 'workflow-recorder', 'index.ts')).href

interface Setup {
  configDir: string
  workspaceRoot: string
  folder: string
}

function setup(): Setup {
  const configDir = mkdtempSync(join(tmpdir(), 'nexgile-browser-workflows-rpc-'))
  const workspaceRoot = join(configDir, 'workspaces', 'w1')
  const folder = mkdtempSync(join(tmpdir(), 'nexgile-browser-workflows-chat-'))
  mkdirSync(workspaceRoot, { recursive: true })
  writeFileSync(join(workspaceRoot, 'config.json'), JSON.stringify({ id: 'w1', name: 'W', slug: 'w', createdAt: 1, updatedAt: 1 }))
  writeFileSync(join(configDir, 'config.json'), JSON.stringify({
    workspaces: [{ id: 'w1', name: 'W', rootPath: workspaceRoot, createdAt: 1 }],
    activeWorkspaceId: 'w1',
    activeSessionId: null,
  }))
  return { configDir, workspaceRoot, folder }
}

/**
 * Runs `body` with `call(ctx, channel, ...args)`, two members' contexts (`alice`, `bob`), the pages
 * `pages` (`tab-1` on a web page, `tab-2` closed, `tab-3` the caller may not use) and `scripts` (what
 * the recorder ran in each page) in scope; prints its lines.
 */
function run(s: Setup, body: string): string[] {
  const script = `
    import { EventEmitter } from 'node:events'
    import { registerBrowserWorkflowHandlers } from '${HANDLERS}'
    import { WorkflowRecorder } from '${RECORDER}'
    const handlers = new Map()
    const pushed = []
    const server = {
      handle: (channel, fn) => { handlers.set(channel, fn) },
      push: (channel, target, ...args) => { pushed.push([channel, target, args[0], (args[1] ?? []).map(skill => skill.slug)]) },
      invokeClient: async () => undefined,
      hasClientCapability: () => false,
      findClientsWithCapability: () => [],
    }
    const scripts = []
    function page(id, url, destroyed = false) {
      const emitter = new EventEmitter()
      return Object.assign(emitter, {
        getURL: () => url,
        isDestroyed: () => destroyed,
        executeJavaScriptInIsolatedWorld: async (world, list) => { scripts.push([id, world, list[0].code.length > 0]) },
      })
    }
    const pages = { 'tab-1': page('tab-1', 'https://shop.example/'), 'tab-2': page('tab-2', 'https://shop.example/', true) }
    // A minute between steps, so a page change is not folded into the one before it as a redirect
    let clock = 0
    const recorders = new Map()
    const logged = []
    const host = {
      recorderFor: (ctx) => {
        const member = ctx.principal?.sub ?? 'desktop'
        if (!recorders.has(member)) recorders.set(member, new WorkflowRecorder(() => (clock += 60_000), () => false))
        return recorders.get(member)
      },
      contents: async (instanceId, ctx) => {
        if (instanceId === 'tab-3') throw new Error('Only the member who took over this browser can control it')
        const found = pages[instanceId]
        if (!found) throw new Error('That browser tab is closed')
        return found
      },
      sessionFolder: (sessionId) => (sessionId === 's1' ? ${JSON.stringify(s.folder)} : null),
      log: { info: (message) => logged.push(message) },
    }
    const alice = { clientId: 'c1', workspaceId: 'w1', webContentsId: null, principal: { sub: 'alice' } }
    const bob = { clientId: 'c2', workspaceId: 'w1', webContentsId: null, principal: { sub: 'bob' } }
    const nowhere = { clientId: 'c3', workspaceId: null, webContentsId: null, principal: { sub: 'carol' } }
    const call = async (ctx, channel, ...args) => handlers.get(channel)(ctx, ...args)
    const out = (value) => console.log(JSON.stringify(value === undefined ? null : value))
    const fail = async (fn) => { try { await fn(); return 'accepted' } catch (error) { return 'error: ' + error.message } }
    registerBrowserWorkflowHandlers(server, host)
    ${body}
  `
  const result = Bun.spawnSync([process.execPath, '--eval', script], {
    env: { ...process.env, NEXGILE_CONFIG_DIR: s.configDir, HOME: s.configDir, USERPROFILE: s.configDir },
    stdout: 'pipe',
    stderr: 'pipe',
  })
  if (result.exitCode !== 0) throw new Error(`subprocess failed (exit ${result.exitCode})\n${result.stderr.toString()}`)
  return result.stdout.toString().trim().split('\n')
}

const STEPS = [
  { type: 'navigate', url: 'https://shop.example/', at: 0 },
  { type: 'click', target: { role: 'button', name: 'Search', selector: '#go' }, at: 1 },
]

describe('browser workflow handlers (server-core)', () => {
  it('registers the 5 channels the desktop handled', () => {
    expect([...HANDLED_CHANNELS]).toEqual([
      'browser-workflow:start',
      'browser-workflow:stop',
      'browser-workflow:status',
      'browser-workflow:save',
      'browser-workflow:save-test',
    ])
  })

  it('records the page the host gives, with the caller\'s recorder; another member\'s recorder is untouched', () => {
    const s = setup()
    const lines = run(s, `
      out(await call(alice, 'browser-workflow:start', 'tab-1', 'test'))
      out(await call(bob, 'browser-workflow:status'))
      out(await call(alice, 'browser-workflow:status'))
      pages['tab-1'].emit('did-navigate', {}, 'https://shop.example/results')
      out(await call(bob, 'browser-workflow:stop'))
      out((await call(alice, 'browser-workflow:stop')).map(step => step.url))
      out(await call(alice, 'browser-workflow:status'))
      out(pages['tab-1'].listenerCount('did-navigate'))
      out(scripts.map(([id, world]) => [id, world]))
      out(logged)
    `)
    expect(JSON.parse(lines[0]!)).toMatchObject({ recording: true, instanceId: 'tab-1', mode: 'test' })
    expect(JSON.parse(lines[1]!)).toMatchObject({ recording: false })
    expect(JSON.parse(lines[2]!)).toMatchObject({ recording: true, instanceId: 'tab-1' })
    expect(JSON.parse(lines[3]!)).toEqual([])
    expect(JSON.parse(lines[4]!)).toEqual(['https://shop.example/', 'https://shop.example/results'])
    expect(JSON.parse(lines[5]!)).toMatchObject({ recording: false })
    // Stopped: the page's listeners are gone, and the capture script was put in and taken out
    expect(JSON.parse(lines[6]!)).toBe(0)
    const scripts = JSON.parse(lines[7]!) as Array<[string, number]>
    expect(scripts).toHaveLength(2)
    expect(scripts.every(([id]) => id === 'tab-1')).toBe(true)
    expect(JSON.parse(lines[8]!)).toEqual(['[browser-workflow] recording tab-1', '[browser-workflow] stopped with 0 steps', '[browser-workflow] stopped with 2 steps'])
  })

  it('a mode other than test records a workflow', () => {
    const s = setup()
    const lines = run(s, `
      out(await call(alice, 'browser-workflow:start', 'tab-1'))
      out(await call(alice, 'browser-workflow:start', 'tab-1', 'anything'))
    `)
    expect(JSON.parse(lines[0]!)).toMatchObject({ recording: true, mode: 'workflow' })
    expect(JSON.parse(lines[1]!)).toMatchObject({ recording: true, mode: 'workflow' })
  })

  it('refuses a missing, closed or forbidden browser, and records nothing', () => {
    const s = setup()
    const lines = run(s, `
      out(await fail(() => call(alice, 'browser-workflow:start', '')))
      out(await fail(() => call(alice, 'browser-workflow:start', 42)))
      out(await fail(() => call(alice, 'browser-workflow:start', 'tab-9')))
      out(await fail(() => call(alice, 'browser-workflow:start', 'tab-2')))
      out(await fail(() => call(alice, 'browser-workflow:start', 'tab-3')))
      out(await call(alice, 'browser-workflow:status'))
      out(scripts)
    `)
    expect(lines.slice(0, 5).map(line => JSON.parse(line))).toEqual([
      'error: That browser tab is closed',
      'error: That browser tab is closed',
      'error: That browser tab is closed',
      'error: That browser tab is closed',
      'error: Only the member who took over this browser can control it',
    ])
    expect(JSON.parse(lines[5]!)).toMatchObject({ recording: false })
    expect(JSON.parse(lines[6]!)).toEqual([])
  })

  it('saves a workflow as a skill of the caller\'s workspace; without a workspace or steps it is refused', () => {
    const s = setup()
    const lines = run(s, `
      out(await call(alice, 'browser-workflow:save', { name: 'Find socks', description: 'Search the shop', steps: ${JSON.stringify(STEPS)} }))
      out(await fail(() => call(nowhere, 'browser-workflow:save', { name: 'Find socks', steps: ${JSON.stringify(STEPS)} })))
      out(await fail(() => call(alice, 'browser-workflow:save', null)))
      out(await fail(() => call(alice, 'browser-workflow:save', { name: 'x', steps: 'no' })))
      out(await fail(() => call(alice, 'browser-workflow:save', { name: 'Empty', steps: [] })))
    `)
    const saved = JSON.parse(lines[0]!)
    expect(saved).toMatchObject({ slug: 'find-socks', name: 'Find socks' })
    expect(saved.path).toBe(join(s.workspaceRoot, 'skills', 'find-socks', 'SKILL.md'))
    expect(readFileSync(saved.path, 'utf8')).toContain('Go to https://shop.example/')
    expect(lines.slice(1).map(line => JSON.parse(line))).toEqual([
      'error: Open a workspace to save the workflow in',
      'error: Nothing to save',
      'error: Nothing to save',
      'error: The recording has no steps',
    ])
  })

  it('tells the workspace\'s windows of the saved skill before the answer, so the message box shows its name (#1121)', () => {
    const s = setup()
    const lines = run(s, `
      await call(alice, 'browser-workflow:save', { name: 'Find socks', steps: ${JSON.stringify(STEPS)} })
      out(pushed)
    `)
    const pushed = JSON.parse(lines[0]!) as [string, unknown, string, string[]][]
    expect(pushed).toHaveLength(1)
    expect(pushed[0]!.slice(0, 3)).toEqual(['skills:changed', { to: 'workspace', workspaceId: 'w1' }, 'w1'])
    expect(pushed[0]![3]).toContain('find-socks')
  })

  it('saves a test in the chat\'s folder; a chat without one is told to choose one', () => {
    const s = setup()
    const lines = run(s, `
      out(await call(alice, 'browser-workflow:save-test', { sessionId: 's1', name: 'Checkout works', steps: ${JSON.stringify(STEPS)} }))
      out(await fail(() => call(alice, 'browser-workflow:save-test', { sessionId: 's2', name: 'Checkout works', steps: ${JSON.stringify(STEPS)} })))
      out(await fail(() => call(alice, 'browser-workflow:save-test', { name: 'Checkout works', steps: [] })))
    `)
    const saved = JSON.parse(lines[0]!)
    expect(saved.path.startsWith(join(s.folder, 'e2e'))).toBe(true)
    expect(existsSync(saved.path)).toBe(true)
    expect(saved.stepCount).toBe(2)
    expect(JSON.parse(lines[1]!)).toBe('error: This chat has no folder. Choose a folder for the chat, then record the test again.')
    expect(JSON.parse(lines[2]!)).toBe('error: Nothing to save')
  })
})

describe('a test recorded beside a workstream (#1113)', () => {
  it('is saved in the workstream\'s folder before its coordinator has a chat', () => {
    const s = setup()
    const project = createProject(s.workspaceRoot, { name: 'Shop', workingDirectory: s.folder })
    const empty = createProject(s.workspaceRoot, { name: 'No folder' })
    const request = (projectId: string) => JSON.stringify({ sessionId: projectBrowserDockId('w1', projectId), name: 'Checkout works', steps: STEPS })
    const lines = run(s, `
      out(await call(alice, 'browser-workflow:save-test', ${request(project.id)}))
      out(await fail(() => call(alice, 'browser-workflow:save-test', ${request(empty.id)})))
      out(await fail(() => call(nowhere, 'browser-workflow:save-test', ${request(project.id)})))
    `)
    const saved = JSON.parse(lines[0]!)
    expect(saved.path.startsWith(join(s.folder, 'e2e'))).toBe(true)
    expect(existsSync(saved.path)).toBe(true)
    for (const line of lines.slice(1)) expect(JSON.parse(line)).toStartWith('error: This chat has no folder.')
  })
})

describe('isUnderFolder', () => {
  it('takes only file: URLs inside the folder', () => {
    const folder = mkdtempSync(join(tmpdir(), 'nexgile-renderer-'))
    expect(isUnderFolder(pathToFileURL(join(folder, 'browser-empty-state.html')).href, folder)).toBe(true)
    expect(isUnderFolder(pathToFileURL(join(folder, 'a', 'b.html')).href, `${folder}/`)).toBe(true)
    expect(isUnderFolder(pathToFileURL(`${folder}-other/x.html`).href, folder)).toBe(false)
    expect(isUnderFolder('https://shop.example/', folder)).toBe(false)
    expect(isUnderFolder('file:///%E0%A4%A', folder)).toBe(false)
  })
})
