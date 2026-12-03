/**
 * PRJ-02 (issue #204): the project page's sections and labels follow Cowork's, plus a Goal.
 *
 * - Sections: Sessions, Instructions, Context (folder, files, links), Scheduled tasks,
 *   Memory, Settings. "Details" is now Instructions, and a project's saved text stays.
 * - Instructions over 16,000 characters are refused with a clear message; Start from the
 *   template fills in five headings.
 * - The Goal shows in the header and reaches the system prompt of new sessions.
 */
import { readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from './support/fixtures'
import { startFakeLlmServer, systemPromptText, type FakeLlmServer } from './support/fake-llm-server'
import { completeOnboardingWithFakeLlm, sendPrompt, transcriptMessage } from './support/setup'
import { closeProjectSettings, newProjectChat, openProjectPanel, openProjectSettings } from './support/project-page'
import { useExistingFolder } from './support/new-project'

const REPLY = 'Working toward the goal.'
const PROJECT = 'Pricing'
const GOAL = 'Launch the new pricing page by June'

let llm: FakeLlmServer

test.beforeEach(async () => {
  llm = await startFakeLlmServer({ reply: REPLY })
})

test.afterEach(async () => {
  await llm.close()
})

test('project page: Cowork sections, Instructions with limit and template, Goal in header and prompt (PRJ-02)', async ({ launch, profile }) => {
  test.setTimeout(240_000)
  const first = await launch()
  const { window } = first
  await completeOnboardingWithFakeLlm(window, llm)

  // A project made with instructions (the old "Details") in the New project form.
  await window.getByRole('button', { name: 'Workstreams', exact: true }).first().click()
  await window.getByRole('button', { name: 'New workstream' }).first().click()
  await useExistingFolder(first.app, window, join(profile.home, PROJECT))
  await window.getByPlaceholder('Workstream name').fill(PROJECT)
  await window.getByLabel('Instructions').fill('Use British spelling.')
  await window.getByRole('button', { name: 'Create', exact: true }).click()
  await expect(window.getByRole('heading', { name: PROJECT })).toBeVisible()

  // The project's Settings pop-up, with its sections in order (Thread approvals and Notifications while Threads is on).
  await openProjectSettings(window, 'memory')
  await expect(window.getByTestId('project-settings-nav').getByRole('button')).toHaveText(['General', 'Memory', 'Environment', 'Tools', 'Thread approvals', 'Usage', 'Notifications', 'Advanced'])

  // Instructions (Settings → Memory): the saved text is there, with its count.
  const memory = window.getByTestId('project-settings-page-memory')
  const instructions = memory.getByRole('textbox', { name: 'Instructions' })
  await expect(instructions).toHaveValue('Use British spelling.')
  await expect(window.getByText('21 of 16,000 characters')).toBeVisible()

  // Over 16,000 characters: refused with a message saying how much to remove.
  await instructions.fill('x'.repeat(16_040))
  await expect(window.getByRole('alert').filter({ hasText: 'Instructions can be up to 16,000 characters. Remove 40 to save them.' })).toBeVisible()
  await expect(memory.getByRole('button', { name: 'Save', exact: true }).first()).toBeDisabled()
  await memory.getByRole('button', { name: 'Save', exact: true }).first().scrollIntoViewIfNeeded()
  await window.screenshot({ path: test.info().outputPath('instructions-too-long.png') })

  // Empty: Start from the template fills in the five headings; Save keeps them.
  await instructions.fill('')
  await window.getByRole('button', { name: 'Start from the template' }).click()
  const template = await instructions.inputValue()
  expect(template.match(/^## /gm)).toHaveLength(5)
  expect(template).toContain('## What this workstream is for')
  expect(template).toContain('## What needs my go-ahead')
  await instructions.fill(template.replace('The goal, who it is for, and what done looks like.', 'Our public pricing page.'))
  await memory.getByRole('button', { name: 'Save', exact: true }).first().click()
  await expect(window.getByText('Instructions saved')).toBeVisible()
  await closeProjectSettings(window)

  const config = JSON.parse(readFileSync(join(profile.configDir, 'config.json'), 'utf-8'))
  const root = String(config.workspaces[0].rootPath).replace(/^~(?=$|[\\/])/, profile.home)
  const projectDir = join(root, 'projects', readdirSync(join(root, 'projects'))[0]!)
  const stored = () => JSON.parse(readFileSync(join(projectDir, 'config.json'), 'utf-8'))
  // Still stored as `details`.
  expect(stored().details).toContain('Our public pricing page.')
  const savedInstructions: string = stored().details

  // The Library panel: the files and the links; the folder it was made from is under Settings → Environment.
  await openProjectPanel(window, 'library')
  await expect(window.getByText('Nothing here yet. Add files or a folder', { exact: false })).toBeVisible()
  await expect(window.getByText('No links yet', { exact: false })).toBeVisible()
  await openProjectSettings(window, 'environment')
  const environment = window.getByTestId('project-settings-page-environment')
  await expect(environment.getByTestId('project-settings-folder-kind')).toHaveText('Folder')
  await expect(environment.getByText('No folder yet', { exact: false })).toHaveCount(0)

  // Settings → General: Goal (one line). "Details" is no longer here.
  await openProjectSettings(window, 'general')
  const general = window.getByTestId('project-settings-page-general')
  await expect(window.getByText('Details (system prompt instructions)')).toHaveCount(0)
  await general.getByPlaceholder('e.g. Launch the new pricing page by June').fill(GOAL)
  await general.getByRole('button', { name: 'Save', exact: true }).first().click()
  await expect(window.getByText('Workstream saved')).toBeVisible()
  expect(stored().goal).toBe(GOAL)
  // Saving Settings leaves the instructions alone.
  expect(stored().details).toContain('Our public pricing page.')

  // The goal shows under the project's name in its empty chat.
  await closeProjectSettings(window)
  await expect(window.getByTestId('project-chat-empty')).toContainText(GOAL)
  await window.screenshot({ path: test.info().outputPath('project-goal-header.png') })

  // A project saved before the limit keeps longer instructions; other edits still save.
  const legacy = stored()
  legacy.details = 'L'.repeat(17_000)
  writeFileSync(join(projectDir, 'config.json'), JSON.stringify(legacy, null, 2))
  await openProjectSettings(window, 'general')
  await general.getByRole('button', { name: 'Save', exact: true }).first().click()
  await expect(window.getByText('Workstream saved').first()).toBeVisible()
  await closeProjectSettings(window)
  expect(stored().details).toHaveLength(17_000)
  writeFileSync(join(projectDir, 'config.json'), JSON.stringify({ ...stored(), details: savedInstructions }, null, 2))

  // A new session in the project gets the goal and the instructions in its system prompt.
  // A new session in the project: New chat in its Threads panel
  await newProjectChat(window)
  await sendPrompt(window, 'What is this project aiming at?')
  await expect(transcriptMessage(window, REPLY)).toHaveText(REPLY, { timeout: 90_000 })
  const chat = llm.requests.find(r => r.body?.stream === true && systemPromptText(r.body).includes('<project_context'))
  expect(chat, 'a chat request carrying the project context').toBeDefined()
  const prompt = systemPromptText(chat!.body)
  expect(prompt).toContain(`Goal: ${GOAL}`)
  expect(prompt).toContain('Our public pricing page.')

  expect(first.pageErrors).toEqual([])
})
