/**
 * RUN-14 step 5 (E2): who has a cloud browser, on the manager with no Chromium.
 *
 * - Take over names the member as the holder in the state push and on the step rail (A3c); another
 *   member's input is `not-holder` and their take-over and Give back are `FORBIDDEN_ROLE` (A3b, C18).
 * - The owner takes it from a member (A5b, C16); of two take-overs in one tick exactly one member
 *   gets it, 20 times over (A5b).
 * - A viewer can do none of it (C17); the agent's request and security check wait with no holder
 *   until a member takes them, and while that member has it only they may look at it (C36).
 * - The agent's call waits while a member has it, through the shared runtime, and goes on once
 *   they give it back (A3d). A chat message hands it back, stopping the turn ends a request (C19).
 * - A holder who does nothing for 10 minutes hands it back by timeout (A5e); their panel closing
 *   does too, nobody else's.
 * - The opener of a manual browser uses it without taking it over (C15).
 * - Every per-browser panel channel follows `checkPanelCall` (control, view, act, close).
 * - Pause, Step and Resume from the panel hold and let through the agent's calls (BRW-04).
 * - Logs and counters: `browser.takeover instance=… holderSub=… reason=…`, never a member's name.
 */

import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Browser } from 'playwright-core'
import {
  BROWSER_TAKEOVER_IDLE_MS,
  CodedError,
  RPC_CHANNELS,
  browserTakeoverHandBackNote,
  browserTakeoverRequestResult,
  type BrowserInstanceInfo,
} from '@nexgile/shared/protocol'
import type { BrowserPanelCaller } from '@nexgile/server-core/handlers'
import { executeBrowserToolCommand } from '../../../shared/src/agent/browser-tool-runtime'
import type { BrowserPaneFns } from '../../../shared/src/agent/browser-tools'
import { HeadlessBrowserPaneManager, PAGE_PARK_AFTER_MS } from '../manager'
import { BrowserMetrics } from '../metrics'
import { loopbackOnlyNetwork } from '../network'
import { NO_SITE_RULES } from '../site-policy'

const ch = RPC_CHANNELS.browserPane

const member = (key: string, role: BrowserPanelCaller['role'] = 'editor'): BrowserPanelCaller =>
  ({ clientId: `client-${key}`, sub: `member-${key}`, name: `Member ${key.toUpperCase()}`, role })
const A = member('a')
const B = member('b')
const OWNER = member('o', 'owner')
const VIEWER = member('v', 'viewer')

function setup() {
  const clock = { now: 1_000_000 }
  const lines: string[] = []
  const metrics = new BrowserMetrics()
  const manager = new HeadlessBrowserPaneManager({
    configDir: mkdtempSync(join(tmpdir(), 'browser-host-takeover-')),
    network: loopbackOnlyNetwork(),
    sitePolicy: NO_SITE_RULES,
    sweep: false,
    metrics,
    now: () => clock.now,
    log: { info: (line: string) => { lines.push(line) }, warn: (line: string) => { lines.push(line) }, error: (line: string) => { lines.push(line) } },
    launch: async (): Promise<Browser> => { throw new Error('Chromium was started') },
  })
  const pushes: BrowserInstanceInfo[] = []
  manager.onStateChange(info => { pushes.push(info) })
  const id = manager.createForSession('chat-1')
  const status = () => manager.browserTakeoverAsync('chat-1', undefined, { op: 'status' })
  const labels = () => manager.getSteps(id).map(step => step.label)
  return { manager, id, clock, lines, metrics, pushes, status, labels }
}

/** The error a call threw, or null. */
function thrown(call: () => unknown): unknown {
  try {
    call()
    return null
  } catch (error) {
    return error
  }
}

function expectForbidden(call: () => unknown, message: string | RegExp): void {
  const error = thrown(call)
  expect(error).toBeInstanceOf(CodedError)
  expect((error as CodedError).code).toBe('FORBIDDEN_ROLE')
  expect((error as Error).message).toMatch(message)
}

const empty = [] as const

