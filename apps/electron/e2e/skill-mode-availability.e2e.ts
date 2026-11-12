/**
 * SKL-09 (#186): mode availability of skills.
 *
 * - A skill whose front matter limits it to Debug (`modeSlugs: [debug]`) is not offered in Code:
 *   not in the `/` menu and not in the agent's skill list. In Debug it is offered in both.
 * - A skill in a mode's own folder (`~/.nexgile/skills-debug`, as in the Coding Agent) is Debug's
 *   alone in the same way.
 * - Settings → Skills shows a "Debug only" badge, and Mode availability opens the Coding Agent's
 *   "Configure Skill Modes" dialog (Any mode, or chosen modes), which writes the SKILL.md.
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { lastUserText, startFakeLlmServer, type FakeLlmServer, type RecordedRequest } from './support/fake-llm-server'
import { completeOnboardingWithFakeLlm, composer } from './support/setup'

let llm: FakeLlmServer

test.beforeEach(async () => {
  llm = await startFakeLlmServer({ reply: 'Done.' })
})

test.afterEach(async () => {
  await llm.close()
})

function workspaceRoot(configDir: string): string {
  const dir = join(configDir, 'workspaces')
  // A workspace's data folder: <slug>/.nexgile
  const workspace = readdirSync(dir).map(n => join(dir, n, '.nexgile')).find(p => existsSync(p) && statSync(p).isDirectory())
  if (!workspace) throw new Error(`No workspace under ${dir}`)
  return workspace
}

function writeSkill(skillsDir: string, slug: string, description: string, extra = ''): string {
  mkdirSync(join(skillsDir, slug), { recursive: true })
  const file = join(skillsDir, slug, 'SKILL.md')
  writeFileSync(file, `---\nname: ${slug}\ndescription: ${JSON.stringify(description)}\n${extra}---\nSteps for ${slug}.\n`)
  return file
}

const modeChip = (window: Page) => window.getByRole('button', { name: /^Mode: / })
const slashMenu = (window: Page) => window.getByRole('listbox', { name: 'Slash commands' })
const agentTurns = () => llm.requests.filter(r => r.body?.stream === true && Array.isArray(r.body?.tools) && r.body.tools.length > 0)

async function pickMode(window: Page, slug: string): Promise<void> {
  await modeChip(window).click()
  await window.locator(`[data-mode-option="${slug}"]`).click()
  await expect(modeChip(window)).toHaveAttribute('data-mode', slug)
}

async function openSlash(window: Page): Promise<void> {
  await composer(window).click()
  await window.keyboard.press('ControlOrMeta+A')
  await window.keyboard.press('Backspace')
  await window.keyboard.type('/')
  await expect(slashMenu(window)).toBeVisible()
}

/** Send `text`, and return everything the agent was sent with it (the skill list rides along). */
async function send(window: Page, text: string): Promise<string> {
  // The composer may capitalize the first word: match the marker at the end
  const marker = text.split(' ').pop()!
  await composer(window).click()
  await window.keyboard.press('ControlOrMeta+A')
  await window.keyboard.press('Backspace')
  await window.keyboard.type(text)
  await window.keyboard.press('Escape')
  await window.getByRole('button', { name: 'Send message' }).click()
  let found: RecordedRequest | undefined
  await expect.poll(() => {
    found = agentTurns().find(r => lastUserText(r.body).includes(marker))
    return !!found
  }, { timeout: 90_000 }).toBe(true)
  await expect(window.getByRole('button', { name: 'Stop response' })).toHaveCount(0, { timeout: 90_000 })
  return JSON.stringify(found!.body.messages)
}

