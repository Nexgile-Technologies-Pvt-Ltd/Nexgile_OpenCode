/**
 * Scenarios from the Projects / Threads / Cowork test plan that had no automated test (11 Nov 2026).
 *
 * - THR-01-03: turning Threads back on, with no restart, brings the tabs, the commands and the
 *   project's chat back unchanged.
 * - THR-03-19: a message of only spaces cannot be sent, by the button or by Enter.
 * - THR-03-20: a 100,000-character message is sent and answered, and the page stays usable; the
 *   coordinator's wake carries it cut to a bounded size, with a note of what was left out.
 * - PRJ-01-20: a New project draft is still on the Projects page after a restart.
 * - PRJ-04-14: an archived project is still archived after a restart, and its schedule still off.
 * - COW-02-10: Cancel on the `/schedule` form makes no task and sends nothing to the agent.
 * - COW-02-09: View in the "Scheduled task created" toast opens the task.
 * - PRJ-06-16: a scheduled task's name field takes 120 characters; an empty prompt cannot be
 *   created and a 20,001-character one is refused with the limit.
 * - THR-04-16: a 50,000-character report is cut on its card, with Show more and Show less; Show
 *   more also gives what it did, assumed and could not reach.
 * - THR-01-19: the project tabs move with the arrow keys, Home and End; Enter and Space open one.
 */
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ElectronApplication, Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { lastUserText, offeredToolName, startFakeLlmServer, type FakeLlmServer } from './support/fake-llm-server'
import { completeOnboardingWithFakeLlm, composer } from './support/setup'
import { closeSettings, openSettingsPage } from './support/settings-dialog'
import { openProjectPanel } from './support/project-page'
import { useExistingFolder } from './support/new-project'

const MOD = process.platform === 'darwin' ? 'Meta' : 'Control'
let llm: FakeLlmServer

test.beforeEach(async () => {
  llm = await startFakeLlmServer({
    reply: 'Done.',
    respond: (body) => {
      if (!offeredToolName(body, /start_thread$/)) return undefined // not the coordinator
      return { content: 'Read it.' }
    },
  })
})

test.afterEach(async () => {
  await llm.close()
})

function workspaceRoot(configDir: string): string {
  const config = JSON.parse(readFileSync(join(configDir, 'config.json'), 'utf-8')) as { workspaces: Array<{ rootPath: string }> }
  return config.workspaces[0]!.rootPath
}

interface ScheduleEntry { id?: string; name?: string; enabled?: boolean; projectId?: string }
function readSchedules(configDir: string): ScheduleEntry[] {
  const file = join(workspaceRoot(configDir), 'automations.json')
  if (!existsSync(file)) return []
  const automations = JSON.parse(readFileSync(file, 'utf-8')) as { automations?: { SchedulerTick?: ScheduleEntry[] } }
  return automations.automations?.SchedulerTick ?? []
}

const answerOpenDialog = (app: ElectronApplication, paths: string[]) =>
  app.evaluate(({ dialog }, filePaths) => {
    dialog.showOpenDialog = (async () => ({ canceled: false, filePaths })) as typeof dialog.showOpenDialog
  }, paths)

/** A tab of the project page while Threads is off (with Threads on the project opens as its chat, with no tabs). */
const tab = (window: Page, name: string) => window.getByTestId('project-tabs').getByRole('button', { name, exact: true })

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

/** Create a project working in `home`/name from the Projects page. */
async function createProject(app: ElectronApplication, window: Page, home: string, name: string): Promise<void> {
  await window.getByRole('button', { name: 'Workstreams', exact: true }).first().click()
  await window.getByRole('button', { name: 'New workstream' }).first().click()
  await useExistingFolder(app, window, join(home, name))
  await window.getByPlaceholder('Workstream name').fill(name)
  await window.getByRole('button', { name: 'Create', exact: true }).click()
  await expect(window.getByRole('heading', { name })).toBeVisible()
}

