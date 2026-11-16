/**
 * COW-05 (#218): the permission control is called Permissions everywhere (composer chip,
 * Settings, skill info page) and its four levels keep OpenCode's labels:
 * Explore, Ask to Edit, Guarded, Execute. Shift+Tab still cycles, and a session keeps the
 * level it was given. The `/` menu does not list the levels (the chip and Shift+Tab choose them).
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ElectronApplication, Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { startFakeLlmServer, type FakeLlmServer } from './support/fake-llm-server'
import { sendPrompt, setUpFakeModel, startNewSession } from './support/chat'

const SCREENSHOTS = process.env.COW05_SCREENSHOTS
const LEVELS = ['Explore', 'Ask to Edit', 'Guarded', 'Execute']

let llm: FakeLlmServer

test.beforeEach(async () => {
  llm = await startFakeLlmServer({ reply: 'ok' })
})

test.afterEach(async () => {
  await llm.close()
})

async function openLink(app: ElectronApplication, url: string): Promise<void> {
  await app.evaluate(({ app: electronApp }, link) => {
    if (process.platform === 'darwin') {
      electronApp.emit('open-url', { preventDefault: () => {} }, link)
    } else {
      electronApp.emit('second-instance', { preventDefault: () => {} }, [process.execPath, link], process.cwd(), {})
    }
  }, url)
}

async function screenshot(window: Page, name: string): Promise<void> {
  if (SCREENSHOTS) await window.screenshot({ path: join(SCREENSHOTS, `cow05-${name}.png`) })
}

function workspaceRoot(configDir: string): string {
  return JSON.parse(readFileSync(join(configDir, 'config.json'), 'utf-8')).workspaces[0].rootPath as string
}

const chip = (window: Page) => window.getByRole('button', { name: /^Permissions: / })

test('the Permissions control keeps its four level labels on every screen', async ({ launch, profile }) => {
  test.setTimeout(180_000)
  const { app, window, pageErrors } = await launch()
  await setUpFakeModel(window, llm)
  await startNewSession(window)

  // The composer chip is "Permissions: <level>"; its menu lists the four levels by name
  await expect(chip(window)).toBeVisible()
  await chip(window).click()
  for (const level of LEVELS) await expect(window.getByRole('option', { name: new RegExp(`^${level} —`) })).toBeVisible()
  await expect(window.getByText('Cycle Permissions')).toBeVisible()
  await screenshot(window, 'chip-menu')
  await window.getByRole('option', { name: /^Execute —/ }).click()
  await expect(chip(window)).toHaveAccessibleName('Permissions: Execute')

  // Shift+Tab cycles from the composer through all four, back round to Execute
  const input = window.locator('[contenteditable="true"]').first()
  await input.click()
  for (const level of ['Explore', 'Ask', 'Guarded', 'Execute']) {
    await window.keyboard.press('Shift+Tab')
    await expect(chip(window)).toHaveAccessibleName(`Permissions: ${level}`)
  }

  // The / menu has no Permissions section and no level rows
  await input.click()
  await window.keyboard.type('/')
  const slashMenu = window.getByRole('listbox', { name: 'Slash commands' })
  await expect(slashMenu.locator('[data-slash-section="commands"]')).toBeVisible()
  await expect(slashMenu.locator('[data-slash-section="modes"]')).toHaveCount(0)
  await expect(slashMenu.getByText('Permissions', { exact: true })).toHaveCount(0)
  for (const level of ['safe', 'ask', 'guarded', 'allow-all']) await expect(slashMenu.locator(`[data-slash-command="${level}"]`)).toHaveCount(0)
  await screenshot(window, 'slash-menu')
  await window.keyboard.press('Escape')
  await window.keyboard.press('Backspace')

  // A session keeps its level: set Ask to Edit here, leave for a new chat, come back
  await chip(window).click()
  await window.getByRole('option', { name: /^Ask to Edit —/ }).click()
  await expect(chip(window)).toHaveAccessibleName('Permissions: Ask')
  // (an empty chat is reused by New, so this one gets a message first)
  await sendPrompt(window, 'Keep this chat on Ask to Edit')
  await expect(window.getByText('ok').last()).toBeVisible({ timeout: 60_000 })
  const route = await window.locator('[data-panel-route^="allSessions/session/"]').first().getAttribute('data-panel-route')
  expect(route).toBeTruthy()
  await startNewSession(window)
  await expect(window.getByText('Keep this chat on Ask to Edit')).toHaveCount(0)
  await expect(chip(window)).not.toHaveAccessibleName('Permissions: Ask')
  await openLink(app, `nexgilecode://${route}`)
  await expect(window.getByText('Keep this chat on Ask to Edit').first()).toBeVisible()
  await expect(chip(window)).toHaveAccessibleName('Permissions: Ask')

  // Settings: the Permissions page, and Default permissions on the Workspace page
  await openLink(app, 'nexgilecode://settings/permissions')
  await expect(window.getByRole('heading', { name: 'Permissions' }).first()).toBeVisible()
  await openLink(app, 'nexgilecode://settings/workspace')
  await expect(window.getByText('Default permissions').first()).toBeVisible()
  await expect(window.getByText('Permissions Cycling').first()).toBeVisible()
  await window.keyboard.press('Escape')

  // The skill info page: a Permissions section naming the four levels (Execute, not "Auto")
  const skillDir = join(workspaceRoot(profile.configDir), 'skills', 'release-notes')
  mkdirSync(skillDir, { recursive: true })
  writeFileSync(join(skillDir, 'SKILL.md'), '---\nname: Release notes\ndescription: Drafts release notes\nalwaysAllow: [Bash]\n---\nDraft the release notes.\n')
  await openLink(app, 'nexgilecode://skills')
  // The skills folder is watched: the new skill shows up in the list
  await expect(window.getByText('Release notes').first()).toBeVisible({ timeout: 30_000 })
  await openLink(app, 'nexgilecode://skills/skill/release-notes')
  const section = window.locator('section, div').filter({ has: window.getByText('How "Always Allowed Tools" interacts with permission levels:') }).last()
  await expect(window.getByText('How "Always Allowed Tools" interacts with permission levels:')).toBeVisible({ timeout: 15_000 })
  await expect(window.getByText('Permissions', { exact: true }).first()).toBeVisible()
  for (const level of LEVELS) await expect(section.getByRole('cell', { name: level, exact: true })).toBeVisible()
  await expect(section.getByRole('cell', { name: 'Auto', exact: true })).toHaveCount(0)
  await screenshot(window, 'skill-info')

  expect(pageErrors).toEqual([])
})
