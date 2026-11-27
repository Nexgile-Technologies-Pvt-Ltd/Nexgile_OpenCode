/**
 * A resolved thread takes the person's words, as Claude's project threads do: writing to it in its
 * pane reopens it, whoever resolved it, and it carries on in the same chat with what it said before.
 *
 * - Resolved by itself (it finished with nothing to review): the pane's chat box sends, the thread
 *   is Working again in the same chat, and once it reports with nothing left it is resolved by
 *   itself again.
 * - Resolved by the person with Resolve: the same, and a send the app refuses puts the words back
 *   in the box instead of losing them.
 * - With a setup command that takes a moment: two messages written one after the other, while its
 *   worktree comes back and is set up again, reach the thread after the setup, in that order.
 * - live (needs DEEPSEEK_API_KEY): a real thread, once resolved, answers a follow-up that only makes
 *   sense with its earlier answer.
 *
 * The fake model plays the coordinator (start_thread) and the threads (report_to_project).
 */
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ElectronApplication, Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { allMessagesText, lastMessageRole, lastUserText, offeredToolName, startFakeLlmServer, type FakeLlmServer, type FakeTurn } from './support/fake-llm-server'
import { completeOnboardingWithFakeLlm } from './support/setup'
import { startLive } from './support/live-model'

let llm: FakeLlmServer

function coordinator(body: any, startThread: string): FakeTurn {
  if (lastMessageRole(body) !== 'user') return { content: 'NO_REPLY' }
  const text = lastUserText(body)
  const at = text.lastIndexOf('<event source="person"')
  const said = at >= 0 ? text.slice(at) : ''
  // A thread that only reads: nothing to review once it reports, so it is resolved by itself
  if (said.includes('Review the README, please')) {
    return { toolCalls: [{ name: startThread, arguments: { title: 'Review the README', task: 'Say what README.md is about.', mode: 'reviewer' } }] }
  }
  // A Code thread that changes nothing: the app flags it and it stays open for the person
  if (said.includes('Tidy the README, please')) {
    return { toolCalls: [{ name: startThread, arguments: { title: 'Tidy the README', task: 'Tidy README.md.' } }] }
  }
  return { content: 'NO_REPLY' }
}

/** How many setup runs had finished when the thread got each follow-up (the setup test's marker file). */
let setupMarker: string | undefined
const setupRunsAt: Record<string, number> = {}

function thread(body: any, report: string): FakeTurn {
  const text = lastUserText(body)
  for (const words of ['Check the tests too.', 'And the changelog.']) {
    if (setupMarker && text.includes(words) && !(words in setupRunsAt)) {
      setupRunsAt[words] = existsSync(setupMarker) ? readFileSync(setupMarker, 'utf8').split('\n').filter(Boolean).length : 0
    }
  }
  if (lastMessageRole(body) === 'tool') return { content: 'Reported.' }
  // The second message (steered into the first's turn, or its own turn after it) is answered last
  if (text.includes('And the changelog.')) {
    return { toolCalls: [{ name: report, arguments: { outcome: 'finished', summary: 'The tests pass and the changelog is up to date.', did: 'Read both.' } }] }
  }
  if (text.includes('Check the tests too.')) {
    // Slow enough for the second message to come in while it works
    return { toolCalls: [{ name: report, arguments: { outcome: 'finished', summary: 'The tests pass.', did: 'Read the tests.' } }], delayMs: 4_000 }
  }
  if (text.includes('Also check the licence')) {
    // Slow enough to see it Working again
    return { toolCalls: [{ name: report, arguments: { outcome: 'finished', summary: 'The licence is MIT.', did: 'Read LICENSE.' } }], delayMs: 3_000 }
  }
  if (text.includes('Then the title')) {
    return { toolCalls: [{ name: report, arguments: { outcome: 'finished', summary: 'The title is fine.', did: 'Read the title.' } }], delayMs: 2_000 }
  }
  if (text.includes('Tidy README.md')) return { toolCalls: [{ name: report, arguments: { outcome: 'finished', summary: 'Nothing to tidy.', did: 'Read it.' } }] }
  return { toolCalls: [{ name: report, arguments: { outcome: 'finished', summary: 'It is about a small shop.', did: 'Read README.md.' } }] }
}

