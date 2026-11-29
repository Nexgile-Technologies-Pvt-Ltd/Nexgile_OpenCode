/**
 * BRW-02: named browser sessions. browser_tool's `session` argument picks one of the task's
 * browser sessions; a call on a session that ended (closed by the user, or lost) starts it over
 * and says so; a call whose session is lost while it runs says what to do next.
 */

import { describe, expect, it } from 'bun:test'
import { BrowserToolSchema } from '@nexgile/session-tools-core'
import { createBrowserTools, type BrowserPaneFns } from '../browser-tools'
import { executeBrowserToolCommand } from '../browser-tool-runtime'
import {
  BROWSER_SESSION_NAME_PATTERN,
  DEFAULT_BROWSER_SESSION,
  browserSessionLostError,
  browserSessionStartsOverNote,
  isValidBrowserSessionName,
  normalizeBrowserSessionName,
} from '@nexgile/protocol/browser-sessions'

type Ended = { reason: 'closed' | 'lost'; detail?: string } | null

/** A browser session's functions: navigate records the session, and its end note can be set. */
function sessionFns(name: string, calls: string[], ends: Map<string, Ended>, all: Map<string, BrowserPaneFns>): BrowserPaneFns {
  const fail = async (): Promise<never> => { throw new Error('not used') }
  const fns: BrowserPaneFns = {
    openPanel: async () => ({ instanceId: `browser-${name}` }),
    navigate: async (url: string) => {
      calls.push(`${name} navigate ${url}`)
      if (url.includes('crash')) {
        ends.set(name, { reason: 'lost', detail: 'the page process crashed' })
        throw new Error('Object has been destroyed')
      }
      return { url, title: `Page in ${name}` }
    },
    snapshot: async () => ({ url: 'about:blank', title: '', nodes: [] }),
    click: fail, clickAt: fail, drag: fail, fill: fail, type: fail, select: fail,
    setClipboard: fail, getClipboard: fail, screenshot: fail, screenshotRegion: fail,
    getConsoleLogs: async () => [], windowResize: fail, getNetworkLogs: async () => [], waitFor: fail,
    sendKey: fail, getDownloads: async () => [], upload: fail, scroll: fail, goBack: fail, goForward: fail,
    evaluate: async () => null,
    focusWindow: fail, releaseControl: fail, closeWindow: fail, hideWindow: fail,
    listWindows: async () => [],
    detectChallenge: async () => ({ detected: false, provider: 'none', signals: [] }),
    forSession: (other: string) => {
      let target = all.get(other)
      if (!target) {
        target = sessionFns(other, calls, ends, all)
        all.set(other, target)
      }
      return target
    },
    takeSessionEnd: async (options) => {
      const ended = ends.get(name) ?? null
      if (ended && options?.consume !== false) ends.delete(name)
      return ended
    },
  }
  return fns
}

function browser() {
  const calls: string[] = []
  const ends = new Map<string, Ended>()
  const all = new Map<string, BrowserPaneFns>()
  const main = sessionFns(DEFAULT_BROWSER_SESSION, calls, ends, all)
  all.set(DEFAULT_BROWSER_SESSION, main)
  return { calls, ends, main }
}

describe('browser session names', () => {
  it('defaults to "main" and accepts a letter followed by up to 31 letters, digits, - or _', () => {
    expect(normalizeBrowserSessionName(undefined)).toBe('main')
    expect(normalizeBrowserSessionName('  ')).toBe('main')
    expect(normalizeBrowserSessionName(' admin ')).toBe('admin')
    expect(isValidBrowserSessionName('admin')).toBe(true)
    expect(isValidBrowserSessionName('user_2-b')).toBe(true)
    expect(isValidBrowserSessionName('a'.repeat(32))).toBe(true)
    expect(isValidBrowserSessionName('a'.repeat(33))).toBe(false)
    expect(isValidBrowserSessionName('2nd')).toBe(false)
    expect(isValidBrowserSessionName('../x')).toBe(false)
    expect(isValidBrowserSessionName('with space')).toBe(false)
  })

  it('the tool schemas offer the optional session argument with the same pattern', () => {
    expect(BrowserToolSchema.safeParse({ command: 'snapshot' }).success).toBe(true)
    expect(BrowserToolSchema.safeParse({ command: 'snapshot', session: 'admin' }).success).toBe(true)
    expect(BrowserToolSchema.safeParse({ command: 'snapshot', session: '../x' }).success).toBe(false)
    expect(BrowserToolSchema.shape.session.description).toContain('own cookies')
    expect(String(BROWSER_SESSION_NAME_PATTERN)).toBe(String(/^[A-Za-z][A-Za-z0-9_-]{0,31}$/))
  })
})

