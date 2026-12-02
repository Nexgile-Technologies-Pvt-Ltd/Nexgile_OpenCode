/**
 * BRW-03: Take over, give back and browser_request_takeover, on the agent's side. While the user
 * has a browser session, the agent's calls wait; a request shows the user a reason and waits for
 * Done or Skip; a security check is handed over through the same takeover state. Every result
 * that reaches a page ends with the page-health line (BRW-06).
 */

import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { BrowserRequestTakeoverSchema } from '@nexgile/session-tools-core'
import type { BrowserPaneFns } from '../browser-tools'
import { createBrowserTools } from '../browser-tools'
import { executeBrowserTakeoverRequest, executeBrowserToolCommand } from '../browser-tool-runtime'
import { PageHealthTally, formatPageHealth } from '@nexgile/protocol/browser-page-health'
import {
  browserTakeoverMinutes,
  normalizeBrowserTakeoverReason,
  type BrowserTakeoverAction,
  type BrowserTakeoverEnded,
  type BrowserTakeoverState,
  type BrowserTakeoverStatus,
} from '@nexgile/protocol/browser-takeover'

beforeAll(() => {
  process.env.NEXGILE_BROWSER_TAKEOVER_POLL_MS = '5'
})
afterAll(() => {
  delete process.env.NEXGILE_BROWSER_TAKEOVER_POLL_MS
  delete process.env.NEXGILE_BROWSER_TAKEOVER_WAIT_MS
})

/** A fake browser whose takeover state the test drives, as the Browser panel would. */
function browser() {
  const state: { takeover: BrowserTakeoverState | null; ended: BrowserTakeoverEnded | null; exists: boolean } = { takeover: null, ended: null, exists: true }
  const calls: string[] = []
  const actions: BrowserTakeoverAction[] = []
  /** Called on every status poll: a test's "user" acts here. */
  let onPoll: (() => void) | undefined
  const end = (end: BrowserTakeoverEnded['end'], by: BrowserTakeoverEnded['by']) => {
    const t = state.takeover!
    state.ended = { kind: t.kind, end, by, reason: t.reason, since: t.since, at: Date.now() }
    state.takeover = null
  }
  const status = (): BrowserTakeoverStatus => ({ exists: state.exists, takeover: state.takeover && { ...state.takeover }, ended: state.ended && { ...state.ended } })
  const fail = async (): Promise<never> => { throw new Error('not used') }
  /** What the page did since the last result: the test notes issues here, as the main process does. */
  const health = new PageHealthTally()
  const fns: BrowserPaneFns = {
    takePageHealth: async () => formatPageHealth(health.take()),
    openPanel: async () => ({ instanceId: 'b1' }),
    navigate: async (url: string) => { calls.push(`navigate ${url}`); return { url, title: 'Page' } },
    snapshot: async () => { calls.push('snapshot'); return { url: 'http://127.0.0.1/app', title: 'App', nodes: [{ ref: '@e1', role: 'button', name: 'Continue' }] } },
    click: fail, clickAt: fail, drag: fail, fill: fail, type: fail, select: fail,
    setClipboard: fail, getClipboard: fail, screenshot: fail, screenshotRegion: fail,
    getConsoleLogs: async () => [
      { timestamp: 1, level: 'error', message: 'before the takeover' },
      { timestamp: Date.now() + 1000, level: 'error', message: 'while the user had it' },
    ],
    windowResize: fail,
    getNetworkLogs: async () => [
      { timestamp: Date.now() + 1000, method: 'GET', url: 'http://127.0.0.1/api/items', status: 500, resourceType: 'xhr', ok: false },
    ],
    waitFor: fail, sendKey: fail, getDownloads: async () => [], upload: fail, scroll: fail, goBack: fail, goForward: fail,
    evaluate: async () => null,
    focusWindow: async () => { calls.push('focus'); return { instanceId: 'b1', title: '', url: '' } },
    releaseControl: async () => { calls.push('release'); return { action: 'released' as const, affectedIds: [] } },
    closeWindow: fail, hideWindow: fail,
    listWindows: async () => [{ id: 'b1', title: 'App', url: 'http://127.0.0.1/app', isVisible: true, ownerType: 'session' as const, ownerSessionId: 's1', boundSessionId: 's1' }],
    detectChallenge: async () => ({ detected: false, provider: 'none', signals: [] }),
    takeover: async (action) => {
      actions.push(action)
      switch (action.op) {
        case 'request':
          state.takeover = { kind: 'request', reason: action.reason, since: Date.now(), expiresAt: action.expiresAt }
          state.ended = null
          return status()
        case 'challenge':
          state.takeover = { kind: 'challenge', reason: action.reason, since: Date.now() }
          return status()
        case 'expire':
          if (state.takeover?.kind === 'request') {
            if (action.keep) state.takeover = { kind: 'user', since: state.takeover.since }
            else end('expired', 'timeout')
          }
          return status()
        case 'consume': {
          const result = status()
          state.ended = null
          return result
        }
        // Pause (BRW-04) is not pressed in these tests: every call passes
        case 'gate':
        case 'unhold':
          return status()
        default:
          onPoll?.()
          return status()
      }
    },
  }
  return { state, calls, actions, fns, end, health, setOnPoll: (fn: () => void) => { onPoll = fn } }
}

