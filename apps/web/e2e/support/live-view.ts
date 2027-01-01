/**
 * The Browser panel's live view in the tests of the web app (WEB-08): a chat's own browser, where a point of its page is drawn, a server inside the
 * runner, and what the agent's browser tool answered.
 */
import { expect, type Page } from '@playwright/test'
import { messageText } from '../../../electron/e2e/support/fake-llm-server.ts'
import { en } from './session-checks.ts'
import { runnerCall } from './workspace.ts'

export type Target = { orgId: string; workspaceId: string }

/** A new chat of the project; resolves with its session id. */
export async function newChat(page: Page): Promise<string> {
  await page.getByTestId('project-threads-button').click()
  await page.getByTestId('threads-panel-new-chat').click()
  await expect(page.getByRole('button', { name: en('shortcuts.sendMessage') })).toBeVisible()
  let sessionId = ''
  await expect.poll(() => (sessionId = /session\/([\w.-]+)/.exec(decodeURIComponent(page.url()))?.[1] ?? ''), { message: 'the chat\'s address names its session' }).not.toBe('')
  return sessionId
}

export const liveView = (page: Page) => page.locator('[data-browser-live-view]')
export const togglePanel = (page: Page) => page.getByRole('button', { name: en('browser.togglePane'), exact: true })

/** Opens the Browser panel and waits for its first picture; resolves with how long that took (ms). */
export async function openPanel(page: Page): Promise<number> {
  const started = Date.now()
  await togglePanel(page).click()
  await expect(liveView(page)).toHaveAttribute('data-live-state', 'live', { timeout: 60_000 })
  return Date.now() - started
}

/** The id of the panel's browser: the chat's session browser, from the runner's list. */
export async function sessionBrowserId(page: Page, target: Target, sessionId: string): Promise<string> {
  let id = ''
  await expect.poll(async () => {
    const listed = await runnerCall(page, target, 'browser-pane:list')
    const infos = listed.kind === 'result' ? listed.result as Array<{ id: string; boundSessionId: string | null }> : []
    return (id = infos.find(info => info.boundSessionId === sessionId)?.id ?? '')
  }, { message: 'the chat\'s browser is listed' }).not.toBe('')
  return id
}

/** Runs a script in the runner's browser page (the panel's own channel, as the holder); its result. */
export async function inPage<T>(page: Page, target: Target, id: string, script: string): Promise<T> {
  const answer = await runnerCall(page, target, 'browser-pane:evaluate', [id, script])
  if (answer.kind !== 'result') throw new Error(`browser-pane:evaluate: ${JSON.stringify(answer)}`)
  return answer.result as T
}

/** Runs `command` in the chat's terminal, waits until it says `said`, and hides the terminal again; what runs there goes on. */
export async function inTerminal(page: Page, command: string, said: string): Promise<void> {
  await terminalToggle(page).click()
  await expect(page.locator('[data-terminal]').first()).toHaveAttribute('data-terminal-state', 'running', { timeout: 60_000 })
  await expect.poll(() => terminalLines(page), { timeout: 30_000, message: 'the shell\'s prompt' }).toContainEqual(expect.stringMatching(/\$$/))
  await page.locator('[data-terminal-view]').first().click()
  await page.keyboard.insertText(command)
  await page.keyboard.press('Enter')
  // A narrow terminal breaks a line anywhere
  const letters = (text: string) => text.replace(/\s/g, '')
  await expect.poll(async () => letters((await terminalLines(page)).join('')), { timeout: 30_000, message: `the terminal says: ${said}` }).toContain(letters(said))
  await terminalToggle(page).click()
  await expect(page.locator('[data-terminal]')).toHaveCount(0)
}

/**
 * Runs `script` (a Bun server on port 3000 that prints "Serving the test page" once it listens) inside the runner,
 * from the chat's terminal as a member starts a server: the shell's sandbox has an inbound socket of its own (RUN-22),
 * so the runner's browser reaches its port through RUN-17's router. The script goes base64-encoded, so the shell sees
 * no quote or `$` of it, and the command goes as one paste. The terminal is hidden again; the server keeps running in
 * its shell. Resolves with the server's address.
 */
export async function serveInRunner(page: Page, script: string): Promise<string> {
  const command = `bun -e "eval(atob('${Buffer.from(script).toString('base64')}'))"`
  await inTerminal(page, command, 'Serving the test page')
  return 'http://localhost:3000/'
}

/**
 * Where an element of the runner's page is drawn in the web page: the frame is the page's viewport, fitted into the
 * live view with its shape kept and centred.
 */
