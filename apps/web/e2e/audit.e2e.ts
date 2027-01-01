/**
 * WEB-18's Audit log (`/o/<slug>/settings/audit`) on the local stack, in Chromium, Firefox and WebKit, in a fresh
 * organisation of the `org` fixture.
 *
 * - The events a test causes through WEB-07's Members page (an invitation sent, a role changed) are listed with who
 *   did them; the filters (action family, who, target, outcome, days) narrow the list and the request; a CSV export
 *   with the `member.*` filter holds only matching rows, and a JSON Lines export holds the chain's header and footer.
 * - The export goes where the browser can write it: in Chromium straight into the file `showSaveFilePicker` gave (a
 *   stand-in file the test reads, since no test can press the native save dialog), elsewhere a download.
 * - Export failures keep the filters and save nothing: a 500 answer shows its request id; a stream that breaks after
 *   its first chunk (served by a small server of the test's own) shows the answer's request id and leaves no file;
 *   `export_running` (409) is worded.
 * - Details are text: an `img` tag with `onerror` in an event's `details` (by `page.route`: no PLT-10 action records
 *   a name) and in the real user agent of a rename (the organisation renamed to the same tag through the platform
 *   client) shows literally in the list and the details; the test fails on any `dialog`.
 * - A new organisation lists only its own creation; 10,000 events (`page.route`, 25 a page) page by cursor, each row
 *   once and in order. `@perf`: each page shows within 300 ms of its answer, on the built app in Chromium (CI's
 *   built-app step; the development server's unbundled modules are not what the budget is for).
 * - Tenant isolation: as a member of this organisation, Globex Dev's settings pages are the not-found page, and its
 *   `usage.summary`, `audit.list`, `audit.export` and service-token list answer 404 with no data.
 * - An auditor: a viewer whom the owner lets read the log finds the page, exports, and connects a monitoring system with a token of
 *   their own, which follows the log and does nothing else; taken back, page and token are closed.
 * - An editor does not see the page. axe on the page and the details at 1280 px and 390 px.
 */
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { readFile, writeFile } from 'node:fs/promises'
import type { Page } from '@playwright/test'
import { savedAt } from './support/downloads.ts'
import { expectNoSeriousViolations } from './support/axe.ts'
import { expect, signInAs as signIn, test, type TestOrg } from './support/fixtures.ts'
import { signedInRequestContext } from './support/people.ts'
import { isDevelopmentVersion } from './support/perf.ts'
import { platformClient } from './support/platform.ts'
import { en } from './support/session-checks.ts'
import { stack } from './support/stack.ts'

const shot = (page: Page, name: string) => page.screenshot({ path: test.info().outputPath(`${name}.png`), fullPage: true })
const auditPage = (org: TestOrg) => `/o/${org.slug}/settings/audit`
const rows = (page: Page) => page.locator('[data-settings-table="audit"] tbody tr')
/**
 * CAG-2 (#789): just after an organisation is made, a job publishes Nexgile's built-in skill in its Skills Library,
 * which records the bundle's upload and the skill's version. Those rows may or may not be there when the page loads,
 * so these tests look at the organisation's own creation, and allow only the seed's rows beside it (#812).
 */
const SEEDED_ACTIONS = ['object.uploaded', 'skills.version_published']
const created = (page: Page) => rows(page).filter({ hasText: 'org.created' })
const shownActions = (page: Page) => page.locator('[data-settings-table="audit"] [data-audit-action]').allTextContents()
const XSS = '<img src=x onerror=alert(1)>'

/** In Chromium, a stand-in for the file `showSaveFilePicker` gives: what is written, closed or aborted. */
async function standInFilePicker(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const w = window as unknown as Record<string, unknown>
    w.showSaveFilePicker = async (options: { suggestedName: string }) => {
      const decoder = new TextDecoder()
      const file = { name: options.suggestedName, text: '', closed: false, aborted: false }
      w.__exportFile = file
      return {
        createWritable: async () => ({
          write: async (data: Uint8Array) => { file.text += decoder.decode(data, { stream: true }) },
          close: async () => { file.closed = true },
          abort: async () => { file.aborted = true },
        }),
      }
    }
  })
}

/**
 * A shell page's lazily loaded notification parts (the bell, the toaster, the stream) have arrived, so the next
 * page.goto cancels no import: Firefox and WebKit report a cancelled import as an uncaught error.
 */
async function notificationsLoaded(page: Page, streamRequested: Promise<unknown>): Promise<void> {
  await expect(page.locator('[data-notification-bell]')).toBeVisible()
  await expect(page.locator('section[aria-label^="Notifications"]')).toBeAttached()
  await streamRequested
}

type ExportFile = { name: string; text: string; closed: boolean; aborted: boolean }
const exportFile = (page: Page) => page.evaluate(() => (window as unknown as { __exportFile?: ExportFile }).__exportFile ?? null)

