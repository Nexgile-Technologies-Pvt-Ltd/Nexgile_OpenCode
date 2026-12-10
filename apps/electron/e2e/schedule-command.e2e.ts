/**
 * `/schedule` in the composer (COW-02, issue #215).
 *
 * `/schedule` is offered in the `/` menu with a description. Sending
 * `/schedule every minute summarise new issues` opens the new scheduled task form
 * with the schedule and the prompt filled in; the task is listed under Automations
 * and runs on its cron. Inside a project, `/schedule` with only a schedule takes the
 * prompt from the conversation and the task shows on the project's Scheduled tab.
 *
 * The first test waits for a real scheduler tick, so it takes up to about a minute.
 * Set COW02_SCREENSHOTS to a folder to save screenshots of each step.
 */
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { lastUserText, startFakeLlmServer, type FakeLlmServer } from './support/fake-llm-server'
import { completeOnboardingWithFakeLlm, composer, openCustomizeEntry } from './support/setup'
import { newProjectChat, openProjectPanel } from './support/project-page'
import { useExistingFolder } from './support/new-project'

let llm: FakeLlmServer

test.beforeEach(async () => {
  llm = await startFakeLlmServer({ reply: 'Done.' })
})

test.afterEach(async () => {
  await llm.close()
})

interface ScheduleEntry { name?: string; cron?: string; projectId?: string; actions?: Array<{ type: string; prompt?: string }> }

function readSchedules(configDir: string): ScheduleEntry[] {
  const config = JSON.parse(readFileSync(join(configDir, 'config.json'), 'utf-8')) as { workspaces: Array<{ rootPath: string }> }
  const file = join(config.workspaces[0]!.rootPath, 'automations.json')
  if (!existsSync(file)) return []
  const automations = JSON.parse(readFileSync(file, 'utf-8')) as { automations?: { SchedulerTick?: ScheduleEntry[] } }
  return automations.automations?.SchedulerTick ?? []
}

async function shot(window: Page, name: string) {
  const dir = process.env.COW02_SCREENSHOTS
  if (dir) await window.screenshot({ path: join(dir, `${name}.png`) })
}

test('/schedule fills the schedule and the prompt, and the task runs on time (COW-02)', async ({ launch, profile }) => {
  test.setTimeout(240_000)
  const { window, pageErrors } = await launch()
  await completeOnboardingWithFakeLlm(window, llm)

  // The `/` menu offers /schedule with a description.
  await composer(window).click()
  await window.keyboard.type('/sched')
  const option = window.locator('[data-slash-command="schedule"]')
  await expect(option).toBeVisible()
  await expect(option).toHaveAttribute('title', /Create a scheduled task from this conversation/)
  await shot(window, '01-slash-menu')

  // Picking it types `/schedule `; the rest of the line is the schedule and the task.
  await window.keyboard.press('Enter')
  await expect(composer(window)).toHaveText(/^\/schedule\s?$/)
  await window.keyboard.type('every minute summarise new issues')
  await window.getByRole('button', { name: 'Send message' }).click()

  const dialog = window.getByTestId('schedule-task-dialog')
  await expect(dialog).toBeVisible()
  await expect(dialog.getByPlaceholder('Summarize what changed', { exact: false })).toHaveValue('summarise new issues')
  await expect(dialog.getByPlaceholder('* * * * *', { exact: true })).toHaveValue('* * * * *')
  await expect(dialog.getByTestId('schedule-default-note')).toBeHidden()
  await shot(window, '02-schedule-form')
  await dialog.getByRole('button', { name: 'Create task' }).click()
  await expect(dialog).toBeHidden()
  await expect(window.getByText('Scheduled task created')).toBeVisible()

  // Nothing was sent to the agent; the task is a workspace scheduled task.
  expect(llm.requests.some(r => r.body?.stream === true && lastUserText(r.body).includes('/schedule'))).toBe(false)
  const saved = readSchedules(profile.configDir)
  expect(saved).toHaveLength(1)
  expect(saved[0]).toMatchObject({ cron: '* * * * *', actions: [{ type: 'prompt', prompt: 'summarise new issues' }] })
  expect(saved[0]!.projectId).toBeUndefined()

  // Listed with the scheduled automations.
  await openCustomizeEntry(window, 'Automations')
  await expect(window.getByText('summarise new issues').first()).toBeVisible()
  await shot(window, '03-automations-list')

  // It runs on its cron.
  await expect.poll(
    () => llm.requests.some(r => r.body?.stream === true && lastUserText(r.body).includes('summarise new issues')),
    { timeout: 100_000, intervals: [2_000] },
  ).toBe(true)

  expect(pageErrors).toEqual([])
})

