/**
 * Per-project tools (PRJ-08, issue #210).
 *
 * The project's Settings tab has a Tools section listing the workspace's sources and
 * skills, all on to start. A source switched off for the project is not offered in its
 * sessions and is still offered outside the project. With "Only the ones I switched on",
 * a skill added later is off for the project (and still offered outside it).
 *
 * Set PRJ08_SCREENSHOTS to a folder to save screenshots of each step.
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { startFakeLlmServer, type FakeLlmServer } from './support/fake-llm-server'
import { completeOnboardingWithFakeLlm, composer } from './support/setup'

let llm: FakeLlmServer

test.beforeEach(async () => {
  llm = await startFakeLlmServer({ reply: 'Done.' })
})

test.afterEach(async () => {
  await llm.close()
})

function write(path: string, content: string): void {
  mkdirSync(join(path, '..'), { recursive: true })
  writeFileSync(path, content)
}

function workspaceRoot(configDir: string): string {
  const config = JSON.parse(readFileSync(join(configDir, 'config.json'), 'utf-8')) as { workspaces: Array<{ rootPath: string }> }
  return config.workspaces[0]!.rootPath
}

function addSource(root: string, slug: string, name: string): void {
  write(join(root, 'sources', slug, 'config.json'), JSON.stringify({
    id: `${slug}_1`, slug, name, type: 'mcp', provider: 'fake', enabled: true,
    mcp: { transport: 'stdio', command: 'node', args: ['--version'], authType: 'none' },
    connectionStatus: 'connected',
  }, null, 2))
}

function addSkill(root: string, slug: string, name: string): void {
  write(join(root, 'skills', slug, 'SKILL.md'), `---\nname: ${name}\ndescription: ${name} for the team\n---\nDo the ${name.toLowerCase()}.\n`)
}

function projectConfig(root: string, name: string): { tools?: { sources?: { switches?: Record<string, boolean> }; skills?: { onlySwitchedOn?: boolean; switches?: Record<string, boolean> } } } {
  const dir = join(root, 'projects')
  const slug = readdirSync(dir).find(s => existsSync(join(dir, s, 'config.json')) && JSON.parse(readFileSync(join(dir, s, 'config.json'), 'utf-8')).name === name)
  return slug ? JSON.parse(readFileSync(join(dir, slug, 'config.json'), 'utf-8')) : {}
}

async function shot(window: Page, name: string) {
  const dir = process.env.PRJ08_SCREENSHOTS
  if (dir) await window.screenshot({ path: join(dir, `${name}.png`) })
}

const slashMenu = (window: Page) => window.getByRole('listbox', { name: 'Slash commands' })

/** What the composer offers: the Sources menu, then the `/` menu. */
async function expectOffered(window: Page, offered: { sources: string[]; notSources: string[]; skills: string[]; notSkills: string[] }) {
  await window.getByRole('button', { name: 'Choose Sources' }).click()
  const search = window.getByRole('textbox', { name: 'Search sources...' })
  await expect(search).toBeVisible()
  for (const name of offered.sources) await expect(window.getByRole('button', { name, exact: true })).toBeVisible()
  for (const name of offered.notSources) await expect(window.getByRole('button', { name, exact: true })).toHaveCount(0)
  await search.press('Escape')
  await expect(search).toBeHidden()

  await composer(window).click()
  await window.keyboard.type('/')
  await expect(slashMenu(window)).toBeVisible()
  // Skills are listed by their command (MSH-18): `/draft-notes`
  for (const name of offered.skills) await expect(slashMenu(window).getByRole('option', { name: new RegExp(`^/${name}\\b`) })).toBeVisible()
  for (const name of offered.notSkills) await expect(slashMenu(window).getByRole('option', { name: new RegExp(`^/${name}\\b`) })).toHaveCount(0)
  await window.keyboard.press('Escape')
  await composer(window).click()
  await window.keyboard.press('ControlOrMeta+A')
  await window.keyboard.press('Backspace')
}

