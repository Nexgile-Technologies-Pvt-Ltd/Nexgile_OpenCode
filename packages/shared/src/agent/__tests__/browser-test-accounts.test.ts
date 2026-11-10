/**
 * BRW-12: on the agent's side, a test account is typed by NAME and the browser swaps the value in.
 * Navigation results carry the browser's notes (the names, a restored sign-in), and every result or
 * error that echoes a typed value shows its name instead.
 */

import { describe, expect, it } from 'bun:test'
import type { BrowserPaneFns } from '../browser-tools'
import { executeBrowserToolCommand } from '../browser-tool-runtime'

const SECRET = 'pw-Staging-7731!'

function browser() {
  const typed: string[] = []
  const fail = async (): Promise<never> => { throw new Error('not used') }
  const fns: BrowserPaneFns = {
    openPanel: async () => ({ instanceId: 'b1' }),
    navigate: async (url: string) => ({ url, title: 'Sign in', notes: ['Test accounts of this project (.nexgile/browser.json). …\n- staging (staging, http://127.0.0.1:4200): STAGING_ADMIN_EMAIL (admin@shop.example), STAGING_ADMIN_PASSWORD'] }),
    // The browser types the value behind the name; the page then echoes it
    snapshot: async () => ({ url: 'http://127.0.0.1:4200/login', title: 'Sign in', nodes: [{ ref: '@e1', role: 'textbox', name: 'Password', value: typed.at(-1) ?? '' }] }),
    click: fail, clickAt: fail, drag: fail,
    fill: async (_ref, value) => { typed.push(value === 'STAGING_ADMIN_PASSWORD' ? SECRET : value) },
    type: async (text) => { typed.push(text === 'STAGING_ADMIN_PASSWORD' ? SECRET : text) },
    select: fail, setClipboard: fail, getClipboard: fail, screenshot: fail, screenshotRegion: fail,
    getConsoleLogs: async () => [], windowResize: fail, getNetworkLogs: async () => [],
    waitFor: fail, sendKey: fail, getDownloads: async () => [], upload: fail, scroll: fail, goBack: fail, goForward: fail,
    evaluate: async (expression: string) => {
      if (expression.includes('throw')) throw new Error(`Uncaught Error: bad value ${SECRET}`)
      if (expression.includes('value')) return SECRET
      return { url: 'http://127.0.0.1:4200/login', title: 'Sign in', viewportWidth: 1, viewportHeight: 1, documentWidth: 1, documentHeight: 1, scrollX: 0, scrollY: 0, maxScrollX: 0, maxScrollY: 0 }
    },
    focusWindow: fail, releaseControl: fail, closeWindow: fail, hideWindow: fail,
    listWindows: async () => [],
    detectChallenge: async () => ({ detected: false, provider: 'none', signals: [] }),
    redactSecrets: async (text) => text.split(SECRET).join('[STAGING_ADMIN_PASSWORD]'),
  }
  return { fns, typed }
}

describe('test accounts typed by name (BRW-12)', () => {
  it('a navigation result lists the names the agent may type', async () => {
    const b = browser()
    const result = await executeBrowserToolCommand({ command: 'navigate http://127.0.0.1:4200/login', fns: b.fns, sessionId: 's1' })
    expect(result.output).toContain('STAGING_ADMIN_PASSWORD')
    expect(result.output).toContain('STAGING_ADMIN_EMAIL (admin@shop.example)')
  })

  it('the name goes to the browser; nothing the agent reads afterwards holds the value', async () => {
    const b = browser()
    await executeBrowserToolCommand({ command: 'fill @e1 STAGING_ADMIN_PASSWORD', fns: b.fns, sessionId: 's1' })
    expect(b.typed).toEqual([SECRET])
    const snapshot = await executeBrowserToolCommand({ command: 'snapshot', fns: b.fns, sessionId: 's1' })
    expect(snapshot.output).not.toContain(SECRET)
    const evaluated = await executeBrowserToolCommand({ command: ['evaluate', 'document.querySelector("input").value'], fns: b.fns, sessionId: 's1' })
    expect(evaluated.output).toContain('[STAGING_ADMIN_PASSWORD]')
    expect(evaluated.output).not.toContain(SECRET)
    const error = await executeBrowserToolCommand({ command: ['evaluate', 'throw 1'], fns: b.fns, sessionId: 's1' }).catch((e: Error) => e)
    expect(error).toBeInstanceOf(Error)
    expect((error as Error).message).not.toContain(SECRET)
    expect((error as Error).message).toContain('[STAGING_ADMIN_PASSWORD]')
  })
})
