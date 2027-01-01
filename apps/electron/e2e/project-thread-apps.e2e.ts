/**
 * THR-14 (issue #155): a thread's app, screenshots and recordings.
 *
 * - Two threads' apps run at once on different ports: the Base port plus each thread's number.
 *   One thread starts its own with `run_app`; the person starts the other with **Run** on its card.
 *   Both answer, each with the PORT it was given, and the cards read "App running on port N".
 * - A thread that changed a page lists two screenshots in its report (a desktop and a phone one):
 *   the report card shows them as thumbnails, and the Library keeps copies under the thread.
 *
 * The fake model plays the coordinator (it starts both threads) and the threads: Home page changes
 * index.html, takes its two screenshots (copies of pictures the repository holds, as the browser
 * would save them), starts its app and reports; Cart page changes the server only and reports.
 */
import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { deflateSync } from 'node:zlib'
import type { ElectronApplication, Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { allMessagesText, lastMessageRole, lastUserText, offeredToolName, startFakeLlmServer, type FakeLlmServer, type FakeTurn } from './support/fake-llm-server'
import { completeOnboardingWithFakeLlm } from './support/setup'
import { closeProjectPanel, openProjectPanel, startThreadsWithoutAsking } from './support/project-page'

let llm: FakeLlmServer
const BASE_PORT = 43000 + Math.floor(Math.random() * 2000)
const RUN_COMMAND = `node -e "require('http').createServer((q,s)=>s.end('shop on '+process.env.PORT)).listen(+process.env.PORT,()=>console.log('Local: http://localhost:'+process.env.PORT+'/'))"`

/** A plain PNG of one color, `width` by `height`. */
function png(width: number, height: number, rgb: [number, number, number]): Buffer {
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    return c >>> 0
  })
  const crc = (buf: Buffer) => {
    let c = 0xffffffff
    for (const b of buf) c = crcTable[(c ^ b) & 0xff]! ^ (c >>> 8)
    return (c ^ 0xffffffff) >>> 0
  }
  const chunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4)
    len.writeUInt32BE(data.length)
    const body = Buffer.concat([Buffer.from(type, 'ascii'), data])
    const sum = Buffer.alloc(4)
    sum.writeUInt32BE(crc(body))
    return Buffer.concat([len, body, sum])
  }
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width, 0)
  header.writeUInt32BE(height, 4)
  header[8] = 8
  header[9] = 2
  const row = Buffer.concat([Buffer.from([0]), Buffer.alloc(width * 3).map((_, i) => rgb[i % 3]!)])
  const raw = Buffer.concat(Array.from({ length: height }, () => row))
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', header), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))])
}

function coordinator(body: any, startThread: string): FakeTurn | undefined {
  if (lastMessageRole(body) !== 'user') return { content: 'NO_REPLY' }
  const text = lastUserText(body)
  const at = text.lastIndexOf('<event source="person"')
  const event = at < 0 ? '' : text.slice(at)
  if (event.includes('Add a cart')) {
    return {
      toolCalls: [
        { name: startThread, arguments: { title: 'Home page', task: 'Show the cart on the home page.' } },
        { name: startThread, arguments: { title: 'Cart page', task: 'Add the cart endpoint to the server.' } },
      ],
    }
  }
  return { content: 'NO_REPLY' }
}

function thread(body: any, tools: { report: string; bash?: string; runApp?: string }): FakeTurn | undefined {
  const text = allMessagesText(body)
  const home = text.includes('"Home page"')
  if (!home && !text.includes('"Cart page"')) return undefined
  const done = ((body.messages ?? []) as any[]).filter(m => m.role === 'tool').length
  const last = lastMessageRole(body)
  if (home) {
    if (last === 'user' && done === 0 && tools.bash) {
      return { toolCalls: [{ name: tools.bash, arguments: { command: "printf '<h1>Shop</h1><a href=\"/cart\">Cart</a>\\n' > index.html && mkdir -p shots && cp fixtures/desktop.png shots/home-desktop.png && cp fixtures/phone.png shots/home-phone.png" } }] }
    }
    if (last === 'tool' && done === 1 && tools.runApp) return { toolCalls: [{ name: tools.runApp, arguments: {} }] }
    if (last === 'tool' && done === 2) {
      return {
        toolCalls: [{
          name: tools.report,
          arguments: { outcome: 'finished', summary: 'The home page links the cart.', did: 'Changed index.html, started the app, took a desktop and a phone screenshot.', screenshots: ['shots/home-desktop.png', 'shots/home-phone.png'] },
        }],
      }
    }
    return { content: 'Reported.' }
  }
  if (last === 'user' && done === 0 && tools.bash) return { toolCalls: [{ name: tools.bash, arguments: { command: "printf '// cart endpoint\\n' >> server.js" } }] }
  if (last === 'tool' && done === 1) return { toolCalls: [{ name: tools.report, arguments: { outcome: 'finished', summary: 'The server has a cart endpoint.', did: 'Changed server.js.' } }] }
  return { content: 'Reported.' }
}

