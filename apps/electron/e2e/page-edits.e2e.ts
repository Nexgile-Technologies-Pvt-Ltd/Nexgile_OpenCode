/**
 * SHW-5 (#2343): a page is changed by hand in the desktop's Browser panel. The person selects elements of a made-up shop, changes them in the panel beside
 * the page, takes one back and sends the list; it goes into the chat with a picture before and after, and the page is as the code draws it again. The
 * changes are then written into the shop as a developer writes them, and the agent's `check-edits` finds them on the page of the code.
 *
 * The cloud's test, with every kind of project, is apps/web/e2e/page-edits.e2e.ts.
 */
import { spawn, type ChildProcess } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer, type AddressInfo } from 'node:net'
import { dirname, join } from 'node:path'
import type { ElectronApplication } from '@playwright/test'
import { SHOP_CHANGES, shopFiles } from '../../../packages/browser-host/src/__tests__/shop-page.ts'
import { expect, test } from './support/fixtures'
import { sendMessage, setUpCustomEndpoint } from './support/custom-endpoint'
import { startScriptedLlmServer, type ScriptedLlmServer } from './support/scripted-llm-server'

const MODEL = 'fake-model'
let llm: ScriptedLlmServer | undefined
let shop: ChildProcess | undefined

test.afterEach(async () => {
  await llm?.close()
  shop?.kill()
  llm = undefined
  shop = undefined
})

const freePort = () => new Promise<number>((done) => {
  const server = createServer().listen(0, '127.0.0.1', () => {
    const { port } = server.address() as AddressInfo
    server.close(() => done(port))
  })
})

/** In the page of the panel: presses the middle of an element, as a mouse does. */
const pressInPage = (app: ElectronApplication, url: string, selector: string) => app.evaluate(async ({ webContents }, { url, selector }) => {
  const page = webContents.getAllWebContents().find(one => one.getType() === 'browserView' && one.getURL() === url)!
  const at = await page.executeJavaScript(`(() => { const box = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return { x: Math.round(box.left + box.width / 2), y: Math.round(box.top + box.height / 2) } })()`)
  page.focus()
  page.sendInputEvent({ type: 'mouseMove', ...at })
  await new Promise(done => setTimeout(done, 100))
  page.sendInputEvent({ type: 'mouseDown', ...at, button: 'left', clickCount: 1 })
  page.sendInputEvent({ type: 'mouseUp', ...at, button: 'left', clickCount: 1 })
}, { url, selector })

test('a page is changed by hand, sent to the chat, written into the code, and the agent finds it there (SHW-5)', async ({ launch, profile }) => {
  const folder = join(profile.configDir, 'made-up-shop')
  for (const [name, text] of Object.entries(shopFiles('css'))) {
    mkdirSync(dirname(join(folder, name)), { recursive: true })
    writeFileSync(join(folder, name), text)
  }
  const port = await freePort()
  shop = spawn('bun', ['server.ts'], { cwd: folder, env: { ...process.env, PORT: String(port) }, stdio: ['ignore', 'pipe', 'inherit'] })
  await new Promise(done => shop!.stdout!.once('data', done))
  const url = `http://127.0.0.1:${port}/basket`
  const [size, colour] = SHOP_CHANGES
  llm = await startScriptedLlmServer({
    model: MODEL,
    script: [
      { toolPattern: /^read$/i, arguments: { path: join(profile.configDir, 'docs', 'browser-tools.md') } },
      { toolPattern: /browser_tool$/, arguments: { command: ['navigate', url] } },
      { reply: 'The basket is open.' },
      {
        toolPattern: /browser_tool$/, arguments: { command: 'check-edits' },
        before: async () => {
          for (const [name, was, is] of [size!.code.css, colour!.code.css]) writeFileSync(join(folder, name), readFileSync(join(folder, name), 'utf8').replace(was, is))
        },
      },
    ],
    finalReply: 'Both changes are written.',
  })

  const { app, window, pageErrors } = await launch()
  await setUpCustomEndpoint(window, llm.baseUrl, MODEL)
  await sendMessage(window, 'Open the basket')
  await expect.poll(() => llm!.toolResult(1), { timeout: 90_000 }).toBeDefined()
  const select = window.getByRole('button', { name: 'Select an element to change it or to write about it' })
  if (!(await select.isVisible().catch(() => false))) await window.getByRole('button', { name: 'Browser', exact: true }).click()
  await expect(select).toBeVisible({ timeout: 30_000 })
  const inPage = (script: string) => app.evaluate(({ webContents }, { url, script }) => webContents.getAllWebContents().find(one => one.getType() === 'browserView' && one.getURL() === url)!.executeJavaScript(script), { url, script })
  const drawn = () => inPage(`[getComputedStyle(document.querySelector('h1')).fontSize, getComputedStyle(document.querySelector('button')).backgroundColor, document.querySelector('button').textContent]`)
  const editor = window.getByRole('complementary', { name: 'Change this element' })
  const card = window.getByRole('region', { name: 'Changes by hand' })
  const choose = async (what: string, name: string) => {
    await editor.locator(`[data-edit-field="${what}"]`).getByRole('button').click()
    await window.getByRole('option').filter({ hasText: name }).first().click()
  }

  await select.click()
  await pressInPage(app, url, 'h1')
  await expect(editor.getByRole('heading')).toHaveText('Heading “Your basket”', { timeout: 15_000 })
  await choose('font-size', 'text-title')
  await expect(card.getByRole('listitem')).toHaveCount(1)
  await select.click()
  await pressInPage(app, url, 'button')
  await expect(editor.getByRole('heading')).toHaveText('Button “Pay”', { timeout: 15_000 })
  await choose('background-color', 'brand')
  await editor.getByRole('textbox', { name: 'Words' }).fill('Pay now')
  await expect(card.getByRole('heading')).toHaveText('3 changes by hand')
  await expect.poll(drawn).toEqual(['24px', 'rgb(0, 137, 123)', 'Pay now'])
  await card.getByRole('button', { name: 'Take the last one back' }).click()
  await expect.poll(drawn).toEqual(['24px', 'rgb(0, 137, 123)', 'Pay'])

  // Sent: the page is as the code draws it, until the code is changed
  await card.getByRole('button', { name: 'Send to the chat' }).click()
  await expect(card).toHaveCount(0, { timeout: 30_000 })
  // The chat's title is the same sentence and can stand there before the agent has read the changes: the answer is a paragraph, and comes after the check
  await expect.poll(() => llm!.toolResult(3) ?? '', { timeout: 90_000 }).toContain('All 2 changes by hand are in the code')
  await expect(window.getByRole('paragraph').filter({ hasText: 'Both changes are written.' })).toBeVisible({ timeout: 30_000 })
  const asked = JSON.stringify(llm.chatRequests.findLast(request => request?.tools?.length > 0)?.messages.findLast((message: { role?: string }) => message.role === 'user'))
  expect(asked).toContain('`font-size: 21px → var(--text-title)` (now `text-title` of the design system')
  expect(asked).toContain('`background-color: #0d9488 → var(--brand)` (now `brand` of the design system')
  expect(asked).not.toContain('Pay now')
  await expect.poll(drawn).toEqual(['24px', 'rgb(0, 137, 123)', 'Pay'])
  expect(pageErrors).toEqual([])
})
