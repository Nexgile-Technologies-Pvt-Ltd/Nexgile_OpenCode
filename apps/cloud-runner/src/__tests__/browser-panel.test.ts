/**
 * RUN-14 step 2 on the runner: the Browser panel's and the live view's channels registered as the runner
 * registers them (`handlers.ts`, through RUN-10's guard), on a fake server and a fake browser host that
 * records what reaches it. The real host's rules are `packages/browser-host`'s tests; the real runner with
 * Chromium is `infra/runner/browser-live-smoke.ts`.
 *
 * Covers: the roles of the table (A5a: a viewer's input and set-view-size are FORBIDDEN_ROLE and never reach
 * the host, its watch does; C17: a viewer's takeover), the member each call names, sign-in reaching the host
 * through its own check for an editor and refused to a viewer (RUN-18), record the same way (RUN-18's
 * recordings), dock, undock and focus doing nothing (C23), every available channel
 * answering an owner (A6), frames pushed to one client and the state to every client, a client that leaves
 * taken off every watch list (C6), and a failed call's log line without the page's path or query (C20).
 */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { HandlerFn, Principal, RequestContext, RpcServer } from '@nexgile/server-core/transport'
import { RPC_CHANNELS, type PushTarget } from '@nexgile/shared/protocol'
import { CLOUD_CHANNELS } from '@nexgile/shared/protocol/cloud-availability'
import type { CodeCompletion } from '@nexgile/server-core/services/code-completion'

const configDir = mkdtempSync(join(tmpdir(), 'nexgile-browser-panel-'))
const previousConfigDir = process.env.NEXGILE_CONFIG_DIR
const lines: string[] = []

interface Pushed { channel: string; target: PushTarget; args: unknown[] }

function fakeServer() {
  const handlers = new Map<string, HandlerFn>()
  const pushed: Pushed[] = []
  const server: RpcServer & { getHandler(c: string): HandlerFn | undefined; pushed: Pushed[] } = {
    handle(channel, fn) {
      if (handlers.has(channel)) throw new Error(`Handler already registered for channel: ${channel}`)
      handlers.set(channel, fn)
    },
    push(channel, target, ...args) { pushed.push({ channel, target, args }) },
    invokeClient: async () => undefined,
    hasClientCapability: () => false,
    findClientsWithCapability: () => [],
    getHandler: c => handlers.get(c),
    pushed,
  }
  return server
}

/** A browser host that records each call (method and arguments) and answers `answers[method]` or undefined. */
function fakeHost(answers: Record<string, (...args: unknown[]) => unknown> = {}) {
  const calls: Array<{ method: string; args: unknown[] }> = []
  const listeners: Record<string, (...args: unknown[]) => void> = {}
  const host = new Proxy({}, {
    get: (_t, method: string) => (...args: unknown[]) => {
      if (method === 'onStateChange' || method === 'onRemoved' || method === 'onInteracted' || method === 'onFrame') {
        listeners[method] = args[0] as (...a: unknown[]) => void
        return undefined
      }
      calls.push({ method, args })
      return answers[method]?.(...args)
    },
  })
  return { host, calls, listeners }
}

const person = (role: 'owner' | 'editor' | 'viewer', sub: string, name: string): Principal =>
  ({ sub, orgId: 'org-1', workspaceId: 'ws-1', role, name, kind: 'person', tokenId: `t-${sub}` })
const ctxOf = (principal: Principal, clientId: string): RequestContext => ({ clientId, workspaceId: null, webContentsId: null, principal })

const owner = ctxOf(person('owner', 'owner-1', 'Olivia Owner'), 'client-owner')
const memberA = ctxOf(person('editor', 'member-a', 'Member A'), 'client-a')
const viewer = ctxOf(person('viewer', 'viewer-1', 'Vic Viewer'), 'client-v')

