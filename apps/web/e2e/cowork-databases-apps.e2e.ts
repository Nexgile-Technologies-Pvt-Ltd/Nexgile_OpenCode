/**
 * Salesforce, SAP, ServiceNow and Dynamics under Settings, Databases (ACR-8, docs/cloud/data-apps.md), on the local stack with made-up ones on this machine. Pictures with `SHOTS=<folder>`.
 *
 * - From the card to an answer: a wrong form, connect, the proof, three objects, a hidden phone number, the calls of a question, and a question that needs more of them than it may.
 * - SAP does not say what its account may do: nobody asks before somebody has looked at it and said so.
 * - Each person with their own sign-in on a page of the system: not agreed, signed in, fewer rows than somebody else, no window, signed out. By SAP with a user that they enter.
 * - The system is closed, or slow. 390 px, axe in both themes, the keyboard alone. 1,000 questions in the record. The switch off.
 */
import { appBody, type MadeUpApps, openApps } from './support/data-apps.ts'
import { ask, change, checked, connect, fillRecord, readConnection, setDatabases } from './support/databases.ts'
import { dialog, fact, field, inBothThemes, open, pathOf, question, save, shot, tableRow, WIDE, words } from './support/databases-page.ts'
import { setCompanyMap } from './support/company-map-ask.ts'
import { expect, signedInRequestContext, signInAs, test, type TestOrg } from './support/fixtures.ts'
import { STAGING_DIR } from './support/people.ts'
import { platformClient } from './support/platform.ts'
import { en } from './support/session-checks.ts'
import { expectNoSidewaysScroll } from './studio/support/studio.ts'
import type { APIRequestContext, Locator, Page } from '@playwright/test'

let apps: MadeUpApps | undefined
test.beforeEach(async ({ page, org }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  await Promise.all([setDatabases(page.request, org, true), setCompanyMap(page, org, true)])
})
test.afterEach(async ({ page, org }) => {
  await page.goto('about:blank').catch(() => {})
  await signInAs(page, org.owner.email, '/unsubscribe')
  await Promise.all([setCompanyMap(page, org, false), setDatabases(page.request, org, false)])
  apps?.close()
  apps = undefined
})

const step = (page: Page, name: string, answer: string): Locator => page.locator(`[data-check="${name}"][data-answer="${answer}"]`)
const card = (page: Page): Locator => page.locator('section').filter({ has: page.locator('#data-mine') }).last()
const signIn = (page: Page): Locator => card(page).locator('[data-system-sign-in]')
/** Everything there can be asked, and each person sees their own of `own`. */
async function opened(request: APIRequestContext, org: TestOrg, id: string, own: string): Promise<void> {
  const { items } = await platformClient(request).call('data.tables', { params: { orgId: org.id, connectionId: id }, query: { limit: 100 } })
  const rows = items.map(({ schema, name }) => ({ schema, name, sees: name === own ? ('own' as const) : ('all' as const), column: null, is: null, field: null }))
  await change(request, org, id, { seen: { schemas: [...new Set(items.map(({ schema }) => schema))], tables: [] }, rows: { by: 'own_account', tables: rows } })
}
const count = (request: APIRequestContext, org: TestOrg, id: string, what: string) => ask(request, org, id, `How many in ${what}?`, `SELECT count(*) AS n FROM ${what}`)
/** Presses on the page of the system in its window, which then goes back and closes. `as` null: does not agree. */
async function agree(window: Page, as: string | null): Promise<void> {
  await window.locator(`a[href$="as=${as ?? ''}"]`).click()
}

// the pictures of an issue are looked at closely
if (process.env.SHOTS) test.use({ deviceScaleFactor: 2 })

