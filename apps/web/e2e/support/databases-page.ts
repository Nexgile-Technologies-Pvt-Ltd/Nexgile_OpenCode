/** The page Databases of the settings and the panel Data beside a chat (WIS-4), for the browser tests: what stands where, and what every one of them does with it. */
import type { Page } from '@playwright/test'
import { expectNoSeriousViolations } from './axe.ts'
import { expect, type TestOrg } from './fixtures.ts'
import { platformClient } from './platform.ts'
import { en } from './session-checks.ts'

export const WIDE = { width: 1440, height: 900 }
export const words = (key: string, values?: Record<string, string | number>) => en(`web.data.${key}`, values)
export const pathOf = (org: TestOrg, connectionId?: string) => `/o/${org.slug}/settings/databases${connectionId ? `?connection=${connectionId}` : ''}`
export const dialog = (page: Page, name: string) => page.locator(`[data-settings-dialog="${name}"]`)
export const field = (page: Page, name: string) => dialog(page, 'data-connect').locator(`[data-field="${name}"]`)
export const tableRow = (page: Page, title: string) => page.locator(`[data-table-row="${title}"]`)
export const fact = (page: Page, name: string) => page.locator(`[data-fact="${name}"]`)
export const question = (page: Page, title: string) => page.locator('[data-question]').filter({ hasText: title })
export const unsaved = (page: Page) => page.locator('[data-unsaved]')
export async function open(page: Page, org: TestOrg, connectionId: string): Promise<void> {
  await page.goto(pathOf(org, connectionId))
  await expect(page.locator('[data-facts]')).toBeVisible()
}
export async function inBothThemes(page: Page): Promise<void> {
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectNoSeriousViolations(page)
  }
}
export async function save(page: Page): Promise<void> {
  await page.locator('[data-save-seen]').click()
  await expect(unsaved(page)).toHaveCount(0)
}
/** For the closing comment and the guide: `SHOTS=<folder>`. */
export async function shot(page: Page, name: string, fullPage = true): Promise<void> {
  const folder = process.env.SHOTS
  if (folder) await page.screenshot({ path: `${folder}/${name}.png`, fullPage })
}

// ── the panel beside a chat ──
export const panel = (page: Page) => page.locator('[data-databases-panel]')
export const asked = (page: Page, title: string) => panel(page).locator('[data-question]').filter({ hasText: title })
export async function newChat(page: Page, project: string): Promise<void> {
  await page.goto(project)
  await page.getByTestId('project-threads-button').click({ timeout: 30_000 })
  await page.getByTestId('threads-panel-new-chat').click({ timeout: 10_000 })
  await expect(page.locator('[contenteditable="true"]').first()).toHaveText('')
}
export async function say(page: Page, text: string): Promise<void> {
  const box = page.locator('[contenteditable="true"]').first()
  await expect(box).toBeVisible({ timeout: 30_000 })
  await box.click()
  await page.keyboard.type(text)
  await page.keyboard.press('Enter')
}
/** What was asked, the newest first. */
export const recordOf = async (page: Page, org: TestOrg, connectionId: string) => (await platformClient(page.request).call('data.questions', { params: { orgId: org.id, connectionId }, query: {} })).items
