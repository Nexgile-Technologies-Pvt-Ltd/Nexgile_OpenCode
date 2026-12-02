/**
 * WEB-08: the Browser panel in the web app shows the runner's browser as RUN-14's live view, on the local stack with
 * runner containers (`NEXGILE_DEV_RUNNERS=provider`; the tests skip without them).
 *
 * The test page is built in the runner's browser by `browser-pane:evaluate` on `about:blank` (the runner's browser
 * has no network on this stack until RUN-09's gateway wiring, #501, so no page served inside the runner loads yet): a
 * button, a text field and a 3,000 px tall scrolling area, which record their `click`, `keydown`, `input` (with
 * `data` and `isComposing`), `compositionend` and `scroll` events in the page; the test reads that log the same way.
 *
 * - The panel shows the runner's page (a frame drawn) within 2 s of opening it again; the first opening, which
 *   starts the session's browser, is measured and logged.
 * - The agent's session is watch-only until Take over: keys and clicks send no `browser-pane:input`. After Take over
 *   a click on the button, typing (with `é`, and in Chromium a Japanese input method's text through the DevTools
 *   protocol's IME commands) and the wheel over the scrolling area reach the page, in order. After Give back nothing
 *   is sent again.
 * - Hiding the tab sends `browser-pane:unwatch` and no frame comes while it is hidden, though the page moves; shown
 *   again, a new frame within 2 s.
 * - axe: no serious or critical violation with the live view focused and not, at 1280 and 390 px.
 * - 60 s of moving the mouse and typing: at most 30 `browser-pane:input` calls in any second, and the gateway never
 *   closes the connection with 4105.
 * - Chromium: a paste of 10,001 characters says `cloud.browser.inputTooLarge` and sends nothing; without the
 *   clipboard permission a paste says `cloud.browser.pasteDenied` and sends nothing. Frames per second and bandwidth
 *   over 10 s of a page that scrolls itself; `@nightly`, the page's JavaScript heap over 10 minutes of streaming.
 */
import type { CDPSession, Page } from '@playwright/test'
import { expectNoSeriousViolations } from './support/axe.ts'
import { expect, test, type TestOrg } from './support/fixtures.ts'
import { routeRunnerSockets } from './support/runner-sockets.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from './support/runners.ts'
import { en } from './support/session-checks.ts'
import { holds } from './support/waits.ts'
import { createReadyWorkspace, deleteWorkspaces, runnerCall } from './support/workspace.ts'

const WIDE = { width: 1280, height: 900 }
const NARROW = { width: 390, height: 844 }

const shot = (page: Page, name: string) => page.screenshot({ path: test.info().outputPath(`${name}.png`) })

type Target = { orgId: string; workspaceId: string }

/** What the page and the runner said to each other about the live view, as the routed socket saw it. */
interface LiveLog {
  /** `browser-pane:*` requests of the page: when, channel, arguments, and whether the runner answered it yet. */
  requests: Array<{ at: number; id: string; channel: string; args: unknown[]; readonly answered: boolean }>
  /** `browser-pane:frame` pushes to the page: when, and the message's size. */
  frames: Array<{ at: number; bytes: number }>
  readonly closes: readonly number[]
}

async function recordLiveView(page: Page): Promise<LiveLog> {
  const requests: LiveLog['requests'] = []
  const frames: LiveLog['frames'] = []
  const answered = new Set<string>()
  const sockets = await routeRunnerSockets(page, (text) => {
    if (text.includes('"browser-pane:frame"')) frames.push({ at: Date.now(), bytes: text.length })
    else {
      const envelope = JSON.parse(text) as { type?: string; id?: string }
      if (envelope.type === 'response' && envelope.id) answered.add(envelope.id)
    }
    return text
  }, (text) => {
    if (!text.includes('"browser-pane:')) return
    const envelope = JSON.parse(text) as { type?: string; id?: string; channel?: string; args?: unknown[] }
    if (envelope.type === 'request' && envelope.channel?.startsWith('browser-pane:')) {
      const id = envelope.id ?? ''
      requests.push({ at: Date.now(), id, channel: envelope.channel, args: envelope.args ?? [], get answered() { return answered.has(id) } })
    }
  })
  return { requests, frames, get closes() { return sockets.closes } }
}

const calls = (log: LiveLog, channel: string) => log.requests.filter(r => r.channel === channel)