let handlers: typeof import('../handlers.ts')
let restoreLog = () => {}
beforeAll(async () => {
  process.env.NEXGILE_CONFIG_DIR = configDir
  const { setLogWriters } = await import('../log.ts')
  const keep = (line: string) => { lines.push(line) }
  restoreLog = setLogWriters({ info: keep, warn: keep, error: keep })
  handlers = await import('../handlers.ts')
  // The first import of the runner's handlers in a run: about 1.5 s on Windows, but 17.5 s once on a pausing runner
  // (Tests run 48950757261), past Bun's 5 s for a hook
}, 60_000)
afterAll(() => {
  restoreLog()
  if (previousConfigDir === undefined) delete process.env.NEXGILE_CONFIG_DIR
  else process.env.NEXGILE_CONFIG_DIR = previousConfigDir
  rmSync(configDir, { recursive: true, force: true })
})

async function setup(answers: Record<string, (...args: unknown[]) => unknown> = {}) {
  const { createHeadlessPlatform } = await import('@nexgile/server-core/runtime')
  const server = fakeServer()
  const fake = fakeHost(answers)
  const sessionManager = new Proxy({}, { get: (_t, p) => (p === 'waitForInit' || p === 'waitForSessionsLoaded' ? () => new Promise(() => {}) : () => undefined) })
  const deps = { sessionManager, platform: createHeadlessPlatform(), oauthFlowStore: {} } as unknown as Parameters<typeof handlers.registerRunnerHandlers>[2]
  handlers.registerRunnerHandlers(handlers.createRunnerGuard(false), server, deps, {} as Parameters<typeof handlers.registerRunnerHandlers>[3], {
    testHandlers: false,
    codeCompletion: { forget: () => {} } as unknown as CodeCompletion,
    browser: fake.host as Parameters<typeof handlers.registerRunnerHandlers>[4]['browser'],
  })
  const call = async (ctx: RequestContext, channel: string, ...args: unknown[]) => {
    const fn = server.getHandler(channel)
    if (!fn) throw new Error(`no handler for ${channel}`)
    return fn(ctx, ...args)
  }
  const codeOf = async (ctx: RequestContext, channel: string, ...args: unknown[]): Promise<string | null> => {
    try {
      await call(ctx, channel, ...args)
      return null
    } catch (error) {
      return (error as { code?: string }).code ?? String(error)
    }
  }
  return { server, ...fake, call, codeOf }
}

const browserPane = RPC_CHANNELS.browserPane
const RUN14_CHANNELS = Object.entries(CLOUD_CHANNELS)
  .filter(([channel, entry]) => (channel.startsWith('browser-pane:') || channel === 'browser-empty-state:launch') && entry.kind === 'invoke' && entry.status === 'available')
  .map(([channel]) => channel)

