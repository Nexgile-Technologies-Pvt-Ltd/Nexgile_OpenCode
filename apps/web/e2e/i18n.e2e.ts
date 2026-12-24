/**
 * WEB-12 steps 9 and 10 on the local stack, in every project of the config (WEB-11):
 *
 * - `<html lang="en">` on the shell and on a workspace page.
 * - The time zone notice, in a browser in `Asia/Kolkata`: a running workspace whose preferences name no time zone
 *   offers the browser's. Not now hides it for that workspace (also after a reload) and writes nothing; without the
 *   browser's note it shows again. A refused write keeps the notice with its error. Use it writes `timezone` to the
 *   preferences and keeps their other fields; after that the notice is not shown, even without the browser's note.
 * - A scheduled task made in the project's dialog in `Asia/Kolkata` (where Chromium and WebKit answer `Asia/Calcutta`)
 *   for 09:00 is listed at 09:00 and stored with `timezone: 'Asia/Kolkata'` (`@nexgile/shared/utils/time-zone`).
 * - No raw `web.…`, `cloud.…` or `specs.…` key on these screens; accessibility.e2e.ts's report scans every screen it
 *   walks for them (support/axe-report.ts).
 */
import type { Page } from '@playwright/test'
import { expectNoSeriousViolations } from './support/axe.ts'
import { rawKeysIn } from './support/axe-report.ts'
import { expect, test } from './support/fixtures.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from './support/runners.ts'
import { en } from './support/session-checks.ts'
import { holds } from './support/waits.ts'
import { createReadyWorkspace, deleteWorkspaces } from './support/workspace.ts'

/** The client API the shared app runs on (`window.electronAPI`, the web host's). */
interface PreferencesApi {
  readPreferences(): Promise<{ content: string }>
  writePreferences(content: string): Promise<{ success: boolean; error?: string }>
}

async function readPreferences(page: Page): Promise<Record<string, unknown>> {
  const { content } = await page.evaluate(() => (window as unknown as { electronAPI: PreferencesApi }).electronAPI.readPreferences())
  return content.trim() === '' ? {} : JSON.parse(content) as Record<string, unknown>
}

async function writePreferences(page: Page, preferences: Record<string, unknown>): Promise<void> {
  const result = await page.evaluate(content => (window as unknown as { electronAPI: PreferencesApi }).electronAPI.writePreferences(content), JSON.stringify(preferences))
  expect(result.success, result.error).toBe(true)
}

/**
 * The notice stays away: it reads the preferences once the shared app runs, an answer that takes well under a second
 * on the local stack, so two seconds without it is its answer.
 */
async function staysHidden(page: Page): Promise<void> {
  await holds(() => page.locator('[data-timezone-notice]').count(), 0, 2_000, 'the time zone notice')
}

/** The raw translation keys the page shows. */
const rawKeysOnScreen = async (page: Page) => rawKeysIn(await page.evaluate(() => document.body.innerText))

/** Loads the workspace page again and waits for the shared app's project chat. */
async function reloadApp(page: Page): Promise<void> {
  await page.reload()
  await expect(page.getByTestId('project-chat-input')).toBeVisible({ timeout: 120_000 })
}

test.describe('the page language', () => {
  test('<html lang> is the app’s language on the shell', async ({ page, org }) => {
    await page.goto(`/o/${org.slug}/agents`)
    await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible()
    await expect(page.locator('html')).toHaveAttribute('lang', 'en')
    expect(await rawKeysOnScreen(page)).toEqual([])
  })
})