describe('takeover helpers', () => {
  it('clamps the reason to one line and the wait to 1–30 minutes (10 by default)', () => {
    expect(normalizeBrowserTakeoverReason('  Sign in\n  with SSO  ')).toBe('Sign in with SSO')
    expect(normalizeBrowserTakeoverReason('   ')).toBeUndefined()
    expect(normalizeBrowserTakeoverReason('x'.repeat(400))?.length).toBe(300)
    expect(browserTakeoverMinutes(undefined)).toBe(10)
    expect(browserTakeoverMinutes(0)).toBe(1)
    expect(browserTakeoverMinutes(99)).toBe(30)
    expect(browserTakeoverMinutes(4.6)).toBe(5)
  })

  it('the tool schema takes a reason, an optional time and a session', () => {
    expect(BrowserRequestTakeoverSchema.safeParse({ reason: 'Sign in' }).success).toBe(true)
    expect(BrowserRequestTakeoverSchema.safeParse({ reason: 'Sign in', timeoutMinutes: 5, session: 'admin' }).success).toBe(true)
    expect(BrowserRequestTakeoverSchema.safeParse({}).success).toBe(false)
  })

  it('every result that reaches a page ends with the page-health line; one that reaches none has none (BRW-06)', async () => {
    const b = browser()
    b.health.note({ level: 'error', kind: 'console', text: 'boom', pageUrl: 'http://127.0.0.1/app' })
    b.health.note({ level: 'error', kind: 'request', text: '', url: 'http://127.0.0.1/missing.js', method: 'GET', status: 404, pageUrl: 'http://127.0.0.1/app' })
    const snapshot = await executeBrowserToolCommand({ command: 'snapshot', fns: b.fns, sessionId: 's1' })
    expect(snapshot.output).toEndWith('\n\nPage health since the last step: 1 console error, 1 failed request (GET /missing.js 404).')
    // The count starts again with each result
    const again = await executeBrowserToolCommand({ command: ['snapshot'], fns: b.fns, sessionId: 's1' })
    expect(again.output).toEndWith('\n\nPage health since the last step: no errors.')

    b.health.note({ level: 'error', kind: 'page-error', text: 'Uncaught Error: x' })
    for (const command of ['--help', 'windows', 'release']) {
      const result = await executeBrowserToolCommand({ command, fns: b.fns, sessionId: 's1' })
      expect(result.output).not.toContain('Page health')
    }
    // ...and the page error waits for the next result that reaches a page
    const batch = await executeBrowserToolCommand({ command: 'snapshot; snapshot', fns: b.fns, sessionId: 's1' })
    expect(batch.output.match(/Page health/g)?.length).toBe(1)
    expect(batch.output).toEndWith('Page health since the last step: 1 page error.')
  })
})