/** Presses Export and returns the saved file's name and text: the picked file in Chromium, else the download. */
async function exportNow(page: Page, browserName: string): Promise<{ name: string; text: string }> {
  if (browserName === 'chromium') {
    await page.locator('[data-audit-export]').click()
    await expect.poll(async () => (await exportFile(page))?.closed ?? false, { timeout: 20_000 }).toBe(true)
    const file = (await exportFile(page))!
    expect(file.aborted).toBe(false)
    return { name: file.name, text: file.text }
  }
  const download = page.waitForEvent('download')
  await page.locator('[data-audit-export]').click()
  const file = await download
  return { name: file.suggestedFilename(), text: await readFile(await savedAt(file), 'utf8') }
}

/** The rows of a CSV text (quoted fields may hold commas, quotes and line breaks). */
function parseCsv(text: string): string[][] {
  const out: string[][] = []
  let row: string[] = []
  let field = ''
  let quoted = false
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { field += '"'; i++ } else if (c === '"') quoted = false
      else field += c
    } else if (c === '"') quoted = true
    else if (c === ',') { row.push(field); field = '' } else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++
      row.push(field); out.push(row); row = []; field = ''
    } else field += c
  }
  if (field !== '' || row.length > 0) { row.push(field); out.push(row) }
  return out
}

/** Every event of the organisation, once all are in the chain (an export holds sealed rows only). */
async function sealedEvents(page: Page, org: TestOrg): Promise<Array<{ action: string; sealed: boolean; target: { type: string; id: string } | null }>> {
  const client = platformClient(page.request)
  let items: Array<{ action: string; sealed: boolean; target: { type: string; id: string } | null }> = []
  await expect.poll(async () => {
    items = (await client.call('audit.list', { params: { orgId: org.id }, query: { limit: 100 } })).items
    return items.every(e => e.sealed)
  }, { timeout: 30_000, message: 'every event sealed into the chain' }).toBe(true)
  return items
}

