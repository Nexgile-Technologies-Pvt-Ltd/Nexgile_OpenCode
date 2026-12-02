/**
 * BRW-05: the agent's runtime tells the browser each command it runs, for the step rail: one step
 * per command of a batch, how it ended, and nothing for help. A browser that cannot list steps
 * never fails a command.
 */
import { describe, expect, it } from 'bun:test'
import type { BrowserPaneFns } from '../browser-tools'
import { executeBrowserToolCommand } from '../browser-tool-runtime'
import type { BrowserStepAction } from '@nexgile/protocol/browser-steps'

function browser(options: { failRecord?: boolean } = {}) {
  const actions: BrowserStepAction[] = []
  let next = 0
  const fail = async (): Promise<never> => { throw new Error('Element @e9 not found.') }
  const fns: BrowserPaneFns = {
    recordStep: async (action) => {
      if (options.failRecord) throw new Error('old desktop app')
      actions.push(action)
      return action.op === 'start' ? { id: `s${++next}` } : { id: action.id ?? '' }
    },
    openPanel: async () => ({ instanceId: 'b1' }),
    navigate: async (url: string) => ({ url, title: 'Page' }),
    snapshot: async () => ({ url: 'http://127.0.0.1/app', title: 'App', nodes: [{ ref: '@e1', role: 'textbox', name: 'Email' }] }),
    click: fail, clickAt: fail, drag: fail,
    fill: async () => {},
    type: fail, select: fail, setClipboard: fail, getClipboard: fail,
    screenshot: fail, screenshotRegion: fail,
    getConsoleLogs: async () => [], windowResize: fail, getNetworkLogs: async () => [],
    waitFor: fail, sendKey: async () => {}, getDownloads: async () => [], upload: fail, scroll: fail, goBack: fail, goForward: fail,
    evaluate: async () => ({ url: 'http://127.0.0.1/app', title: 'App', viewportWidth: 800, viewportHeight: 600, documentWidth: 800, documentHeight: 600, scrollX: 0, scrollY: 0, maxScrollX: 0, maxScrollY: 0, activeElementTag: 'input' }),
    focusWindow: fail, releaseControl: fail, closeWindow: fail, hideWindow: fail,
    listWindows: async () => [],
    detectChallenge: async () => ({ detected: false, provider: 'none', signals: [] }),
  }
  return { fns, actions }
}

describe('browser steps from the runtime (BRW-05)', () => {
  it('records each command of a batch as a step that starts and ends, with the failure of the one that failed', async () => {
    const { fns, actions } = browser()
    await expect(executeBrowserToolCommand({ command: 'fill @e1 hello; key Enter; click @e9', fns, sessionId: 's1' })).rejects.toThrow('Command 3 of 3 failed')
    expect(actions.map(a => a.op === 'start' ? `start ${a.command.join(' ')}` : `finish ${a.id} ${a.ok}`)).toEqual([
      'start fill @e1 hello',
      'finish s1 true',
      'start key Enter',
      'finish s2 true',
      'start click @e9',
      'finish s3 false',
    ])
    const failed = actions.at(-1) as Extract<BrowserStepAction, { op: 'finish' }>
    expect(failed.error).toBe('Element @e9 not found.')
    expect(failed.command).toEqual(['click', '@e9'])
    expect(typeof failed.startedAt).toBe('number')
  })

  it('array mode is one step; help is none', async () => {
    const { fns, actions } = browser()
    await executeBrowserToolCommand({ command: ['snapshot'], fns, sessionId: 's1' })
    await executeBrowserToolCommand({ command: '--help', fns, sessionId: 's1' })
    expect(actions.map(a => a.op)).toEqual(['start', 'finish'])
  })

  it('a browser that cannot record steps still runs the command', async () => {
    const { fns } = browser({ failRecord: true })
    const result = await executeBrowserToolCommand({ command: 'snapshot', fns, sessionId: 's1' })
    expect(result.output).toContain('Email')
  })
})
