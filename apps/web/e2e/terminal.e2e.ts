/**
 * WEB-08: the terminal in the web app, on the workspace runner's shells (RUN-07), on the local stack with runner
 * containers (`NEXGILE_DEV_RUNNERS=provider`; the tests skip without them):
 *
 * - `echo hello` answers on screen; the median time from a key press to its echo over 100 keys is under 150 ms;
 *   `seq 1 200000` finishes on screen and the gateway never closes the page's connection with 4107 (its log);
 *   output is text: an HTML `img` tag with `onerror` shows as the literal string, and OSC 8 hyperlinks to
 *   `javascript:` and `file:` open nothing (the test fails on any dialog or new page); closing the tab while the
 *   terminal has the keyboard asks first (the browser keeps Ctrl+W); axe at 1280 and 390 px;
 * - a loopback address printed in the shell opens in the chat's Browser panel; a dev server the agent starts (its own
 *   terminal) prints `http://localhost:3000`: clicking it asks the runner's browser for the address, whose page is the
 *   dev server's (the runner's browser lists it with the page's title, RUN-17, through RUN-09's egress gateway).
 *   `@nightly` runs the same with a real model (`realModel`, skipped without `NEXGILE_E2E_MODEL_API_KEY`), asked in words;
 * - the connection drops the way WEB-05's reconnect test drops it (every socket closed with 4108 for 20 s) while the
 *   terminal prints: once back, the screen shows each line once, none missing; then the workspace is deleted while
 *   the terminal has the keyboard, and the app's own page load to the list leaves without "Leave site?";
 * - a chat that stands at its end still shows its last line once the terminal takes the room below it;
 * - a runner without the terminal's and the Browser panel's channels (their names taken out of the handshake the
 *   page receives): no terminal or browser button, and no console error.
 */
import { randomBytes } from 'node:crypto'
import { readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { autoModeVerdict, lastMessageRole, lastUserText, offeredToolName } from '../../electron/e2e/support/fake-llm-server.ts'
import { expectNoSeriousViolations } from './support/axe.ts'
import { expect, test, type TestOrg } from './support/fixtures.ts'
import { routeRunnerSockets } from './support/runner-sockets.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from './support/runners.ts'
import { askedBy, hasTools } from './support/scripted.ts'
import { CONNECTION_LOST, en } from './support/session-checks.ts'
import { holds } from './support/waits.ts'
import { createReadyWorkspace, deleteWorkspaces, runnerCall } from './support/workspace.ts'

const REPO_ROOT = join(import.meta.dirname, '..', '..', '..')
const PLATFORM_API_LOG = join(REPO_ROOT, 'infra', '.data', 'logs', 'platform-api.log')
const WIDE = { width: 1280, height: 900 }
const NARROW = { width: 390, height: 844 }

const shot = (page: Page, name: string) => page.screenshot({ path: test.info().outputPath(`${name}.png`) })

/** A new chat of the project; resolves with its session id. */
async function newChat(page: Page): Promise<string> {
  await page.getByTestId('project-threads-button').click()
  await page.getByTestId('threads-panel-new-chat').click()
  await expect(page.getByRole('button', { name: en('shortcuts.sendMessage') })).toBeVisible()
  let sessionId = ''
  await expect.poll(() => (sessionId = /session\/([\w.-]+)/.exec(decodeURIComponent(page.url()))?.[1] ?? ''), { message: 'the chat\'s address names its session' }).not.toBe('')
  return sessionId
}

/** The chat's terminal, opened with the title bar's button, running, with the keyboard. */
async function openTerminal(page: Page) {
  await page.getByRole('button', { name: en('terminal.togglePane'), exact: true }).click()
  const terminal = page.locator('[data-terminal]').first()
  await expect(terminal).toHaveAttribute('data-terminal-state', 'running', { timeout: 60_000 })
  await expect.poll(() => screenLines(page), { timeout: 30_000, message: 'the shell\'s prompt' }).toContainEqual(expect.stringMatching(/\$$/))
  await page.locator('[data-terminal-view]').first().click()
  return terminal
}

/** The terminal's screen, one string per row, trailing spaces taken off. */
async function screenLines(page: Page): Promise<string[]> {
  return page.locator('[data-terminal-view] .xterm-rows > div').evaluateAll(rows => rows.map(row => (row.textContent ?? '').replace(/\u00a0/g, ' ').trimEnd()))
}

/** Runs `command` in the shell (typed, then Enter). */
async function run(page: Page, command: string): Promise<void> {
  await page.keyboard.type(command)
  await page.keyboard.press('Enter')
}

/** The page's position of `text` on the terminal's screen (its middle), for a click on a link. */
async function screenPoint(page: Page, text: string): Promise<{ x: number; y: number }> {
  const point = await page.locator('[data-terminal-view] .xterm-rows').evaluate((rows, wanted) => {
    for (const row of Array.from(rows.children)) {
      const walker = document.createTreeWalker(row, NodeFilter.SHOW_TEXT)
      let offset = 0
      const nodes: Array<{ node: Text; start: number }> = []
      for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
        nodes.push({ node, start: offset })
        offset += node.data.length
      }
      const full = nodes.map(n => n.node.data).join('').replace(/\u00a0/g, ' ')
      const at = full.lastIndexOf(wanted)
      if (at < 0) continue
      const middle = at + Math.floor(wanted.length / 2)
      const hit = nodes.find(n => middle >= n.start && middle < n.start + n.node.data.length)
      if (!hit) continue
      const range = document.createRange()
      range.setStart(hit.node, middle - hit.start)
      range.setEnd(hit.node, middle - hit.start + 1)
      const rect = range.getBoundingClientRect()
      return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 }
    }
    return null
  }, text)
  if (!point) throw new Error(`"${text}" is not on the terminal's screen`)
  return point
}

