/**
 * THR-03 (issue #144): the project chat and its coordinator.
 *
 * - A question is answered in the chat without starting a thread.
 * - "Add a health endpoint" starts one thread whose card appears under the message.
 * - A new project's first open posts the first-look line when Threads: Explore on first open is
 *   on, and not when it is off.
 *
 * - The message box attaches files, mentions a file of the folder with `@`, and runs a command
 *   file of the folder from the `/` menu; the coordinator's wake carries all three.
 *
 * The coordinator is a hidden Coordinator-mode chat; the fake model answers its wake, and calls
 * `start_thread` for the piece of work.
 */
import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { basename, join, normalize } from 'node:path'
import { pathToFileURL } from 'node:url'
import type { ElectronApplication, Page } from '@playwright/test'
import type { ElectronAPI } from '@nexgile/app-ui/shared/types'
import { expect, test } from './support/fixtures'
import { lastMessageRole, lastUserText, offeredToolName, startFakeLlmServer, systemPromptText, type FakeLlmServer } from './support/fake-llm-server'
import { completeOnboardingWithFakeLlm } from './support/setup'
import { trustFolder } from './support/trust'
import { closeProjectPanel, openProjectPanel } from './support/project-page'

const ANSWER = 'It is a small shop: a bun server and a React front end.'
let llm: FakeLlmServer

/** The person's message the wake is for (the text after its last person event), if any. */
function wokenFor(body: any): string {
  const text = lastUserText(body)
  const at = text.lastIndexOf('<event source="person"')
  return at < 0 ? '' : text.slice(at)
}