test.describe('the time zone notice', () => {
  test.use({ timezoneId: 'Asia/Kolkata', locale: 'en-IN' })

  test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)

  // The page leaves the app before its workspace's runner goes, so no read is cut off by the deletion
  test.afterEach(async ({ page, org }) => {
    await page.goto('about:blank')
    await deleteWorkspaces(org)
  })

  test('offered once per workspace: Not now hides it, Use it writes the zone and keeps the other preferences', async ({ page, org, fakeGithub, fakeModel }) => {
    test.setTimeout(420_000)
    const { workspace } = await createReadyWorkspace(page, org, { fakeGithub, model: fakeModel })
    await expect(page.locator('html')).toHaveAttribute('lang', 'en')
    const notice = page.locator('[data-timezone-notice]')
    await expect(notice).toContainText(en('cloud.timezone.notice', { zone: 'Asia/Kolkata' }))
    await expectNoSeriousViolations(page)
    expect(await rawKeysOnScreen(page)).toEqual([])

    // Not now: hidden for this workspace, also after a reload, and nothing written
    await notice.getByRole('button', { name: en('cloud.timezone.notNow'), exact: true }).click()
    await expect(notice).toHaveCount(0)
    await reloadApp(page)
    await staysHidden(page)
    expect(await readPreferences(page)).not.toHaveProperty('timezone')
    expect(await page.evaluate(() => window.localStorage.getItem('nexgile.web.timezoneNotice.v1'))).toContain(workspace.id)

    // Without the browser's note it is offered again
    await page.evaluate(() => window.localStorage.removeItem('nexgile.web.timezoneNotice.v1'))
    await reloadApp(page)
    await expect(notice).toBeVisible()

    // A write the runner refuses: the notice stays with its error, and nothing is written
    await writePreferences(page, { name: 'Ada', notes: 'Prefers short answers.', location: { city: 'Pune' } })
    await page.evaluate(() => {
      const api = (window as unknown as { electronAPI: PreferencesApi & { keptWrite?: PreferencesApi['writePreferences'] } }).electronAPI
      api.keptWrite = api.writePreferences
      api.writePreferences = async () => ({ success: false, error: 'refused by the test' })
    })
    const use = notice.getByRole('button', { name: en('cloud.timezone.use'), exact: true })
    await use.click()
    await expect(notice.getByRole('alert')).toHaveText(en('cloud.timezone.failed'))
    await expect(use).toBeEnabled()
    expect(await readPreferences(page)).not.toHaveProperty('timezone')
    await page.evaluate(() => {
      const api = (window as unknown as { electronAPI: PreferencesApi & { keptWrite?: PreferencesApi['writePreferences'] } }).electronAPI
      api.writePreferences = api.keptWrite!
      delete api.keptWrite
    })

    // Use it: the zone is written next to what the preferences already held
    await use.click()
    await expect(notice).toHaveCount(0)
    expect(await readPreferences(page)).toMatchObject({ name: 'Ada', notes: 'Prefers short answers.', location: { city: 'Pune' }, timezone: 'Asia/Kolkata' })

    // A saved zone: no notice, even without the browser's note
    await page.evaluate(() => window.localStorage.removeItem('nexgile.web.timezoneNotice.v1'))
    await reloadApp(page)
    await staysHidden(page)

    // Settings > Preferences shows them, and a changed name leaves alone what the page does not show
    const kept = { includeCoAuthoredBy: false, diffViewer: { diffStyle: 'split' } }
    await writePreferences(page, { ...await readPreferences(page) as object, ...kept })
    await page.goto(`${new URL(page.url()).pathname}?route=settings/preferences`)
    const settings = page.getByRole('dialog', { name: en('sidebar.settings') })
    const name = settings.getByPlaceholder(en('settings.preferences.namePlaceholder'))
    await expect(name).toHaveValue('Ada')
    await name.fill('Ada 🚆')
    await settings.getByRole('button', { name: en('settings.appearance.title'), exact: true }).click()
    await expect.poll(() => readPreferences(page)).toMatchObject({ name: 'Ada 🚆', timezone: 'Asia/Kolkata', location: { city: 'Pune' }, ...kept })
  })
})

test.describe('a scheduled task in Asia/Kolkata', () => {
  test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)
  test.use({ timezoneId: 'Asia/Kolkata', locale: 'en-IN' })

  test.afterEach(async ({ page, org }) => {
    await page.goto('about:blank')
    await deleteWorkspaces(org)
  })

  test('made in the dialog for 09:00: listed at 09:00, stored with timezone Asia/Kolkata', async ({ page, org, fakeGithub, fakeModel }) => {
    test.setTimeout(420_000)
    const { workspace } = await createReadyWorkspace(page, org, { fakeGithub, model: fakeModel })
    // The notice for the workspace's own clock is not what this test is about
    const notice = page.locator('[data-timezone-notice]')
    if (await notice.isVisible()) await notice.getByRole('button', { name: en('cloud.timezone.notNow'), exact: true }).click()

    await page.getByTestId('project-more-menu').click()
    await page.getByTestId('project-menu-schedules').click()
    await page.getByRole('button', { name: en('projectSchedules.newButton') }).click()
    const dialog = page.getByRole('dialog')
    const name = `Morning digest ${Date.now().toString(36)}`
    await dialog.getByPlaceholder(en('projectSchedules.namePlaceholder')).fill(name)
    await dialog.getByPlaceholder(en('projectSchedules.promptPlaceholder')).fill('Write the morning digest.')
    // The dialog's schedule starts at weekdays, 09:00, on this browser's clock, by the zone's current name
    await expect(dialog).toContainText('Asia/Kolkata')
    await expect(dialog).not.toContainText('Asia/Calcutta')
    await dialog.getByRole('button', { name: en('projectSchedules.save') }).click()
    await expect(dialog).toBeHidden()

    const listed = page.getByText(en('projectSchedules.when.weekdays', { time: '09:00' })).first()
    await expect(listed).toBeVisible()
    // Its next run is at 09:00 here
    await expect(page.getByText(/^Next run: .*\b0?9:00\b/i).first()).toBeVisible()
    const stored = await page.evaluate(async (id) => {
      const api = (window as unknown as { electronAPI: { getWindowWorkspace(): Promise<string | null>; getAutomations(ws: string): Promise<unknown> } }).electronAPI
      const config = await api.getAutomations((await api.getWindowWorkspace()) ?? id) as { automations?: { SchedulerTick?: Array<Record<string, unknown>> } }
      return config.automations?.SchedulerTick ?? []
    }, workspace.id)
    expect(stored.find(m => m.name === name)).toMatchObject({ cron: '0 9 * * 1-5', timezone: 'Asia/Kolkata' })
    expect(await rawKeysOnScreen(page)).toEqual([])
    await expectNoSeriousViolations(page)
  })
})