test.beforeEach(async () => {
  llm = await startFakeLlmServer({
    reply: 'ok',
    respond: (body) => {
      const startThread = offeredToolName(body, /start_thread$/)
      if (startThread) return coordinator(body, startThread)
      const report = offeredToolName(body, /report_to_project$/)
      if (report) return thread(body, report)
      return undefined
    },
  })
})

test.afterEach(async () => {
  await llm.close()
})

/** With E2E_SCREENSHOT_DIR set: the window in the light theme and in the dark one, back to light after. */
async function screenshot(app: ElectronApplication, window: Page, name: string): Promise<void> {
  const dir = process.env.E2E_SCREENSHOT_DIR
  if (!dir) return
  for (const theme of ['light', 'dark'] as const) {
    await app.evaluate(({ nativeTheme }, theme) => { nativeTheme.themeSource = theme }, theme)
    await window.waitForTimeout(300)
    await window.screenshot({ path: join(dir, `${name}-${theme}.png`) })
  }
  await app.evaluate(({ nativeTheme }) => { nativeTheme.themeSource = 'light' })
}

/** A git folder with one commit, so each thread works in its own worktree. */
function repo(home: string, name: string, readme: string): string {
  const folder = join(home, 'code', name)
  mkdirSync(folder, { recursive: true })
  execFileSync('git', ['init', '-q', folder])
  writeFileSync(join(folder, 'README.md'), readme)
  for (const args of [['config', 'user.email', 'dev@example.com'], ['config', 'user.name', 'Dev'], ['add', '.'], ['commit', '-qm', 'init']]) execFileSync('git', ['-C', folder, ...args])
  return folder
}

/** A workstream on `folder`, trusted, whose coordinator starts threads itself. "Resolve threads by themselves" stays on (its default). */
async function readyProject(app: ElectronApplication, window: Page, folder: string, slug: string): Promise<void> {
  await window.evaluate(() => (window as unknown as { electronAPI: { threads: { setSettings(patch: object): Promise<unknown> } } })
    .electronAPI.threads.setSettings({ exploreOnFirstOpen: false }))
  await window.getByRole('button', { name: 'Workstreams', exact: true }).first().click()
  await window.getByRole('button', { name: 'New workstream' }).first().click()
  await app.evaluate(({ dialog }, filePaths) => {
    dialog.showOpenDialog = (async () => ({ canceled: false, filePaths })) as typeof dialog.showOpenDialog
  }, [folder])
  const dialog = window.getByRole('dialog')
  await dialog.getByRole('button', { name: /^Use an existing folder/ }).click()
  await dialog.getByRole('button', { name: 'Choose folder…' }).click()
  await dialog.getByRole('button', { name: 'Create', exact: true }).click()
  await expect(window.getByTestId('project-chat')).toBeVisible()
  await window.getByTestId('threads-untrusted-folder').getByRole('button', { name: 'Trust folder' }).click()
  await expect(window.getByTestId('threads-untrusted-folder')).toHaveCount(0)
  await window.evaluate(async (slug) => {
    const api = (window as any).electronAPI
    const workspaces = await api.getWorkspaces()
    await api.threads.updateProjectSettings(workspaces[0].id, slug, { startPolicy: 'start' })
  }, slug)
}

async function askCoordinator(window: Page, text: string): Promise<void> {
  const input = window.getByTestId('project-chat-input')
  await input.fill(text)
  await input.press('Enter')
  await expect(input).toHaveValue('')
}

function workspaceRoot(configDir: string, home: string): string {
  const config = JSON.parse(readFileSync(join(configDir, 'config.json'), 'utf-8'))
  const workspace = config.workspaces.find((w: any) => w.id === config.activeWorkspaceId) ?? config.workspaces[0]
  return String(workspace.rootPath).replace(/^~(?=$|[\\/])/, home)
}

const card = (window: Page, title: string) => window.locator('[data-chat-kind="thread-card"]').filter({ hasText: title })
const paneState = (window: Page) => window.getByTestId('thread-pane').locator('[data-thread-state]').first()