/** Hovers `text` on the screen until xterm marks it a link, then clicks it. */
async function clickScreenLink(page: Page, text: string): Promise<void> {
  const point = await screenPoint(page, text)
  await page.mouse.move(point.x - 4, point.y)
  await page.mouse.move(point.x, point.y)
  // The link providers answer the hover asynchronously; xterm underlines the link and shows a pointer
  await expect.poll(() => page.locator('[data-terminal-view] .xterm-screen').evaluate(el => getComputedStyle(el).cursor), { timeout: 5_000 }).toBe('pointer').catch(() => {})
  await page.mouse.click(point.x, point.y)
}

/** The gateway's closes of this workspace's connections logged since `from` (a byte offset of platform-api's log). */
function gatewayClosesSince(from: number, workspaceId: string): number[] {
  const text = readFileSync(PLATFORM_API_LOG, 'utf8').slice(from)
  return text.split('\n').filter(line => line.includes('"gateway_connection_closed"') && line.includes(workspaceId)).map(line => Number(/"close_code":(\d+)/.exec(line)?.[1] ?? 0))
}
const logSize = () => statSync(PLATFORM_API_LOG).size

/** The shared app's "reconnecting" banner (WEB-05). */
const transportBanner = (page: Page) => page.getByText(new RegExp(`^(${en('transport.cloud.reconnecting')}|${en('transport.cloud.failed')})$`))

