import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { homedir, hostname, userInfo } from 'node:os'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { openSettingsPage } from './support/settings-dialog'
import { enterWithoutConnection } from './support/setup'
import { startFakeSentryServer, type FakeSentryServer } from './support/fake-sentry-server'
import { setUpFakeModel } from './support/chat'
import { startFakeLlmServer } from './support/fake-llm-server'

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

/** The release-health session updates the envelopes carry: `{ sid, status, errors }` (DSK-16). */
function sessionUpdates(envelopes: string[]): Array<{ sid: string; status: string; errors: number }> {
  return envelopes.flatMap(envelope => {
    const lines = envelope.split('\n')
    return lines.flatMap((line, i) => {
      try {
        if (JSON.parse(line)?.type !== 'session') return []
        const session = JSON.parse(lines[i + 1] ?? '')
        return [{ sid: session.sid, status: session.status, errors: session.errors }]
      } catch {
        return []
      }
    })
  })
}

test('a quit ends the release-health session as exited, so the next start reports no abnormal session (DSK-16)', async ({ launch }) => {
  test.setTimeout(180_000)
  const env = { NEXGILE_SENTRY_DSN: sentry.dsn }
  // The app's before-quit cleans up and calls app.exit(), which skips the will-quit where Sentry ends the session
  const quit = async (app: Awaited<ReturnType<typeof launch>>) => {
    const closed = new Promise<void>(resolve => app.app.once('close', () => resolve()))
    await app.app.evaluate(({ app }) => { setTimeout(() => app.quit(), 100) })
    await closed
  }
  const first = await launch({ env })
  await enterWithoutConnection(first.window)
  await first.window.getByTestId('crash-reporting-consent').getByRole('button', { name: 'Send crash reports' }).click()
  await first.window.waitForTimeout(2_000)
  await quit(first)
  await expect.poll(() => sessionUpdates(sentry.envelopes).length, { timeout: 30_000 }).toBeGreaterThan(0)
  const [ended] = sessionUpdates(sentry.envelopes)
  expect(ended).toMatchObject({ status: 'exited', errors: 0 })

  const second = await launch({ env })
  await expect(second.window.getByRole('button', { name: /^New/ }).first()).toBeVisible()
  // Settings > App, as the launch rehearsal opens it: it asks for Crafty's status
  await openSettingsPage(second.window, 'App')
  await second.window.waitForTimeout(3_000)
  await quit(second)
  await expect.poll(() => sessionUpdates(sentry.envelopes).length, { timeout: 30_000 }).toBeGreaterThan(1)
  const updates = sessionUpdates(sentry.envelopes)
  // The first run's session is never sent again as abnormal; each run ends exited
  expect(updates.filter(u => u.sid === ended!.sid).map(u => u.status)).toEqual(['exited'])
  expect(updates.map(u => u.status)).toEqual(['exited', 'exited'])
  // A start with crash reports on reports no error: on Linux and Windows, Settings > App once asked for Crafty's
  // status, whose IPC only macOS registers, and the session counted that as an error (DSK-16's rehearsal)
  expect(updates.map(u => u.errors)).toEqual([0, 0])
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

  // The events whose own error names the marker: one process's event can name the other's error in its breadcrumbs,
  // and its envelope then holds both markers (Windows and Ubuntu, Tests runs 48927842701 and 48983713612)
  const eventsIn = (marker: string): Array<Record<string, any>> => capture.envelopes
    .filter(envelope => envelope.includes(marker))
    .flatMap(envelope => envelope.split('\n').flatMap(line => {
      try {
        const item = JSON.parse(line)
        return item && typeof item === 'object' && item.exception && JSON.stringify(item.exception).includes(marker) ? [item] : []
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

  test('a custom endpoint set up after start is tagged model custom on the next report, without a restart', async ({ launch, profile }) => {
    test.setTimeout(180_000)
    const llm = await startFakeLlmServer({ reply: 'Done.' })
    try {
      const app = await launch({ env: { NEXGILE_SENTRY_DSN: capture.dsn } })
      // The question opens as onboarding ends, over its last screen
      await app.window.addLocatorHandler(app.window.getByTestId('crash-reporting-consent'), async consent => {
        await consent.getByRole('button', { name: 'Send crash reports' }).click()
      }, { times: 1 })
      // The tags were set at start, with no connection; onboarding adds a custom endpoint
      await setUpFakeModel(app.window, llm, 'acme-finance-gpt-prod')
      await expect.poll(() => savedConsent(profile.configDir)).toBe('granted')

      await app.app.evaluate(() => { setTimeout(() => { void Promise.reject(new Error('e2e-tags-main')) }, 0) })
      await throwRendererError(app.window, 'e2e-tags-renderer')
      for (const marker of ['e2e-tags-main', 'e2e-tags-renderer']) {
        await expect.poll(() => eventsIn(marker).length, { timeout: 60_000 }).toBeGreaterThan(0)
        const [event] = eventsIn(marker)
        expect({ marker, tags: event!.tags }).toMatchObject({ marker, tags: { model: 'custom', hasCustomEndpoint: 'true', providerType: expect.not.stringMatching(/^unknown$/) } })
        expect({ marker, named: capture.envelopes.filter(envelope => envelope.includes(marker)).some(envelope => envelope.includes('acme-finance')) }).toEqual({ marker, named: false })
      }
    } finally {
      await llm.close()
    }
  })

  /**
   * DSK-08's Windows check on CI (#580 E keeps the check on a real Windows 11 machine): the `windows-spaced-profile`
   * job of test.yml makes the Windows user named in NEXGILE_E2E_SPACED_USER ("Asha Rao") and runs this case as that
   * user, with the real profile (`C:\Users\Asha Rao`) as the app's home. The log and crash folders are under that
   * profile and main.log is written there; the events a main error, a renderer error and a renderer crash send name
   * neither the user nor `C:\Users\` (the JSON parts; a minidump is binary and Sentry reads it server-side).
   */
  test('under a Windows profile whose user name has a space, logs and crash dumps go to its folders and events name neither', async ({ launch, profile }) => {
    const spacedUser = process.env.NEXGILE_E2E_SPACED_USER ?? ''
    test.skip(process.platform !== 'win32' || !spacedUser, 'the windows-spaced-profile job of test.yml runs this as a Windows user whose name has a space')
    test.setTimeout(300_000)
    expect(spacedUser).toContain(' ')
    expect(userInfo().username).toBe(spacedUser)
    const realHome = homedir()
    expect(realHome.toLowerCase().endsWith(`\\users\\${spacedUser.toLowerCase()}`)).toBe(true)

    // The real profile is the app's home here (the fixture's stand-in home would hide the name from the redaction)
    const app = await launch({ env: { NEXGILE_SENTRY_DSN: capture.dsn, USERPROFILE: realHome, HOME: realHome } })
    await enterWithoutConnection(app.window)
    await app.window.getByTestId('crash-reporting-consent').getByRole('button', { name: 'Send crash reports' }).click()
    await expect.poll(() => savedConsent(profile.configDir)).toBe('granted')
    await openPrivacySettings(app.window)
    const crashReportId = (await app.window.getByTestId('crash-report-id').textContent())?.trim() ?? ''

    const folders = await app.app.evaluate(({ app: electronApp }) => ({
      home: electronApp.getPath('home'),
      userData: electronApp.getPath('userData'),
      logs: electronApp.getPath('logs'),
      crashDumps: electronApp.getPath('crashDumps'),
    }))
    console.log(`[DSK-08] Windows user "${userInfo().username}", home ${realHome}, folders ${JSON.stringify(folders)}`)
    for (const [name, folder] of Object.entries({ userData: folders.userData, logs: folders.logs, crashDumps: folders.crashDumps })) {
      expect({ name, spaced: folder.includes(spacedUser) }).toEqual({ name, spaced: true })
    }

    const notes = `${realHome}\\project\\notes.md`
    await app.app.evaluate((_electron, text) => { setTimeout(() => { void Promise.reject(new Error(text)) }, 0) }, `e2e-spaced-main: could not open ${notes}`)
    await app.window.evaluate((text) => { setTimeout(() => { throw new Error(text) }, 0) }, `e2e-spaced-renderer: could not open ${notes}`)

    const jsonParts = (envelope: string) => envelope.split('\n').filter(line => { try { JSON.parse(line); return true } catch { return false } }).join('\n')
    const named = (text: string) => [spacedUser, JSON.stringify(realHome).slice(1, -1), realHome, 'C:\\\\Users\\\\', 'C:\\Users\\', 'C:/Users/']
      .filter(needle => text.toLowerCase().includes(needle.toLowerCase()))
    for (const marker of ['e2e-spaced-main', 'e2e-spaced-renderer']) {
      await expect.poll(() => eventsIn(marker).length, { timeout: 60_000 }).toBeGreaterThan(0)
      const [event] = eventsIn(marker)
      expect(event!.user).toEqual({ id: crashReportId })
      expect(event!.exception.values[0].value).toBe(`${marker}: could not open ~\\project\\notes.md`)
      const sent = capture.envelopes.filter(envelope => envelope.includes(marker)).map(jsonParts).join('\n')
      expect({ marker, named: named(sent) }).toEqual({ marker, named: [] })
    }

    // main.log is written in the profile's folders and holds no secret; it may name paths, which PRIVACY.md says
    const logs = [folders.logs, folders.userData].flatMap(dir => {
      const found: string[] = []
      const walk = (d: string) => { if (existsSync(d)) for (const e of readdirSync(d, { withFileTypes: true })) { const full = join(d, e.name); if (e.isDirectory()) walk(full); else if (e.name === 'main.log') found.push(full) } }
      walk(dir)
      return found
    })
    expect(logs.length).toBeGreaterThan(0)
    expect(logs.every(file => file.includes(spacedUser))).toBe(true)
    expect(logs.map(file => readFileSync(file, 'utf-8')).join('\n').length).toBeGreaterThan(0)

    // A renderer crash: Crashpad writes the minidump under the spaced crash folder and the app sends it as an event
    const before = capture.envelopes.length
    await app.app.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows()[0]?.webContents.forcefullyCrashRenderer() })
    await expect.poll(() => capture.envelopes.slice(before).filter(envelope => envelope.includes('event.minidump')).length, { timeout: 90_000 }).toBeGreaterThan(0)
    const crash = capture.envelopes.slice(before).find(envelope => envelope.includes('event.minidump'))!
    const crashEvent = crash.split('\n').map(line => { try { return JSON.parse(line) } catch { return null } }).find(item => item && typeof item === 'object' && 'event_id' in item && 'platform' in item)
    expect(crashEvent?.user).toEqual({ id: crashReportId })
    expect({ marker: 'renderer crash', named: named(jsonParts(crash)) }).toEqual({ marker: 'renderer crash', named: [] })
  })
})