describe('the agent waits while the user has the browser (Take over)', () => {
  it('a call waits until Give back, then runs and says the page may have changed', async () => {
    const b = browser()
    b.state.takeover = { kind: 'user', since: Date.now() }
    let polls = 0
    b.setOnPoll(() => {
      polls++
      expect(b.calls).toEqual([]) // nothing ran while the user had it
      if (polls === 5) b.end('done', 'panel')
    })
    const result = await executeBrowserToolCommand({ command: 'navigate https://a.example', fns: b.fns, sessionId: 's1' })
    expect(polls).toBeGreaterThanOrEqual(5)
    expect(b.calls).toEqual(['navigate https://a.example'])
    expect(result.output.startsWith('The user took over browser session "main" and gave it back. The page may have changed while they had it: take a fresh snapshot before you use earlier refs.\n\n')).toBe(true)
    expect(b.state.ended).toBeNull()
  })

  it('BRW-13: the waiting call names itself on every poll, so the panel can say what the agent waits to do', async () => {
    const b = browser()
    b.state.takeover = { kind: 'user', since: Date.now() }
    let polls = 0
    b.setOnPoll(() => { if (++polls === 2) b.end('done', 'panel') })
    await executeBrowserToolCommand({ command: 'navigate https://a.example', fns: b.fns, sessionId: 's1' })
    const statuses = b.actions.filter(a => a.op === 'status')
    expect(statuses.length).toBeGreaterThanOrEqual(2)
    for (const action of statuses) expect(action).toEqual({ op: 'status', awaiting: { command: 'navigate', target: 'a.example' } })
  })

  it('a chat message hands it back, and the note says to read the message', async () => {
    const b = browser()
    b.state.takeover = { kind: 'user', since: Date.now() }
    b.setOnPoll(() => b.end('done', 'message'))
    const result = await executeBrowserToolCommand({ command: 'navigate https://a.example', fns: b.fns, sessionId: 's1', browserSession: 'main' })
    expect(result.output).toStartWith('The user sent you a message while they had browser session "main", which hands it back to you.')
  })

  it('a call that waits the whole time fails without running', async () => {
    process.env.NEXGILE_BROWSER_TAKEOVER_WAIT_MS = '60'
    try {
      const b = browser()
      b.state.takeover = { kind: 'user', since: Date.now() }
      await expect(executeBrowserToolCommand({ command: 'navigate https://a.example', fns: b.fns, sessionId: 's1' }))
        .rejects.toThrow('The user still has browser session "main" after 1 minute, so this call did not run.')
      expect(b.calls).toEqual([])
    } finally {
      delete process.env.NEXGILE_BROWSER_TAKEOVER_WAIT_MS
    }
  })

  it('--help never waits', async () => {
    const b = browser()
    b.state.takeover = { kind: 'user', since: Date.now() }
    const result = await executeBrowserToolCommand({ command: '--help', fns: b.fns, sessionId: 's1' })
    expect(result.output).toContain('browser_tool command help')
  })
})