test('the events of the Members page are listed; the filters narrow them; a CSV export with member.* holds only matching rows', async ({ page, org, addMember, browserName }, testInfo) => {
  if (browserName === 'chromium') await standInFilePicker(page)
  const editorId = await addMember(org, 'editor@acme.test', 'editor')
  const invited = `audit-${Date.now()}@example.test`

  // Through WEB-07's Members page: an invitation and a role change
  await page.goto(`/o/${org.slug}/settings/members`)
  await page.getByRole('button', { name: en('web.settings.members.invite'), exact: true }).click()
  await page.getByLabel(en('web.settings.invite.addresses'), { exact: true }).fill(invited)
  await page.locator('[data-invite-role="viewer"]').click()
  await page.locator('[data-invite-send]').click()
  await expect(page.locator(`[data-invited="${invited}"]`)).toBeVisible()
  await page.getByRole('button', { name: en('web.settings.members.done') }).click()
  await page.locator(`[data-settings-table="members"] tr[data-row-key="${editorId}"]`).getByRole('combobox', { name: en('web.settings.members.roleOf', { name: 'Eddie Editor' }) }).selectOption('viewer')
  await expect(page.getByRole('status').filter({ hasText: en('web.settings.members.roleChanged', { name: 'Eddie Editor', role: en('web.orgs.role.viewer') }) })).toBeVisible()

  const listed: URL[] = []
  page.on('request', r => { if (new URL(r.url()).pathname === `/api/v1/orgs/${org.id}/audit-events`) listed.push(new URL(r.url())) })
  await page.goto(auditPage(org))
  await expect(page.getByRole('heading', { level: 1, name: en('web.settings.audit.title') })).toBeVisible()
  const all = await sealedEvents(page, org)
  for (const action of ['org.created', 'invitation.created', 'invitation.accepted', 'member.role_changed']) expect(all.map(e => e.action)).toContain(action)
  await page.reload()
  await expect(rows(page)).toHaveCount(all.length)
  expect(await shownActions(page)).toEqual(all.map(e => e.action))
  const roleRow = rows(page).filter({ has: page.locator('[data-audit-action]', { hasText: /^member\.role_changed$/ }) })
  await expect(roleRow.locator('[data-audit-actor]')).toHaveText('Olivia Owner')
  await expect(roleRow.locator('[data-audit-outcome="success"]')).toHaveText(en('web.settings.audit.outcome.success'))
  await expect(roleRow.locator('[data-audit-summary]')).toContainText('"to":"viewer"')
  await expectNoSeriousViolations(page)
  await shot(page, 'audit-owner-1280')

  // The details, read only
  await roleRow.locator('[data-audit-details]').click()
  const details = page.locator('dialog[data-settings-dialog="audit-details"]')
  await expect(details.getByRole('heading', { name: en('web.settings.audit.detailsTitle') })).toBeVisible()
  await expect(details.locator('[data-audit-outcome="success"]')).toBeVisible()
  await expect(details.locator('[data-audit-detail-list]')).toContainText('member.role_changed')
  await expect(details.getByRole('button', { name: en('web.settings.audit.copyJson') })).toBeVisible()
  await expect(details.locator('[data-audit-detail-json]')).toContainText('"to": "viewer"')
  await expect(details.locator('[data-audit-detail-list]')).toContainText(en('web.settings.audit.requestId'))
  await expect(details.getByRole('textbox')).toHaveCount(0)
  await expectNoSeriousViolations(page, { include: 'dialog[data-settings-dialog="audit-details"]' })
  await shot(page, 'audit-details')
  await details.getByRole('button', { name: en('web.settings.audit.close') }).click()
  await expect(details).toHaveCount(0)
  await expect(roleRow.locator('[data-audit-details]')).toBeFocused()

  // Typing sends nothing; Apply narrows to member.*
  const before = listed.length
  await page.locator('[data-audit-family]').selectOption('member')
  expect(listed.length).toBe(before)
  await page.locator('[data-audit-apply]').click()
  await expect.poll(() => listed.at(-1)?.searchParams.get('action')).toBe('member.*')
  await expect(rows(page)).toHaveCount(all.filter(e => e.action.startsWith('member.')).length)
  expect(new Set(await shownActions(page))).toEqual(new Set(['member.role_changed']))

  // Who, target and outcome go to the request too (the role change's target as PLT-10 recorded it)
  const target = all.find(e => e.action === 'member.role_changed')!.target!
  expect(target.id).toContain(editorId)
  await page.locator('[data-audit-actor-filter]').selectOption(`user:${org.owner.userId}`)
  await page.locator('[data-audit-target-type]').fill(target.type)
  await page.locator('[data-audit-target-id]').fill(target.id)
  await page.locator('[data-audit-outcome-filter]').selectOption('success')
  await page.locator('[data-audit-apply]').click()
  await expect.poll(() => listed.at(-1)?.searchParams.get('targetId')).toBe(target.id)
  const q = listed.at(-1)!.searchParams
  expect([q.get('actorType'), q.get('actorId'), q.get('targetType'), q.get('outcome'), q.get('limit')]).toEqual(['user', org.owner.userId, target.type, 'success', '25'])
  await expect(rows(page)).toHaveCount(1)
  // Denied events: none
  await page.locator('[data-audit-outcome-filter]').selectOption('denied')
  await page.locator('[data-audit-apply]').click()
  await expect(page.getByText(en('web.settings.audit.empty'))).toBeVisible()

  // Days: an end before the start is said and sends nothing
  const sent = listed.length
  await page.locator('[data-audit-to]').fill('2026-01-01')
  await page.locator('[data-audit-from]').fill('2026-01-02')
  await page.locator('[data-audit-apply]').click()
  await expect(page.locator('[data-audit-filter-problem]')).toHaveText(en('web.settings.audit.filters.rangeOrder'))
  expect(listed.length).toBe(sent)
  await page.locator('[data-audit-reset]').click()
  await expect(rows(page)).toHaveCount(all.length)

  // CSV with member.*: only matching rows
  await page.locator('[data-audit-family]').selectOption('member')
  await page.locator('[data-audit-apply]').click()
  await expect(rows(page)).toHaveCount(all.filter(e => e.action.startsWith('member.')).length)
  const exported = page.waitForRequest(r => r.method() === 'POST' && new URL(r.url()).pathname === `/api/v1/orgs/${org.id}/audit-events/export`)
  const csv = await exportNow(page, browserName)
  expect((await exported).postDataJSON()).toMatchObject({ format: 'csv', filters: { action: ['member.*'] } })
  expect(csv.name).toMatch(new RegExp(`^audit-${org.slug}-\\d{4}-\\d{2}-\\d{2}-\\d{4}-\\d{2}-\\d{2}\\.csv$`))
  const table = parseCsv(csv.text).filter(r => r.length > 1)
  const action = table[0]!.indexOf('action')
  expect(action).toBeGreaterThan(-1)
  const exportedActions = table.slice(1).map(r => r[action])
  expect(exportedActions.length).toBe(all.filter(e => e.action.startsWith('member.')).length)
  expect(new Set(exportedActions)).toEqual(new Set(['member.role_changed']))
  await expect(page.locator('[data-audit-export-status="done"]')).toHaveText(en(exportedActions.length === 1 ? 'web.settings.audit.export.done_one' : 'web.settings.audit.export.done_other', { count: exportedActions.length }))
  await writeFile(testInfo.outputPath('audit-export-member-filter.csv'), csv.text)

  // JSON Lines: the chain's header, the rows, its footer
  await page.locator('[data-audit-format]').selectOption('jsonl')
  const jsonl = await exportNow(page, browserName)
  const lines = jsonl.text.trim().split('\n').map(l => JSON.parse(l) as Record<string, unknown>)
  expect(lines.length).toBe(exportedActions.length + 2)
  await writeFile(testInfo.outputPath('audit-export-member-filter.jsonl'), jsonl.text)
})

