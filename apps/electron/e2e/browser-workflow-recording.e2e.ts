/**
 * CW-55 (issue #76): the user records a workflow in the browser, and the agent repeats it.
 *
 * In a chat, the user opens the browser, presses Record, and does a task on a local site: types an
 * order number, picks a colour, ticks a box, types a password and presses "Look up". They stop,
 * name the workflow and save it; it becomes a skill. "Use in chat" puts it in the message box, and
 * the agent (a scripted fake model) reads the saved steps and repeats them with its browser tool
 * from a fresh page, ending on the same result. The password is never saved.
 */
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { startFakeLlmServer, lastMessageRole, messageText, type FakeLlmServer, type FakeTurn } from './support/fake-llm-server'
import { sendMessage, setUpCustomEndpoint, visible } from './support/custom-endpoint'

let llm: FakeLlmServer
let site: Server
let siteUrl: string
let skillFile = ''

const SITE = `<!doctype html><title>Order lookup</title>
<label>Order number <input id="order" name="order"></label>
<label>Colour <select id="colour"><option>Red</option><option>Blue</option><option>Green</option></select></label>
<label><input type="checkbox" id="gift"> Gift wrap</label>
<label>Password <input type="password" id="pw" autocomplete="current-password"></label>
<button id="go" onclick="document.title = 'Order ' + order.value + ' ' + colour.value + (gift.checked ? ' gift' : '') + ' found'">Look up</button>`

/** The fake model: read the skill, read the browser guide, then repeat the saved steps. */
function replayScript(docPath: string) {
  const call = (command: string | string[]): FakeTurn => ({ toolCalls: [{ name: 'mcp__session__browser_tool', arguments: { command } }] })
  return (body: any): FakeTurn | undefined => {
    if (!Array.isArray(body?.tools) || body.tools.length === 0) return undefined
    const messages: any[] = body.messages ?? []
    const ask = messages.find(m => m.role === 'user' && /SKILL\.md \(skill:/.test(messageText(m)))
    if (!ask) return undefined
    const skillPath = /(\S+SKILL\.md) \(skill:/.exec(messageText(ask))?.[1] ?? ''
    skillFile = skillPath
    if (lastMessageRole(body) === 'user') return { toolCalls: [{ name: 'read', arguments: { path: skillPath } }] }
    const results = messages.filter(m => m.role === 'tool').map(messageText)
    const skill = results[0] ?? ''
    const url = /Go to (\S+)/.exec(skill)?.[1]
    const order = /Type "([^"]+)" in the text box "Order number"/.exec(skill)?.[1]
    const colour = /Choose "([^"]+)" in the list "Colour"/.exec(skill)?.[1]
    const ticksGift = /Tick the checkbox "Gift wrap"/.test(skill)
    const clicks = /Click the button "Look up"/.test(skill)
    if (!url || !order || !colour || !ticksGift || !clicks) return { content: `The saved workflow is missing steps: ${skill}` }
    const ref = (snapshot: string, label: string) => new RegExp(`(@e\\d+) \\[[^\\]]+\\] "${label}`).exec(snapshot)?.[1]
    const snapshot = results[3] ?? ''
    const refs = ['Order number', 'Colour', 'Gift wrap', 'Look up'].map(label => ref(snapshot, label))
    switch (results.length) {
      case 1: return { toolCalls: [{ name: 'read', arguments: { path: docPath } }] }
      case 2: return call(`navigate ${url}`)
      case 3: return call('snapshot')
      case 4:
        if (refs.some(r => !r)) return { content: `Missing elements in snapshot: ${snapshot}` }
        return call(`fill ${refs[0]} ${order}; select ${refs[1]} ${colour}; click ${refs[2]}`)
      // A batch stops after a click, so the last click is its own command
      case 5: return call(`click ${refs[3]}`)
      case 6: return call(['evaluate', 'document.title'])
      default: return { content: `Replayed: ${results.at(-1)}` }
    }
  }
}

test.beforeEach(async () => {
  skillFile = ''
  site = createServer((req, res) => {
    res.setHeader('content-type', 'text/html')
    res.end(req.url === '/elsewhere' ? '<title>Elsewhere</title><p>Another page</p>' : SITE)
  })
  await new Promise<void>(resolve => site.listen(0, '127.0.0.1', resolve))
  siteUrl = `http://127.0.0.1:${(site.address() as AddressInfo).port}/`
})