/** Types `text` in the pane's chat box and sends it. */
async function writeInPane(window: Page, text: string): Promise<void> {
  const pane = window.getByTestId('thread-pane')
  await pane.locator('[contenteditable="true"]').first().click()
  await window.keyboard.type(text)
  await pane.getByRole('button', { name: 'Send message' }).click()
}

test('a thread resolved by itself reopens when the person writes in its pane, carries on in the same chat, and resolves again', async ({ launch, profile }) => {
  test.setTimeout(240_000)
  const { app, window, pageErrors } = await launch()
  await completeOnboardingWithFakeLlm(window, llm)
  const folder = repo(profile.home, 'shop', '# shop\n\nA small online shop.\n')
  await readyProject(app, window, folder, 'shop')

  await askCoordinator(window, 'Review the README, please.')
  const review = card(window, 'Review the README')
  await expect(review.locator('[data-thread-state]')).toHaveAttribute('data-thread-state', 'resolved', { timeout: 60_000 })
  await expect(review.locator('[data-thread-state]')).toHaveText('Resolved by itself')
  const firstBriefs = llm.requests.filter(r => offeredToolName(r.body, /report_to_project$/) && allMessagesText(r.body).includes('Say what README.md is about.')).length
  expect(firstBriefs).toBeGreaterThan(0)

  // Its pane: the chat as it was, its box ready to write in
  await review.locator('[data-thread-state]').click()
  const pane = window.getByTestId('thread-pane')
  await expect(pane.getByRole('heading', { name: 'Review the README' })).toBeVisible()
  await expect(paneState(window)).toHaveText('Resolved by itself')
  await expect(pane.locator('[contenteditable="true"]').first()).toBeVisible()
  await screenshot(app, window, 'resolved-reopen-1-resolved-by-itself')

  // The person writes: it is open again and works on, with no Reopen first
  await writeInPane(window, 'Also check the licence.')
  await expect(paneState(window)).toHaveText('Working', { timeout: 15_000 })
  await expect(review.locator('[data-thread-state]')).toHaveText('Working')
  await expect(pane.getByText('Also check the licence.').first()).toBeVisible()
  await screenshot(app, window, 'resolved-reopen-2-working-again')

  // The same chat: the request for the new words still holds the thread's first task
  const followUp = () => llm.requests.find(r => offeredToolName(r.body, /report_to_project$/) && lastUserText(r.body).includes('Also check the licence.'))
  await expect.poll(() => !!followUp(), { message: 'the thread got the words', timeout: 15_000 }).toBe(true)
  expect(allMessagesText(followUp()!.body)).toContain('Say what README.md is about.')

  // It reports with nothing left again: resolved by itself again, its new report in the project chat
  await expect(paneState(window)).toHaveText('Resolved by itself', { timeout: 30_000 })
  await expect(window.getByTestId('project-chat')).toContainText('The licence is MIT.')
  await screenshot(app, window, 'resolved-reopen-3-resolved-again')
  expect(pageErrors).toEqual([])
})