test('export failures keep the filters and save nothing: a 500 names its request id, a broken stream too, export_running is worded', async ({ page, org, browserName, consoleGuard, requestGuard }) => {
  // The browser reports the failures the test causes
  consoleGuard.allow(/status of (409|500)|ERR_INCOMPLETE_CHUNKED_ENCODING|ERR_CONNECTION|NetworkError|network|Load failed|terminated|aborted/i)
  if (browserName === 'chromium') await standInFilePicker(page)
  let downloads = 0
  page.on('download', () => { downloads++ })
  await page.goto(auditPage(org))
  await expect(rows(page).first()).toBeVisible()
  await page.locator('[data-audit-family]').selectOption('org')
  await page.locator('[data-audit-apply]').click()
  const exportRoute = `**/api/v1/orgs/${org.id}/audit-events/export`
  const failed = page.locator('[data-audit-export-failed]')
  const reported = () => page.evaluate(() => (window as unknown as { __nexgileSettingsReports?: Array<{ message: string; extra: Record<string, string> }> }).__nexgileSettingsReports ?? [])
  const reports: Awaited<ReturnType<typeof reported>> = []

  // 500 before the stream
  await page.route(exportRoute, r => r.fulfill({ status: 500, contentType: 'application/json', headers: { 'x-request-id': 'req_e2e_export_500' }, body: JSON.stringify({ error: { code: 'internal', message: 'Something failed.', requestId: 'req_e2e_export_500' } }) }))
  await page.locator('[data-audit-export]').click()
  await expect(failed).toHaveText(en('web.settings.audit.export.failedWithId', { requestId: 'req_e2e_export_500' }))
  await expect(page.locator('[data-audit-family]')).toHaveValue('org')
  await page.unroute(exportRoute)

  // A stream that breaks after its first chunk: a server of the test's own answers it
  const server = await brokenStreamServer()
  try {
    const { port } = server.address() as AddressInfo
    const address = `http://127.0.0.1:${port}/export`
    requestGuard.allow(address)
    // WebKit asks the page's own policy about the address that a request is sent on to: a built app may go there now. A page of
    // Vite's development server has no policy
    if (browserName === 'webkit') {
      await page.route(`${stack.web}${auditPage(org)}`, async (route) => {
        const response = await route.fetch()
        const headers = response.headers()
        const policy = headers['content-security-policy']?.replace("connect-src 'self'", `connect-src 'self' http://127.0.0.1:${port}`)
        await route.fulfill({ response, headers: { ...headers, ...(policy && { 'content-security-policy': policy }) } })
      })
      // the page keeps its reports until it is loaded anew
      reports.push(...await reported())
      await page.goto(auditPage(org))
      await page.locator('[data-audit-family]').selectOption('org')
      await page.locator('[data-audit-apply]').click()
    }
    await page.route(exportRoute, r => r.continue({ url: address }))
    await page.locator('[data-audit-export]').click()
    await expect(failed).toHaveText(en('web.settings.audit.export.failedWithId', { requestId: 'req_e2e_broken_stream' }), { timeout: 15_000 })
    await expect(page.locator('[data-audit-family]')).toHaveValue('org')
    if (browserName === 'chromium') {
      const file = (await exportFile(page))!
      expect([file.aborted, file.closed]).toEqual([true, false])
    }
    await page.unroute(exportRoute)
  } finally {
    await new Promise<void>(resolve => server.close(() => resolve()))
  }

  // Another export already running: PLT-10's 409
  await page.route(exportRoute, r => r.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({ error: { code: 'conflict', message: 'An export of this organisation is running.', requestId: 'req_e2e_export_409', details: { reason: 'export_running' } } }) }))
  await page.locator('[data-audit-export]').click()
  await expect(failed).toHaveText(en('web.settings.audit.export.running'))
  await page.unroute(exportRoute)
  await expectNoSeriousViolations(page)
  // No download in Firefox and WebKit: nothing partial was saved
  expect(downloads).toBe(0)
  // The two unexpected failures were reported to the CrashReporter, by request id only
  reports.push(...await reported())
  // the built app keeps no list of its reports (`SETTINGS_REPORTS_GLOBAL`)
  if (await isDevelopmentVersion(page)) expect(reports.map(r => r.message)).toEqual(['Settings page audit: internal (500)', 'Settings page audit: ExportStreamFailed'])
})