test.afterEach(async () => {
  await llm?.close()
  await new Promise<void>(resolve => site.close(() => resolve()))
})

/** The built-in browser's page showing `url` (the pane's page is its own web contents). */
async function browserPage(running: { app: import('@playwright/test').ElectronApplication }, url: string): Promise<Page> {
  let found: Page | undefined
  await expect.poll(() => {
    found = running.app.windows().find(p => p.url() === url)
    return !!found
  }, { timeout: 15_000 }).toBe(true)
  return found!
}

test('records a workflow in the browser and the agent repeats it (CW-55)', async ({ launch, profile }) => {
  llm = await startFakeLlmServer({ reply: 'ok', respond: replayScript(join(profile.configDir, 'docs', 'browser-tools.md')) })
  const running = await launch()
  const { window } = running
  await setUpCustomEndpoint(window, llm.baseUrl)
  await sendMessage(window, 'hello')
  await expect(visible(window.getByText('ok', { exact: true }))).toBeVisible()

  // Open the browser beside the chat and go to the site
  await window.getByRole('button', { name: 'Browser', exact: true }).click()
  await expect(window.getByRole('button', { name: 'Record workflow' })).toBeEnabled()
  const instanceId = await window.evaluate(async () => {
    const list: Array<{ id: string }> = await (globalThis as any).electronAPI.browserPane.list()
    return list[0]?.id ?? ''
  })
  // As if typed in the address bar (retried while the pane's first page is still loading)
  await expect.poll(() => window.evaluate(async ([id, url]) => {
    try { await (globalThis as any).electronAPI.browserPane.navigate(id, url); return true } catch { return false }
  }, [instanceId, siteUrl] as const), { timeout: 15_000 }).toBe(true)
  const page = await browserPage(running, siteUrl)

  // Something is already written in the message box when the recording begins
  const messageBox = window.locator('[contenteditable="true"]:visible').last()
  await messageBox.fill('Please repeat this:')

  // Record: the user does the task by hand
  await window.getByRole('button', { name: 'Record workflow' }).click()
  await expect(window.getByRole('status', { name: 'Recording a workflow' })).toContainText('Steps: 1')
  await page.getByLabel('Order number').click()
  await page.keyboard.type('A-1001')
  await page.getByLabel('Colour').selectOption('Blue')
  await page.getByLabel('Gift wrap').check()
  await page.getByLabel('Password').click()
  await page.keyboard.type('hunter2-secret')
  await page.getByRole('button', { name: 'Look up' }).click()
  await expect.poll(() => page.title()).toBe('Order A-1001 Blue gift found')
  await expect(window.getByRole('status', { name: 'Recording a workflow' })).toContainText('Steps: 6')
  await window.getByRole('button', { name: 'Stop', exact: true }).click()

  // Save: the steps read back as the user did them
  const dialog = window.getByRole('dialog')
  await expect(dialog.getByText('Save the workflow')).toBeVisible()
  const steps = dialog.getByRole('list', { name: 'Recorded steps' }).getByRole('listitem')
  await expect(steps).toHaveText([
    `1.Go to ${siteUrl}`,
    '2.Type "A-1001" in the text box "Order number"',
    '3.Choose "Blue" in the list "Colour"',
    '4.Tick the checkbox "Gift wrap"',
    /^5\.Enter the password or code in the password field "Password"\. It was not recorded/,
    '6.Click the button "Look up"',
  ])
  await dialog.getByRole('textbox').first().fill('Look up an order')
  await dialog.getByPlaceholder('For example: check the status of my latest order').fill('Find an order by its number')
  await dialog.getByRole('button', { name: 'Save' }).click()
  await expect(dialog.getByText('Workflow saved')).toBeVisible()
  await dialog.getByRole('button', { name: 'Use in chat' }).click()
  await expect(dialog).toBeHidden()
  // Below what was typed before, which stays (#1121)
  await expect(messageBox).toContainText(/Please repeat this.*Look up an order/s)

  // Start the page over, then the agent repeats the workflow
  await window.evaluate(async ([id, url]) => { await (globalThis as any).electronAPI.browserPane.navigate(id, url) }, [instanceId, `${siteUrl}elsewhere`] as const)
  await expect.poll(() => page.title()).toBe('Elsewhere')
  await window.getByRole('button', { name: /^Permissions:/ }).click()
  await window.getByRole('option', { name: /^Bypass permissions(?![a-z])/ }).click()
  await window.getByRole('button', { name: 'Send message' }).click()
  await expect(visible(window.getByText('Replayed:', { exact: false }))).toContainText('Order A-1001 Blue gift found', { timeout: 90_000 })

  // The saved skill has the steps, never the password
  expect(skillFile).toContain(join('skills', 'look-up-an-order', 'SKILL.md'))
  const saved = readFileSync(skillFile, 'utf8')
  expect(saved).toContain('name: "Look up an order"')
  expect(saved).toContain('description: "Find an order by its number"')
  expect(saved).not.toContain('hunter2')
  expect(running.pageErrors).toEqual([])
})