test.beforeEach(async () => {
  llm = await startFakeLlmServer({
    reply: 'ok',
    // A thread runs in Auto mode, whose reviewer checks each command: allow the ones the thread was asked to run
    autoModeReview: 'allow',
    respond: (body) => {
      const startThread = offeredToolName(body, /start_thread$/)
      if (startThread) return coordinator(body, startThread)
      const report = offeredToolName(body, /report_to_project$/)
      if (report) return thread(body, { report, bash: offeredToolName(body, /^bash$/i), runApp: offeredToolName(body, /run_app$/) })
      return undefined
    },
  })
})

test.afterEach(async () => {
  await llm.close()
})

const answerOpenDialog = (app: ElectronApplication, paths: string[]) =>
  app.evaluate(({ dialog }, filePaths) => {
    dialog.showOpenDialog = (async () => ({ canceled: false, filePaths })) as typeof dialog.showOpenDialog
  }, paths)

async function screenshot(window: Page, name: string): Promise<void> {
  const dir = process.env.E2E_SCREENSHOT_DIR
  if (dir) await window.screenshot({ path: join(dir, `${name}.png`) })
}

const card = (window: Page, title: string) => window.locator('[data-chat-kind="thread-card"]').filter({ hasText: title })
const reportUnder = (window: Page, title: string) => card(window, title).locator('xpath=following-sibling::li[1]')

async function answer(port: number): Promise<string> {
  return (await fetch(`http://127.0.0.1:${port}/`)).text()
}

