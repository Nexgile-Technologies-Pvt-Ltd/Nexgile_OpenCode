import { readFileSync } from 'node:fs'
import { hostname } from 'node:os'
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

/** The events (not sessions) inside the envelopes that mention this marker. */
function eventsWith(marker: string): Array<Record<string, any>> {
  return sentry.envelopes
    .filter(envelope => envelope.includes(marker))
    .flatMap(envelope => envelope.split('\n').flatMap(line => {
      try {
        const item = JSON.parse(line)
        return item && typeof item === 'object' && item.exception ? [item] : []
      } catch {
        return []
      }
    }))
}

test('turning crash reports off stops every envelope, also after a restart; reports carry the crash report ID and no home folder (DSK-08)', async ({ launch, profile }) => {
  test.setTimeout(300_000)
  const env = { NEXGILE_SENTRY_DSN: sentry.dsn }
  const first = await launch({ env })
  await enterWithoutConnection(first.window)
  await first.window.getByTestId('crash-reporting-consent').getByRole('button', { name: 'Send crash reports' }).click()
  await expect.poll(() => savedConsent(profile.configDir)).toBe('granted')

  // Settings > App > Privacy shows the crash report ID once reports are on
  const toggle = await openPrivacySettings(first.window)
  await expect(toggle).toBeChecked()
  const idCell = first.window.getByTestId('crash-report-id')
  await expect(idCell).toBeVisible()
  const crashReportId = (await idCell.textContent())?.trim() ?? ''
  expect(crashReportId).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)

  // An error that names a file in the home folder: one report arrives, as the install's ID, without the folder
  const notes = join(profile.home, 'project', 'notes.md')
  await first.window.evaluate(({ marker, path }) => { setTimeout(() => { throw new Error(`${marker}: could not open ${path}`) }, 0) }, { marker: 'e2e-crash-while-on', path: notes })
  await expect.poll(() => eventsWith('e2e-crash-while-on').length, { timeout: 30_000 }).toBeGreaterThan(0)
  const [event] = eventsWith('e2e-crash-while-on')
  expect(event!.user?.id).toBe(crashReportId)
  expect(event!.exception.values[0].value).toContain('e2e-crash-while-on: could not open ~/project/notes.md'.replace(/\//g, process.platform === 'win32' ? '\\' : '/'))
  const sentWhileOn = sentry.envelopes.filter(envelope => envelope.includes('e2e-crash-while-on')).join('\n')
  expect(sentWhileOn).not.toContain(profile.home)
  expect(sentWhileOn).not.toContain(JSON.stringify(profile.home).slice(1, -1))
  // The machine's name is not sent (server_name is dropped)
  if (hostname().length >= 4) expect(sentWhileOn).not.toContain(`"${hostname()}"`)

  // Let what was sent while on arrive, then turn reports off: nothing more, no event and no session
  await first.window.waitForTimeout(3_000)
  await toggle.click()
  await expect.poll(() => savedConsent(profile.configDir)).toBe('denied')
  await expect(idCell).toBeHidden()
  const sentBeforeOff = sentry.envelopes.length
  await throwRendererError(first.window, 'e2e-crash-after-off')
  await first.window.waitForTimeout(20_000)
  await first.app.close()

  // A restart sends nothing either (no session start, no event), and does not ask again
  const second = await launch({ env })
  await expect(second.window.getByRole('button', { name: /^New/ }).first()).toBeVisible()
  await throwRendererError(second.window, 'e2e-crash-after-restart')
  await second.window.waitForTimeout(40_000)
  await expect(second.window.getByTestId('crash-reporting-consent')).toBeHidden()
  const status = await second.window.evaluate(() => (globalThis as any).electronAPI.getCrashReportingStatus())
  expect(status).toEqual({ consent: 'denied', available: true, privacyPolicyUrl: 'https://code.nexgile.com/privacy' })
  expect(sentry.envelopes.slice(sentBeforeOff)).toEqual([])
})

/**
 * DSK-08's capture check (#580: a local capture endpoint stands in for Sentry until the project exists). A main
 * process error and a renderer error, each naming the home folder, an email address and two credentials, arrive
 * scrubbed: `~` for the folder, `<email>`, `[REDACTED]`, and the user is `{ id }` alone. With crash reports turned
 * off in Settings > App > Privacy, neither process sends anything.
 *
 * Development builds take the DSN at run time. A packaged test build has it baked in
 * (`NEXGILE_SENTRY_DSN=http://e2epublickey@127.0.0.1:<port>/1 bun run build`): run this case against it with
 * `NEXGILE_E2E_APP_EXECUTABLE=<the installed app> NEXGILE_E2E_SENTRY_PORT=<port>`.
 */
test.describe('the capture endpoint (DSK-08)', () => {
  const fixedPort = Number(process.env.NEXGILE_E2E_SENTRY_PORT ?? '') || undefined
  let capture: FakeSentryServer

  test.beforeEach(async () => {
    // The file's own server (a free port) stays up; this one listens where a baked DSN points
    capture = fixedPort ? await startFakeSentryServer({ port: fixedPort }) : sentry
  })

  test.afterEach(async () => {
    if (capture !== sentry) await capture.close()
  })

  const eventsIn = (marker: string): Array<Record<string, any>> => capture.envelopes
    .filter(envelope => envelope.includes(marker))
    .flatMap(envelope => envelope.split('\n').flatMap(line => {
      try {
        const item = JSON.parse(line)
        return item && typeof item === 'object' && item.exception ? [item] : []
      } catch {
        return []
      }
    }))

  test('main and renderer errors arrive scrubbed (no folder, email or token; user id only), and nothing arrives once turned off', async ({ launch, profile }) => {
    test.setTimeout(300_000)
    const app = await launch({ env: { NEXGILE_SENTRY_DSN: capture.dsn } })
    await enterWithoutConnection(app.window)
    await app.window.getByTestId('crash-reporting-consent').getByRole('button', { name: 'Send crash reports' }).click()
    await expect.poll(() => savedConsent(profile.configDir)).toBe('granted')
    const toggle = await openPrivacySettings(app.window)
    const crashReportId = (await app.window.getByTestId('crash-report-id').textContent())?.trim() ?? ''
    expect(crashReportId).toMatch(/^[0-9a-f-]{36}$/)

    // Built from parts, so the repository holds no token-shaped string
    const githubToken = ['ghp', 'Zq9VbX2mT7rLkP4wN8sD1fH6jC3yE5gA0b1c'].join('_')
    const bearer = ['Bearer', 'e2e0bearer0value0Zq9VbX2mT7rLkP4'].join(' ')
    const email = 'asha.rao@example.test'
    const notes = join(profile.home, 'project', 'notes.md')
    const message = (marker: string) => `${marker}: could not open ${notes} for ${email} with ${githubToken} (${bearer})`

    // Main process: an unhandled rejection, which the SDK reports without ending the app
    await app.app.evaluate((_electron, text) => { setTimeout(() => { void Promise.reject(new Error(text)) }, 0) }, message('e2e-main-error'))
    // Renderer: an uncaught error
    await app.window.evaluate((text) => { setTimeout(() => { throw new Error(text) }, 0) }, message('e2e-renderer-error'))

    for (const marker of ['e2e-main-error', 'e2e-renderer-error']) {
      await expect.poll(() => eventsIn(marker).length, { timeout: 60_000 }).toBeGreaterThan(0)
      const [event] = eventsIn(marker)
      expect(event!.user).toEqual({ id: crashReportId })
      const value: string = event!.exception.values[0].value
      expect(value).toContain(`${marker}: could not open ${['~', 'project', 'notes.md'].join(process.platform === 'win32' ? '\\' : '/')} for <email> with ghp_[REDACTED]`)
      const sent = capture.envelopes.filter(envelope => envelope.includes(marker)).join('\n')
      for (const gone of [profile.home, JSON.stringify(profile.home).slice(1, -1), email, githubToken, bearer.split(' ')[1]!]) {
        expect({ marker, leaked: sent.includes(gone) ? gone : null }).toEqual({ marker, leaked: null })
      }
      if (hostname().length >= 4) expect(sent).not.toContain(`"${hostname()}"`)
    }

    // Turned off: neither process sends anything, no event and no session
    await app.window.waitForTimeout(3_000)
    await toggle.click()
    await expect.poll(() => savedConsent(profile.configDir)).toBe('denied')
    const before = capture.envelopes.length
    await app.app.evaluate((_electron, text) => { setTimeout(() => { void Promise.reject(new Error(text)) }, 0) }, message('e2e-main-after-off'))
    await throwRendererError(app.window, 'e2e-renderer-after-off')
    await app.window.waitForTimeout(20_000)
    expect(capture.envelopes.slice(before)).toEqual([])
  })
})