describe('browser_request_takeover', () => {
  it('Done: the result says so, with a fresh snapshot and the page-health line', async () => {
    const b = browser()
    b.setOnPoll(() => {
      // While the user has the page, it logs an error and a request fails
      b.health.note({ level: 'error', kind: 'console', text: 'while the user had it' })
      b.health.note({ level: 'error', kind: 'request', text: '', url: 'http://127.0.0.1/api/items', method: 'GET', status: 500, pageUrl: 'http://127.0.0.1/app' })
      b.end('done', 'panel')
    })
    const result = await executeBrowserTakeoverRequest({ reason: 'Sign in with your SSO account', timeoutMinutes: 5, fns: b.fns })
    const request = b.actions.find(a => a.op === 'request') as Extract<BrowserTakeoverAction, { op: 'request' }>
    expect(request.reason).toBe('Sign in with your SSO account')
    expect(request.expiresAt - Date.now()).toBeGreaterThan(4 * 60_000)
    expect(result.output).toStartWith('The user took over browser session "main" and pressed Done. What you asked: Sign in with your SSO account\n\nThe page may have changed while they drove it; the snapshot below is current. Continue from it.')
    expect(b.calls).toContain('snapshot')
    expect(result.output).toContain('@e1')
    expect(result.output).toEndWith('Page health since the last step: 1 console error, 1 failed request (GET /api/items 500).')
    expect(b.state.ended).toBeNull()
  })

  it('Skip: the agent is told not to ask again', async () => {
    const b = browser()
    b.setOnPoll(() => b.end('skipped', 'panel'))
    const result = await executeBrowserTakeoverRequest({ reason: 'Solve the CAPTCHA', fns: b.fns })
    expect(result.output).toBe('The user skipped your request to take over browser session "main" (Solve the CAPTCHA). Do not ask again for the same thing: mark what needed it as NOT VERIFIED and go on with what does not need it.')
    expect(b.calls).not.toContain('snapshot')
  })

  it('Stop in the chat ends the request: the wait ends with no snapshot (BRW03-021)', async () => {
    const b = browser()
    b.setOnPoll(() => b.end('skipped', 'stopped'))
    const result = await executeBrowserTakeoverRequest({ reason: 'Sign in', fns: b.fns })
    expect(result.output).toBe('The user stopped the turn while you waited for them to take over browser session "main" (Sign in), which ended the request. Do not ask again unless they ask you to.')
    expect(b.calls).not.toContain('snapshot')
  })

  it('a chat message or closing the panel hands it back with its own words', async () => {
    const byMessage = browser()
    byMessage.setOnPoll(() => byMessage.end('done', 'message'))
    expect((await executeBrowserTakeoverRequest({ reason: 'Check the layout', fns: byMessage.fns })).output)
      .toStartWith('The user sent you a message instead of pressing Done, which hands browser session "main" back to you.')
    const byClosing = browser()
    byClosing.setOnPoll(() => byClosing.end('done', 'panel-closed'))
    expect((await executeBrowserTakeoverRequest({ reason: 'Check the layout', fns: byClosing.fns })).output)
      .toStartWith('The user closed the Browser panel while they had browser session "main", which hands it back to you.')
  })

  it('no answer in time: back with the agent, or still the user\'s while they act in the page', async () => {
    const idle = browser()
    idle.setOnPoll(() => { idle.state.takeover!.expiresAt = Date.now() - 1 })
    const expired = await executeBrowserTakeoverRequest({ reason: 'Enter the code', timeoutMinutes: 1, fns: idle.fns })
    expect(expired.output).toStartWith('Nobody took over browser session "main" within 1 minute (Enter the code). The session is back with you; the snapshot below is current.')
    expect(idle.actions.some(a => a.op === 'expire' && !a.keep)).toBe(true)

    const busy = browser()
    busy.setOnPoll(() => { busy.state.takeover!.expiresAt = Date.now() - 1; busy.state.takeover!.lastUserInputAt = Date.now() - 5_000 })
    const kept = await executeBrowserTakeoverRequest({ reason: 'Enter the code', timeoutMinutes: 2, fns: busy.fns })
    expect(kept.output).toStartWith('No answer within 2 minutes, but the user is still working in browser session "main" (they acted in it less than a minute ago), so it stays theirs.')
    expect(busy.state.takeover?.kind).toBe('user')
  })

  it('a session closed while the user had it says the next call starts it over', async () => {
    const b = browser()
    b.setOnPoll(() => { b.state.exists = false; b.state.takeover = null })
    const result = await executeBrowserTakeoverRequest({ reason: 'Sign in', fns: b.fns })
    expect(result.output).toBe('Browser session "main" was closed while the user had it (from the Browser panel, or the task ended). Your next call on it starts a new, empty session.')
  })

  it('needs a reason, and a browser the user can take over', async () => {
    const b = browser()
    await expect(executeBrowserTakeoverRequest({ reason: '  ', fns: b.fns })).rejects.toThrow('needs a reason')
    await expect(executeBrowserTakeoverRequest({ reason: 'Sign in', fns: { ...b.fns, takeover: undefined } })).rejects.toThrow('Nobody can take over this browser')
  })

  it('names the session it hands over', async () => {
    const b = browser()
    const named = { ...b.fns, forSession: () => b.fns }
    b.setOnPoll(() => b.end('skipped', 'panel'))
    const result = await executeBrowserTakeoverRequest({ reason: 'Sign in', browserSession: 'admin', fns: named })
    expect(result.output).toContain('browser session "admin"')
  })

  it('is offered next to browser_tool by createBrowserTools', async () => {
    const b = browser()
    b.setOnPoll(() => b.end('skipped', 'panel'))
    const tools = createBrowserTools({ sessionId: 's1', getBrowserPaneFns: () => b.fns }) as any[]
    expect(tools.map(t => t.name)).toEqual(['browser_tool', 'browser_request_takeover', 'browser_handle_dialog'])
    const result = await tools[1].handler({ reason: 'Sign in' })
    expect(result.content[0].text).toContain('The user skipped your request')
  })
})

