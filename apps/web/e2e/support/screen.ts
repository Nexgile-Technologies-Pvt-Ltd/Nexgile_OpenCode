/**
 * What the tests of the workspace's screen share (MCH-7): a workspace that has one, with a small till in its repository, and the ways to
 * open the panel, start the till in the chat's terminal, press what it shows and read what happened in it.
 *
 * The till has a text, a button, a long list and a second window for the receipt, and writes what happens to it, line by line, to
 * `till.log`, which a test reads in the runner; that, not the picture, is what the tests hold on to.
 */
import type { Page } from '@playwright/test'
import { messageText } from '../../../electron/e2e/support/fake-llm-server.ts'
import { setFlag } from './admin.ts'
import { expect, test, type TestOrg } from './fixtures.ts'
import { routeRunnerSockets } from './runner-sockets.ts'
import { en } from './session-checks.ts'
import { steady } from './waits.ts'
import { createReadyWorkspace } from './workspace.ts'

export const FLAG = 'cloud.desktop_screen'
export const WIDE = { width: 1440, height: 900 }
export const NARROW = { width: 390, height: 844 }

/** The till: a small program in Python (Tk is in the runner's image) for the repository of a test. */
export const TILL = `import tkinter as tk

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

def shown(tries=100):
    # On a busy machine the title bar comes later than the window, and moves everything below it
    if tries and root.winfo_rooty() == 80:
        return root.after(50, shown, tries - 1)
    for name, widget in (('text', text), ('list', prices)):
        where(name, widget)
    where('button', root.winfo_children()[1])
    look()
    say('open')

root.after(300, shown)
root.mainloop()
`

export type Target = { orgId: string; workspaceId: string }
export type Point = { x: number; y: number }

export interface ScreenLog {
  requests: Array<{ at: number; channel: string; args: unknown[] }>
  frames: number[]
  /** The page's connections to the runner, to cut them. */
  sockets: Awaited<ReturnType<typeof routeRunnerSockets>>
}

/** What the page asks the runner of the screen, and the pictures that it gets. */
export async function recordScreen(page: Page): Promise<ScreenLog> {
  const requests: ScreenLog['requests'] = []
  const frames: number[] = []
  const sockets = await routeRunnerSockets(page, (text) => {
    if (text.includes('"screen:frame"')) frames.push(Date.now())
    return text
  }, (text) => {
    if (!text.includes('"screen:')) return
    const envelope = JSON.parse(text) as { type?: string; channel?: string; args?: unknown[] }
    if (envelope.type === 'request' && envelope.channel?.startsWith('screen:')) requests.push({ at: Date.now(), channel: envelope.channel, args: envelope.args ?? [] })
  })
  return { requests, frames, sockets }
}

export const sent = (log: ScreenLog, channel: string) => log.requests.filter(request => request.channel === channel).length

export const shot = (page: Page, name: string) => page.screenshot({ path: test.info().outputPath(`${name}.png`) })
export const panel = (page: Page) => page.locator('[data-screen-panel], [data-screen-whole]').last()
export const picture = (page: Page) => panel(page).locator('[data-browser-live-view]')
export const button = (page: Page, key: string) => panel(page).getByRole('button', { name: en(key), exact: true })
export const togglePanel = (page: Page) => page.getByRole('button', { name: en('browser.togglePane'), exact: true })
export const terminalToggle = (page: Page) => page.getByRole('button', { name: en('terminal.togglePane'), exact: true })

export async function newChat(page: Page): Promise<string> {
  const start = page.getByTestId('threads-panel-new-chat')
  if (!await start.isVisible()) await page.getByTestId('project-threads-button').click()
  await start.click()
  await expect(page.getByRole('button', { name: en('shortcuts.sendMessage') })).toBeVisible()
  let sessionId = ''
  await expect.poll(() => (sessionId = /session\/([\w.-]+)/.exec(decodeURIComponent(page.url()))?.[1] ?? ''), { message: 'the chat\'s address names its session' }).not.toBe('')
  return sessionId
}