test('Salesforce, from the card to an answer that keeps a hidden field', async ({ page, org, consoleGuard }) => {
  test.slow()
  consoleGuard.allow(/status of 400/)
  apps = await openApps('salesforce')
  const { settings, secret } = apps.of('salesforce')
  await page.setViewportSize(WIDE)
  await page.goto(pathOf(org))
  await expect(page.locator('#data-apps')).toBeVisible()
  await inBothThemes(page)
  await shot(page, 'nothing-yet')
  await page.locator('[data-connect-app="salesforce"]').click()
  const form = dialog(page, 'data-connect')
  await expect(field(page, 'system')).toHaveValue('salesforce')
  await form.locator('[data-save]').click()
  await expect(field(page, 'name')).toBeFocused()
  await expect(form.getByText(words('wrong.missing')).first()).toBeVisible()
  await inBothThemes(page)
  const about = 'Who buys from us, and what is not signed yet. 🧡 <b>Müller</b> שלום'
  await field(page, 'name').fill('CRM')
  await field(page, 'about').fill(about)
  await field(page, 'host').fill(String(settings.host))
  await field(page, 'client_id').fill(String(settings.client_id))
  await field(page, 'client_secret').fill(String(secret.client_secret))
  await form.locator('[data-more] summary').click()
  await form.locator('[data-switch="plain"]').click()
  await inBothThemes(page)
  await shot(page, 'the-form', false)
  // the real one is at the usual port, and the page has no field for another: the made-up one is at a port of this machine
  await page.route(/\/data-connections$/, (route) => {
    const body = route.request().postDataJSON() as { settings: object } | null
    return body === null ? route.continue() : route.continue({ postData: { ...body, settings: { ...body.settings, port: settings.port } } })
  })
  await form.locator('[data-save]').click()
  await expect(form).toHaveCount(0)

  // what it found, without a word of the secret
  await expect(step(page, 'no_write', 'yes')).toBeVisible({ timeout: 60_000 })
  await expect(page.locator('[data-confirm]')).toHaveCount(0)
  await expect(page.getByText(about)).toBeVisible()
  expect(await page.content()).not.toContain(String(secret.client_secret))
  const id = new URL(page.url()).searchParams.get('connection')!
  const schema = (await platformClient(page.request).call('data.tables', { params: { orgId: org.id, connectionId: id }, query: { limit: 1 } })).items[0]!.schema
  for (const name of ['Account', 'Contact', 'Opportunity']) {
    await page.getByLabel(words('tables.search')).fill(name)
    await tableRow(page, `${schema}.${name}`).locator('input').check()
  }
  await page.getByLabel(words('tables.search')).fill('')
  await page.locator('[data-new-rule]').fill('Phone')
  await page.locator('[data-add-rule]').click()
  await save(page)
  await expect(page.locator('[data-said="connection"]')).toHaveText(words('state.ready'))
  await expect(fact(page, 'hidden')).toContainText('Phone')

  expect(await count(page.request, org, id, 'Opportunity')).toMatchObject({ state: 'ok', rows: [[expect.stringMatching(/^3\d\d$/)]] })
  const joined = await ask(page.request, org, id, 'What each region is worth', 'SELECT a.Region__c, sum(o.Amount) FROM Opportunity o JOIN Account a ON a.Id = o.AccountId GROUP BY 1 ORDER BY 2 DESC NULLS LAST')
  expect([joined.state, joined.rows.length > 3]).toEqual(['ok', true])
  for (const statement of ['SELECT Phone FROM Contact', 'SELECT count(*) FROM Contact WHERE Phone LIKE \'+49%\'', 'SELECT LastName FROM Contact ORDER BY Phone']) {
    expect(await ask(page.request, org, id, 'a phone', statement)).toMatchObject({ state: 'refused', reason: 'hidden_column', rows: [] })
  }
  expect(await ask(page.request, org, id, 'somebody else', 'SELECT count(*) FROM Lead')).toMatchObject({ state: 'refused' })
  expect(await ask(page.request, org, id, 'take one away', 'DELETE FROM Opportunity')).toMatchObject({ state: 'refused', reason: 'writes' })

  // the limits are calls, and what a question took stands beside it
  await page.reload()
  await question(page, 'What each region is worth').locator('[data-open-question]').click()
  await expect(question(page, 'What each region is worth')).toContainText(words('record.calls'))
  await inBothThemes(page)
  await shot(page, 'connected')
  await page.locator('[data-change-limits]').click()
  const limits = dialog(page, 'data-limits')
  await limits.locator('[data-limit="question"]').fill('21')
  await limits.locator('[data-save]').click()
  await expect(limits.locator('[data-limit="question"]')).toBeFocused()
  await limits.locator('[data-limit="question"]').fill('1')
  await limits.locator('[data-save]').click()
  await expect(limits).toHaveCount(0)
  expect(await ask(page.request, org, id, 'too many', 'SELECT a.Region__c, o.Name FROM Opportunity o JOIN Account a ON a.Id = o.AccountId')).toMatchObject({ state: 'over_limit', reason: 'calls', rows: [] })
  expect((await apps.asked('salesforce')).filter((one) => !/^(?:GET |POST \S*token)/.test(one))).toEqual([])

  // the same four stand beside the sources of the company map, where it is a source now, and lead to the form
  await page.goto(`/o/${org.slug}/map/sources`)
  await expect(page.locator('[data-source-table]')).toContainText('CRM')
  await expect(page.locator('[data-sources-apps] [data-connect-app]')).toHaveCount(4)
  await inBothThemes(page)
  await shot(page, 'in-the-map')
  await page.locator('[data-connect-app="servicenow"]').focus()
  await page.keyboard.press('Enter')
  await expect(field(page, 'system')).toHaveValue('servicenow')
  await page.keyboard.press('Escape')
  await open(page, org, id)

  for (const width of [390, 360]) {
    await page.setViewportSize({ width, height: 800 })
    await expectNoSidewaysScroll(page, `a system at ${width} px`)
  }
  await inBothThemes(page)
  await shot(page, 'phone')
})