test("two threads' apps run at once on different ports, and a thread that changed a page lists two screenshots (THR-14)", async ({ launch, profile }) => {
  test.setTimeout(240_000)
  const { app, window, pageErrors } = await launch()
  await completeOnboardingWithFakeLlm(window, llm)
  await window.evaluate(async () => {
    const api = (window as unknown as { electronAPI: any }).electronAPI
    await api.threads.setSettings({ enabled: true, exploreOnFirstOpen: false, maxAtOnce: 3 })
    const [workspace] = await api.getWorkspaces()
    await api.updateWorkspaceSetting(workspace.id, 'permissionMode', 'allow-all')
  })

  // A git repository with a page, a server and the two pictures the thread's browser "saves".
  const folder = join(profile.home, 'code', 'shop')
  mkdirSync(join(folder, 'fixtures'), { recursive: true })
  writeFileSync(join(folder, 'index.html'), '<h1>Shop</h1>\n')
  writeFileSync(join(folder, 'server.js'), '// the server\n')
  writeFileSync(join(folder, 'fixtures', 'desktop.png'), png(320, 200, [40, 110, 200]))
  writeFileSync(join(folder, 'fixtures', 'phone.png'), png(120, 220, [220, 120, 40]))
  const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', ...args], { cwd: folder })
  git('init', '-q', '-b', 'main')
  git('add', '.')
  git('commit', '-q', '-m', 'Shop')

  await window.getByRole('button', { name: 'Workstreams', exact: true }).first().click()
  await window.getByRole('button', { name: 'New workstream' }).first().click()
  const dialog = window.getByRole('dialog')
  await answerOpenDialog(app, [folder])
  await dialog.getByRole('button', { name: /^Use an existing folder/ }).click()
  await dialog.getByRole('button', { name: 'Choose folder…' }).click()
  await dialog.getByRole('button', { name: 'Create', exact: true }).click()
  await expect(window.getByTestId('project-chat')).toBeVisible()
  await window.getByTestId('threads-untrusted-folder').getByRole('button', { name: 'Trust folder' }).click()
  await startThreadsWithoutAsking(window)
  // Project settings > Environment: the run command and the Base port.
  await window.evaluate(async ({ command, port }) => {
    const api = (window as unknown as { electronAPI: any }).electronAPI
    const [workspace] = await api.getWorkspaces()
    const saved = await api.saveProjectEnvironment(workspace.id, 'shop', { variables: [], runCommand: command, basePort: port })
    if (saved.environment?.runCommand !== command || saved.environment?.basePort !== port) throw new Error('The environment was not saved')
  }, { command: RUN_COMMAND, port: BASE_PORT })

  const input = window.getByTestId('project-chat-input')
  await input.fill('Add a cart to the shop, please.')
  await input.press('Enter')
  await expect(reportUnder(window, 'Home page')).toHaveAttribute('data-outcome', 'finished', { timeout: 90_000 })
  await expect(reportUnder(window, 'Cart page')).toHaveAttribute('data-outcome', 'finished', { timeout: 90_000 })

  // ── The thread started its own app with run_app, on the Base port (it is the first thread) ──
  const homeApp = card(window, 'Home page').getByTestId('thread-app')
  await expect(homeApp.getByTestId('thread-app-running')).toHaveText(`App running on port ${BASE_PORT}`, { timeout: 30_000 })
  // ── The person starts the other thread's app with Run: the next port ──
  const cartApp = card(window, 'Cart page').getByTestId('thread-app')
  await cartApp.getByTestId('thread-app-run').click()
  await expect(cartApp.getByTestId('thread-app-running')).toHaveText(`App running on port ${BASE_PORT + 1}`, { timeout: 30_000 })
  // Both run at once, each answering on the port it was given as PORT.
  // Only the cloud has addresses for others (SHW-2): this computer offers none
  await expect(window.locator('[data-share]')).toHaveCount(0)
  await expect.poll(() => answer(BASE_PORT).catch(() => ''), { timeout: 30_000 }).toBe(`shop on ${BASE_PORT}`)
  await expect.poll(() => answer(BASE_PORT + 1).catch(() => ''), { timeout: 30_000 }).toBe(`shop on ${BASE_PORT + 1}`)
  await cartApp.getByTestId('thread-app-output-toggle').click()
  await expect(cartApp.getByTestId('thread-app-output')).toContainText(`Local: http://localhost:${BASE_PORT + 1}/`)

  // ── The thread that changed a page lists two screenshots: thumbnails on its report card ──
  const shots = reportUnder(window, 'Home page').getByTestId('thread-report-screenshot')
  await expect(shots).toHaveCount(2)
  await expect(reportUnder(window, 'Home page').getByTestId('thread-report-screenshots')).toContainText('2 screenshots')
  await expect.poll(() => shots.first().locator('img').evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0), { timeout: 15_000 }).toBe(true)
  await expect.poll(() => shots.nth(1).locator('img').evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0), { timeout: 15_000 }).toBe(true)
  // They are the Library's copies, so they stay once the worktree goes.
  const paths = await shots.evaluateAll(els => els.map(el => el.getAttribute('data-path') ?? ''))
  expect(paths.map(p => p.split(/[\\/]/).pop())).toEqual(['home-desktop.png', 'home-phone.png'])
  expect(paths.every(p => p.includes(join('projects', 'shop', 'assets')))).toBe(true)
  // The thread whose change no page shows was not asked for any.
  await expect(reportUnder(window, 'Cart page').getByTestId('thread-report-screenshots')).toHaveCount(0)
  await card(window, 'Home page').scrollIntoViewIfNeeded()
  await screenshot(window, 'thr14-1-two-apps-and-screenshots')

  // The Library panel lists what threads delivered
  await openProjectPanel(window, 'library')
  const library = window.getByTestId('project-library')
  await expect(library.locator('[data-library-name="home-desktop.png"]').getByTestId('library-from-thread')).toHaveText('From thread Home page')
  await expect(library.locator('[data-library-name="home-phone.png"]').getByTestId('library-from-thread')).toHaveText('From thread Home page')
  await screenshot(window, 'thr14-2-library')

  // ── Stop stops that app only ──
  await closeProjectPanel(window)
  await card(window, 'Home page').getByTestId('thread-app-stop').click()
  await expect(card(window, 'Home page').getByTestId('thread-app-run')).toBeVisible({ timeout: 15_000 })
  await expect.poll(() => answer(BASE_PORT).then(() => 'answers', () => 'stopped'), { timeout: 15_000 }).toBe('stopped')
  expect(await answer(BASE_PORT + 1)).toBe(`shop on ${BASE_PORT + 1}`)
  await card(window, 'Cart page').getByTestId('thread-app-stop').click()
  await expect(card(window, 'Cart page').getByTestId('thread-app-run')).toBeVisible({ timeout: 15_000 })
  expect(pageErrors).toEqual([])
})
