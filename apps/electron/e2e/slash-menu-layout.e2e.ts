/**
 * MSH-18 (#124): the `/` menu in the Coding Agent's order and with its search.
 *
 * - Sections: Commands (`/btw`, `/context`, `/compact` first, then the other built-ins, command
 *   files and skills, `/memory` last), Modes, then this app's own sections (Agents, Steering).
 *   Permission levels, sub-agents and recent folders are not in the menu, nor is a separate
 *   "More commands" heading.
 * - Headers come from translations (German: "Befehle", "Modi").
 * - Search is fuzzy (characters in order) and a name typed in full comes first.
 */
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { startFakeLlmServer, type FakeLlmServer } from './support/fake-llm-server'
import { completeOnboardingWithFakeLlm, composer } from './support/setup'

let llm: FakeLlmServer

test.beforeEach(async () => {
  llm = await startFakeLlmServer({ reply: 'Menu reply.' })
})

test.afterEach(async () => {
  await llm.close()
})

function write(path: string, content: string): void {
  mkdirSync(join(path, '..'), { recursive: true })
  writeFileSync(path, content)
}

const slashMenu = (window: Page, name = 'Slash commands') => window.getByRole('listbox', { name })

async function clearComposer(window: Page): Promise<void> {
  await composer(window).click()
  await window.keyboard.press('ControlOrMeta+A')
  await window.keyboard.press('Backspace')
  await expect(composer(window)).toHaveText('')
}

const sectionIds = (window: Page) => slashMenu(window).locator('[data-slash-section]').evaluateAll(nodes => nodes.map(node => node.getAttribute('data-slash-section')))
const headers = (window: Page) => slashMenu(window).locator('[data-slash-section]').allInnerTexts()
const optionIds = (window: Page) => slashMenu(window).getByRole('option').evaluateAll(nodes => nodes.map(node => node.getAttribute('data-slash-command')))

test('MSH-18: the / menu lists sections in the reference order, translated, with fuzzy search', async ({ launch, profile }) => {
  test.setTimeout(240_000)
  const project = join(profile.home, 'project')
  write(join(project, '.nexgile', 'skills', 'deploy-staging', 'SKILL.md'), '---\nname: deploy-staging\ndescription: Deploy to staging\n---\nStaging.\n')
  write(join(project, '.nexgile', 'skills', 'deploy', 'SKILL.md'), '---\nname: deploy\ndescription: Deploy to production\n---\nProduction.\n')
  write(join(project, '.nexgile', 'steering', 'api-style.md'), '---\ninclusion: manual\ndescription: REST API conventions\n---\nPlural names.\n')

  const { window, pageErrors } = await launch()
  await completeOnboardingWithFakeLlm(window, llm)
  const workspacesDir = join(profile.configDir, 'workspaces')
  const [workspaceSlug] = readdirSync(workspacesDir)
  const workspaceConfigPath = join(workspacesDir, workspaceSlug!, '.nexgile', 'config.json')
  const workspaceConfig = JSON.parse(readFileSync(workspaceConfigPath, 'utf-8'))
  workspaceConfig.defaults = { ...(workspaceConfig.defaults ?? {}), workingDirectory: project }
  writeFileSync(workspaceConfigPath, JSON.stringify(workspaceConfig, null, 2))
  await window.locator('[data-tutorial="new-chat-button"]').click()
  await expect(window.getByRole('button', { name: 'Send message' })).toBeVisible()
  await window.getByRole('button', { name: 'Trust folder' }).click()
  await expect(window.getByRole('button', { name: 'Trust folder' })).toHaveCount(0)

  // AC: the Coding Agent's sections first, then this app's own
  await clearComposer(window)
  await window.keyboard.type('/')
  await expect(slashMenu(window)).toBeVisible()
  await expect(slashMenu(window).locator('[data-slash-command="skill:deploy"]')).toBeVisible({ timeout: 15_000 })
  await expect(slashMenu(window).locator('[data-slash-section="steering"]')).toBeVisible({ timeout: 15_000 })
  const ids = await sectionIds(window)
  expect(ids.slice(0, 2)).toEqual(['commands', 'session-modes'])
  expect(ids.indexOf('steering')).toBeGreaterThan(ids.indexOf('session-modes'))
  // Gone from the menu: Permissions, Sub-agents, Recent folders and the "More commands" heading
  for (const gone of ['modes', 'subagents', 'folders', 'more-commands']) expect(ids).not.toContain(gone)
  expect((await headers(window)).slice(0, 2)).toEqual(['Commands', 'Modes'])
  const options = await optionIds(window)
  expect(options.slice(0, 3)).toEqual(['editor:btw', 'editor:context', 'compact'])
  // `/memory` is the last of Commands, right before the first mode
  expect(options[options.findIndex(id => id?.startsWith('mode:')) - 1]).toBe('editor:memory')
  await expect(slashMenu(window).locator('[data-slash-command="skill:deploy"]')).toContainText('Deploy to production')
  await window.screenshot({ path: test.info().outputPath('msh18-menu.png') })

  // AC: fuzzy search; a name typed in full comes first
  await window.keyboard.type('deploy')
  await expect.poll(() => optionIds(window)).toEqual(['skill:deploy', 'skill:deploy-staging'])
  await window.keyboard.press('Enter')
  await expect(composer(window)).toHaveText('/deploy ')
  await clearComposer(window)
  await window.keyboard.type('/cmpct')
  await expect.poll(async () => (await optionIds(window))[0]).toBe('compact')
  await clearComposer(window)
  await window.keyboard.type('/apist')
  await expect.poll(() => optionIds(window)).toContain('steering:api-style')
  // The full name moves its section (Steering, one of this app's own) to the top
  await clearComposer(window)
  await window.keyboard.type('/api-style')
  await expect.poll(async () => (await optionIds(window))[0]).toBe('steering:api-style')
  await window.screenshot({ path: test.info().outputPath('msh18-fuzzy.png') })
  await clearComposer(window)

  // AC: headers are translations (German, the renderer's stored language)
  await window.evaluate(() => localStorage.setItem('i18nextLng', 'de'))
  await window.reload()
  await expect(composer(window)).toBeVisible({ timeout: 30_000 })
  await clearComposer(window)
  await window.keyboard.type('/')
  // The menu's own name is translated too (BUG-02)
  const germanMenu = slashMenu(window, 'Slash-Befehle')
  await expect(germanMenu).toBeVisible()
  await expect(germanMenu.locator('[data-slash-section="commands"]')).toHaveText('Befehle')
  await expect(germanMenu.locator('[data-slash-section="session-modes"]')).toHaveText('Modi')
  await window.screenshot({ path: test.info().outputPath('msh18-menu-de.png') })
  expect(pageErrors).toEqual([])
})
