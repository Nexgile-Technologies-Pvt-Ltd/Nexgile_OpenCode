/**
 * THR-20 (issue #161): scheduled tasks of a project that runs threads.
 *
 * - "Every weekday at 9, check the dependency audit" in the project chat makes a task (the
 *   coordinator's `schedule_task`), which the Scheduled tasks tab shows in words with its next run.
 * - Run now starts a thread at once and leaves the next run where it was.
 * - The task's wake link, opened the way the OS hands a link to a running app, starts a run, and
 *   History says "started by a script's wake link"; the script's text reaches the thread as data.
 *
 * - Edit: each run continues one thread, and a GitHub event trigger with a filter; the next run goes
 *   to the task's thread, which finds nothing new: History says "Nothing new".
 * - A thread's own wake link (its More actions) wakes it with the script's text.
 *
 * The fake model plays the coordinator (it calls schedule_task) and each run's thread (it calls
 * report_to_project).
 */
import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ElectronApplication, Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { lastMessageRole, lastUserText, offeredToolName, startFakeLlmServer, type FakeLlmServer, type FakeTurn } from './support/fake-llm-server'
import { completeOnboardingWithFakeLlm } from './support/setup'
import { openProjectPanel } from './support/project-page'

const TASK = 'Dependency audit'
const INSTRUCTIONS = 'Check the dependency audit and list what needs updating.'
const SCRIPT_TEXT = 'Deploy 42 finished'
let llm: FakeLlmServer

function wokenFor(body: any): string {
  const text = lastUserText(body)
  const at = text.lastIndexOf('<event source="person"')
  return at < 0 ? '' : text.slice(at)
}

function coordinator(body: any, scheduleTask: string): FakeTurn | undefined {
  if (lastMessageRole(body) === 'tool') return { content: `Scheduled “${TASK}”: every weekday at 09:00.` }
  if (lastMessageRole(body) !== 'user') return { content: 'NO_REPLY' }
  const event = wokenFor(body)
  if (event.includes('Every weekday at 9')) {
    return { toolCalls: [{ name: scheduleTask, arguments: { action: 'create', name: TASK, instructions: INSTRUCTIONS, schedule: 'weekdays', time: '09:00' } }] }
  }
  return { content: 'NO_REPLY' }
}

function thread(body: any, report: string): FakeTurn | undefined {
  const woken = lastUserText(body).includes('Thread ping 7')
  if (!woken && !lastUserText(body).includes(INSTRUCTIONS) && lastMessageRole(body) !== 'tool') return undefined
  if (lastMessageRole(body) === 'tool') return { content: 'Reported.' }
  // A continued run (THR-20) finds nothing new.
  if (lastUserText(body).includes('runs again in this thread')) {
    return { toolCalls: [{ name: report, arguments: { outcome: 'finished', summary: 'Nothing new since the last run.', did: 'Ran the audit again.', nothing_new: true } }] }
  }
  return { toolCalls: [{ name: report, arguments: { outcome: 'finished', summary: 'Two packages need updating.', did: 'Ran the audit.' } }] }
}

