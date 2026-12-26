/**
 * PRJ-03 (issue #205): the Memory section on a project's page.
 *
 * - "Use account memory" on the project page: off, a new session in the project gets no
 *   account memory.
 * - The project's memory entries with Edit and Delete: an edit changes what the next
 *   session in the project receives.
 * - "Clear workstream memory" asks first, then empties it.
 * - One project's memory never reaches another project's sessions or page.
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ElectronApplication, Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { allMessagesText, startFakeLlmServer, systemPromptText, type FakeLlmServer, type RecordedRequest } from './support/fake-llm-server'
import { completeOnboardingWithFakeLlm, sendPrompt, transcriptMessage } from './support/setup'
import { closeProjectSettings, newProjectChat, openProjectSettings } from './support/project-page'
import { useExistingFolder } from './support/new-project'

const REPLY = 'Noted.'
const ACCOUNT_NOTE = 'ACCOUNT-NOTE prefers short answers'

let llm: FakeLlmServer

test.beforeEach(async () => {
  llm = await startFakeLlmServer({ reply: REPLY })
})

test.afterEach(async () => {
  await llm.close()
})

function readJson(path: string): any {
  return JSON.parse(readFileSync(path, 'utf-8'))
}

function workspaceRoot(configDir: string, home: string): string {
  const config = readJson(join(configDir, 'config.json'))
  const workspace = config.workspaces.find((w: any) => w.id === config.activeWorkspaceId) ?? config.workspaces[0]
  return String(workspace.rootPath).replace(/^~(?=$|[\\/])/, home)
}

/** Create a project (working in `home`/name) from the Projects page and return its folder. */
async function createProject(app: ElectronApplication, window: Page, root: string, home: string, name: string): Promise<string> {
  await window.getByRole('button', { name: 'Workstreams', exact: true }).first().click()
  await window.getByRole('button', { name: 'New workstream' }).first().click()
  await useExistingFolder(app, window, join(home, name))
  await window.getByPlaceholder('Workstream name').fill(name)
  await window.getByRole('button', { name: 'Create', exact: true }).click()
  await expect(window.getByRole('heading', { name })).toBeVisible()
  const projectsDir = join(root, 'projects')
  let dir = ''
  await expect.poll(() => {
    const slug = readdirSync(projectsDir).find(s => existsSync(join(projectsDir, s, 'config.json')) && readJson(join(projectsDir, s, 'config.json')).name === name)
    dir = slug ? join(projectsDir, slug) : ''
    return dir
  }).not.toBe('')
  return dir
}

async function openProject(window: Page, name: string): Promise<void> {
  await window.getByRole('button', { name: 'Workstreams', exact: true }).first().click()
  await window.getByTestId('project-card').filter({ hasText: name }).click()
  await expect(window.getByRole('heading', { name })).toBeVisible()
}

/** Start a session from the project page, send a prompt, and return the agent's chat request. */
async function sessionInProject(window: Page, project: string, prompt: string): Promise<RecordedRequest> {
  await openProject(window, project)
  // A new session in the project: New chat in its Threads panel
  await newProjectChat(window)
  await sendPrompt(window, prompt)
  await expect(transcriptMessage(window, REPLY)).toHaveText(REPLY, { timeout: 90_000 })
  const request = llm.requests.find(r => r.body?.stream === true && JSON.stringify(r.body).includes(prompt) && systemPromptText(r.body).includes('<project_context'))
  expect(request, `a chat request for "${prompt}"`).toBeDefined()
  return request!
}

const entry = (window: Page, text: string) =>
  window.getByRole('list', { name: 'Workstream memory' }).getByRole('listitem').filter({ hasText: text })

