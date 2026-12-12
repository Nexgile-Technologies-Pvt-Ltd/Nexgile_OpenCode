/**
 * ART-20 (#253) edge cases: pages that fight the render check. The check loads what the agent
 * wrote in hidden windows, so a page that never stops, opens a dialog, prints, navigates, opens
 * windows, holds its unload, or is very large must still come back in bounded time, save the
 * version, leave no window behind, show the person nothing, and send nothing outside.
 */
import type { ElectronApplication, Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { sendPrompt, setUpFakeModel, transcriptMessage } from './support/chat'
import { startFakeLlmServer, type FakeLlmServer, type FakeTurn } from './support/fake-llm-server'

const T = (name: string) => `mcp__session__${name}`
const TOKENS = ':root{--bg:#fff;--ink:#111}@media (prefers-color-scheme: dark){:root:not([data-theme="light"]){--bg:#111;--ink:#eee}}:root[data-theme="dark"]{--bg:#111;--ink:#eee}body{background:var(--bg);color:var(--ink);font-family:system-ui;margin:0;padding:16px}'
const page = (title: string, body: string) =>
  `<!doctype html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n<meta name="viewport" content="width=device-width, initial-scale=1">\n<title>${title}</title>\n<style>${TOKENS}</style>\n</head>\n<body>\n<h1>${title}</h1>\n${body}\n</body>\n</html>\n`

/** Each page, by its marker: what it does to the window that draws it. */
const HOSTILE: Record<string, { name: string; content: string }> = {
  RH_LOOP: { name: 'Endless loop page', content: page('Endless loop page', '<script>setTimeout(function () { for (;;) {} }, 30)</script>') },
  RH_DIALOG: { name: 'Hidden dialog page', content: page('Hidden dialog page', "<script>window['al' + 'ert']('from the page'); window['con' + 'firm']('sure?')</script>") },
  RH_PRINT: { name: 'Print on load page', content: page('Print on load page', '<script>window.print()</script>') },
  RH_NAV: { name: 'Leaving page test', content: page('Leaving page test', "<script>setTimeout(function () { location.href = 'https://example.com/away' }, 10)</script>") },
  RH_OPEN: { name: 'Popup window page', content: page('Popup window page', "<script>window.open('https://example.com/popup'); window.open('about:blank')</script>") },
  RH_UNLOAD: { name: 'Held unload page', content: page('Held unload page', "<script>addEventListener('beforeunload', function (e) { e.preventDefault(); e.returnValue = 'stay' })</script>") },
  RH_BIG: { name: 'Thirty thousand boxes', content: page('Thirty thousand boxes', `<div>${'<div>row</div>'.repeat(30_000)}</div>`) },
}

let llm: FakeLlmServer
const toolResults: string[] = []

function textOf(message: any): string {
  if (typeof message?.content === 'string') return message.content
  if (Array.isArray(message?.content)) return message.content.map((p: any) => p?.text ?? '').join('')
  return ''
}

function responder(body: any): FakeTurn | undefined {
  if (!Array.isArray(body?.tools) || body.tools.length === 0) return undefined
  const messages: any[] = Array.isArray(body?.messages) ? body.messages : []
  const lastTool = messages.map(m => m?.role).lastIndexOf('tool')
  const lastPrompt = messages.map(m => m?.role === 'user' && /RH_[A-Z]+/.test(textOf(m))).lastIndexOf(true)
  const marker = /RH_[A-Z]+/.exec(textOf(messages[lastPrompt]))?.[0] ?? ''
  if (lastTool > lastPrompt) {
    toolResults.push(textOf(messages[lastTool]))
    return { content: `Done with ${marker}.` }
  }
  if (lastPrompt !== messages.length - 1) return undefined
  const hostile = HOSTILE[marker]
  if (!hostile) return undefined
  return { toolCalls: [{ name: T('create_artifact'), arguments: { type: 'html', name: hostile.name, description: 'A page that fights the render check.', icon: 'page', content: hostile.content } }] }
}

test.beforeEach(async () => {
  toolResults.length = 0
  llm = await startFakeLlmServer({ reply: 'Noted.', respond: responder })
})

test.afterEach(async () => {
  await llm.close()
})

const call = <R,>(window: Page, fn: string, ...args: unknown[]): Promise<R> =>
  window.evaluate(({ fn, args }) => ((globalThis as unknown as { electronAPI: Record<string, (...a: unknown[]) => Promise<unknown>> }).electronAPI[fn]!(...args)), { fn, args }) as Promise<R>

/** Windows the app has, how many show, and every request any session sent outside this machine. */
async function watchApp(app: ElectronApplication): Promise<void> {
  await app.evaluate(({ app: electronApp, session, dialog }) => {
    const g = globalThis as unknown as { __rhRequests: string[]; __rhDialogs: string[] }
    g.__rhRequests = []
    g.__rhDialogs = []
    const watch = (ses: Electron.Session) => {
      try { ses.webRequest.onSendHeaders(details => { g.__rhRequests.push(details.url) }) } catch { /* named by its absence */ }
    }
    watch(session.defaultSession)
    electronApp.on('session-created', watch)
    // A native message box from the main process would show the person something
    for (const name of ['showMessageBox', 'showMessageBoxSync', 'showErrorBox'] as const) {
      const original = (dialog as unknown as Record<string, (...args: unknown[]) => unknown>)[name]!
      ;(dialog as unknown as Record<string, unknown>)[name] = (...args: unknown[]) => { g.__rhDialogs.push(name); return original.apply(dialog, args) }
    }
  })
}

const appState = (app: ElectronApplication) => app.evaluate(({ BrowserWindow }) => {
  const g = globalThis as unknown as { __rhRequests: string[]; __rhDialogs: string[] }
  const all = BrowserWindow.getAllWindows()
  return {
    windows: all.length,
    visible: all.filter(w => w.isVisible()).length,
    outside: g.__rhRequests.filter(url => /^(https?|wss?):/i.test(url) && !/^(https?|wss?):\/\/(127\.0\.0\.1|localhost)[:/]/i.test(url)),
    dialogs: g.__rhDialogs.slice(),
  }
})

interface Listed { id: string; name: string; currentVersion: number }
interface RenderRecord { status: string; findings: Array<{ kind: string; text: string }>; pictures: unknown[] }

test('ART-20 edge cases: hostile pages come back in bounded time, saved, with no window, dialog or request left behind', async ({ launch }) => {
  test.setTimeout(900_000)
  const { app, window, pageErrors } = await launch()
  await app.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows()[0]!.setSize(1440, 900) })
  await watchApp(app)
  await setUpFakeModel(window, llm)
  const [workspace] = await call<Array<{ id: string }>>(window, 'getWorkspaces')
  const ws = workspace!.id
  const before = await appState(app)
  const report: string[] = []
  let dialogsSeen = 0

  for (const [marker, hostile] of Object.entries(HOSTILE)) {
    const started = Date.now()
    const count = toolResults.length
    await sendPrompt(window, `Make the page ${marker}`)
    await expect(transcriptMessage(window, `Done with ${marker}.`)).toBeVisible({ timeout: 180_000 })
    const seconds = Math.round((Date.now() - started) / 1000)
    const result = toolResults[count] ?? ''
    const made = (await call<Listed[]>(window, 'listArtifacts', ws)).find(a => a.name === hostile.name)
    const render = made
      ? (await call<{ version: { check?: { render?: RenderRecord } } }>(window, 'getArtifactVersion', ws, made.id, 1)).version.check?.render
      : undefined
    // A capture that runs after the reply (the gallery thumbnail) may still have its window: wait for it. It may also
    // not have opened it yet, and the count was the same as before for a moment (Windows, Tests run 48983713612:
    // RH_NAV's thumbnail window opened after the count matched): the thumbnail is waited for first
    if (made) {
      await expect.poll(() => call<unknown>(window, 'getArtifactThumbnail', ws, made.id), { timeout: 60_000, message: `${marker}: a thumbnail` }).not.toBeNull()
    }
    await expect.poll(async () => (await appState(app)).windows, { timeout: 60_000 }).toBe(before.windows).catch(() => {})
    const state = await appState(app)
    const dialogs = state.dialogs.slice(dialogsSeen)
    dialogsSeen = state.dialogs.length
    const line = /Render check of version 1[^\n]*/.exec(result)?.[0] ?? (result.match(/refused[^\n]*/i)?.[0] ?? result.slice(0, 200))
    report.push(`${marker}: ${seconds} s, saved ${!!made}, render ${render?.status ?? 'none'} (${render?.pictures.length ?? 0} pictures; ${(render?.findings ?? []).map(f => f.kind).join(', ') || 'no findings'}), windows ${state.windows}/${state.visible} visible, dialogs [${dialogs.join(', ')}], ${line.slice(0, 220)}`)

    // The app still answers at once
    const ping = Date.now()
    await window.evaluate(() => 1)
    expect(Date.now() - ping, `${marker}: the app window answered slowly`).toBeLessThan(2_000)
    // Bounded: 4 renders with a 10 s step limit each, plus the turn
    expect(seconds, `${marker} took ${seconds} s`).toBeLessThan(150)
    // Whatever the page did, nothing is left open and the person was shown nothing
    expect.soft(state.windows, `${marker}: windows left open`).toBe(before.windows)
    expect.soft(state.visible, `${marker}: a window was shown`).toBe(before.visible)
    expect.soft(dialogs, `${marker}: a dialog was shown`).toEqual([])
    expect.soft(state.outside, `${marker}: requests outside`).toEqual([])
    // The agent always hears what happened to its page
    expect.soft(result, `${marker}: the result names the render check or the refusal`).toMatch(/Render check of version 1|refused/i)
  }
  // The same pages through the gallery thumbnail and a PDF export: bounded, no dialog, no window left
  const listed = await call<Listed[]>(window, 'listArtifacts', ws)
  for (const marker of ['RH_DIALOG', 'RH_NAV', 'RH_OPEN', 'RH_PRINT', 'RH_LOOP', 'RH_UNLOAD', 'RH_BIG']) {
    const made = listed.find(a => a.name === HOSTILE[marker]!.name)!
    await expect.poll(() => call<unknown>(window, 'getArtifactThumbnail', ws, made.id), { timeout: 60_000, message: `${marker}: a thumbnail` }).not.toBeNull()
    const started = Date.now()
    const exported = await call<{ ok?: boolean; error?: string; problem?: string }>(window, 'exportArtifact', ws, { id: made.id, format: 'pdf', destination: 'download' }).catch((error: unknown) => ({ error: String(error) }))
    const seconds = Math.round((Date.now() - started) / 1000)
    await expect.poll(async () => (await appState(app)).windows, { timeout: 60_000 }).toBe(before.windows).catch(() => {})
    const state = await appState(app)
    const dialogs = state.dialogs.slice(dialogsSeen)
    dialogsSeen = state.dialogs.length
    report.push(`${marker} pdf: ${seconds} s, ${JSON.stringify(exported).slice(0, 120)}, windows ${state.windows}, dialogs [${dialogs.join(', ')}]`)
    expect.soft(seconds, `${marker} pdf took ${seconds} s`).toBeLessThan(28)
    // A page that never stops cannot be printed: the export says so; the others print
    if (marker === 'RH_LOOP') expect(JSON.stringify(exported)).toContain('did not finish drawing')
    else expect.soft(JSON.stringify(exported), marker).toContain('"format":"pdf"')
    expect.soft(dialogs, `${marker} pdf: a dialog was shown`).toEqual([])
    expect.soft(state.windows, `${marker} pdf: windows left open`).toBe(before.windows)
    expect.soft(state.outside, `${marker} pdf: requests outside`).toEqual([])
  }
  console.log(`\nHostile pages:\n${report.join('\n')}\n`)
  expect(pageErrors).toEqual([])
})