test.beforeEach(async () => {
  llm = await startFakeLlmServer({
    reply: 'ok',
    respond: (body) => {
      const scheduleTask = offeredToolName(body, /schedule_task$/)
      if (scheduleTask) return coordinator(body, scheduleTask)
      const report = offeredToolName(body, /report_to_project$/)
      if (report) return thread(body, report)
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

/** A link handed to the running app the way the OS does it. */
async function openLink(app: ElectronApplication, link: string): Promise<void> {
  await app.evaluate(({ app: electronApp }, link) => {
    if (process.platform === 'darwin') {
      electronApp.emit('open-url', { preventDefault: () => {} }, link)
    } else {
      electronApp.emit('second-instance', { preventDefault: () => {} }, [process.execPath, link], process.cwd(), {})
    }
  }, link)
}

interface ScheduleEntry { id: string; name?: string; cron?: string; projectId?: string; runMode?: string; githubTrigger?: unknown }

function workspaceRoot(configDir: string): string {
  const config = JSON.parse(readFileSync(join(configDir, 'config.json'), 'utf-8')) as { workspaces: Array<{ rootPath: string }> }
  return config.workspaces[0]!.rootPath
}

function readSchedules(configDir: string): ScheduleEntry[] {
  try {
    const automations = JSON.parse(readFileSync(join(workspaceRoot(configDir), 'automations.json'), 'utf-8')) as { automations?: { SchedulerTick?: ScheduleEntry[] } }
    return automations.automations?.SchedulerTick ?? []
  } catch {
    return []
  }
}

async function send(window: Page, text: string): Promise<void> {
  const input = window.getByTestId('project-chat-input')
  await input.fill(text)
  await input.press('Enter')
  await expect(input).toHaveValue('')
}

test('a scheduled task made in the project chat runs as threads: Run now and a wake link (THR-20)', async ({ launch, profile }) => {
  test.setTimeout(240_000)
  const { app, window, pageErrors } = await launch()
  await completeOnboardingWithFakeLlm(window, llm)
  await window.evaluate(() => (window as unknown as { electronAPI: { threads: { setSettings(patch: object): Promise<unknown> } } })
    .electronAPI.threads.setSettings({ exploreOnFirstOpen: false }))

  const folder = join(profile.home, 'code', 'shop')
  mkdirSync(folder, { recursive: true })
  execFileSync('git', ['init', '-q', folder])
  writeFileSync(join(folder, 'README.md'), '# shop\n')
  await window.getByRole('button', { name: 'Workstreams', exact: true }).first().click()
  await window.getByRole('button', { name: 'New workstream' }).first().click()
  await answerOpenDialog(app, [folder])
  await window.getByRole('dialog').getByRole('button', { name: /^Use an existing folder/ }).click()
  await window.getByRole('dialog').getByRole('button', { name: 'Choose folder…' }).click()
  await window.getByRole('dialog').getByRole('button', { name: 'Create', exact: true }).click()
  await expect(window.getByTestId('project-chat')).toBeVisible()
  await window.getByTestId('threads-untrusted-folder').getByRole('button', { name: 'Trust folder' }).click()
  await expect(window.getByTestId('threads-untrusted-folder')).toHaveCount(0)

  // 1. Made from the project chat, shown on the tab in words with its next run.
  await send(window, 'Every weekday at 9, check the dependency audit.')
  await expect(window.getByTestId('project-chat').getByText(`Scheduled “${TASK}”`)).toBeVisible({ timeout: 30_000 })
  await expect.poll(() => readSchedules(profile.configDir).map(s => s.cron)).toEqual(['0 9 * * 1-5'])
  const saved = readSchedules(profile.configDir)[0]!
  expect(saved.name).toBe(TASK)
  await screenshot(window, 'thr20-1-chat')

  await openProjectPanel(window, 'schedules')
  await expect(window.getByText("Each run starts a new thread in this workstream, titled with the task's name and the run's date, unless the task continues one thread.")).toBeVisible()
  const row = window.getByRole('list', { name: 'Scheduled tasks' }).getByRole('listitem').filter({ hasText: TASK }).first()
  await expect(row.getByText(/Every weekday at 09:00/)).toBeVisible()
  const nextRun = row.getByText(/Next run:/)
  await expect(nextRun).toBeVisible()
  const nextBefore = await nextRun.textContent()
  const fileBefore = readFileSync(join(workspaceRoot(profile.configDir), 'automations.json'), 'utf-8')
  await screenshot(window, 'thr20-2-tab')

  // 2. Run now starts a thread and leaves the next run (and the task) where they were.
  await window.getByRole('button', { name: `Run now: ${TASK}`, exact: true }).click()
  await expect(window.getByText(`Started a run of ${TASK} as a new thread`)).toBeVisible()
  await expect(row.getByText(/Last run: .* · (Running|Queued|Finished)/)).toBeVisible({ timeout: 30_000 })
  await expect(row.getByText(/Last run: .* · Finished/)).toBeVisible({ timeout: 60_000 })
  expect(await nextRun.textContent()).toBe(nextBefore)
  expect(readFileSync(join(workspaceRoot(profile.configDir), 'automations.json'), 'utf-8')).toBe(fileBefore)
  await screenshot(window, 'thr20-3-run-now')

  // 3. The wake link starts a run; History says a script's wake link started it.
  await window.getByRole('button', { name: `Copy wake link of ${TASK}` }).click()
  await expect(window.getByText('Wake link copied')).toBeVisible()
  const link = await app.evaluate(({ clipboard }) => clipboard.readText())
  expect(link).toMatch(/^nexgilecode:\/\/threads\/wake\?workspace=.+&project=.+&task=.+&token=.+$/)
  await openLink(app, `${link}&text=${encodeURIComponent(SCRIPT_TEXT)}`)
  await expect.poll(
    () => llm.requests.some(r => offeredToolName(r.body, /report_to_project$/) && lastUserText(r.body).includes(SCRIPT_TEXT)),
    { timeout: 30_000 },
  ).toBe(true)
  // A wrong token starts nothing.
  const runsBefore = llm.requests.filter(r => offeredToolName(r.body, /report_to_project$/) && lastMessageRole(r.body) === 'user').length
  await openLink(app, link.replace(/token=[^&]+/, 'token=wrong'))

  await window.getByRole('button', { name: `History of ${TASK}`, exact: true }).click()
  const history = window.getByRole('list', { name: `History of ${TASK}`, exact: true })
  await expect(history.getByRole('listitem')).toHaveCount(2, { timeout: 30_000 })
  await expect(history.getByRole('listitem').first()).toContainText("started by a script's wake link")
  await expect(history.getByRole('listitem').last()).not.toContainText('wake link')
  await expect(history.getByRole('listitem').first()).toHaveAttribute('data-run-result', 'finished', { timeout: 60_000 })
  await screenshot(window, 'thr20-4-history')
  expect(llm.requests.filter(r => offeredToolName(r.body, /report_to_project$/) && lastMessageRole(r.body) === 'user').length).toBe(runsBefore)

  // Open thread opens the run's thread pane; the chat has one card per run.
  await history.getByRole('listitem').first().getByRole('button', { name: 'Open thread' }).click()
  const pane = window.getByTestId('thread-pane')
  await expect(pane).toBeVisible()
  await expect(pane).toContainText(TASK)
  await screenshot(window, 'thr20-5-thread')
  await openProjectPanel(window, 'threads')
  await expect(window.getByText(new RegExp(`${TASK} · \\d{4}-\\d{2}-\\d{2}`)).first()).toBeVisible()
  expect(readSchedules(profile.configDir)).toHaveLength(1)

  // 4. A thread's own wake link, from its More actions, wakes it with the script's text. The
  // Threads tab took the pane's place: open the run's thread again from its row.
  await window.getByTestId('threads-panel').getByRole('button', { name: new RegExp(`^${TASK} · \\d{4}-\\d{2}-\\d{2}$`) }).first().click()
  await expect(pane).toBeVisible()
  await window.getByTestId('thread-pane-more').click()
  await window.getByTestId('thread-pane-copy-wake-link').click()
  // The notice of the first copy can still be there, so the clipboard itself says when the second one is done
  const copied = () => app.evaluate(({ clipboard }) => clipboard.readText())
  await expect.poll(copied).toMatch(/^nexgilecode:\/\/threads\/wake\?workspace=.+&project=.+&thread=.+&token=.+$/)
  await expect(window.getByText('Wake link copied').last()).toBeVisible()
  const threadLink = await copied()
  await openLink(app, `${threadLink}&text=${encodeURIComponent('Thread ping 7')}`)
  await expect.poll(() => llm.requests.some(r => lastUserText(r.body).includes('Thread ping 7')), { timeout: 30_000 }).toBe(true)
  await window.keyboard.press('Escape')

  // 5. Edit: each run continues one thread, and a GitHub event trigger whose filter needs a value.
  await openProjectPanel(window, 'schedules')
  await window.getByRole('button', { name: `Edit ${TASK}` }).click()
  const dialog = window.getByRole('dialog')
  await dialog.getByTestId('schedule-run-mode-inside_thread').click()
  await expect(dialog.getByText("Each run goes to the task's own thread until it is resolved")).toBeVisible()
  await dialog.getByTestId('schedule-github-toggle').click()
  await dialog.getByTestId('schedule-github-add-filter').click()
  await expect(dialog.getByText('A filter needs a value.')).toBeVisible()
  await expect(dialog.getByRole('button', { name: 'Save', exact: true })).toBeDisabled()
  await dialog.getByTestId('schedule-github-filter-value').fill('octocat')
  await screenshot(window, 'thr20-6-edit')
  await dialog.getByRole('button', { name: 'Save', exact: true }).click()
  await expect.poll(() => readSchedules(profile.configDir)[0]).toMatchObject({
    runMode: 'inside_thread',
    githubTrigger: { event: 'pr_opened', filters: [{ field: 'author', op: 'equals', value: 'octocat' }], requireWriteAccess: true },
  })
  await expect(row.getByText('Also on Pull request opened · Continues one thread')).toBeVisible()

  // 6. The next run goes to the task's thread, which finds nothing new: History says so.
  await window.getByRole('button', { name: `Run now: ${TASK}`, exact: true }).click()
  const historyButton = window.getByRole('button', { name: `History of ${TASK}`, exact: true })
  if (await historyButton.getAttribute('aria-expanded') !== 'true') await historyButton.click()
  await expect(history.getByRole('listitem')).toHaveCount(3, { timeout: 30_000 })
  await expect(history.getByRole('listitem').first()).toHaveAttribute('data-run-result', 'nothing_new', { timeout: 60_000 })
  await expect(history.getByRole('listitem').first()).toContainText('Nothing new')
  await screenshot(window, 'thr20-7-nothing-new')
  expect(pageErrors).toEqual([])
})
