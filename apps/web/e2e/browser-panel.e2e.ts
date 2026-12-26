/**
 * WEB-08: the Browser panel in the web app shows the runner's browser as RUN-14's live view, on the local stack with
 * runner containers (`NEXGILE_DEV_RUNNERS=provider`; the tests skip without them).
 *
 * The test page: a button, a text field and a 3,000 px tall scrolling area, which record their `click`, `keydown`,
 * `input` (with `data` and `isComposing`), `compositionend` and `scroll` events in the page; the test reads that log
 * with `browser-pane:evaluate`. The first test serves it inside the runner, from a server started in the chat's
 * terminal, and opens it with the panel's address bar (the runner's browser reaches the shell's port through RUN-17's
 * router, behind RUN-09's egress gateway). The other tests write the same page into `about:blank` with
 * `browser-pane:evaluate`, which is quicker.
 *
 * - The panel shows the runner's page (a frame drawn) within 2 s of opening it again; the first opening, which
 *   starts the session's browser, is measured and logged. The address bar opens the test page served inside the
 *   runner, and the panel shows it.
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
 * - Sign-in privacy: the agent's sign-in request, and a security check it meets on a page served inside the runner
 *   (a `challenge` request), taken by the workspace's owner: another member sees "<name> is signing in" and gets no
 *   frame, with no stalled-stream restart, until Done; then a frame within 2 s.
 * - What the web app leaves out: the panel's own menu (reload, copy link, a new tab only for a public address), and
 *   no separate window, cookie import or the person's own Chrome, also not in Settings > Browser. The panel's tools
 *   used by a member who watches: Select element, Annotate, the issues, a GIF and the step rail; a page's confirm()
 *   as a card the panel answers. A kept sign-in: the owner approves the project's `.nexgile/browser.json` in
 *   Settings > Browser, signs in to its staging site served inside the runner, gives the browser back and saves the
 *   sign-in from the bar; Settings > Browser lists it and a new chat's browser opens the site signed in. OPS-16's kill
 *   switches for the terminal and the browser, and both back without a reload.
 */
import { randomBytes } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import type { Browser, BrowserContext, CDPSession, Locator, Page } from '@playwright/test'
import { autoModeVerdict, lastUserText, messageText, offeredToolName } from '../../electron/e2e/support/fake-llm-server.ts'
import { expectNoSeriousViolations } from './support/axe.ts'
import { expect, test, type AddMember, type TestOrg } from './support/fixtures.ts'
import { ConsoleGuard } from './support/guards.ts'
import { rescueCutLoads } from './support/load.ts'
import { routeRunnerSockets } from './support/runner-sockets.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from './support/runners.ts'
import { askedBy, gate, hasTools } from './support/scripted.ts'
import { en } from './support/session-checks.ts'
import { holds } from './support/waits.ts'
import { asOwner, createReadyWorkspace, deleteWorkspaces, runnerCall } from './support/workspace.ts'
import { setFlag } from './support/admin.ts'

const WIDE = { width: 1280, height: 900 }
const NARROW = { width: 390, height: 844 }

const shot = (page: Page, name: string) => page.screenshot({ path: test.info().outputPath(`${name}.png`) })

type Target = { orgId: string; workspaceId: string }

/** What the page and the runner said to each other about the live view, as the routed socket saw it. */
interface LiveLog {
  /**
   * The page's requests on the recorded channels (`browser-pane:*` unless told otherwise): when, channel, arguments,
   * whether the runner answered it yet, and the error code it answered with (null: none, or no answer yet).
   */
  requests: Array<{ at: number; id: string; channel: string; args: unknown[]; readonly answered: boolean; readonly error: string | null }>
  /** `browser-pane:frame` pushes to the page: when, and the message's size. */
  frames: Array<{ at: number; bytes: number }>
  readonly closes: readonly number[]
}

