/**
 * Project-scoped schedules (issue #78, BG-02): a scheduled task made from a
 * project's page runs on its cron inside that project, so the session each run
 * starts belongs to the project.
 *
 * The test waits for a real scheduler tick (an every-minute schedule), so it
 * takes up to about a minute longer than most.
 */
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from './support/fixtures'
import { lastUserText, startFakeLlmServer, type FakeLlmServer } from './support/fake-llm-server'
import { completeOnboardingWithFakeLlm } from './support/setup'
import { openProjectPanel, removeProjectFolder } from './support/project-page'
import { useExistingFolder } from './support/new-project'

const PROJECT = 'Release project'
const TASK = 'Nightly digest'
const PROMPT = 'Write the nightly digest for this project'
const REPLY = 'Digest written.'

let llm: FakeLlmServer

test.beforeEach(async () => {
  llm = await startFakeLlmServer({ reply: REPLY })
})

test.afterEach(async () => {
  await llm.close()
})

interface ScheduleEntry { id?: string; name?: string; cron?: string; timezone?: string; projectId?: string; enabled?: boolean; actions?: Array<{ type: string; prompt?: string }> }

function readSchedules(configDir: string): ScheduleEntry[] {
  const config = JSON.parse(readFileSync(join(configDir, 'config.json'), 'utf-8')) as { workspaces: Array<{ rootPath: string }> }
  const file = join(config.workspaces[0]!.rootPath, 'automations.json')
  const automations = JSON.parse(readFileSync(file, 'utf-8')) as { automations?: { SchedulerTick?: ScheduleEntry[] } }
  return automations.automations?.SchedulerTick ?? []
}

function projectId(configDir: string): string {
  const config = JSON.parse(readFileSync(join(configDir, 'config.json'), 'utf-8')) as { workspaces: Array<{ rootPath: string }> }
  const projectsDir = join(config.workspaces[0]!.rootPath, 'projects')
  const [slug] = readdirSync(projectsDir)
  return (JSON.parse(readFileSync(join(projectsDir, slug, 'config.json'), 'utf-8')) as { id: string }).id
}

test('creates a schedule on a project page, runs it on its cron in that project, then pauses and deletes it (BG-02)', async ({ launch, profile }) => {
  test.setTimeout(240_000)
  const { app, window, pageErrors } = await launch()
  await completeOnboardingWithFakeLlm(window, llm)

  // A project to schedule work in.
  await window.getByRole('button', { name: 'Workstreams', exact: true }).first().click()
  await window.getByRole('button', { name: 'New workstream' }).first().click()
  await useExistingFolder(app, window, join(profile.home, PROJECT))
  await window.getByPlaceholder('Workstream name').fill(PROJECT)
  await window.getByRole('button', { name: 'Create', exact: true }).click()
  await expect(window.getByRole('heading', { name: PROJECT })).toBeVisible()
  // Without a folder each run is a session of the project (with one, a thread: project-scheduled-threads)
  await removeProjectFolder(window)

  await openProjectPanel(window, 'schedules')
  await expect(window.getByText('No scheduled tasks in this workstream yet.')).toBeVisible()

  // An impossible schedule is refused with the reason, and nothing is saved.
  await window.getByRole('button', { name: 'New scheduled task' }).click()
  const dialog = window.getByRole('dialog')
  await dialog.getByPlaceholder('Summarize what changed', { exact: false }).fill(PROMPT)
  await dialog.getByPlaceholder('* * * * *', { exact: true }).fill('61 9 * * *')
  await expect(dialog.getByText('Minute cannot be "61". It takes 0 to 59', { exact: false })).toBeVisible()
  await expect(dialog.getByRole('button', { name: 'Create task' })).toBeDisabled()

  // An every-minute schedule is created and listed on the project.
  await dialog.getByPlaceholder('Weekly status report').fill(TASK)
  await dialog.getByPlaceholder('* * * * *', { exact: true }).fill('* * * * *')
  await dialog.getByRole('button', { name: 'Create task' }).click()
  await expect(dialog).toBeHidden()
  const list = window.getByRole('list', { name: 'Scheduled tasks' })
  await expect(list.getByText(TASK)).toBeVisible()
  await expect(list.getByText(/^Next run:/)).toBeVisible()

  const id = projectId(profile.configDir)
  const saved = readSchedules(profile.configDir)
  expect(saved).toHaveLength(1)
  expect(saved[0]).toMatchObject({
    name: TASK,
    cron: '* * * * *',
    projectId: id,
    actions: [{ type: 'prompt', prompt: PROMPT }],
  })
  expect(saved[0]!.timezone).toBeTruthy()

  // The scheduler runs it within a minute, in a new session that belongs to the project.
  await expect.poll(
    () => llm.requests.some(r => r.body?.stream === true && lastUserText(r.body).includes(PROMPT)),
    { timeout: 100_000, intervals: [2_000] },
  ).toBe(true)
  // The run's session is one of the project's chats (its Threads panel lists them).
  await openProjectPanel(window, 'threads')
  await expect(window.getByTestId('threads-panel-chats')).toBeVisible({ timeout: 30_000 })

  // The task's own page names the project and links back to it.
  await openProjectPanel(window, 'schedules')
  await list.getByText(TASK).click()
  const projectLink = window.getByRole('button', { name: PROJECT, exact: true }).last()
  await expect(projectLink).toBeVisible()
  await projectLink.click()
  await expect(window.getByRole('heading', { name: PROJECT })).toBeVisible()

  // Pausing it from the project page turns it off in automations.json.
  await openProjectPanel(window, 'schedules')
  await window.getByRole('switch', { name: `Run ${TASK} on schedule` }).click()
  await expect(list.getByText('Off', { exact: true })).toBeVisible()
  await expect.poll(() => readSchedules(profile.configDir)[0]?.enabled).toBe(false)

  // Deleting it (after confirming) removes it from the project and the file.
  await window.getByRole('button', { name: `Delete ${TASK}` }).click()
  await window.getByRole('dialog').getByRole('button', { name: 'Delete', exact: true }).click()
  await expect(window.getByText('No scheduled tasks in this workstream yet.')).toBeVisible()
  await expect.poll(() => readSchedules(profile.configDir).length).toBe(0)

  expect(pageErrors).toEqual([])
})