describe('take over and give back (RUN-14 step 5)', () => {
  test('Take over: the member is the holder, named in the state push and on the step rail; logged and counted (A3c)', async () => {
    const { manager, id, lines, metrics, pushes, status, labels } = setup()
    expect((await status()).takeover).toBeNull()
    manager.takeoverPanelAction(id, 'take-over', A)
    const takeover = (await status()).takeover!
    expect(takeover).toMatchObject({ kind: 'user', holder: { sub: 'member-a', name: 'Member A' } })
    expect(pushes.at(-1)!.takeover).toMatchObject({ kind: 'user', holder: { sub: 'member-a', name: 'Member A' } })
    expect(labels()).toContain('Member A took over the session')
    expect(lines).toContain(`browser.takeover instance=${id} holderSub=member-a reason=manual`)
    expect(metrics.snapshot().takeovers).toEqual({ manual: 1 })
    // Logs name the member by id, never by name
    expect(lines.filter(line => line.startsWith('browser.takeover')).some(line => line.includes('Member A'))).toBe(false)
  })

  test('another member: input not-holder, take-over and Give back FORBIDDEN_ROLE; the holder again changes nothing (A3b, C18)', async () => {
    const { manager, id, status, pushes } = setup()
    manager.takeoverPanelAction(id, 'take-over', A)
    expect(await manager.panelInput(id, empty, B)).toEqual({ accepted: false, applied: 0, reason: 'not-holder' })
    expect(await manager.panelInput(id, empty, A)).toEqual({ accepted: true, applied: 0 })
    expectForbidden(() => manager.takeoverPanelAction(id, 'take-over', B), 'Member A has this browser. Only the workspace\'s owner can take it from them.')
    for (const action of ['give-back', 'done', 'skip'] as const) {
      expectForbidden(() => manager.takeoverPanelAction(id, action, B), 'Member A has this browser: only they or the workspace\'s owner can give it back.')
    }
    const before = pushes.length
    manager.takeoverPanelAction(id, 'take-over', A)
    expect(pushes.length).toBe(before)
    expect((await status()).takeover!.holder!.sub).toBe('member-a')
  })

  test('the holder gives it back: nobody has it, the agent is told how it ended', async () => {
    const { manager, id, status, labels, lines } = setup()
    manager.takeoverPanelAction(id, 'take-over', A)
    manager.takeoverPanelAction(id, 'give-back', A)
    const after = await status()
    expect(after.takeover).toBeNull()
    expect(after.ended).toMatchObject({ kind: 'user', end: 'done', by: 'panel', holder: { sub: 'member-a' } })
    expect(labels()).toContain('Member A gave the session back')
    expect(lines).toContain(`browser.takeover instance=${id} holderSub=member-a reason=hand_back`)
    // Read once: the next status has no end to tell
    expect((await manager.browserTakeoverAsync('chat-1', undefined, { op: 'consume' })).ended).not.toBeNull()
    expect((await status()).ended).toBeNull()
    // Giving back what nobody has does nothing
    expect(() => manager.takeoverPanelAction(id, 'give-back', B)).not.toThrow()
  })

  test('the owner takes it from a member: the member is then not-holder and the push names the owner (A5b, C16)', async () => {
    const { manager, id, status, pushes, labels, lines, metrics } = setup()
    manager.takeoverPanelAction(id, 'take-over', A)
    manager.takeoverPanelAction(id, 'take-over', OWNER)
    expect((await status()).takeover!.holder).toEqual({ sub: 'member-o', name: 'Member O' })
    expect(pushes.at(-1)!.takeover!.holder).toEqual({ sub: 'member-o', name: 'Member O' })
    expect(await manager.panelInput(id, empty, A)).toEqual({ accepted: false, applied: 0, reason: 'not-holder' })
    expect(labels()).toContain('Member O took the session from Member A')
    expect(lines).toContain(`browser.takeover instance=${id} holderSub=member-o reason=owner`)
    expect(metrics.snapshot().takeovers).toEqual({ manual: 1, owner: 1 })
    // Only the owner (or the holder) gives it back now
    expectForbidden(() => manager.takeoverPanelAction(id, 'give-back', A), /Member O has this browser/)
    manager.takeoverPanelAction(id, 'done', OWNER)
    expect((await status()).takeover).toBeNull()
  })

  test('two take-overs in one tick, 20 times: exactly one member has it, the other FORBIDDEN_ROLE (A5b)', async () => {
    for (let round = 0; round < 20; round++) {
      const { manager, id, status } = setup()
      const [first, second] = round % 2 === 0 ? [A, B] : [B, A]
      const results = await Promise.allSettled([first, second].map(who => Promise.resolve().then(() => manager.takeoverPanelAction(id, 'take-over', who))))
      expect(results.filter(r => r.status === 'fulfilled').length).toBe(1)
      const refused = results.filter((r): r is PromiseRejectedResult => r.status === 'rejected')
      expect(refused.length).toBe(1)
      expect((refused[0]!.reason as CodedError).code).toBe('FORBIDDEN_ROLE')
      expect((await status()).takeover!.holder!.sub).toBe(first.sub)
    }
  })

  test('a viewer: take over, give back and pause refused, panel-closed does nothing, input not-holder (C17)', async () => {
    const { manager, id, status } = setup()
    for (const action of ['take-over', 'give-back', 'done', 'skip', 'pause', 'step', 'resume'] as const) {
      expectForbidden(() => manager.takeoverPanelAction(id, action, VIEWER), 'A viewer can watch this browser but not take it over, give it back or pause it.')
    }
    manager.takeoverPanelAction(id, 'take-over', A)
    manager.takeoverPanelAction(id, 'panel-closed', VIEWER)
    expect((await status()).takeover!.holder!.sub).toBe('member-a')
    expect(await manager.panelInput(id, empty, VIEWER)).toEqual({ accepted: false, applied: 0, reason: 'not-holder' })
    expectForbidden(() => manager.checkPanelCall(id, ch.NAVIGATE, VIEWER), 'A viewer can watch this browser but not use it.')
  })

  test('a browser that is not open: every action does nothing', () => {
    const { manager } = setup()
    for (const action of ['take-over', 'give-back', 'pause'] as const) expect(() => manager.takeoverPanelAction('browser-gone', action, A)).not.toThrow()
    expect(() => manager.checkPanelCall('browser-gone', ch.NAVIGATE, VIEWER)).not.toThrow()
  })
})

