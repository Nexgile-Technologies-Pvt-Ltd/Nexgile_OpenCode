/**
 * Settings → Skills (SKL-05), end to end: each skill's choice changes what the agent's request
 * holds (Name only keeps the name without the description, Only when I type /name leaves the
 * skill out while `/name` still runs it), a malformed SKILL.md shows under Problems with Open
 * file at its line, and a skill list size of 2,000 gives the counts line and a list within it.
 *
 * The app runs the Pi backend against the fake model; assertions about what the agent sees read
 * the requests the fake model recorded.
 */
import { copyFileSync, existsSync, mkdirSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { lastUserText, startFakeLlmServer, type FakeLlmServer, type RecordedRequest } from './support/fake-llm-server'
import { completeOnboardingWithFakeLlm, composer } from './support/setup'

const REPLY = 'Done.'
let llm: FakeLlmServer

test.beforeEach(async () => {
  llm = await startFakeLlmServer({ reply: REPLY })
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

function writeSkill(skillsDir: string, slug: string, description: string): void {
  mkdirSync(join(skillsDir, slug), { recursive: true })
  writeFileSync(join(skillsDir, slug, 'SKILL.md'), `---\nname: ${slug}\ndescription: ${JSON.stringify(description)}\n---\nSteps for ${slug}.\n`)
}

async function openSkillsSettings(window: Page): Promise<void> {
  await window.getByRole('button', { name: 'Nexgile Code menu' }).click()
  await window.getByRole('menuitem', { name: 'Settings', exact: true }).hover()
  await window.getByRole('menuitem', { name: 'Skills', exact: true }).click()
  await expect(window.getByRole('heading', { name: 'Skills', exact: true })).toBeVisible()
}

async function chooseState(window: Page, slug: string, option: string): Promise<void> {
  await window.locator(`[data-skill-state-select="${slug}"]`).click()
  await window.getByRole('option', { name: option, exact: true }).click()
  await expect(window.locator(`[data-skill-row="${slug}"]`)).toHaveAttribute('data-skill-state', /.+/)
}

const agentTurns = () => llm.requests.filter(r => r.body?.stream === true && Array.isArray(r.body?.tools) && r.body.tools.length > 0)

async function send(window: Page, text: string, match = text): Promise<RecordedRequest> {
  await composer(window).click()
  await window.keyboard.type(text)
  await window.keyboard.press('Escape')
  await window.getByRole('button', { name: 'Send message' }).click()
  let found: RecordedRequest | undefined
  await expect.poll(() => {
    found = agentTurns().find(r => lastUserText(r.body).includes(match))
    return !!found
  }, { timeout: 90_000 }).toBe(true)
  await expect(window.getByRole('button', { name: 'Stop response' })).toHaveCount(0, { timeout: 90_000 })
  return found!
}

/** The `<available_skills>` block of a request, tags included. */
function skillBlock(text: string): string {
  const start = text.indexOf('<available_skills>')
  const end = text.indexOf('</available_skills>')
  return start >= 0 && end > start ? text.slice(start, end + '</available_skills>'.length) : ''
}

test('Settings → Skills: Name only, Slash only, Problems with Open file at the line, skill list size', async ({ launch, profile }) => {
  test.setTimeout(300_000)
  const { app, window, pageErrors } = await launch()
  await completeOnboardingWithFakeLlm(window, llm)

  const skillsDir = join(workspaceRoot(profile.configDir), 'skills')
  writeSkill(skillsDir, 'alpha-notes', 'ALPHA-DESC-41: use when the user asks for release notes.')
  writeSkill(skillsDir, 'beta-review', 'BETA-DESC-72: use when the user asks for a code review.')
  writeSkill(skillsDir, 'gamma-deploy', 'GAMMA-DESC-93: use when the user asks to deploy.')
  for (let i = 0; i < 30; i++) {
    writeSkill(skillsDir, `filler-${String(i).padStart(2, '0')}`, `FILLER-DESC: use for chore number ${i}, ${'with extra words '.repeat(6)}`)
  }
  // A malformed SKILL.md: the YAML error is reported at line 4
  mkdirSync(join(skillsDir, 'broken-skill'), { recursive: true })
  writeFileSync(join(skillsDir, 'broken-skill', 'SKILL.md'), '---\nname: broken-skill\ndescription: [unclosed\nmore: text\n---\nBody\n')
  // A SKILL.md that is a folder: there is no file to open, so the row offers Show folder
  mkdirSync(join(skillsDir, 'folder-skill', 'SKILL.md'), { recursive: true })
  // Record what the file manager is asked to show instead of opening one
  await app.evaluate(({ ipcMain }) => {
    const shown: string[] = []
    ;(globalThis as { __shownInFolder?: string[] }).__shownInFolder = shown
    ipcMain.removeHandler('__shell:showItemInFolder')
    ipcMain.handle('__shell:showItemInFolder', (_event, path: string) => { shown.push(path) })
  })

  await openSkillsSettings(window)
  const dialog = window.getByRole('dialog', { name: 'Settings' })
  await expect(dialog.locator('[data-skill-row="alpha-notes"]')).toBeVisible()

  // Problems (2): the broken skill, with Open file at its line, and the folder SKILL.md
  await expect(dialog.getByText('Problems (2)')).toBeVisible()
  const problem = dialog.locator('[data-skill-problem="broken-skill"]')
  await expect(problem).toContainText('broken-skill — not loaded: its front matter is not valid YAML')
  await expect(problem).toContainText('line 4')
  await expect(problem.getByRole('button', { name: 'Open SKILL.md at line 4' })).toBeVisible()
  const folderProblem = dialog.locator('[data-skill-problem="folder-skill"]')
  await expect(folderProblem).toContainText('its SKILL.md is a folder, not a file')
  await expect(folderProblem.getByRole('button', { name: /^Open/ })).toHaveCount(0)
  await folderProblem.getByRole('button', { name: 'Show SKILL.md in the file manager' }).click()
  await expect.poll(() => app.evaluate(() => (globalThis as { __shownInFolder?: string[] }).__shownInFolder ?? []))
    .toEqual([join(skillsDir, 'folder-skill', 'SKILL.md')])

  // Choices: Name only, Only when I type /gamma-deploy; every filler Name only isn't needed: the budget does it
  await chooseState(window, 'beta-review', 'Name only')
  await expect(dialog.locator('[data-skill-row="beta-review"]')).toHaveAttribute('data-skill-state', 'name-only')
  await chooseState(window, 'gamma-deploy', 'Only when I type /gamma-deploy')
  await expect(dialog.locator('[data-skill-row="gamma-deploy"]')).toHaveAttribute('data-skill-state', 'slash-only')
  await expect(dialog.locator('[data-skill-row="gamma-deploy"] [data-skill-badge="state"]')).toHaveText('Only /gamma-deploy')

  // Skill list size 2,000: the counts line
  const size = dialog.getByTestId('skill-list-size')
  await size.fill('2000')
  await size.press('Enter')
  await expect(dialog.getByTestId('skill-list-counts')).toContainText('(skill list size 2,000 characters)')
  await expect(dialog.getByTestId('skill-list-counts')).toContainText(/\d+ skills? listed in full, \d+ by name only, \d+ not listed/)
  await dialog.locator('[data-skill-row="alpha-notes"]').scrollIntoViewIfNeeded()
  await window.screenshot({ path: test.info().outputPath('skl-05-settings.png') })
  await dialog.getByTestId('skill-list-counts').scrollIntoViewIfNeeded()
  await window.screenshot({ path: test.info().outputPath('skl-05-list-size.png') })

  // Open file: the editor opens SKILL.md (the Settings dialog closes)
  await problem.scrollIntoViewIfNeeded()
  await problem.getByRole('button', { name: 'Open SKILL.md at line 4' }).click()
  await expect(dialog).toBeHidden()
  await expect(window.getByRole('tab', { name: /SKILL\.md/ }).first()).toBeVisible({ timeout: 15_000 })
  await window.waitForTimeout(500)
  await window.screenshot({ path: test.info().outputPath('skl-05-open-file.png') })

  // The request: Name only without its description, Slash only not at all, within 2,000 characters
  await window.getByRole('navigation', { name: 'Navigation' }).getByRole('button', { name: /^New\b/ }).click()
  await expect(window.getByRole('button', { name: 'Send message' })).toBeVisible()
  const first = await send(window, 'Summarize the repo please')
  const text = lastUserText(first.body)
  const block = skillBlock(text)
  expect(block).not.toBe('')
  expect(block.length).toBeLessThanOrEqual(2_000)
  expect(block).toContain('<name>beta-review</name>')
  expect(block).not.toContain('BETA-DESC-72')
  expect(block).not.toContain('gamma-deploy')
  expect(text).not.toContain('GAMMA-DESC-93')
  expect(block).toMatch(/<more_skills count="\d+">/)

  // `/gamma-deploy` still runs the Slash only skill
  const slash = await send(window, '/gamma-deploy ship it', 'ship it')
  expect(lastUserText(slash.body)).toContain(join(skillsDir, 'gamma-deploy', 'SKILL.md'))
  await window.screenshot({ path: test.info().outputPath('skl-05-chat.png') })

  // Add Skill → Write it myself: a SKILL.md stub that loads; Delete asks first
  await openSkillsSettings(window)
  await dialog.getByRole('button', { name: 'Add Skill' }).click()
  const create = window.getByTestId('create-skill-dialog')
  await create.getByPlaceholder(/my-skill-name/).fill('release-checklist')
  await create.getByPlaceholder(/Describe when this skill/).fill('Use when preparing a release.')
  await window.screenshot({ path: test.info().outputPath('skl-05-add-skill.png') })
  await create.getByRole('button', { name: 'Create' }).click()
  await expect.poll(() => existsSync(join(skillsDir, 'release-checklist', 'SKILL.md'))).toBe(true)
  await expect(window.getByRole('tab', { name: /SKILL\.md/ }).first()).toBeVisible()
  await openSkillsSettings(window)
  const created = dialog.locator('[data-skill-row="release-checklist"]')
  await expect(created).toContainText('Use when preparing a release.')
  await created.getByRole('button', { name: 'Delete skill' }).click()
  await expect(window.getByText('Are you sure you want to delete the skill "release-checklist"? This action cannot be undone.')).toBeVisible()
  await window.getByRole('button', { name: 'Delete', exact: true }).click()
  await expect(created).toHaveCount(0)
  expect(existsSync(join(skillsDir, 'release-checklist'))).toBe(false)

  // Screenshots for the issue
  const shots = '/mnt/project-files/wave1-track1'
  if (existsSync('/mnt/project-files')) {
    mkdirSync(shots, { recursive: true })
    for (const name of ['skl-05-settings.png', 'skl-05-list-size.png', 'skl-05-open-file.png', 'skl-05-chat.png', 'skl-05-add-skill.png']) {
      copyFileSync(test.info().outputPath(name), join(shots, name))
    }
  }
  expect(pageErrors).toEqual([])
})