test.beforeEach(async ({ profile }) => {
  llm = await startFakeLlmServer({
    reply: 'ok',
    respond: (body) => {
      if (systemPromptText(body).includes('You answer side questions the person asks about their project')) {
        return { content: 'See [the instructions](./README.md).' }
      }
      const startThread = offeredToolName(body, /start_thread$/)
      if (!startThread) return undefined // not the coordinator
      const event = wokenFor(body)
      if (event.includes('What does this project do?')) return { content: ANSWER, delayMs: 800 }
      if (event.includes('Show the calculator files')) {
        const folder = join(profile.home, 'code', 'calculator')
        const folderLink = process.platform === 'win32' ? folder : pathToFileURL(folder).href
        return { content: `[index.html](<${join(folder, 'index.html')}>) in [project folder](<${folderLink}>). [README.md](<${join(folder, 'README.md')}>). Run index.html. [Local endpoint](${llm.baseUrl}/models).` }
      }
      if (event.includes('Add a health endpoint')) {
        if (lastMessageRole(body) === 'user') {
          return { toolCalls: [{ name: startThread, arguments: { title: 'Add a health endpoint', task: 'Add GET /health that returns 200 with {"ok":true}, with a test.' } }] }
        }
        return { content: 'NO_REPLY' }
      }
      if (lastUserText(body).includes('kind="first_open"')) return { content: 'Looking around the folder now.' }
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

/** New project → Use an existing folder → Create; the app opens its chat (THR-02). */
async function createProjectWithFolder(app: ElectronApplication, window: Page, folder: string, name: string): Promise<void> {
  await window.getByRole('button', { name: 'Workstreams', exact: true }).first().click()
  await window.getByRole('button', { name: 'New workstream' }).first().click()
  const dialog = window.getByRole('dialog')
  await answerOpenDialog(app, [folder])
  await dialog.getByRole('button', { name: /^Use an existing folder/ }).click()
  await dialog.getByRole('button', { name: 'Choose folder…' }).click()
  await expect(dialog.getByPlaceholder('Workstream name')).toHaveValue(name)
  await dialog.getByRole('button', { name: 'Create', exact: true }).click()
  await expect(window.getByRole('heading', { name })).toBeVisible()
  await expect(window.getByTestId('project-chat')).toBeVisible()
}

async function setExploreOnFirstOpen(window: Page, on: boolean): Promise<void> {
  await window.evaluate(value => (window as unknown as { electronAPI: { threads: { setSettings(patch: object): Promise<unknown> } } })
    .electronAPI.threads.setSettings({ exploreOnFirstOpen: value }), on)
}

function repo(home: string, name: string): string {
  const dir = join(home, 'code', name)
  mkdirSync(dir, { recursive: true })
  execFileSync('git', ['init', '-q', dir])
  writeFileSync(join(dir, 'README.md'), `# ${name}\n`)
  return dir
}

test('the coordinator answers a question in the chat and starts a thread for a piece of work (THR-03)', async ({ launch, profile }) => {
  test.setTimeout(240_000)
  const { app, window, pageErrors } = await launch()
  await completeOnboardingWithFakeLlm(window, llm)
  // First look off here: this test is about messages.
  await setExploreOnFirstOpen(window, false)
  const folder = repo(profile.home, 'shop')
  await createProjectWithFolder(app, window, folder, 'shop')
  // Exercise direct starts explicitly; the default proposes threads for the person to start.
  await window.evaluate(async () => {
    const api = (window as unknown as { electronAPI: ElectronAPI }).electronAPI
    const [workspace] = await api.getWorkspaces()
    await api.threads.updateProjectSettings(workspace!.id, 'shop', { startPolicy: 'start' })
  })
  // Keep execution queued while this test checks routing and card placement.
  await expect(window.getByTestId('threads-untrusted-folder')).toBeVisible()
  await expect(window.locator('[data-chat-kind="first-look"]')).toHaveCount(0)

  const input = window.getByTestId('project-chat-input')
  const entries = window.getByTestId('project-chat-entries').locator('> li')

  // A question: answered in the chat, no thread.
  await input.fill('What does this project do?')
  await input.press('Enter')
  await expect(input).toHaveValue('')
  await expect(window.locator('[data-chat-kind="user"]')).toHaveText(/What does this project do\?/)
  await expect(window.getByTestId('project-chat-working')).toBeVisible()
  await screenshot(window, 'thr03-1-working')
  await expect(window.locator('[data-chat-kind="coordinator"]')).toContainText(ANSWER)
  await expect(window.getByTestId('project-chat-working')).toHaveCount(0)
  await expect(window.locator('[data-chat-kind="thread-card"]')).toHaveCount(0)
  await screenshot(window, 'thr03-2-answered')

  // A piece of work: one thread, its card right under the message.
  await input.fill('Add a health endpoint')
  await window.getByTestId('project-chat-send').click()
  const card = window.locator('[data-chat-kind="thread-card"]')
  await expect(card).toHaveCount(1)
  await expect(card).toContainText('Add a health endpoint')
  await expect(card.locator('[data-thread-state]')).toHaveText('Queued')
  await expect(window.getByTestId('project-chat-working')).toHaveCount(0)
  await expect(entries).toHaveCount(4)
  await expect(entries.nth(2)).toHaveAttribute('data-chat-kind', 'user')
  await expect(entries.nth(2)).toContainText('Add a health endpoint')
  await expect(entries.nth(3)).toHaveAttribute('data-chat-kind', 'thread-card')
  const messageId = await entries.nth(2).getAttribute('data-entry-id')
  await expect(entries.nth(3)).toHaveAttribute('data-reply-to', messageId!)
  // NO_REPLY: the card is the answer, nothing else is posted.
  await expect(window.locator('[data-chat-kind="coordinator"]')).toHaveCount(1)
  await screenshot(window, 'thr03-3-thread-card')

  await openProjectPanel(window, 'threads')
  await expect(window.getByTestId('threads-panel').locator('li[data-thread-id]')).toHaveCount(1)

  // The coordinator ran in its own Coordinator-mode chat, which does not show among the sessions
  // (the panel's Chats lists none; its New chat button is the only "New chat").
  await expect(window.getByText('shop · Coordinator')).toHaveCount(0)
  await expect(window.getByTestId('threads-panel-chats')).toHaveCount(0)
  await expect(window.getByText('New chat', { exact: true })).toHaveCount(1)
  const coordinatorRequests = llm.requests.filter(r => offeredToolName(r.body, /start_thread$/))
  expect(coordinatorRequests.length).toBeGreaterThanOrEqual(3)
  expect(lastUserText(coordinatorRequests[0]!.body)).toContain('<project>')
  expect(llm.requests.filter(r => offeredToolName(r.body, /start_thread$/) === undefined && Array.isArray(r.body?.tools) && r.body.tools.length > 0)).toEqual([])
  expect(pageErrors).toEqual([])
})

test('calculator file, folder and web links in a coordinator reply open from the chat', async ({ launch, profile }) => {
  const { app, window } = await launch()
  await completeOnboardingWithFakeLlm(window, llm)
  await setExploreOnFirstOpen(window, false)
  const folder = repo(profile.home, 'calculator')
  writeFileSync(join(folder, 'index.html'), '<title>Calculator</title>')
  writeFileSync(join(folder, 'README.md'), '# Calculator instructions')
  await trustFolder(window, folder)
  await createProjectWithFolder(app, window, folder, 'calculator')

  await app.evaluate(({ shell }) => {
    const opened: string[] = []
    ;(globalThis as { openedProjectLinks?: string[] }).openedProjectLinks = opened
    shell.openPath = async path => { opened.push(path); return '' }
    shell.openExternal = async url => { opened.push(url) }
  })
  const input = window.getByTestId('project-chat-input')
  await input.fill('Show the calculator files. See index.html and https://example.test/help')
  await input.press('Enter')
  const reply = window.locator('[data-chat-kind="coordinator"]').filter({ hasText: 'project folder' })
  const htmlLinks = reply.getByRole('link', { name: 'index.html', exact: true })
  const userMessage = window.locator('[data-chat-kind="user"]').last()
  const url = `${llm.baseUrl}/models`
  const webLink = reply.getByRole('link', { name: 'Local endpoint' })
  const browserTabs = window.getByRole('tablist', { name: 'Browser panel' })
  await webLink.click({ modifiers: ['ControlOrMeta'] })
  await expect.poll(() => app.evaluate(() => (globalThis as unknown as { openedProjectLinks: string[] }).openedProjectLinks)).toEqual([url])
  await expect(browserTabs).toBeHidden()
  await webLink.click()
  await expect(browserTabs).toBeVisible()
  await expect.poll(() => app.evaluate(({ BrowserWindow }, target) =>
    BrowserWindow.getAllWindows().filter(w => w.isVisible()).flatMap(w => w.getBrowserViews())
      .find(view => view.webContents.getURL() === target)?.getBounds().height ?? 0, url)).toBeGreaterThan(50)
  await window.getByRole('button', { name: 'Close Browser panel', exact: true }).click()
  await expect(browserTabs).toBeHidden()
  await userMessage.getByRole('link', { name: 'index.html' }).click()
  await window.getByRole('menuitem', { name: 'Open in browser' }).click()
  await userMessage.getByRole('link', { name: 'https://example.test/help' }).click({ modifiers: ['ControlOrMeta'] })
  await expect(htmlLinks).toHaveCount(2)
  for (const link of await htmlLinks.all()) {
    await link.click()
    await window.getByRole('menuitem', { name: 'Open in browser' }).click()
  }
  await reply.getByRole('link', { name: 'project folder' }).click()
  await window.getByRole('menu', { name: basename(folder) }).getByRole('menuitem', { name: 'Open in default app' }).click()
  await expect.poll(async () => {
    const opened = await app.evaluate(() => (globalThis as unknown as { openedProjectLinks: string[] }).openedProjectLinks)
    return opened.map(target => /^https?:\/\//.test(target) ? target : normalize(target))
  }).toEqual([url, join(folder, 'index.html'), 'https://example.test/help', join(folder, 'index.html'), join(folder, 'index.html'), folder])

  await reply.getByRole('link', { name: 'README.md' }).click()
  await window.getByRole('menuitem', { name: 'Preview here' }).click()
  await expect(window.getByRole('heading', { name: 'Calculator instructions' })).toBeVisible()
  await window.keyboard.press('Escape')
  await input.fill('/btw where are the instructions?')
  await input.press('Enter')
  await window.getByTestId('project-side-answer').getByRole('link', { name: 'the instructions' }).click()
  await window.getByRole('menuitem', { name: 'Preview here' }).click()
  await expect(window.getByRole('heading', { name: 'Calculator instructions' })).toBeVisible()
})

test('a new project takes a first look when Explore on first open is on, and not when it is off (THR-03)', async ({ launch, profile }) => {
  test.setTimeout(240_000)
  const { app, window, pageErrors } = await launch()
  await completeOnboardingWithFakeLlm(window, llm)

  // Opt in: the line, then the coordinator's answer. The coordinator reads only a trusted
  // folder, so the look waits for Trust folder (which opens the project again).
  await setExploreOnFirstOpen(window, true)
  const shop = repo(profile.home, 'shop')
  await createProjectWithFolder(app, window, shop, 'shop')
  await expect(window.locator('[data-chat-kind="first-look"]')).toHaveCount(0)
  await window.getByTestId('threads-untrusted-folder').getByRole('button', { name: 'Trust folder' }).click()
  const look = window.locator('[data-chat-kind="first-look"]')
  await expect(look).toHaveText(`Taking a first look at ${shop} to suggest how to set up this workstream. It uses your model provider, like any chat.`)
  await expect(window.locator('[data-chat-kind="coordinator"]')).toContainText('Looking around the folder now.')
  await expect(window.getByText('New chat', { exact: true })).toHaveCount(0)
  await screenshot(window, 'thr03-4-first-look')

  // Opened again: no second look.
  await openProjectPanel(window, 'threads')
  await closeProjectPanel(window)
  await expect(look).toHaveCount(1)

  // Off: no line, no coordinator turn.
  await setExploreOnFirstOpen(window, false)
  const wakes = llm.requests.filter(r => offeredToolName(r.body, /start_thread$/)).length
  await createProjectWithFolder(app, window, repo(profile.home, 'blog'), 'blog')
  await expect(window.getByTestId('project-chat')).toContainText('Write to the coordinator here.')
  await window.waitForTimeout(1500)
  await expect(window.locator('[data-chat-kind="first-look"]')).toHaveCount(0)
  expect(llm.requests.filter(r => offeredToolName(r.body, /start_thread$/)).length).toBe(wakes)
  await screenshot(window, 'thr03-5-no-first-look')
  expect(pageErrors).toEqual([])
})

test('the message box attaches files, mentions a file with @ and runs a / command file (THR-03)', async ({ launch, profile }) => {
  test.setTimeout(240_000)
  const { app, window, pageErrors } = await launch()
  await completeOnboardingWithFakeLlm(window, llm)
  await setExploreOnFirstOpen(window, false)
  const shop = repo(profile.home, 'shop')
  mkdirSync(join(shop, '.nexgile', 'commands'), { recursive: true })
  writeFileSync(join(shop, '.nexgile', 'commands', 'audit.md'), '---\ndescription: Audit a part of the app\nargument-hint: <part>\n---\nAudit $ARGUMENTS for missing input checks.\n')
  mkdirSync(join(shop, 'src'), { recursive: true })
  writeFileSync(join(shop, 'src', 'login-form.tsx'), 'export {}\n')
  const mock = join(profile.home, 'mock.png')
  writeFileSync(mock, 'not really a png')
  await trustFolder(window, shop)
  await createProjectWithFolder(app, window, shop, 'shop')

  const input = window.getByTestId('project-chat-input')
  // Attach files: a chip per file, which can be taken off again.
  await answerOpenDialog(app, [mock])
  await window.getByTestId('project-chat-attach').click()
  const chips = window.getByTestId('project-chat-files').locator('li')
  await expect(chips).toHaveCount(1)
  await expect(chips.first()).toHaveText('mock.png')
  await window.getByRole('button', { name: 'Remove mock.png' }).click()
  await expect(window.getByTestId('project-chat-files')).toHaveCount(0)
  await window.getByTestId('project-chat-attach').click()
  await expect(chips).toHaveCount(1)

  // / lists the folder's command files (after the chat's own commands whose names start with
  // what is typed: /au has none, so /audit is first and /pause, which only contains it, after);
  // Enter picks the first.
  await input.click()
  await input.pressSequentially('/au')
  const menu = window.getByTestId('project-chat-commands')
  await expect(menu.locator('[data-command]').first()).toHaveAttribute('data-command', 'audit')
  await expect(menu.locator('[data-command-kind="file"]')).toHaveCount(1)
  await expect(menu).toContainText('/audit')
  await expect(menu).toContainText('Audit a part of the app')
  await screenshot(window, 'thr03-6-commands')
  await input.press('Enter')
  await expect(input).toHaveValue('/audit ')
  await expect(menu).toHaveCount(0)

  // @ mentions a file of the folder.
  await input.pressSequentially('the @login')
  const mention = window.locator('[data-inline-menu]')
  await expect(mention).toContainText('login-form.tsx')
  await screenshot(window, 'thr03-7-mention')
  await input.press('Enter')
  await expect(input).toHaveValue('/audit the [file:src/login-form.tsx] ')

  await input.press('Enter')
  await expect(input).toHaveValue('')
  await expect(window.getByTestId('project-chat-files')).toHaveCount(0)
  const sent = window.locator('[data-chat-kind="user"]')
  await expect(sent).toContainText('/audit the [file:src/login-form.tsx]')
  await expect(sent.getByTestId('chat-message-command')).toHaveText('Ran /audit')
  await expect(sent.getByTestId('chat-message-files')).toHaveText('mock.png')
  await screenshot(window, 'thr03-8-sent')

  // The coordinator's wake carries the files and the command's text.
  await expect.poll(() => llm.requests.filter(r => wokenFor(r.body).includes('/audit the')).length).toBeGreaterThan(0)
  const wake = wokenFor(llm.requests.find(r => wokenFor(r.body).includes('/audit the'))!.body)
  expect(wake).toContain(`[Attached: ${mock}]`)
  expect(wake).toContain('[The person ran the /audit command. It reads:]')
  // The mention reaches the coordinator as the file's place in the folder.
  const mentioned = `[Mentioned file: login-form.tsx (at ${join(shop, 'src', 'login-form.tsx')})]`
  expect(wake).toContain(`/audit the ${mentioned}`)
  expect(wake).toContain(`Audit the ${mentioned} for missing input checks.`)
  expect(pageErrors).toEqual([])
})
