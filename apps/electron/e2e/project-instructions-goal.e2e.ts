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
  await window.getByRole('button', { name: 'Projects', exact: true }).first().click()
  await window.getByRole('button', { name: 'New project' }).first().click()
  await window.getByRole('button', { name: /^Start from scratch/ }).click()
  await window.getByPlaceholder('Project name').fill(PROJECT)
  await window.getByLabel('Instructions').fill('Use British spelling.')
  await window.getByRole('button', { name: 'Create', exact: true }).click()
  await expect(window.getByRole('heading', { name: PROJECT })).toBeVisible()

  // The sections, in Cowork's order, with Threads' Chat, Threads and Overview while it is on (THR-01).
  const tabs = ['Sessions', 'Chat', 'Threads', 'Overview', 'Instructions', 'Context', 'Scheduled tasks', 'Memory', 'Settings']
  const tabBar = window.getByRole('button', { name: 'Sessions', exact: true }).locator('xpath=..')
  await expect(tabBar.getByRole('button')).toHaveText(tabs)

  // Instructions: the saved text is there, with its count.
  await window.getByTestId('project-tabs').getByRole('button', { name: 'Instructions', exact: true }).click()
  const instructions = window.getByRole('textbox', { name: 'Instructions' })
  await expect(instructions).toHaveValue('Use British spelling.')
  await expect(window.getByText('21 of 16,000 characters')).toBeVisible()

  // Over 16,000 characters: refused with a message saying how much to remove.
  await instructions.fill('x'.repeat(16_040))
  await expect(window.getByRole('alert').filter({ hasText: 'Instructions can be up to 16,000 characters. Remove 40 to save them.' })).toBeVisible()
  await expect(window.getByRole('button', { name: 'Save', exact: true })).toBeDisabled()
  await window.getByRole('button', { name: 'Save', exact: true }).scrollIntoViewIfNeeded()
  await window.screenshot({ path: test.info().outputPath('instructions-too-long.png') })

  // Empty: Start from the template fills in the five headings; Save keeps them.
  await instructions.fill('')
  await window.getByRole('button', { name: 'Start from the template' }).click()
  const template = await instructions.inputValue()
  expect(template.match(/^## /gm)).toHaveLength(5)
  expect(template).toContain('## What this project is for')
  expect(template).toContain('## What needs my go-ahead')
  await instructions.fill(template.replace('The goal, who it is for, and what done looks like.', 'Our public pricing page.'))
  await window.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(window.getByText('Instructions saved')).toBeVisible()

  const config = JSON.parse(readFileSync(join(profile.configDir, 'config.json'), 'utf-8'))
  const root = String(config.workspaces[0].rootPath).replace(/^~(?=$|[\\/])/, profile.home)
  const projectDir = join(root, 'projects', readdirSync(join(root, 'projects'))[0]!)
  const stored = () => JSON.parse(readFileSync(join(projectDir, 'config.json'), 'utf-8'))
  // Still stored as `details`.
  expect(stored().details).toContain('Our public pricing page.')
  const savedInstructions: string = stored().details

  // Context: the folder, the files and the links.
  await window.getByRole('button', { name: 'Context', exact: true }).click()
  await expect(window.getByText('No folder yet', { exact: false })).toBeVisible()
  await expect(window.getByText('Nothing here yet. Add files or a folder', { exact: false })).toBeVisible()
  await expect(window.getByText('No links yet', { exact: false })).toBeVisible()

  // Settings: Goal (one line). "Details" is no longer here.
  await window.getByRole('button', { name: 'Settings', exact: true }).filter({ hasText: 'Settings' }).click()
  await expect(window.getByText('Details (system prompt instructions)')).toHaveCount(0)
  await window.getByPlaceholder('e.g. Launch the new pricing page by June').fill(GOAL)
  await window.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(window.getByText('Project saved')).toBeVisible()
  expect(stored().goal).toBe(GOAL)
  // Saving Settings leaves the instructions alone.
  expect(stored().details).toContain('Our public pricing page.')

  // The goal shows in the header.
  await expect(window.getByTestId('project-goal')).toHaveText(`Goal: ${GOAL}`)
  await window.screenshot({ path: test.info().outputPath('project-goal-header.png') })

  // A project saved before the limit keeps longer instructions; other edits still save.
  const legacy = stored()
  legacy.details = 'L'.repeat(17_000)
  writeFileSync(join(projectDir, 'config.json'), JSON.stringify(legacy, null, 2))
  await window.getByTestId('project-tabs').getByRole('button', { name: 'Instructions', exact: true }).click()
  await window.getByRole('button', { name: 'Settings', exact: true }).filter({ hasText: 'Settings' }).click()
  await window.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(window.getByText('Project saved').first()).toBeVisible()
  expect(stored().details).toHaveLength(17_000)
  writeFileSync(join(projectDir, 'config.json'), JSON.stringify({ ...stored(), details: savedInstructions }, null, 2))

  // A new session in the project gets the goal and the instructions in its system prompt.
  await window.getByRole('button', { name: 'Sessions', exact: true }).click()
  // A new project opens on its Chat while Threads is on (THR-02): sessions are on the Sessions tab.
  await window.getByTestId('project-tabs').getByRole('button', { name: 'Sessions', exact: true }).click()
  await window.getByRole('button', { name: `New session in ${PROJECT}` }).filter({ hasText: `New session in ${PROJECT}` }).click()
  await sendPrompt(window, 'What is this project aiming at?')
  await expect(transcriptMessage(window, REPLY)).toHaveText(REPLY, { timeout: 90_000 })
  const chat = llm.requests.find(r => r.body?.stream === true && systemPromptText(r.body).includes('<project_context'))
  expect(chat, 'a chat request carrying the project context').toBeDefined()
  const prompt = systemPromptText(chat!.body)
  expect(prompt).toContain(`Goal: ${GOAL}`)
  expect(prompt).toContain('Our public pricing page.')

  expect(first.pageErrors).toEqual([])
})
