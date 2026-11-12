import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { enterWithoutConnection } from './support/setup'
import { startFakeSentryServer, type FakeSentryServer } from './support/fake-sentry-server'

// Issue #8: crash reports go to Nexgile's Sentry DSN and only after the user opts in.

let sentry: FakeSentryServer

test.beforeEach(async () => {
  sentry = await startFakeSentryServer()
})

test.afterEach(async () => {
  await sentry.close()
})

/** Throw an uncaught error in the renderer, as a real UI crash would. */
async function throwRendererError(window: Page, marker: string): Promise<void> {
  await window.evaluate((message) => { setTimeout(() => { throw new Error(message) }, 0) }, marker)
}

/** Envelopes that report the error with this message (not just mention it). */
const reportsWith = (marker: string) => sentry.envelopes.filter(envelope => envelope.includes(`"value":"${marker}"`))

/** Open Settings (gear in the sidebar footer; it opens on App) and return the crash report switch. */
async function openPrivacySettings(window: Page) {
  await window.locator('button:has(svg.lucide-settings)').first().click()
  await expect(window.getByText('Privacy', { exact: true })).toBeVisible()
  const row = window.locator('div', { hasText: /^Send crash reports/ }).filter({ has: window.getByRole('switch') }).last()
  return row.getByRole('switch')
}

function savedConsent(configDir: string): unknown {
  return JSON.parse(readFileSync(join(configDir, 'config.json'), 'utf-8')).crashReporting?.consent
}

test('asks before sending crash reports, sends nothing until the user opts in, and remembers the choice', async ({ launch, profile }) => {
  const env = { NEXGILE_SENTRY_DSN: sentry.dsn }
  const first = await launch({ env })
  await enterWithoutConnection(first.window)

  const prompt = first.window.getByTestId('crash-reporting-consent')
  await expect(prompt).toBeVisible()
  await expect(prompt.getByText('Send crash reports to Nexgile?')).toBeVisible()
  await expect(prompt.getByRole('button', { name: 'Privacy policy' })).toBeVisible()

  // No answer yet: an error is not reported.
  await throwRendererError(first.window, 'e2e-crash-before-consent')
  await first.window.waitForTimeout(3_000)
  expect(reportsWith('e2e-crash-before-consent')).toEqual([])

  // "Don't send": still nothing, and the choice is saved.
  await prompt.getByRole('button', { name: "Don't send" }).click()
  await expect(prompt).toBeHidden()
  expect(savedConsent(profile.configDir)).toBe('denied')
  await throwRendererError(first.window, 'e2e-crash-after-deny')
  await first.window.waitForTimeout(3_000)
  expect(reportsWith('e2e-crash-after-deny')).toEqual([])
  expect(sentry.envelopes).toEqual([])

  // Turn crash reports on in Settings > App > Privacy: the next error reaches the DSN.
  const toggle = await openPrivacySettings(first.window)
  await toggle.click()
  await expect.poll(() => savedConsent(profile.configDir)).toBe('granted')
  await throwRendererError(first.window, 'e2e-crash-after-grant')
  await expect.poll(() => reportsWith('e2e-crash-after-grant').length, { timeout: 30_000 }).toBeGreaterThan(0)
  // Errors from before consent were dropped, not queued and sent later.
  expect(reportsWith('e2e-crash-before-consent')).toEqual([])
  expect(reportsWith('e2e-crash-after-deny')).toEqual([])
  // ...and the report carries no breadcrumbs from before the opt-in.
  const granted = reportsWith('e2e-crash-after-grant').join('\n')
  expect(granted).not.toContain('e2e-crash-before-consent')
  expect(granted).not.toContain('e2e-crash-after-deny')
  await first.app.close()

  // After a restart the prompt does not come back.
  const second = await launch({ env })
  await expect(second.window.getByRole('button', { name: /^New/ }).first()).toBeVisible()
  await second.window.waitForTimeout(2_000)
  await expect(second.window.getByTestId('crash-reporting-consent')).toBeHidden()
})

test('the Privacy section in Settings shows and changes the crash report choice', async ({ launch, profile }) => {
  const { window } = await launch({ env: { NEXGILE_SENTRY_DSN: sentry.dsn } })
  await enterWithoutConnection(window)
  await window.getByTestId('crash-reporting-consent').getByRole('button', { name: "Don't send" }).click()

  const toggle = await openPrivacySettings(window)
  await expect(toggle).not.toBeChecked()
  await toggle.click()
  await expect(toggle).toBeChecked()
  await expect.poll(() => savedConsent(profile.configDir)).toBe('granted')
  await toggle.click()
  await expect.poll(() => savedConsent(profile.configDir)).toBe('denied')
})

test('a build without a DSN never asks and cannot send', async ({ launch }) => {
  const { window, pageErrors } = await launch()
  await enterWithoutConnection(window)
  await expect(window.getByRole('button', { name: /^New/ }).first()).toBeVisible()
  await window.waitForTimeout(2_000)
  await expect(window.getByTestId('crash-reporting-consent')).toBeHidden()
  const status = await window.evaluate(() => (globalThis as any).electronAPI.getCrashReportingStatus())
  expect(status).toMatchObject({ available: false, consent: 'unset' })
  expect(pageErrors).toEqual([])
})
