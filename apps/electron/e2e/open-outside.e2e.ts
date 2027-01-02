/**
 * What leaves the app for the rest of the computer (src/main/open-outside.ts), in the real app: a link of an answer, a
 * click in a previewed page and a file of the folder can all come from a stranger. The address of another program and
 * a file that is a program wait for a yes in the system's own window; some addresses are never opened; a page that is
 * previewed gets no right of the system. What the app would hand to the system is only written down here.
 */
import { chmodSync, mkdirSync, readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ElectronApplication } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { offeredToolName, startFakeLlmServer, toolResultTexts, type FakeLlmServer } from './support/fake-llm-server'
import { completeOnboardingWithFakeLlm, sendPrompt } from './support/setup'

/** Where the page leads on the first click, wherever that is, and then on the next ones. */
const PAGE = `<!doctype html><title>Shop</title><style>body{height:90vh}</style><h1 id="title">Shop</h1><p id="rights">?</p>
<script>
  const to = ['nexgtest-page://started?from=page', 'search-ms:query=a', 'mailto:shop@example.test']
  document.body.addEventListener('click', () => { top.location.href = to.shift() })
  Notification.requestPermission().then((is) => { document.getElementById('rights').textContent = is })
</script>`

let llm: FakeLlmServer | undefined
test.afterEach(async () => { await llm?.close() })

interface Outside { handed: string[]; asked: Array<{ message: string; detail: string; buttons: string[] }>; answer: number }
const outside = (app: ElectronApplication) => ({
  record: () => app.evaluate(({ dialog, shell }) => {
    const now: Outside = { handed: [], asked: [], answer: 1 }
    ;(globalThis as unknown as { outside: Outside }).outside = now
    shell.openExternal = async (url) => { now.handed.push(url) }
    shell.openPath = async (path) => { now.handed.push(path); return '' }
    shell.showItemInFolder = (path) => { now.handed.push(`shown ${path}`) }
    dialog.showMessageBox = (async (...of: unknown[]) => {
      const { message, detail, buttons } = of.at(-1) as Electron.MessageBoxOptions
      now.asked.push({ message, detail: detail ?? '', buttons: buttons ?? [] })
      return { response: now.answer, checkboxChecked: false }
    }) as typeof dialog.showMessageBox
  }),
  answer: (answer: number) => app.evaluate((_, answer) => { (globalThis as unknown as { outside: Outside }).outside.answer = answer }, answer),
  /** What was asked and handed over since the last look. */
  since: () => app.evaluate(() => { const now = (globalThis as unknown as { outside: Outside }).outside; return { asked: now.asked.splice(0), handed: now.handed.splice(0) } }),
})

test('a link, a previewed page and a file of the folder start no program without a yes', async ({ launch, profile }) => {
  test.setTimeout(240_000)
  mkdirSync(join(profile.home, 'project'), { recursive: true })
  const project = realpathSync(join(profile.home, 'project'))
  const program = join(project, 'guide.jar')
  writeFileSync(program, 'not really one')
  chmodSync(program, 0o755)
  const text = `See [the vault](nexgtest-chat://open?vault=shop), [the share](search-ms:query=a) and [the guide](${program}).`
  llm = await startFakeLlmServer({
    reply: 'A shop',
    respond: (body) => {
      const write = offeredToolName(body, /^write$/)
      if (!write) return undefined
      return toolResultTexts(body).length === 0 ? { toolCalls: [{ name: write, arguments: { path: 'site/index.html', content: PAGE } }] } : { text }
    },
  })
  const { app, window, pageErrors } = await launch()
  await completeOnboardingWithFakeLlm(window, llm)
  const workspaces = join(profile.configDir, 'workspaces')
  const config = join(workspaces, readdirSync(workspaces)[0]!, '.nexgile', 'config.json')
  const settings = JSON.parse(readFileSync(config, 'utf-8'))
  settings.defaults = { ...settings.defaults, workingDirectory: project }
  writeFileSync(config, JSON.stringify(settings, null, 2))
  await window.locator('[data-tutorial="new-chat-button"]').click()
  await window.getByRole('button', { name: 'Trust folder' }).click()
  await expect(window.getByRole('button', { name: 'Trust folder' })).toHaveCount(0)
  await window.getByRole('button', { name: /^Permissions:/ }).click()
  await window.getByRole('option', { name: /^Bypass permissions/ }).click()
  await expect(window.getByRole('button', { name: /^Permissions: Bypass permissions/ })).toBeVisible()
  const world = outside(app)
  await world.record()
  await sendPrompt(window, 'make a site')
  const link = (name: string) => window.getByRole('link', { name, exact: true }).last()
  await expect(link('the vault')).toBeVisible({ timeout: 40_000 })

  // A page of the web opens at once
  await window.evaluate(() => (globalThis as unknown as { electronAPI: { openUrl(url: string): Promise<void> } }).electronAPI.openUrl('https://example.test/shop'))
  await expect.poll(world.since, { timeout: 8_000 }).toEqual({ asked: [], handed: ['https://example.test/shop'] })

  // The address of another program: a no, then a yes
  await link('the vault').click()
  await expect.poll(world.since, { timeout: 8_000 }).toEqual({ asked: [{ message: 'Open this link in another program?', detail: expect.stringContaining('nexgtest-chat://open?vault=shop'), buttons: ['Open', 'Cancel'] }], handed: [] })
  await world.answer(0)
  await link('the vault').click()
  await expect.poll(async () => (await world.since()).handed, { timeout: 8_000 }).toEqual(['nexgtest-chat://open?vault=shop'])

  // One that is never opened says why, and nobody is asked
  await link('the share').click()
  await expect(window.getByText(/URL blocked \(search-ms:\)/).first()).toBeVisible()
  expect(await world.since()).toEqual({ asked: [], handed: [] })

  // A program that lies in the folder: shown in its folder, and started only with a yes
  const openGuide = async () => { await link('the guide').click(); await window.getByRole('menuitem', { name: /^Open in/ }).first().click() }
  await openGuide()
  await expect.poll(world.since, { timeout: 8_000 }).toEqual({ asked: [{ message: '“guide.jar” is a program', detail: expect.stringContaining(program), buttons: ['Show in folder', 'Start it', 'Cancel'] }], handed: [`shown ${program}`] })
  await world.answer(2)
  await openGuide()
  await expect.poll(async () => (await world.since()).asked.length, { timeout: 8_000 }).toBe(1)

  // A click anywhere in a previewed page: the page says where it leads, and the person whether it goes there
  await window.locator('[data-html-preview="site/index.html"]').click()
  const page = window.frameLocator('[data-testid="deliverable-frame"]')
  await expect(page.locator('#title')).toHaveText('Shop', { timeout: 30_000 })
  await expect(page.locator('#rights')).toHaveText('denied')
  await world.answer(1)
  await page.locator('#title').click()
  await expect.poll(world.since, { timeout: 8_000 }).toEqual({ asked: [{ message: 'Open this link in another program?', detail: expect.stringContaining('nexgtest-page://started?from=page'), buttons: ['Open', 'Cancel'] }], handed: [] })
  await page.locator('#title').click()
  await page.locator('#title').click()
  await expect.poll(world.since, { timeout: 8_000 }).toEqual({ asked: [], handed: ['mailto:shop@example.test'] })
  await expect(page.locator('#title')).toHaveText('Shop')
  expect(pageErrors).toEqual([])
})