/** A new chat of the project; resolves with its session id. */
async function newChat(page: Page): Promise<string> {
  await page.getByTestId('project-threads-button').click()
  await page.getByTestId('threads-panel-new-chat').click()
  await expect(page.getByRole('button', { name: en('shortcuts.sendMessage') })).toBeVisible()
  let sessionId = ''
  await expect.poll(() => (sessionId = /session\/([\w.-]+)/.exec(decodeURIComponent(page.url()))?.[1] ?? ''), { message: 'the chat\'s address names its session' }).not.toBe('')
  return sessionId
}

const liveView = (page: Page) => page.locator('[data-browser-live-view]')
const togglePanel = (page: Page) => page.getByRole('button', { name: en('browser.togglePane'), exact: true })

/** Opens the Browser panel and waits for its first picture; resolves with how long that took (ms). */
async function openPanel(page: Page): Promise<number> {
  const started = Date.now()
  await togglePanel(page).click()
  await expect(liveView(page)).toHaveAttribute('data-live-state', 'live', { timeout: 60_000 })
  return Date.now() - started
}

/** The id of the panel's browser: the chat's session browser, from the runner's list. */
async function sessionBrowserId(page: Page, target: Target, sessionId: string): Promise<string> {
  let id = ''
  await expect.poll(async () => {
    const listed = await runnerCall(page, target, 'browser-pane:list')
    const infos = listed.kind === 'result' ? listed.result as Array<{ id: string; boundSessionId: string | null }> : []
    return (id = infos.find(info => info.boundSessionId === sessionId)?.id ?? '')
  }, { message: 'the chat\'s browser is listed' }).not.toBe('')
  return id
}

/** Runs a script in the runner's browser page (the panel's own channel, as the holder); its result. */
async function inPage<T>(page: Page, target: Target, id: string, script: string): Promise<T> {
  const answer = await runnerCall(page, target, 'browser-pane:evaluate', [id, script])
  if (answer.kind !== 'result') throw new Error(`browser-pane:evaluate: ${JSON.stringify(answer)}`)
  return answer.result as T
}

/** The test page, written into the runner's `about:blank`. */
const TEST_PAGE = `(() => {
  document.title = 'live-view-test'
  document.body.innerHTML = '<style>body{margin:0;font:16px sans-serif;background:#fff}#btn{position:absolute;left:24px;top:24px;width:160px;height:44px}#field{position:absolute;left:24px;top:96px;width:260px;height:32px;font-size:18px}#scroller{position:absolute;left:24px;top:160px;width:300px;height:220px;overflow:auto;border:1px solid #888}#tall{height:3000px;background:linear-gradient(#fff,#36c)}</style><button id="btn">Press me</button><input id="field" autocomplete="off"><div id="scroller"><div id="tall"></div></div>'
  const log = window.__events = []
  const field = document.getElementById('field')
  document.getElementById('btn').addEventListener('click', () => log.push('click btn'))
  field.addEventListener('keydown', e => log.push('keydown ' + e.key))
  field.addEventListener('input', e => log.push('input ' + e.data + (e.isComposing ? ' composing' : '')))
  field.addEventListener('compositionend', e => log.push('compositionend ' + e.data))
  let scrolled = false
  document.getElementById('scroller').addEventListener('scroll', () => { if (!scrolled) { scrolled = true; log.push('scroll') } })
  return 'ok'
})()`

const pageLog = (page: Page, target: Target, id: string) => inPage<string[]>(page, target, id, 'window.__events || []')

/**
 * Where an element of the runner's page is drawn in the web page: the frame is the page's viewport, fitted into the
 * live view with its shape kept and centred.
 */
async function screenPointOf(page: Page, target: Target, id: string, selector: string): Promise<{ x: number; y: number }> {
  const at = JSON.parse(await inPage<string>(page, target, id, `(() => { const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return JSON.stringify({ x: r.left + r.width / 2, y: r.top + r.height / 2, w: innerWidth, h: innerHeight }) })()`)) as { x: number; y: number; w: number; h: number }
  const box = (await liveView(page).boundingBox())!
  const scale = Math.min(box.width / at.w, box.height / at.h)
  return { x: box.x + (box.width - at.w * scale) / 2 + at.x * scale, y: box.y + (box.height - at.h * scale) / 2 + at.y * scale }
}

