/**
 * RUN-14 steps 6 and 7 (E6) on real Chromium, against a fixture page served on 127.0.0.1:
 *
 * - a `confirm()` is a card in the browser's state; the panel's answer closes it (A4a), and so does
 *   the agent's for a `prompt()` (the page's default);
 * - a file chooser takes a file from the session folder and the page has it (A4b); a file outside
 *   the session folder and the workspace, or a link in the session folder that leads out, is
 *   refused and the field stays empty (C27);
 * - `window.print()` is a print card; Save as PDF writes a PDF into `<session folder>/downloads`
 *   (C25); a navigation drops it;
 * - a person's click on a `<select>` and a page's `showPicker()` on a date field are field cards;
 *   the answer sets the value with `input` and `change` (C28);
 * - the element picker takes the click of the member who started it, on a browser nobody holds,
 *   with a cropped picture; Escape cancels it, also before it runs (WEB-08); element-at and
 *   capture-for-annotate answer the desktop's shapes (C29).
 *
 * Without a Chromium for this Playwright the file is skipped with the reason; as root Chromium's
 * sandbox cannot start, so the test's launcher starts it without (as RUN-06's tests do).
 */

import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium, type Browser, type LaunchOptions } from 'playwright-core'
import type { BrowserInstanceInfo, BrowserPageCard, BrowserPanelInput } from '@nexgile/shared/protocol'
import type { BrowserPanelCaller } from '@nexgile/server-core/handlers'
import { keepBunChildPipes } from '../chromium'
import { HeadlessBrowserPaneManager } from '../manager'
import { loopbackOnlyNetwork } from '../network'
import { NO_SITE_RULES } from '../site-policy'

/**
 * The runner's image runs full Chromium in its new headless mode, which paints differently from the
 * headless shell Playwright picks by default (the first frame after a resize was stale there and not
 * here), so the tests take full Chromium (`channel: 'chromium'`) when it is installed.
 */
async function probeChromium(): Promise<{ available: boolean; sandbox: boolean; channel?: 'chromium'; reason?: string }> {
  // browser-host serves the cloud runner, whose Chromium is the Linux image's; off Linux a launch under Bun can
  // wait out playwright-core's 3-minute timeout (twice for the sandbox fallback) before failing
  if (process.platform !== 'linux') return { available: false, sandbox: false, reason: 'Linux only (the cloud runner image)' }
  let reason = ''
  for (const channel of ['chromium', undefined] as const) {
    for (const sandbox of [true, false]) {
      try {
        const browser = await chromium.launch({ headless: true, chromiumSandbox: sandbox, ...(channel ? { channel } : {}) })
        await browser.close()
        return { available: true, sandbox, ...(channel ? { channel } : {}) }
      } catch (error) {
        reason = String((error as Error).message).split('\n')[0] ?? ''
      }
    }
  }
  return { available: false, sandbox: false, reason }
}

keepBunChildPipes()
const probe = await probeChromium()
if (!probe.available) console.log(`[browser-host] page card integration tests skipped: no Chromium for playwright-core here (${probe.reason})`)
else if (!probe.channel) console.log('[browser-host] page card integration tests run on the headless shell: full Chromium is not installed for this Playwright')

const browsers: Browser[] = []
const launch = async (options: LaunchOptions): Promise<Browser> => {
  const browser = await chromium.launch({ ...options, ...(probe.channel ? { channel: probe.channel } : {}), chromiumSandbox: probe.sandbox && options.chromiumSandbox })
  browsers.push(browser)
  return browser
}

const PAGE = `<!doctype html><html><head><title>Cards</title><style>
body { margin: 0; font: 16px sans-serif }
#colour { position: absolute; left: 100px; top: 100px; width: 200px; height: 30px }
#pick-me { position: absolute; left: 400px; top: 300px; width: 160px; height: 40px }
</style></head><body>
<label for="colour">Colour</label>
<select id="colour"><option value="red">Red</option><option value="blue">Blue</option><option value="gold" disabled>Gold</option></select>
<label>Arrival <input id="arrival" type="date"></label>
<label>CV <input id="cv" type="file"></label>
<button id="ask" onclick="document.title = String(confirm('Delete everything?'))">Ask</button>
<button id="name" onclick="document.title = String(prompt('Your name?', 'Ravi'))">Name</button>
<button id="pick-me">Pick me</button>
<script>
window.events = []
for (const id of ['colour', 'arrival']) for (const type of ['input', 'change']) document.getElementById(id).addEventListener(type, () => window.events.push(id + ' ' + type))
</script>
</body></html>`