test('a thread the person resolved reopens on their words; a send the app refuses keeps the words in the box', async ({ launch, profile }) => {
  test.setTimeout(240_000)
  const { app, window, pageErrors } = await launch()
  await completeOnboardingWithFakeLlm(window, llm)
  const folder = repo(profile.home, 'docs', '# docs\n\nNotes for the team.\n')
  await readyProject(app, window, folder, 'docs')

  await askCoordinator(window, 'Tidy the README, please.')
  const tidy = card(window, 'Tidy the README')
  // A Code thread that changed nothing stays open: the person looks
  await expect(tidy.locator('[data-thread-state]')).toHaveAttribute('data-thread-state', 'finished', { timeout: 60_000 })
  await tidy.locator('[data-thread-state]').click()
  const pane = window.getByTestId('thread-pane')
  await expect(pane.getByRole('heading', { name: 'Tidy the README' })).toBeVisible()
  await pane.getByTestId('thread-resolve').click()
  await expect(paneState(window)).toHaveText('Resolved')

  // The app refuses a send (here: its chat moved back to the folder meanwhile): the words stay
  const index = join(workspaceRoot(profile.configDir, profile.home), 'projects', 'docs', 'threads', 'threads.json')
  const edit = (change: (th: any) => void) => {
    const data = JSON.parse(readFileSync(index, 'utf8'))
    change(data.threads.find((th: any) => th.title === 'Tidy the README'))
    writeFileSync(index, JSON.stringify(data, null, 2))
  }
  edit(th => { th.movedToFolderAt = new Date().toISOString() })
  await writeInPane(window, 'Then the title.')
  await expect(window.getByText('Could not send the message.')).toBeVisible()
  await expect(window.getByText('This thread moved back to your folder as a chat. Write to it there.')).toBeVisible()
  const box = pane.locator('[contenteditable="true"]').first()
  await expect(box).toHaveText('Then the title.')
  await screenshot(app, window, 'resolved-reopen-4-refused-words-kept')

  // Back as it was: the same words, sent again, reopen it
  edit(th => { delete th.movedToFolderAt })
  await pane.getByRole('button', { name: 'Send message' }).click()
  await expect(paneState(window)).toHaveText('Working', { timeout: 15_000 })
  await expect(box).toHaveText('')
  await expect(paneState(window)).toHaveText('Finished', { timeout: 30_000 })
  await expect(window.getByTestId('project-chat')).toContainText('The title is fine.')
  const sent = llm.requests.filter(r => offeredToolName(r.body, /report_to_project$/) && lastUserText(r.body).includes('Then the title.'))
  expect(sent.length).toBeGreaterThan(0)
  expect(allMessagesText(sent[0]!.body)).toContain('Tidy README.md.')
  await screenshot(app, window, 'resolved-reopen-5-resolved-by-person-reopened')
  expect(pageErrors).toEqual([])
})

test('two messages written while its worktree is set up again reach the thread after the setup, in that order', async ({ launch, profile }) => {
  test.setTimeout(240_000)
  const { app, window, pageErrors } = await launch()
  await completeOnboardingWithFakeLlm(window, llm)
  const folder = repo(profile.home, 'cart', '# cart\n\nThe shop\'s cart.\n')
  await readyProject(app, window, folder, 'cart')
  // Each run of the setup command adds a line to the marker once it is done (a few seconds)
  setupMarker = join(profile.home, 'setup-runs.txt')
  const setupCommand = process.platform === 'win32'
    ? `ping -n 4 127.0.0.1 > nul && echo done >> "${setupMarker}"`
    : `sleep 3 && echo done >> '${setupMarker}'`
  await window.evaluate(async (setupCommand) => {
    const api = (window as any).electronAPI
    const workspaces = await api.getWorkspaces()
    await api.saveProjectEnvironment(workspaces[0].id, 'cart', { setupCommand })
  }, setupCommand)

  await askCoordinator(window, 'Review the README, please.')
  const review = card(window, 'Review the README')
  await expect(review.locator('[data-thread-state]')).toHaveAttribute('data-thread-state', 'resolved', { timeout: 90_000 })
  expect(readFileSync(setupMarker, 'utf8').split('\n').filter(Boolean)).toHaveLength(1)
  await review.locator('[data-thread-state]').click()
  const pane = window.getByTestId('thread-pane')
  await expect(paneState(window)).toHaveText('Resolved by itself')

  // Both at once, while its worktree comes back and the setup runs again
  await writeInPane(window, 'Check the tests too.')
  await writeInPane(window, 'And the changelog.')
  await expect(paneState(window)).toHaveText('Working', { timeout: 15_000 })
  await screenshot(app, window, 'resolved-reopen-6-two-messages-while-set-up')

  await expect.poll(() => Object.keys(setupRunsAt).length, { message: 'the thread got both messages', timeout: 60_000 }).toBe(2)
  // Neither reached it before the setup it came back with was done
  expect(setupRunsAt).toEqual({ 'Check the tests too.': 2, 'And the changelog.': 2 })
  // In the order written, in the same chat
  const last = llm.requests.filter(r => offeredToolName(r.body, /report_to_project$/) && allMessagesText(r.body).includes('And the changelog.')).at(-1)!
  const all = allMessagesText(last.body)
  expect(all.indexOf('Check the tests too.')).toBeGreaterThan(all.indexOf('Say what README.md is about.'))
  expect(all.indexOf('And the changelog.')).toBeGreaterThan(all.indexOf('Check the tests too.'))
  const bubbles = pane.getByText(/^(Check the tests too\.|And the changelog\.)$/)
  await expect(bubbles).toHaveCount(2)
  await expect(bubbles.nth(0)).toHaveText('Check the tests too.')
  await expect(bubbles.nth(1)).toHaveText('And the changelog.')

  await expect(paneState(window)).toHaveText('Resolved by itself', { timeout: 60_000 })
  await expect(window.getByTestId('project-chat')).toContainText('The tests pass and the changelog is up to date.')
  await screenshot(app, window, 'resolved-reopen-7-both-answered')
  setupMarker = undefined
  expect(pageErrors).toEqual([])
})