test('details are text: an img tag in details and in a real user agent shows literally, no dialog opens', async ({ page, org }) => {
  page.on('dialog', dialog => { throw new Error(`a dialog opened: ${dialog.message()}`) })
  // The organisation renamed to the tag through the platform client, by a request whose user agent is the tag
  const me = (await (await page.request.get(`${stack.web}/api/v1/me`)).json()) as { csrfToken: string }
  const renamed = await page.request.patch(`${stack.web}/api/v1/orgs/${org.id}`, {
    headers: { origin: stack.web, 'x-csrf-token': me.csrfToken, 'user-agent': XSS },
    data: { name: XSS },
  })
  expect(renamed.status()).toBe(200)
  // PLT-10 records which fields changed, not the name: the details of a row with the tag come from page.route
  const listRoute = `**/api/v1/orgs/${org.id}/audit-events?**`
  await page.route(listRoute, async r => {
    const answer = await r.fetch()
    const body = (await answer.json()) as { items: Array<{ action: string; details: Record<string, unknown> }> }
    for (const item of body.items) if (item.action === 'org.created') item.details = { ...item.details, note: XSS }
    await r.fulfill({ response: answer, json: body })
  })
  await page.goto(auditPage(org))
  const updated = rows(page).filter({ has: page.locator('[data-audit-action]', { hasText: /^org\.updated$/ }) })
  const created = rows(page).filter({ has: page.locator('[data-audit-action]', { hasText: /^org\.created$/ }) })
  await expect(created.locator('[data-audit-summary]')).toContainText(XSS)
  await created.locator('[data-audit-details]').click()
  const details = page.locator('dialog[data-settings-dialog="audit-details"]')
  await expect(details.locator('[data-audit-detail-json]')).toContainText(XSS)
  await details.getByRole('button', { name: en('web.settings.audit.close') }).click()
  await updated.locator('[data-audit-details]').click()
  await expect(details.locator('[data-audit-detail-list]')).toContainText(XSS)
  expect(await page.locator('img[src="x"]').count()).toBe(0)
  await expectNoSeriousViolations(page, { include: 'dialog[data-settings-dialog="audit-details"]' })
  await details.getByRole('button', { name: en('web.settings.audit.close') }).click()
  // The organisation's name shows as text in the settings frame too
  await expect(page.getByRole('navigation', { name: en('web.settings.navLabel') }).locator('p').first()).toHaveText(XSS)
})

/**
 * 10,000 generated events behind the audit route, 25 a page by cursor: the page reloads on them and "Load more" reads
 * 40 pages. Each entry of the answer is the time in ms from that page's answer to its rows on screen.
 */
async function pageThroughGeneratedEvents(page: Page, org: TestOrg): Promise<{ pages: number; msAfterAnswer: number[] }> {
  const total = 10_000
  const base = Date.parse('2026-11-30T12:00:00Z')
  const event = (i: number) => ({
    id: `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`,
    occurredAt: new Date(base - i * 60_000).toISOString(),
    actor: { type: 'user', id: org.owner.userId, displayName: 'Olivia Owner', isMember: true },
    action: ['member.role_changed', 'workspace.created', 'git.connected', 'secret.set'][i % 4],
    target: { type: 'member', id: `t-${i}` },
    outcome: 'success',
    ip: '127.0.0.1',
    userAgent: 'e2e',
    requestId: `req_${i}`,
    details: { n: i },
    sealed: true,
    chainSeq: total - i,
  })
  await page.route(`**/api/v1/orgs/${org.id}/audit-events?**`, r => {
    const url = new URL(r.request().url())
    const from = Number(url.searchParams.get('cursor') ?? '0')
    const items = Array.from({ length: Math.min(25, total - from) }, (_, k) => event(from + k))
    return r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ items, nextCursor: from + 25 < total ? String(from + 25) : null }) })
  })
  await page.reload()
  await expect(rows(page)).toHaveCount(25)
  const pages = 40
  const msAfterAnswer: number[] = []
  const more = page.getByRole('button', { name: en('web.settings.table.loadMore') })
  for (let p = 2; p <= pages; p++) {
    const answered = page.waitForResponse(r => new URL(r.url()).pathname === `/api/v1/orgs/${org.id}/audit-events` && new URL(r.url()).searchParams.get('cursor') === String((p - 1) * 25))
    await more.click()
    await answered
    const start = Date.now()
    await page.waitForFunction(n => document.querySelectorAll('[data-settings-table="audit"] tbody tr').length >= n, p * 25, { polling: 'raf' })
    msAfterAnswer.push(Date.now() - start)
  }
  return { pages, msAfterAnswer }
}

test('a new organisation lists only its own creation; 10,000 events page by cursor, each row once and in order', async ({ page, org }) => {
  await page.goto(auditPage(org))
  await expect(created(page)).toHaveCount(1)
  expect((await shownActions(page)).filter(action => !SEEDED_ACTIONS.includes(action))).toEqual(['org.created'])
  await expect(created(page).locator('[data-audit-actor]')).toHaveText('Olivia Owner')

  const { pages } = await pageThroughGeneratedEvents(page, org)
  await expect(rows(page)).toHaveCount(pages * 25)
  await expect(rows(page).first().locator('[data-audit-summary]')).toHaveText('{"n":0}')
  await expect(rows(page).last().locator('[data-audit-summary]')).toHaveText(`{"n":${pages * 25 - 1}}`)
})

