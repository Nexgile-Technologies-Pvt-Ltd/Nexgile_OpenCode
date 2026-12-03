/**
 * PRJ-06: the project page's Scheduled tasks tab. Each task says when it runs in words,
 * its next run and its last result; Run now starts a session in the project at once;
 * Edit changes the prompt and schedule in place; History lists runs newest first, each
 * opening its session. Also: starting from a template, numbered duplicate names, and a
 * Once task that runs at its time and then says "Ran".
 *
 * The Once part waits for a real scheduler tick, so this test takes about two minutes.
 */
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { lastUserText, startFakeLlmServer, type FakeLlmServer } from './support/fake-llm-server'
import { completeOnboardingWithFakeLlm } from './support/setup'
import { findSessionDirs } from './support/session-dirs'
import { openProjectPanel, removeProjectFolder } from './support/project-page'
import { useExistingFolder } from './support/new-project'

const PROJECT = 'Shop'
const TEMPLATE = 'Nightly test run'
const EDITED_PROMPT = 'Run the unit tests only and list each failure.'
const ONCE_PROMPT = 'Write the release note for this week.'

let llm: FakeLlmServer

test.beforeEach(async () => {
  llm = await startFakeLlmServer({ reply: 'Done.' })
})

test.afterEach(async () => {
  await llm.close()
})

async function screenshot(window: Page, name: string): Promise<void> {
  const dir = process.env.E2E_SCREENSHOT_DIR
  if (dir) await window.screenshot({ path: join(dir, `${name}.png`) })
}

interface ScheduleEntry { id: string; name?: string; cron?: string; runAt?: string; projectId?: string; enabled?: boolean; actions?: Array<{ type: string; prompt?: string }> }

function workspaceRoot(configDir: string): string {
  const config = JSON.parse(readFileSync(join(configDir, 'config.json'), 'utf-8')) as { workspaces: Array<{ rootPath: string }> }
  return config.workspaces[0]!.rootPath
}

function readSchedules(configDir: string): ScheduleEntry[] {
  const automations = JSON.parse(readFileSync(join(workspaceRoot(configDir), 'automations.json'), 'utf-8')) as { automations?: { SchedulerTick?: ScheduleEntry[] } }
  return automations.automations?.SchedulerTick ?? []
}

function projectId(configDir: string): string {
  const projectsDir = join(workspaceRoot(configDir), 'projects')
  const [slug] = readdirSync(projectsDir)
  return (JSON.parse(readFileSync(join(projectsDir, slug!, 'config.json'), 'utf-8')) as { id: string }).id
}

function sessionHeader(dir: string): { id: string; projectId?: string } {
  return JSON.parse(readFileSync(join(dir, 'session.jsonl'), 'utf-8').split('\n')[0]!)
}

/** `<input type="datetime-local">` value for a time on this computer's clock. */
function localInputValue(ms: number): string {
  const d = new Date(ms)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
}