export async function screenPointOf(page: Page, target: Target, id: string, selector: string): Promise<{ x: number; y: number }> {
  return drawnAt(page, await pagePointOf(page, target, id, selector))
}

/** An element's middle in the runner's page, in the page's own pixels, with the page's size (read as the holder). */
export interface PagePoint { x: number; y: number; w: number; h: number }
export async function pagePointOf(page: Page, target: Target, id: string, selector: string): Promise<PagePoint> {
  return JSON.parse(await inPage<string>(page, target, id, `(() => { const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return JSON.stringify({ x: r.left + r.width / 2, y: r.top + r.height / 2, w: innerWidth, h: innerHeight }) })()`)) as PagePoint
}

/** Where a point of the runner's page is drawn in the live view as it is laid out now. */
export async function drawnAt(page: Page, at: PagePoint): Promise<{ x: number; y: number }> {
  const box = (await liveView(page).boundingBox())!
  const scale = Math.min(box.width / at.w, box.height / at.h)
  return { x: box.x + (box.width - at.w * scale) / 2 + at.x * scale, y: box.y + (box.height - at.h * scale) / 2 + at.y * scale }
}

/** Types `url` into the panel's address bar and presses Enter; the runner's browser then shows the page titled `title`. */
export async function openWithAddressBar(page: Page, target: Target, id: string, url: string, title: string): Promise<void> {
  const address = page.getByRole('textbox', { name: en('browser.urlPlaceholder'), exact: true })
  await address.fill(url)
  await address.press('Enter')
  await expect.poll(() => inPage<string>(page, target, id, 'location.href + " " + document.title'), { timeout: 30_000, message: `the runner's browser shows ${url}` })
    .toBe(`${url} ${title}`)
  await expect(address).toHaveValue(new RegExp(new URL(url).host.replace(/[.]/g, '\\.')))
}

/** Takes the session's browser over with the session bar's button, and waits for the page to be laid out for the panel. */
export async function takeOver(page: Page, target: Target, id: string): Promise<void> {
  await page.locator('[data-browser-session-actions]').getByRole('button', { name: en('browser.sessions.takeOver') }).click()
  await expect(liveView(page)).toHaveAttribute('data-interactive', '', { timeout: 15_000 })
  await laidOut(page, target, id)
}

/** The page is as large as the live view, and at least 320 by 240: a panel or a line beside it that comes or goes makes it larger or smaller, a moment later. */
export async function laidOut(page: Page, target: Target, id: string): Promise<void> {
  await expect.poll(async () => {
    const [now, box] = [await inPage<string>(page, target, id, 'innerWidth + "x" + innerHeight'), (await liveView(page).boundingBox())!]
    return `${now} in ${Math.max(320, Math.round(box.width))}x${Math.max(240, Math.round(box.height))}`
  }, { timeout: 15_000, message: 'the page is laid out for the panel' }).toMatch(/^(\d+x\d+) in \1$/)
}

/** Gives the session's browser back with the session bar's button. */
export async function giveBack(page: Page): Promise<void> {
  await page.locator('[data-browser-session-actions]').getByRole('button', { name: en('browser.sessions.giveBack') }).click()
  await expect(liveView(page)).not.toHaveAttribute('data-interactive', '')
}

/** The page has the browser from here on, if it did not have it already: only who has it may run a script in its page. */
export async function haveBrowser(page: Page, target: Target, id: string): Promise<void> {
  if (await liveView(page).getAttribute('data-interactive') === null) await takeOver(page, target, id)
}

export const terminalToggle = (page: Page) => page.getByRole('button', { name: en('terminal.togglePane'), exact: true })

/** The terminal's screen, one string per row, trailing spaces taken off. */
export async function terminalLines(page: Page): Promise<string[]> {
  return page.locator('[data-terminal-view] .xterm-rows > div').evaluateAll(rows => rows.map(row => (row.textContent ?? '').replace(/\u00a0/g, ' ').trimEnd()))
}

export const GUIDE_REFUSAL = 'You must read the browser tools guide before using browser automation.'

/** The text of each tool result in a chat request whose call named one of `tools`, in order. */
export function toolResults(body: { messages?: Array<{ role?: string; tool_call_id?: string; tool_calls?: Array<{ id: string; function?: { name?: string } }> }> }, tools: string[]): string[] {
  const messages = body.messages ?? []
  const names = new Map<string, string>()
  for (const message of messages) for (const call of message.tool_calls ?? []) names.set(call.id, call.function?.name ?? '')
  return messages.filter(m => m.role === 'tool' && tools.includes(names.get(m.tool_call_id ?? '') ?? '')).map(m => messageText(m))
}

