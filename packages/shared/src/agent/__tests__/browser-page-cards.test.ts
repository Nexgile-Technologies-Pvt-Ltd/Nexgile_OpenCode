/**
 * BRW-11: page dialogs, file choosers and field pickers on the agent's side. A dialog holds the
 * page: a click whose handler opens one returns with what the page asks, other calls report it
 * instead of hanging, and `browser_handle_dialog` answers it. A file chooser is answered with
 * `upload <path>` (or `--cancel`), a field picker with `pick <value>`.
 */

import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { BrowserHandleDialogSchema, TOOL_DESCRIPTIONS } from '@nexgile/session-tools-core'
import type { BrowserPaneFns } from '../browser-tools'
import { createBrowserTools } from '../browser-tools'
import { executeBrowserDialogAnswer, executeBrowserToolCommand } from '../browser-tool-runtime'
import type { BrowserPageCard, BrowserPageCardAction, BrowserPageCardStatus } from '@nexgile/protocol/browser-page-cards'

beforeAll(() => {
  process.env.NEXGILE_BROWSER_CARD_POLL_MS = '5'
})
afterAll(() => {
  delete process.env.NEXGILE_BROWSER_CARD_POLL_MS
})

/** A fake browser with a page whose cards the test opens, as the page preload would. */
function browser() {
  const state: { card: BrowserPageCard | null; release: (() => void) | null } = { card: null, release: null }
  const actions: BrowserPageCardAction[] = []
  const calls: string[] = []
  const fail = async (): Promise<never> => { throw new Error('not used') }
  const fns: BrowserPaneFns = {
    openPanel: async () => ({ instanceId: 'b1' }),
    navigate: async (url: string) => ({ url, title: 'Page' }),
    snapshot: async () => { calls.push('snapshot'); return { url: 'http://127.0.0.1/app', title: 'App', nodes: [{ ref: '@e1', role: 'button', name: 'Delete' }] } },
    // A click on "Delete" runs a handler that calls confirm(): it ends only once the dialog is answered
    click: async () => {
      calls.push('click')
      state.card = { type: 'dialog', id: 'd1', kind: 'confirm', message: 'Delete the draft?', origin: 'http://127.0.0.1:4200', since: Date.now() }
      await new Promise<void>((resolve) => { state.release = resolve })
      return { via: 'mouse' as const }
    },
    clickAt: fail, drag: fail, fill: fail, type: fail, select: fail,
    setClipboard: fail, getClipboard: fail, screenshot: fail, screenshotRegion: fail,
    getConsoleLogs: async () => [], windowResize: fail, getNetworkLogs: async () => [],
    waitFor: fail, sendKey: fail, getDownloads: async () => [], upload: fail, scroll: fail, goBack: fail, goForward: fail,
    evaluate: async () => ({ url: 'http://127.0.0.1/app', title: 'App', viewportWidth: 1, viewportHeight: 1, documentWidth: 1, documentHeight: 1, scrollX: 0, scrollY: 0, maxScrollX: 0, maxScrollY: 0 }),
    focusWindow: fail, releaseControl: fail, closeWindow: fail, hideWindow: fail,
    listWindows: async () => [],
    detectChallenge: async () => ({ detected: false, provider: 'none', signals: [] }),
    pageCards: async (action): Promise<BrowserPageCardStatus> => {
      actions.push(action)
      const card = state.card
      if (action.op === 'status') return { exists: true, card }
      if (action.op === 'dialog') {
        if (!card || card.type !== 'dialog') throw new Error('No dialog is open on this page.')
        state.card = null
        state.release?.()
        return { exists: true, card: null, result: action.accept ? 'Accepted the confirm dialog (OK).' : 'Dismissed the confirm dialog (Cancel).' }
      }
      if (action.op === 'upload') {
        if (!card || card.type !== 'file') throw new Error('No file chooser is open.')
        state.card = null
        return { exists: true, card: null, result: action.paths.length ? `Set ${action.paths.length} file(s).` : 'Cancelled the file chooser.' }
      }
      if (!card || card.type !== 'field') throw new Error('No field picker is open.')
      state.card = null
      return { exists: true, card: null, result: `Set the field to ${JSON.stringify(action.value)}.` }
    },
  }
  return { fns, state, actions, calls }
}