test.describe('the terminal in the web app (WEB-08)', () => {
  test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)
  test.afterEach(async ({ org }) => {
    await deleteWorkspaces(org)
  })

  test('echo, the key-to-echo time, 200,000 lines without a 4107 close, output as text, links that open nothing, closing the tab asks, axe; a loopback address opens in the Browser panel', async ({ page, org, fakeGithub, fakeModel, browserName }) => {
    test.setTimeout(420_000)
    const dialogs: string[] = []
    page.on('dialog', (dialog) => {
      dialogs.push(`${dialog.type()}: ${dialog.message()}`)
      void dialog.dismiss()
    })
    const pages: string[] = []
    page.context().on('page', (other) => { pages.push(other.url()) })

    const { workspace } = await createReadyWorkspace(page, org, { fakeGithub, model: fakeModel })
    await newChat(page)
    const logFrom = logSize()
    await openTerminal(page)
    await shot(page, 'terminal')

    // echo hello
    await run(page, 'echo hello-$((40+2))')
    await expect.poll(() => screenLines(page)).toContain('hello-42')

    // The key-to-echo time: 100 keys, each timed in the page from its keydown to the frame that shows it (a short
    // prompt on a clear screen, so the typed line is easy to find)
    await run(page, "PS1='$ '; clear")
    await expect.poll(async () => (await screenLines(page))[0]).toBe('$')
    await page.evaluate(() => {
      const own = window as unknown as { __keys: number[]; __echoes: number[] }
      own.__keys = []
      own.__echoes = []
      const view = document.querySelector('[data-terminal-view]')!
      view.querySelector('textarea')!.addEventListener('keydown', () => own.__keys.push(performance.now()), true)
      const rows = view.querySelector('.xterm-rows')!
      // The x's after the last "$ : ", across wrapped rows
      const typed = () => {
        const text = Array.from(rows.children).map(row => (row.textContent ?? '').replace(/\u00a0/g, ' ')).join('')
        const at = text.lastIndexOf('$ : ')
        return at < 0 ? 0 : (/^x*/.exec(text.slice(at + 4))?.[0].length ?? 0)
      }
      new MutationObserver(() => {
        const count = typed()
        while (own.__echoes.length < count) own.__echoes.push(performance.now())
      }).observe(rows, { subtree: true, childList: true, characterData: true })
    })
    await page.keyboard.type(': ')
    for (let i = 1; i <= 100; i++) {
      await page.keyboard.press('x')
      await expect.poll(() => page.evaluate(() => (window as unknown as { __echoes: number[] }).__echoes.length), { timeout: 10_000, intervals: [5, 10, 20] }).toBe(i)
    }
    const { keys, echoes } = await page.evaluate(() => {
      const own = window as unknown as { __keys: number[]; __echoes: number[] }
      return { keys: own.__keys, echoes: own.__echoes }
    })
    const times = echoes.map((at, i) => at - keys[keys.length - 100 + i]!).sort((a, b) => a - b)
    const median = (times[49]! + times[50]!) / 2
    console.log(`[web-08] key to echo over 100 keys (${browserName}): median ${median.toFixed(1)} ms, p95 ${times[94]!.toFixed(1)} ms, max ${times[99]!.toFixed(1)} ms`)
    expect(median).toBeLessThan(150)
    await page.keyboard.press('Enter')

    // seq 1 200000: on screen to the end, the prompt back, and no 4107 (or any) close of the page's connection
    const seqStart = Date.now()
    await run(page, 'seq 1 200000')
    await expect.poll(() => screenLines(page), { timeout: 120_000, intervals: [250] }).toContain('200000')
    await expect.poll(async () => (await screenLines(page)).at(-1) ?? '', { timeout: 30_000 }).toMatch(/\$$/)
    const seqMs = Date.now() - seqStart
    await expect(transportBanner(page)).toHaveCount(0)
    const closes = gatewayClosesSince(logFrom, workspace.id)
    console.log(`[web-08] seq 1 200000 on screen in ${(seqMs / 1000).toFixed(1)} s (${browserName}); the gateway closed ${closes.length} of this workspace's connections meanwhile${closes.length ? ` (${closes.join(', ')})` : ''}`)
    expect(closes).not.toContain(4107)
    expect(closes).toEqual([])

    // Output is text: markup shows as written; OSC 8 links to javascript: and file: open nothing when clicked
    await run(page, 'clear')
    await run(page, `printf '%s\\n' '<img src=x onerror=alert(1)>'`)
    await expect.poll(() => screenLines(page)).toContain('<img src=x onerror=alert(1)>')
    await expect(page.locator('img[src="x"]')).toHaveCount(0)
    await run(page, `printf '\\033]8;;javascript:alert(1)\\033\\\\JS-LINK\\033]8;;\\033\\\\\\n\\033]8;;file:///etc/passwd\\033\\\\FILE-LINK\\033]8;;\\033\\\\\\n'`)
    await expect.poll(() => screenLines(page)).toContain('FILE-LINK')
    await clickScreenLink(page, 'JS-LINK')
    await clickScreenLink(page, 'FILE-LINK')
    await holds(() => dialogs.length + pages.length, 0, 2_000, 'dialogs and new pages after the links')
    expect(await runnerCall(page, { orgId: org.id, workspaceId: workspace.id }, 'browser-pane:list')).toEqual({ kind: 'result', result: [] })

    // axe with the terminal open, at 1280 and 390 px
    await page.locator('[data-terminal-view]').first().click()
    await expectNoSeriousViolations(page)
    await page.setViewportSize(NARROW)
    await expect(page.locator('[data-terminal]').first()).toBeVisible().catch(() => {})
    await expectNoSeriousViolations(page)
    await page.setViewportSize(WIDE)

    // A loopback address printed in the shell opens in the chat's Browser panel, never in the person's browser
    await openTerminalAgain(page)
    await run(page, 'echo http://localhost:3000')
    await expect.poll(() => screenLines(page), { timeout: 30_000 }).toContain('http://localhost:3000')
    await clickScreenLink(page, 'http://localhost:3000')
    await expect(page.getByRole('button', { name: en('browser.togglePane'), exact: true })).toHaveAttribute('aria-pressed', 'true', { timeout: 30_000 })
    expect(pages).toEqual([])
    await shot(page, 'loopback-link-in-browser-panel')
    // Typed at Playwright's speed, every command above went out under the gateway's limit: no close but the normal
    // one of the test's own `runnerCall` socket (no 4105, no 4107)
    expect(gatewayClosesSince(logFrom, workspace.id).filter(code => code !== 1000)).toEqual([])

    // Closing the tab while the terminal has the keyboard and its shell runs asks first
    await page.locator('[data-terminal-view]').first().click()
    await page.close({ runBeforeUnload: true })
    await expect.poll(() => dialogs).toContainEqual(expect.stringMatching(/^beforeunload/))
    expect(dialogs.filter(d => !d.startsWith('beforeunload'))).toEqual([])
  })

  test('the connection drops for 20 s while the terminal prints: once back, every line shows once; the workspace deleted, the page leaves without asking', async ({ page, org, fakeGithub, fakeModel, consoleGuard }) => {
    test.setTimeout(300_000)
    // While the connection is down, the shared app's calls fail and say so in the console
    consoleGuard.allow(new RegExp(`${CONNECTION_LOST}|WebSocket|reconnect`, 'i'))
    const sockets = await routeRunnerSockets(page)
    await createReadyWorkspace(page, org, { fakeGithub, model: fakeModel })
    await newChat(page)
    await openTerminal(page)
    // 100 numbered marks, one every 250 ms (25 s), on a few wrapped rows that fit the screen, then END
    await run(page, `clear; for i in $(seq 1 100); do printf 't%d ' $i; sleep 0.25; done; echo; echo END`)
    await expect.poll(async () => (await screenLines(page)).join(' '), { timeout: 30_000 }).toContain('t8 ')

    sockets.refuse(4108)
    await sockets.closeOpen(4108, 'gateway_restarting')
    const droppedAt = Date.now()
    await expect(transportBanner(page)).toBeVisible({ timeout: 15_000 })
    const shownAtDrop = await page.locator('[data-terminal-view] .xterm-rows').textContent()
    await holds(async () => (await transportBanner(page).count()) > 0, true, 20_000 - (Date.now() - droppedAt), 'the reconnecting banner during the drop')
    // Nothing printed meanwhile reached the page
    expect(await page.locator('[data-terminal-view] .xterm-rows').textContent()).toBe(shownAtDrop)
    sockets.refuse(null)
    await expect(transportBanner(page)).toHaveCount(0, { timeout: 60_000 })

    await expect.poll(() => screenLines(page), { timeout: 60_000 }).toContain('END')
    const rows = await page.locator('[data-terminal-view] .xterm-rows > div').evaluateAll(divs => divs.map(div => (div.textContent ?? '').replace(/\u00a0/g, ' ')))
    const marks = [...rows.join('').matchAll(/t(\d+) /g)].map(m => Number(m[1]))
    console.log(`[web-08] after a 20 s drop: ${marks.length} marks on screen, ${sockets.attempts} socket attempts`)
    expect(marks).toEqual(Array.from({ length: 100 }, (_, i) => i + 1))
    await shot(page, 'terminal-after-drop')

    // The workspace deleted while the terminal has the keyboard and its shell runs: the app's own page load to the
    // list leaves without the browser's "Leave site?" (it asks only when the person closes the tab)
    const dialogs: string[] = []
    page.on('dialog', (dialog) => {
      dialogs.push(dialog.type())
      void dialog.dismiss()
    })
    await page.locator('[data-terminal-view]').first().click()
    // The page leaves while the delete finishes (deleteWorkspaces waits for it), and the list then takes its notice
    // out of the address
    const deleted = deleteWorkspaces(org)
    await expect(page).toHaveURL(new RegExp(`/o/${org.slug}/agents\\?notice=`), { timeout: 60_000 })
    await deleted
    expect(dialogs).toEqual([])
  })

  test('a dev server the agent starts prints its address in its own terminal: a click opens it in the Browser panel, which shows the dev server\'s page', async ({ page, org, fakeGithub, scriptedModel }) => {
    test.setTimeout(300_000)
    const cue = `Dev server check ${randomBytes(3).toString('hex')}`
    const model = await scriptedModel((body) => {
      const who = askedBy(body)
      if (who === 'reviewer') return { content: autoModeVerdict('allow') }
      if (who === 'coordinator') return { content: 'NO_REPLY' }
      if (who !== 'chat' || !hasTools(body) || !lastUserText(body).includes(cue)) return undefined
      if (lastMessageRole(body) === 'user') return { toolCalls: [{ name: offeredToolName(body, /(^|_)dev_server$/)!, arguments: { action: 'start', command: DEV_SERVER_COMMAND } }] }
      return { content: 'The dev server runs on port 3000.' }
    }, { reply: 'OK.' })
    await devServerLinkOpensInBrowserPanel(page, org, { fakeGithub, model }, cue, { tabTimeout: 120_000, shots: 'dev-server' })
  })

  test('a chat that stands at its end still shows its last line once the terminal opens below it', async ({ page, org, fakeGithub, scriptedModel }) => {
    test.setTimeout(240_000)
    const model = await scriptedModel(body => (
      askedBy(body) === 'chat' && lastUserText(body).includes('EVERY_FLAG')
        ? { content: `${Array.from({ length: 60 }, (_, i) => `- flag ${i + 1}`).join('\n')}\n\nThat was the last flag.` }
        : undefined
    ), { reply: 'OK.' })
    await createReadyWorkspace(page, org, { fakeGithub, model })
    await newChat(page)
    await page.locator('[contenteditable="true"]').first().click()
    await page.keyboard.type('EVERY_FLAG')
    await page.keyboard.press('Enter')
    const lastLine = page.getByText('That was the last flag.')
    await expect(lastLine).toBeInViewport({ timeout: 60_000 })
    await openTerminal(page)
    await expect(lastLine).toBeInViewport()
    // Read further up, the chat stays where the person left it
    const firstLine = page.getByRole('list').getByText('flag 1', { exact: true })
    await firstLine.scrollIntoViewIfNeeded()
    await page.getByRole('button', { name: en('terminal.togglePane'), exact: true }).click()
    await expect(page.locator('[data-terminal]')).toHaveCount(0)
    await expect(firstLine).toBeInViewport()
    await expect(lastLine).not.toBeInViewport()
  })

  test('a runner without the terminal\'s and the Browser panel\'s channels: no button for them, no console error', async ({ page, org, fakeGithub, fakeModel }) => {
    test.setTimeout(240_000)
    const strip = (message: string) => {
      if (!message.includes('"handshake_ack"')) return message
      const envelope = JSON.parse(message) as { registeredChannels?: string[] }
      if (envelope.registeredChannels) envelope.registeredChannels = envelope.registeredChannels.filter(c => !c.startsWith('terminal:') && !c.startsWith('browser-pane:'))
      return JSON.stringify(envelope)
    }
    await routeRunnerSockets(page, strip)
    await createReadyWorkspace(page, org, { fakeGithub, model: fakeModel })
    await newChat(page)
    await expect(page.getByRole('button', { name: en('workbench.toggle') })).toBeVisible()
    await expect(page.getByRole('button', { name: en('terminal.togglePane'), exact: true })).toHaveCount(0)
    await expect(page.getByRole('button', { name: en('browser.togglePane'), exact: true })).toHaveCount(0)
    // Ctrl+` (the terminal's shortcut) does nothing either
    await page.locator('[contenteditable="true"]').first().click()
    await page.keyboard.press('Control+Backquote')
    await holds(() => page.locator('[data-terminal]').count(), 0, 1_500, 'a terminal panel')
    await shot(page, 'no-terminal-or-browser')
  })
})