// The budget is the built app's (the production bundle people get): CI runs @perf against `cloud:dev --web=dist` in
// Chromium, not on the stack jobs' development version of the app, which is not what the budget measures;
// on a development version (support/perf.ts) it skips
test('@perf 10,000 events: each page of 25 shows within 300 ms of its answer', async ({ page, org, browserName }, testInfo) => {
  test.skip(browserName !== 'chromium', 'the budget is measured in Chromium')
  await page.goto(auditPage(org))
  test.skip(await isDevelopmentVersion(page), 'the budget is the built app\'s: run it against `cloud:dev --web=dist`')
  await expect(created(page)).toHaveCount(1)
  const { pages, msAfterAnswer } = await pageThroughGeneratedEvents(page, org)
  await writeFile(testInfo.outputPath('audit-paging-ms.json'), JSON.stringify({ pages, rows: pages * 25, msAfterAnswer }))
  console.log(`[web-18] audit paging (${testInfo.project.name}): slowest page ${Math.max(...msAfterAnswer)} ms after its answer over ${pages - 1} pages`)
  expect(Math.max(...msAfterAnswer), `ms from each answer to its rows: ${msAfterAnswer.join(', ')}`).toBeLessThan(300)
  await expect(rows(page)).toHaveCount(pages * 25)
})

test('tenant isolation: Globex Dev\'s pages are the not-found page, and its calls answer 404 with no data', async ({ page, org }) => {
  // owner@acme.test is not in Globex Dev: its id from one of its own people
  const globex = await signedInRequestContext('owner@globex.test')
  let globexId: string
  try {
    globexId = (await platformClient(globex.request).call('orgs.list', {})).items.find(o => o.slug === 'globex-dev')!.id
  } finally {
    await globex.request.dispose()
  }
  for (const id of ['usage', 'billing', 'audit', 'activity', 'api-tokens']) {
    const streamRequested = page.waitForRequest(r => new URL(r.url()).pathname === '/api/v1/me/notifications/stream')
    await page.goto(`/o/globex-dev/settings/${id}`)
    await expect(page.getByRole('heading', { level: 1 }), id).toHaveText(en('web.shell.notFound.title'))
    await notificationsLoaded(page, streamRequested)
  }
  const me = (await (await page.request.get(`${stack.web}/api/v1/me`)).json()) as { csrfToken: string }
  const days = { from: new Date(Date.now() - 86_400_000).toISOString(), to: new Date().toISOString() }
  const calls = [
    page.request.get(`${stack.web}/api/v1/orgs/${globexId}/usage/summary`, { failOnStatusCode: false }),
    page.request.get(`${stack.web}/api/v1/orgs/${globexId}/audit-events`, { failOnStatusCode: false }),
    page.request.post(`${stack.web}/api/v1/orgs/${globexId}/audit-events/export`, { headers: { origin: stack.web, 'x-csrf-token': me.csrfToken }, data: { format: 'csv', ...days }, failOnStatusCode: false }),
    page.request.get(`${stack.web}/api/v1/orgs/${globexId}/api-tokens?kind=service`, { failOnStatusCode: false }),
  ]
  for (const answer of await Promise.all(calls)) {
    expect(answer.status(), answer.url()).toBe(404)
    const body = (await answer.json()) as Record<string, unknown>
    expect(Object.keys(body), answer.url()).toEqual(['error'])
  }
  // This organisation's own answers are fine
  expect((await page.request.get(`${stack.web}/api/v1/orgs/${org.id}/audit-events`)).status()).toBe(200)
})