describe('page dialogs (BRW-11)', () => {
  it('a click whose handler opens confirm() returns with what the page asks', async () => {
    const b = browser()
    const result = await executeBrowserToolCommand({ command: 'click @e1', fns: b.fns, sessionId: 's1' })
    expect(result.output).toContain('The page opened a dialog while running "click @e1"')
    expect(result.output).toContain('"Delete the draft?"')
    expect(result.output).toContain('from 127.0.0.1:4200')
    expect(result.output).toContain('browser_handle_dialog')
    expect(b.state.card?.type).toBe('dialog')
  })

  it('a call that needs the page reports the open dialog instead of running', async () => {
    const b = browser()
    b.state.card = { type: 'dialog', id: 'd2', kind: 'prompt', message: 'Your name?', defaultValue: 'Ada', since: 1 }
    const result = await executeBrowserToolCommand({ command: 'snapshot', fns: b.fns, sessionId: 's1' })
    expect(result.output).toContain('Nothing was done: the page is waiting for an answer to its prompt dialog')
    expect(result.output).toContain('(default answer "Ada")')
    expect(b.calls).not.toContain('snapshot')
  })

  it('browser_handle_dialog answers it; the page runs again and the click finishes', async () => {
    const b = browser()
    await executeBrowserToolCommand({ command: 'click @e1', fns: b.fns, sessionId: 's1' })
    const answer = await executeBrowserDialogAnswer({ accept: true, fns: b.fns })
    expect(answer.output).toContain('Accepted the confirm dialog (OK).')
    expect(answer.output).toContain('Page: "App" http://127.0.0.1/app')
    expect(b.actions).toContainEqual({ op: 'dialog', accept: true })
    expect(b.state.card).toBeNull()
    // The next call runs normally
    const snapshot = await executeBrowserToolCommand({ command: 'snapshot', fns: b.fns, sessionId: 's1' })
    expect(snapshot.output).toContain('@e1')
  })

  it('passes a prompt answer, and fails clearly without a dialog or a boolean', async () => {
    const b = browser()
    b.state.card = { type: 'dialog', id: 'd3', kind: 'prompt', message: 'Name?', since: 1 }
    await executeBrowserDialogAnswer({ accept: true, promptText: 'Grace', fns: b.fns })
    expect(b.actions).toContainEqual({ op: 'dialog', accept: true, promptText: 'Grace' })
    await expect(executeBrowserDialogAnswer({ accept: true, fns: b.fns })).rejects.toThrow('No dialog is open')
    await expect(executeBrowserDialogAnswer({ accept: 'yes', fns: b.fns })).rejects.toThrow('accept: true or false')
  })

  it('is a tool next to browser_tool with its own schema and description', async () => {
    const b = browser()
    b.state.card = { type: 'dialog', id: 'd4', kind: 'alert', message: 'Saved', since: 1 }
    const tools = createBrowserTools({ sessionId: 's1', getBrowserPaneFns: () => b.fns }) as any[]
    const tool = tools.find(t => t.name === 'browser_handle_dialog')
    expect(tool).toBeDefined()
    expect(BrowserHandleDialogSchema.safeParse({ accept: false }).success).toBe(true)
    expect(BrowserHandleDialogSchema.safeParse({}).success).toBe(false)
    expect(TOOL_DESCRIPTIONS.browser_handle_dialog).toContain('Leave this page?')
    const result = await tool.handler({ accept: false })
    expect(result.content[0].text).toContain('Dismissed')
  })
})