describe('the agent\'s request and security check (RUN-14 step 5)', () => {
  test('a request waits with no holder; the first member to take it has it, and while they do only they see it (C36)', async () => {
    const { manager, id, status, pushes, lines } = setup()
    const asked = await manager.browserTakeoverAsync('chat-1', undefined, { op: 'request', reason: 'Sign in to the shop', expiresAt: 2_000_000 })
    expect(asked.takeover).toMatchObject({ kind: 'request', reason: 'Sign in to the shop', expiresAt: 2_000_000 })
    expect(asked.takeover!.holder).toBeUndefined()
    expect(lines).toContain(`browser.takeover instance=${id} holderSub=- reason=request`)
    // Nobody has it: anyone may look; nobody types until they take it
    expect(() => manager.checkPanelCall(id, ch.SCREENSHOT, B)).not.toThrow()
    expect(await manager.panelInput(id, empty, A)).toEqual({ accepted: false, applied: 0, reason: 'not-holder' })
    manager.takeoverPanelAction(id, 'take-over', A)
    expect(lines).toContain(`browser.takeover instance=${id} holderSub=member-a reason=request`)
    expect(pushes.at(-1)!.takeover).toMatchObject({ kind: 'request', holder: { sub: 'member-a' } })
    expect(await manager.panelInput(id, empty, A)).toEqual({ accepted: true, applied: 0 })
    for (const channel of [ch.SCREENSHOT, ch.SNAPSHOT, ch.CAPTURE_FOR_ANNOTATE, ch.ELEMENT_AT, ch.DIAGNOSTICS, ch.STEPS]) {
      expectForbidden(() => manager.checkPanelCall(id, channel, B), 'Member A is signing in here: only they see this browser until they give it back.')
      expect(() => manager.checkPanelCall(id, channel, A)).not.toThrow()
    }
    // The owner too waits to see it, but may take it over
    expectForbidden(() => manager.checkPanelCall(id, ch.SCREENSHOT, OWNER), /is signing in here/)
    manager.takeoverPanelAction(id, 'done', A)
    expect((await status()).ended).toMatchObject({ kind: 'request', end: 'done', by: 'panel', holder: { sub: 'member-a' } })
    expect(() => manager.checkPanelCall(id, ch.SCREENSHOT, B)).not.toThrow()
  })

  test('an editor may skip a request nobody took; a security check is taken the same way (reason challenge)', async () => {
    const { manager, id, status, lines } = setup()
    await manager.browserTakeoverAsync('chat-1', undefined, { op: 'request', reason: 'Pick a seat', expiresAt: 2_000_000 })
    manager.takeoverPanelAction(id, 'skip', B)
    expect((await status()).ended).toMatchObject({ kind: 'request', end: 'skipped', by: 'panel' })
    expect((await status()).ended!.holder).toBeUndefined()

    await manager.browserTakeoverAsync('chat-1', undefined, { op: 'challenge', reason: 'captcha' })
    expect((await status()).takeover).toMatchObject({ kind: 'challenge', reason: 'captcha' })
    manager.takeoverPanelAction(id, 'take-over', B)
    expect(lines).toContain(`browser.takeover instance=${id} holderSub=member-b reason=challenge`)
    expectForbidden(() => manager.checkPanelCall(id, ch.SCREENSHOT, A), 'Member B is signing in here')
    // The agent asking again keeps the member who has it
    await manager.browserTakeoverAsync('chat-1', undefined, { op: 'challenge', reason: 'captcha' })
    expect((await status()).takeover!.holder!.sub).toBe('member-b')
    manager.takeoverPanelAction(id, 'done', B)
    expect((await status()).ended).toMatchObject({ kind: 'challenge', end: 'done', holder: { sub: 'member-b' } })
  })

  test('the member\'s chat message hands it back; stopping the turn ends a request nobody took but not a member\'s own take-over (C19)', async () => {
    const { manager, id, status, labels } = setup()
    manager.takeoverPanelAction(id, 'take-over', A)
    manager.endTakeoverRequestsForSession('chat-1')
    expect((await status()).takeover!.holder!.sub).toBe('member-a')
    manager.handBackBrowserForSession('chat-1', A.sub)
    expect((await status()).ended).toMatchObject({ end: 'done', by: 'message', holder: { sub: 'member-a' } })
    expect(labels()).toContain('A message to the agent gave the session back')

    await manager.browserTakeoverAsync('chat-1', undefined, { op: 'request', reason: 'Sign in', expiresAt: 2_000_000 })
    manager.endTakeoverRequestsForSession('chat-1')
    expect((await status()).takeover).toBeNull()
    expect((await status()).ended).toMatchObject({ kind: 'request', end: 'skipped', by: 'stopped' })
    // Another chat's message or stop never touches this browser
    manager.takeoverPanelAction(id, 'take-over', A)
    manager.handBackBrowserForSession('chat-2', A.sub)
    expect((await status()).takeover!.holder!.sub).toBe('member-a')
  })

  test('another member\'s message, the owner\'s and an automation\'s leave it with the member who has it', async () => {
    const { manager, id, status } = setup()
    manager.takeoverPanelAction(id, 'take-over', A)
    for (const from of [B.sub, OWNER.sub, undefined]) {
      manager.handBackBrowserForSession('chat-1', from)
      expect(await status()).toMatchObject({ takeover: { holder: { sub: 'member-a' } }, ended: null })
    }
    manager.takeoverPanelAction(id, 'give-back', A)
    // A request that nobody took: any message answers it
    await manager.browserTakeoverAsync('chat-1', undefined, { op: 'request', reason: 'Sign in', expiresAt: 2_000_000 })
    manager.handBackBrowserForSession('chat-1', B.sub)
    expect(await status()).toMatchObject({ takeover: null, ended: { kind: 'request', by: 'message' } })
  })

  test('a member who signs in keeps the browser, alone with its picture, when the turn stops or the request runs out', async () => {
    const { manager, id, pushes, status } = setup()
    const over: Array<() => unknown> = [
      () => manager.endTakeoverRequestsForSession('chat-1'),
      () => manager.browserTakeoverAsync('chat-1', undefined, { op: 'expire', keep: true }),
    ]
    for (const end of over) {
      await manager.browserTakeoverAsync('chat-1', undefined, { op: 'request', reason: 'Sign in', expiresAt: 2_000_000 })
      manager.takeoverPanelAction(id, 'take-over', A)
      await end()
      expect(await status()).toMatchObject({ takeover: { kind: 'user', holder: { sub: 'member-a' }, signingIn: true }, ended: null })
      expect(pushes.at(-1)!.takeover).toMatchObject({ kind: 'user', holder: { sub: 'member-a' }, signingIn: true })
      expectForbidden(() => manager.checkPanelCall(id, ch.SCREENSHOT, B), 'Member A is signing in here')
      manager.takeoverPanelAction(id, 'give-back', A)
      expect(() => manager.checkPanelCall(id, ch.SCREENSHOT, B)).not.toThrow()
    }
    // One they took themselves was never private, and does not become so
    manager.takeoverPanelAction(id, 'take-over', A)
    manager.endTakeoverRequestsForSession('chat-1')
    expect(() => manager.checkPanelCall(id, ch.SCREENSHOT, B)).not.toThrow()
  })
})

