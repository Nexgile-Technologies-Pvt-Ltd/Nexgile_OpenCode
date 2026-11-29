/**
 * BRW-04: Pause, Step and Resume on the agent's side. While the user paused the agent's browser
 * calls on a session, a call waits in front of the browser (named in the session bar) until Step
 * lets exactly it through or Resume ends the pause; the call already under way when Pause was
 * pressed finishes normally. The fake below keeps the gate as the main process does.
 */

import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import type { BrowserPaneFns } from '../browser-tools'
import { executeBrowserTakeoverRequest, executeBrowserToolCommand } from '../browser-tool-runtime'
import {
  describeBrowserHeldCommand,
  type BrowserHeldCall,
  type BrowserTakeoverAction,
  type BrowserTakeoverState,
  type BrowserTakeoverStatus,
} from '@nexgile/protocol/browser-takeover'

beforeAll(() => {
  process.env.NEXGILE_BROWSER_TAKEOVER_POLL_MS = '5'
})
afterAll(() => {
  delete process.env.NEXGILE_BROWSER_TAKEOVER_POLL_MS
  delete process.env.NEXGILE_BROWSER_PAUSE_WAIT_MS
})

const tick = (ms = 20) => new Promise<void>(resolve => setTimeout(resolve, ms))

/** A fake browser with the main process's Pause gate; the test presses Pause, Step and Resume. */
function browser() {
  const pause = {
    paused: false,
    stepArmed: false,
    waiters: [] as Array<{ id: string; call: BrowserHeldCall }>,
    released: new Map<string, 'step' | 'resume'>(),
  }
  const state = { exists: true, takeover: null as BrowserTakeoverState | null }
  const calls: string[] = []
  const actions: BrowserTakeoverAction[] = []
  let next = 1
  const status = (): BrowserTakeoverStatus => ({
    exists: state.exists,
    takeover: state.takeover,
    ended: null,
    pause: { paused: pause.paused, held: pause.waiters[0]?.call ?? null },
  })
  const fail = async (): Promise<never> => { throw new Error('not used') }
  /** Each call stays "under way" until the test lets it finish. */
  let gateOpen: Promise<void> = Promise.resolve()
  const fns: BrowserPaneFns = {
    openPanel: async () => ({ instanceId: 'b1' }),
    navigate: async (url: string) => { await gateOpen; calls.push(`navigate ${url}`); return { url, title: 'Page' } },
    snapshot: async () => { calls.push('snapshot'); return { url: 'http://127.0.0.1/app', title: 'App', nodes: [{ ref: '@e1', role: 'button', name: 'Continue' }] } },
    click: async (ref: string) => { calls.push(`click ${ref}`); return { ref, role: 'button', name: 'Continue', clickedAt: { x: 1, y: 1 } } as any },
    clickAt: fail, drag: fail, fill: fail, type: fail, select: fail,
    setClipboard: fail, getClipboard: fail, screenshot: fail, screenshotRegion: fail,
    getConsoleLogs: async () => [], windowResize: fail, getNetworkLogs: async () => [],
    waitFor: fail, sendKey: fail, getDownloads: async () => [], upload: fail, scroll: fail, goBack: fail, goForward: fail,
    evaluate: async () => null,
    focusWindow: fail,
    releaseControl: async () => ({ action: 'released' as const, affectedIds: [] }),
    closeWindow: fail, hideWindow: fail,
    listWindows: async () => [],
    detectChallenge: async () => ({ detected: false, provider: 'none', signals: [] }),
    takeover: async (action) => {
      actions.push(action)
      if (action.op === 'gate') {
        if (!state.exists) return status()
        if (action.holdId) {
          const how = pause.released.get(action.holdId)
          if (how) { pause.released.delete(action.holdId); return { ...status(), gate: { pass: true, how } } }
          if (pause.waiters.some(w => w.id === action.holdId)) return { ...status(), gate: { pass: false, holdId: action.holdId } }
        }
        if (!pause.paused) return { ...status(), gate: { pass: true } }
        if (pause.stepArmed) { pause.stepArmed = false; return { ...status(), gate: { pass: true, how: 'step' } } }
        const id = action.holdId ?? `h${next++}`
        pause.waiters.push({ id, call: { ...action.call, since: Date.now() } })
        return { ...status(), gate: { pass: false, holdId: id } }
      }
      if (action.op === 'unhold') {
        pause.waiters = pause.waiters.filter(w => w.id !== action.holdId)
        return status()
      }
      if (action.op === 'request') {
        state.takeover = { kind: 'request', reason: action.reason, since: Date.now(), expiresAt: action.expiresAt }
        return status()
      }
      return status()
    },
  }
  return {
    calls, actions, fns, pause, state,
    press: {
      pause: () => { pause.paused = true; pause.stepArmed = false },
      step: () => {
        const w = pause.waiters.shift()
        if (w) pause.released.set(w.id, 'step')
        else pause.stepArmed = true
      },
      resume: () => {
        pause.paused = false
        for (const w of pause.waiters.splice(0)) pause.released.set(w.id, 'resume')
      },
    },
    holdUnderWay: () => { let release!: () => void; gateOpen = new Promise<void>(r => { release = r }); return release },
  }
}

describe('describeBrowserHeldCommand', () => {
  it('names the command and what it acts on, never what is typed', () => {
    expect(describeBrowserHeldCommand(['click', '@e5'])).toEqual({ command: 'click', target: '@e5' })
    expect(describeBrowserHeldCommand(['navigate', 'https://www.example.com/a'])).toEqual({ command: 'navigate', target: 'example.com/a' })
    expect(describeBrowserHeldCommand(['fill', '@e2', 'hunter2'])).toEqual({ command: 'fill', target: '@e2' })
    expect(describeBrowserHeldCommand(['type', 'secret text'])).toEqual({ command: 'type' })
    expect(describeBrowserHeldCommand(['evaluate', 'document.cookie'])).toEqual({ command: 'evaluate' })
    expect(describeBrowserHeldCommand(['SNAPSHOT'])).toEqual({ command: 'snapshot' })
    expect(describeBrowserHeldCommand(['find', 'x'.repeat(200)]).target).toHaveLength(80)
  })
})

