/**
 * MCH-7: the workspace's screen for programs that are no web page, on the local stack with runner containers
 * (`NEXGILE_DEV_RUNNERS=provider`; the tests skip without them) and with the switch `cloud.desktop_screen` on for the
 * test's organisation.
 *
 * The program is a small till in Python (Tk is in the runner's image), committed to the repository: a text, a button, a
 * long list, a menu with a dialog and a second window. It writes what happens to it, line by line, to `till.log`, which the
 * test reads in the runner; that, not the picture, is what the tests hold on to.
 */
import type { Browser, BrowserContext, CDPSession, Page } from '@playwright/test'
import { autoModeVerdict, messageText, offeredToolName } from '../../electron/e2e/support/fake-llm-server.ts'
import { setFlag } from './support/admin.ts'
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

const FLAG = 'cloud.desktop_screen'
const WIDE = { width: 1440, height: 900 }
const NARROW = { width: 390, height: 844 }

const TILL = `import tkinter as tk

log = open('till.log', 'a', buffering=1, encoding='utf-8')
root = tk.Tk(className='Till')
root.title('Till')
root.geometry('760x520+120+80')

def say(*words):
    print(*words, file=log)

def where(name, widget):
    widget.update_idletasks()
    say('at', name, widget.winfo_rootx() + widget.winfo_width() // 2, widget.winfo_rooty() + widget.winfo_height() // 2)

def sell():
    say('sold', text.get())
    root.configure(bg='#bfe8c8' if root['bg'] != '#bfe8c8' else 'white')
    receipt = tk.Toplevel(root, class_='Till')
    receipt.title('Receipt')
    receipt.geometry('320x140+900+120')
    tk.Label(receipt, text='Sold: ' + text.get(), font=('DejaVu Sans', 13)).pack(pady=40)

root.configure(bg='white')
text = tk.Entry(root, font=('DejaVu Sans', 16))
text.place(x=30, y=30, width=420, height=40)
tk.Button(root, text='New slae', font=('DejaVu Sans', 14), command=sell).place(x=480, y=30, width=200, height=40)
prices = tk.Listbox(root, font=('DejaVu Sans', 13))
for n in range(1, 101):
    prices.insert('end', f'Article {n}   £{n}.00')
prices.place(x=30, y=100, width=650, height=360)
prices.bind('<<ListboxSelect>>', lambda event: say('chose', *(prices.get(i) for i in prices.curselection())))
root.bind('<Key>', lambda event: say('key', event.keysym) if event.keysym in ('Escape', 'Return', 'F5') else None)

seen = [0]
def look():
    top = prices.nearest(0)
    if top != seen[0]:
        seen[0] = top
        say('top', top)
    root.after(50, look)

def shown():
    for name, widget in (('text', text), ('list', prices)):
        where(name, widget)
    where('button', root.winfo_children()[1])
    look()
    say('open')

root.after(300, shown)
root.mainloop()
`

type Target = { orgId: string; workspaceId: string }
type Point = { x: number; y: number }

interface ScreenLog {
  requests: Array<{ at: number; channel: string; args: unknown[] }>
  frames: number[]
}

/** What the page asks the runner of the screen, and the pictures that it gets. */
async function recordScreen(page: Page): Promise<ScreenLog> {
  const log: ScreenLog = { requests: [], frames: [] }
  await routeRunnerSockets(page, (text) => {
    if (text.includes('"screen:frame"')) log.frames.push(Date.now())
    return text
  }, (text) => {
    if (!text.includes('"screen:')) return
    const envelope = JSON.parse(text) as { type?: string; channel?: string; args?: unknown[] }
    if (envelope.type === 'request' && envelope.channel?.startsWith('screen:')) log.requests.push({ at: Date.now(), channel: envelope.channel, args: envelope.args ?? [] })
  })
  return log
}

const sent = (log: ScreenLog, channel: string) => log.requests.filter(request => request.channel === channel).length