test('a project narrows the sources and skills its sessions are offered (PRJ-08)', async ({ launch, profile }) => {
  test.setTimeout(240_000)
  const first = await launch()
  await completeOnboardingWithFakeLlm(first.window, llm)
  await first.app.close()

  const root = workspaceRoot(profile.configDir)
  addSource(root, 'alpha-docs', 'Alpha docs')
  addSource(root, 'beta-tracker', 'Beta tracker')
  addSkill(root, 'draft-notes', 'Draft Notes')

  const { window, pageErrors } = await launch()

  // A project; its Settings tab lists every source and skill, all on.
  await window.getByRole('button', { name: 'Projects', exact: true }).first().click()
  await window.getByRole('button', { name: 'New project' }).first().click()
  await window.getByRole('button', { name: /^Start from scratch/ }).click()
  await window.getByPlaceholder('Project name').fill('Release')
  await window.getByRole('button', { name: 'Create', exact: true }).click()
  await expect(window.getByRole('heading', { name: 'Release' })).toBeVisible()
  await window.getByRole('button', { name: 'Settings', exact: true, pressed: false }).filter({ hasText: 'Settings' }).click()

  const tools = window.getByTestId('project-tools')
  await expect(tools).toBeVisible()
  const sources = window.getByRole('group', { name: 'Sources' })
  const skills = window.getByRole('group', { name: 'Skills' })
  await expect(sources.getByRole('switch', { name: 'Alpha docs' })).toBeChecked()
  await expect(sources.getByRole('switch', { name: 'Beta tracker' })).toBeChecked()
  await expect(skills.getByRole('switch', { name: 'Draft Notes' })).toBeChecked()
  await expect(skills.getByRole('switch', { name: 'Skills: Only the ones I switched on' })).not.toBeChecked()

  // Switch Beta tracker off, and keep new skills off.
  await sources.getByRole('switch', { name: 'Beta tracker' }).click()
  await expect(sources.getByRole('switch', { name: 'Beta tracker' })).not.toBeChecked()
  await expect.poll(() => projectConfig(root, 'Release').tools?.sources?.switches?.['beta-tracker']).toBe(false)
  await skills.getByRole('switch', { name: 'Skills: Only the ones I switched on' }).click()
  // Every skill on at that moment is pinned on, the ones included with Nexgile (SKL-06) too
  await expect.poll(() => projectConfig(root, 'Release').tools?.skills).toMatchObject({ onlySwitchedOn: true, switches: { 'draft-notes': true, 'wcag-audit': true } })

  // A skill added now is off for the project.
  addSkill(root, 'weekly-report', 'Weekly Report')
  await expect(skills.getByRole('switch', { name: 'Weekly Report' })).toBeVisible({ timeout: 30_000 })
  await expect(skills.getByRole('switch', { name: 'Weekly Report' })).not.toBeChecked()
  await expect(skills.getByRole('switch', { name: 'Draft Notes' })).toBeChecked()
  await tools.scrollIntoViewIfNeeded()
  await shot(window, '01-project-tools')

  // In the project's session: Beta tracker and Weekly Report are not offered.
  await window.getByRole('button', { name: 'Sessions', exact: true }).click()
  // A new project opens on its Chat while Threads is on (THR-02): sessions are on the Sessions tab.
  await window.getByTestId('project-tabs').getByRole('button', { name: 'Sessions', exact: true }).click()
  await window.getByRole('button', { name: 'New session in Release' }).filter({ hasText: 'New session in Release' }).click()
  await expect(window.getByRole('button', { name: 'Send message' })).toBeVisible()
  await window.getByRole('button', { name: 'Choose Sources' }).click()
  await shot(window, '02-project-session-sources')
  await window.getByRole('textbox', { name: 'Search sources...' }).press('Escape')
  await expectOffered(window, { sources: ['Alpha docs'], notSources: ['Beta tracker'], skills: ['draft-notes'], notSkills: ['weekly-report'] })

  // Outside the project both are offered.
  await window.locator('[data-tutorial="new-chat-button"]').click()
  await expect(window.getByRole('button', { name: 'Send message' })).toBeVisible()
  await expectOffered(window, { sources: ['Alpha docs', 'Beta tracker'], notSources: [], skills: ['draft-notes', 'weekly-report'], notSkills: [] })
  await window.getByRole('button', { name: 'Choose Sources' }).click()
  await shot(window, '03-outside-project-sources')
  await window.getByRole('textbox', { name: 'Search sources...' }).press('Escape')

  expect(pageErrors).toEqual([])
})