/** The panel beside the chat, turned to the screen. */
export async function openScreen(page: Page): Promise<void> {
  if (await page.locator('[data-dock-views]').count() === 0) await togglePanel(page).click()
  await page.locator('[data-dock-views]').getByRole('radio', { name: en('cloud.screen.screenView') }).click()
  await expect(panel(page)).toBeVisible()
}

/** Types a command in the chat's terminal and hides it again. */
export async function inTerminal(page: Page, command: string): Promise<void> {
  const lines = () => page.locator('[data-terminal-view] .xterm-rows > div').evaluateAll(rows => rows.map(row => (row.textContent ?? '').replace(/\u00a0/g, ' ').trimEnd()))
  await terminalToggle(page).click()
  await expect(page.locator('[data-terminal]').first()).toHaveAttribute('data-terminal-state', 'running', { timeout: 60_000 })
  await page.locator('[data-terminal-view]').first().click()
  await expect(async () => {
    // What a program in the background said stands after the prompt: Enter brings a new one
    if ((await lines()).some(line => line.includes('$ '))) await page.keyboard.press('Enter')
    await expect.poll(lines, { timeout: 5_000, message: 'the shell\'s prompt' }).toContainEqual(expect.stringMatching(/\$$/))
  }).toPass({ timeout: 40_000 })
  await page.keyboard.insertText(command)
  await page.keyboard.press('Enter')
  await terminalToggle(page).click()
  await expect(page.locator('[data-terminal]')).toHaveCount(0)
}

/** What the till wrote. */
export async function tillLog(page: Page, folder: string): Promise<string[]> {
  const text = await page.evaluate(path => (window as unknown as { electronAPI: { readFile(path: string): Promise<string> } }).electronAPI.readFile(path).catch(() => ''), `${folder}/till.log`)
  return text.split('\n').filter(Boolean)
}

/** Where a part of the till is on the screen, as it wrote when it opened. */
export async function placeOf(page: Page, folder: string, name: string): Promise<Point> {
  const line = (await tillLog(page, folder)).filter(one => one.startsWith(`at ${name} `)).at(-1)!
  const [x, y] = line.split(' ').slice(2).map(Number)
  return { x: x!, y: y! }
}

/** Where a point of the screen is drawn in the page. */
export async function drawnAt(page: Page, at: Point, size = { width: 1440, height: 900 }): Promise<Point> {
  // a window that was just opened still grows
  const box = (await steady(() => picture(page).boundingBox(), 200, { what: 'the place of the picture' }))!
  const scale = Math.min(box.width / size.width, box.height / size.height)
  return { x: box.x + (box.width - size.width * scale) / 2 + at.x * scale, y: box.y + (box.height - size.height * scale) / 2 + at.y * scale }
}

export async function click(page: Page, at: Point): Promise<void> {
  const { x, y } = await drawnAt(page, at)
  await page.mouse.click(x, y)
}

/** The switch on for the test's organisation; its runner reads it with its next heartbeat. */
export const turnOn = (org: TestOrg) => setFlag(FLAG, '--enabled', 'true', '--allow-org', org.slug)
export const turnOff = (org: TestOrg) => setFlag(FLAG, '--remove-allow-org', org.slug)

export type Deps = Parameters<typeof createReadyWorkspace>[2]
export async function readyWorkspace(page: Page, org: TestOrg, deps: Deps, resourceClass: 'small' | 'medium' = 'medium', files: Record<string, string> = { 'till.py': TILL }) {
  await page.setViewportSize(WIDE)
  const log = await recordScreen(page)
  const { workspace } = await createReadyWorkspace(page, org, deps, { files, resourceClass })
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

/** What a tool answered in the conversation of a scripted model's request. */
export function toolResults(body: { messages?: Array<{ role?: string; tool_call_id?: string; tool_calls?: Array<{ id: string; function?: { name?: string } }> }> }, tool: string): string[] {
  const messages = body.messages ?? []
  const names = new Map<string, string>()
  for (const message of messages) for (const call of message.tool_calls ?? []) names.set(call.id, call.function?.name ?? '')
  return messages.filter(message => message.role === 'tool' && names.get(message.tool_call_id ?? '') === tool).map(message => messageText(message))
}
