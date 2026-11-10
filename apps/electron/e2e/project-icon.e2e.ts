/**
 * PRJ-11: a project's icon and colour. Settings offers about 40 icons; the one chosen
 * shows, in the project's colour, in the sidebar (pinned project row), on the Projects
 * page card and in the project header, and is saved in config.json. "Default icon"
 * clears it again.
 */
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { startFakeLlmServer, type FakeLlmServer } from './support/fake-llm-server'
import { completeOnboardingWithFakeLlm } from './support/setup'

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
  const { window, pageErrors } = await launch()
  await completeOnboardingWithFakeLlm(window, llm)

  await window.getByRole('button', { name: 'Projects', exact: true }).first().click()
  await window.getByRole('button', { name: 'New project' }).first().click()
  await window.getByRole('button', { name: /^Start from scratch/ }).click()
  await window.getByPlaceholder('Project name').fill(PROJECT)
  await window.getByRole('button', { name: 'Create', exact: true }).click()
  await expect(window.getByRole('heading', { name: PROJECT })).toBeVisible()
  const header = window.getByTestId('project-header-icon')
  await expect(header.locator('[data-project-icon="default"]')).toBeVisible()

  // Settings → Icon: about 40 choices plus "Default icon"; pick Rocket and a colour.
  await window.getByRole('button', { name: 'Settings', exact: true }).last().click()
  const picker = window.getByRole('radiogroup', { name: 'Icon' })
  await expect(picker.getByRole('radio')).toHaveCount(41)
  await expect(picker.getByRole('radio', { name: 'Default icon' })).toHaveAttribute('aria-checked', 'true')
  await picker.getByRole('radio', { name: 'Rocket' }).click()
  await expect(picker.getByRole('radio', { name: 'Rocket' })).toHaveAttribute('aria-checked', 'true')
  await window.getByRole('button', { name: EMERALD, exact: true }).click()
  await window.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(window.getByText('Project saved')).toBeVisible()
  expect(projectConfig(profile.configDir)).toMatchObject({ icon: 'rocket', color: EMERALD })

  // Project header
  const headerIcon = header.locator('[data-project-icon="rocket"]')
  await expect(headerIcon).toBeVisible()
  await expect(headerIcon).toHaveCSS('color', EMERALD_RGB)
  await picker.scrollIntoViewIfNeeded()
  await screenshot(window, 'prj11-1-settings')

  // Projects page card, then pin it so it shows in the sidebar
  await window.getByRole('button', { name: 'Projects', exact: true }).first().click()
  const card = window.getByTestId('project-card').filter({ hasText: PROJECT })
  await expect(card.locator('[data-project-icon="rocket"]')).toBeVisible()
  await expect(card.locator('[data-project-icon="rocket"]')).toHaveCSS('color', EMERALD_RGB)
  await card.click({ button: 'right' })
  await window.getByRole('menuitem', { name: 'Pin', exact: true }).click()
  const pinned = window.getByTestId('pinned-project-row').filter({ hasText: PROJECT })
  await expect(pinned.locator('[data-project-icon="rocket"]')).toBeVisible()
  await expect(pinned.locator('[data-project-icon="rocket"]')).toHaveCSS('color', EMERALD_RGB)
  await screenshot(window, 'prj11-2-projects-page-and-sidebar')

  // "Default icon" clears it everywhere
  await card.click()
  await expect(window.getByRole('heading', { name: PROJECT })).toBeVisible()
  await window.getByRole('button', { name: 'Settings', exact: true }).last().click()
  await expect(picker.getByRole('radio', { name: 'Rocket' })).toHaveAttribute('aria-checked', 'true')
  await picker.getByRole('radio', { name: 'Default icon' }).click()
  await window.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(header.locator('[data-project-icon="default"]')).toBeVisible()
  await expect(pinned.locator('[data-project-icon="default"]')).toBeVisible()
  const saved = projectConfig(profile.configDir)
  expect('icon' in saved).toBe(false)
  expect(saved.color).toBe(EMERALD)

  expect(pageErrors).toEqual([])
})