/** Takes the session's browser over with the session bar's button, and waits for the page to be laid out for the panel. */
async function takeOver(page: Page, target: Target, id: string): Promise<void> {
  await page.locator('[data-browser-session-actions]').getByRole('button', { name: en('browser.sessions.takeOver') }).click()
  await expect(liveView(page)).toHaveAttribute('data-interactive', '', { timeout: 15_000 })
  const box = (await liveView(page).boundingBox())!
  await expect.poll(async () => inPage<string>(page, target, id, 'innerWidth + "x" + innerHeight'), { timeout: 15_000, message: 'the page is laid out for the panel (set-view-size)' })
    .toBe(`${Math.round(box.width)}x${Math.round(box.height)}`)
}

/** Sets what `document.visibilityState` says, as switching to another tab and back does. */
async function setVisible(page: Page, visible: boolean): Promise<void> {
  await page.evaluate((shown) => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (shown ? 'visible' : 'hidden') })
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => !shown })
    document.dispatchEvent(new Event('visibilitychange'))
  }, visible)
}

/** The most `browser-pane:input` calls in any one second (a sliding window over the calls' times). */
function busiestSecond(times: number[]): number {
  let most = 0
  let from = 0
  for (let to = 0; to < times.length; to++) {
    while (times[to]! - times[from]! >= 1_000) from++
    most = Math.max(most, to - from + 1)
  }
  return most
}

async function readyPanel(page: Page, org: TestOrg, deps: Parameters<typeof createReadyWorkspace>[2]) {
  const log = await recordLiveView(page)
  const { workspace } = await createReadyWorkspace(page, org, deps)
  const target = { orgId: org.id, workspaceId: workspace.id }
  const sessionId = await newChat(page)
  const firstOpenMs = await openPanel(page)
  const id = await sessionBrowserId(page, target, sessionId)
  return { log, target, id, firstOpenMs }
}