test('Scheduled tasks tab: schedule in words, Run now, Edit, History, templates, numbered names, Once (PRJ-06)', async ({ launch, profile }) => {
  test.setTimeout(300_000)
  const { app, window, pageErrors } = await launch()
  await completeOnboardingWithFakeLlm(window, llm)

  await window.getByRole('button', { name: 'Workstreams', exact: true }).first().click()
  await window.getByRole('button', { name: 'New workstream' }).first().click()
  await useExistingFolder(app, window, join(profile.home, PROJECT))
  await window.getByPlaceholder('Workstream name').fill(PROJECT)
  await window.getByRole('button', { name: 'Create', exact: true }).click()
  await expect(window.getByRole('heading', { name: PROJECT })).toBeVisible()
  // Without a folder each run is a session of the project (with one, a thread: project-scheduled-threads)
  await removeProjectFolder(window)
  await openProjectPanel(window, 'schedules')
  const id = projectId(profile.configDir)

  // Starting from a template fills the form; the task is listed with its schedule in words.
  await window.getByRole('button', { name: 'Start from a template' }).click()
  await screenshot(window, 'prj06-1-templates')
  await window.getByRole('menuitem', { name: new RegExp(TEMPLATE) }).click()
  const dialog = window.getByRole('dialog')
  await expect(dialog.getByPlaceholder('Weekly status report')).toHaveValue(TEMPLATE)
  await expect(dialog.getByPlaceholder('* * * * *', { exact: true })).toHaveValue('0 2 * * *')
  await dialog.getByRole('button', { name: 'Create task' }).click()
  await expect(dialog).toBeHidden()

  const list = window.getByRole('list', { name: 'Scheduled tasks' })
  const first = list.getByRole('listitem').filter({ hasText: TEMPLATE }).first()
  await expect(first.getByText(/Every day at 02:00/)).toBeVisible()
  await expect(first.getByText(/Next run:/)).toBeVisible()
  await expect(first.getByText('Not run yet')).toBeVisible()

  // The same template again gets a numbered name, on screen and in automations.json.
  await window.getByRole('button', { name: 'Start from a template' }).click()
  await window.getByRole('menuitem', { name: new RegExp(TEMPLATE) }).click()
  await dialog.getByRole('button', { name: 'Create task' }).click()
  await expect(dialog).toBeHidden()
  await expect(list.getByText(`${TEMPLATE} (2)`, { exact: true })).toBeVisible()
  expect(readSchedules(profile.configDir).map(s => s.name)).toEqual([TEMPLATE, `${TEMPLATE} (2)`])

  // Run now starts a session in the project right away, and the row shows the result.
  const before = new Set(findSessionDirs(profile.configDir))
  await window.getByRole('button', { name: `Run now: ${TEMPLATE}`, exact: true }).click()
  await expect(window.getByText(`Started a run of ${TEMPLATE}`)).toBeVisible()
  await expect.poll(() => findSessionDirs(profile.configDir).filter(d => !before.has(d)).length, { timeout: 20_000 }).toBe(1)
  const runDir = findSessionDirs(profile.configDir).find(d => !before.has(d))!
  const runSession = sessionHeader(runDir)
  expect(runSession.projectId).toBe(id)
  await expect.poll(() => llm.requests.some(r => r.body?.stream === true && lastUserText(r.body).includes("Run this project's tests")), { timeout: 30_000 }).toBe(true)
  await expect(first.getByText(/Last run: .* · (Running|Finished)/)).toBeVisible({ timeout: 20_000 })
  await expect(first.getByText(/Last run: .* · Finished/)).toBeVisible({ timeout: 30_000 })

  // History lists the run; Open session opens it.
  await window.getByRole('button', { name: `History of ${TEMPLATE}`, exact: true }).click()
  const history = window.getByRole('list', { name: `History of ${TEMPLATE}`, exact: true })
  await expect(history.getByRole('listitem')).toHaveCount(1)
  await screenshot(window, 'prj06-2-history')
  await history.getByRole('button', { name: 'Open session' }).click()
  await expect(window.getByText('Done.').first()).toBeVisible({ timeout: 20_000 })
  await expect(window).toHaveURL(new RegExp(runSession.id))

  // Edit changes the prompt and schedule in place: same id, same project, still on.
  await window.getByRole('button', { name: 'Workstreams', exact: true }).first().click()
  await window.getByTestId('project-card').filter({ hasText: PROJECT }).click()
  await openProjectPanel(window, 'schedules')
  const [firstSaved] = readSchedules(profile.configDir)
  await window.getByRole('button', { name: `Edit ${TEMPLATE}`, exact: true }).click()
  await expect(dialog.getByRole('heading', { name: 'Edit scheduled task' })).toBeVisible()
  await dialog.getByPlaceholder('Summarize what changed', { exact: false }).fill(EDITED_PROMPT)
  await dialog.getByPlaceholder('* * * * *', { exact: true }).fill('0 9 * * 1-5')
  await dialog.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(dialog).toBeHidden()
  await expect(first.getByText(/Every weekday at 09:00/)).toBeVisible()
  await screenshot(window, 'prj06-3-edited')
  const edited = readSchedules(profile.configDir)
  expect(edited).toHaveLength(2)
  expect(edited[0]).toMatchObject({ id: firstSaved!.id, name: TEMPLATE, cron: '0 9 * * 1-5', projectId: id, actions: [{ type: 'prompt', prompt: EDITED_PROMPT }] })
  expect(edited[0]!.enabled).toBeUndefined()

  // A Once task runs at its time, then turns itself off and says Ran.
  const at = (Math.floor(Date.now() / 60_000) + 1) * 60_000 + (Date.now() % 60_000 > 45_000 ? 60_000 : 0)
  await window.getByRole('button', { name: 'New scheduled task' }).click()
  await dialog.getByPlaceholder('Weekly status report').fill('Release note')
  await dialog.getByPlaceholder('Summarize what changed', { exact: false }).fill(ONCE_PROMPT)
  await dialog.getByRole('radio', { name: 'Once' }).click()
  await dialog.locator('input[type="datetime-local"]').fill(localInputValue(at))
  await dialog.getByRole('button', { name: 'Create task' }).click()
  await expect(dialog).toBeHidden()
  const onceRow = list.getByRole('listitem').filter({ hasText: 'Release note' }).first()
  await expect(onceRow.getByText(/Once, /)).toBeVisible()
  await expect(onceRow.getByText(/Next run:/)).toBeVisible()
  const onceSaved = readSchedules(profile.configDir).find(s => s.name === 'Release note')!
  expect(onceSaved.runAt).toBe(new Date(at).toISOString())
  await screenshot(window, 'prj06-4-once-pending')

  await expect.poll(
    () => llm.requests.some(r => r.body?.stream === true && lastUserText(r.body).includes(ONCE_PROMPT)),
    { timeout: 150_000, intervals: [2_000] },
  ).toBe(true)
  await expect.poll(() => readSchedules(profile.configDir).find(s => s.name === 'Release note')?.enabled, { timeout: 70_000 }).toBe(false)
  await expect(onceRow.getByText('Ran', { exact: true })).toBeVisible({ timeout: 30_000 })
  await screenshot(window, 'prj06-5-once-ran')

  expect(pageErrors).toEqual([])
})