const shot = (page: Page, name: string) => page.screenshot({ path: test.info().outputPath(`${name}.png`) })
const panel = (page: Page) => page.locator('[data-screen-panel], [data-screen-whole]').last()
const picture = (page: Page) => panel(page).locator('[data-browser-live-view]')
const button = (page: Page, key: string) => panel(page).getByRole('button', { name: en(key), exact: true })
const togglePanel = (page: Page) => page.getByRole('button', { name: en('browser.togglePane'), exact: true })
const terminalToggle = (page: Page) => page.getByRole('button', { name: en('terminal.togglePane'), exact: true })

async function newChat(page: Page): Promise<string> {
  await page.getByTestId('project-threads-button').click()
  await page.getByTestId('threads-panel-new-chat').click()
  await expect(page.getByRole('button', { name: en('shortcuts.sendMessage') })).toBeVisible()
  let sessionId = ''
  await expect.poll(() => (sessionId = /session\/([\w.-]+)/.exec(decodeURIComponent(page.url()))?.[1] ?? ''), { message: 'the chat\'s address names its session' }).not.toBe('')
  return sessionId
}

/** The panel beside the chat, turned to the screen. */
async function openScreen(page: Page): Promise<void> {
  if (await page.locator('[data-dock-views]').count() === 0) await togglePanel(page).click()
  await page.locator('[data-dock-views]').getByRole('radio', { name: en('cloud.screen.screenView') }).click()
  await expect(panel(page)).toBeVisible()
}

/** Types a command in the chat's terminal and hides it again. */
async function inTerminal(page: Page, command: string): Promise<void> {
  const lines = () => page.locator('[data-terminal-view] .xterm-rows > div').evaluateAll(rows => rows.map(row => (row.textContent ?? '').replace(/\u00a0/g, ' ').trimEnd()))
  await terminalToggle(page).click()
  await expect(page.locator('[data-terminal]').first()).toHaveAttribute('data-terminal-state', 'running', { timeout: 60_000 })
  await expect.poll(lines, { timeout: 30_000, message: 'the shell\'s prompt' }).toContainEqual(expect.stringMatching(/\$$/))
  await page.locator('[data-terminal-view]').first().click()
  await page.keyboard.insertText(command)
  await page.keyboard.press('Enter')
  await terminalToggle(page).click()
  await expect(page.locator('[data-terminal]')).toHaveCount(0)
}

/** What the till wrote. */
async function tillLog(page: Page, folder: string): Promise<string[]> {
  const text = await page.evaluate(path => (window as unknown as { electronAPI: { readFile(path: string): Promise<string> } }).electronAPI.readFile(path).catch(() => ''), `${folder}/till.log`)
  return text.split('\n').filter(Boolean)
}

/** Where a part of the till is on the screen, as it wrote when it opened. */
async function placeOf(page: Page, folder: string, name: string): Promise<Point> {
  const line = (await tillLog(page, folder)).filter(one => one.startsWith(`at ${name} `)).at(-1)!
  const [x, y] = line.split(' ').slice(2).map(Number)
  return { x: x!, y: y! }
}

/** Where a point of the screen is drawn in the page. */
async function drawnAt(page: Page, at: Point, size = { width: 1440, height: 900 }): Promise<Point> {
  const box = (await picture(page).boundingBox())!
  const scale = Math.min(box.width / size.width, box.height / size.height)
  return { x: box.x + (box.width - size.width * scale) / 2 + at.x * scale, y: box.y + (box.height - size.height * scale) / 2 + at.y * scale }
}

async function click(page: Page, at: Point): Promise<void> {
  const { x, y } = await drawnAt(page, at)
  await page.mouse.click(x, y)
}

/** The switch on for the test's organisation; its runner reads it with its next heartbeat. */
const turnOn = (org: TestOrg) => setFlag(FLAG, '--enabled', 'true', '--allow-org', org.slug)
const turnOff = (org: TestOrg) => setFlag(FLAG, '--remove-allow-org', org.slug)

