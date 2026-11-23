/**
 * PRJ-11: a project's icon and colour. A new project starts with an icon of its own (one
 * its name suggests, else one no other project shows) and a colour no other project has, so
 * projects do not all look the same. Settings offers about 40 icons; the one chosen shows, in the project's colour, in
 * the sidebar (pinned project row), on the Projects page card and in the project header,
 * and is saved in config.json. "Default icon" clears it again.
 */
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { startFakeLlmServer, type FakeLlmServer } from './support/fake-llm-server'
import { completeOnboardingWithFakeLlm } from './support/setup'
import { closeProjectSettings, openProjectSettings } from './support/project-page'
import { useExistingFolder } from './support/new-project'

const PROJECT = 'Shop'
const EMERALD = '#10b981'
const EMERALD_RGB = 'rgb(16, 185, 129)'

let llm: FakeLlmServer

test.beforeEach(async () => {
  llm = await startFakeLlmServer({ reply: 'Done.' })
})

test.afterEach(async () => {
  await llm.close()
})

async function screenshot(window: Page, name: string): Promise<void> {
  const dir = process.env.E2E_SCREENSHOT_DIR
  if (dir) await window.screenshot({ path: join(dir, `${name}.png`) })
}

function projectConfig(configDir: string): Record<string, unknown> {
  const config = JSON.parse(readFileSync(join(configDir, 'config.json'), 'utf-8')) as { workspaces: Array<{ rootPath: string }> }
  const projectsDir = join(config.workspaces[0]!.rootPath, 'projects')
  const [slug] = readdirSync(projectsDir)
  return JSON.parse(readFileSync(join(projectsDir, slug!, 'config.json'), 'utf-8'))
}

test('PRJ-11: a chosen icon shows in the sidebar, on the Projects page and in the project header', async ({ launch, profile }) => {
  test.setTimeout(180_000)
  const { app, window, pageErrors } = await launch()
  await completeOnboardingWithFakeLlm(window, llm)

  await window.getByRole('button', { name: 'Workstreams', exact: true }).first().click()
  await window.getByRole('button', { name: 'New workstream' }).first().click()
  await useExistingFolder(app, window, join(profile.home, PROJECT))
  await window.getByPlaceholder('Workstream name').fill(PROJECT)
  await window.getByRole('button', { name: 'Create', exact: true }).click()
  await expect(window.getByRole('heading', { name: PROJECT })).toBeVisible()
  // A new project starts with an icon of its own: a "Shop" gets the cart its name suggests
  const header = window.getByTestId('project-header-icon')
  await expect(header.locator('[data-project-icon="cart"]')).toBeVisible()
  // ...and a colour of its own, saved with it: the only project takes the palette's first
  expect(projectConfig(profile.configDir)).toMatchObject({ icon: 'cart', color: '#6366f1' })
  await expect(header.locator('[data-project-icon="cart"]')).toHaveCSS('color', 'rgb(99, 102, 241)')

  // Settings → General → Icon: about 40 choices plus "Default icon"; pick Rocket and a colour.
  await openProjectSettings(window, 'general')
  const general = window.getByTestId('project-settings-page-general')
  const picker = window.getByRole('radiogroup', { name: 'Icon' })
  await expect(picker.getByRole('radio')).toHaveCount(41)
  await expect(picker.getByRole('radio', { name: 'Shopping cart' })).toHaveAttribute('aria-checked', 'true')
  await picker.getByRole('radio', { name: 'Rocket' }).click()
  await expect(picker.getByRole('radio', { name: 'Rocket' })).toHaveAttribute('aria-checked', 'true')
  await window.getByRole('button', { name: EMERALD, exact: true }).click()
  await general.getByRole('button', { name: 'Save', exact: true }).first().click()
  await expect(window.getByText('Workstream saved')).toBeVisible()
  expect(projectConfig(profile.configDir)).toMatchObject({ icon: 'rocket', color: EMERALD })

  // Project header
  const headerIcon = header.locator('[data-project-icon="rocket"]')
  await expect(headerIcon).toBeVisible()
  await expect(headerIcon).toHaveCSS('color', EMERALD_RGB)
  await picker.scrollIntoViewIfNeeded()
  await screenshot(window, 'prj11-1-settings')
  await closeProjectSettings(window)

  // Projects page card, and the sidebar's Pinned row (as in Claude, a project is pinned until unpinned)
  await window.getByRole('button', { name: 'Workstreams', exact: true }).first().click()
  const card = window.getByTestId('project-card').filter({ hasText: PROJECT })
  await expect(card.locator('[data-project-icon="rocket"]')).toBeVisible()
  await expect(card.locator('[data-project-icon="rocket"]')).toHaveCSS('color', EMERALD_RGB)
  await card.click({ button: 'right' })
  await expect(window.getByRole('menuitem', { name: 'Remove from Favorites', exact: true })).toBeVisible()
  await window.keyboard.press('Escape')
  const pinned = window.getByTestId('pinned-project-row').filter({ hasText: PROJECT })
  await expect(pinned.locator('[data-project-icon="rocket"]')).toBeVisible()
  await expect(pinned.locator('[data-project-icon="rocket"]')).toHaveCSS('color', EMERALD_RGB)
  await screenshot(window, 'prj11-2-projects-page-and-sidebar')

  // "Default icon" clears it everywhere
  await card.click()
  await expect(window.getByRole('heading', { name: PROJECT })).toBeVisible()
  await openProjectSettings(window, 'general')
  await expect(picker.getByRole('radio', { name: 'Rocket' })).toHaveAttribute('aria-checked', 'true')
  await picker.getByRole('radio', { name: 'Default icon' }).click()
  await general.getByRole('button', { name: 'Save', exact: true }).first().click()
  await expect(header.locator('[data-project-icon="default"]')).toBeVisible()
  await expect(pinned.locator('[data-project-icon="default"]')).toBeVisible()
  const saved = projectConfig(profile.configDir)
  expect('icon' in saved).toBe(false)
  expect(saved.color).toBe(EMERALD)

  expect(pageErrors).toEqual([])
})

test('PRJ-11: projects made one after another get different icons', async ({ launch, profile }) => {
  test.setTimeout(180_000)
  const { app, window, pageErrors } = await launch()
  await completeOnboardingWithFakeLlm(window, llm)

  for (const name of ['Notes', 'Ideas', 'Shop']) {
    await window.getByRole('button', { name: 'Workstreams', exact: true }).first().click()
    await window.getByRole('button', { name: 'New workstream' }).first().click()
    await useExistingFolder(app, window, join(profile.home, name))
    await window.getByPlaceholder('Workstream name').fill(name)
    await window.getByRole('button', { name: 'Create', exact: true }).click()
    await expect(window.getByRole('heading', { name })).toBeVisible()
  }

  // Two names that suggest nothing get the first two free icons; "Shop" gets the cart
  await window.getByRole('button', { name: 'Workstreams', exact: true }).first().click()
  const iconOf = (name: string) => window.getByTestId('project-card').filter({ hasText: name }).locator('[data-project-icon]')
  await expect(iconOf('Notes')).toHaveAttribute('data-project-icon', 'rocket')
  await expect(iconOf('Ideas')).toHaveAttribute('data-project-icon', 'code')
  await expect(iconOf('Shop')).toHaveAttribute('data-project-icon', 'cart')
  // The sidebar's pinned rows show the same
  await expect(window.getByTestId('pinned-project-row').filter({ hasText: 'Notes' }).locator('[data-project-icon]')).toHaveAttribute('data-project-icon', 'rocket')
  await screenshot(window, 'prj11-3-different-icons')

  expect(pageErrors).toEqual([])
})
