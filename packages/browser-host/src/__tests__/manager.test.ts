/**
 * RUN-06 milestone 2: the headless manager's records and answers that need no page — which browser
 * a chat gets, what is refused before Chromium starts, and what the cloud has no window for yet.
 * Chromium is a launcher that fails the test if it is ever started.
 */

import { describe, expect, test } from 'bun:test'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Browser, LaunchOptions } from 'playwright-core'
import { CHROMIUM_IDLE_CLOSE_MS, CRASH_LOOP } from '../chromium'
import {
  BROWSER_LIMITS, HeadlessBrowserPaneManager, NO_WINDOW_MESSAGE, SWITCH_CHECK_INTERVAL_MS,
  normalizeNavigationUrl,
} from '../manager'
import { PROFILE_SAVE_INTERVAL_MS } from '../profiles'
import { SCREENSHOT_MAX } from '../screenshots'
import { loopbackOnlyNetwork, noNetwork } from '../network'
import { NO_SITE_RULES } from '../site-policy'

function managerWithoutChromium(options: { network?: ReturnType<typeof noNetwork> } = {}) {
  const launches: LaunchOptions[] = []
  const manager = new HeadlessBrowserPaneManager({
    configDir: mkdtempSync(join(tmpdir(), 'browser-host-unit-')),
    network: options.network ?? loopbackOnlyNetwork(),
    sitePolicy: NO_SITE_RULES,
    sweep: false,
    launch: async (given: LaunchOptions): Promise<Browser> => {
      launches.push(given)
      throw new Error('Chromium was started')
    },
  })
  return { manager, launches }
}

describe('which browser a chat gets (RUN-06)', () => {
  test('one per chat and browser session, the same on every call; never another chat\'s', async () => {
    const { manager } = managerWithoutChromium()
    const main = manager.createForSession('chat-1', { workspaceId: 'ws' })
    expect(manager.getOrCreateForSession('chat-1')).toBe(main)
    expect(await manager.createForSessionAsync('chat-1')).toBe(main)
    expect(await manager.focusBoundForSessionAsync('chat-1')).toBe(main)
    const buyer = manager.createForSession('chat-1', { browserSession: 'buyer' })
    expect(buyer).not.toBe(main)
    // As on desktop the name is trimmed, never case-folded (normalizeBrowserSessionName).
    expect(manager.createForSession('chat-1', { browserSession: ' buyer ' })).toBe(buyer)
    expect(manager.createForSession('chat-1', { browserSession: '' })).toBe(main)
    const other = manager.createForSession('chat-2')
    expect(other).not.toBe(main)
    expect(() => manager.bindSession(main, 'chat-2')).toThrow(/belongs to another chat/)
    expect(manager.listInstances().map(info => [info.ownerSessionId, info.browserSession])).toEqual([['chat-1', 'main'], ['chat-1', 'buyer'], ['chat-2', 'main']])
    expect(manager.getInstance(main)).toEqual({ ownerType: 'session', ownerSessionId: 'chat-1', isVisible: false, title: '', currentUrl: 'about:blank' })
  })

  test('between turns the browser is the chat\'s still; deleting the chat closes its browsers', () => {
    const { manager } = managerWithoutChromium()
    const main = manager.createForSession('chat-1')
    manager.createForSession('chat-1', { browserSession: 'buyer' })
    manager.unbindAllForSession('chat-1')
    expect(manager.getInstance(main)?.ownerType).toBe('manual')
    expect(manager.createForSession('chat-1')).toBe(main)
    expect(manager.getInstance(main)?.ownerType).toBe('session')
    manager.destroyForSession('chat-1')
    expect(manager.listInstances()).toEqual([])
  })

  test('the agent\'s intent is kept for the browser, also one opened later', () => {
    const { manager } = managerWithoutChromium()
    manager.setAgentControl('chat-1', { displayName: 'Agent', intent: 'Checking the sign-in form' })
    const id = manager.createForSession('chat-1')
    expect(manager.inspect(id)?.agentIntent).toEqual({ displayName: 'Agent', intent: 'Checking the sign-in form' })
    expect(manager.listInstances()[0]!.agentControlActive).toBe(true)
    expect(manager.clearAgentControlForInstance('nope')).toEqual({ released: false, reason: 'Browser window "nope" not found.' })
    expect(manager.clearAgentControlForInstance(id, 'chat-2').released).toBe(false)
    expect(manager.clearAgentControlForInstance(id, 'chat-1')).toEqual({ released: true })
    expect(manager.clearAgentControlForInstance(id, 'chat-1')).toEqual({ released: false, reason: 'No active agent overlay on the target window.' })
  })

  test('the panel is told when the agent starts and when its turn has ended, not at each step', () => {
    const { manager } = managerWithoutChromium()
    const id = manager.createForSession('chat-1')
    const told: boolean[] = []
    manager.onStateChange(info => { if (info.id === id) told.push(info.agentControlActive) })
    manager.setAgentControl('chat-1', { intent: 'Opening the form' })
    manager.setAgentControl('chat-1', { intent: 'Filling in the form' })
    expect(told).toEqual([true])
    void manager.clearVisualsForSession('chat-1')
    expect(told).toEqual([true, false])
    void manager.clearVisualsForSession('chat-1')
    expect(told).toEqual([true, false])
  })
})