type Deps = Parameters<typeof createReadyWorkspace>[2]
async function readyWorkspace(page: Page, org: TestOrg, deps: Deps, resourceClass: 'small' | 'medium' = 'medium') {
  await page.setViewportSize(WIDE)
  const log = await recordScreen(page)
  const { workspace } = await createReadyWorkspace(page, org, deps, { files: { 'till.py': TILL }, resourceClass })
  const target: Target = { orgId: org.id, workspaceId: workspace.id }
  const sessionId = await newChat(page)
  const folder = await page.evaluate(async (id) => {
    const session = await (window as unknown as { electronAPI: { getSessionMessages(id: string): Promise<{ workingDirectory?: string } | null> } }).electronAPI.getSessionMessages(id)
    return session?.workingDirectory ?? ''
  }, sessionId)
  expect(folder, 'the chat works in the repository').not.toBe('')
  const route = new URL(page.url()).searchParams.get('route')!
  return { log, target, sessionId, folder, route }
}

interface Member { context: BrowserContext; page: Page; log: ScreenLog; guard: ConsoleGuard }

/** Another person of the organisation in a browser of their own, signed in at the chat. */
async function joinAs(browser: Browser, org: TestOrg, target: Target, route: string, email: string, role: 'editor' | 'viewer', fixtures: { addMember: AddMember; signInAs: (page: Page, email: string, returnTo?: string) => Promise<{ id: string }> }): Promise<Member> {
  const userId = await fixtures.addMember(org, email, 'editor')
  await asOwner(org, client => client.call('workspaces.access.set', { params: { orgId: org.id, workspaceId: target.workspaceId, userId }, body: { role } }))
  const context = await browser.newContext({ viewport: WIDE })
  const page = await context.newPage()
  const guard = new ConsoleGuard().attach(page)
  guard.allow(/WebSocket is already in CLOSING or CLOSED state/)
  rescueCutLoads(page, { guard })
  const log = await recordScreen(page)
  await fixtures.signInAs(page, email, `/o/${org.slug}/agents/w/${target.workspaceId}?route=${encodeURIComponent(route)}`)
  await expect(togglePanel(page)).toBeVisible({ timeout: 120_000 })
  return { context, page, log, guard }
}

async function setVisible(page: Page, visible: boolean): Promise<void> {
  await page.evaluate((shown) => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (shown ? 'visible' : 'hidden') })
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => !shown })
    document.dispatchEvent(new Event('visibilitychange'))
  }, visible)
}

function toolResults(body: { messages?: Array<{ role?: string; tool_call_id?: string; tool_calls?: Array<{ id: string; function?: { name?: string } }> }> }, tool: string): string[] {
  const messages = body.messages ?? []
  const names = new Map<string, string>()
  for (const message of messages) for (const call of message.tool_calls ?? []) names.set(call.id, call.function?.name ?? '')
  return messages.filter(message => message.role === 'tool' && names.get(message.tool_call_id ?? '') === tool).map(message => messageText(message))
}

// Each test has an organisation and a workspace of its own
test.describe.configure({ mode: 'parallel' })
test.use({ actionTimeout: 20_000 })