describe('executeBrowserToolCommand with sessions (BRW-02)', () => {
  it('runs a call without a session in "main" and a named one in its own session', async () => {
    const { calls, main } = browser()
    await executeBrowserToolCommand({ command: 'navigate https://a.example', fns: main, sessionId: 's1' })
    await executeBrowserToolCommand({ command: 'navigate https://b.example', fns: main, sessionId: 's1', browserSession: 'admin' })
    await executeBrowserToolCommand({ command: 'navigate https://c.example', fns: main, sessionId: 's1', browserSession: 'main' })
    expect(calls).toEqual([
      'main navigate https://a.example',
      'admin navigate https://b.example',
      'main navigate https://c.example',
    ])
  })

  it('refuses a session name it cannot use', async () => {
    const { main } = browser()
    await expect(executeBrowserToolCommand({ command: 'snapshot', fns: main, sessionId: 's1', browserSession: '9lives' }))
      .rejects.toThrow('"9lives" is not a browser session name')
  })

  it('a browser with a single session (the user\'s Chrome) refuses a named one and keeps "main"', async () => {
    const { main } = browser()
    const single: BrowserPaneFns = { ...main, forSession: undefined }
    await expect(executeBrowserToolCommand({ command: 'snapshot', fns: single, sessionId: 's1', browserSession: 'admin' }))
      .rejects.toThrow('This browser has a single session')
    const result = await executeBrowserToolCommand({ command: 'navigate https://a.example', fns: single, sessionId: 's1' })
    expect(result.output).toContain('a.example')
  })

  it('the call after the user closed a session starts it over with the note, once', async () => {
    const { ends, main } = browser()
    ends.set('admin', { reason: 'closed' })
    const first = await executeBrowserToolCommand({ command: 'navigate https://a.example', fns: main, sessionId: 's1', browserSession: 'admin' })
    expect(first.output.startsWith('The user closed session "admin" in the Browser panel; this call starts it again, empty.\n\n')).toBe(true)
    expect(first.output).toContain('a.example')
    const second = await executeBrowserToolCommand({ command: 'navigate https://a.example', fns: main, sessionId: 's1', browserSession: 'admin' })
    expect(second.output).not.toContain('closed session')
  })

  it('closing "main" says the saved sign-ins stay', async () => {
    const { ends, main } = browser()
    ends.set('main', { reason: 'closed' })
    const result = await executeBrowserToolCommand({ command: 'navigate https://a.example', fns: main, sessionId: 's1' })
    expect(result.output).toStartWith('The user closed session "main" in the Browser panel; this call starts it again with no pages open.')
    expect(result.output).toContain('saved sign-ins and imported cookies are still there')
  })

  it('a session lost during a call fails with what to do, and the next call starts over with the note', async () => {
    const { ends, main } = browser()
    await expect(executeBrowserToolCommand({ command: 'navigate https://crash.example', fns: main, sessionId: 's1', browserSession: 'shop' }))
      .rejects.toThrow('The browser session "shop" was lost (the page process crashed). Call the tool again to start a new one.')
    expect(ends.get('shop')?.reason).toBe('lost')
    const next = await executeBrowserToolCommand({ command: 'navigate https://a.example', fns: main, sessionId: 's1', browserSession: 'shop' })
    expect(next.output).toStartWith('This session starts over in a new browser: the browser closed unexpectedly, so the pages, cookies, storage and tabs it had are gone.')
    expect(ends.has('shop')).toBe(false)
  })

  it('an ordinary failure is not reported as a lost session', async () => {
    const { main } = browser()
    await expect(executeBrowserToolCommand({ command: 'click @e1', fns: main, sessionId: 's1', browserSession: 'shop' }))
      .rejects.toThrow('not used')
  })

  it('createBrowserTools passes the session argument through', async () => {
    const { calls, main } = browser()
    const [tool] = createBrowserTools({ sessionId: 's1', getBrowserPaneFns: () => main }) as any[]
    const result = await tool.handler({ command: 'navigate https://a.example', session: 'guest' })
    expect(result.isError).toBeUndefined()
    expect(calls).toEqual(['guest navigate https://a.example'])
  })

  it('the notes match the reference wording', () => {
    expect(browserSessionStartsOverNote('admin', 'closed')).toBe('The user closed session "admin" in the Browser panel; this call starts it again, empty.')
    expect(browserSessionStartsOverNote('admin', 'lost')).toBe('This session starts over in a new browser: the browser closed unexpectedly, so the pages, cookies, storage and tabs it had are gone. Sign in or set things up again before you check anything that needs them.')
    expect(browserSessionLostError('main', 'gone')).toBe('The browser session "main" was lost (gone). Call the tool again to start a new one.')
  })
})