test('SAP: nobody asks before somebody has looked at the account, and then each person enters their own user', async ({ page, org, addMember, consoleGuard }) => {
  test.slow()
  consoleGuard.allow(/status of (?:400|409)/)
  apps = await openApps('sap')
  const sap = apps.of('sap')
  await page.setViewportSize(WIDE)
  await page.goto(pathOf(org))
  await page.locator('[data-connect-app="sap"]').click()
  await expect(field(page, 'port')).toHaveAttribute('placeholder', '443')
  await field(page, 'name').fill('ERP')
  for (const name of ['host', 'port', 'services', 'user'] as const) await field(page, name).fill(String(sap.settings[name]))
  await field(page, 'password').fill(String(sap.secret.password))
  await dialog(page, 'data-connect').locator('[data-more] summary').click()
  await field(page, 'client').fill('1000')
  await dialog(page, 'data-connect').locator('[data-switch="plain"]').click()
  await dialog(page, 'data-connect').locator('[data-save]').click()
  await expect(dialog(page, 'data-connect').getByRole('alert').or(dialog(page, 'data-connect').locator('[aria-invalid="true"]')).first()).toBeVisible()
  await field(page, 'client').fill(String(sap.settings.client))
  await dialog(page, 'data-connect').locator('[data-save]').click()
  await expect(dialog(page, 'data-connect')).toHaveCount(0)
  await addMember(org, 'member@acme.test', 'editor')
  const id = new URL(page.url()).searchParams.get('connection')!
  await expect(page.locator('[data-confirm]')).toBeVisible()
  await expect(page.locator('[data-confirm]')).toContainText('VICTOR')
  await expect(page.locator('[data-confirm-reading]')).toBeDisabled()
  expect(await ask(page.request, org, id, 'too early', 'SELECT 1')).toMatchObject({ reason: 'not_ready' })
  await inBothThemes(page)
  await shot(page, 'sap-confirm')
  // with the keyboard alone
  await page.locator('[data-has-looked]').focus()
  await page.keyboard.press('Space')
  await page.keyboard.press('Tab')
  await expect(page.locator('[data-confirm-reading]')).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(page.locator('[data-confirmed]')).toBeVisible({ timeout: 30_000 })
  await expect(page.locator('[data-confirm]')).toHaveCount(0)
  await checked(page.request, org, id)
  await opened(page.request, org, id, 'Auftraege')
  expect(await count(page.request, org, id, 'Kunden')).toMatchObject({ state: 'ok', reason: null })
  expect(await count(page.request, org, id, 'Auftraege')).toMatchObject({ state: 'refused', reason: 'rows_own_account' })
  await page.reload()
  await expect(card(page).locator('[data-own-account="no"]')).toBeVisible()
  await card(page).locator('[data-enter-account]').click()
  const mine = dialog(page, 'data-mine')
  await mine.locator('[data-account-field="user"]').fill('VICTOR')
  await mine.locator('[data-account-field="password"]').fill('not-the-one')
  await mine.locator('[data-save]').click()
  await expect(mine.locator('[data-account-refused="not_accepted"]')).toBeVisible()
  await expect(mine.locator('[data-account-field="user"]')).toHaveValue('VICTOR')
  await inBothThemes(page)
  await mine.locator('[data-account-field="password"]').fill(String(sap.secret.password))
  await mine.locator('[data-save]').click()
  await expect(card(page).locator('[data-own-account="yes"]')).toContainText('VICTOR')
  expect(await count(page.request, org, id, 'Auftraege')).toMatchObject({ state: 'ok', rows: [[expect.stringMatching(/^3\d\d$/)]] })
})