test('an owner makes a viewer an auditor, who reads the log and lets a monitoring system follow it, and nothing else', async ({ page, org, addMember, browser }) => {
  const viewer = await addMember(org, 'viewer@acme.test', 'viewer')
  // The page itself says who reads it, and leads to the members
  await page.goto(auditPage(org))
  await page.getByRole('link', { name: en('web.settings.audit.chooseAuditor') }).click()
  const theirs = page.locator(`[data-settings-table="members"] tr[data-row-key="${viewer}"]`)
  await theirs.locator('[data-member-rights]').click()
  const dialog = page.getByRole('dialog')
  await expect(dialog).toContainText('Their role stays Viewer.')
  await dialog.getByRole('checkbox', { name: en('web.settings.members.rights.auditor.title') }).check()
  await expectNoSeriousViolations(page)
  await shot(page, 'auditor-question')
  await dialog.getByRole('button', { name: en('common.save'), exact: true }).click()
  await expect(theirs.locator('[data-member-has="auditor"]')).toHaveText(en('web.settings.members.rights.auditor.is'))
  for (const width of [1280, 390, 320]) {
    await page.setViewportSize({ width, height: 800 })
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)
    await expectNoSeriousViolations(page)
    await shot(page, `auditor-members-${width}`)
  }
  await page.setViewportSize({ width: 1280, height: 800 })

  const context = await browser.newContext()
  const hers = await context.newPage()
  await signIn(hers, 'viewer@acme.test', `/o/${org.slug}/settings/general`, { fresh: true })
  const menu = hers.getByRole('navigation', { name: en('web.settings.navLabel') })
  await expect(menu.getByRole('link', { name: en('web.settings.secrets.title') })).toHaveCount(0)
  await menu.getByRole('link', { name: en('web.settings.audit.title') }).click()
  await expect(created(hers)).toHaveCount(1)
  // Who may read it is not hers to say
  await expect(hers.getByRole('link', { name: en('web.settings.audit.chooseAuditor') })).toHaveCount(0)

  await hers.locator('[data-audit-follow]').click()
  const connect = hers.locator('dialog[data-settings-dialog="audit-follow"]')
  await expect(connect).toContainText(en('web.settings.audit.follow.ownToken'))
  const address = (await connect.locator('[data-sso-copy="audit-follow"] code').textContent())!
  expect(address).toBe(`${stack.web}/api/v1/orgs/${org.id}/audit-events/follow`)
  await expectNoSeriousViolations(hers)
  await shot(hers, 'auditor-connect')
  await hers.setViewportSize({ width: 390, height: 844 })
  await expect.poll(() => hers.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)
  await shot(hers, 'auditor-connect-390')
  await hers.setViewportSize({ width: 1280, height: 800 })

  // Her own token: the audit log's right is offered to her, an administrator's others are not
  await connect.getByRole('link', { name: en('web.settings.audit.follow.makeToken') }).click()
  await hers.getByRole('button', { name: en('web.apiTokens.create.open') }).first().click()
  const form = hers.getByRole('dialog')
  await form.getByLabel(en('web.apiTokens.create.name')).fill('SIEM')
  await expect(form.locator('[data-create-token-scope="members:write"] input')).toBeDisabled()
  await form.locator('[data-create-token-scope="audit:read"] input').check()
  await shot(hers, 'auditor-token')
  const answer = hers.waitForResponse(r => r.request().method() === 'POST' && r.url().endsWith('/api-tokens'))
  await form.locator('button[type="submit"]').click()
  const { token } = (await (await answer).json()) as { token: string }

  // What the monitoring system does: ask, keep the place, ask again
  const ask = async (after: string, status = 200) => {
    const got = await fetch(`${address}?after=${after}`, { headers: { authorization: `Bearer ${token}` } })
    expect(got.status).toBe(status)
    return (await got.json()) as { items: Array<{ action: string; chainSeq: number }>; after: number; more: boolean }
  }
  await expect.poll(async () => (await ask('0')).items.map(e => e.action), { timeout: 30_000 }).toEqual(expect.arrayContaining(['org.created', 'member.auditor_changed', 'api_token.created']))
  const { after } = await ask('latest')
  await platformClient(page.request).call('orgs.update', { params: { orgId: org.id }, body: { name: 'Renamed for the monitoring' } })
  await expect.poll(async () => (await ask(String(after))).items.map(e => e.action), { timeout: 30_000 }).toEqual(['org.updated'])
  expect((await fetch(`${stack.web}/api/v1/orgs/${org.id}/members`, { headers: { authorization: `Bearer ${token}` } })).status).toBe(403)

  // Taken back: the page and the token are closed at once
  await page.reload()
  await theirs.locator('[data-member-rights]').click()
  await dialog.getByRole('checkbox', { name: en('web.settings.members.rights.auditor.title') }).uncheck()
  await expect(dialog).toContainText(en('web.settings.members.rights.auditor.ends'))
  await dialog.getByRole('button', { name: en('common.save'), exact: true }).click()
  await expect(theirs.locator('[data-member-has]')).toHaveCount(0)
  await ask('0', 403)
  await hers.goto(auditPage(org))
  await expect(hers.getByText(en('web.settings.notAllowed'))).toBeVisible()
  await context.close()
})

test('an editor does not see Audit log; its address says not allowed', async ({ page, org, addMember, signInAs }) => {
  await addMember(org, 'editor@acme.test', 'editor')
  await signInAs(page, 'editor@acme.test', auditPage(org))
  await expect(page.getByText(en('web.settings.notAllowed'))).toBeVisible()
  await shot(page, 'audit-editor-1280')
  await expect(page.getByRole('navigation', { name: en('web.settings.navLabel') }).getByRole('link', { name: en('web.settings.audit.title') })).toHaveCount(0)
  expect((await page.request.get(`${stack.web}/api/v1/orgs/${org.id}/audit-events`, { failOnStatusCode: false })).status()).toBe(403)
})