describe('the Browser panel and the live view through the runner\'s guard', () => {
  it('a viewer\'s input and set-view-size are FORBIDDEN_ROLE and never reach the host; its watch does (A5a)', async () => {
    const { calls, codeOf, call } = await setup({ watch: () => ({ ok: true, width: 1280, height: 800 }) })
    expect(await codeOf(viewer, browserPane.INPUT, 'browser-1', { kind: 'text', text: 'hello' })).toBe('FORBIDDEN_ROLE')
    expect(await codeOf(viewer, browserPane.SET_VIEW_SIZE, 'browser-1', { width: 390, height: 844 })).toBe('FORBIDDEN_ROLE')
    expect(calls.map(c => c.method)).toEqual([])

    expect(await call(viewer, browserPane.WATCH, 'browser-1', { maxWidth: 640 })).toEqual({ ok: true, width: 1280, height: 800 })
    await call(viewer, browserPane.FRAME_ACK, 'browser-1', 3)
    await call(viewer, browserPane.UNWATCH, 'browser-1')
    const caller = { clientId: 'client-v', sub: 'viewer-1', name: 'Vic Viewer', role: 'viewer' }
    expect(calls).toEqual([
      { method: 'watch', args: ['browser-1', { maxWidth: 640 }, caller] },
      { method: 'frameAck', args: ['browser-1', 3, caller] },
      { method: 'unwatch', args: ['browser-1', caller] },
    ])
  })

  it('a viewer reads the list, the steps and the issues, and is refused every change by the table (C17)', async () => {
    const { codeOf } = await setup({ listInstances: () => [], getSteps: () => [], getDiagnostics: () => [] })
    expect(await codeOf(viewer, browserPane.LIST)).toBeNull()
    expect(await codeOf(viewer, browserPane.STEPS, 'browser-1')).toBeNull()
    expect(await codeOf(viewer, browserPane.DIAGNOSTICS, 'browser-1')).toBeNull()
    for (const [channel, args] of [
      [browserPane.TAKEOVER, ['browser-1', 'take-over']],
      [browserPane.CREATE, []],
      [browserPane.ANSWER_PAGE_CARD, ['browser-1', { type: 'dialog', id: 'd1', accept: true }]],
      [browserPane.NAVIGATE, ['browser-1', 'https://example.com']],
      [browserPane.PICK_ELEMENT, ['browser-1']],
      [browserPane.LAUNCH, [{ route: 'https://example.com' }]],
    ] as const) {
      expect(await codeOf(viewer, channel, ...args)).toBe('FORBIDDEN_ROLE')
    }
  })

  it('an editor\'s input, view size and take-over reach the host with the member who sent them', async () => {
    const { calls, call } = await setup({
      panelInput: () => ({ accepted: true, applied: 2 }),
      setViewSize: () => ({ width: 390, height: 844 }),
    })
    const batch = [{ kind: 'key', action: 'down', key: 'a', code: 'KeyA' }, { kind: 'key', action: 'up', key: 'a', code: 'KeyA' }]
    expect(await call(memberA, browserPane.INPUT, 'browser-1', batch)).toEqual({ accepted: true, applied: 2 })
    expect(await call(memberA, browserPane.SET_VIEW_SIZE, 'browser-1', { width: 390, height: 844 })).toEqual({ width: 390, height: 844 })
    await call(memberA, browserPane.TAKEOVER, 'browser-1', 'take-over')
    const caller = { clientId: 'client-a', sub: 'member-a', name: 'Member A', role: 'editor' }
    expect(calls).toEqual([
      { method: 'panelInput', args: ['browser-1', batch, caller] },
      { method: 'setViewSize', args: ['browser-1', { width: 390, height: 844 }, caller] },
      { method: 'takeoverPanelAction', args: ['browser-1', 'take-over', caller] },
    ])
  })

  it('asks the host who may use a browser before each page channel, and passes its refusal on', async () => {
    const refusal = Object.assign(new Error('Member A has this browser: only they can use it now.'), { code: 'FORBIDDEN_ROLE' })
    const { calls, call } = await setup({ checkPanelCall: () => { throw refusal } })
    await expect(call(owner, browserPane.NAVIGATE, 'browser-1', 'https://example.com/?q=1')).rejects.toBe(refusal)
    expect(calls).toEqual([{ method: 'checkPanelCall', args: ['browser-1', browserPane.NAVIGATE, { clientId: 'client-owner', sub: 'owner-1', name: 'Olivia Owner', role: 'owner' }] }])
  })

  it('an editor\'s sign-in reaches the host after its own check; a viewer\'s never does (RUN-18)', async () => {
    const { calls, call, codeOf } = await setup({ signInAction: () => ({ ok: true }) })
    expect(await codeOf(viewer, browserPane.SIGN_IN, 'browser-1', 'save')).toBe('FORBIDDEN_ROLE')
    expect(calls).toEqual([])

    expect(await call(memberA, browserPane.SIGN_IN, 'browser-1', 'save')).toEqual({ ok: true })
    const caller = { clientId: 'client-a', sub: 'member-a', name: 'Member A', role: 'editor' }
    expect(calls).toEqual([
      { method: 'checkPanelCall', args: ['browser-1', browserPane.SIGN_IN, caller] },
      { method: 'signInAction', args: ['browser-1', 'save', caller] },
    ])
  })

  it('a sign-in the host refuses (another member has the browser) never reaches signInAction', async () => {
    const refusal = Object.assign(new Error('Member A has this browser: only they can use it now.'), { code: 'FORBIDDEN_ROLE' })
    const { calls, call } = await setup({ checkPanelCall: () => { throw refusal } })
    await expect(call(owner, browserPane.SIGN_IN, 'browser-1', 'forget')).rejects.toBe(refusal)
    expect(calls.map(c => c.method)).toEqual(['checkPanelCall'])
  })

  it('an editor\'s record reaches the host after its own check; a viewer\'s never does (RUN-18)', async () => {
    // `start` answers null; `stop` answers the saved file
    const recording = { path: '/data/config/browser/artifacts/chat-1/recording/recording-1.gif', sidecarPath: '/data/config/browser/artifacts/chat-1/recording/recording-1.json', format: 'gif', bytes: 1024, durationMs: 4000, frames: 8, width: 800, height: 500, chapters: 0 }
    const { calls, call, codeOf } = await setup({ panelRecording: () => recording })
    expect(await codeOf(viewer, browserPane.RECORD, 'browser-1', 'start')).toBe('FORBIDDEN_ROLE')
    expect(calls).toEqual([])

    expect(await call(memberA, browserPane.RECORD, 'browser-1', 'stop')).toEqual(recording)
    const caller = { clientId: 'client-a', sub: 'member-a', name: 'Member A', role: 'editor' }
    expect(calls).toEqual([
      { method: 'checkPanelCall', args: ['browser-1', browserPane.RECORD, caller] },
      { method: 'panelRecording', args: ['browser-1', 'stop'] },
    ])
  })

  it('a record the host refuses (another member has the browser) never reaches panelRecording', async () => {
    const refusal = Object.assign(new Error('Member A has this browser: only they can use it now.'), { code: 'FORBIDDEN_ROLE' })
    const { calls, call } = await setup({ checkPanelCall: () => { throw refusal } })
    await expect(call(owner, browserPane.RECORD, 'browser-1', 'stop')).rejects.toBe(refusal)
    expect(calls.map(c => c.method)).toEqual(['checkPanelCall'])
  })

  it('dock, undock and focus resolve and do nothing: the runner has no window (C23)', async () => {
    const { calls, call } = await setup()
    expect(await call(memberA, browserPane.DOCK, 'browser-1', { x: 0, y: 0, width: 800, height: 600 })).toBeUndefined()
    expect(await call(memberA, browserPane.UNDOCK, 'browser-1')).toBeUndefined()
    expect(await call(memberA, browserPane.FOCUS, 'browser-1')).toBeUndefined()
    expect(calls).toEqual([])
  })

  it(`answers every RUN-14 channel of the table for the owner (A6: ${RUN14_CHANNELS.length} channels)`, async () => {
    // The desktop's 32 handled channels without sign-in and record, the live view's 5, sign-in and record (RUN-18), and the 4 for changes by hand (SHW-5)
    expect(RUN14_CHANNELS.length).toBe(41)
    const { codeOf } = await setup({
      captureForAnnotate: () => ({ dataUrl: '', width: 1, height: 1 }),
      screenshot: () => ({ imageBuffer: Buffer.from(''), imageFormat: 'png', metadata: {} }),
      handleEmptyStateLaunchFromRenderer: () => ({ ok: true, handled: true }),
      pageEditor: () => ({ look: async () => null, leave: async () => {}, list: async () => ({ rev: 0, edits: [], states: {} }), set: async () => ({ rev: 1, edits: [], states: {} }), pictures: async () => ({}) }),
    })
    const args: Record<string, unknown[]> = {
      [browserPane.TAKEOVER]: ['browser-1', 'give-back'],
      [browserPane.ANSWER_PAGE_CARD]: ['browser-1', { type: 'dialog', id: 'd1', accept: true }],
      [browserPane.OPEN_STEP_ARTIFACT]: ['browser-1', 'shot.png'],
      [browserPane.ELEMENT_AT]: ['browser-1', 10, 10],
      [browserPane.NAVIGATE]: ['browser-1', 'https://example.com'],
      [browserPane.SCROLL]: ['browser-1', 'down', 100],
      [browserPane.DOCK]: ['browser-1', { x: 0, y: 0, width: 1, height: 1 }],
      [browserPane.LAUNCH]: [{ route: 'https://example.com' }],
      [browserPane.SET_VIEW_SIZE]: ['browser-1', { width: 390, height: 844 }],
      [browserPane.INPUT]: ['browser-1', { kind: 'text', text: 'x' }],
      [browserPane.FRAME_ACK]: ['browser-1', 1],
      [browserPane.SIGN_IN]: ['browser-1', 'save'],
      [browserPane.RECORD]: ['browser-1', 'stop'],
      [browserPane.LOOK_AT_ELEMENT]: ['browser-1', null],
      [browserPane.EDIT_PAGE]: ['browser-1', 0, []],
    }
    const refused: string[] = []
    for (const channel of RUN14_CHANNELS) {
      const code = await codeOf(owner, channel, ...(args[channel] ?? ['browser-1']))
      if (code !== null) refused.push(`${channel}: ${code}`)
    }
    expect(refused).toEqual([])
  })

  it('changes by hand (SHW-5): a viewer reads nothing and changes nothing; the switch off is refused for everybody', async () => {
    const { setDisabledFeatures } = await import('../disabled-features.ts')
    const editor = { look: async () => null, leave: async () => {}, list: async () => ({ rev: 0, edits: [], states: {} }), set: async () => ({ rev: 1, edits: [], states: {} }), pictures: async () => ({}) }
    const { codeOf, calls } = await setup({ pageEditor: () => editor })
    const all: [string, ...unknown[]][] = [[browserPane.EDIT_PAGE, 'browser-1', 0, []], [browserPane.LOOK_AT_ELEMENT, 'browser-1', null], [browserPane.EDIT_PICTURES, 'browser-1']]
    for (const [channel, ...args] of all) expect([channel, await codeOf(viewer, channel, ...args)]).toEqual([channel, 'FORBIDDEN_ROLE'])
    expect(calls.map(call => call.method)).not.toContain('pageEditor')
    for (const [channel, ...args] of all) expect([channel, await codeOf(memberA, channel, ...args)]).toEqual([channel, null])
    setDisabledFeatures(['cloud.page_edits'])
    try {
      for (const [channel, ...args] of all) expect([channel, await codeOf(owner, channel, ...args)]).toEqual([channel, 'NOT_OFFERED_IN_CLOUD'])
    } finally { setDisabledFeatures([]) }
  })

  it('pushes each frame to the one client that watches, and the state, removal and use to every client', async () => {
    const { server, listeners } = await setup()
    const frame = { seq: 1, data: '/9j/', width: 1280, height: 800, at: 1 }
    listeners.onFrame!('client-a', 'browser-1', frame)
    listeners.onStateChange!({ id: 'browser-1', url: 'https://example.com/' })
    listeners.onRemoved!('browser-1')
    listeners.onInteracted!('browser-1')
    expect(server.pushed).toEqual([
      { channel: browserPane.FRAME, target: { to: 'client', clientId: 'client-a' }, args: ['browser-1', frame] },
      { channel: browserPane.STATE_CHANGED, target: { to: 'all' }, args: [{ id: 'browser-1', url: 'https://example.com/' }] },
      { channel: browserPane.REMOVED, target: { to: 'all' }, args: ['browser-1'] },
      { channel: browserPane.INTERACTED, target: { to: 'all' }, args: ['browser-1'] },
    ])
  })

  it('a person receives the frame and state pushes; a platform service none of them (canReceivePush)', () => {
    const guard = handlers.createRunnerGuard(false)
    for (const channel of [browserPane.FRAME, browserPane.STATE_CHANGED, browserPane.REMOVED, browserPane.INTERACTED]) {
      expect(guard.canReceivePush(person('viewer', 'v', 'V'), channel)).toBe(true)
      expect(guard.canReceivePush({ ...person('viewer', 'platform:test', ''), kind: 'platform' } as Principal, channel)).toBe(false)
    }
  })
})

