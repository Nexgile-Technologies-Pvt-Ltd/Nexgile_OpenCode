/**
 * Archive, unarchive and safe delete of a project (PRJ-04, issue #206).
 *
 * Archiving hides the project from the Projects page (it shows under Archived),
 * pauses its scheduled tasks and keeps its folder; Unarchive brings it back with
 * each task's previous on/off state. Delete is offered only while the project is
 * not archived, and its confirmation lists what goes with the project.
 *
 * Set PRJ04_SCREENSHOTS to a folder to save screenshots of each step.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { startFakeLlmServer, type FakeLlmServer } from './support/fake-llm-server'
import { completeOnboardingWithFakeLlm } from './support/setup'
import { closeProjectSettings, openProjectPanel, openProjectSettings } from './support/project-page'
import { useExistingFolder } from './support/new-project'

const PROJECT = 'Archive me'
const TASK = 'Weekday digest'

let llm: FakeLlmServer

test.beforeEach(async () => {
  llm = await startFakeLlmServer({ reply: 'ok' })
})

test.afterEach(async () => {
  await llm.close()
})

interface ScheduleEntry { id?: string; projectId?: string; enabled?: boolean }

function workspaceRoot(configDir: string): string {
  const config = JSON.parse(readFileSync(join(configDir, 'config.json'), 'utf-8')) as { workspaces: Array<{ rootPath: string }> }
  return config.workspaces[0]!.rootPath
}

function readSchedules(configDir: string): ScheduleEntry[] {
  const file = join(workspaceRoot(configDir), 'automations.json')
  if (!existsSync(file)) return []
  const automations = JSON.parse(readFileSync(file, 'utf-8')) as { automations?: { SchedulerTick?: ScheduleEntry[] } }
  return automations.automations?.SchedulerTick ?? []
}

function projectFolders(configDir: string): string[] {
  const dir = join(workspaceRoot(configDir), 'projects')
  return existsSync(dir) ? readdirSync(dir) : []
}

async function shot(window: Page, name: string) {
  const dir = process.env.PRJ04_SCREENSHOTS
  if (dir) await window.screenshot({ path: join(dir, `${name}.png`) })
}

test('archives a project, pauses its schedule, unarchives it and deletes it safely (PRJ-04)', async ({ launch, profile }) => {
  test.setTimeout(240_000)
  const { app, window, pageErrors } = await launch()
  await completeOnboardingWithFakeLlm(window, llm)

  // A project with one scheduled task.
  await window.getByRole('button', { name: 'Workstreams', exact: true }).first().click()
  await window.getByRole('button', { name: 'New workstream' }).first().click()
  await useExistingFolder(app, window, join(profile.home, PROJECT))
  await window.getByPlaceholder('Workstream name').fill(PROJECT)
  await window.getByRole('button', { name: 'Create', exact: true }).click()
  await expect(window.getByRole('heading', { name: PROJECT })).toBeVisible()

  await openProjectPanel(window, 'schedules')
  await window.getByRole('button', { name: 'New scheduled task' }).click()
  const dialog = window.getByRole('dialog')
  await dialog.getByPlaceholder('Weekly status report').fill(TASK)
  await dialog.getByPlaceholder('Summarize what changed', { exact: false }).fill('Summarize new issues')
  await dialog.getByRole('button', { name: 'Create task' }).click()
  await expect(dialog).toBeHidden()
  const list = window.getByRole('list', { name: 'Scheduled tasks' })
  await expect(list.getByText(/^Next run:/)).toBeVisible()
  expect(readSchedules(profile.configDir)[0]?.enabled).toBeUndefined()

  // Archive from the project's name menu: banner, badge, task paused, folder kept.
  await window.getByTestId('project-name-menu').click()
  await window.getByTestId('project-menu-archive').click()
  await expect(window.getByText('This workstream is archived')).toBeVisible()
  // PRJ-06 shows a turned-off task's next run as "Off" (and its switch off).
  await expect(list.getByText('Off', { exact: true })).toBeVisible()
  await expect.poll(() => readSchedules(profile.configDir)[0]?.enabled).toBe(false)
  expect(projectFolders(profile.configDir)).toHaveLength(1)
  await shot(window, '01-archived-project-page')

  // No Delete while archived (Settings → Advanced).
  await openProjectSettings(window, 'advanced')
  await expect(window.getByText('Unarchive the workstream to delete it.')).toBeVisible()
  await expect(window.getByRole('button', { name: 'Delete Workstream' })).toHaveCount(0)
  await closeProjectSettings(window)

  // The Projects page hides it; the Archived view lists it.
  await window.getByRole('button', { name: 'Workstreams', exact: true }).first().click()
  await expect(window.getByText('No workstreams yet. Create one', { exact: false })).toBeVisible()
  await window.getByRole('tab', { name: 'Archived' }).click()
  const page = window.locator('[data-panel-route="projects"]')
  await expect(page.getByRole('button', { name: PROJECT }).first()).toBeVisible()
  await shot(window, '02-projects-archived-view')

  // Unarchive from the card menu: back in the list, task on again.
  await window.getByRole('button', { name: `Actions for ${PROJECT}` }).click()
  await window.getByRole('menuitem', { name: 'Unarchive' }).click()
  await expect(window.getByText('No archived workstreams')).toBeVisible()
  await expect.poll(() => readSchedules(profile.configDir)[0]?.enabled).toBeUndefined()
  await window.getByRole('tab', { name: 'Workstreams' }).click()
  await page.getByRole('button', { name: PROJECT }).first().click()
  await expect(window.getByRole('heading', { name: PROJECT })).toBeVisible()
  await expect(window.getByText('This workstream is archived')).toHaveCount(0)
  await openProjectPanel(window, 'schedules')
  await expect(list.getByText(/^Next run:/)).toBeVisible()

  // THR-23: a project with a folder offers to delete its thread worktrees with unpushed work too.
  const folder = join(profile.home, 'code', 'archive-folder')
  mkdirSync(folder, { recursive: true })
  await window.evaluate(async ({ name, folder }) => {
    const api = (window as unknown as { electronAPI: any }).electronAPI
    const [workspace] = await api.getWorkspaces()
    const projects = await api.getProjects(workspace.id)
    const project = projects.find((p: any) => p.config.name === name)
    await api.updateProject(workspace.id, project.config.slug, { workingDirectory: folder })
  }, { name: PROJECT, folder })

  // Delete (Settings → Advanced): the confirmation lists what is removed and what stays.
  await openProjectSettings(window, 'advanced')
  await window.getByRole('button', { name: 'Delete Workstream' }).click()
  const confirm = window.getByTestId('project-delete-dialog')
  await expect(confirm.getByText(`Delete ${PROJECT}?`)).toBeVisible()
  for (const item of ['Files', 'Links', 'Scheduled tasks', 'Workstream memory', "Its threads' chats, the coordinator's chat, and chats they started", 'Other chats, unlinked from the workstream']) {
    await expect(confirm.getByText(item, { exact: true })).toBeVisible()
  }
  const unpushed = confirm.getByRole('checkbox', { name: 'Also delete worktrees with unpushed work' })
  await expect(unpushed).not.toBeChecked()
  await expect(confirm.getByText('Thread worktrees with unpushed work, and every branch')).toBeVisible()
  await unpushed.check()
  await expect(confirm.getByText('Every branch, and its pull requests on GitHub')).toBeVisible()
  await shot(window, '03-delete-confirmation')
  await confirm.getByRole('button', { name: 'Delete Workstream' }).click()
  await expect(confirm).toBeHidden()
  await expect.poll(() => projectFolders(profile.configDir)).toHaveLength(0)
  await expect.poll(() => readSchedules(profile.configDir)).toHaveLength(0)

  expect(pageErrors).toEqual([])
})
