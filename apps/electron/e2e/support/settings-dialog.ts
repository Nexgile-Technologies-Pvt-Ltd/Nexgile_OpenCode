/** Open and close the Settings dialog in end-to-end tests. */
import { expect, type Page } from '@playwright/test'

/** Open Settings on one of its pages ('App', 'Enterprise', …). */
export async function openSettingsPage(window: Page, pageName: string): Promise<void> {
  await window.getByRole('button', { name: 'Settings' }).first().click()
  await window.getByRole('dialog').getByRole('navigation', { name: 'Settings' }).getByRole('button', { name: pageName, exact: true }).click()
}

/**
 * Settings → AI: unfolds its Advanced sections (Chat Starters, Profile per mode, Performance,
 * Terminal commands, Decision model). The fold starts closed on each visit and its button toggles,
 * so it is clicked only while closed.
 */
export async function showAiAdvanced(window: Page): Promise<void> {
  const advanced = window.getByTestId('ai-settings-advanced')
  await expect(advanced).toBeVisible()
  if (await advanced.getAttribute('aria-expanded') !== 'true') await advanced.click()
  await expect(advanced).toHaveAttribute('aria-expanded', 'true')
}

export async function closeSettings(window: Page): Promise<void> {
  await window.getByRole('dialog').getByRole('button', { name: 'Close' }).click()
  await expect(window.getByRole('dialog')).toBeHidden()
}