test('the project page shows, edits, deletes and clears project memory and turns account memory off (PRJ-03)', async ({ launch, profile }) => {
  test.setTimeout(300_000)
  mkdirSync(profile.configDir, { recursive: true })
  writeFileSync(join(profile.configDir, 'preferences.json'), JSON.stringify({ name: 'Ada', notes: `- ${ACCOUNT_NOTE}` }))
  const { app, window, pageErrors } = await launch()
  await completeOnboardingWithFakeLlm(window, llm)

  const root = workspaceRoot(profile.configDir, profile.home)
  // Two projects whose sessions have saved notes (MEMORY.md as project_memory_append writes it).
  const betaDir = await createProject(app, window, root, profile.home, 'Beta')
  writeFileSync(join(betaDir, 'MEMORY.md'), ['## 2026-11-09T10:00:00.000Z — Beta work [fact]', '', 'BETA-ONLY note.', ''].join('\n'))
  const alphaDir = await createProject(app, window, root, profile.home, 'Alpha')
  writeFileSync(join(alphaDir, 'MEMORY.md'), [
    '## 2026-11-09T10:00:00.000Z — Explore login [decision]', '', 'Use the staging account for login tests.', '',
    '## 2026-11-09T11:00:00.000Z — Fix CI [gotcha]', '', 'The consent page needs a JS click.', '',
    '## 2026-11-09T12:00:00.000Z — Notes', '', 'Release on Fridays.', '',
  ].join('\n'))

  // Settings → Memory lists Alpha's entries only, with type and writer.
  await openProjectSettings(window, 'memory')
  await expect(entry(window, 'Use the staging account')).toContainText('Decision')
  await expect(entry(window, 'Use the staging account')).toContainText("from session 'Explore login'")
  await expect(entry(window, 'The consent page')).toContainText('Gotcha')
  await expect(window.getByRole('list', { name: 'Workstream memory' }).getByText('BETA-ONLY')).toHaveCount(0)
  const useAccount = window.getByRole('switch', { name: 'Use account memory' })
  await expect(useAccount).toBeChecked()
  await window.screenshot({ path: test.info().outputPath('project-memory.png') })

  // Edit: the entry changes on disk and is marked as saved by you.
  await entry(window, 'Use the staging account').getByRole('button', { name: /^Edit memory:/ }).click()
  const editor = window.getByRole('textbox', { name: 'Memory text' })
  await editor.fill('Use the EDITED staging account for login tests.')
  // The entry's own Save (the Instructions above have one too)
  await editor.locator('xpath=ancestor::li[1]').getByRole('button', { name: 'Save', exact: true }).click()
  await expect(entry(window, 'EDITED staging account')).toContainText('saved by you')
  await expect(entry(window, 'EDITED staging account')).toContainText('Decision')
  expect(readFileSync(join(alphaDir, 'MEMORY.md'), 'utf-8')).toContain('Use the EDITED staging account for login tests.')

  // Delete one entry.
  await entry(window, 'Release on Fridays').getByRole('button', { name: /^Delete memory:/ }).click()
  await window.getByTestId('confirm-dialog').getByRole('button', { name: 'Delete', exact: true }).click()
  await expect(entry(window, 'Release on Fridays')).toHaveCount(0)
  expect(readFileSync(join(alphaDir, 'MEMORY.md'), 'utf-8')).not.toContain('Release on Fridays')

  // Use account memory off, saved on the project.
  await useAccount.click()
  await expect(useAccount).not.toBeChecked()
  await expect.poll(() => readJson(join(alphaDir, 'config.json')).useAccountMemory).toBe(false)
  await window.screenshot({ path: test.info().outputPath('project-memory-edited.png') })
  await closeProjectSettings(window)

  // A new session in Alpha: the edited memory, no account memory, no Beta memory.
  const alphaBody = (await sessionInProject(window, 'Alpha', 'First Alpha message')).body
  expect(systemPromptText(alphaBody)).toContain('Use the EDITED staging account for login tests.')
  const alpha = allMessagesText(alphaBody)
  expect(alpha).not.toContain('Use the staging account for login tests.')
  expect(alpha).not.toContain('Release on Fridays')
  expect(alpha).not.toContain(ACCOUNT_NOTE)
  expect(alpha).not.toContain('BETA-ONLY')

  // A new session in Beta: its own memory and the account memory, nothing from Alpha.
  const betaBody = (await sessionInProject(window, 'Beta', 'First Beta message')).body
  expect(systemPromptText(betaBody)).toContain('BETA-ONLY note.')
  expect(systemPromptText(betaBody)).toContain(ACCOUNT_NOTE)
  const beta = allMessagesText(betaBody)
  expect(beta).not.toContain('EDITED staging account')
  expect(beta).not.toContain('consent page')

  // Clear project memory: cancelling the confirmation keeps it, accepting empties it.
  await openProject(window, 'Alpha')
  await openProjectSettings(window, 'memory')
  await expect(entry(window, 'The consent page')).toBeVisible()
  const confirm = window.getByTestId('confirm-dialog')
  await window.getByRole('button', { name: 'Clear workstream memory' }).click()
  await expect(confirm).toContainText('Clear all memory of Alpha?')
  await confirm.getByRole('button', { name: 'Cancel', exact: true }).click()
  await expect(confirm).toHaveCount(0)
  await expect(entry(window, 'The consent page')).toBeVisible()
  await window.getByRole('button', { name: 'Clear workstream memory' }).click()
  await confirm.getByRole('button', { name: 'Clear workstream memory', exact: true }).click()
  await expect(window.getByText('Nothing remembered yet.', { exact: false })).toBeVisible()
  expect(readFileSync(join(alphaDir, 'MEMORY.md'), 'utf-8')).toBe('')
  // Beta's memory is untouched.
  expect(readFileSync(join(betaDir, 'MEMORY.md'), 'utf-8')).toContain('BETA-ONLY note.')
  await closeProjectSettings(window)

  const cleared = allMessagesText((await sessionInProject(window, 'Alpha', 'Second Alpha message')).body)
  expect(cleared).not.toContain('EDITED staging account')
  expect(cleared).not.toContain('consent page')

  expect(pageErrors).toEqual([])
})