/** A page the recorder can use, with its listeners and the scripts it was given. */
function fakeContents(url = 'https://staging.example.com/tasks') {
  const listeners = new Map<string, Set<(...args: any[]) => void>>()
  const scripts: string[] = []
  const contents = {
    getURL: () => url,
    isDestroyed: () => false,
    executeJavaScriptInIsolatedWorld: async (_world: number, list: Array<{ code: string }>) => { scripts.push(...list.map(s => s.code)) },
    on: (event: string, listener: (...args: any[]) => void) => { listeners.set(event, (listeners.get(event) ?? new Set()).add(listener)); return contents },
    removeListener: (event: string, listener: (...args: any[]) => void) => { listeners.get(event)?.delete(listener); return contents },
  }
  const emit = (event: string, ...args: unknown[]) => { for (const listener of listeners.get(event) ?? []) listener(...args) }
  return { contents, listeners, scripts, emit }
}

describe('recorded workflows on the runner (RUN-18 step 6)', () => {
  const memberB = ctxOf(person('editor', 'member-b', 'Member B'), 'client-b')
  const browserWorkflow = RPC_CHANNELS.browserWorkflow

  it('a viewer\'s start is FORBIDDEN_ROLE and never reaches the browser; their status is an empty one', async () => {
    const { calls, call, codeOf } = await setup({ workflowContents: () => fakeContents().contents })
    expect(await codeOf(viewer, browserWorkflow.START, 'browser-1')).toBe('FORBIDDEN_ROLE')
    for (const channel of [browserWorkflow.STOP, browserWorkflow.SAVE, browserWorkflow.SAVE_TEST]) expect(await codeOf(viewer, channel, {})).toBe('FORBIDDEN_ROLE')
    expect(await call(viewer, browserWorkflow.STATUS)).toEqual({ recording: false, instanceId: null, steps: [] })
    expect(calls).toEqual([])
  })

  it('each member has a recorder of their own: the page is asked for with the member, and Stop ends only theirs', async () => {
    const page = fakeContents()
    const { calls, call } = await setup({ workflowContents: () => page.contents })
    const started = await call(memberA, browserWorkflow.START, 'browser-1', 'test') as { recording: boolean; mode: string; steps: unknown[] }
    expect(started).toMatchObject({ recording: true, instanceId: 'browser-1', mode: 'test', steps: [{ type: 'navigate', url: 'https://staging.example.com/tasks', at: 0 }] })
    expect(calls).toEqual([{ method: 'workflowContents', args: ['browser-1', { clientId: 'client-a', sub: 'member-a', name: 'Member A', role: 'editor' }] }])
    // Member B records nothing, and their Stop leaves A's recording going
    expect(await call(memberB, browserWorkflow.STATUS)).toEqual({ recording: false, instanceId: null, steps: [] })
    expect(await call(memberB, browserWorkflow.STOP)).toEqual([])
    expect((await call(memberA, browserWorkflow.STATUS) as { recording: boolean }).recording).toBe(true)
    // A's step, from the script's signal
    const signal = /const SIGNAL = "([^"]+)"/.exec(page.scripts[0]!)![1]!
    page.emit('console-message', { message: `${signal}${JSON.stringify({ type: 'click', target: { role: 'button', name: 'New task' } })}`, level: 0 })
    const steps = await call(memberA, browserWorkflow.STOP) as Array<{ type: string }>
    expect(steps.map(step => step.type)).toEqual(['navigate', 'click'])
    expect((await call(memberA, browserWorkflow.STATUS) as { recording: boolean }).recording).toBe(false)
  })

  it('a browser that is gone or that another member has is refused with the host\'s answer, and nothing records', async () => {
    const refusal = Object.assign(new Error('Member B has this browser: only they can use it now.'), { code: 'FORBIDDEN_ROLE' })
    const gone = await setup({ workflowContents: () => Promise.reject(new Error('That browser tab is closed')) })
    await expect(gone.call(memberA, browserWorkflow.START, 'browser-9')).rejects.toThrow('That browser tab is closed')
    const held = await setup({ workflowContents: () => Promise.reject(refusal) })
    await expect(held.call(memberA, browserWorkflow.START, 'browser-1')).rejects.toBe(refusal)
    expect((await held.call(memberA, browserWorkflow.STATUS) as { recording: boolean }).recording).toBe(false)
  })

  it('Record test needs the chat\'s folder; the log names what happened, never a name or a file', async () => {
    const { call } = await setup({ workflowContents: () => fakeContents().contents })
    lines.length = 0
    await call(memberA, browserWorkflow.START, 'browser-1')
    await call(memberA, browserWorkflow.STOP)
    await expect(call(memberA, browserWorkflow.SAVE_TEST, { sessionId: 'chat-9', name: 'Pay the invoice', steps: [{ type: 'navigate', url: 'https://staging.example.com/', at: 0 }] }))
      .rejects.toThrow('This chat has no folder')
    const events = lines.filter(line => line.includes('browser.workflow'))
    expect(events.length).toBe(2)
    expect(events[0]).toContain('"action":"started"')
    expect(events[0]).toContain('"browser":"browser-1"')
    expect(events[1]).toContain('"action":"stopped"')
    const { workflowLogFields } = await import('../browser-workflows.ts')
    expect(workflowLogFields('[browser-workflow] saved test e2e/pay-the-invoice.spec.ts (3 steps)')).toEqual({ action: 'saved_test', steps: 3 })
    expect(workflowLogFields('[browser-workflow] saved pay-the-invoice (4 steps) in /data/workspace')).toEqual({ action: 'saved_skill', steps: 4 })
    expect(workflowLogFields('[browser-workflow] stopped with 0 steps')).toEqual({ action: 'stopped', steps: 0 })
    expect(workflowLogFields('[browser-workflow] something else /secret/path')).toEqual({ action: 'other' })
  })
})

