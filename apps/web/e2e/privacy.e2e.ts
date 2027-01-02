/**
 * OPS-07's web journeys (WEB-11) on the local stack, in Chromium, Firefox and WebKit:
 *
 * - The organisation's Data page (`/o/<org>/settings/data`) with the keyboard alone: Export data, the export becomes
 *   Ready, Download saves the archive (a zip with `manifest.json`). An admin sees the owner's export without Download
 *   (the link is the requester's only); an editor is not allowed the page. axe.
 * - An export that fails says `web.privacy.export.failed` (the list's answer turned to `failed` with `page.route`).
 * - The account's Data and privacy tab with the keyboard alone: "Download my data" downloads the person's archive; the
 *   error-report switch says this stack's build sends no reports. axe.
 * - Delete account, as a person who is no sole owner: the dialog keeps the focus inside, Escape closes it, then the
 *   account is deleted and `/sign-in` says until when its data stays; the session is gone.
 * - A sole owner's deletion is refused with `web.privacy.delete.soleOwner` naming the organisation.
 * - Delete an organisation from settings: it leaves the switcher; its owners' email links to the restore page, which
 *   brings it back.
 * - Error-report consent against a build with an error tracker address (`support/error-tracker-web.ts`): no request
 *   reaches the tracker before consent, even for an error; after turning reports on, the error's report arrives, and
 *   one from before consent never does; turned off again, nothing more is sent.
 */
import { randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'
import type { Download, Locator, Page } from '@playwright/test'
import type { DataExport } from '@nexgile/platform-client'
import { expectNoSeriousViolations } from './support/axe.ts'
import { envelopeItemTypes, startErrorTrackerWeb } from './support/error-tracker-web.ts'
import { expect, test } from './support/fixtures.ts'
import { freshOwner, localStack, waitForMail } from './support/notifications.ts'
import { platformClient } from './support/platform.ts'
import { en } from './support/session-checks.ts'
import { stack } from './support/stack.ts'
import { holds } from './support/waits.ts'

/** The export job builds and uploads the archive; the page reads the list again every few seconds. */
const READY_TIMEOUT = 180_000
const CONSENT_KEY = 'nexgile.web.crashReporting.v1'

const dataPage = (slug: string) => `/o/${encodeURIComponent(slug)}/settings/data`
const exportsOf = (page: Page, name: 'org' | 'personal') => page.locator(`[data-exports="${name}"]`)
const deleteDialog = (page: Page) => page.locator('[data-settings-dialog="delete-account"]')
/** A person of this test's own: their account changes here, so never a seeded or shared one. */
const newPerson = (label: string) => `ops07-${label}-${randomBytes(4).toString('hex')}@example.test`

/** Presses Tab until `target` has the focus: the keyboard alone. */
async function tabTo(page: Page, target: Locator, max = 60): Promise<void> {
  for (let i = 0; i < max && !(await target.evaluate(el => el === document.activeElement)); i++) await page.keyboard.press('Tab')
  await expect(target).toBeFocused()
}

/** Starts an export with the keyboard and waits until its row is Ready; returns its id. */
async function exportUntilReady(page: Page, name: 'org' | 'personal'): Promise<string> {
  const section = exportsOf(page, name)
  const created = page.waitForResponse(r => r.request().method() === 'POST' && /\/api\/v1\/(orgs\/[^/]+\/exports|me\/export)$/.test(new URL(r.url()).pathname))
  await tabTo(page, section.locator('[data-export-start]'))
  await page.keyboard.press('Enter')
  const answer = await created
  expect(answer.status()).toBe(202)
  const { exportId } = (await answer.json()) as { exportId: string }
  await expect(section.locator('[data-export-watching]')).toHaveText(en('web.privacy.export.preparing'))
  await expect(section.locator(`[data-export-row="${exportId}"]`)).toHaveAttribute('data-export-status', 'ready', { timeout: READY_TIMEOUT })
  await expect(section.locator(`[data-export-row="${exportId}"]`)).toContainText(en('web.privacy.export.status.ready'))
  return exportId
}

/** Downloads the export with the keyboard; checks the archive is a zip holding `manifest.json`. */
async function downloadWithKeyboard(page: Page, section: Locator, exportId: string, fileName: RegExp): Promise<void> {
  const button = section.locator(`[data-export-download="${exportId}"]`)
  await tabTo(page, button)
  const saved: Promise<Download> = page.waitForEvent('download', { timeout: 60_000 })
  await page.keyboard.press('Enter')
  const download = await saved
  expect(download.suggestedFilename()).toMatch(fileName)
  const path = test.info().outputPath(download.suggestedFilename())
  await download.saveAs(path)
  const bytes = readFileSync(path)
  expect(bytes.subarray(0, 4).toString('latin1')).toBe('PK\u0003\u0004')
  expect(bytes.includes(Buffer.from('manifest.json'))).toBe(true)
}

test('the Data page with the keyboard alone: Export data, Ready, Download; an admin sees no Download, an editor no page; axe', async ({ page, browser, org, addMember, signInAs }) => {
  await page.goto(dataPage(org.slug))
  await expect(page.getByRole('heading', { level: 1, name: en('web.privacy.org.title') })).toBeVisible()
  await expect(exportsOf(page, 'org').locator('[data-exports-empty]')).toHaveText(en('web.privacy.export.none'))
  await expectNoSeriousViolations(page)

  const exportId = await exportUntilReady(page, 'org')
  await expect(exportsOf(page, 'org').locator(`[data-export-row="${exportId}"]`)).toContainText(en('web.privacy.export.byYou'))
  await downloadWithKeyboard(page, exportsOf(page, 'org'), exportId, new RegExp(`^nexgile-export-${org.slug}-\\d{4}-\\d{2}-\\d{2}\\.zip$`))
  await expectNoSeriousViolations(page)

  // An admin lists the owner's export, without Download: its link is issued to the person who asked only
  await addMember(org, 'admin@acme.test', 'admin')
  await addMember(org, 'editor@acme.test', 'editor')
  const adminPage = await (await browser.newContext()).newPage()
  await signInAs(adminPage, 'admin@acme.test', dataPage(org.slug))
  const row = exportsOf(adminPage, 'org').locator(`[data-export-row="${exportId}"]`)
  await expect(row).toContainText(en('web.privacy.export.bySomeoneElse'))
  await expect(row.locator('[data-export-download]')).toHaveCount(0)
  const asAdmin = await platformClient(adminPage.request).call('orgs.exports.get', { params: { orgId: org.id, exportId } })
  expect([asAdmin.status, asAdmin.requestedByMe, 'url' in asAdmin]).toEqual(['ready', false, false])

  const editorPage = await (await browser.newContext()).newPage()
  await signInAs(editorPage, 'editor@acme.test', dataPage(org.slug))
  await expect(editorPage.getByText(en('web.settings.notAllowed'))).toBeVisible()
  await expect(editorPage.locator('[data-exports]')).toHaveCount(0)
  await adminPage.context().close()
  await editorPage.context().close()
  // Close the page first: its requests after the organisation is deleted (after the test) would answer 404, and
  // consoleGuard fails the test on them (a run logged two: /orgs/<id>/flags and /orgs/<id>/workspaces)
  await page.close()
})

test('an export that fails says web.privacy.export.failed', async ({ page, org }) => {
  await page.goto(dataPage(org.slug))
  await expect(exportsOf(page, 'org').locator('[data-exports-empty]')).toBeVisible()
  // Every read of the list after the start answers the export as failed (the job itself may well succeed)
  let started = ''
  await page.route(`**/api/v1/orgs/${org.id}/exports`, async route => {
    if (route.request().method() !== 'GET' || !started) return route.fallback()
    const response = await route.fetch()
    const body = (await response.json()) as { exports: DataExport[] }
    const failed = body.exports.map(e => (e.exportId === started ? { exportId: e.exportId, kind: e.kind, status: 'failed' as const, createdAt: e.createdAt, finishedAt: new Date().toISOString(), requestedByMe: e.requestedByMe, error: 'e2e: forced failure' } : e))
    await route.fulfill({ response, json: { exports: failed } })
  })
  const created = page.waitForResponse(r => r.request().method() === 'POST' && new URL(r.url()).pathname === `/api/v1/orgs/${org.id}/exports`)
  await exportsOf(page, 'org').getByRole('button', { name: en('web.privacy.org.exportAction') }).click()
  started = ((await (await created).json()) as { exportId: string }).exportId
  await expect(exportsOf(page, 'org').getByRole('alert')).toHaveText(en('web.privacy.export.failed'))
  await expect(exportsOf(page, 'org').locator(`[data-export-row="${started}"]`)).toContainText(en('web.privacy.export.status.failed'))
  await expect(exportsOf(page, 'org').locator('[data-export-download]')).toHaveCount(0)
  await expectNoSeriousViolations(page)
  await page.unroute(`**/api/v1/orgs/${org.id}/exports`)
})

test('Data and privacy with the keyboard alone: Download my data saves the person\'s archive; this build sends no error reports; axe', async ({ page, org, addMember, signInAs }) => {
  const person = newPerson('export')
  await addMember(org, person, 'editor')
  await signInAs(page, person, '/account')
  // The account's tabs: to the tablist, then End, the last tab
  const privacyTab = page.getByRole('tab', { name: en('web.account.tabs.privacy') })
  await tabTo(page, page.getByRole('tab', { selected: true }))
  await page.keyboard.press('End')
  await expect(page).toHaveURL(`${stack.web}/account/privacy`)
  await expect(privacyTab).toBeFocused()
  await expect(privacyTab).toHaveAttribute('aria-selected', 'true')
  await expect(page.getByRole('heading', { level: 2, name: en('web.privacy.export.title') })).toBeVisible()
  // No error tracker address in the stack's build: the switch keeps the answer, and the page says nothing is sent
  await expect(page.locator('[data-crash-reports-unavailable]')).toHaveText(en('web.privacy.crashReports.unavailable'))
  await expectNoSeriousViolations(page)

  const exportId = await exportUntilReady(page, 'personal')
  await downloadWithKeyboard(page, exportsOf(page, 'personal'), exportId, /^nexgile-export-personal-\d{4}-\d{2}-\d{2}\.zip$/)

  const reports = page.getByRole('switch', { name: en('web.privacy.crashReports.enable') })
  await expect(reports).toHaveAttribute('aria-checked', 'false')
  await tabTo(page, reports)
  await page.keyboard.press('Space')
  await expect(reports).toHaveAttribute('aria-checked', 'true')
  expect(await page.evaluate(key => localStorage.getItem(key), CONSENT_KEY)).toBe('"granted"')
  await page.keyboard.press('Space')
  await expect(reports).toHaveAttribute('aria-checked', 'false')
  expect(await page.evaluate(key => localStorage.getItem(key), CONSENT_KEY)).toBe('"denied"')
  await expectNoSeriousViolations(page)
})

for (const isLineDown of [false, true]) {
  test(`Delete account, and its answer gets lost${isLineDown ? ', with every other for a while' : ''}: the person hears that it is deleted, not that their session ended`, async ({ page, org, addMember, signInAs, consoleGuard }) => {
    consoleGuard.allow(/ERR_CONNECTION_RESET|status of 401/)
    const person = newPerson('delete-lost')
    await addMember(org, person, 'editor')
    await signInAs(page, person, '/account/privacy', { fresh: true })
    await page.getByRole('button', { name: en('web.privacy.delete.action') }).click()
    const dialog = deleteDialog(page)
    await dialog.getByRole('textbox').fill(person)
    await page.route(url => url.pathname === '/api/v1/me', async (route) => {
      if (route.request().method() === 'DELETE') await route.fetch()
      await route.abort('connectionreset')
      if (route.request().method() === 'DELETE' && !isLineDown) await page.unrouteAll()
    })
    const confirm = dialog.getByRole('button', { name: en('web.privacy.delete.action') })
    await confirm.click()
    if (isLineDown) {
      await expect(dialog.getByText(en('cloud.common.offline'))).toBeVisible()
      await page.unrouteAll()
      await confirm.click()
    }
    await expect(page.getByRole('status').filter({ hasText: en('web.privacy.delete.doneNoDate') })).toBeVisible()
    await expect(page).toHaveURL(`${stack.web}/sign-in`)
  })
}

test('Delete account, not a sole owner: the dialog keeps the focus and Escape closes it; then signed out, /sign-in says so, the session is gone', async ({ page, org, addMember, signInAs, consoleGuard }) => {
  // The bell's last requests can meet the ended session
  consoleGuard.allow(/status of 401/)
  const person = newPerson('delete')
  await addMember(org, person, 'editor')
  // Deleting needs a sign-in within 5 minutes
  await signInAs(page, person, '/account/privacy', { fresh: true })
  const open = page.getByRole('button', { name: en('web.privacy.delete.action') })
  await tabTo(page, open)
  await page.keyboard.press('Enter')
  const dialog = deleteDialog(page)
  await expect(dialog).toBeVisible()
  await expect(dialog.getByRole('heading', { name: en('web.privacy.delete.confirmTitle') })).toBeVisible()
  await expect(dialog.locator('[data-confirm-expected]')).toHaveText(person)
  const confirm = dialog.getByRole('button', { name: en('web.privacy.delete.action') })
  await expect(confirm).toBeDisabled()
  await expectNoSeriousViolations(page)

  // The focus never reaches the page behind the dialog (the browser's own controls may take it past the last button)
  for (let i = 0; i < 8; i++) {
    await page.keyboard.press('Tab')
    const where = await page.evaluate(() => {
      const dialogElement = document.querySelector('[data-settings-dialog="delete-account"]')
      const active = document.activeElement
      return !active || active === document.body ? 'none' : dialogElement?.contains(active) ? 'dialog' : `outside: ${active.outerHTML.slice(0, 80)}`
    })
    expect(['dialog', 'none']).toContain(where)
  }
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  await expect(open).toBeFocused()

  // Again: type the email, then Delete, all with the keyboard
  await page.keyboard.press('Enter')
  await expect(dialog).toBeVisible()
  await tabTo(page, dialog.getByRole('textbox'))
  await page.keyboard.type(person)
  await expect(confirm).toBeEnabled()
  const deleted = page.waitForResponse(r => r.request().method() === 'DELETE' && new URL(r.url()).pathname === '/api/v1/me')
  await tabTo(page, confirm)
  await page.keyboard.press('Enter')
  const answer = await deleted
  expect(answer.status()).toBe(202)
  const { hardDeleteAfter } = (await answer.json()) as { hardDeleteAfter: string }
  await expect(page).toHaveURL(`${stack.web}/sign-in`)
  const shown = await page.evaluate(iso => new Intl.DateTimeFormat('en', { dateStyle: 'long', timeStyle: 'short' }).format(new Date(iso)), hardDeleteAfter)
  await expect(page.getByRole('status').filter({ hasText: en('web.privacy.delete.done', { date: shown }) })).toBeVisible()
  const me = await page.request.get(`${stack.web}/api/v1/me`, { failOnStatusCode: false })
  expect(me.status()).toBe(401)
  await expectNoSeriousViolations(page)
  // Shown once: a reload no longer says it
  await page.reload()
  await expect(page.getByText(en('web.privacy.delete.done', { date: shown }))).toHaveCount(0)
})

test.describe('a sole owner', () => {
  test.use({ orgOwner: freshOwner('privacy') })

  test('deleting the account is refused with web.privacy.delete.soleOwner naming the organisation; the account stays', async ({ page, org, addMember, signInAs, consoleGuard }) => {
    consoleGuard.allow(/status of 409/)
    await addMember(org, 'editor@acme.test', 'editor')
    await signInAs(page, org.owner.email, '/account/privacy', { fresh: true })
    await page.getByRole('button', { name: en('web.privacy.delete.action') }).click()
    const dialog = deleteDialog(page)
    await dialog.getByRole('textbox').fill(org.owner.email)
    await dialog.getByRole('button', { name: en('web.privacy.delete.action') }).click()
    await expect(dialog.getByRole('alert')).toHaveText(en('web.privacy.delete.soleOwner', { orgs: org.name }))
    await expect(dialog).toBeVisible()
    await expectNoSeriousViolations(page)
    await page.keyboard.press('Escape')
    await expect(dialog).toHaveCount(0)
    const me = await page.request.get(`${stack.web}/api/v1/me`)
    expect(me.status()).toBe(200)
  })
})

test('delete an organisation from settings: it leaves the switcher; the owners\' email links to Restore, which brings it back', async ({ page, org, signInAs }) => {
  // Deleting and restoring need a sign-in within 5 minutes
  await signInAs(page, org.owner.email, `/o/${org.slug}/settings/general`, { fresh: true })
  await page.getByRole('button', { name: en('web.settings.general.deleteAction') }).click()
  const confirmDelete = page.locator('[data-settings-dialog="delete-org"]')
  await confirmDelete.getByRole('textbox').fill(org.slug)
  await confirmDelete.getByRole('button', { name: en('web.settings.general.deleteAction') }).click()
  await expect(page).toHaveURL(`${stack.web}/welcome`)

  // It was the session's current organisation, so none is current now: the switcher asks where to work (#816)
  const switcher = page.getByRole('button', { name: en('web.orgs.switcher.choose'), exact: true })
  await switcher.click()
  await expect(page.getByRole('menu')).toBeVisible()
  await expect(page.getByRole('menu').getByRole('menuitemradio', { name: new RegExp(org.name) })).toHaveCount(0)
  await page.keyboard.press('Escape')

  // The link of PLT-12's org.deletion_scheduled email (Mailpit on the local stack; the same address elsewhere)
  let link = `${dataPage(org.slug)}#restore=${org.id}`
  if (localStack()) {
    const mail = await waitForMail(org.owner.email, new RegExp(`^${org.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} was deleted$`), 60_000)
    const found = /(https?:\/\/\S+\/settings\/data#restore=[0-9a-f-]+)/.exec(mail.Text)?.[1]
    expect(found).toBeTruthy()
    const url = new URL(found!)
    link = `${url.pathname}${url.hash}`
    expect(link).toBe(`${dataPage(org.slug)}#restore=${org.id}`)
  }
  await page.goto(link)
  await expect(page.getByRole('heading', { level: 1, name: en('web.privacy.restore.title') })).toBeVisible()
  // The id moved into the query, so a sign-in on the way keeps it
  await expect(page).toHaveURL(`${stack.web}${dataPage(org.slug)}?restore=${org.id}`)
  await expectNoSeriousViolations(page)
  await page.getByRole('button', { name: en('web.privacy.restore.action') }).click()
  await expect(page).toHaveURL(`${stack.web}/o/${org.slug}/settings/general`)
  await expect(page.getByRole('button', { name: new RegExp(`^Organisation: ${org.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}, `) })).toBeVisible()
  const me = (await (await page.request.get(`${stack.web}/api/v1/me`)).json()) as { memberships: Array<{ orgId: string }> }
  expect(me.memberships.some(m => m.orgId === org.id)).toBe(true)
})

test('error-report consent: nothing reaches the tracker before it, even for an error; after it, the error\'s report does @slow', async ({ page, org, addMember, signInAs, requestGuard }) => {
  test.slow()
  const app = await startErrorTrackerWeb()
  try {
    requestGuard.allow(app.web)
    requestGuard.allow(app.tracker)
    const person = newPerson('consent')
    await addMember(org, person, 'editor')
    await signInAs(page, person)
    // The same host, another port: the session cookie is the host's
    await page.goto(`${app.web}/account/privacy`)
    const reports = page.getByRole('switch', { name: en('web.privacy.crashReports.enable') })
    await expect(reports).toHaveAttribute('aria-checked', 'false', { timeout: 120_000 })
    await expect(page.locator('[data-crash-reports-unavailable]')).toHaveCount(0)

    const raise = (message: string) => page.evaluate(text => window.dispatchEvent(new ErrorEvent('error', { error: new Error(text), message: text })), message)
    await raise('nexgile-e2e-before-consent')
    await holds(() => app.requests().length, 0, 3_000, 'requests to the error tracker before consent')

    await tabTo(page, reports)
    await page.keyboard.press('Space')
    await expect(reports).toHaveAttribute('aria-checked', 'true')
    // The reporter starts on the yes (its session envelope comes first), then reports the next error
    await expect.poll(() => app.requests().some(r => envelopeItemTypes(r.body).includes('session')), { timeout: 30_000 }).toBe(true)
    await raise('nexgile-e2e-after-consent')
    const events = () => app.requests().filter(r => envelopeItemTypes(r.body).includes('event'))
    await expect.poll(() => events().length, { timeout: 30_000 }).toBe(1)
    const [event] = events()
    expect(event!.body).toContain('nexgile-e2e-after-consent')
    expect(event!.path).toMatch(/^\/api\/1\/envelope\//)
    // The report of the error from before consent is never sent; the event names no person or organisation
    for (const request of app.requests()) expect(request.body).not.toContain('nexgile-e2e-before-consent')
    expect(event!.body).not.toContain(person)
    expect(event!.body).not.toContain(org.slug)

    await page.keyboard.press('Space')
    await expect(reports).toHaveAttribute('aria-checked', 'false')
    await raise('nexgile-e2e-after-no')
    await holds(() => events().length, 1, 3_000, 'error reports after turning them off')
    await expectNoSeriousViolations(page)
  } finally {
    // Leave the test's web server before it stops: closing it under an open page cuts the notification stream and
    // Vite's client socket, which the page logs as errors
    await page.goto('about:blank').catch(() => undefined)
    await app.close()
  }
})