describe('a security check is handed over through the same takeover state', () => {
  it('navigate hands the page to the user as a challenge, and the next call waits for Done', async () => {
    const b = browser()
    b.fns.detectChallenge = async () => ({ detected: true, provider: 'cloudflare', signals: ['title'] })
    const first = await executeBrowserToolCommand({ command: 'navigate https://a.example', fns: b.fns, sessionId: 's1' })
    expect(first.output).toContain('Security verification detected (cloudflare).')
    expect(first.output).toContain('your next browser call waits until they press Done')
    expect(b.state.takeover?.kind).toBe('challenge')
    expect(b.state.takeover?.reason).toBe('Complete the security check (cloudflare) on this page, then press Done.')
    expect(b.calls).not.toContain('release')

    b.fns.detectChallenge = async () => ({ detected: false, provider: 'none', signals: [] })
    b.setOnPoll(() => b.end('done', 'panel'))
    const next = await executeBrowserToolCommand({ command: 'snapshot', fns: b.fns, sessionId: 's1' })
    expect(next.output).toStartWith('The user finished the security check in browser session "main" and gave it back. Take a fresh snapshot to continue.')
  })

  it('without a takeover (the user\'s Chrome) it shows the window as before', async () => {
    const b = browser()
    const chrome = { ...b.fns, takeover: undefined, detectChallenge: async () => ({ detected: true, provider: 'recaptcha', signals: ['iframe'] }) }
    const result = await executeBrowserToolCommand({ command: 'navigate https://a.example', fns: chrome, sessionId: 's1' })
    expect(result.output).toContain('Browser shown — please complete the verification check.')
    expect(b.calls).toContain('release')
  })
})

describe('browser_request_takeover with record (BRW-09)', () => {
  it('asks for a recording by name, and Done gives the saved journey test and its code', async () => {
    const b = browser()
    b.setOnPoll(() => {
      b.end('done', 'panel')
      b.state.ended!.recording = { saved: { path: '/p/e2e/sign-in.spec.ts', relative: 'e2e/sign-in.spec.ts', variables: ['E2E_ADMIN_EMAIL', 'E2E_ADMIN_PASSWORD'], stepCount: 4, code: "test('sign in', async ({ page }) => {})\n" } }
    })
    const result = await executeBrowserTakeoverRequest({ reason: 'Sign in as the admin, then press Done', record: true, name: '  sign   in ', fns: b.fns })
    const request = b.actions.find(a => a.op === 'request') as Extract<BrowserTakeoverAction, { op: 'request' }>
    expect(request.record).toEqual({ name: 'sign in' })
    expect(result.output).toContain('Recorded 4 steps and saved them as the journey test e2e/sign-in.spec.ts. It reads E2E_ADMIN_EMAIL, E2E_ADMIN_PASSWORD from the environment, never a password.')
    expect(result.output).toContain('run_journeys (files: ["e2e/sign-in.spec.ts"])')
    expect(result.output).toContain("```ts\ntest('sign in', async ({ page }) => {})\n```")
  })

  it('Skip says nothing was saved; a plain request records nothing', async () => {
    const b = browser()
    b.setOnPoll(() => {
      b.end('skipped', 'panel')
      b.state.ended!.recording = { notSaved: 'the user skipped the request, so the recording was dropped' }
    })
    const result = await executeBrowserTakeoverRequest({ reason: 'Show me the checkout', record: true, fns: b.fns })
    expect(result.output).toContain('No journey test was saved: the user skipped the request, so the recording was dropped.')

    const plain = browser()
    plain.setOnPoll(() => plain.end('done', 'panel'))
    const done = await executeBrowserTakeoverRequest({ reason: 'Sign in', fns: plain.fns })
    expect((plain.actions.find(a => a.op === 'request') as Extract<BrowserTakeoverAction, { op: 'request' }>).record).toBeUndefined()
    expect(done.output).not.toContain('journey test')
  })

  it('the tool schema takes record and a name', () => {
    expect(BrowserRequestTakeoverSchema.safeParse({ reason: 'Show me', record: true, name: 'checkout' }).success).toBe(true)
  })
})