test('SKL-09: a skill limited to Debug is not offered in Code; Configure Skill Modes', async ({ launch, profile }) => {
  test.setTimeout(300_000)
  const { window, pageErrors } = await launch()
  await completeOnboardingWithFakeLlm(window, llm)

  const skillsDir = join(workspaceRoot(profile.configDir), 'skills')
  const traceFile = writeSkill(skillsDir, 'trace-bug', 'TRACE-DESC-17: use to trace a failing test.', 'modeSlugs:\n  - debug\n')
  writeSkill(skillsDir, 'any-helper', 'ANY-DESC-29: use for anything.')
  // A mode's own folder (as in the Coding Agent): ~/.nexgile/skills-debug holds Debug's skills
  writeSkill(join(profile.configDir, 'skills-debug'), 'folder-trace', 'FOLDER-DESC-41: a Debug folder skill.')

  await window.locator('[data-tutorial="new-chat-button"]').first().click()
  await expect(modeChip(window)).toHaveAttribute('data-mode', 'code')

  // AC: in Code the Debug-only skill is not offered, in `/` or to the agent
  await openSlash(window)
  await expect(slashMenu(window).locator('[data-slash-command="skill:any-helper"]')).toBeAttached({ timeout: 30_000 })
  await expect(slashMenu(window).locator('[data-slash-command="skill:trace-bug"]')).toHaveCount(0)
  await expect(slashMenu(window).locator('[data-slash-command="skill:folder-trace"]')).toHaveCount(0)
  await window.keyboard.press('Escape')
  const inCode = await send(window, 'first in code CODE-17')
  expect(inCode).toContain('ANY-DESC-29')
  expect(inCode).not.toContain('TRACE-DESC-17')
  expect(inCode).not.toContain('FOLDER-DESC-41')

  // In Debug it is offered in both
  await pickMode(window, 'debug')
  await openSlash(window)
  await expect(slashMenu(window).locator('[data-slash-command="skill:trace-bug"]')).toBeAttached()
  await expect(slashMenu(window).locator('[data-slash-command="skill:folder-trace"]')).toBeAttached()
  await window.keyboard.press('Escape')
  const inDebug = await send(window, 'then in debug DEBUG-29')
  expect(inDebug).toContain('TRACE-DESC-17')
  expect(inDebug).toContain('FOLDER-DESC-41')

  // Settings → Skills: the badge and Mode availability
  await window.getByRole('button', { name: 'Nexgile Code menu' }).click()
  await window.getByRole('menuitem', { name: 'Settings', exact: true }).hover()
  await window.getByRole('menuitem', { name: 'Skills', exact: true }).click()
  const settings = window.getByRole('dialog', { name: 'Settings' })
  const traceRow = settings.locator('[data-skill-row="trace-bug"]')
  await expect(traceRow.locator('[data-skill-badge="modes"]')).toHaveText('Debug only')
  await expect(settings.locator('[data-skill-row="any-helper"] [data-skill-badge="modes"]')).toHaveCount(0)
  await expect(settings.locator('[data-skill-row="folder-trace"] [data-skill-badge="modes"]')).toHaveText('Debug only')

  await traceRow.getByRole('button', { name: 'Mode availability' }).click()
  const modes = window.getByTestId('skill-modes-dialog')
  await expect(modes.getByRole('heading', { name: 'Configure Skill Modes' })).toBeVisible()
  await expect(modes).toContainText('To keep your context light, we recommend only making skills available for the modes that need them.')
  await expect(modes.locator('[data-skill-mode-any]')).not.toBeChecked()
  await expect(modes.locator('[data-skill-mode-option="debug"]')).toBeChecked()
  await expect(modes.locator('[data-skill-mode-option="code"]')).not.toBeChecked()
  // Choosing a mode adds it; Any mode stays off
  await modes.locator('[data-skill-mode-option="code"]').check()
  await window.screenshot({ path: test.info().outputPath('skl09-configure-skill-modes.png') })
  await modes.getByRole('button', { name: 'Save' }).click()
  await expect(modes).toHaveCount(0)
  await expect(traceRow.locator('[data-skill-badge="modes"]')).toHaveText('Debug, Code only')
  expect(readFileSync(traceFile, 'utf-8')).toContain('modeSlugs:\n  - debug\n  - code\n---\nSteps for trace-bug.\n')
  await window.screenshot({ path: test.info().outputPath('skl09-skills-badge.png') })

  // Any mode clears the chosen modes: the badge goes and the file holds no mode list
  await traceRow.getByRole('button', { name: 'Mode availability' }).click()
  await modes.locator('[data-skill-mode-any]').check()
  await expect(modes.locator('[data-skill-mode-option="debug"]')).not.toBeChecked()
  await modes.getByRole('button', { name: 'Save' }).click()
  await expect(traceRow.locator('[data-skill-badge="modes"]')).toHaveCount(0)
  expect(readFileSync(traceFile, 'utf-8')).not.toContain('modeSlugs')

  // Cancel leaves the file alone
  const before = readFileSync(traceFile, 'utf-8')
  await traceRow.getByRole('button', { name: 'Mode availability' }).click()
  await modes.locator('[data-skill-mode-option="plan"]').check()
  await modes.getByRole('button', { name: 'Cancel' }).click()
  expect(readFileSync(traceFile, 'utf-8')).toBe(before)

  expect(pageErrors).toEqual([])
})