describe('what is refused before Chromium starts (RUN-06)', () => {
  test('an address the network refuses, and other schemes, never start Chromium', async () => {
    const { manager, launches } = managerWithoutChromium()
    const id = manager.createForSession('chat-1')
    await expect(manager.navigate(id, 'https://example.com/')).rejects.toThrow("example.com is not on this browser's allow-list")
    await expect(manager.navigate(id, 'file:///etc/passwd')).rejects.toThrow('file:// pages cannot be opened in the cloud browser')
    await expect(manager.navigate(id, 'javascript:alert(1)')).rejects.toThrow(/cannot be opened/)
    expect(launches).toEqual([])
  })

  test('with no gateway every address is refused with the reason', async () => {
    const { manager, launches } = managerWithoutChromium({ network: noNetwork() })
    const id = manager.createForSession('chat-1')
    await expect(manager.navigate(id, 'https://example.com/')).rejects.toThrow('The browser has no network gateway in this workspace.')
    expect(launches).toEqual([])
  })

  test('the page tools need a browser; the route list does not', async () => {
    const { manager } = managerWithoutChromium()
    await expect(manager.browserPageToolAsync('chat-1', undefined, { op: 'hover', ref: '@e1' })).rejects.toThrow('No browser is open in this session yet. Open one with open or navigate first.')
    expect((await manager.browserPageToolAsync('chat-1', undefined, { op: 'route-list' })).text).toMatch(/no routes|No routes|answers no/i)
  })

  test('a browser that cannot start says why', async () => {
    const { manager } = managerWithoutChromium()
    const id = manager.createForSession('chat-1')
    await expect(manager.navigate(id, 'http://127.0.0.1:9/')).rejects.toThrow('Chromium was started')
    expect(manager.inspect(id)?.live).toBeNull()
  })

  test('an unknown browser is named', async () => {
    const { manager } = managerWithoutChromium()
    await expect(manager.evaluate('browser-nope', '1')).rejects.toThrow('Browser instance not found: browser-nope')
    expect(() => manager.getConsoleLogs('browser-nope')).toThrow('Browser instance not found')
  })
})

describe('the desktop\'s address rules (RUN-06)', () => {
  test('a host gets https, one of this machine http, anything else is searched, a scheme stays for the check', () => {
    expect(normalizeNavigationUrl('example.com')).toBe('https://example.com')
    expect(normalizeNavigationUrl(' shop.example.com/cart ')).toBe('https://shop.example.com/cart')
    expect(normalizeNavigationUrl('localhost:3000')).toBe('http://localhost:3000')
    expect(normalizeNavigationUrl('127.0.0.1:8080/x')).toBe('http://127.0.0.1:8080/x')
    expect(normalizeNavigationUrl('http://a.test/')).toBe('http://a.test/')
    expect(normalizeNavigationUrl('about:blank')).toBe('about:blank')
    expect(normalizeNavigationUrl('best pizza')).toBe('https://duckduckgo.com/?q=best%20pizza')
    expect(normalizeNavigationUrl('file:///etc/passwd')).toBe('file:///etc/passwd')
    expect(normalizeNavigationUrl('javascript:alert(1)')).toBe('javascript:alert(1)')
  })
})