function repo(home: string, name: string): string {
  const dir = join(home, 'code', name)
  mkdirSync(dir, { recursive: true })
  execFileSync('git', ['init', '-q', dir])
  writeFileSync(join(dir, 'README.md'), `# ${name}\n`)
  return dir
}

const coordinatorWakes = () => llm.requests.filter(r => r.body && offeredToolName(r.body, /start_thread$/))

test('project chat: spaces are not sent, a very long message is, and Threads off then on brings the chat back (THR-03-19, THR-03-20, THR-01-03)', async ({ launch, profile }) => {
  test.setTimeout(240_000)
  const { app, window, pageErrors } = await launch()
  await completeOnboardingWithFakeLlm(window, llm)
  await window.evaluate(() => (window as unknown as { electronAPI: { threads: { setSettings(patch: object): Promise<unknown> } } })
    .electronAPI.threads.setSettings({ exploreOnFirstOpen: false }))
  await createProjectWithFolder(app, window, repo(profile.home, 'shop'), 'shop')

  const input = window.getByTestId('project-chat-input')
  const send = window.getByTestId('project-chat-send')
  const users = window.locator('[data-chat-kind="user"]')

  // THR-03-19: only spaces: Send stays disabled and Enter posts nothing.
  await input.fill('     ')
  await expect(send).toBeDisabled()
  await input.press('Enter')
  await expect(users).toHaveCount(0)
  expect(coordinatorWakes()).toHaveLength(0)

  // THR-03-20: 100,000 characters: sent, read by the coordinator, answered; the page stays usable.
  const long = `Please read this. ${'a'.repeat(100_000)} END-OF-LONG`
  await input.fill(long)
  await expect(send).toBeEnabled()
  await send.click()
  await expect(input).toHaveValue('')
  await expect(users).toHaveCount(1)
  await expect(window.locator('[data-chat-kind="coordinator"]')).toContainText('Read it.', { timeout: 60_000 })
  // The coordinator's wake carries the message cut to a bounded size, and names the file that has all of it.
  const wake = coordinatorWakes().map(r => lastUserText(r.body)).find(text => text.includes('Please read this.'))
  expect(wake).toBeTruthy()
  const file = /\[\d+ more characters not shown; the whole message is in the file (.+?): read it there before you act on it\]/.exec(wake!)?.[1]
  expect(file).toBeTruthy()
  expect(readFileSync(file!, 'utf-8')).toContain(long)
  expect(wake!.length).toBeLessThan(long.length)
  await input.fill('still typing')
  await expect(input).toHaveValue('still typing')
  await input.fill('')

  // THR-01-03: Threads off, then on again with no restart: the project chat, its panels and commands come back.
  await openSettingsPage(window, 'Workstreams')
  const dialog = window.getByRole('dialog')
  const toggle = dialog.getByRole('switch', { name: /^Threads in workstreams/ })
  await toggle.click()
  await expect.poll(() => JSON.parse(readFileSync(join(profile.configDir, 'config.json'), 'utf-8')).threads?.enabled).toBe(false)
  await closeSettings(window)
  // Off: the project page with its tabs, and no Chat, Threads or Overview
  await expect(window.getByTestId('project-workspace')).toHaveCount(0)
  await expect(tab(window, 'Sessions')).toBeVisible()
  for (const name of ['Chat', 'Threads', 'Overview']) await expect(tab(window, name)).toHaveCount(0)

  await openSettingsPage(window, 'Workstreams')
  await dialog.getByRole('switch', { name: /^Threads in workstreams/ }).click()
  await expect.poll(() => JSON.parse(readFileSync(join(profile.configDir, 'config.json'), 'utf-8')).threads?.enabled).toBe(true)
  await closeSettings(window)
  // On: the project opens as its chat again, with the Threads panel's button
  await expect(window.getByTestId('project-workspace')).toBeVisible()
  await expect(window.getByTestId('project-threads-button')).toBeVisible()
  await expect(users).toHaveCount(1)
  await expect(users).toContainText('END-OF-LONG')
  await expect(window.locator('[data-chat-kind="coordinator"]')).toContainText('Read it.')
  await window.keyboard.press(`${MOD}+Shift+P`)
  await window.keyboard.type('open workstream threads')
  await expect(window.getByTestId('command-palette').locator('[data-action-id="threads.openThreads"]')).toBeVisible()
  await window.keyboard.press('Escape')

  expect(pageErrors).toEqual([])
})