describe('the agent waits while a member has it (A3d)', () => {
  beforeAll(() => { process.env.NEXGILE_BROWSER_TAKEOVER_POLL_MS = '5' })
  afterAll(() => { delete process.env.NEXGILE_BROWSER_TAKEOVER_POLL_MS })

  test('the agent\'s snapshot waits until the member gives it back, names itself as waiting, then runs', async () => {
    const { manager, id, pushes } = setup()
    const ran: string[] = []
    const own: Partial<BrowserPaneFns> = {
      takeover: action => manager.browserTakeoverAsync('chat-1', undefined, action),
      takePageHealth: async () => null,
      detectChallenge: async () => ({ detected: false, provider: 'none', signals: [] }),
      snapshot: async () => { ran.push('snapshot'); return { url: 'http://127.0.0.1/', title: 'Shop', nodes: [] } },
    }
    // The runtime asks for what a browser offers; this one offers only those
    const fns = new Proxy(own, { get: (target, prop: string) => target[prop as keyof BrowserPaneFns] }) as BrowserPaneFns
    manager.takeoverPanelAction(id, 'take-over', A)
    let done = false
    const call = executeBrowserToolCommand({ command: 'snapshot', fns, sessionId: 'chat-1' }).then((result) => { done = true; return result })
    await Bun.sleep(80)
    expect(done).toBe(false)
    expect(ran).toEqual([])
    // The panel says what the agent waits to do (BRW-13)
    expect(pushes.at(-1)!.takeover!.awaiting).toEqual({ command: 'snapshot' })
    manager.takeoverPanelAction(id, 'give-back', A)
    const result = await call
    expect(ran).toEqual(['snapshot'])
    expect(result.output).toContain('took over browser session "main" and gave it back')
  })
})