let server: ReturnType<typeof Bun.serve>
let origin = ''
let configDir = ''
let sessionDir = ''
let workspace = ''
let outside = ''
let manager: HeadlessBrowserPaneManager
const pushes: BrowserInstanceInfo[] = []

const A: BrowserPanelCaller = { clientId: 'client-a', sub: 'member-a', name: 'Member A', role: 'editor' }
const B: BrowserPanelCaller = { clientId: 'client-b', sub: 'member-b', name: 'Member B', role: 'editor' }

async function waitFor<T>(read: () => Promise<T | null | undefined> | T | null | undefined, ms = 5_000): Promise<T> {
  const until = Date.now() + ms
  for (;;) {
    const value = await read()
    if (value) return value
    if (Date.now() > until) throw new Error('waited too long')
    await Bun.sleep(25)
  }
}

async function openCards(sessionId: string): Promise<string> {
  const id = await manager.createForSessionAsync(sessionId)
  await manager.navigate(id, `${origin}/`)
  return id
}

const cardOf = async (sessionId: string): Promise<BrowserPageCard | null> => (await manager.pageCardsAsync(sessionId, undefined, { op: 'status' })).card
const refOf = async (id: string, name: string): Promise<string> => (await manager.getAccessibilitySnapshot(id)).nodes.find(node => node.name === name)!.ref
const click = (x: number, y: number): BrowserPanelInput[] => [
  { kind: 'mouse', action: 'move', x, y },
  { kind: 'mouse', action: 'down', x, y },
  { kind: 'mouse', action: 'up', x, y },
]

const describeChromium = probe.available ? describe : describe.skip

