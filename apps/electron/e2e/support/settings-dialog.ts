/** Open and close the Settings dialog in end-to-end tests. */
import { expect, type Page } from '@playwright/test'

/** Open Settings on one of its pages ('App', 'Enterprise', …). */
export async function openSettingsPage(window: Page, pageName: string): Promise<void> {
  await window.getByRole('button', { name: 'Settings' }).first().click()
  await window.getByRole('dialog').getByRole('navigation', { name: 'Settings' }).getByRole('button', { name: pageName, exact: true }).click()
}

export async function closeSettings(window: Page): Promise<void> {
  await window.getByRole('dialog').getByRole('button', { name: 'Close' }).click()
  await expect(window.getByRole('dialog')).toBeHidden()
}