test('a New project draft and an archived project both survive a restart (PRJ-01-20, PRJ-04-14)', async ({ launch, profile }) => {
  test.setTimeout(240_000)
  const first = await launch()
  let window = first.window
  await completeOnboardingWithFakeLlm(window, llm)

  // A project with a scheduled task, archived.
  await createProject(first.app, window, profile.home, 'Old shop')
  await openProjectPanel(window, 'schedules')
  await window.getByRole('button', { name: 'New scheduled task' }).click()
  const taskDialog = window.getByRole('dialog')
  await taskDialog.getByPlaceholder('Weekly status report').fill('Nightly check')
  await taskDialog.getByPlaceholder('Summarize what changed', { exact: false }).fill('Check the shop')
  await taskDialog.getByRole('button', { name: 'Create task' }).click()
  await expect(taskDialog).toBeHidden()
  await window.getByTestId('project-name-menu').click()
  await window.getByTestId('project-menu-archive').click()
  await expect(window.getByText('This workstream is archived')).toBeVisible()
  await expect.poll(() => readSchedules(profile.configDir)[0]?.enabled).toBe(false)

  // A half-filled New project form, closed: a Draft.
  await window.getByRole('button', { name: 'Workstreams', exact: true }).first().click()
  await window.getByRole('button', { name: 'New workstream' }).first().click()
  await window.getByRole('button', { name: /^Use an existing folder/ }).click()
  await window.getByPlaceholder('Workstream name').fill('Half done')
  await window.keyboard.press('Escape')
  await expect(window.getByTestId('project-draft-card').getByText('Half done')).toBeVisible()
  await first.app.close()

  const second = await launch()
  window = second.window
  await window.getByRole('button', { name: 'Workstreams', exact: true }).first().click()
  // PRJ-01-20: the draft is still there and resumes with what was typed.
  const draft = window.getByTestId('project-draft-card')
  await expect(draft.getByText('Half done')).toBeVisible()
  await draft.getByRole('button', { name: 'Resume draft Half done' }).click()
  await expect(window.getByRole('dialog').getByPlaceholder('Workstream name')).toHaveValue('Half done')
  await window.keyboard.press('Escape')

  // PRJ-04-14: still archived (hidden from Projects, listed under Archived), its task still off.
  await window.getByRole('tab', { name: 'Archived' }).click()
  await window.getByRole('button', { name: /^Old shop/ }).first().click()
  await expect(window.getByText('This workstream is archived')).toBeVisible()
  expect(readSchedules(profile.configDir)[0]?.enabled).toBe(false)

  expect(second.pageErrors).toEqual([])
})

test('/schedule: Cancel makes no task and sends nothing; View in the toast opens the task (COW-02-10, COW-02-09)', async ({ launch, profile }) => {
  test.setTimeout(180_000)
  const { window, pageErrors } = await launch()
  await completeOnboardingWithFakeLlm(window, llm)
  const streamed = () => llm.requests.filter(r => r.body?.stream === true).length

  const before = streamed()
  await composer(window).click()
  await window.keyboard.type('/schedule every monday at 9am triage the inbox')
  await window.keyboard.press('Escape')
  await window.getByRole('button', { name: 'Send message' }).click()
  const dialog = window.getByTestId('schedule-task-dialog')
  await expect(dialog).toBeVisible()
  await dialog.getByRole('button', { name: 'Cancel' }).click()
  await expect(dialog).toBeHidden()
  expect(readSchedules(profile.configDir)).toHaveLength(0)
  expect(streamed()).toBe(before)
  expect(llm.requests.some(r => r.body?.stream === true && lastUserText(r.body).includes('triage the inbox'))).toBe(false)

  // Again, created this time: View opens the task.
  await composer(window).click()
  await window.keyboard.type('/schedule every monday at 9am triage the inbox')
  await window.keyboard.press('Escape')
  await window.getByRole('button', { name: 'Send message' }).click()
  await expect(dialog).toBeVisible()
  await dialog.getByRole('button', { name: 'Create task' }).click()
  await expect(dialog).toBeHidden()
  const toast = window.locator('[data-sonner-toast]').filter({ hasText: 'Scheduled task created' })
  await expect(toast).toBeVisible()
  await toast.getByRole('button', { name: 'View' }).click()
  await expect(window.getByRole('heading', { name: 'triage the inbox', level: 2 })).toBeVisible()
  await expect(window.locator('code').filter({ hasText: '0 9 * * 1' }).first()).toBeVisible()
  expect(readSchedules(profile.configDir)).toHaveLength(1)

  expect(pageErrors).toEqual([])
})