test('each person signs in on the page of Salesforce, and gets what they may see there', async ({ page, org, addMember, consoleGuard, requestGuard }) => {
  test.slow()
  consoleGuard.allow(/status of (?:403|404|409)/)
  apps = await openApps('salesforce')
  const crm = apps.of('salesforce')
  requestGuard.allow(`http://127.0.0.1:${String(crm.settings.port)}`)
  await apps.order('salesforce', 'private', { kind: 'Opportunity' })
  await page.setViewportSize(WIDE)
  const { id } = await connect(page.request, org, appBody(crm, 'CRM'))
  await opened(page.request, org, id, 'Opportunity')
  await addMember(org, 'member@acme.test', 'editor')
  await open(page, org, id)
  await expect(card(page).locator('[data-own-account="no"]')).toBeVisible()
  // whoever looks after it is told which address the system has to know
  await expect(card(page).locator('[data-own-redirect]')).toContainText('/api/v1/oauth/source-callback')
  await inBothThemes(page)
  await shot(page, 'own-sign-in')

  // no, then yes
  const first = page.waitForEvent('popup')
  await signIn(page).click()
  await agree(await first, null)
  await expect(card(page).locator('[data-system-sign-in-ended="denied"]')).toBeVisible({ timeout: 30_000 })
  await expect(card(page).locator('[data-own-account="no"]')).toBeVisible()
  await inBothThemes(page)
  const second = page.waitForEvent('popup')
  await signIn(page).click()
  await agree(await second, crm.people.all)
  await expect(card(page).locator('[data-own-account="yes"]')).toBeVisible({ timeout: 30_000 })
  await expect(card(page).locator('[data-own-account="yes"]')).toContainText('admin@acme.test')
  await inBothThemes(page)
  await shot(page, 'signed-in')
  const all = Number((await count(page.request, org, id, 'Opportunity')).rows[0]![0])
  expect(all).toBeGreaterThan(300)

  // Mia sees fewer there, and her browser lets no window open: a link does it
  const mia = await signedInRequestContext('member@acme.test')
  expect(await count(mia.request, org, id, 'Opportunity')).toMatchObject({ state: 'refused', reason: 'rows_own_account' })
  await signInAs(page, 'member@acme.test', '/unsubscribe')
  await page.setViewportSize({ width: 390, height: 800 })
  await open(page, org, id)
  await expect(card(page).locator('[data-own-redirect]')).toHaveCount(0)
  await expect(page.getByText('admin@acme.test', { exact: false })).toHaveCount(0)
  await expectNoSidewaysScroll(page, 'the own sign-in at 390 px')
  await page.evaluate(() => { window.open = () => null })
  await signIn(page).click()
  const link = card(page).getByRole('link', { name: en('web.systemSignIn.continue') })
  await expect(link).toBeVisible()
  await inBothThemes(page)
  const third = page.waitForEvent('popup')
  await link.click()
  await agree(await third, crm.people.fewer)
  await expect(card(page).locator('[data-own-account="yes"]')).toBeVisible({ timeout: 30_000 })
  await shot(page, 'signed-in-phone')
  const hers = Number((await count(mia.request, org, id, 'Opportunity')).rows[0]![0])
  expect(hers).toBeLessThan(all)
  // and out again, here and there
  await card(page).locator('[data-remove-account]').click()
  await expect(card(page).locator('[data-own-account="no"]')).toBeVisible()
  expect((await apps.asked('salesforce')).filter((one) => one.includes('/revoke')).length).toBe(1)
  expect(await count(mia.request, org, id, 'Opportunity')).toMatchObject({ state: 'refused', reason: 'rows_own_account' })
  await mia.request.dispose()
})