describe('the holder going quiet, and the panel closing (A5e)', () => {
  test('no input for 10 minutes: handed back by timeout; input starts the clock again', async () => {
    const { manager, id, clock, status, lines, metrics, labels } = setup()
    manager.takeoverPanelAction(id, 'take-over', A)
    clock.now += BROWSER_TAKEOVER_IDLE_MS - 1
    await manager.sweep()
    expect((await status()).takeover!.holder!.sub).toBe('member-a')
    // The holder answers a page card or types: counted as input (an empty batch is not)
    manager.inspect(id)!.takeover!.lastUserInputAt = clock.now
    clock.now += BROWSER_TAKEOVER_IDLE_MS - 1
    await manager.sweep()
    expect((await status()).takeover).not.toBeNull()
    clock.now += 1
    await manager.sweep()
    const after = await status()
    expect(after.takeover).toBeNull()
    expect(after.ended).toMatchObject({ kind: 'user', end: 'expired', by: 'timeout', holder: { sub: 'member-a' } })
    expect(labels()).toContain('Member A did nothing in the session for a while: it is the agent\'s again')
    expect(lines).toContain(`browser.takeover instance=${id} holderSub=member-a reason=timeout`)
    expect(metrics.snapshot().takeovers).toMatchObject({ timeout: 1 })
  })

  test('a request nobody took is not ended by the idle sweep; one a member took is', async () => {
    const { manager, id, clock, status } = setup()
    await manager.browserTakeoverAsync('chat-1', undefined, { op: 'request', reason: 'Sign in', expiresAt: clock.now + 60 * 60_000 })
    clock.now += BROWSER_TAKEOVER_IDLE_MS * 2
    await manager.sweep()
    expect((await status()).takeover).toMatchObject({ kind: 'request' })
    manager.takeoverPanelAction(id, 'take-over', A)
    clock.now += BROWSER_TAKEOVER_IDLE_MS
    await manager.sweep()
    expect((await status()).ended).toMatchObject({ kind: 'request', by: 'timeout', holder: { sub: 'member-a' } })
  })

  test('what the agent is told after an idle hand-back: a take-over, a request a member took, a security check', async () => {
    for (const kind of ['user', 'request', 'challenge'] as const) {
      const { manager, id, clock, status } = setup()
      if (kind === 'request') await manager.browserTakeoverAsync('chat-1', undefined, { op: 'request', reason: 'Sign in', expiresAt: clock.now + 3_600_000 })
      if (kind === 'challenge') await manager.browserTakeoverAsync('chat-1', undefined, { op: 'challenge', reason: 'captcha' })
      manager.takeoverPanelAction(id, 'take-over', A)
      clock.now += BROWSER_TAKEOVER_IDLE_MS
      await manager.sweep()
      const ended = (await status()).ended!
      expect(ended).toMatchObject({ kind, end: 'expired', by: 'timeout', holder: { sub: 'member-a' } })
      const note = browserTakeoverHandBackNote('main', ended)
      expect(note).toContain('did nothing in it for 10 minutes, so it is yours again')
      if (kind === 'challenge') expect(note).toContain('Do not try to solve it yourself')
      if (kind === 'request') {
        expect(browserTakeoverRequestResult({ name: 'main', reason: 'Sign in', minutes: 5, outcome: ended })).toStartWith('The user who took over browser session "main" did nothing in it for 10 minutes, so it is yours again. What you asked: Sign in')
      }
    }
    // A request nobody took that runs out is still "Nobody took over"
    expect(browserTakeoverRequestResult({ name: 'main', reason: 'Sign in', minutes: 5, outcome: { end: 'expired', by: 'timeout' } })).toStartWith('Nobody took over browser session "main" within 5 minutes')
  })

  test('the client going away does not end it at once (C6); the holder\'s panel closing does, nobody else\'s', async () => {
    const { manager, id, status, labels } = setup()
    manager.takeoverPanelAction(id, 'take-over', A)
    manager.releaseClient(A.clientId)
    expect((await status()).takeover!.holder!.sub).toBe('member-a')
    manager.takeoverPanelAction(id, 'panel-closed', B)
    manager.takeoverPanelAction(id, 'panel-closed', OWNER)
    expect((await status()).takeover!.holder!.sub).toBe('member-a')
    manager.takeoverPanelAction(id, 'panel-closed', A)
    expect((await status()).ended).toMatchObject({ end: 'done', by: 'panel-closed' })
    expect(labels()).toContain('Member A closed the Browser panel: the session is the agent\'s again')
  })
})