test('a scheduled task takes at most 120 characters of name, and an empty or over-long prompt is refused (PRJ-06-16)', async ({ launch, profile }) => {
  test.setTimeout(180_000)
  const { app, window, pageErrors } = await launch()
  await completeOnboardingWithFakeLlm(window, llm)
  await createProject(app, window, profile.home, 'Limits')
  await openProjectPanel(window, 'schedules')
  await window.getByRole('button', { name: 'New scheduled task' }).click()
  const dialog = window.getByRole('dialog')
  const name = dialog.getByPlaceholder('Weekly status report')
  const prompt = dialog.getByPlaceholder('Summarize what changed', { exact: false })
  const create = dialog.getByRole('button', { name: 'Create task' })

  // 121 characters typed: the field keeps 120.
  await name.click()
  await window.keyboard.type('n'.repeat(121))
  await expect(name).toHaveValue('n'.repeat(120))
  // An empty prompt (or only spaces): Create stays disabled.
  await prompt.fill('   ')
  await expect(create).toBeDisabled()
  // 20,001 characters: refused with the limit, nothing saved.
  await prompt.fill('p'.repeat(20_001))
  await create.click()
  await expect(window.getByText('The task description is longer than 20000 characters').first()).toBeVisible()
  expect(readSchedules(profile.configDir)).toHaveLength(0)
  // 20,000 is fine, with the 120-character name.
  await prompt.fill('p'.repeat(20_000))
  await create.click()
  await expect(dialog).toBeHidden()
  await expect.poll(() => readSchedules(profile.configDir).map(s => s.name)).toEqual(['n'.repeat(120)])

  expect(pageErrors).toEqual([])
})