describe('a client that leaves (C6)', () => {
  it('is taken off every browser\'s watch list, after core\'s own clean-up', () => {
    const released: string[] = []
    const cleanup = handlers.runnerClientCleanup({ releaseClient: clientId => { released.push(clientId) } })
    cleanup('client-a')
    cleanup('client-b')
    expect(released).toEqual(['client-a', 'client-b'])
  })
})

describe('a failed panel call\'s log line (C20)', () => {
  it('names the page by its scheme and host only', () => {
    expect(handlers.urlsForLog('page.goto: net::ERR_FAILED at https://shop.example.com/cart?token=abc#x then http://a.test:8080/p "HTTPS://B.TEST?k=v"')).toBe('page.goto: net::ERR_FAILED at https://shop.example.com then http://a.test:8080 "HTTPS://B.TEST"')
    expect(handlers.urlsForLog('no url here')).toBe('no url here')
  })

  it('logs navigate failures as browser.panel_call_failed without the path or query', async () => {
    const { call } = await setup({ navigate: () => Promise.reject(new Error('page.goto: net::ERR_NAME_NOT_RESOLVED at https://example.com/account?session=s3cret')) })
    lines.length = 0
    await expect(call(owner, browserPane.NAVIGATE, 'browser-1', 'https://example.com/account?session=s3cret')).rejects.toThrow('ERR_NAME_NOT_RESOLVED')
    const logged = lines.filter(l => l.includes('browser.panel_call_failed'))
    expect(logged.length).toBe(1)
    expect(logged[0]).toContain('https://example.com')
    expect(logged[0]).not.toContain('s3cret')
    expect(logged[0]).not.toContain('/account')
  })
})