describe('file chooser and field picker cards (BRW-11)', () => {
  it('a result ends with the open file chooser, and upload <path> answers it', async () => {
    const b = browser()
    b.state.card = { type: 'file', id: 'f1', accept: ['.pdf', 'image/*'], multiple: false, directory: false, current: [], label: 'Invoice', since: 1 }
    const snapshot = await executeBrowserToolCommand({ command: 'snapshot', fns: b.fns, sessionId: 's1' })
    expect(snapshot.output).toContain('The page asks for a file for "Invoice"')
    expect(snapshot.output).toContain('It takes: .pdf, image/*')
    const upload = await executeBrowserToolCommand({ command: 'upload /home/me/project/invoice.pdf', fns: b.fns, sessionId: 's1' })
    expect(upload.output).toContain('Set 1 file(s).')
    expect(b.actions).toContainEqual({ op: 'upload', paths: ['/home/me/project/invoice.pdf'] })
  })

  it('upload --cancel cancels the chooser; upload with a ref still sets files directly', async () => {
    const b = browser()
    b.state.card = { type: 'file', id: 'f2', accept: [], multiple: true, directory: false, current: [], since: 1 }
    const result = await executeBrowserToolCommand({ command: 'upload --cancel', fns: b.fns, sessionId: 's1' })
    expect(result.output).toContain('Cancelled the file chooser.')
    expect(b.actions).toContainEqual({ op: 'upload', paths: [] })
    let refUpload: string[] | undefined
    b.fns.upload = async (_ref, paths) => { refUpload = paths }
    await executeBrowserToolCommand({ command: 'upload @e3 /tmp/a.txt', fns: b.fns, sessionId: 's1' })
    expect(refUpload).toEqual(['/tmp/a.txt'])
  })

  it('pick sets a date in its format, a list option by label, and --cancel closes', async () => {
    const b = browser()
    b.state.card = { type: 'field', id: 'p1', kind: 'date', value: '', min: '2026-01-01', clearable: true, label: 'Start', since: 1 }
    const before = await executeBrowserToolCommand({ command: 'snapshot', fns: b.fns, sessionId: 's1' })
    expect(before.output).toContain('A date picker is open for "Start", from 2026-01-01')
    await expect(executeBrowserToolCommand({ command: 'pick 10/11/2026', fns: b.fns, sessionId: 's1' })).rejects.toThrow('use the format 2026-11-10')
    await executeBrowserToolCommand({ command: 'pick 2026-11-10', fns: b.fns, sessionId: 's1' })
    expect(b.actions).toContainEqual({ op: 'pick', value: '2026-11-10' })

    b.state.card = { type: 'field', id: 'p2', kind: 'select', value: 'fr', label: 'Country', options: [{ value: 'fr', label: 'France' }, { value: 'gb', label: 'United Kingdom' }, { value: 'xx', label: 'Gone', disabled: true }], since: 1 }
    await executeBrowserToolCommand({ command: ['pick', 'United Kingdom'], fns: b.fns, sessionId: 's1' })
    expect(b.actions).toContainEqual({ op: 'pick', value: 'gb' })

    b.state.card = { type: 'field', id: 'p3', kind: 'color', value: '#000000', since: 1 }
    await executeBrowserToolCommand({ command: 'pick #F0A', fns: b.fns, sessionId: 's1' })
    expect(b.actions).toContainEqual({ op: 'pick', value: '#ff00aa' })

    b.state.card = { type: 'field', id: 'p4', kind: 'time', value: '', since: 1 }
    await executeBrowserToolCommand({ command: 'pick --cancel', fns: b.fns, sessionId: 's1' })
    expect(b.actions).toContainEqual({ op: 'pick', value: null })
    await expect(executeBrowserToolCommand({ command: 'pick 13:05', fns: b.fns, sessionId: 's1' })).rejects.toThrow('No field picker is open')
  })
})