test('Record works after the tab it pointed at was closed while the pane was shut (QA 2026-11-10 item 10)', async ({ launch }) => {
  llm = await startFakeLlmServer({ reply: 'ok' })
  const running = await launch()
  const { window } = running
  await setUpCustomEndpoint(window, llm.baseUrl)
  await sendMessage(window, 'hello')
  await expect(visible(window.getByText('ok', { exact: true }))).toBeVisible()

  const browserButton = window.getByRole('button', { name: 'Browser', exact: true })
  await browserButton.click()
  await expect(window.getByRole('button', { name: 'Record workflow' })).toBeEnabled()
  const first = await window.evaluate(async () => {
    const list: Array<{ id: string }> = await (globalThis as any).electronAPI.browserPane.list()
    return list[0]?.id ?? ''
  })
  expect(first).not.toBe('')

  // The pane is shut, and meanwhile its tab's browser goes away (the agent closed it)
  await window.getByRole('button', { name: 'Close Browser panel', exact: true }).click()
  await expect(window.getByRole('button', { name: 'Record workflow' })).toHaveCount(0)
  await window.evaluate(async (id) => { await (globalThis as any).electronAPI.browserPane.destroy(id) }, first)

  // Reopened, Record starts on a live tab instead of doing nothing
  await browserButton.click()
  await window.getByRole('button', { name: 'Record workflow' }).click()
  await expect(window.getByRole('status', { name: 'Recording a workflow' })).toBeVisible()
  const recordingOn = await window.evaluate(async () => (await (globalThis as any).electronAPI.browserWorkflow.status()).instanceId)
  expect(recordingOn).not.toBe(first)
  await window.getByRole('button', { name: 'Stop', exact: true }).click()
  expect(running.pageErrors).toEqual([])
})

test('a recording started on a new tab leaves out the app\'s own empty page (QA 2026-11-10 item 18)', async ({ launch }) => {
  llm = await startFakeLlmServer({ reply: 'ok' })
  const running = await launch()
  const { window } = running
  await setUpCustomEndpoint(window, llm.baseUrl)
  await sendMessage(window, 'hello')
  await expect(visible(window.getByText('ok', { exact: true }))).toBeVisible()

  // A fresh tab shows the app's empty page; Record starts there
  await window.getByRole('button', { name: 'Browser', exact: true }).click()
  await expect(window.getByRole('button', { name: 'Record workflow' })).toBeEnabled()
  const instanceId = await window.evaluate(async () => {
    const list: Array<{ id: string }> = await (globalThis as any).electronAPI.browserPane.list()
    return list[0]?.id ?? ''
  })
  await expect.poll(() => running.app.evaluate(({ webContents }) =>
    webContents.getAllWebContents().some(contents => contents.getURL().includes('browser-empty-state.html'))), { timeout: 15_000 }).toBe(true)
  await window.getByRole('button', { name: 'Record workflow' }).click()
  await expect(window.getByRole('status', { name: 'Recording a workflow' })).toContainText('Steps: 0')

  // Then the user goes to the site and does something there
  await expect.poll(() => window.evaluate(async ([id, url]) => {
    try { await (globalThis as any).electronAPI.browserPane.navigate(id, url); return true } catch { return false }
  }, [instanceId, siteUrl] as const), { timeout: 15_000 }).toBe(true)
  const page = await browserPage(running, siteUrl)
  await page.getByLabel('Gift wrap').check()
  await expect(window.getByRole('status', { name: 'Recording a workflow' })).toContainText('Steps: 2')
  await window.getByRole('button', { name: 'Stop', exact: true }).click()

  const steps = window.getByRole('dialog').getByRole('list', { name: 'Recorded steps' }).getByRole('listitem')
  await expect(steps).toHaveText([
    `1.Go to ${siteUrl}`,
    '2.Tick the checkbox "Gift wrap"',
  ])
  expect(running.pageErrors).toEqual([])
})