describeChromium('page cards and the element picker on Chromium (RUN-14)', () => {
  beforeAll(() => {
    server = Bun.serve({
      hostname: '127.0.0.1',
      port: 0,
      fetch(request) {
        const url = new URL(request.url)
        if (url.pathname === '/') return new Response(PAGE, { headers: { 'content-type': 'text/html; charset=utf-8' } })
        if (url.pathname === '/second') return new Response('<title>Second</title><p>second</p>', { headers: { 'content-type': 'text/html' } })
        return new Response('not found', { status: 404 })
      },
    })
    origin = `http://127.0.0.1:${server.port}`
    configDir = mkdtempSync(join(tmpdir(), 'browser-host-cards-config-'))
    sessionDir = mkdtempSync(join(tmpdir(), 'browser-host-cards-session-'))
    workspace = mkdtempSync(join(tmpdir(), 'browser-host-cards-workspace-'))
    outside = mkdtempSync(join(tmpdir(), 'browser-host-cards-outside-'))
    writeFileSync(join(sessionDir, 'cv.pdf'), '%PDF-1.4 a CV')
    writeFileSync(join(workspace, 'notes.txt'), 'notes')
    writeFileSync(join(outside, 'secret.txt'), 'not for the page')
    symlinkSync(join(outside, 'secret.txt'), join(sessionDir, 'link.txt'))
    manager = new HeadlessBrowserPaneManager({
      configDir,
      network: loopbackOnlyNetwork(),
      launch,
      sweep: false,
      sitePolicy: NO_SITE_RULES,
      uploadRules: () => ({ allowedDirs: [workspace], configDir, workspaceRoot: workspace }),
    })
    manager.setSessionPathResolver(() => sessionDir)
    manager.onStateChange(info => { pushes.push(info) })
  })

  afterAll(async () => {
    await manager?.shutdown()
    for (const browser of browsers) await browser.close().catch(() => {})
    server?.stop(true)
    for (const dir of [configDir, sessionDir, workspace, outside]) if (dir) rmSync(dir, { recursive: true, force: true })
  })

  test('a confirm is a card in the browser\'s state; the panel\'s answer closes it with that answer (A4a)', async () => {
    const id = await openCards('chat-confirm')
    const asking = manager.clickElement(id, await refOf(id, 'Ask'))
    const card = await waitFor(() => cardOf('chat-confirm'))
    expect(card).toMatchObject({ type: 'dialog', kind: 'confirm', message: 'Delete everything?', origin })
    expect(pushes.filter(info => info.id === id).at(-1)!.pageCard).toMatchObject({ type: 'dialog', id: card.id })
    // Another member's panel may answer it while nobody has the browser; a viewer may not
    await expect(manager.answerPageCard(id, { type: 'dialog', id: card.id, accept: true }, { ...B, role: 'viewer' })).rejects.toThrow('A viewer can watch this browser but not answer its page.')
    expect(await manager.answerPageCard(id, { type: 'dialog', id: card.id, accept: true }, B)).toEqual({ ok: true, result: 'Member B accepted the confirm dialog (OK).' })
    await asking
    expect(await manager.evaluate(id, 'document.title')).toBe('true')
    expect(await cardOf('chat-confirm')).toBeNull()
    expect(pushes.filter(info => info.id === id).at(-1)!.pageCard).toBeUndefined()
  }, 30_000)

  test('a person\'s click that opens a confirm answers at once; input waits for the card\'s answer (dialog-open), then works again', async () => {
    const id = await openCards('chat-confirm-input')
    manager.takeoverPanelAction(id, 'take-over', A)
    const [x, y] = await manager.evaluate(id, '(() => { const r = document.getElementById("ask").getBoundingClientRect(); return [Math.round(r.x + r.width / 2), Math.round(r.y + r.height / 2)] })()') as [number, number]
    // The click and a key after it in one batch: the batch stops at the event that opened the dialog,
    // which counts, and the call answers while the dialog is still open (it used to wait for the
    // dialog, holding the call for the handler's 60 s and every input behind it)
    const started = Date.now()
    expect(await manager.panelInput(id, [...click(x, y), { kind: 'key', action: 'down', key: 'a', code: 'KeyA' }], A)).toEqual({ accepted: false, applied: 3, reason: 'dialog-open' })
    expect(Date.now() - started).toBeLessThan(5_000)
    const card = await waitFor(() => cardOf('chat-confirm-input'))
    expect(card).toMatchObject({ type: 'dialog', kind: 'confirm', message: 'Delete everything?' })
    // While it is open nothing is sent, whoever asks
    expect(await manager.panelInput(id, click(700, 500), A)).toEqual({ accepted: false, applied: 0, reason: 'dialog-open' })
    expect(await manager.panelInput(id, { kind: 'text', text: 'typed' }, A)).toEqual({ accepted: false, applied: 0, reason: 'dialog-open' })
    expect(await manager.answerPageCard(id, { type: 'dialog', id: card.id, accept: false }, A)).toMatchObject({ ok: true })
    expect(await manager.evaluate(id, 'document.title')).toBe('false')
    expect(await cardOf('chat-confirm-input')).toBeNull()
    // Once it is answered, input goes through again, and the same button opens another one
    expect(await manager.panelInput(id, click(700, 500), A)).toEqual({ accepted: true, applied: 3 })
    expect(await manager.panelInput(id, click(x, y), A)).toEqual({ accepted: true, applied: 3 })
    const again = await waitFor(() => cardOf('chat-confirm-input'))
    expect(again.id).not.toBe(card.id)
    expect(await manager.answerPageCard(id, { type: 'dialog', id: again.id, accept: true }, A)).toMatchObject({ ok: true })
    expect(await manager.evaluate(id, 'document.title')).toBe('true')
  }, 30_000)

  test('a date typed by hand stays: its picker goes when the person clicks the next field', async () => {
    const id = await openCards('chat-date-typed')
    manager.takeoverPanelAction(id, 'take-over', A)
    const middle = async (field: string) => await manager.evaluate(id, `(() => { const r = document.getElementById(${JSON.stringify(field)}).getBoundingClientRect(); return [Math.round(r.x + 20), Math.round(r.y + r.height / 2)] })()`) as [number, number]
    await manager.panelInput(id, click(...await middle('arrival')), A)
    expect(await waitFor(() => cardOf('chat-date-typed'))).toMatchObject({ type: 'field', kind: 'date', label: 'Arrival' })
    for (const digit of '12242026') await manager.panelInput(id, [{ kind: 'key', action: 'down', key: digit, code: `Digit${digit}` }, { kind: 'key', action: 'up', key: digit, code: `Digit${digit}` }], A)
    // Typing does not close it: the calendar may still be used
    expect(await cardOf('chat-date-typed')).toMatchObject({ kind: 'date' })
    // Escape does, and a click opens it again
    await manager.panelInput(id, [{ kind: 'key', action: 'down', key: 'Escape', code: 'Escape' }, { kind: 'key', action: 'up', key: 'Escape', code: 'Escape' }], A)
    await waitFor(async () => (await cardOf('chat-date-typed')) === null)
    await manager.panelInput(id, click(...await middle('arrival')), A)
    expect(await waitFor(() => cardOf('chat-date-typed'))).toMatchObject({ kind: 'date', value: '2026-12-24' })
    await manager.panelInput(id, click(...await middle('colour')), A)
    // The next field's own card is there instead, and the date stands as it was typed
    await waitFor(async () => { const card = await cardOf('chat-date-typed'); return card?.type === 'field' && card.kind === 'select' })
    await manager.panelInput(id, click(700, 500), A)
    await waitFor(async () => (await cardOf('chat-date-typed')) === null)
    expect(await manager.evaluate(id, 'document.getElementById("arrival").value')).toBe('2026-12-24')
  }, 30_000)

  test('a value chosen with the keyboard in the page takes the select\'s card away: it stood there with the old mark', async () => {
    const id = await openCards('chat-select-keys')
    manager.takeoverPanelAction(id, 'take-over', A)
    await manager.panelInput(id, click(150, 115), A)
    expect(await waitFor(() => cardOf('chat-select-keys'))).toMatchObject({ type: 'field', kind: 'select', value: 'red' })
    for (const key of ['ArrowDown', 'Enter']) await manager.panelInput(id, [{ kind: 'key', action: 'down', key, code: key }, { kind: 'key', action: 'up', key, code: key }], A)
    await waitFor(async () => (await manager.evaluate(id, 'document.getElementById("colour").value')) === 'blue')
    await waitFor(async () => (await cardOf('chat-select-keys')) === null)
  }, 30_000)

  test('a prompt answered by the agent without text gets the page\'s default', async () => {
    const id = await openCards('chat-prompt')
    const asking = manager.clickElement(id, await refOf(id, 'Name'))
    await waitFor(() => cardOf('chat-prompt'))
    expect(await manager.pageCardsAsync('chat-prompt', undefined, { op: 'dialog', accept: true })).toEqual({ exists: true, card: null, result: 'Answered the prompt with "Ravi".' })
    await asking
    expect(await manager.evaluate(id, 'document.title')).toBe('Ravi')
  }, 30_000)

  test('a file chooser takes a file from the session folder; outside it and the workspace, nothing (A4b, C27)', async () => {
    const id = await openCards('chat-file')
    await manager.clickElement(id, await refOf(id, 'CV'))
    const card = await waitFor(() => cardOf('chat-file'))
    expect(card).toMatchObject({ type: 'file', label: 'CV', multiple: false, directory: false, origin })
    for (const path of [join(outside, 'secret.txt'), join(sessionDir, 'link.txt')]) {
      await expect(manager.answerPageCard(id, { type: 'file', id: card.id, action: 'files', paths: [path] }, A)).rejects.toThrow('Access denied')
    }
    expect(await manager.evaluate(id, 'document.getElementById("cv").files.length')).toBe(0)
    expect((await cardOf('chat-file'))!.id).toBe(card.id)
    expect(await manager.answerPageCard(id, { type: 'file', id: card.id, action: 'files', paths: [join(sessionDir, 'cv.pdf')] }, A)).toEqual({ ok: true, result: 'Member A set cv.pdf on the page\'s file field.' })
    expect(await manager.evaluate(id, 'document.getElementById("cv").files[0].name')).toBe('cv.pdf')
    // The agent's upload from the workspace
    await manager.clickElement(id, await refOf(id, 'CV'))
    await waitFor(() => cardOf('chat-file'))
    expect(await manager.pageCardsAsync('chat-file', undefined, { op: 'upload', paths: [join(workspace, 'notes.txt')] })).toEqual({ exists: true, card: null, result: 'Set notes.txt on the page\'s file field.' })
    expect(await manager.evaluate(id, 'document.getElementById("cv").files[0].name')).toBe('notes.txt')
  }, 30_000)

  test('window.print() is a print card; Save as PDF writes a PDF into the session\'s downloads; a navigation drops one (C25)', async () => {
    const id = await openCards('chat-print')
    await manager.evaluate(id, 'window.print()')
    const card = await waitFor(() => cardOf('chat-print'))
    expect(card).toMatchObject({ type: 'print', title: 'Cards', origin })
    const saved = await manager.answerPageCard(id, { type: 'print', id: card.id, action: 'save-pdf' }, A)
    expect(saved.ok).toBe(true)
    expect(saved.result!.startsWith(join(sessionDir, 'downloads'))).toBe(true)
    expect(readFileSync(saved.result!).subarray(0, 5).toString()).toBe('%PDF-')
    expect(manager.getSteps(id).some(step => step.label === 'Member A saved the page as a PDF' && step.artifact?.kind === 'pdf')).toBe(true)
    await manager.evaluate(id, 'window.print()')
    await waitFor(() => cardOf('chat-print'))
    await manager.navigate(id, `${origin}/second`)
    expect(await cardOf('chat-print')).toBeNull()
  }, 30_000)

  test('a person\'s click on a select and a page\'s showPicker() on a date field are field cards; the answer sets the value with its events (C28)', async () => {
    const id = await openCards('chat-field')
    manager.takeoverPanelAction(id, 'take-over', A)
    expect(await manager.panelInput(id, click(150, 115), A)).toEqual({ accepted: true, applied: 3 })
    const card = await waitFor(() => cardOf('chat-field'))
    expect(card).toMatchObject({ type: 'field', kind: 'select', label: 'Colour', value: 'red' })
    expect(card.type === 'field' && card.options!.map(o => [o.value, o.disabled ?? false])).toEqual([['red', false], ['blue', false], ['gold', true]])
    await expect(manager.answerPageCard(id, { type: 'field', id: card.id, value: 'gold' }, A)).rejects.toThrow('The list has no such option.')
    await expect(manager.answerPageCard(id, { type: 'field', id: card.id, value: 'blue' }, B)).rejects.toThrow('Member A has this browser')
    expect(await manager.answerPageCard(id, { type: 'field', id: card.id, value: 'blue' }, A)).toEqual({ ok: true })
    expect(await manager.evaluate(id, 'document.getElementById("colour").value')).toBe('blue')
    manager.takeoverPanelAction(id, 'give-back', A)
    await manager.evaluate(id, 'document.getElementById("arrival").showPicker()')
    const date = await waitFor(() => cardOf('chat-field'))
    expect(date).toMatchObject({ type: 'field', kind: 'date', label: 'Arrival', clearable: true })
    expect(await manager.pageCardsAsync('chat-field', undefined, { op: 'pick', value: '2026-12-24' })).toEqual({ exists: true, card: null, result: 'Set "Arrival" to 2026-12-24.' })
    expect(await manager.evaluate(id, 'document.getElementById("arrival").value')).toBe('2026-12-24')
    expect(await manager.evaluate(id, 'window.events')).toEqual(['colour input', 'colour change', 'arrival input', 'arrival change'])
  }, 30_000)

  test('the element picker takes the click of the member who started it; Escape cancels; element-at and capture-for-annotate (C29)', async () => {
    const id = await openCards('chat-pick')
    const picking = manager.pickElement(id, A)
    await waitFor(() => manager.inspect(id)!.live?.picker)
    // Nobody has the browser: only the picker's member reaches it, with the pointer and Escape
    expect(await manager.panelInput(id, click(480, 320), B)).toEqual({ accepted: false, applied: 0, reason: 'not-holder' })
    expect(await manager.panelInput(id, [{ kind: 'key', action: 'down', key: 'a', code: 'KeyA' }], A)).toEqual({ accepted: false, applied: 0, reason: 'not-holder' })
    expect(await manager.panelInput(id, click(480, 320), A)).toEqual({ accepted: true, applied: 3 })
    const picked = (await picking)!
    expect(picked.url).toBe(`${origin}/`)
    expect(picked.element).toMatchObject({ selector: '#pick-me', tagName: 'button', text: 'Pick me', rect: { x: 400, y: 300, width: 160, height: 40 } })
    expect(Buffer.from(picked.imageBase64!, 'base64').subarray(1, 4).toString()).toBe('PNG')
    expect(manager.inspect(id)!.live!.picker).toBeNull()
    // Done picking: the member's pointer is input again
    expect(await manager.panelInput(id, click(480, 320), A)).toEqual({ accepted: false, applied: 0, reason: 'not-holder' })

    const cancelled = manager.pickElement(id, A)
    await waitFor(() => manager.inspect(id)!.live?.picker)
    expect(await manager.panelInput(id, [{ kind: 'key', action: 'down', key: 'Escape', code: 'Escape' }], A)).toEqual({ accepted: true, applied: 1 })
    expect(await cancelled).toBeNull()
    const stopped = manager.pickElement(id, A)
    await waitFor(() => manager.inspect(id)!.live?.picker)
    await manager.cancelPick(id)
    expect(await stopped).toBeNull()
    // A click made at once after Select element waits until the picker runs: it is not refused, and it presses nothing in the page
    const atOnce = manager.pickElement(id, A)
    expect(manager.inspect(id)!.live!.picker).toBeNull()
    const [others, own] = await Promise.all([manager.panelInput(id, click(480, 320), B), manager.panelInput(id, click(480, 320), A)])
    expect(others).toEqual({ accepted: false, applied: 0, reason: 'not-holder' })
    expect(own).toEqual({ accepted: true, applied: 3 })
    expect((await atOnce)!.element.selector).toBe('#pick-me')
    // Cancelled while such a click waits: the click is refused as before, and does not wait for ever
    const given = manager.pickElement(id, A)
    const late = manager.panelInput(id, click(480, 320), A)
    await manager.cancelPick(id)
    expect(await given).toBeNull()
    expect(await late).toEqual({ accepted: false, applied: 0, reason: 'not-holder' })
    // Cancelled before it runs in the page (Escape right after Select element, WEB-08): it never starts
    const early = manager.pickElement(id, A)
    await manager.cancelPick(id)
    expect(await early).toBeNull()
    expect(manager.inspect(id)!.live!.picker).toBeNull()
    expect(manager.inspect(id)!.pickStarting).toBeNull()
    expect(await manager.panelInput(id, click(480, 320), A)).toEqual({ accepted: false, applied: 0, reason: 'not-holder' })

    expect(await manager.elementAt(id, 480 / 1280, 320 / 800)).toMatchObject({ selector: '#pick-me', tagName: 'button' })
    expect(await manager.elementAt(id, Number.NaN, 2)).toBeNull()
    const capture = await manager.captureForAnnotate(id)
    expect([capture.width, capture.height]).toEqual([1280, 800])
    expect(capture.url).toBe(`${origin}/`)
    expect(Buffer.from(capture.imageBase64, 'base64').subarray(1, 4).toString()).toBe('PNG')
    // The page never sees the picker's world
    expect(await manager.evaluate(id, 'typeof window.__nexgilePicker')).toBe('undefined')
  }, 30_000)
})