describe('a manual browser (C15)', () => {
  test('its opener uses it without taking it over; another member is not-holder until they take it', async () => {
    const { manager } = setup()
    const id = manager.createInstance(undefined, {}, A)
    expect(manager.inspect(id)).toMatchObject({ ownerType: 'manual', openedBy: { sub: 'member-a', name: 'Member A' } })
    expect(await manager.panelInput(id, empty, A)).toEqual({ accepted: true, applied: 0 })
    expect(() => manager.checkPanelCall(id, ch.NAVIGATE, A)).not.toThrow()
    expect(await manager.panelInput(id, empty, B)).toEqual({ accepted: false, applied: 0, reason: 'not-holder' })
    expectForbidden(() => manager.checkPanelCall(id, ch.NAVIGATE, B), 'Member A opened this browser: take it over to use it.')
    // Its page follows the opener's panel, not the panel of who looks on
    await expect(manager.setViewSize(id, { width: 390, height: 844 }, B)).rejects.toThrow('Member A opened this browser: take it over to change its page size.')
    // B takes it over: now the opener waits
    manager.takeoverPanelAction(id, 'take-over', B)
    expect(await manager.panelInput(id, empty, B)).toEqual({ accepted: true, applied: 0 })
    expect(await manager.panelInput(id, empty, A)).toEqual({ accepted: false, applied: 0, reason: 'not-holder' })
    expectForbidden(() => manager.checkPanelCall(id, ch.CLICK, A), 'Member B has this browser: only they can use it now.')
    // A manual browser has no agent calls to pause
    manager.takeoverPanelAction(id, 'give-back', B)
    manager.takeoverPanelAction(id, 'pause', A)
    expect(manager.listInstances().find(info => info.id === id)!.takeover ?? null).toBeNull()
    expect(manager.inspect(id)!.pause.paused).toBe(false)
  })

  test('a viewer opens none; one member opens at most the limit of browsers', () => {
    const { manager, clock } = setup()
    expectForbidden(() => manager.createInstance(undefined, {}, VIEWER), 'A viewer can watch the browsers here but not open one.')
    const opened: string[] = []
    for (;;) {
      try {
        opened.push(manager.createInstance(undefined, {}, A))
      } catch (error) {
        expect((error as Error).message).toMatch(/browsers open here, the most one member can have: close one first\.$/)
        break
      }
      if (opened.length > 50) throw new Error('no limit')
    }
    expect(opened.length).toBeGreaterThan(0)
    // One nobody used for ten minutes (a tab of a page that was reloaded or closed) makes room; one in use does not
    const spare = opened[1]!
    clock.now += PAGE_PARK_AFTER_MS
    for (const id of opened) if (id !== spare) manager.inspect(id)!.lastUsedAt = clock.now
    expect(() => manager.createInstance(undefined, {}, A)).not.toThrow()
    expect(manager.inspect(spare)).toBeUndefined()
    expect(() => manager.createInstance(undefined, {}, A)).toThrow(/close one first/)
    // Another member's count is their own
    expect(() => manager.createInstance(undefined, {}, B)).not.toThrow()
    // An id the panel gives is kept when it is a plain name, else a new one is made
    expect(manager.createInstance('shop-1', {}, B)).toBe('shop-1')
    expect(manager.createInstance('shop-1', {}, B)).toBe('shop-1')
    expect(manager.createInstance('../etc', {}, B)).toMatch(/^browser-[0-9a-f]{8}$/)
  })
})