test.describe('the Browser panel\'s live view in the web app (WEB-08)', () => {
  test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)
  test.beforeEach(({ consoleGuard }) => {
    // The page's runner sockets go through the test: its messages to a socket the gateway already closed (the
    // workspace deleted at the end, a stream still acknowledging frames) are logged by Playwright's forwarding
    consoleGuard.allow(/WebSocket is already in CLOSING or CLOSED state/)
  })
  test.afterEach(async ({ org }) => {
    await deleteWorkspaces(org)
  })

  test('the runner\'s page within 2 s; watch-only until Take over; click, keys, é, an input method and the wheel reach the page in order; Give back; hidden, no frames; axe', async ({ page, org, fakeGithub, fakeModel, browserName }) => {
    test.setTimeout(300_000)
    await page.setViewportSize(WIDE)
    const started = Date.now()
    const { log, target, id, firstOpenMs } = await readyPanel(page, org, { fakeGithub, model: fakeModel })

    // Opened again, the panel shows the page within 2 s (the first opening also starts the session's browser)
    await togglePanel(page).click()
    await expect(liveView(page)).toHaveCount(0)
    const againMs = await openPanel(page)
    console.log(`[web-08] the panel's first picture (${browserName}): ${firstOpenMs} ms on the first opening, ${againMs} ms opened again`)
    expect(againMs).toBeLessThan(2_000)
    await shot(page, 'browser-panel-watching')

    // Watch-only: the agent's session takes no input before Take over
    const inputsBefore = calls(log, 'browser-pane:input').length
    await liveView(page).click()
    await page.keyboard.type('zz')
    await page.mouse.wheel(0, 200)
    await holds(() => calls(log, 'browser-pane:input').length, inputsBefore, 1_000, 'input calls while watching')
    expect(inputsBefore).toBe(0)

    // Take over: the page is laid out for the panel; the test page is written into it
    await takeOver(page, target, id)
    expect(await inPage<string>(page, target, id, TEST_PAGE)).toBe('ok')
    const framesBefore = log.frames.length
    await expect.poll(() => log.frames.length, { timeout: 5_000, message: 'the changed page sends a new frame' }).toBeGreaterThan(framesBefore)
    await shot(page, 'browser-panel-taken-over')

    // A click on the button, then typing into the field (é goes as text), then the wheel over the scrolling area
    const button = await screenPointOf(page, target, id, '#btn')
    await page.mouse.click(button.x, button.y)
    await expect.poll(() => pageLog(page, target, id)).toEqual(['click btn'])
    const field = await screenPointOf(page, target, id, '#field')
    await page.mouse.click(field.x, field.y)
    await page.keyboard.type('ab')
    await page.keyboard.type('é')
    await page.keyboard.type('1')
    await expect.poll(() => inPage<string>(page, target, id, 'document.getElementById("field").value')).toBe('abé1')
    if (browserName === 'chromium') {
      // A Japanese input method: composing, then committing, as the DevTools protocol's IME commands do it
      const cdp: CDPSession = await page.context().newCDPSession(page)
      await cdp.send('Input.imeSetComposition', { text: 'にほんご', selectionStart: 4, selectionEnd: 4 })
      await cdp.send('Input.insertText', { text: '日本語' })
      await cdp.detach()
      await expect.poll(() => inPage<string>(page, target, id, 'document.getElementById("field").value')).toBe('abé1日本語')
    }
    const scroller = await screenPointOf(page, target, id, '#scroller')
    await page.mouse.move(scroller.x, scroller.y)
    await page.mouse.wheel(0, 600)
    await expect.poll(() => inPage<number>(page, target, id, 'document.getElementById("scroller").scrollTop'), { message: 'the wheel scrolls the area' }).toBeGreaterThan(0)
    const typed = ['keydown a', 'input a', 'keydown b', 'input b', 'input é', 'keydown 1', 'input 1', ...(browserName === 'chromium' ? ['input 日本語'] : [])]
    expect(await pageLog(page, target, id)).toEqual(['click btn', ...typed, 'scroll'])

    // axe on the panel, the live view focused and not, at 1280 and 390 px
    await expect(page.locator('[data-browser-live-input]')).toBeFocused()
    await expectNoSeriousViolations(page)
    await page.locator('[data-browser-tab-row] [role="tab"]').first().focus()
    await expectNoSeriousViolations(page)
    // At 390 px the panel takes the top of the chat and the chat's own suggestions sit under its composer (axe's
    // target-size on the chat's empty state, not the panel): the panel alone is scanned
    await page.setViewportSize(NARROW)
    await expect(liveView(page)).toBeVisible()
    await expectNoSeriousViolations(page, { include: '[data-browser-panel]' })
    await liveView(page).click()
    await expect(page.locator('[data-browser-live-input]')).toBeFocused()
    await expectNoSeriousViolations(page, { include: '[data-browser-panel]' })
    await shot(page, 'browser-panel-390')
    // Escape twice leaves the live view for the panel's tabs
    await page.keyboard.press('Escape')
    await page.keyboard.press('Escape')
    await expect(page.locator('[data-browser-tab-row] [role="tab"][aria-selected="true"]')).toBeFocused()
    await page.setViewportSize(WIDE)

    // Hidden: unwatched, and no frame while the page moves; shown again, a frame within 2 s
    await expect(liveView(page)).toHaveAttribute('data-live-state', 'live')
    const watching = () => log.requests.filter(r => r.channel === 'browser-pane:watch' || r.channel === 'browser-pane:unwatch')
    const before = watching().length
    console.log(`[web-08] watch and unwatch calls before hiding (${browserName}): ${watching().map(r => `${r.channel.slice('browser-pane:'.length)}@${r.at - started}`).join(' ')}`)
    await setVisible(page, false)
    // The view's last word is an unwatch, which the runner answered: a frame it sent before reading it may still
    // come, none after
    await expect.poll(() => watching().slice(before).map(r => r.channel).at(-1), { message: 'an unwatch once the tab is hidden' }).toBe('browser-pane:unwatch')
    await expect.poll(() => watching().at(-1)!.answered, { message: 'the runner answered the unwatch' }).toBe(true)
    const framesHidden = log.frames.length
    const watchesHidden = watching().length
    await inPage(page, target, id, 'document.getElementById("scroller").scrollTop = 900')
    await holds(() => log.frames.length, framesHidden, 3_000, 'frames while the tab is hidden')
    expect(watching().length, 'no watch while the tab is hidden').toBe(watchesHidden)
    const shownAt = Date.now()
    await setVisible(page, true)
    await expect.poll(() => log.frames.length, { timeout: 2_000, message: 'a new frame once the tab shows again' }).toBeGreaterThan(framesHidden)
    console.log(`[web-08] a frame ${Date.now() - shownAt} ms after the tab showed again (${browserName})`)

    // Give back: watch-only again
    await page.locator('[data-browser-session-actions]').getByRole('button', { name: en('browser.sessions.giveBack') }).click()
    await expect(liveView(page)).not.toHaveAttribute('data-interactive', '')
    const inputsAfter = calls(log, 'browser-pane:input').length
    await liveView(page).click()
    await page.keyboard.type('zz')
    await holds(() => calls(log, 'browser-pane:input').length, inputsAfter, 1_000, 'input calls after Give back')
    expect(log.closes.filter(code => code === 4105 || code === 4107)).toEqual([])
  })

  test('60 s of moving the mouse and typing: at most 30 input calls in any second, and no 4105 close', async ({ page, org, fakeGithub, fakeModel, browserName }) => {
    test.setTimeout(300_000)
    await page.setViewportSize(WIDE)
    const { log, target, id } = await readyPanel(page, org, { fakeGithub, model: fakeModel })
    await takeOver(page, target, id)
    expect(await inPage<string>(page, target, id, TEST_PAGE)).toBe('ok')
    const field = await screenPointOf(page, target, id, '#field')
    await page.mouse.click(field.x, field.y)
    const box = (await liveView(page).boundingBox())!
    const started = Date.now()
    let step = 0
    let typedKeys = 0
    while (Date.now() - started < 60_000) {
      step++
      const angle = step / 10
      await page.mouse.move(box.x + box.width / 2 + Math.cos(angle) * box.width / 3, box.y + box.height / 2 + Math.sin(angle) * box.height / 3)
      if (step % 4 === 0) {
        await page.keyboard.press('x')
        typedKeys++
      }
    }
    const inputs = calls(log, 'browser-pane:input').filter(r => r.at >= started).map(r => r.at)
    const busiest = busiestSecond(inputs)
    const events = calls(log, 'browser-pane:input').filter(r => r.at >= started).reduce((n, r) => n + (Array.isArray(r.args[1]) ? (r.args[1] as unknown[]).length : 1), 0)
    console.log(`[web-08] 60 s of input (${browserName}): ${step} mouse moves and ${typedKeys} keys in, ${inputs.length} input calls carrying ${events} events, at most ${busiest} in any second; gateway closes: ${JSON.stringify(log.closes)}`)
    expect(busiest).toBeLessThanOrEqual(30)
    expect(log.closes).not.toContain(4105)
    // Every key reached the page: the field holds one x per key
    await expect.poll(() => inPage<number>(page, target, id, 'document.getElementById("field").value.length'), { timeout: 15_000 }).toBe(typedKeys)
  })

  test.describe('in Chromium', () => {
    test.skip(({ browserName }) => browserName !== 'chromium', 'the clipboard permission and the DevTools protocol\'s metrics are Chromium\'s')

    test('a paste of 10,001 characters is refused here and sends nothing; a refused clipboard says so; frames and bandwidth of a page that scrolls itself', async ({ page, org, fakeGithub, fakeModel, browserName }) => {
      test.setTimeout(300_000)
      await page.setViewportSize(WIDE)
      const { log, target, id } = await readyPanel(page, org, { fakeGithub, model: fakeModel })
      await takeOver(page, target, id)
      expect(await inPage<string>(page, target, id, TEST_PAGE)).toBe('ok')
      const field = await screenPointOf(page, target, id, '#field')

      // Without the clipboard permission: "allow clipboard access", nothing sent
      await page.mouse.click(field.x, field.y)
      const before = calls(log, 'browser-pane:input').length
      await page.keyboard.press('ControlOrMeta+V')
      await expect(page.getByText(en('cloud.browser.pasteDenied'))).toBeVisible()
      await holds(() => calls(log, 'browser-pane:input').slice(before).some(r => JSON.stringify(r.args).includes('"text"')), false, 1_000, 'a text event after a refused paste')

      // With it: 10,001 characters are refused here; 20 go as one text event
      await page.context().grantPermissions(['clipboard-read', 'clipboard-write'])
      await page.evaluate(text => navigator.clipboard.writeText(text), 'x'.repeat(10_001))
      await page.mouse.click(field.x, field.y)
      const beforeLarge = calls(log, 'browser-pane:input').length
      await page.keyboard.press('ControlOrMeta+V')
      await expect(page.getByText(en('cloud.browser.inputTooLarge'))).toBeVisible()
      await holds(() => calls(log, 'browser-pane:input').slice(beforeLarge).some(r => JSON.stringify(r.args).includes('"text"')), false, 1_000, 'a text event after a paste over 10,000 characters')
      expect(await inPage<string>(page, target, id, 'document.getElementById("field").value')).toBe('')
      await page.evaluate(text => navigator.clipboard.writeText(text), 'pasted-twenty-chars!')
      await page.keyboard.press('ControlOrMeta+V')
      await expect.poll(() => inPage<string>(page, target, id, 'document.getElementById("field").value')).toBe('pasted-twenty-chars!')

      // 10 s of a page that scrolls itself at 1280 x 800: frames a second and bytes a second to this watcher. The panel,
      // expanded in a large window, watches frames of at least that size; the page is laid out at 1280 x 800
      await page.setViewportSize({ width: 1_800, height: 1_100 })
      await page.locator('[data-browser-tab-row]').getByRole('button', { name: en('browser.expand'), exact: true }).click()
      await expect.poll(async () => {
        const box = (await liveView(page).boundingBox())!
        return box.width >= 1_280 && box.height >= 800
      }, { message: 'the expanded panel is at least 1280 x 800' }).toBe(true)
      const expanded = (await liveView(page).boundingBox())!
      await expect.poll(async () => inPage<string>(page, target, id, 'innerWidth + "x" + innerHeight'), { message: 'the page follows the expanded panel' })
        .toBe(`${Math.round(expanded.width)}x${Math.round(expanded.height)}`)
      expect((await runnerCall(page, target, 'browser-pane:set-view-size', [id, { width: 1_280, height: 800 }])).kind).toBe('result')
      await expect.poll(async () => inPage<string>(page, target, id, 'innerWidth + "x" + innerHeight')).toBe('1280x800')
      await inPage(page, target, id, `(() => { document.getElementById('scroller').style.cssText = 'position:absolute;left:0;top:0;width:100%;height:100%;overflow:auto'; const s = document.getElementById('scroller'); let down = true; const step = () => { s.scrollTop += down ? 7 : -7; if (s.scrollTop >= s.scrollHeight - s.clientHeight - 1) down = false; if (s.scrollTop <= 0) down = true; requestAnimationFrame(step) }; requestAnimationFrame(step); return innerWidth + 'x' + innerHeight })()`)
      const from = Date.now() + 1_000
      await expect.poll(() => Date.now(), { timeout: 15_000, intervals: [500] }).toBeGreaterThan(from + 10_000)
      const counted = log.frames.filter(f => f.at >= from && f.at < from + 10_000)
      const fps = counted.length / 10
      const bytesPerSecond = counted.reduce((n, f) => n + f.bytes, 0) / 10
      const size = await inPage<string>(page, target, id, 'innerWidth + "x" + innerHeight')
      console.log(`[web-08] a scrolling page at ${size} (${browserName}): ${fps.toFixed(1)} frames a second, ${(bytesPerSecond / 1_000_000).toFixed(2)} MB a second (base64 JPEG in the socket's messages)`)
      expect(fps).toBeGreaterThanOrEqual(8)
      expect(bytesPerSecond).toBeLessThan(2_000_000)
    })

    test('@nightly the page\'s JavaScript heap stays within 20 MB over 10 minutes of streaming', async ({ page, org, fakeGithub, fakeModel }) => {
      test.setTimeout(900_000)
      await page.setViewportSize(WIDE)
      const { log, target, id } = await readyPanel(page, org, { fakeGithub, model: fakeModel })
      await takeOver(page, target, id)
      await inPage(page, target, id, TEST_PAGE)
      await inPage(page, target, id, `(() => { const s = document.getElementById('scroller'); s.style.cssText = 'position:absolute;left:0;top:0;width:100%;height:100%;overflow:auto'; let down = true; const step = () => { s.scrollTop += down ? 5 : -5; if (s.scrollTop >= s.scrollHeight - s.clientHeight - 1) down = false; if (s.scrollTop <= 0) down = true; requestAnimationFrame(step) }; requestAnimationFrame(step); return 'ok' })()`)
      const cdp = await page.context().newCDPSession(page)
      await cdp.send('Performance.enable')
      const heap = async () => {
        await cdp.send('HeapProfiler.collectGarbage')
        const { metrics } = await cdp.send('Performance.getMetrics')
        return metrics.find(m => m.name === 'JSHeapUsedSize')!.value
      }
      const start = await heap()
      const framesFrom = log.frames.length
      const until = Date.now() + 600_000
      await expect.poll(() => Date.now(), { timeout: 620_000, intervals: [5_000] }).toBeGreaterThan(until)
      const end = await heap()
      console.log(`[web-08] JavaScript heap over 10 minutes of streaming: ${(start / 1e6).toFixed(1)} MB to ${(end / 1e6).toFixed(1)} MB (${((end - start) / 1e6).toFixed(1)} MB), ${log.frames.length - framesFrom} frames drawn`)
      expect(end - start).toBeLessThan(20_000_000)
    })
  })
})