async function recordLiveView(page: Page, prefixes: readonly string[] = ['browser-pane:']): Promise<LiveLog> {
  const requests: LiveLog['requests'] = []
  const frames: LiveLog['frames'] = []
  const answers = new Map<string, string | null>()
  const sockets = await routeRunnerSockets(page, (text) => {
    if (text.includes('"browser-pane:frame"')) frames.push({ at: Date.now(), bytes: text.length })
    else {
      const envelope = JSON.parse(text) as { type?: string; id?: string; error?: { code?: string } }
      if ((envelope.type === 'response' || envelope.type === 'error') && envelope.id) answers.set(envelope.id, envelope.error?.code ?? null)
    }
    return text
  }, (text) => {
    if (!prefixes.some(prefix => text.includes(`"${prefix}`))) return
    const envelope = JSON.parse(text) as { type?: string; id?: string; channel?: string; args?: unknown[] }
    if (envelope.type === 'request' && envelope.channel && prefixes.some(prefix => envelope.channel!.startsWith(prefix))) {
      const id = envelope.id ?? ''
      requests.push({ at: Date.now(), id, channel: envelope.channel, args: envelope.args ?? [], get answered() { return answers.has(id) }, get error() { return answers.get(id) ?? null } })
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

/** The test page as the server inside the runner sends it: `TEST_PAGE` builds it as it loads. */
const TEST_PAGE_HTML = `<!doctype html><meta charset="utf-8"><title>live-view-test</title><body><script>${TEST_PAGE}</script></body>`

/** A page as Cloudflare's check shows it ("Just a moment...", its stage): the runner's challenge detection reads it as one. */
const CHALLENGE_PAGE_HTML = '<!doctype html><meta charset="utf-8"><title>Just a moment...</title><body><h1>Checking your browser</h1><div id="challenge-stage" style="width:300px;height:65px"></div></body>'

/** The password the test types into the shop's sign-in page (a test page's, made up here). */
const SHOP_PASSWORD = `shop-${randomBytes(4).toString('hex')}`

/**
 * The shop's staging site, for a kept sign-in: a sign-in form (a user name and a password field) that posts to
 * `/login`, which sets a session cookie for a day and goes back to `/`; with the cookie, `/` is "signed-in" and has no
 * password field. The password is the run's own, so the script is built at run time.
 */
const shopSite = (password: string) => [
  'const page = (title, body) => new Response("<!doctype html><meta charset=\\"utf-8\\"><title>" + title + "</title><body>" + body + "</body>", { headers: { "content-type": "text/html" } })',
  'Bun.serve({ port: 3000, async fetch(request) {',
  '  const url = new URL(request.url)',
  '  if (request.method === "POST" && url.pathname === "/login") {',
  `    if ((await request.formData()).get("password") !== ${JSON.stringify(password)}) return page("sign-in", "<p>Wrong password</p>")`,
  '    return new Response(null, { status: 303, headers: { location: "/", "set-cookie": "shop_session=signed-in; Path=/; Max-Age=86400; HttpOnly; SameSite=Lax" } })',
  '  }',
  '  if ((request.headers.get("cookie") || "").includes("shop_session=signed-in")) return page("signed-in", "<h1>Signed in to the shop</h1>")',
  '  return page("sign-in", "<form method=\\"post\\" action=\\"/login\\"><p><input id=\\"user\\" name=\\"user\\" autocomplete=\\"username\\"></p><p><input id=\\"password\\" type=\\"password\\" name=\\"password\\" autocomplete=\\"current-password\\"></p><p><button id=\\"go\\" type=\\"submit\\">Sign in</button></p></form>")',
  '} })',
  'console.log("Serving the test page")',
].join('\n')

/** The project's `.nexgile/browser.json`: a staging environment at the shop's address inside the workspace. */
const SHOP_PROJECT_FILE = JSON.stringify({ environments: { staging: { kind: 'staging', url: 'http://localhost:3000' } } }, null, 2)

/** Serves `html` inside the runner on port 3000 (see `serveInRunner`). Resolves with the page's address. */
const servePage = (page: Page, html: string) => serveInRunner(page, `Bun.serve({ port: 3000, fetch() { return new Response(${JSON.stringify(html)}, { headers: { 'content-type': 'text/html' } }) } }); console.log('Serving the test page')`)

/**
 * Runs `script` (a Bun server on port 3000 that prints "Serving the test page" once it listens) inside the runner,
 * from the chat's terminal as a member starts a server: the shell's sandbox has an inbound socket of its own (RUN-22),
 * so the runner's browser reaches its port through RUN-17's router. The script goes base64-encoded, so the shell sees
 * no quote or `$` of it, and the command goes as one paste. The terminal is hidden again; the server keeps running in
 * its shell. Resolves with the server's address.
 */
async function serveInRunner(page: Page, script: string): Promise<string> {
  const command = `bun -e "eval(atob('${Buffer.from(script).toString('base64')}'))"`
  await terminalToggle(page).click()
  await expect(page.locator('[data-terminal]').first()).toHaveAttribute('data-terminal-state', 'running', { timeout: 60_000 })
  await expect.poll(() => terminalLines(page), { timeout: 30_000, message: 'the shell\'s prompt' }).toContainEqual(expect.stringMatching(/\$$/))
  await page.locator('[data-terminal-view]').first().click()
  await page.keyboard.insertText(command)
  await page.keyboard.press('Enter')
  await expect.poll(() => terminalLines(page), { timeout: 30_000, message: 'the server in the terminal is listening' }).toContain('Serving the test page')
  await terminalToggle(page).click()
  await expect(page.locator('[data-terminal]')).toHaveCount(0)
  return 'http://localhost:3000/'
}

/**
 * Where an element of the runner's page is drawn in the web page: the frame is the page's viewport, fitted into the
 * live view with its shape kept and centred.
 */
async function screenPointOf(page: Page, target: Target, id: string, selector: string): Promise<{ x: number; y: number }> {
  return drawnAt(page, await pagePointOf(page, target, id, selector))
}

/** An element's middle in the runner's page, in the page's own pixels, with the page's size (read as the holder). */
interface PagePoint { x: number; y: number; w: number; h: number }
async function pagePointOf(page: Page, target: Target, id: string, selector: string): Promise<PagePoint> {
  return JSON.parse(await inPage<string>(page, target, id, `(() => { const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return JSON.stringify({ x: r.left + r.width / 2, y: r.top + r.height / 2, w: innerWidth, h: innerHeight }) })()`)) as PagePoint
}

/** Where a point of the runner's page is drawn in the live view as it is laid out now. */
async function drawnAt(page: Page, at: PagePoint): Promise<{ x: number; y: number }> {
  const box = (await liveView(page).boundingBox())!
  const scale = Math.min(box.width / at.w, box.height / at.h)
  return { x: box.x + (box.width - at.w * scale) / 2 + at.x * scale, y: box.y + (box.height - at.h * scale) / 2 + at.y * scale }
}

/** Types `url` into the panel's address bar and presses Enter; the runner's browser then shows the page titled `title`. */
async function openWithAddressBar(page: Page, target: Target, id: string, url: string, title: string): Promise<void> {
  const address = page.getByRole('textbox', { name: en('browser.urlPlaceholder'), exact: true })
  await address.fill(url)
  await address.press('Enter')
  await expect.poll(() => inPage<string>(page, target, id, 'location.href + " " + document.title'), { timeout: 30_000, message: `the runner's browser shows ${url}` })
    .toBe(`${url} ${title}`)
  await expect(address).toHaveValue(new RegExp(new URL(url).host.replace(/[.]/g, '\\.')))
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
  return { log, target, id, firstOpenMs, sessionId, route: chatRoute(page) }
}

/** The chat's place in the shared app (`?route=`), for another member to open the same chat. */
function chatRoute(page: Page): string {
  const route = new URL(page.url()).searchParams.get('route')
  if (!route) throw new Error(`the chat's page has no route in its address: ${page.url()}`)
  return route
}

const workspaceAddress = (org: TestOrg, workspaceId: string, route: string) => `/o/${org.slug}/agents/w/${workspaceId}?route=${encodeURIComponent(route)}`

/** Gives the session's browser back with the session bar's button. */
async function giveBack(page: Page): Promise<void> {
  await page.locator('[data-browser-session-actions]').getByRole('button', { name: en('browser.sessions.giveBack') }).click()
  await expect(liveView(page)).not.toHaveAttribute('data-interactive', '')
}

/** Who has the browser, as the runner says. */
async function holderOf(page: Page, target: Target, id: string): Promise<{ sub: string; name: string } | null> {
  const listed = await runnerCall(page, target, 'browser-pane:list')
  if (listed.kind !== 'result') return null
  const info = (listed.result as Array<{ id: string; takeover?: { holder?: { sub: string; name: string } } | null }>).find(i => i.id === id)
  return info?.takeover?.holder ?? null
}

const terminalToggle = (page: Page) => page.getByRole('button', { name: en('terminal.togglePane'), exact: true })

/** The terminal's screen, one string per row, trailing spaces taken off. */
async function terminalLines(page: Page): Promise<string[]> {
  return page.locator('[data-terminal-view] .xterm-rows > div').evaluateAll(rows => rows.map(row => (row.textContent ?? '').replace(/\u00a0/g, ' ').trimEnd()))
}

/** Another person of the organisation in a browser of their own: given `role` on the workspace, signed in at the chat. */
interface Member { context: BrowserContext; page: Page; log: LiveLog; guard: ConsoleGuard; userId: string }

async function joinAs(
  browser: Browser,
  org: TestOrg,
  target: Target,
  route: string,
  email: string,
  role: 'editor' | 'viewer',
  fixtures: { addMember: AddMember; signInAs: (page: Page, email: string, returnTo?: string) => Promise<{ id: string }> },
  prefixes?: readonly string[],
): Promise<Member> {
  // An editor of the organisation, given the role on the workspace (an organisation viewer could not edit it)
  const userId = await fixtures.addMember(org, email, 'editor')
  await asOwner(org, client => client.call('workspaces.access.set', { params: { orgId: org.id, workspaceId: target.workspaceId, userId }, body: { role } }))
  const context = await browser.newContext({ viewport: WIDE })
  const page = await context.newPage()
  const guard = new ConsoleGuard().attach(page)
  guard.allow(/WebSocket is already in CLOSING or CLOSED state/)
  rescueCutLoads(page, { guard })
  const log = await recordLiveView(page, prefixes)
  await fixtures.signInAs(page, email, workspaceAddress(org, target.workspaceId, route))
  // The chat, with the Browser panel's button in its title bar
  await expect(togglePanel(page)).toBeVisible({ timeout: 120_000 })
  return { context, page, log, guard, userId }
}

/** Closes the members' browsers; their pages logged no error. */
async function leave(members: Member[]): Promise<void> {
  for (const member of members) await member.context.close()
  for (const member of members) member.guard.check()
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

    // The test page, served inside the runner from the chat's terminal
    const served = await servePage(page, TEST_PAGE_HTML)

    // Take over: the page is laid out for the panel; the address bar opens the served test page, and the panel shows it
    await takeOver(page, target, id)
    const framesBefore = log.frames.length
    await openWithAddressBar(page, target, id, served, 'live-view-test')
    expect(await inPage<boolean>(page, target, id, 'Array.isArray(window.__events)'), 'the page\'s own script ran').toBe(true)
    await expect.poll(() => log.frames.length, { timeout: 5_000, message: 'the served page sends a new frame' }).toBeGreaterThan(framesBefore)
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

/** The agent's page for the driving test: a heading and a text field, written into `about:blank` by its first step. */
const AGENT_PAGE = `(() => {
  document.body.innerHTML = '<style>body{margin:0;font:16px sans-serif;background:#fff}#f{position:absolute;left:24px;top:96px;width:260px;height:32px;font-size:18px}</style><h1 id="h">Driven by the agent</h1><input id="f" autocomplete="off">'
  return 'step 1 done'
})()`

const GUIDE_REFUSAL = 'You must read the browser tools guide before using browser automation.'

/** The text of each tool result in a chat request whose call named one of `tools`, in order. */
function toolResults(body: { messages?: Array<{ role?: string; tool_call_id?: string; tool_calls?: Array<{ id: string; function?: { name?: string } }> }> }, tools: string[]): string[] {
  const messages = body.messages ?? []
  const names = new Map<string, string>()
  for (const message of messages) for (const call of message.tool_calls ?? []) names.set(call.id, call.function?.name ?? '')
  return messages.filter(m => m.role === 'tool' && tools.includes(names.get(m.tool_call_id ?? '') ?? '')).map(m => messageText(m))
}

test.describe('who may do what in the Browser panel and the terminal (WEB-08)', () => {
  test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)
  test.beforeEach(({ consoleGuard }) => {
    consoleGuard.allow(/WebSocket is already in CLOSING or CLOSED state/)
  })
  test.afterEach(async ({ org }) => {
    await deleteWorkspaces(org)
  })

  test('a viewer watches the Browser panel and reads the terminal, with no Take over, input, New tab or Restart; a terminal:write and a browser-pane:input called by hand are refused before they are sent, the page says so once and stays usable', async ({ page, browser, org, fakeGithub, fakeModel, addMember, signInAs }) => {
    test.setTimeout(480_000)
    await page.setViewportSize(WIDE)
    const { target, id, sessionId, route } = await readyPanel(page, org, { fakeGithub, model: fakeModel })
    // The owner writes the test page into the chat's browser and prints a line in the chat's terminal
    await takeOver(page, target, id)
    expect(await inPage<string>(page, target, id, TEST_PAGE)).toBe('ok')
    await giveBack(page)
    await terminalToggle(page).click()
    await expect(page.locator('[data-terminal]').first()).toHaveAttribute('data-terminal-state', 'running', { timeout: 60_000 })
    await expect.poll(() => terminalLines(page), { timeout: 30_000, message: 'the shell\'s prompt' }).toContainEqual(expect.stringMatching(/\$$/))
    await page.locator('[data-terminal-view]').first().click()
    await page.keyboard.type('echo viewer-reads-$((6*7))')
    await page.keyboard.press('Enter')
    await expect.poll(() => terminalLines(page)).toContain('viewer-reads-42')

    const viewer = await joinAs(browser, org, target, route, 'viewer@acme.test', 'viewer', { addMember, signInAs }, ['browser-pane:', 'terminal:'])
    try {
      const v = viewer.page
      await expect(v.locator('[data-view-only]')).toBeVisible()
      // The chat that opens is no change of the viewer's: nothing says one was refused
      await holds(() => v.locator('[data-sonner-toast]').count(), 0, 3_000, 'the toasts after the chat opened')

      // The Browser panel shows the chat's browser, watch-only: nothing opened for the viewer, nothing to take over,
      // no New tab, the address as text, and no input sent
      await togglePanel(v).click()
      await expect(liveView(v)).toHaveAttribute('data-live-state', 'live', { timeout: 60_000 })
      await expect(liveView(v)).not.toHaveAttribute('data-interactive', '')
      await expect(v.locator('[data-browser-address]')).toBeVisible()
      await expect(v.getByRole('button', { name: en('browser.sessions.takeOver') })).toHaveCount(0)
      await expect(v.locator('[data-browser-owner-take-over]')).toHaveCount(0)
      await expect(v.getByRole('button', { name: en('browser.newTab'), exact: true })).toHaveCount(0)
      await expect(v.getByRole('button', { name: en('browser.toolbar.annotate'), exact: true })).toHaveCount(0)
      await liveView(v).click()
      await v.keyboard.type('zz')
      await v.mouse.wheel(0, 200)
      await holds(() => calls(viewer.log, 'browser-pane:input').length, 0, 1_000, 'the viewer\'s input calls')
      await expect(v.locator('[data-sonner-toast]')).toHaveCount(0)
      await expectNoSeriousViolations(v, { include: '[data-browser-panel]' })
      await shot(v, 'browser-panel-viewer')

      // The terminal: the owner's output, read only; no Clear, Restart or End, and the viewer's keys go nowhere
      await terminalToggle(v).click()
      await expect(v.locator('[data-terminal-view-only]')).toHaveText(en('cloud.terminal.viewOnly'), { timeout: 30_000 })
      await expect.poll(() => terminalLines(v), { timeout: 15_000, message: 'the owner\'s output in the viewer\'s terminal' }).toContain('viewer-reads-42')
      for (const key of ['terminal.clear', 'terminal.restart', 'terminal.kill']) await expect(v.getByRole('button', { name: en(key), exact: true })).toHaveCount(0)
      await v.locator('[data-terminal-view]').first().click()
      await v.keyboard.type('echo typed-by-viewer')
      await v.keyboard.press('Enter')
      const changing = () => viewer.log.requests.filter(r => /^terminal:(open|write|resize|restart|close|stop)$/.test(r.channel)).length
      await holds(changing, 0, 2_000, 'the viewer\'s calls that would change a terminal')
      expect(calls(viewer.log, 'browser-pane:create')).toEqual([])
      expect(calls(viewer.log, 'terminal:getOutput').length).toBeGreaterThan(0)
      await expectNoSeriousViolations(v, { include: '[data-terminal]' })
      await shot(v, 'terminal-viewer')

      // By hand through the page's own functions: both refused for the role before anything is sent (the gateway refuses
      // the same, `gateway.integration.ts`), one toast, the page goes on
      const outcomes = await v.evaluate(async ({ terminalId, instanceId }) => {
        const api = (window as unknown as { electronAPI: { terminal: { write(id: string, data: string): Promise<void> }; browserPane: { input(id: string, events: unknown[]): Promise<unknown> } } }).electronAPI
        const outcome = (call: Promise<unknown>) => call.then(() => 'sent', () => 'refused')
        return [await outcome(api.terminal.write(terminalId, 'echo hand-sent\r')), await outcome(api.browserPane.input(instanceId, [{ kind: 'text', text: 'hand-sent' }]))]
      }, { terminalId: sessionId, instanceId: id })
      expect(outcomes).toEqual(['refused', 'refused'])
      await holds(() => viewer.log.requests.filter(r => r.channel === 'terminal:write' || r.channel === 'browser-pane:input').length, 0, 1_000, 'the refused calls on the connection')
      const toasts = v.locator('[data-sonner-toast]')
      await expect(toasts.filter({ hasText: en('cloud.workspace.viewOnlyRefused') })).toHaveCount(1, { timeout: 15_000 })
      await holds(() => toasts.count(), 1, 2_000, 'the toasts after the refused calls')
      expect(await terminalLines(page)).not.toContain('hand-sent')
      // Still usable: the panel keeps showing the page; closed and opened again, the terminal shows the output again
      await expect(liveView(v)).toHaveAttribute('data-live-state', 'live')
      await terminalToggle(v).click()
      await expect(v.locator('[data-terminal]')).toHaveCount(0)
      await terminalToggle(v).click()
      await expect.poll(() => terminalLines(v), { timeout: 15_000, message: 'the output once the terminal shows again' }).toContain('viewer-reads-42')
      expect(viewer.log.closes.filter(code => code >= 4000)).toEqual([])
    } finally {
      await leave([viewer])
    }
  })

  test('member A has the browser: member B (an editor) sees A\'s name and View only, sends nothing and has no Take over; the workspace\'s owner takes it from A', async ({ page, browser, org, fakeGithub, fakeModel, addMember, signInAs }) => {
    test.setTimeout(480_000)
    await page.setViewportSize(WIDE)
    const { target, id, route } = await readyPanel(page, org, { fakeGithub, model: fakeModel })
    const a = await joinAs(browser, org, target, route, 'editor@acme.test', 'editor', { addMember, signInAs })
    const b = await joinAs(browser, org, target, route, 'member@acme.test', 'editor', { addMember, signInAs })
    try {
      await openPanel(a.page)
      await openPanel(b.page)
      // A takes it over and writes the test page
      await takeOver(a.page, target, id)
      expect(await inPage<string>(a.page, target, id, TEST_PAGE)).toBe('ok')
      const holder = (await holderOf(page, target, id))!
      expect(holder.name.trim()).not.toBe('')

      // B: A's name, View only, no Take over; B's clicks and keys are not sent and reach nothing
      await expect(b.page.locator('[data-browser-live-status]')).toHaveAttribute('data-holder', 'member', { timeout: 15_000 })
      await expect(b.page.locator('[data-browser-session-bar]')).toContainText(en('cloud.browser.holder', { name: holder.name }))
      await expect(b.page.locator('[data-live-line="viewOnly"]')).toHaveText(en('cloud.browser.viewOnly'))
      await expect(b.page.getByRole('button', { name: en('browser.sessions.takeOver') })).toHaveCount(0)
      await expect(b.page.locator('[data-browser-owner-take-over]')).toHaveCount(0)
      await expect(liveView(b.page)).not.toHaveAttribute('data-interactive', '')
      const field = await screenPointOf(a.page, target, id, '#field')
      await b.page.mouse.click(field.x, field.y)
      await b.page.keyboard.type('zz')
      await holds(() => calls(b.log, 'browser-pane:input').length, 0, 1_500, 'B\'s input calls')
      expect(await pageLog(a.page, target, id)).toEqual([])
      await expectNoSeriousViolations(b.page, { include: '[data-browser-panel]' })
      await shot(b.page, 'browser-panel-view-only-member')

      // The owner is offered "Take it from A", which hands the browser to the owner
      const take = page.locator('[data-browser-owner-take-over]')
      await expect(take).toHaveText(en('cloud.browser.ownerTakeOver', { name: holder.name }), { timeout: 15_000 })
      await take.click()
      await expect(liveView(page)).toHaveAttribute('data-interactive', '', { timeout: 15_000 })
      await expect.poll(async () => (await holderOf(page, target, id))?.sub, { message: 'the runner names the owner as the browser\'s holder' }).not.toBe(holder.sub)
      const owner = (await holderOf(page, target, id))!
      await expect(a.page.locator('[data-browser-live-status]')).toHaveAttribute('data-holder', 'member', { timeout: 15_000 })
      await expect(a.page.locator('[data-browser-session-bar]')).toContainText(en('cloud.browser.holder', { name: owner.name }))
      await expect(liveView(a.page)).not.toHaveAttribute('data-interactive', '')
      // The owner's typing reaches the page
      const ownerField = await screenPointOf(page, target, id, '#field')
      await page.mouse.click(ownerField.x, ownerField.y)
      await page.keyboard.type('ow')
      await expect.poll(() => inPage<string>(page, target, id, 'document.getElementById("field").value')).toBe('ow')
      await giveBack(page)
    } finally {
      await leave([a, b])
    }
  })

  test('the agent drives its browser: the view follows and input is ignored; after Take over the person\'s typing reaches the page and the agent waits; after Give back it goes on. Its sign-in request taken by one member: the other sees who signs in and no picture, and pictures again within 2 s of Done', async ({ page, browser, org, fakeGithub, scriptedModel, addMember, signInAs }) => {
    test.setTimeout(480_000)
    await page.setViewportSize(WIDE)
    const cue = `Drive the browser for check ${randomBytes(3).toString('hex')}`
    const stepTwo = gate()
    const results: string[] = []
    const model = await scriptedModel((body) => {
      const who = askedBy(body)
      if (who === 'reviewer') return { content: autoModeVerdict('allow') }
      if (who === 'coordinator') return { content: 'NO_REPLY' }
      if (who !== 'chat' || !hasTools(body) || !lastUserText(body).includes(cue)) return undefined
      const browserTool = offeredToolName(body, /(^|_)browser_tool$/)!
      const requestTool = offeredToolName(body, /(^|_)browser_request_takeover$/)!
      const all = toolResults(body, [browserTool, requestTool])
      // The guide comes first (the prerequisite check names its path); then the steps, one a request
      const refusal = all.at(-1)?.startsWith(GUIDE_REFUSAL) ? all.at(-1)! : null
      const readTool = offeredToolName(body, /^read$/i)
      const guide = refusal ? /Read (\S+) first/.exec(refusal)?.[1] : undefined
      if (guide && readTool && toolResults(body, [readTool]).length === 0) return { toolCalls: [{ name: readTool, arguments: { path: guide } }] }
      const done = all.filter(text => !text.startsWith(GUIDE_REFUSAL))
      results.splice(0, results.length, ...done)
      if (done.length === 0) return { toolCalls: [{ name: browserTool, arguments: { command: ['evaluate', AGENT_PAGE] } }] }
      // Its next step reaches the browser only once the test opens the gate (the person takes over meanwhile)
      if (done.length === 1) return { toolCalls: [{ name: browserTool, arguments: { command: ['evaluate', 'document.getElementById("f").value'] } }], holdUntil: stepTwo.promise }
      if (done.length === 2) return { toolCalls: [{ name: requestTool, arguments: { reason: 'Sign in to the shop with your own account.', timeoutMinutes: 5 } }] }
      return { content: 'Done driving.' }
    }, { reply: 'OK.' })
    const { log, target, id, route } = await readyPanel(page, org, { fakeGithub, model })
    const b = await joinAs(browser, org, target, route, 'member@acme.test', 'editor', { addMember, signInAs })
    try {
      await openPanel(b.page)
      await page.locator('[contenteditable="true"]').first().click()
      await page.keyboard.type(cue)
      const framesBefore = log.frames.length
      await page.getByRole('button', { name: en('shortcuts.sendMessage') }).click()

      // The agent's first step: the view follows it; the person's clicks and keys are not sent
      await expect.poll(() => results.length, { timeout: 120_000, message: 'the agent\'s first step wrote its page' }).toBe(1)
      expect(results[0]).toContain('step 1 done')
      await expect.poll(() => log.frames.length, { timeout: 5_000, message: 'a frame of the agent\'s page' }).toBeGreaterThan(framesBefore)
      await expect(liveView(page)).not.toHaveAttribute('data-interactive', '')
      await liveView(page).click()
      await page.keyboard.type('zz')
      await holds(() => calls(log, 'browser-pane:input').length, 0, 1_000, 'input calls while the agent drives')

      // Take over; the agent's next step comes and waits until Give back, while the person types into the field
      await takeOver(page, target, id)
      stepTwo.open()
      const awaiting = en('browser.sessions.youDriveAwaiting').split('{{action}}')
      await expect(page.locator('[data-browser-session-bar]').getByRole('status')).toContainText(awaiting[0]!.trim(), { timeout: 30_000 })
      await expect(page.locator('[data-browser-session-bar]').getByRole('status')).toContainText(awaiting[1]!.trim())
      const field = await screenPointOf(page, target, id, '#f')
      await page.mouse.click(field.x, field.y)
      await page.keyboard.type('typed-by-person')
      await expect.poll(() => inPage<string>(page, target, id, 'document.getElementById("f").value')).toBe('typed-by-person')
      await holds(() => results.length, 1, 2_000, 'the agent\'s results while the person has the browser')
      await giveBack(page)
      await expect.poll(() => results.length, { timeout: 30_000, message: 'the agent\'s second step answered after Give back' }).toBeGreaterThanOrEqual(2)
      expect(results[1]).toContain('typed-by-person')

      // The agent asks for a sign-in; the owner takes it: B sees who signs in on a cleared view and gets no picture
      const banner = page.locator('[data-browser-takeover]')
      await expect(banner.locator('[data-takeover-reason]')).toHaveText('Sign in to the shop with your own account.', { timeout: 60_000 })
      await expect(b.page.locator('[data-browser-takeover] [data-takeover-take]')).toBeVisible()
      await banner.locator('[data-takeover-take]').click()
      const owner = await expect.poll(async () => (await holderOf(page, target, id))?.name ?? '', { message: 'the owner has the browser' }).not.toBe('').then(() => holderOf(page, target, id))
      await expect(liveView(b.page)).toHaveAttribute('data-live-state', 'withheld', { timeout: 15_000 })
      await expect(b.page.locator('[data-live-line="signingIn"]')).toHaveText(en('cloud.browser.signingIn', { name: owner!.name }))
      await expect(b.page.locator('[data-browser-takeover]')).toHaveCount(0)
      const withheldFrames = b.log.frames.length
      const withheldWatches = b.log.requests.filter(r => r.channel === 'browser-pane:watch' || r.channel === 'browser-pane:unwatch').length
      await holds(() => b.log.frames.length, withheldFrames, 5_500, 'frames to B while the owner signs in')
      expect(b.log.requests.filter(r => r.channel === 'browser-pane:watch' || r.channel === 'browser-pane:unwatch').length, 'no stalled-stream restart').toBe(withheldWatches)
      await expect(liveView(b.page)).toHaveAttribute('data-live-state', 'withheld')
      await shot(b.page, 'browser-panel-signing-in')

      // Done: the agent goes on, and B's pictures come back within 2 s
      const doneAt = Date.now()
      await banner.getByRole('button', { name: en('browser.takeover.done') }).click()
      await expect.poll(() => b.log.frames.length, { timeout: 2_000, message: 'a frame to B after Done' }).toBeGreaterThan(withheldFrames)
      console.log(`[web-08] B's first frame ${Date.now() - doneAt} ms after Done`)
      await expect(liveView(b.page)).toHaveAttribute('data-live-state', 'live')
      await expect(page.getByText('Done driving.').first()).toBeVisible({ timeout: 60_000 })
      expect(results[2]).toContain('pressed Done')
    } finally {
      await leave([b])
    }
  })

  test('a security check the agent meets on a page served in the workspace (a `challenge` request), taken by one member: the other sees who signs in and no picture, and pictures again within 2 s of Done', async ({ page, browser, org, fakeGithub, scriptedModel, addMember, signInAs }) => {
    test.setTimeout(420_000)
    await page.setViewportSize(WIDE)
    const cue = `Open the shop for check ${randomBytes(3).toString('hex')}`
    const results: string[] = []
    let served = ''
    const model = await scriptedModel((body) => {
      const who = askedBy(body)
      if (who === 'reviewer') return { content: autoModeVerdict('allow') }
      if (who === 'coordinator') return { content: 'NO_REPLY' }
      if (who !== 'chat' || !hasTools(body) || !lastUserText(body).includes(cue)) return undefined
      const browserTool = offeredToolName(body, /(^|_)browser_tool$/)!
      const all = toolResults(body, [browserTool])
      // The guide comes first (the prerequisite check names its path); then the page
      const refusal = all.at(-1)?.startsWith(GUIDE_REFUSAL) ? all.at(-1)! : null
      const readTool = offeredToolName(body, /^read$/i)
      const guide = refusal ? /Read (\S+) first/.exec(refusal)?.[1] : undefined
      if (guide && readTool && toolResults(body, [readTool]).length === 0) return { toolCalls: [{ name: readTool, arguments: { path: guide } }] }
      const done = all.filter(text => !text.startsWith(GUIDE_REFUSAL))
      results.splice(0, results.length, ...done)
      if (done.length === 0) return { toolCalls: [{ name: browserTool, arguments: { command: ['navigate', served] } }] }
      return { content: 'Waiting for the security check.' }
    }, { reply: 'OK.' })
    const { target, id, route } = await readyPanel(page, org, { fakeGithub, model })
    // The shop's page shows Cloudflare's check, served inside the runner from the chat's terminal
    served = await servePage(page, CHALLENGE_PAGE_HTML)
    const b = await joinAs(browser, org, target, route, 'member@acme.test', 'editor', { addMember, signInAs })
    try {
      await openPanel(b.page)
      await page.locator('[contenteditable="true"]').first().click()
      await page.keyboard.type(cue)
      await page.getByRole('button', { name: en('shortcuts.sendMessage') }).click()

      // The agent opens it: the runner's browser sees the check and hands the page to the members (`challenge`)
      await expect.poll(() => results.length, { timeout: 120_000, message: 'the agent opened the page' }).toBe(1)
      expect(results[0]).toContain('Security verification detected (cloudflare)')
      const banner = page.locator('[data-browser-takeover]')
      await expect(banner.locator('[data-takeover-reason]')).toHaveText('Complete the security check (cloudflare) on this page, then press Done.', { timeout: 60_000 })
      await expect(b.page.locator('[data-browser-takeover] [data-takeover-take]')).toBeVisible()

      // The owner takes it: B sees who signs in on a cleared view, gets no picture, and its stream is not restarted
      await banner.locator('[data-takeover-take]').click()
      await expect.poll(async () => (await holderOf(page, target, id))?.name ?? '', { message: 'the owner has the browser' }).not.toBe('')
      const owner = await holderOf(page, target, id)
      await expect(liveView(b.page)).toHaveAttribute('data-live-state', 'withheld', { timeout: 15_000 })
      await expect(b.page.locator('[data-live-line="signingIn"]')).toHaveText(en('cloud.browser.signingIn', { name: owner!.name }))
      await expect(b.page.locator('[data-browser-takeover]')).toHaveCount(0)
      const withheldFrames = b.log.frames.length
      const withheldWatches = b.log.requests.filter(r => r.channel === 'browser-pane:watch' || r.channel === 'browser-pane:unwatch').length
      await holds(() => b.log.frames.length, withheldFrames, 5_500, 'frames to B while the owner passes the check')
      expect(b.log.requests.filter(r => r.channel === 'browser-pane:watch' || r.channel === 'browser-pane:unwatch').length, 'no stalled-stream restart').toBe(withheldWatches)
      await expect(liveView(b.page)).toHaveAttribute('data-live-state', 'withheld')
      await shot(b.page, 'browser-panel-challenge-signing-in')

      // Done: B's pictures come back within 2 s
      const doneAt = Date.now()
      await banner.getByRole('button', { name: en('browser.takeover.done') }).click()
      await expect.poll(() => b.log.frames.length, { timeout: 2_000, message: 'a frame to B after Done' }).toBeGreaterThan(withheldFrames)
      console.log(`[web-08] after the security check, B's first frame ${Date.now() - doneAt} ms after Done`)
      await expect(liveView(b.page)).toHaveAttribute('data-live-state', 'live')
      await expect(page.getByText('Waiting for the security check.').first()).toBeVisible({ timeout: 60_000 })
    } finally {
      await leave([b])
    }
  })
})

test.describe('what the web app leaves out, and the kill switches (WEB-08)', () => {
  test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)
  test.beforeEach(({ consoleGuard }) => {
    consoleGuard.allow(/WebSocket is already in CLOSING or CLOSED state/)
  })
  test.afterEach(async ({ org }) => {
    await deleteWorkspaces(org)
  })

  test('the panel\'s own menu: reload, copy link, and a new tab only for a public address; a separate window, cookie import and your own Chrome appear nowhere, also not in Settings > Browser', async ({ page, org, fakeGithub, fakeModel }) => {
    test.setTimeout(300_000)
    await page.setViewportSize(WIDE)
    const { log, target, id, sessionId } = await readyPanel(page, org, { fakeGithub, model: fakeModel })
    // No Open window beside the menu (the runner's browser has no window to open)
    await expect(page.getByRole('button', { name: en('browser.popOut') })).toHaveCount(0)

    // The empty page: Reload, and no address to copy or open; never Import cookies
    await takeOver(page, target, id)
    const menuButton = page.locator('[data-browser-panel-menu]')
    const menu = page.getByRole('menu')
    const item = (action: string) => menu.locator(`[data-panel-menu-item="${action}"]`)
    await menuButton.click()
    await expect(menu.locator('[data-panel-menu-item]')).toHaveCount(3)
    await expect(item('reload')).toHaveText(en('browser.reload'))
    await expect(item('reload')).not.toHaveAttribute('data-disabled', '')
    await expect(item('copyLink')).toHaveText(en('browser.copyLink'))
    await expect(item('copyLink')).toHaveAttribute('data-disabled', '')
    await expect(item('openExternal')).toHaveText(en('cloud.browser.openInNewTab'))
    await expect(item('openExternal')).toHaveAttribute('data-disabled', '')
    await expect(menu.getByText(en('browser.importCookies'))).toHaveCount(0)
    await expectNoSeriousViolations(page, { include: '[role="menu"]' })
    await shot(page, 'browser-panel-menu')
    // Reload reloads the chat's browser
    const reloadsBefore = calls(log, 'browser-pane:reload').length
    await item('reload').click()
    await expect(menu).toHaveCount(0)
    await expect.poll(() => calls(log, 'browser-pane:reload').length).toBe(reloadsBefore + 1)
    const reload = calls(log, 'browser-pane:reload').at(-1)!
    await expect.poll(() => reload.answered, { message: 'the runner answers the reload' }).toBe(true)
    expect(reload.error).toBeNull()

    // An address inside the workspace (a dev server's port, where nothing listens here): the menu says it opens only
    // in this panel
    const navigated = await runnerCall(page, target, 'browser-pane:navigate', [id, 'http://localhost:3999/'])
    expect(navigated.kind, JSON.stringify(navigated)).toBe('result')
    await expect(page.getByRole('textbox', { name: en('browser.urlPlaceholder'), exact: true })).toHaveValue(/localhost:3999/, { timeout: 30_000 })
    await menuButton.click()
    await expect(item('copyLink')).not.toHaveAttribute('data-disabled', '')
    await expect(item('openExternal')).toContainText(en('cloud.browser.openInNewTabInside'))
    await expect(item('openExternal')).toHaveAttribute('data-disabled', '')
    await shot(page, 'browser-panel-menu-inside')
    await page.keyboard.press('Escape')
    await expect(menu).toHaveCount(0)
    await giveBack(page)

    // The keyboard closes tabs one after the other: the tab shown next has the focus, so Delete closes that one too
    const tabs = page.getByRole('tablist', { name: en('browser.panelName') }).getByRole('tab')
    for (const count of [2, 3]) {
      await page.locator('[data-browser-tab-row]').getByRole('button', { name: en('browser.newTab'), exact: true }).click()
      await expect(tabs).toHaveCount(count)
    }
    await tabs.last().focus()
    for (const left of [2, 1]) {
      await page.keyboard.press('Delete')
      await expect(tabs).toHaveCount(left)
      await expect(tabs.last()).toBeFocused()
    }

    // Source Control beside it: both give way, the chat stays wide enough to write in, and nothing is cut off
    await page.getByRole('button', { name: en('sourceControl.title'), exact: true }).click()
    const sourceControl = page.getByRole('region', { name: en('sourceControl.title') })
    await expect(sourceControl).toBeVisible()
    const box = async (part: Locator) => (await part.boundingBox())!
    expect((await box(page.locator('[data-focus-zone="chat"]'))).width).toBeGreaterThanOrEqual(320)
    expect((await box(page.locator('[data-browser-panel]'))).width).toBeGreaterThanOrEqual(360)
    const pane = await box(sourceControl)
    expect(pane.x + pane.width).toBeLessThanOrEqual(WIDE.width)
    await page.getByRole('button', { name: en('sourceControl.title'), exact: true }).click()
    await expect(sourceControl).toBeHidden()

    // Settings > Browser: the runner's settings, without your own Chrome, cookie import or the separate window
    await page.goto(workspaceAddress(org, target.workspaceId, 'settings/browser'))
    const settings = page.getByRole('dialog', { name: en('sidebar.settings') })
    await expect(settings.getByText(en('settings.browser.enabled.label'), { exact: true })).toBeVisible({ timeout: 60_000 })
    for (const key of ['settings.browser.agentBrowser', 'settings.browser.importCookies', 'settings.browser.useSystemChrome.label', 'settings.browser.window.label', 'settings.browser.inlinePanel.label']) {
      await expect(settings.getByText(en(key), { exact: true }), key).toHaveCount(0)
    }
    await expect(settings.getByText(en('settings.browser.checkUiChanges.label'), { exact: true })).toBeVisible()
    await shot(page, 'settings-browser')
    expect(sessionId).not.toBe('')
  })

  test('the panel\'s tools in the web app: Select element picks with a click in the live view without taking over, and Escape cancels it; Annotate sends a marked picture; the issues go to the chat; a GIF recorded from the toolbar opens from its notice and from the step rail, and downloads; a page\'s confirm() is a card answered in the panel', async ({ page, org, fakeGithub, fakeModel }) => {
    test.setTimeout(600_000)
    await page.setViewportSize(WIDE)
    const { log, target, id } = await readyPanel(page, org, { fakeGithub, model: fakeModel })
    const composer = page.locator('[contenteditable="true"]').first()
    const issue = `panel-issue-${randomBytes(3).toString('hex')}`
    // The test page with a counter that moves (something for the GIF) and an error in its console, written as the
    // holder; the browser is then given back, so the tools below are used as a member who watches it
    await takeOver(page, target, id)
    expect(await inPage<string>(page, target, id, TEST_PAGE)).toBe('ok')
    await inPage(page, target, id, `(() => { const tick = document.createElement('div'); tick.style.cssText = 'position:absolute;left:360px;top:24px;font:20px monospace'; document.body.appendChild(tick); let n = 0; setInterval(() => { tick.textContent = String(n++) }, 250); setTimeout(() => console.error(${JSON.stringify(issue)}), 0); return 'ok' })()`)
    const buttonInPage = await pagePointOf(page, target, id, '#btn')

    // Annotate as the holder, whose page is laid out for the panel: a mark in the middle of the picture is matched with the element
    // drawn there, though the notes above the picture take room from the page. The issues line takes room as well: first the
    // page is laid out for what is left beside it
    await expect(page.locator('[data-browser-issues]')).toContainText(/Browser issues: [1-9]/, { timeout: 30_000 })
    await expect.poll(async () => {
      const [at, box] = [await pagePointOf(page, target, id, '#btn'), (await liveView(page).boundingBox())!]
      return Math.abs(at.w - box.width) + Math.abs(at.h - box.height)
    }, { timeout: 30_000, message: 'the page is laid out for the live view' }).toBeLessThan(3)
    await inPage(page, target, id, `(() => { const low = document.createElement('p'); low.id = 'middle'; low.textContent = 'Middle of the page'; low.style.cssText = 'position:absolute;left:360px;margin:0;height:20px;top:' + Math.round(innerHeight * 0.45) + 'px'; document.body.appendChild(low); return 'ok' })()`)
    const middle = await pagePointOf(page, target, id, '#middle')
    await page.getByRole('button', { name: en('browser.toolbar.annotate'), exact: true }).click()
    const marked = (await page.getByRole('img', { name: en('browser.annotate.canvas') }).boundingBox())!
    await page.mouse.click(marked.x + middle.x * (marked.width / middle.w), marked.y + middle.y * (marked.height / middle.h))
    await page.locator('[data-browser-annotate-bar]').getByRole('textbox').fill('Say more here')
    await page.locator('[data-browser-annotate-bar]').getByRole('button', { name: en('browser.annotate.send') }).click()
    await expect(composer).toContainText('1. Say more here (point')
    await expect(composer).toContainText('- Element: `<p>` `#middle`')
    await composer.fill('')
    await page.getByRole('button', { name: `${en('common.remove')}: browser-annotated.png` }).click()
    await inPage(page, target, id, `document.getElementById('middle').remove()`)
    await giveBack(page)
    // The issues line under the page takes room from the live view: the page is drawn smaller once it shows
    const issues = page.locator('[data-browser-issues]')
    await expect(issues).toContainText(/Browser issues: [1-9]/, { timeout: 30_000 })

    // Select element: the person's click in the live view reaches the picker, not the page
    const selectElement = page.getByRole('button', { name: en('browser.toolbar.selectElement'), exact: true })
    const picking = page.locator('[data-browser-picking]')
    const inputsBefore = calls(log, 'browser-pane:input').length
    await selectElement.click()
    await expect(picking).toContainText(en('browser.picker.hint'))
    await expect(liveView(page)).toHaveAttribute('data-picking', '')
    await expect(liveView(page)).not.toHaveAttribute('data-interactive', '')
    // Where the button is drawn now, with the picker's hint above the page
    const button = await drawnAt(page, buttonInPage)
    await page.mouse.move(button.x, button.y)
    await page.mouse.click(button.x, button.y)
    await expect(picking).toHaveCount(0, { timeout: 15_000 })
    await expect(liveView(page)).not.toHaveAttribute('data-picking', '')
    await expect(composer).toContainText(`## ${en('browser.feedback.heading')}`)
    await expect(composer).toContainText('- Selector: `#btn`')
    await expect(composer).toContainText('- Element: `<button>`')
    await expect(composer).toContainText('- Text: Press me')
    await expect(page.getByRole('img', { name: 'browser-element.png' })).toBeVisible()
    const picked = calls(log, 'browser-pane:input').slice(inputsBefore)
    expect(picked.length, 'the click went to the runner as input').toBeGreaterThan(0)
    await expect.poll(() => picked.every(r => r.answered)).toBe(true)
    expect(picked.filter(r => r.error !== null).map(r => r.error)).toEqual([])
    await shot(page, 'browser-panel-select-element')
    // Escape stops a picker and leaves the composer as it was
    const composerText = await composer.innerText()
    await selectElement.click()
    await expect(picking).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(picking).toHaveCount(0, { timeout: 15_000 })
    expect(await composer.innerText()).toBe(composerText)

    // Annotate: a box drawn on the picture of the page, with a note, goes to the chat as a picture and words
    await page.getByRole('button', { name: en('browser.toolbar.annotate'), exact: true }).click()
    const bar = page.locator('[data-browser-annotate-bar]')
    await expect(bar).toContainText(en('browser.annotate.hint'), { timeout: 15_000 })
    // The bar's buttons lie inside the panel at the width it opens with
    const [barBox, sendBox] = await Promise.all([bar.boundingBox(), bar.getByRole('button', { name: en('browser.annotate.send') }).boundingBox()])
    expect(sendBox!.x + sendBox!.width).toBeLessThanOrEqual(barBox!.x + barBox!.width)
    const canvas = page.getByRole('img', { name: en('browser.annotate.canvas') })
    const box = (await canvas.boundingBox())!
    await page.mouse.move(box.x + 10, box.y + 10)
    await page.mouse.down()
    await page.mouse.move(box.x + 200, box.y + 60, { steps: 5 })
    await page.mouse.up()
    await bar.getByRole('textbox', { name: en('browser.annotate.noteFor', { name: en('browser.annotate.mark', { number: 1 }) }) }).fill('The button says too little')
    await expectNoSeriousViolations(page, { include: '[data-browser-annotate-bar]' })
    await shot(page, 'browser-panel-annotate')
    await bar.getByRole('button', { name: en('browser.annotate.send') }).click()
    await expect(bar).toHaveCount(0, { timeout: 15_000 })
    await expect(composer).toContainText('1. The button says too little (box from')
    await expect(page.getByRole('img', { name: 'browser-annotated.png' })).toBeVisible()
    await expect(liveView(page)).toHaveAttribute('data-live-state', 'live')

    // The page's issues: the console error goes to the chat
    await issues.getByRole('button', { name: en('browser.diagnostics.sendAll') }).click()
    await expect(composer).toContainText(en('browser.diagnostics.chatHeading'))
    await expect(composer).toContainText(issue)

    // A GIF from the toolbar: Stop saves it, and the notice's Open shows it in the app's picture preview, read from the
    // runner's file in the workspace (WEB-09's reads); the preview's Download saves those bytes
    await page.getByRole('button', { name: en('browser.toolbar.record'), exact: true }).click()
    const stop = page.getByRole('button', { name: en('browser.toolbar.stopRecording'), exact: true })
    await expect(stop).toBeVisible({ timeout: 30_000 })
    await holds(() => stop.isVisible(), true, 2_000, 'the recording')
    await stop.click()
    const notice = page.locator('[data-sonner-toast]').filter({ hasText: en('browser.recording.saved') })
    await expect(notice).toBeVisible({ timeout: 60_000 })
    await shot(page, 'browser-panel-gif-saved')
    await notice.getByRole('button', { name: en('browser.recording.open') }).click()
    const picture = page.getByTestId('image-preview-active')
    await expect(picture).toHaveAttribute('alt', /\.gif$/, { timeout: 60_000 })
    await expect(picture).toHaveAttribute('src', /^data:image\/gif;base64,/, { timeout: 60_000 })
    const gif = Buffer.from((await picture.getAttribute('src'))!.split(',')[1]!, 'base64')
    expect(gif.subarray(0, 6).toString('latin1')).toMatch(/^GIF8[79]a$/)
    expect(gif.length).toBeGreaterThan(1_000)
    const gifName = (await picture.getAttribute('alt'))!
    await shot(page, 'browser-panel-gif-preview')
    const [download] = await Promise.all([page.waitForEvent('download', { timeout: 60_000 }), page.getByRole('button', { name: en('web.files.download'), exact: true }).click()])
    expect(download.suggestedFilename()).toMatch(/\.gif$/)
    expect((await readFile((await download.path())!)).equals(gif)).toBe(true)
    await page.keyboard.press('Escape')
    await expect(picture).toHaveCount(0)

    // The step rail lists the recording and opens the same file
    await page.getByRole('button', { name: en('browser.toolbar.steps'), exact: true }).click()
    const rail = page.locator('[data-browser-steps]')
    const openRecording = rail.getByRole('button', { name: en('browser.steps.open.recording') }).last()
    await expect(openRecording).toBeVisible({ timeout: 30_000 })
    await expectNoSeriousViolations(page, { include: '[data-browser-steps]' })
    // In a panel this narrow it lies under the page, which keeps the panel's width
    const [railBox, panelBox] = await Promise.all([rail.boundingBox(), page.locator('[data-browser-panel]').boundingBox()])
    if (panelBox!.width < 560) expect(railBox!.width).toBeGreaterThan(panelBox!.width - 4)
    await shot(page, 'browser-panel-step-rail')
    await openRecording.click()
    await expect(picture).toHaveAttribute('alt', gifName, { timeout: 60_000 })
    await page.keyboard.press('Escape')
    await expect(picture).toHaveCount(0)

    // The page never got the picker's click (read as its holder, with the rail closed: the page needs its room)
    await rail.getByRole('button', { name: en('browser.steps.close') }).click()
    await expect(rail).toHaveCount(0)
    await takeOver(page, target, id)
    expect(await pageLog(page, target, id)).not.toContain('click btn')

    // A page card: the page's confirm() shows in the panel, and its OK is the page's answer
    expect(await inPage<string>(page, target, id, `(() => { setTimeout(() => { window.__confirmed = confirm('Keep the changes?') }, 0); return 'ok' })()`)).toBe('ok')
    const card = page.getByRole('alertdialog').filter({ hasText: 'Keep the changes?' })
    await expect(card).toBeVisible({ timeout: 30_000 })
    await expectNoSeriousViolations(page, { include: '[role="alertdialog"]' })
    await shot(page, 'browser-panel-page-card')
    await card.getByRole('button', { name: en('browser.pageCard.ok'), exact: true }).click()
    await expect(card).toHaveCount(0, { timeout: 15_000 })
    expect(await inPage<string>(page, target, id, 'String(window.__confirmed)')).toBe('true')
  })

  test('kept sign-ins: the workspace\'s owner approves the project\'s site list in Settings > Browser, signs in to its staging site in the Browser panel and gives the browser back; the sign-in bar\'s Save keeps it in the workspace, Settings > Browser lists it, and a new chat\'s browser opens the site signed in', async ({ page, org, fakeGithub, fakeModel }) => {
    test.setTimeout(480_000)
    await page.setViewportSize(WIDE)
    const { workspace, route } = await createReadyWorkspace(page, org, { fakeGithub, model: fakeModel }, { files: { '.nexgile/browser.json': SHOP_PROJECT_FILE } })
    const target = { orgId: org.id, workspaceId: workspace.id }
    const settings = page.getByRole('dialog', { name: en('sidebar.settings') })
    const staging = en('settings.browser.signIns.environment', { name: 'staging', kind: en('settings.browser.sites.kind.staging') })

    // Settings > Browser: the owner reviews the project's file and approves it
    await page.goto(workspaceAddress(org, workspace.id, 'settings/browser'))
    const fileState = settings.getByRole('status', { name: en('settings.browser.sites.projectFile') })
    await expect(fileState).toHaveText(en('settings.browser.sites.fileState.untrusted'), { timeout: 60_000 })
    await settings.getByRole('button', { name: en('settings.browser.sites.review'), exact: true }).click()
    await settings.getByRole('button', { name: en('settings.browser.sites.approve'), exact: true }).click()
    await expect(fileState).toHaveText(en('settings.browser.sites.fileState.trusted'))
    await expect(settings.getByText(staging, { exact: true })).toHaveCount(0)

    // A chat's browser; the shop's sign-in page, served inside the runner from the chat's terminal
    await page.goto(workspaceAddress(org, workspace.id, route))
    const first = await newChat(page)
    await openPanel(page)
    const id = await sessionBrowserId(page, target, first)
    const served = await serveInRunner(page, shopSite(SHOP_PASSWORD))
    await takeOver(page, target, id)
    await openWithAddressBar(page, target, id, served, 'sign-in')

    // The owner signs in with their own hands, then gives the browser back: the bar offers to keep the sign-in
    for (const [selector, text] of [['#user', 'dana'], ['#password', SHOP_PASSWORD]] as const) {
      const at = await screenPointOf(page, target, id, selector)
      await page.mouse.click(at.x, at.y)
      await page.keyboard.type(text)
    }
    const go = await screenPointOf(page, target, id, '#go')
    await page.mouse.click(go.x, go.y)
    await expect.poll(() => inPage<string>(page, target, id, 'document.title'), { timeout: 30_000, message: 'the shop says signed in' }).toBe('signed-in')
    await giveBack(page)
    const bar = page.locator('[data-browser-sign-in]')
    await expect(bar).toHaveAttribute('data-browser-sign-in', 'offer', { timeout: 30_000 })
    await expect(bar).toContainText(en('browser.signIn.offerTitle', { environment: 'staging' }))
    // It says where the sign-in is kept: in the workspace, for every member, not in the person's keychain
    await expect(bar).toContainText(en('cloud.browser.signInOfferHint'))
    await expect(bar).not.toContainText('keychain')
    await expectNoSeriousViolations(page, { include: '[data-browser-panel]' })
    await shot(page, 'browser-panel-sign-in-offer')
    await bar.getByRole('button', { name: en('browser.signIn.save'), exact: true }).click()
    await expect(bar).toHaveAttribute('data-browser-sign-in', 'saved', { timeout: 30_000 })
    await expect(bar.getByRole('button', { name: en('browser.signIn.forget'), exact: true })).toHaveAttribute('title', en('cloud.browser.signInForgetHint'))

    // Settings > Browser lists it under the workspace's saved sign-ins, and says they are kept in the workspace
    await page.goto(workspaceAddress(org, workspace.id, 'settings/browser'))
    await expect(settings.getByText(staging, { exact: true })).toBeVisible({ timeout: 60_000 })
    await expect(settings.getByText(en('cloud.browser.signInsDescription'), { exact: true })).toBeVisible()
    await expect(settings.getByText(en('settings.browser.signIns.description'), { exact: true })).toHaveCount(0)
    await shot(page, 'settings-browser-saved-sign-in')

    // A new chat's browser opens the shop signed in: the sign-in lives in the workspace, not in the person's browser
    await page.goto(workspaceAddress(org, workspace.id, route))
    const second = await newChat(page)
    expect(second).not.toBe(first)
    await openPanel(page)
    const other = await sessionBrowserId(page, target, second)
    expect(other).not.toBe(id)
    await takeOver(page, target, other)
    await openWithAddressBar(page, target, other, served, 'signed-in')
    await expect(bar).toHaveAttribute('data-browser-sign-in', 'saved', { timeout: 30_000 })
    await expect(bar).toContainText(en('browser.signIn.restored', { environment: 'staging', date: '' }).trim())
    await shot(page, 'browser-panel-sign-in-restored')
    expect((await page.context().cookies()).filter(cookie => cookie.name === 'shop_session'), 'no shop cookie in the person\'s own browser').toEqual([])
  })

  test('a workspace with two repositories: Settings > Browser lists both with what each still needs; choosing one shows its own file, and approving it leaves the other waiting', async ({ page, org, fakeGithub, fakeModel }) => {
    test.setTimeout(300_000)
    await page.setViewportSize(WIDE)
    const { workspace } = await createReadyWorkspace(page, org, { fakeGithub, model: fakeModel }, {
      files: { '.nexgile/browser.json': SHOP_PROJECT_FILE },
      others: [{ repository: 'shop-demo', files: { '.nexgile/browser.json': JSON.stringify({ environments: { depot: { kind: 'dev', url: 'http://localhost:3100' } } }) } }],
    })
    const settings = page.getByRole('dialog', { name: en('sidebar.settings') })
    await page.goto(workspaceAddress(org, workspace.id, 'settings/browser'))
    const fileState = settings.getByRole('status', { name: en('settings.browser.sites.projectFile') })
    await expect(fileState).toHaveText(en('settings.browser.sites.fileState.untrusted'), { timeout: 60_000 })
    const row = settings.locator('[data-layout="settings-row"]').filter({ hasText: en('settings.browser.sites.repositoryHint') })
    /** The menu's choice of `repository`: it lies above the settings dialog, so a click reaches it. */
    const choice = async (repository: string) => {
      await row.getByRole('button').click()
      return page.locator('[data-radix-popper-content-wrapper]').getByRole('button', { name: new RegExp(`${repository}\\b`) })
    }

    const other = await choice('shop-demo')
    await expect(other).toContainText(en('settings.browser.sites.placeState.untrusted'))
    await other.click()
    await expect(settings.getByText('http://localhost:3100', { exact: false }).or(settings.getByText(/depot/)).first()).toBeVisible()
    await settings.getByRole('button', { name: en('settings.browser.sites.review'), exact: true }).click()
    await settings.getByRole('button', { name: en('settings.browser.sites.approve'), exact: true }).click()
    await expect(fileState).toHaveText(en('settings.browser.sites.fileState.trusted'))

    // The other repository's file still waits, and the approved one stays approved
    const shop = await choice('hello-world')
    await expect(shop).toContainText(en('settings.browser.sites.placeState.untrusted'))
    await expect(page.locator('[data-radix-popper-content-wrapper]').getByRole('button', { name: /shop-demo\b/ })).toContainText(en('settings.browser.sites.placeState.trusted'))
    await shot(page, 'settings-browser-two-repositories')
    await shop.click()
    await expect(fileState).toHaveText(en('settings.browser.sites.fileState.untrusted'))
  })

  test('kill switches: with cloud.terminal off the terminal says it is turned off for now and its toggle opens nothing; the same with cloud.browser_tool for the Browser panel; on again, both come back without a reload', async ({ page, org, fakeGithub, fakeModel }) => {
    // The page reads its flags every 60 s and the gateway every 10 s: each change shows within about a minute
    test.setTimeout(900_000)
    await page.setViewportSize(WIDE)
    const { target } = await readyPanel(page, org, { fakeGithub, model: fakeModel })
    await page.evaluate(() => { (window as unknown as { __samePage?: boolean }).__samePage = true })
    const switchedOffTerminal = page.locator('[data-terminal-switched-off]')
    const switchedOffBrowser = page.locator('[data-browser-switched-off]')
    const terminal = page.locator('[data-terminal]').first()
    const run = async (command: string, line: string) => {
      await expect(terminal).toHaveAttribute('data-terminal-state', 'running', { timeout: 60_000 })
      await expect.poll(() => terminalLines(page), { timeout: 30_000, message: 'the shell\'s prompt' }).toContainEqual(expect.stringMatching(/\$$/))
      await page.locator('[data-terminal-view]').first().click()
      await page.keyboard.type(command)
      await page.keyboard.press('Enter')
      await expect.poll(() => terminalLines(page), { timeout: 30_000 }).toContain(line)
    }
    await terminalToggle(page).click()
    await run('echo before-$((1+1))', 'before-2')

    // The terminal: off for this organisation (`flags kill` would turn it off for every parallel test)
    await setFlag('cloud.terminal', '--deny-org', org.slug)
    try {
      await expect(switchedOffTerminal).toHaveText(en('cloud.terminal.switchedOff'), { timeout: 90_000 })
      await expect(terminal.locator('[role="alert"]')).toHaveCount(0)
      await expectNoSeriousViolations(page, { include: '[data-terminal]' })
      await shot(page, 'terminal-switched-off')
      // Closed, its toggle opens nothing and says why
      await terminalToggle(page).click()
      await expect(page.locator('[data-terminal]')).toHaveCount(0)
      await expect(terminalToggle(page)).toHaveAttribute('aria-disabled', 'true')
      await expect(terminalToggle(page)).toHaveAttribute('aria-description', en('web.flags.disabled'))
      // Forced: Playwright waits for an aria-disabled button to be enabled, which a person's click does not
      await terminalToggle(page).click({ force: true })
      await holds(() => page.locator('[data-terminal]').count(), 0, 1_000, 'terminal panels after a click on the switched-off toggle')
    } finally {
      await setFlag('cloud.terminal', '--remove-deny-org', org.slug)
    }
    // On again: the toggle opens the terminal, which runs commands
    await expect(terminalToggle(page)).not.toHaveAttribute('aria-disabled', 'true', { timeout: 90_000 })
    await terminalToggle(page).click()
    await expect(switchedOffTerminal).toHaveCount(0)
    await run('echo back-$((2+3))', 'back-5')

    // The browser: the Browser panel shows it is turned off; on again, the chat's browser shows again
    await expect(liveView(page)).toHaveAttribute('data-live-state', 'live', { timeout: 30_000 })
    await setFlag('cloud.browser_tool', '--deny-org', org.slug)
    try {
      await expect(switchedOffBrowser).toHaveText(en('cloud.browser.switchedOff'), { timeout: 90_000 })
      await expect(liveView(page)).toHaveCount(0)
      await expect(page.getByRole('button', { name: en('browser.newTab') })).toHaveCount(0)
      await shot(page, 'browser-panel-switched-off')
      await togglePanel(page).click()
      await expect(switchedOffBrowser).toHaveCount(0)
      await expect(togglePanel(page)).toHaveAttribute('aria-disabled', 'true')
      await expect(togglePanel(page)).toHaveAttribute('aria-description', en('web.flags.disabled'))
      await togglePanel(page).click({ force: true })
      await holds(async () => (await switchedOffBrowser.count()) + (await liveView(page).count()), 0, 1_000, 'Browser panels after a click on the switched-off toggle')
    } finally {
      await setFlag('cloud.browser_tool', '--remove-deny-org', org.slug)
    }
    await expect(togglePanel(page)).not.toHaveAttribute('aria-disabled', 'true', { timeout: 90_000 })
    // The runner reads the switch with its heartbeat, maybe after this tab's flags: until it does, the panel says the
    // browser is turned off and asks again every 15 s
    await togglePanel(page).click()
    await expect(liveView(page)).toHaveAttribute('data-live-state', 'live', { timeout: 150_000 })
    await expect(switchedOffBrowser).toHaveCount(0)
    expect(target.workspaceId).not.toBe('')
    // Never reloaded
    expect(await page.evaluate(() => (window as unknown as { __samePage?: boolean }).__samePage)).toBe(true)
  })
})

test.describe('with a real model @nightly', () => {
  test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)
  test.beforeEach(({ consoleGuard }) => {
    consoleGuard.allow(/WebSocket is already in CLOSING or CLOSED state/)
  })
  test.afterEach(async ({ org }) => {
    await deleteWorkspaces(org)
  })

  test('the person asks the agent in words to use its browser: the Browser panel shows the page it made', async ({ page, org, fakeGithub, realModel }) => {
    test.setTimeout(900_000)
    await page.setViewportSize(WIDE)
    const { log, target, id } = await readyPanel(page, org, { fakeGithub, model: realModel })
    const word = `deepseek-${randomBytes(3).toString('hex')}`
    // No arrow functions: the composer turns a typed one into an arrow sign, which a real model then copies
    const prompt = `Use your browser_tool on the browser that is already open (do not navigate anywhere). Run its evaluate command with exactly this script: document.title = '${word}'; document.body.innerHTML = '<h1>${word}</h1>'; document.title. Then tell me the title in one line.`
    await page.locator('[contenteditable="true"]').first().click()
    await page.keyboard.type(prompt)
    await page.getByRole('button', { name: en('shortcuts.sendMessage') }).click()
    const framesBefore = log.frames.length
    // The agent's one-line answer names the title (the person's own message is the one that names browser_tool), and its turn ends.
    // A real model may first look for the browser guide with a command that asks for permission: the person allows it
    const reply = page.getByRole('paragraph').filter({ hasText: word }).filter({ hasNotText: 'browser_tool' }).first()
    const allow = page.getByRole('button', { name: en('chat.permissionYesDontAskAgainSession'), exact: true }).first()
    const deadline = Date.now() + 600_000
    while (!(await reply.isVisible())) {
      await expect(reply.or(allow).first()).toBeVisible({ timeout: Math.max(1, deadline - Date.now()) })
      if (await allow.isVisible()) await allow.click()
    }
    await expect(page.getByTestId('status-bar-agent')).toHaveAttribute('data-agent', 'idle', { timeout: 120_000 })
    expect(log.frames.length, 'the panel followed the page').toBeGreaterThan(framesBefore)
    await expect(liveView(page)).toHaveAttribute('data-live-state', 'live')
    await shot(page, 'browser-panel-real-model')
    // The page is the one the model made (read as its holder: Take over)
    await takeOver(page, target, id)
    expect(await inPage<string>(page, target, id, 'document.title + " " + document.body.innerText.trim()')).toBe(`${word} ${word}`)
    expect(realModel.proxy.responses.length).toBeGreaterThan(0)
  })
})