test('the system is closed or slow, the record is long, and with the switch off nothing of it is there', async ({ page, org, consoleGuard }) => {
  test.slow()
  consoleGuard.allow(/status of 404/)
  apps = await openApps('servicenow', 'dynamics')
  await page.setViewportSize(WIDE)
  const desk = await connect(page.request, org, appBody(apps.of('servicenow'), 'Service desk'))
  const sales = await connect(page.request, org, appBody(apps.of('dynamics'), 'Sales'))
  for (const { id } of [desk, sales]) await change(page.request, org, id, { seen: { schemas: ['main'], tables: [] } }).catch(() => undefined)
  await apps.line('servicenow', { isOpen: false })
  await open(page, org, desk.id)
  await page.locator('[data-check-now]').click()
  await expect(step(page, 'reached', 'no').or(step(page, 'sign_in', 'no'))).toBeVisible({ timeout: 60_000 })
  await inBothThemes(page)
  await shot(page, 'closed')
  await apps.line('servicenow', { isOpen: true, waitMs: 1_500 })
  await page.locator('[data-check-now]').click()
  await expect(page.locator('[data-check-now]')).toHaveText(words('check.running'))
  await apps.line('servicenow', { waitMs: 0 })
  await expect(step(page, 'no_write', 'yes')).toBeVisible({ timeout: 60_000 })

  await fillRecord(sales.id, 1_000)
  const times: number[] = []
  await page.goto(pathOf(org))
  for (let round = 0; round < 20; round++) {
    const begun = performance.now()
    await page.locator('[data-connection]').filter({ hasText: 'Sales' }).locator('[data-open-connection]').click()
    await expect(page.locator('[data-question]')).toHaveCount(50)
    times.push(Math.round(performance.now() - begun))
    await page.locator('[data-back]').click()
    await expect(page.locator('[data-connection]')).toHaveCount(2)
  }
  const p95 = times.sort((a, b) => a - b)[Math.ceil(times.length * 0.95) - 1]!
  console.log(`[acr-8] a system with 1,000 questions opens in ${p95} ms (p95 of ${times.length})`)
  expect(p95).toBeLessThan(1_000)

  // off: as if nobody had ever built it, and what was made is kept
  await setCompanyMap(page, org, false)
  await page.goto(pathOf(org))
  await expect(page.getByText(words('list.none'))).toBeVisible()
  await expect(page.locator('#data-apps, [data-connection]')).toHaveCount(0)
  await page.locator('[data-connect]').click()
  await expect(field(page, 'system').locator('option[value="salesforce"]')).toHaveCount(0)
  await page.keyboard.press('Escape')
  await page.goto(pathOf(org, sales.id))
  await expect(page.locator('[data-facts]')).toHaveCount(0)
  await setCompanyMap(page, org, true)
  expect((await readConnection(page.request, org, sales.id)).name).toBe('Sales')
})