test.describe('with a real model @nightly', () => {
  test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)
  test.afterEach(async ({ org }) => {
    await deleteWorkspaces(org)
  })

  test('the person asks the agent in words to start a dev server: its address in its terminal opens in the Browser panel', async ({ page, org, fakeGithub, realModel }) => {
    test.setTimeout(900_000)
    const prompt = `Start a dev server with your dev_server tool (action "start") and exactly this command, then tell me its address. Do not run it any other way. The command: ${DEV_SERVER_COMMAND}`
    await devServerLinkOpensInBrowserPanel(page, org, { fakeGithub, model: realModel }, prompt, { tabTimeout: 600_000, shots: 'dev-server-real-model' })
    expect(realModel.proxy.responses.length).toBeGreaterThan(0)
  })
})

/**
 * A page titled dev-server-ok on port 3000, and its address printed. The agent's dev server runs in a sandbox of its
 * own, which the runner's browser reaches through it (RUN-17); a server started straight in the shell is not. No `=>`:
 * the chat's composer turns a typed one into an arrow sign, which a real model then copies.
 */
const DEV_SERVER_COMMAND = `bun -e "Bun.serve({ port: 3000, fetch() { return new Response('<title>dev-server-ok</title><h1>hello</h1><input>', { headers: { 'content-type': 'text/html' } }) } }); console.log('Listening on http://localhost:3000')"`