test('/schedule in a project takes the prompt from the conversation and belongs to the project (COW-02)', async ({ launch, profile }) => {
  test.setTimeout(180_000)
  const { app, window, pageErrors } = await launch()
  await completeOnboardingWithFakeLlm(window, llm)

  await window.getByRole('button', { name: 'Workstreams', exact: true }).first().click()
  await window.getByRole('button', { name: 'New workstream' }).first().click()
  await useExistingFolder(app, window, join(profile.home, 'Release'))
  await window.getByPlaceholder('Workstream name').fill('Release')
  await window.getByRole('button', { name: 'Create', exact: true }).click()
  await expect(window.getByRole('heading', { name: 'Release' })).toBeVisible()
  // A new session in the project: New chat in its Threads panel
  await newProjectChat(window)

  await composer(window).click()
  await window.keyboard.type('Draft the release notes for v2')
  await window.getByRole('button', { name: 'Send message' }).click()
  await expect(window.getByRole('paragraph').filter({ hasText: 'Done.' }).first()).toBeVisible({ timeout: 60_000 })

  await composer(window).click()
  await window.keyboard.type('/schedule every friday at 4pm')
  await window.keyboard.press('Escape')
  await window.getByRole('button', { name: 'Send message' }).click()
  const dialog = window.getByTestId('schedule-task-dialog')
  await expect(dialog).toBeVisible()
  await expect(dialog.getByText('Runs in Release', { exact: false })).toBeVisible()
  await expect(dialog.getByPlaceholder('Summarize what changed', { exact: false })).toHaveValue('Draft the release notes for v2')
  await expect(dialog.getByPlaceholder('* * * * *', { exact: true })).toHaveValue('0 16 * * 5')
  await shot(window, '04-project-schedule-form')
  await dialog.getByRole('button', { name: 'Cancel' }).click()
  await expect(dialog).toBeHidden()

  // A time the form cannot read: it says the task starts on the default schedule.
  // ("tomorrow at 10" is read now, as a one-time task: schedule-text.ts parseOnceText.)
  await composer(window).click()
  await window.keyboard.type('/schedule in the morning send the notes')
  await window.keyboard.press('Escape')
  await window.getByRole('button', { name: 'Send message' }).click()
  await expect(dialog).toBeVisible()
  await expect(dialog.getByTestId('schedule-default-note')).toHaveText(/No schedule was read after \/schedule, so it starts on every weekday at 09:00/)
  await expect(dialog.getByPlaceholder('* * * * *', { exact: true })).toHaveValue('0 9 * * 1-5')
  await dialog.getByRole('button', { name: 'Cancel' }).click()
  await expect(dialog).toBeHidden()

  // Back to the readable one, and create it.
  await composer(window).click()
  await window.keyboard.type('/schedule every friday at 4pm')
  await window.keyboard.press('Escape')
  await window.getByRole('button', { name: 'Send message' }).click()
  await expect(dialog).toBeVisible()
  await expect(dialog.getByPlaceholder('* * * * *', { exact: true })).toHaveValue('0 16 * * 5')
  await dialog.getByRole('button', { name: 'Create task' }).click()
  await expect(dialog).toBeHidden()

  const saved = readSchedules(profile.configDir)
  expect(saved).toHaveLength(1)
  expect(saved[0]!.projectId).toBeTruthy()

  // On the project's Scheduled tab.
  await window.getByRole('button', { name: 'Workstreams', exact: true }).first().click()
  await window.locator('[data-panel-route="projects"]').getByRole('button', { name: 'Release' }).first().click()
  await openProjectPanel(window, 'schedules')
  await expect(window.getByRole('list', { name: 'Scheduled tasks' }).getByText(/^Next run:/)).toBeVisible()
  await shot(window, '05-project-scheduled-tab')

  expect(pageErrors).toEqual([])
})