test('live: a resolved thread answers a follow-up that needs its earlier answer', async ({ launch, profile }) => {
  test.skip(!process.env.DEEPSEEK_API_KEY, 'needs DEEPSEEK_API_KEY')
  test.setTimeout(1_200_000)
  const out = process.env.E2E_SCREENSHOT_DIR
  const { app, window, pageErrors, proxy } = await startLive(launch)
  const folder = repo(profile.home, 'zoo', '# zoo\n\nThe shop\'s mascot is a heron named Pip. Pip is teal.\n')
  await readyProject(app, window, folder, 'zoo')

  await askCoordinator(window, 'Start one thread that reads README.md and tells me the mascot\'s name. It must not change any file.')
  const zoo = window.locator('[data-chat-kind="thread-card"]').first()
  await expect(zoo).toBeVisible({ timeout: 300_000 })
  const state = () => zoo.locator('[data-thread-state]').first().getAttribute('data-thread-state').catch(() => null)
  await expect.poll(async () => { const s = await state(); return !!s && !/^(working|queued)$/.test(s) }, { timeout: 600_000, intervals: [2000] }).toBe(true)

  await zoo.locator('[data-thread-state]').first().click()
  const pane = window.getByTestId('thread-pane')
  await expect(pane).toBeVisible()
  // Resolved by itself when it left nothing to review; else the person resolves it
  const resolvedBy = (await state()) === 'resolved' ? 'auto' : 'person'
  if (resolvedBy === 'person') {
    await pane.getByTestId('thread-resolve').click()
    await expect(paneState(window)).toHaveAttribute('data-thread-state', 'resolved')
  }
  const answersBefore = await pane.locator('.group\\/answer').count()

  // "it" only means Pip with the thread's earlier answer in mind
  const next = 'What colour is it? Answer in one short sentence.'
  await writeInPane(window, next)
  await expect.poll(() => proxy.requests.some(r => allMessagesText(r.body).includes(next)), { timeout: 120_000 }).toBe(true)
  await expect.poll(async () => { const s = await state(); return !!s && s !== 'resolved' }, { timeout: 60_000 }).toBe(true)
  await expect.poll(async () => { const s = await state(); return !!s && !/^(working|queued)$/.test(s) }, { timeout: 600_000, intervals: [2000] }).toBe(true)
  await expect.poll(async () => (await pane.locator('.group\\/answer').count()) > answersBefore, { timeout: 120_000 }).toBe(true)
  const reply = (await pane.locator('.group\\/answer').last().innerText()).slice(0, 800)
  const asked = proxy.requests.find(r => allMessagesText(r.body).includes(next))!
  const report = await zoo.innerText()
  if (out) {
    await window.screenshot({ path: join(out, 'resolved-reopen-live.png') })
    writeFileSync(join(out, 'resolved-reopen-live.json'), `${JSON.stringify({ resolvedBy, stateAfter: await state(), reply, cardText: report.slice(0, 1200), sameChat: allMessagesText(asked.body).includes('mascot') }, null, 2)}\n`)
  }
  // The same chat, so the model had the README question when it read "it"
  expect(allMessagesText(asked.body)).toContain('mascot')
  expect(`${reply} ${report}`.toLowerCase()).toContain('teal')
  expect(pageErrors).toEqual([])
})