/**
 * Sends `message` in a new chat of a new workspace, whose agent starts `DEV_SERVER_COMMAND` as a dev server: its own
 * terminal ("Nexgile: <command>") opens and shows the address; a click on it opens the Browser panel (no new tab) and
 * asks the runner's browser for it, whose page is the dev server's.
 */
async function devServerLinkOpensInBrowserPanel(
  page: Page,
  org: TestOrg,
  deps: Parameters<typeof createReadyWorkspace>[2],
  message: string,
  options: { tabTimeout: number; shots: string },
): Promise<void> {
  // The page's requests and the runner's answers, to see what the Browser panel asked the runner's browser for
  const requests: Array<{ id: string; channel: string; args: unknown[] }> = []
  const answers = new Map<string, { error?: { message?: string } }>()
  await routeRunnerSockets(page, (text) => {
    if (text.includes('"response"')) {
      const envelope = JSON.parse(text) as { id?: string; type?: string; error?: { message?: string } }
      if (envelope.type === 'response' && envelope.id) answers.set(envelope.id, envelope)
    }
    return text
  }, (text) => {
    const envelope = JSON.parse(text) as { id?: string; type?: string; channel?: string; args?: unknown[] }
    if (envelope.type === 'request' && envelope.id && envelope.channel) requests.push({ id: envelope.id, channel: envelope.channel, args: envelope.args ?? [] })
  })
  const pages: string[] = []
  page.context().on('page', (other) => { pages.push(other.url()) })
  const { workspace } = await createReadyWorkspace(page, org, deps)
  await newChat(page)
  await page.locator('[contenteditable="true"]').first().click()
  await page.keyboard.type(message)
  await page.getByRole('button', { name: en('shortcuts.sendMessage') }).click()

  // Its own terminal, "Nexgile: <command>", opens with the panel and shows the address it printed
  await expect(page.getByRole('tab', { name: /^Nexgile: bun -e/ })).toHaveAttribute('aria-selected', 'true', { timeout: options.tabTimeout })
  await expect.poll(() => screenLines(page), { timeout: 60_000, message: 'the dev server\'s address in its terminal' }).toContain('Listening on http://localhost:3000')
  await clickScreenLink(page, 'http://localhost:3000')
  await expect(page.getByRole('button', { name: en('browser.togglePane'), exact: true })).toHaveAttribute('aria-pressed', 'true', { timeout: 30_000 })
  expect(pages).toEqual([])
  await expect.poll(() => requests.filter(r => r.channel === 'browser-pane:navigate').map(r => r.args[1]), { message: 'the Browser panel asks the runner\'s browser for the address' }).toEqual(['http://localhost:3000'])
  const navigate = requests.find(r => r.channel === 'browser-pane:navigate')!
  await expect.poll(() => answers.has(navigate.id), { timeout: 30_000, message: 'the runner answers the navigation' }).toBe(true)
  await shot(page, `${options.shots}-link-in-browser-panel`)

  // The page itself: the runner's browser reaches the dev server through RUN-09's egress gateway and RUN-17's router
  expect(answers.get(navigate.id)?.error?.message ?? '').toBe('')
  await expect.poll(async () => {
    const listed = await runnerCall(page, { orgId: org.id, workspaceId: workspace.id }, 'browser-pane:list')
    return listed.kind === 'result' ? (listed.result as Array<{ url: string; title: string }>).map(i => `${i.url} ${i.title}`) : []
  }, { timeout: 60_000, message: 'the runner\'s browser shows the dev server\'s page' }).toContainEqual(expect.stringMatching(/^http:\/\/localhost:3000\/? dev-server-ok$/))
  // The person opened this tab, so it is laid out for their panel without Take over (#1160)
  const live = (await page.locator('[data-browser-live-view]').boundingBox())!
  await expect.poll(() => requests.filter(r => r.channel === 'browser-pane:set-view-size').at(-1)?.args[1], { timeout: 15_000, message: 'the page is laid out for the panel' })
    .toEqual({ width: Math.round(live.width), height: Math.round(live.height) })
  await shot(page, `${options.shots}-page-in-browser-panel`)
}

/**
 * Opens the terminal again if the narrow layout closed it, and gives it the keyboard. The button says whether it is open: one that comes back
 * with the wide layout is not drawn at once, and a press would close it.
 */
async function openTerminalAgain(page: Page): Promise<void> {
  const button = page.getByRole('button', { name: en('terminal.togglePane'), exact: true })
  await expect(button).toBeVisible()
  if ((await button.getAttribute('aria-pressed')) !== 'true') await openTerminal(page)
  else await page.locator('[data-terminal-view]').first().click()
}