test.describe('the workspace\'s screen (MCH-7)', () => {
  test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)
  test.beforeEach(async ({ consoleGuard, org }) => {
    // The page's messages to a socket that the gateway closed (the workspace deleted at the end)
    consoleGuard.allow(/WebSocket is already in CLOSING or CLOSED state/)
    await turnOn(org)
  })
  test.afterEach(async ({ org }) => {
    await turnOff(org)
    await deleteWorkspaces(org)
  })

  test('a program started in the terminal opens on it; a person takes it over with the mouse, the keyboard, an input method and the wheel, copies, pastes, changes its size and gives it back', async ({ page, org, fakeGithub, fakeModel, browserName, context }) => {
    test.setTimeout(300_000)
    const { log, folder } = await readyWorkspace(page, org, { fakeGithub, model: fakeModel })

    // Nothing runs yet: what it is for, and how to begin
    await openScreen(page)
    await expect(panel(page).locator('[data-screen-message]')).toContainText(en('cloud.screen.empty'))
    await expectNoSeriousViolations(page, { include: '[data-screen-panel]' })
    await shot(page, 'screen-empty')

    await inTerminal(page, 'python3 till.py &')
    await expect(picture(page)).toHaveAttribute('data-live-state', 'live', { timeout: 30_000 })
    await expect(panel(page).locator('[data-screen-line]')).toContainText('Till')
    await expect.poll(async () => (await tillLog(page, folder)).at(-1), { timeout: 30_000 }).toBe('open')
    await shot(page, 'screen-watching')

    // Watch-only until Take over
    const where = { text: await placeOf(page, folder, 'text'), button: await placeOf(page, folder, 'button'), list: await placeOf(page, folder, 'list') }
    await click(page, where.button)
    await page.keyboard.type('zz')
    await holds(() => sent(log, 'screen:input'), 0, 1_000, 'input while watching')

    await button(page, 'cloud.screen.takeOver').click()
    await expect(picture(page)).toHaveAttribute('data-interactive', '')
    await click(page, where.text)
    await page.keyboard.type('Käse & ')
    let typed = 'Käse & '
    if (browserName === 'chromium') {
      const cdp: CDPSession = await page.context().newCDPSession(page)
      await cdp.send('Input.imeSetComposition', { text: 'にほんご', selectionStart: 4, selectionEnd: 4 })
      await cdp.send('Input.insertText', { text: '日本語' })
      await cdp.detach()
      typed += '日本語'
    }
    // From the click to the first changed picture, as the person sees it
    await expect(async () => {
      const drawn = log.frames.length
      await page.waitForFunction(() => new Promise(done => setTimeout(() => done(true), 700)))
      expect(log.frames.length, 'the caret blinks, nothing else moves').toBeLessThanOrEqual(drawn + 2)
    }).toPass({ timeout: 10_000 })
    const before = log.frames.length
    const pressed = Date.now()
    await click(page, where.button)
    await expect.poll(() => log.frames.length, { intervals: [5] }).toBeGreaterThan(before)
    console.log(`[mch-7] a picture ${log.frames[before]! - pressed} ms after the click`)
    await expect.poll(async () => (await tillLog(page, folder)).at(-1)).toBe(`sold ${typed}`)
    await shot(page, 'screen-driving')

    const list = await drawnAt(page, where.list)
    await page.mouse.move(list.x, list.y)
    await page.mouse.wheel(0, 600)
    await expect.poll(async () => (await tillLog(page, folder)).some(line => line.startsWith('top ')), { message: 'the wheel turns the list' }).toBe(true)

    // Copy: what is marked in the program comes to the person's clipboard; Paste gives it theirs
    if (browserName === 'chromium') {
      await context.grantPermissions(['clipboard-read', 'clipboard-write'])
      await click(page, where.text)
      // Tk's own keys: Ctrl+A goes to the start of the line there
      await page.keyboard.press('Control+/')
      await page.keyboard.press('Control+c')
      await button(page, 'cloud.screen.copyText').click()
      await expect(page.getByText(en('cloud.screen.copied'))).toBeVisible()
      expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(typed)
      await page.evaluate(() => navigator.clipboard.writeText('Tee 1 × £2'))
      await button(page, 'cloud.screen.pasteText').click()
      await expect.poll(() => JSON.stringify(log.requests.filter(request => request.channel === 'screen:input').at(-1)!.args)).toContain('Tee 1 × £2')
      await click(page, where.button)
      await expect.poll(async () => (await tillLog(page, folder)).at(-1)).toMatch(/^sold .*Tee 1 × £2$/)
    }

    // The whole window, where Escape is the program's and Escape twice leaves the picture
    await button(page, 'cloud.screen.wholeWindow').click()
    await expect(page.locator('[data-screen-whole]')).toBeVisible()
    await expect(picture(page)).toHaveAttribute('data-live-state', 'live', { timeout: 10_000 })
    await click(page, where.text)
    await page.keyboard.press('Escape')
    await expect.poll(async () => (await tillLog(page, folder)).at(-1)).toBe('key Escape')
    await expect(page.locator('[data-screen-whole]')).toBeVisible()
    await shot(page, 'screen-whole')
    await expectNoSeriousViolations(page)
    await button(page, 'cloud.screen.leaveWhole').click()
    await expect(page.locator('[data-screen-whole]')).toHaveCount(0)
    await expect(button(page, 'cloud.screen.wholeWindow')).toBeFocused()

    // Another size, with the program open: it stays, and the next click lands where it should
    await button(page, 'cloud.screen.more').click()
    await page.getByRole('menuitemradio', { name: en('cloud.screen.sizeOf', { width: 1920, height: 1080 }) }).click()
    await expect(panel(page).locator('[data-screen-line]')).toContainText('1920 × 1080')
    await expect(panel(page).locator('[data-screen-line]')).toContainText('Till')
    const at = await drawnAt(page, where.text, { width: 1920, height: 1080 })
    await expect(async () => {
      await page.mouse.click(at.x, at.y)
      await page.keyboard.press('F5')
      expect((await tillLog(page, folder)).at(-1)).toBe('key F5')
    }).toPass({ timeout: 10_000 })

    // Given back: nothing more is sent; hidden, no picture comes
    await button(page, 'cloud.screen.giveBack').click()
    await expect(picture(page)).not.toHaveAttribute('data-interactive', '')
    const inputs = sent(log, 'screen:input')
    await page.mouse.click(at.x, at.y)
    await page.keyboard.type('zz')
    await holds(() => sent(log, 'screen:input'), inputs, 1_000, 'input after Give back')
    await setVisible(page, false)
    await expect.poll(() => sent(log, 'screen:unwatch')).toBeGreaterThan(0)
    const frames = log.frames.length
    await holds(() => log.frames.length, frames, 1_000, 'pictures while the tab is hidden')
    await setVisible(page, true)
    await expect.poll(() => log.frames.length, { timeout: 2_000 }).toBeGreaterThan(frames)

    // Light and dark, wide and on a phone
    for (const colorScheme of ['dark', 'light'] as const) {
      await page.emulateMedia({ colorScheme })
      await expectNoSeriousViolations(page)
      await shot(page, `screen-${colorScheme}`)
    }
    await page.setViewportSize(NARROW)
    await expect(picture(page)).toBeVisible()
    await expectNoSeriousViolations(page, { include: '[data-screen-panel]' })
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), 'nothing sticks out to the side').toBe(true)
    await shot(page, 'screen-phone')
    await page.setViewportSize(WIDE)

    // Ended by the person: the program goes with it, and the panel says so
    await button(page, 'cloud.screen.more').click()
    await page.getByRole('menuitem', { name: en('cloud.screen.end') }).click()
    await page.getByRole('dialog').getByRole('button', { name: en('cloud.screen.end') }).click()
    await expect(panel(page).locator('[data-screen-message]')).toContainText(en('cloud.screen.ended.stopped'))
  })

  test('two members and a viewer: one drives, the others see who; a viewer’s calls are refused; only the owner takes it from a member', async ({ page, browser, org, fakeGithub, fakeModel, addMember, signInAs }) => {
    test.setTimeout(300_000)
    const { target, folder, route } = await readyWorkspace(page, org, { fakeGithub, model: fakeModel })
    await openScreen(page)
    await inTerminal(page, 'python3 till.py &')
    await expect(picture(page)).toHaveAttribute('data-live-state', 'live', { timeout: 30_000 })
    await expect.poll(async () => (await tillLog(page, folder)).at(-1), { timeout: 30_000 }).toBe('open')
    const mia = await joinAs(browser, org, target, route, 'member@acme.test', 'editor', { addMember, signInAs })
    const victor = await joinAs(browser, org, target, route, 'viewer@acme.test', 'viewer', { addMember, signInAs })
    try {
      for (const member of [mia, victor]) {
        await openScreen(member.page)
        await expect(picture(member.page)).toHaveAttribute('data-live-state', 'live', { timeout: 30_000 })
      }
      await button(mia.page, 'cloud.screen.takeOver').click()
      const text = await placeOf(page, folder, 'text')
      await click(mia.page, text)
      await mia.page.keyboard.type('Tea')
      await click(mia.page, await placeOf(page, folder, 'button'))
      await expect.poll(async () => (await tillLog(page, folder)).at(-1)).toBe('sold Tea')

      // The viewer sees who drives and has no button for it; a call by hand is refused
      await expect(panel(victor.page).locator('[data-screen-driver="member"]')).toBeVisible()
      for (const key of ['cloud.screen.takeOver', 'cloud.screen.giveBack', 'cloud.screen.copyText', 'cloud.screen.pasteText', 'cloud.screen.more']) await expect(button(victor.page, key)).toHaveCount(0)
      for (const [channel, args] of [['screen:takeover', ['take-over']], ['screen:input', [[{ kind: 'text', text: 'zz' }]]], ['screen:copy', []], ['screen:stop', []], ['screen:start', []], ['screen:set-size', [{ width: 1280, height: 800 }]]] as const) {
        expect((await runnerCall(victor.page, target, channel, [...args])).kind, channel).toBe('error')
      }
      await expectNoSeriousViolations(victor.page, { include: '[data-screen-panel]' })
      await shot(victor.page, 'screen-viewer')

      // The owner takes it from Mia, who then sees it and types into nothing
      await expect(panel(page).locator('[data-screen-driver="member"]')).toBeVisible()
      const name = (await panel(page).locator('[data-screen-driver]').textContent())!.replace(en('cloud.screen.memberDrives', { name: '' }), '').trim()
      await button(page, 'cloud.screen.wholeWindow').waitFor()
      await panel(page).getByRole('button', { name: en('cloud.browser.ownerTakeOver', { name }) }).click()
      await expect(panel(page).locator('[data-screen-driver="you"]')).toBeVisible()
      await expect(panel(mia.page).locator('[data-screen-driver="member"]')).toBeVisible()
      await expect(picture(mia.page)).not.toHaveAttribute('data-interactive', '')
      expect(await runnerCall(mia.page, target, 'screen:input', [[{ kind: 'text', text: 'zz' }]])).toMatchObject({ kind: 'result', result: { accepted: false, reason: 'not-holder' } })
      expect((await tillLog(page, folder)).at(-1)).toBe('sold Tea')
    } finally {
      for (const member of [mia, victor]) await member.context.close()
      for (const member of [mia, victor]) member.guard.check()
    }
  })

  test('an agent starts the program, finds its wrong label, repairs it and shows the film; it asks first, and waits while a person drives', async ({ page, org, fakeGithub, scriptedModel }) => {
    test.setTimeout(420_000)
    const cue = 'The new-sale button of the till has a wrong label. Repair it and show me.'
    const steps: string[] = []
    const taken = gate()
    const model = await scriptedModel((body) => {
      const who = askedBy(body)
      if (who === 'reviewer') return { content: autoModeVerdict('allow') }
      // A picture of the screen comes to the model as a message of its own after the person's
      if (who !== 'chat' || !hasTools(body) || !JSON.stringify(body).includes(cue)) return undefined
      const screen = offeredToolName(body, /(^|_)computer_use$/)!
      const bash = offeredToolName(body, /^bash$/i)!
      const server = offeredToolName(body, /(^|_)dev_server$/)!
      const all = toolResults(body, screen)
      const isRefused = (result: string | undefined) => result?.includes('Nothing was done') === true
      if (isRefused(all.at(-1))) return { toolCalls: [{ name: screen, arguments: { action: 'screenshot' } }] }
      // Without the refused step and the look after it
      const did = all.filter((result, i) => !isRefused(result) && !isRefused(all[i - 1]))
      const ran = toolResults(body, bash)
      const served = toolResults(body, server)
      steps.splice(0, steps.length, ...all)
      const use = (args: Record<string, unknown>) => ({ toolCalls: [{ name: screen, arguments: args }] })
      const run = (command: string) => ({ toolCalls: [{ name: bash, arguments: { command } }] })
      const serve = (args: Record<string, unknown>) => ({ toolCalls: [{ name: server, arguments: args }] })
      const start = { action: 'start', command: 'python3 till.py' }
      if (served.length === 0) return serve(start)
      if (ran.length === 0) return run('sleep 3; tail -n 4 till.log')
      const at = (name: string) => {
        const line = [...ran.join('\n').matchAll(new RegExp(`at ${name} (\\d+) (\\d+)`, 'g'))].at(-1)
        return { x: Number(line?.[1]), y: Number(line?.[2]) }
      }
      const seen = did.length
      if (seen === 0) return use({ action: 'list_apps' })
      if (seen === 1) return use({ action: 'screenshot', app: 'Till' })
      if (ran.length === 1) return run('sed -i "s/New slae/New sale/" till.py; git diff --stat')
      if (served.length === 1) return serve({ action: 'stop', command: 'python3 till.py' })
      if (served.length === 2) return serve(start)
      if (ran.length === 2) return run('sleep 3; tail -n 4 till.log')
      if (seen === 2) return use({ action: 'start_film' })
      if (seen === 3) return use({ action: 'screenshot' })
      const scale = Number(/\((\d+)x\d+\)/.exec(did[3]!)?.[1] ?? 1440) / 1440
      const on = (name: string) => ({ x: Math.round(at(name).x * scale), y: Math.round(at(name).y * scale) })
      if (seen === 4) return { ...use({ action: 'click', ...on('text'), target: 'the item' }), holdUntil: taken.promise }
      if (seen === 5) return use({ action: 'type', app: 'Till', text: 'Tea', target: 'the item' })
      if (seen === 6) return use({ action: 'click', ...on('button'), target: 'New sale' })
      if (seen === 7) return use({ action: 'stop_film' })
      return { content: 'The button said “New slae”. It says “New sale” now; the film shows a sale.' }
    }, { reply: 'OK.' })
    const { folder } = await readyWorkspace(page, org, { fakeGithub, model: { ...model, seesImages: true } })
    await openScreen(page)
    await page.locator('[contenteditable="true"]').first().click()
    await page.keyboard.type(cue)
    await page.getByRole('button', { name: en('shortcuts.sendMessage') }).click()

    const allow = page.locator('[data-tutorial="permission-allow-button"]').locator('visible=true').first()
    const banner = page.locator('[data-tutorial="permission-banner"]').locator('visible=true').first()
    // The commands, the till, and the whole screen: each asked once
    const asked: string[] = []
    const until = (count: number) => expect(async () => {
      if (await allow.count() > 0) {
        const said = (await banner.textContent()) ?? ''
        if (asked.at(-1) !== said) {
          asked.push(said)
          if (said.includes(en('chat.computerUsePermissionTitle', { app: 'Till' }))) {
            await expect(page.getByTestId('permission-always-allow')).toHaveCount(0)
            await shot(page, 'screen-asks')
          }
        }
        await allow.click()
      }
      expect(steps.length).toBeGreaterThanOrEqual(count)
    }).toPass({ timeout: 180_000, intervals: [300] })
    await until(4)
    await expect(panel(page).locator('[data-screen-driver="agent"]')).toBeVisible()
    await shot(page, 'screen-agent-drives')

    // The person takes it in the middle of the film: the agent's next click waits, and is not done from its old picture
    await button(page, 'cloud.screen.takeOver').click()
    await expect(panel(page).getByText(en('cloud.screen.agentWaits'))).toBeVisible()
    taken.open()
    await holds(() => steps.length, 4, 2_000, 'steps while the person drives')
    await button(page, 'cloud.screen.giveBack').click()
    await until(10)
    expect(steps[4]).toMatch(/A person had the screen since your last action.*Nothing was done/)
    expect(asked.filter(said => said.includes(en('chat.computerUsePermissionTitle', { app: 'Till' })))).toHaveLength(1)
    expect(asked.filter(said => said.includes(en('chat.screenUseScreenTitle')))).toHaveLength(1)
    expect(await tillLog(page, folder)).toContain('sold Tea')

    const card = page.getByTestId('screen-film')
    await expect(card).toBeVisible({ timeout: 60_000 })
    await expect(card).toContainText(en('chat.screenFilm.clicked', { what: 'New sale' }))
    await card.scrollIntoViewIfNeeded()
    await shot(page, 'screen-film-card')
    await expectNoSeriousViolations(page)
    await page.getByTestId('screen-film-play').click()
    const video = page.getByTestId('screen-film-video')
    await expect.poll(() => video.evaluate((one: HTMLVideoElement) => one.currentTime), { timeout: 15_000 }).toBeGreaterThan(0.3)
    expect(await video.evaluate((one: HTMLVideoElement) => one.videoWidth)).toBeGreaterThan(600)
    await shot(page, 'screen-film-playing')
    await page.getByTestId('screen-film-pictures').click()
    await expect(page.getByRole('dialog').locator('img').first()).toBeVisible()
    await shot(page, 'screen-film-pictures')
  })

  test('a workspace that is too small says so before anything starts', async ({ page, org, fakeGithub, fakeModel }) => {
    test.setTimeout(240_000)
    await readyWorkspace(page, org, { fakeGithub, model: fakeModel }, 'small')
    await openScreen(page)
    await expect(panel(page).locator('[data-screen-message]')).toContainText(en('cloud.screen.tooSmall'))
    await expect(button(page, 'cloud.screen.start')).toHaveCount(0)
    await expectNoSeriousViolations(page, { include: '[data-screen-panel]' })
  })
})