describe('checkPanelCall: the rules of each per-browser channel', () => {
  test('page calls follow the holder, looks follow sign-in privacy, clearing and stopping a picker refuse viewers and others while held, closing waits for the holder unless owner', () => {
    const { manager, id } = setup()
    const control = [ch.NAVIGATE, ch.GO_BACK, ch.GO_FORWARD, ch.RELOAD, ch.STOP, ch.CLICK, ch.FILL, ch.SELECT, ch.SCROLL, ch.EVALUATE]
    const view = [ch.SNAPSHOT, ch.SCREENSHOT, ch.ELEMENT_AT, ch.CAPTURE_FOR_ANNOTATE, ch.DIAGNOSTICS, ch.STEPS, ch.OPEN_STEP_ARTIFACT]
    const act = [ch.CLEAR_DIAGNOSTICS, ch.CANCEL_PICK]
    const close = [ch.DESTROY, ch.CLOSE_SESSION]
    // Nobody has the agent's browser: no member drives it, everyone looks
    for (const channel of control) expectForbidden(() => manager.checkPanelCall(id, channel, A), 'Take over this browser to use it: the agent drives it until then.')
    for (const channel of [...view, ...act, ...close]) expect(() => manager.checkPanelCall(id, channel, A)).not.toThrow()
    for (const channel of view) expect(() => manager.checkPanelCall(id, channel, VIEWER)).not.toThrow()
    for (const channel of act) expectForbidden(() => manager.checkPanelCall(id, channel, VIEWER), 'A viewer can watch this browser but not answer its page.')
    for (const channel of close) expectForbidden(() => manager.checkPanelCall(id, channel, VIEWER), 'A viewer can watch this browser but not close it.')
    // A has it (their own take-over: not private)
    manager.takeoverPanelAction(id, 'take-over', A)
    for (const channel of control) {
      expect(() => manager.checkPanelCall(id, channel, A)).not.toThrow()
      expectForbidden(() => manager.checkPanelCall(id, channel, B), 'Member A has this browser: only they can use it now.')
      expectForbidden(() => manager.checkPanelCall(id, channel, OWNER), 'Member A has this browser')
    }
    for (const channel of view) expect(() => manager.checkPanelCall(id, channel, B)).not.toThrow()
    for (const channel of act) expectForbidden(() => manager.checkPanelCall(id, channel, B), 'Member A has this browser: only they can answer its page now.')
    for (const channel of close) {
      expectForbidden(() => manager.checkPanelCall(id, channel, B), 'Member A has this browser: only they or the workspace\'s owner can close it now.')
      expect(() => manager.checkPanelCall(id, channel, OWNER)).not.toThrow()
      expect(() => manager.checkPanelCall(id, channel, A)).not.toThrow()
    }
    // Channels with rules of their own, or none, are let through here
    for (const channel of [ch.LIST, ch.TAKEOVER, ch.ANSWER_PAGE_CARD, ch.PICK_ELEMENT, ch.FOCUS, 'browser-pane:something-new']) {
      expect(() => manager.checkPanelCall(id, channel, B)).not.toThrow()
    }
  })

  test('the holder\'s own setters: page size and page cards refuse others', async () => {
    const { manager, id } = setup()
    manager.takeoverPanelAction(id, 'take-over', A)
    await expect(manager.setViewSize(id, { width: 390, height: 844 }, B)).rejects.toThrow('Member A has this browser: only they can change its page size now.')
    await expect(manager.answerPageCard(id, { type: 'dialog', id: 'd1', accept: true }, B)).rejects.toThrow('Member A has this browser: only they can answer its page now.')
    await expect(manager.answerPageCard(id, { type: 'dialog', id: 'd1', accept: true }, VIEWER)).rejects.toThrow('A viewer can watch this browser but not answer its page.')
    await expect(manager.pickElement(id, B)).rejects.toThrow('Member A has this browser: only they can answer its page now.')
    // A card that is not open: nothing answered, nothing refused for the holder
    expect(await manager.answerPageCard(id, { type: 'dialog', id: 'd1', accept: true }, A)).toEqual({ ok: false })
  })
})