describe('Pause, Step and Resume (BRW-04)', () => {
  it('Pause holds the next call and shows which action waits; nothing runs until Step', async () => {
    const b = browser()
    b.press.pause()
    const running = executeBrowserToolCommand({ command: 'click @e1; snapshot', fns: b.fns, sessionId: 's1' })
    await tick(40)
    expect(b.calls).toEqual([])
    expect(b.pause.waiters.map(w => w.call)).toEqual([expect.objectContaining({ command: 'click', target: '@e1' })])

    b.press.step()
    const result = await running
    // The call ran (a batch is one call; it stops after a click that may navigate), and the result says it ran because of Step
    expect(b.calls).toEqual(['click @e1'])
    expect(result.output).toStartWith('The user is stepping through your browser actions on session "main" in the Browser panel: this call ran when they pressed Step, and the next one waits for them too.')
  })

  it('Step runs exactly one call and holds the next', async () => {
    const b = browser()
    b.press.pause()
    const first = executeBrowserToolCommand({ command: 'click @e1', fns: b.fns, sessionId: 's1' })
    await tick()
    b.press.step()
    await first
    expect(b.calls).toEqual(['click @e1'])

    const second = executeBrowserToolCommand({ command: 'snapshot', fns: b.fns, sessionId: 's1' })
    await tick(40)
    expect(b.calls).toEqual(['click @e1'])
    expect(b.pause.waiters[0]?.call.command).toBe('snapshot')

    // Step pressed before the call arrives lets that one through, and only it
    b.press.step()
    await second
    b.press.step()
    await executeBrowserToolCommand({ command: 'snapshot', fns: b.fns, sessionId: 's1' })
    expect(b.calls).toEqual(['click @e1', 'snapshot', 'snapshot'])
    const third = executeBrowserToolCommand({ command: 'click @e1', fns: b.fns, sessionId: 's1' })
    await tick(40)
    expect(b.calls).toHaveLength(3)
    b.press.resume()
    await third
  })

  it('Resume releases; the action under way when Pause was pressed finishes normally', async () => {
    const b = browser()
    const finish = b.holdUnderWay()
    const underWay = executeBrowserToolCommand({ command: 'navigate https://a.example', fns: b.fns, sessionId: 's1' })
    await tick()
    b.press.pause()
    finish()
    const done = await underWay
    expect(b.calls).toEqual(['navigate https://a.example'])
    expect(done.output).not.toContain('paused')

    const held = executeBrowserToolCommand({ command: 'snapshot', fns: b.fns, sessionId: 's1' })
    await tick(40)
    expect(b.calls).toHaveLength(1)
    b.press.resume()
    const result = await held
    expect(b.calls).toEqual(['navigate https://a.example', 'snapshot'])
    expect(result.output).toStartWith('The user had paused your browser actions on session "main" in the Browser panel and pressed Resume: this call waited for that.')

    // Nothing paused: no note
    const plain = await executeBrowserToolCommand({ command: 'snapshot', fns: b.fns, sessionId: 's1' })
    expect(plain.output).not.toContain('paused')
  })

  it('a call that waits too long fails and stops waiting; one whose session closed says so', async () => {
    process.env.NEXGILE_BROWSER_PAUSE_WAIT_MS = '60'
    try {
      const b = browser()
      b.press.pause()
      // Let the call settle before `expect(...).rejects`: on Windows Bun 1.4 waits for a pending
      // promise there without running timers, and this call only ends on its timers (it hung)
      const waited = executeBrowserToolCommand({ command: 'snapshot', fns: b.fns, sessionId: 's1' })
      await waited.catch(() => {})
      await expect(waited).rejects.toThrow('has not pressed Step or Resume for 1 minute, so this call did not run')
      expect(b.pause.waiters).toEqual([])
      expect(b.actions.some(a => a.op === 'unhold')).toBe(true)
      expect(b.calls).toEqual([])
    } finally {
      delete process.env.NEXGILE_BROWSER_PAUSE_WAIT_MS
    }

    const c = browser()
    c.press.pause()
    const closing = executeBrowserToolCommand({ command: 'snapshot', fns: c.fns, sessionId: 's1' })
    await tick()
    c.state.exists = false
    await closing.catch(() => {})
    await expect(closing).rejects.toThrow('closed browser session "main" in the Browser panel while this call waited at Pause')
  })

  it('help is never held, a browser without Pause lets every call through, and a takeover request waits too', async () => {
    const b = browser()
    b.press.pause()
    const help = await executeBrowserToolCommand({ command: '--help', fns: b.fns, sessionId: 's1' })
    expect(help.output).toContain('browser_tool')

    const old = browser()
    old.fns.takeover = async () => ({ exists: true, takeover: null, ended: null })
    await executeBrowserToolCommand({ command: 'snapshot', fns: old.fns, sessionId: 's1' })
    expect(old.calls).toEqual(['snapshot'])

    const request = executeBrowserTakeoverRequest({ reason: 'Sign in', timeoutMinutes: 1, fns: b.fns })
    await tick(40)
    expect(b.pause.waiters[0]?.call.command).toBe('request_takeover')
    expect(b.actions.some(a => a.op === 'request')).toBe(false)
    b.press.resume()
    await tick(40)
    expect(b.actions.some(a => a.op === 'request')).toBe(true)
    b.state.exists = false
    await request
  })
})