test.describe('with cloud.desktop_screen off', () => {
  test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)
  test.afterEach(async ({ org }) => {
    await deleteWorkspaces(org)
  })

  test('the Browser panel is as before, a program finds no display, and an agent is not offered the tool', async ({ page, org, fakeGithub, scriptedModel, consoleGuard }) => {
    test.setTimeout(240_000)
    consoleGuard.allow(/WebSocket is already in CLOSING or CLOSED state/)
    let offered: string | undefined | null = null
    const model = await scriptedModel((body) => {
      if (askedBy(body) !== 'chat' || !hasTools(body)) return undefined
      offered = offeredToolName(body, /(^|_)computer_use$/)
      return { content: 'Hello.' }
    }, { reply: 'OK.' })
    const { target, folder } = await readyWorkspace(page, org, { fakeGithub, model })
    await togglePanel(page).click()
    await expect(page.locator('[data-browser-live-view]')).toBeVisible({ timeout: 60_000 })
    await expect(page.locator('[data-dock-views]')).toHaveCount(0)
    await inTerminal(page, 'python3 till.py 2> refused.txt; echo "display=$DISPLAY" >> refused.txt')
    await expect.poll(() => page.evaluate(path => (window as unknown as { electronAPI: { readFile(path: string): Promise<string> } }).electronAPI.readFile(path).catch(() => ''), `${folder}/refused.txt`), { timeout: 30_000 })
      .toMatch(/no display name[\s\S]*display=\n/)
    expect((await runnerCall(page, target, 'screen:start')).kind).toBe('error')
    await page.locator('[contenteditable="true"]').first().click()
    await page.keyboard.type('Hello')
    await page.getByRole('button', { name: en('shortcuts.sendMessage') }).click()
    await expect.poll(() => offered, { timeout: 60_000 }).toBeUndefined()
  })
})