describe('sizes and devices without a page (RUN-06)', () => {
  test('window-resize keeps to 320..1280 by 240..4000 and refuses a phone', () => {
    const { manager } = managerWithoutChromium()
    const id = manager.createForSession('chat-1')
    expect(manager.windowResize(id, 100, 100)).toEqual({ width: 320, height: 240 })
    expect(manager.windowResize(id, 9000, 9000)).toEqual({ width: 1280, height: 4000 })
    expect(manager.windowResize(id, 1024.7, 700.2)).toEqual({ width: 1024, height: 700 })
    expect(manager.inspect(id)?.viewport).toEqual({ width: 1024, height: 700 })
    manager.inspect(id)!.device = 'tablet'
    expect(() => manager.windowResize(id, 800, 600)).toThrow('This session is a tablet: its screen is the device\'s. Run "device desktop" first to size the window yourself.')
  })
})

describe('what the cloud has no window for (RUN-06)', () => {
  test('focus and recordings say so; page cards answer with none open; with nobody holding the browser the agent\'s calls go ahead (RUN-14)', async () => {
    const { manager } = managerWithoutChromium()
    const id = manager.createForSession('chat-1')
    expect(() => manager.focus(id)).toThrow(NO_WINDOW_MESSAGE)
    expect(() => manager.hide(id)).not.toThrow()
    const free = { exists: true, takeover: null, ended: null, pause: { paused: false, held: null } }
    expect(await manager.browserTakeoverAsync('chat-1', undefined, { op: 'status' })).toEqual(free)
    expect(await manager.browserTakeoverAsync('chat-1', undefined, { op: 'consume' })).toEqual(free)
    expect(await manager.browserTakeoverAsync('chat-1', undefined, { op: 'gate', call: { command: 'click' } })).toEqual({ ...free, gate: { pass: true } })
    expect(await manager.browserTakeoverAsync('chat-9', undefined, { op: 'gate', call: { command: 'open' } })).toEqual({ exists: false, takeover: null, ended: null, gate: { pass: true } })
    expect(await manager.browserTakeoverAsync('chat-9', undefined, { op: 'gate', call: { command: 'open' }, holdId: 'h1' })).toEqual({ exists: false, takeover: null, ended: null })
    expect(await manager.pageCardsAsync('chat-1', undefined, { op: 'status' })).toEqual({ exists: true, card: null })
    expect(await manager.pageCardsAsync('chat-9', undefined, { op: 'status' })).toEqual({ exists: false, card: null })
    // No card is open: the desktop's words for each (RUN-14 step 5)
    await expect(manager.pageCardsAsync('chat-1', undefined, { op: 'dialog', accept: true })).rejects.toThrow('No dialog is open on this page. A dialog shows in your browser results')
    await expect(manager.pageCardsAsync('chat-1', undefined, { op: 'upload', paths: [] })).rejects.toThrow('No file chooser is open. Use `upload <ref> <path>`')
    await expect(manager.pageCardsAsync('chat-1', undefined, { op: 'pick', value: null })).rejects.toThrow('No field picker is open.')
    expect(await manager.pageCardsAsync('chat-9', undefined, { op: 'dialog', accept: true })).toEqual({ exists: false, card: null })
    // Recordings and traces (RUN-18): with none running, the desktop's answers; nothing starts Chromium
    expect(await manager.browserRecordingAsync('chat-1', undefined, { op: 'stop' })).toEqual({ text: 'No recording is running in session "main". Nothing was saved.' })
    expect(await manager.browserRecordingAsync('chat-9', 'other', { op: 'stop' })).toEqual({ text: 'No recording is running in session "other". Nothing was saved.' })
    expect(await manager.browserRecordingAsync('chat-1', undefined, { op: 'stop-trace' })).toEqual({ text: 'Tracing is not on in session "main". Nothing was saved.' })
    await expect(manager.browserRecordingAsync('chat-1', undefined, { op: 'chapter', title: 'Sign in' })).rejects.toThrow('No recording is running in session "main". Call start-video first.')
    await expect(manager.browserRecordingAsync('chat-1', undefined, { op: 'chapter', title: '  ' })).rejects.toThrow('A chapter needs a title')
    await expect(manager.browserRecordingAsync('chat-1', undefined, { op: 'rewind' } as never)).rejects.toThrow('Unknown recording command: rewind')
    expect(await manager.redactBrowserSecretsAsync('chat-1', 'text')).toBe('text')
  })

  test('page health: none without a browser; what the page did, then the mocked line, then the counts', async () => {
    const { manager } = managerWithoutChromium()
    expect(await manager.takePageHealthAsync('chat-1')).toBeNull()
    const id = manager.createForSession('chat-1')
    const record = manager.inspect(id)!
    record.pageEvents.push({ seq: 1, text: 'The page showed an alert dialog.' }, { seq: 2, text: 'The page showed an alert dialog.' })
    record.offline = true
    const health = (await manager.takePageHealthAsync('chat-1'))!
    const lines = health.split('\n')
    expect(lines[0]).toBe('The page showed an alert dialog.')
    expect(lines[1]).toMatch(/offline/i)
    expect(lines.at(-1)).toContain('Page health since the last step')
    expect(await manager.takePageHealthAsync('chat-1')).not.toContain('alert dialog')
  })

  test('a step needs the chat\'s browser; without one there is none', async () => {
    const { manager } = managerWithoutChromium()
    expect(await manager.browserStepAsync('chat-1', undefined, { op: 'start', command: ['open'] })).toBeNull()
    const id = manager.createForSession('chat-1')
    const started = await manager.browserStepAsync('chat-1', undefined, { op: 'start', command: ['navigate', 'https://a.test'] })
    expect(started?.id).toBeTruthy()
    await manager.browserStepAsync('chat-1', undefined, { op: 'finish', id: started!.id, command: ['navigate', 'https://a.test'], startedAt: Date.now(), ok: true })
    expect(manager.inspect(id)!.steps.find(started!.id)?.status).toBe('ok')
  })

  test('after shutdown no browser opens', async () => {
    const { manager } = managerWithoutChromium()
    manager.createForSession('chat-1')
    await manager.shutdown()
    expect(() => manager.createForSession('chat-2')).toThrow(/shutting down/)
  })
})

describe('the numbers the issue sets (RUN-06 steps 4, 5 and 9)', () => {
  test('4 pages at once, 8 browsers a chat, 1 GiB a download and 5 GiB a chat; screenshots up to 1280 x 4000; Chromium closes after 10 idle minutes; more than 3 crashes in 10 minutes pause calls for 5; the kill switch is read every 10 s and profiles saved every 60 s', () => {
    // The integration tests run these limits scaled down; here the defaults themselves are held to the issue
    expect(BROWSER_LIMITS).toEqual({ livePages: 4, browsersPerChat: 8, downloadBytes: 1024 ** 3, sessionDownloadBytes: 5 * 1024 ** 3 })
    expect(SCREENSHOT_MAX).toEqual({ width: 1280, height: 4000 })
    expect(CHROMIUM_IDLE_CLOSE_MS).toBe(10 * 60_000)
    expect(CRASH_LOOP).toEqual({ crashes: 3, windowMs: 10 * 60_000, pauseMs: 5 * 60_000 })
    expect(SWITCH_CHECK_INTERVAL_MS).toBe(10_000)
    expect(PROFILE_SAVE_INTERVAL_MS).toBe(60_000)
  })
})