describe('Pause, Step and Resume from the panel (BRW-04)', () => {
  test('pause holds the agent\'s next call; step lets one through; resume lets them all go and ends it', async () => {
    const { manager, id, pushes } = setup()
    const gate = (holdId?: string) => manager.browserTakeoverAsync('chat-1', undefined, { op: 'gate', call: { command: 'click', target: '@e1' }, ...(holdId ? { holdId } : {}) })
    manager.takeoverPanelAction(id, 'pause', A)
    expect(pushes.at(-1)!.takeover ?? null).toBeNull()
    const held = await gate()
    expect(held.gate).toEqual({ pass: false, holdId: expect.any(String) })
    const holdId = (held.gate as { holdId: string }).holdId
    expect(held.pause).toMatchObject({ paused: true, held: { command: 'click', target: '@e1' } })
    expect((await gate(holdId)).gate).toEqual({ pass: false, holdId })
    // B, another editor, may step
    manager.takeoverPanelAction(id, 'step', B)
    expect((await gate(holdId)).gate).toEqual({ pass: true, how: 'step' })
    const next = (await gate()).gate as { holdId: string }
    manager.takeoverPanelAction(id, 'resume', A)
    expect((await gate(next.holdId)).gate).toEqual({ pass: true, how: 'resume' })
    expect((await gate()).gate).toEqual({ pass: true })
    expect((await gate()).pause).toEqual({ paused: false, held: null })
  })
})