test('a very long thread report is cut on its card with Show more (THR-04-16)', async ({ launch, profile }) => {
  test.setTimeout(180_000)
  const first = await launch()
  await completeOnboardingWithFakeLlm(first.window, llm)
  await createProject(first.app, first.window, profile.home, 'Reports')
  await first.app.close()

  const root = workspaceRoot(profile.configDir).replace(/^~(?=$|[\\/])/, profile.home)
  const dir = join(root, 'projects', 'reports', 'threads')
  mkdirSync(dir, { recursive: true })
  const at = new Date().toISOString()
  const summary = `${'The audit found this. '.repeat(2_500)}LAST-WORDS`
  const report = {
    outcome: 'finished', summary, asked: 'Audit', did: 'Read every module and ran the checks.',
    assumed: ['Read access is enough', 'The staging data is current'], couldNotReach: ['The billing API'], doneWhen: [],
  }
  writeFileSync(join(dir, 'threads.json'), JSON.stringify({ version: 1, threads: [{
    id: 'thr_long1', title: 'Long audit', task: 'Audit', fromEntryId: 'msg_l1', createdAt: at, folder: '', isolation: 'worktree',
    waitsFor: [], doneWhen: [], labels: [], lastReport: { at, report },
  }] }))
  writeFileSync(join(dir, 'chat.jsonl'), [
    { id: 'msg_l1', at, kind: 'user_message', text: 'Audit everything', files: [] },
    { id: 'msg_l2', at, kind: 'thread_card', threadId: 'thr_long1', replyTo: 'msg_l1', title: 'Long audit' },
    { id: 'msg_l3', at, kind: 'thread_report', threadId: 'thr_long1', report },
  ].map(e => JSON.stringify(e)).join('\n') + '\n')

  const second = await launch()
  const window = second.window
  await window.getByRole('button', { name: 'Workstreams', exact: true }).first().click()
  await window.getByTestId('project-card').filter({ hasText: 'Reports' }).click()
  const text = window.getByTestId('thread-report-summary')
  const toggle = window.getByTestId('thread-report-toggle')
  await expect(text).toBeVisible()
  await expect(text).not.toContainText('LAST-WORDS')
  expect((await text.innerText()).length).toBeLessThan(2_200)
  // Folded, it shows three lines of it.
  const box = (await text.boundingBox())!
  const lineHeight = await text.evaluate(el => parseFloat(getComputedStyle(el).lineHeight))
  expect(box.height).toBeLessThan(lineHeight * 3.5)
  await expect(toggle).toHaveAttribute('aria-expanded', 'false')
  // What it did, assumed and could not reach show only once it is open, each under its label.
  const did = window.getByTestId('thread-report-did')
  const assumed = window.getByTestId('thread-report-assumed')
  const couldNotReach = window.getByTestId('thread-report-could-not-reach')
  await expect(did).toHaveCount(0)
  await expect(assumed).toHaveCount(0)
  await expect(couldNotReach).toHaveCount(0)
  await toggle.click()
  await expect(toggle).toHaveText('Show less')
  await expect(text).toContainText('LAST-WORDS')
  await expect(did).toHaveText('DidRead every module and ran the checks.')
  await expect(assumed.getByRole('listitem')).toHaveText(['Read access is enough', 'The staging data is current'])
  await expect(assumed).toContainText('Assumed')
  await expect(couldNotReach.getByRole('listitem')).toHaveText(['The billing API'])
  await expect(couldNotReach).toContainText('Could not reach')
  await toggle.click()
  await expect(toggle).toHaveText('Show more')
  await expect(text).not.toContainText('LAST-WORDS')
  await expect(did).toHaveCount(0)
  expect(second.pageErrors).toEqual([])
})

test('the project tabs move with the arrow keys, Home and End (THR-01-19)', async ({ launch, profile }) => {
  test.setTimeout(120_000)
  const { app, window, pageErrors } = await launch()
  await completeOnboardingWithFakeLlm(window, llm)
  await createProject(app, window, profile.home, 'Keys')
  // With Threads on, the project opens as its chat and has no tabs; with it off, its page has them.
  await expect(window.getByTestId('project-tabs')).toHaveCount(0)
  await openSettingsPage(window, 'Workstreams')
  await window.getByRole('dialog').getByRole('switch', { name: /^Threads in workstreams/ }).click()
  await closeSettings(window)
  const tabs = window.getByTestId('project-tabs')
  const focused = () => window.evaluate(() => document.activeElement?.textContent ?? '')

  await tab(window, 'Sessions').focus()
  await window.keyboard.press('ArrowRight')
  expect(await focused()).toBe('Instructions')
  await window.keyboard.press('Enter')
  await expect(tab(window, 'Instructions')).toHaveAttribute('aria-pressed', 'true')
  await window.keyboard.press('End')
  expect(await focused()).toBe('Settings')
  await window.keyboard.press('ArrowRight')
  expect(await focused()).toBe('Sessions')
  await window.keyboard.press('ArrowLeft')
  expect(await focused()).toBe('Settings')
  await window.keyboard.press('Home')
  expect(await focused()).toBe('Sessions')
  await window.keyboard.press('Space')
  await expect(tab(window, 'Sessions')).toHaveAttribute('aria-pressed', 'true')
  await expect(tabs.getByRole('button')).toHaveText(['Sessions', 'Instructions', 'Context', 'Creations', 'Scheduled tasks', 'Memory', 'Settings'])
  expect(pageErrors).toEqual([])
})