test.describe('at 390 px', () => {
  test.use({ viewport: { width: 390, height: 844 } })

  test('the page and the details pass axe; the action shows under who did it', async ({ page, org }) => {
    await page.goto(auditPage(org))
    await expect(created(page)).toHaveCount(1)
    await expect(created(page).locator('[data-audit-action-narrow]')).toHaveText('org.created')
    await expectNoSeriousViolations(page)
    await shot(page, 'audit-owner-390')
    await created(page).locator('[data-audit-details]').click()
    await expect(page.locator('dialog[data-settings-dialog="audit-details"]')).toBeVisible()
    await expectNoSeriousViolations(page, { include: 'dialog[data-settings-dialog="audit-details"]' })
  })

  test('as an editor: the address says not allowed; axe passes and nothing is wider than the screen', async ({ page, org, addMember, signInAs }) => {
    await addMember(org, 'editor@acme.test', 'editor')
    await signInAs(page, 'editor@acme.test', auditPage(org))
    await expect(page.getByText(en('web.settings.notAllowed'))).toBeVisible()
    await expectNoSeriousViolations(page)
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
    await shot(page, 'audit-editor-390')
  })

  test('C7: a long name in other scripts with emoji and long details stay within the screen', async ({ page, org }) => {
    const name = 'Zoë Ångström-Nakamura 中村 さくら 👩🏽‍💻🚀 Ølafsdóttir-Wójcik-Fernández de la Peña'
    const note = `${'ñ'.repeat(60)}${'🧪'.repeat(20)}${'x'.repeat(400)}`
    await page.route(`**/api/v1/orgs/${org.id}/audit-events?**`, async r => {
      const answer = await r.fetch()
      const body = (await answer.json()) as { items: Array<{ action: string; actor: { displayName: string | null }; details: Record<string, unknown> }> }
      for (const item of body.items) {
        item.actor = { ...item.actor, displayName: name }
        item.details = { ...item.details, note }
      }
      await r.fulfill({ response: answer, json: body })
    })
    // somebody who is a member is called as the list of members says it
    await page.route(`**/api/v1/orgs/${org.id}/members?**`, async r => {
      const answer = await r.fetch()
      const body = (await answer.json()) as { items: Array<{ displayName: string | null }> }
      for (const item of body.items) item.displayName = name
      await r.fulfill({ response: answer, json: body })
    })
    await page.goto(auditPage(org))
    await expect(created(page).locator('[data-audit-actor]')).toHaveText(name)
    await expect(created(page).locator('[data-audit-summary]')).toContainText('🧪')
    expect(await page.evaluate(() => document.documentElement.scrollWidth), 'the list: no sideways scroll').toBeLessThanOrEqual(390)
    await shot(page, 'audit-long-names-390')
    await created(page).locator('[data-audit-details]').click()
    const details = page.locator('dialog[data-settings-dialog="audit-details"]')
    await expect(details.locator('[data-audit-detail-json]')).toContainText(note)
    const body = details.getByRole('region')
    expect(await body.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
    await body.focus()
    await page.keyboard.press('End')
    await expect.poll(() => body.evaluate(el => el.scrollTop)).toBeGreaterThan(0)
    await expect(details.getByRole('button', { name: en('web.settings.audit.close') })).toBeInViewport()
    expect(await page.evaluate(() => document.documentElement.scrollWidth), 'the details: no sideways scroll').toBeLessThanOrEqual(390)
    const box = (await details.boundingBox())!
    expect(box.x).toBeGreaterThanOrEqual(0)
    expect(box.x + box.width).toBeLessThanOrEqual(390)
    await shot(page, 'audit-long-details-390')
  })
})

/** Answers 200 with a first CSV chunk, then drops the connection mid-body. */
async function brokenStreamServer(): Promise<Server> {
  const server = createServer((req, res) => {
    const cors = {
      'access-control-allow-origin': stack.web,
      'access-control-allow-credentials': 'true',
      'access-control-expose-headers': 'x-request-id',
    }
    if (req.method === 'OPTIONS') {
      // Allows the headers the page asks for (WebKit names x-nexgile-client too)
      res.writeHead(204, { ...cors, 'access-control-allow-methods': 'POST', 'access-control-allow-headers': req.headers['access-control-request-headers'] ?? '' })
      res.end()
      return
    }
    req.resume()
    res.writeHead(200, { ...cors, 'content-type': 'text/csv; charset=utf-8', 'x-request-id': 'req_e2e_broken_stream', 'cache-control': 'no-store' })
    res.write('seq,timestamp,actor_type,actor_id,actor_name,action\n1,2026-11-30T12:00:00.000Z,user,u,Olivia Owner,org.created\n')
    setTimeout(() => res.socket?.destroy(), 300)
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', () => resolve()))
  return server
}
