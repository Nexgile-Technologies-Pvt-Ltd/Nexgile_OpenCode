/**
 * "ERP changed on 30 December" (CMP-8, docs/cloud/company-map-changes.md) on the local stack: a made-up ERP whose owner renames a column, drops a table and makes a new one, and what the page
 * Sources says of it.
 *
 * - A new name that one press confirms, a table that is gone, a new one that somebody drafts; as the owner, as somebody who asks, as somebody who only looks, and for another organisation.
 * - A name that several columns could have taken, another type, two people who answer the same, and a source that is as it was again.
 * - 120 changes at once; answers that fail; by the keyboard alone; narrow pages, both themes, 200 %, German, a personal space.
 */
import { randomUUID } from 'node:crypto'
import type { Browser, Page, Route } from '@playwright/test'
import { COMPANY_MAP_LIMITS as L } from '@nexgile/platform-client'
import { closeShop, setDatabases } from './support/databases.ts'
import { inBothThemes, recordOf, shot, WIDE } from './support/databases-page.ts'
import { card, done as mapDone, field, readEntry, sendDrafts } from './support/company-map.ts'
import { answer, approved, box, connectErp, CUSTOMER, customerOf, type Erp, inErp, INVOICE, line, numberOf, readAgain, said, stateOf, wide, words } from './support/company-map-changes.ts'
import { ownSpace, questionOf, setCompanyMap, useModel } from './support/company-map-ask.ts'
import { pathOf, row, sourcesOf } from './support/company-sources.ts'
import { expect, signedInRequestContext, signInAs, test, type TestOrg } from './support/fixtures.ts'
import { said as inLanguage, setLanguages } from './support/languages.ts'
import { layoutProblems } from './support/layout.ts'
import { freshOwner } from './support/notifications.ts'
import { STAGING_DIR } from './support/people.ts'
import { budgetCounts, percentile } from './support/perf.ts'
import { platformClient } from './support/platform.ts'
import { en } from './support/session-checks.ts'
import { stack } from './support/stack.ts'
import { expectFocusInSight, expectNoSidewaysScroll } from './studio/support/studio.ts'

// The language is the person's: one that other tests sign in with too would read German in the middle of them
test.use({ orgOwner: freshOwner('map-changes') })

let erp: Erp | undefined
test.beforeEach(async ({ page, org }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  test.slow()
  await Promise.all([setDatabases(page.request, org, true), setCompanyMap(page, org, true)])
  await page.setViewportSize(WIDE)
})
test.afterEach(async ({ page, org }) => {
  await page.unrouteAll({ behavior: 'ignoreErrors' })
  await page.goto('about:blank').catch(() => {})
  await signInAs(page, org.owner.email, '/unsubscribe')
  await Promise.all([setCompanyMap(page, org, false), setDatabases(page.request, org, false)])
  if (erp) await closeShop(erp.shop)
  erp = undefined
})

/** `email` null: nobody is signed in yet, for somebody new (`ownSpace`). */
async function asPerson<T>(browser: Browser, email: string | null, run: (page: Page) => Promise<T>): Promise<T> {
  const context = await browser.newContext({ viewport: WIDE })
  try {
    const page = await context.newPage()
    if (email) await signInAs(page, email)
    return await run(page)
  } finally {
    await context.close()
  }
}
const open = async (page: Page, org: TestOrg, source?: string): Promise<void> => {
  await page.goto(pathOf(org, source))
  await expect(page.locator(source === undefined ? '[data-sources-page=""]' : '[data-one-source]')).toBeVisible()
}
const RENAME = 'alter table dbo."KNA1" rename column "LAND1" to "COUNTRY"'
const DROP = 'drop table dbo."INVOICE_OLD"'
const MAKE = 'create table dbo."RETURNS" ("ID" bigint primary key, "INVOICE" bigint, "WHY" varchar(80))'

/** The ERP with two objects and two numbers, of which one needs the country; each of them counts. */
async function withEntries(page: Page, org: TestOrg, options?: Parameters<typeof connectErp>[2]): Promise<Erp> {
  erp = await connectErp(page, org, options)
  await approved(page, org, [
    ['object', CUSTOMER], ['object', INVOICE], ['number', numberOf('customers', 'Customers', 'customer', 'count()')],
    ['number', numberOf('customers-abroad', 'Customers abroad', 'customer', "count(country != 'DE')")],
  ])
  await readAgain(page, org)
  return erp
}
const ROUTE = '**/company-map/source-changes**'

test('a column with a new name, a table that is gone and a new one: what each hits, one press, and who sees what of it', async ({ page, org, addMember, browser, consoleGuard }) => {
  consoleGuard.allow(/status of (403|404)/)
  await addMember(org, 'admin@acme.test', 'admin')
  await addMember(org, 'member@acme.test', 'editor')
  await addMember(org, 'viewer@acme.test', 'viewer')
  const source = await withEntries(page, org)
  await open(page, org)
  await expect(row(page, 'erp')).toBeVisible()
  await expect(page.locator('[data-changes-of]')).toHaveCount(0)

  for (const change of [RENAME, DROP, MAKE]) await inErp(source, change)
  await readAgain(page, org)
  // somebody who has the page open sees it without doing anything
  await expect(box(page)).toBeVisible({ timeout: 30_000 })
  await expect(row(page, 'erp').locator('[data-said="changes"]')).toHaveText(words('badge_other', { number: 2 }))
  await expect(line(page, 'KNA1.LAND1')).toContainText('Column dbo.KNA1.LAND1 is probably called COUNTRY now')
  await expect(line(page, 'KNA1.LAND1').locator('[data-hits]')).toContainText('Customer, 2 numbers')
  await expect(line(page, 'KNA1.LAND1')).toHaveAttribute('data-change-state', 'stopped')
  await expect(line(page, 'INVOICE_OLD')).toHaveAttribute('data-change-state', 'waiting')
  await expect(line(page, 'RETURNS')).toContainText(words('nothingYet'))
  await shot(page, 'changed')
  await inBothThemes(page)
  expect(await layoutProblems(page)).toEqual([])
  expect([await stateOf(page, org, 'object/customer'), await stateOf(page, org, 'object/invoice'), await stateOf(page, org, 'number/customers')]).toEqual(['outdated: The column "LAND1" of the table "dbo.KNA1" is gone.', 'approved', 'approved'])

  // who asks reads the same and decides nothing; who may ask nothing sees nothing
  await asPerson(browser, 'member@acme.test', async (mia) => {
    await open(mia, org)
    await expect(line(mia, 'KNA1.LAND1')).toContainText(words('othersDecide'))
    for (const none of ['[data-answer]', '[data-all-same]', '[data-all-again]']) await expect(box(mia).locator(none)).toHaveCount(0)
    await shot(mia, 'as-member')
    const client = platformClient(mia.request)
    const { mark, changes } = (await client.call('companyMap.sourceChanges', { params: { orgId: org.id }, query: {} })).items[0]!
    await expect(client.call('companyMap.answerChanges', { params: { orgId: org.id, source: 'erp' }, body: { mark, answers: [{ id: changes[0]!.id, is: 'same', fit: 0 }] } })).rejects.toMatchObject({ status: 403 })
  })
  await asPerson(browser, 'viewer@acme.test', async (victor) => {
    await victor.goto(pathOf(org))
    await expect(victor.locator('main')).toBeVisible()
    await expect(victor.locator('[data-changes-of]')).toHaveCount(0)
    await expect(victor.locator('main')).not.toContainText('KNA1')
  })
  await asPerson(browser, 'owner@globex.test', async (grace) => {
    for (const rest of ['source-changes', 'source-changes?source=erp']) expect((await grace.request.get(`${stack.web}/api/v1/orgs/${org.id}/company-map/${rest}`)).status()).toBe(404)
  })

  // the same on the page of the source, where one press puts it right
  await row(page, 'erp').locator('[data-open-source]').click()
  await expect(page.locator('[data-one-source="erp"]')).toBeVisible()
  await expect(box(page)).toBeVisible()
  await shot(page, 'changed-one-source')
  // of the four entries two wait now: the customer, and the number that asks for the country. The count above the tabs goes with them, and nobody has to load the page again
  const waiting = page.locator('[data-map-waiting]')
  await expect(waiting).toHaveAttribute('data-map-waiting', '2')
  await answer(page, 'KNA1.LAND1', 'same').dblclick()
  await expect(said(page)).toBeFocused()
  await expect(said(page)).toContainText('ERP')
  await expect(line(page, 'KNA1.LAND1')).toHaveCount(0)
  await expect(waiting).toHaveCount(0)
  await shot(page, 'answered')
  for (const key of ['object/customer', 'number/customers', 'number/customers-abroad']) expect(await stateOf(page, org, key), key).toBe('approved')
  const customer = await platformClient(page.request).call('companyMap.get', { params: { orgId: org.id, kind: 'object', entryId: 'customer' } })
  expect((customer.content as { fields: Record<string, { column?: string }> }).fields.country!.column).toBe('COUNTRY')
  await page.locator('[data-back]').click()
  await expect(row(page, 'erp').locator('[data-said="changes"]')).toHaveText(words('badge_one', { number: 1 }))

  // a look at what the table that is gone hits, and back
  await line(page, 'INVOICE_OLD').locator('[data-open-hits]').click()
  await expect(card(page).getByRole('heading', { level: 2 })).toHaveText('Invoice')
  await page.goBack()
  // the new table as a draft: nobody types what the source says
  await line(page, 'RETURNS').locator('[data-draft-it]').click()
  await expect(page.locator('[data-new-entry="object"]')).toBeVisible()
  await expect(field(page, 'source')).toHaveValue('erp')
  await expect(page.locator('[data-change-group="table"] input')).toHaveValue('dbo.RETURNS')
  await expect(page.locator('[data-change-column]')).toHaveCount(3)
  await shot(page, 'draft')
  await field(page, 'title').fill('Return')
  await field(page, 'description').fill('What a customer sent back.')
  await page.locator('[data-change-group="key"] [data-key-field="0"]').selectOption({ index: 1 })
  await page.locator('[data-write-save="draft"]').click()
  await expect(mapDone(page)).toBeVisible({ timeout: 20_000 })
  await open(page, org)
  await expect(box(page)).toBeVisible()
  await expect(line(page, 'RETURNS')).toHaveCount(0)
})

test('several names that fit, another type, two people who answer the same, and a source that is as it was again', async ({ page, org, addMember, browser, consoleGuard }) => {
  consoleGuard.allow(/status of 409/)
  await addMember(org, 'admin@acme.test', 'admin')
  const source = await withEntries(page, org)
  // two that could be the name, and a number that is a text now
  await inErp(source, 'alter table dbo."KNA1" drop column "NAME1", add column "COMPANY" varchar(200), add column "CONTACT" varchar(200)')
  await inErp(source, 'alter table dbo."INVOICE_OLD" alter column "AMOUNT" type text using "AMOUNT"::text')
  await readAgain(page, org)
  await open(page, org)
  const name = line(page, 'KNA1.NAME1')
  await expect(name).toContainText('Column dbo.KNA1.NAME1 is gone')
  await expect(name.locator('[data-answer="same"]')).toBeDisabled()
  await expect(name.locator('[data-which] option')).toHaveText([en('studio.map.questions.form.choose'), 'COMPANY', 'CONTACT'])
  await expect(line(page, 'AMOUNT')).toContainText('dbo.INVOICE_OLD.AMOUNT')
  await shot(page, 'which')
  await inBothThemes(page)

  await asPerson(browser, 'admin@acme.test', async (adam) => {
    await open(adam, org)
    await adam.locator('[data-which]').selectOption('COMPANY')
    // the other one was faster
    await page.locator('[data-which]').selectOption('CONTACT')
    await name.locator('[data-answer="same"]').click()
    await expect(said(page)).toBeFocused()
    await answer(adam, 'KNA1.NAME1', 'same').click()
    await expect(box(adam).getByText(words('refused.changed'))).toBeVisible()
    await expect(line(adam, 'KNA1.NAME1')).toHaveCount(0)
    await expect(line(adam, 'AMOUNT')).toBeVisible()
    await shot(adam, 'too-late')
  })
  const fields = async () => ((await platformClient(page.request).call('companyMap.get', { params: { orgId: org.id, kind: 'object', entryId: 'customer' } })).content as { fields: Record<string, { column?: string }> }).fields
  expect((await fields()).name!.column).toBe('CONTACT')

  // as it was: one press, and everything counts again
  await inErp(source, 'alter table dbo."INVOICE_OLD" alter column "AMOUNT" type numeric(12, 2) using "AMOUNT"::numeric')
  await page.locator('[data-look-again]').click()
  await expect(line(page, 'AMOUNT')).toHaveAttribute('data-change-state', 'back', { timeout: 60_000 })
  await shot(page, 'back')
  await inBothThemes(page)
  await answer(page, 'AMOUNT', 'again').click()
  await expect(said(page)).toBeFocused()
  await expect(page.locator('[data-changes-of]')).toHaveCount(0)
  await expect(row(page, 'erp').locator('[data-said="changes"]')).toHaveCount(0)
  for (const key of ['object/customer', 'object/invoice']) expect(await stateOf(page, org, key), key).toBe('approved')
})

test('somebody writes the new name into the table by hand: the page does not say that the old column is there again, and one press brings back the number over it', async ({ page, org, addMember }) => {
  await addMember(org, 'admin@acme.test', 'admin')
  const source = await withEntries(page, org)
  await approved(page, org, [['number', numberOf('turnover', 'Turnover', 'invoice', 'sum(amount)', { unit: 'EUR', day: 'day' })]])
  await inErp(source, 'alter table dbo."INVOICE_OLD" rename column "AMOUNT" to "NET"')
  await readAgain(page, org)
  await approved(page, org, [['object', { ...INVOICE, fields: { ...INVOICE.fields, amount: { ...INVOICE.fields.amount, column: 'NET' } } }]], 'admin@acme.test', true)
  await readAgain(page, org)
  await open(page, org)
  const amount = line(page, 'INVOICE_OLD.AMOUNT')
  await expect(amount).toHaveAttribute('data-change-state', 'back')
  await expect(amount).toContainText('The map names another column now instead of dbo.INVOICE_OLD.AMOUNT')
  await expect(amount).toContainText('Turnover')
  await shot(page, 'by-hand')
  await inBothThemes(page)
  expect([await stateOf(page, org, 'object/invoice'), (await stateOf(page, org, 'number/turnover')).slice(0, 8)]).toEqual(['approved', 'outdated'])
  await answer(page, 'INVOICE_OLD.AMOUNT', 'again').click()
  await expect(said(page)).toBeFocused()
  await expect(page.locator('[data-changes-of]')).toHaveCount(0)
  expect(await stateOf(page, org, 'number/turnover')).toBe('approved')
})

test('the agent is asked for a repair: what it found is chosen with its reason, a person says that it is the same, and an editor asks without deciding', async ({ page, org, addMember, browser, consoleGuard, scriptedModel }) => {
  consoleGuard.allow(/status of (409|503)/)
  await addMember(org, 'admin@acme.test', 'admin')
  await addMember(org, 'editor@acme.test', 'editor')
  const source = await withEntries(page, org)
  await inErp(source, 'alter table dbo."KNA1" drop column "LAND1", add column "REGION" varchar(3), add column "COUNTRY" varchar(3)')
  await readAgain(page, org)
  await open(page, org)
  const land = line(page, 'KNA1.LAND1')
  const ask = box(page).locator('[data-ask-repair]')
  await expect(land.locator('[data-answer="same"]')).toBeDisabled()

  // nobody can be asked yet
  await ask.click()
  await expect(box(page).getByText(en('companyMap.ask.problem.noModel'))).toBeVisible()

  let found = '[]'
  let holdUntil: Promise<void> = Promise.resolve()
  const questions: string[] = []
  await useModel(org, await scriptedModel((body) => {
    questions.push(questionOf(body))
    return { content: `{"found":${found}}`, holdUntil }
  }))
  await ask.click()
  await expect(said(page)).toBeFocused()
  await expect(said(page)).toContainText(words('repair.none', { source: 'ERP' }))
  await expect(ask).toBeVisible()

  found = '[{"id":"1","is":"COUNTRY","because":"language"}]'
  let go = () => {}
  holdUntil = new Promise((resolve) => { go = resolve })
  await asPerson(browser, 'editor@acme.test', async (eddie) => {
    await open(eddie, org)
    await expect(answer(eddie, 'KNA1.LAND1', 'same')).toHaveCount(0)
    await box(eddie).locator('[data-ask-repair]').click()
    await expect(box(eddie).locator('[data-asking-repair]')).toBeVisible()
    await expect(box(eddie).locator('[data-ask-repair]')).toBeDisabled()
    await shot(eddie, 'asking')
    go()
    await expect(said(eddie)).toBeFocused()
    await expect(box(eddie).locator('[data-ask-repair]')).toHaveCount(0)
    await expect(line(eddie, 'KNA1.LAND1')).toContainText(words('because.language'))
    await expect(line(eddie, 'KNA1.LAND1').locator('[data-others-decide]')).toBeVisible()
  })
  expect(questions).toHaveLength(2)
  expect(questions[1]).toContain('"LAND1"')
  // the rows of the shop stay in the shop
  expect(questions[1]).not.toMatch(/(?:Customer|Town) \d|DE|FR/)
  expect(await stateOf(page, org, 'object/customer')).toContain('outdated')

  await page.reload()
  await expect(land.locator('[data-which]')).toHaveValue('COUNTRY')
  await expect(land).toContainText(words('because.language'))
  await expect(land.locator('[data-answer="same"]')).toBeEnabled()
  await shot(page, 'repair')
  await inBothThemes(page)
  expect(await layoutProblems(page)).toEqual([])
  await land.locator('[data-answer="same"]').click()
  await expect(said(page)).toBeFocused()
  const { content } = await platformClient(page.request).call('companyMap.get', { params: { orgId: org.id, kind: 'object', entryId: 'customer' } })
  expect((content as { fields: Record<string, { column?: string }> }).fields.country!.column).toBe('COUNTRY')
  for (const key of ['object/customer', 'number/customers-abroad']) expect(await stateOf(page, org, key), key).toBe('approved')
})

test('odd names as they were typed, an answer that takes its time, pressed twice, reloaded, two tabs, and a zoom of 200 %', async ({ page, org, addMember, context, consoleGuard }) => {
  await addMember(org, 'admin@acme.test', 'admin')
  const odd = '<b>L\u00e4nd</b> \u{1F642} "a.b" \u05d0\u05d1'
  const quoted = `"${odd.replaceAll('"', '""')}"`
  const title = `<b>K\u00e4ufer</b> \u05dc\u05e7\u05d5\u05d7 \u{1F642} ${'sehr langer Name '.repeat(12)}`.slice(0, 195).trim()
  erp = await connectErp(page, org)
  await inErp(erp, `alter table dbo."KNA1" rename column "LAND1" to ${quoted}`)
  // no entry rests on the source yet, so no look compares it: its list says when it was read
  const client = platformClient(page.request)
  const ofErp = { orgId: org.id, source: 'erp' }
  await client.call('companyMap.lookAgain', { params: ofErp, body: {} })
  await expect.poll(async () => (await client.call('companySources.table', { params: ofErp, query: { schema: 'dbo', name: 'KNA1' } })).table.columns.map(({ name }) => name), { timeout: 60_000 }).toContain(odd)
  const customer = { ...CUSTOMER, title, fields: { ...CUSTOMER.fields, country: { ...CUSTOMER.fields.country, column: odd } } }
  await approved(page, org, [['object', customer]])
  await readAgain(page, org)
  await inErp(erp, `alter table dbo."KNA1" rename column ${quoted} to "select"`)
  await readAgain(page, org)
  const other = await context.newPage()
  await open(other, org)
  await open(page, org)
  const change = box(page).locator('[data-change]')
  await expect(change).toContainText(odd)
  await expect(change).toContainText(title)
  await expect(change.locator('b')).toHaveCount(0)
  for (const viewport of [{ width: 1280, height: 800 }, { width: 720, height: 450 }, { width: 360, height: 740 }]) {
    await page.setViewportSize(viewport)
    await expect(change).toBeVisible()
    expect(await layoutProblems(page), String(viewport.width)).toEqual([])
    await expectNoSidewaysScroll(page, String(viewport.width))
    await shot(page, `odd-${viewport.width}`)
  }
  await page.setViewportSize(WIDE)

  // to the entry and back: nothing was decided by it
  await change.getByRole('link').first().click()
  await expect(page).toHaveURL(/\/map\/entries/)
  await page.goBack()
  await expect(change).toBeVisible()
  await page.goForward()
  await page.goBack()

  // the server answers 500, then the line is gone: a sentence each time, the change is still there, and the same button is the way to try again
  const same = change.locator('[data-answer="same"]')
  consoleGuard.allow(/status of 500|ERR_FAILED/)
  for (const fails of [(route: Route) => route.fulfill({ status: 500, contentType: 'application/json', body: '{"error":{"code":"internal","message":"x","requestId":"r"}}' }), (route: Route) => route.abort()]) {
    await page.route(ROUTE, (route) => (route.request().method() === 'POST' ? fails(route) : route.fallback()))
    await same.click()
    // what may pass is told at the edge of the page
    await expect(page.locator('.web-request-error')).toBeVisible({ timeout: 30_000 })
    await expect(page.locator('.web-request-error')).toHaveText(/\S/)
    await expect(change).toContainText(odd)
    await expect(same).toBeEnabled()
    await page.unroute(ROUTE)
  }

  let presses = 0
  await page.route(`${ROUTE}`, async (route) => {
    if (route.request().method() !== 'POST') return route.fallback()
    presses++
    await new Promise((resolve) => setTimeout(resolve, 5_000))
    return route.continue()
  })
  await same.focus()
  await page.keyboard.press('Enter')
  await expect(same).toBeDisabled()
  await page.keyboard.press('Enter')
  await expect(said(page)).toBeFocused({ timeout: 30_000 })
  expect(presses).toBe(1)
  await expect(page.locator('[data-changes-of]')).toHaveCount(0)
  await page.reload()
  await expect(row(page, 'erp')).toBeVisible()
  await expect(page.locator('[data-changes-of]')).toHaveCount(0)
  // the other tab hears of it by itself
  await expect(other.locator('[data-changes-of]')).toHaveCount(0, { timeout: 60_000 })
  expect(await stateOf(page, org, 'object/customer')).toBe('approved')
  await other.close()
})

test('120 columns with new names: five stand there, all on one press, and two presses answer them', async ({ page, org, addMember, consoleGuard }) => {
  consoleGuard.allow(/status of 500|Failed to load resource/)
  await addMember(org, 'admin@acme.test', 'admin')
  const many = 120
  erp = await connectErp(page, org, { more: many })
  await approved(page, org, [['object', wide(many)]])
  await readAgain(page, org)
  await inErp(erp, `do $$ begin for n in 1..${many} loop execute format('alter table dbo."WIDE" rename column "F%s" to "${'N'.repeat(40)}_%s"', n, n); end loop; end $$`)
  await readAgain(page, org)
  await open(page, org)
  await expect(box(page).locator('[data-change]')).toHaveCount(5)
  await box(page).locator('[data-all-changes]').click()
  // of one entry the first hundred are said
  await expect(box(page).locator('[data-change]')).toHaveCount(100)
  await box(page).locator('[data-all-changes]').waitFor({ state: 'detached' })
  for (const viewport of [{ width: 390, height: 844 }, { width: 1280, height: 800 }, { width: 720, height: 450 }]) {
    await page.setViewportSize(viewport)
    await expectNoSidewaysScroll(page, String(viewport.width))
    expect((await layoutProblems(page)).filter(({ kind, text }) => !(kind === 'broken word' && /N{5}/.test(text))), String(viewport.width)).toEqual([])
  }
  await page.setViewportSize(WIDE)

  // it fails: nothing is lost, and the same press works a moment later
  await page.route(ROUTE, (route) => (route.request().method() === 'POST' ? route.fulfill({ status: 500, contentType: 'application/json', body: '{"error":{"code":"internal","message":"no"}}' }) : route.continue()))
  await box(page).locator('[data-all-same]').click()
  await expect(page.locator('.web-request-error').filter({ hasText: en('web.common.unexpected') })).toBeVisible()
  await expect(box(page).locator('[data-all-same]')).toBeEnabled()
  await page.unroute(ROUTE)
  await box(page).locator('[data-all-same]').click()
  // nothing counts again while one of them is open
  await expect(said(page)).toBeFocused({ timeout: 20_000 })
  await expect(box(page).locator('[data-change]')).toHaveCount(20)
  expect(await stateOf(page, org, 'object/wide')).toContain('outdated')
  await box(page).locator('[data-all-same]').click()
  await expect(page.locator('[data-changes-of]')).toHaveCount(0)
  await expect(said(page)).toBeFocused()
  expect(await stateOf(page, org, 'object/wide')).toBe('approved')
})

test('by the keyboard alone, on a phone, in German, and when the changes cannot be read', async ({ page, org, addMember, consoleGuard }) => {
  consoleGuard.allow(/status of 500|Failed to load resource/)
  await addMember(org, 'admin@acme.test', 'admin')
  const source = await withEntries(page, org)
  for (const change of [RENAME, DROP, MAKE]) await inErp(source, change)
  await readAgain(page, org)

  await page.route(ROUTE, (route) => route.fulfill({ status: 500, contentType: 'application/json', body: '{"error":{"code":"internal","message":"no"}}' }))
  await page.goto(pathOf(org))
  await expect(row(page, 'erp')).toBeVisible()
  await expect(page.locator('[data-source-changes], main').getByRole('alert').first()).toBeVisible()
  await page.unroute(ROUTE)

  await setLanguages(page.request, org, true)
  try {
    await platformClient(page.request).call('me.update', { body: { language: 'de' } })
    for (const viewport of [{ width: 390, height: 844 }, WIDE]) {
      await page.setViewportSize(viewport)
      await open(page, org)
      await expect(answer(page, 'KNA1.LAND1', 'same')).toHaveText(inLanguage('de', 'companyMap.changes.same'))
      expect(await layoutProblems(page), String(viewport.width)).toEqual([])
      await expectNoSidewaysScroll(page, String(viewport.width))
      await shot(page, `german-${viewport.width}`)
    }
  } finally {
    await platformClient(page.request).call('me.update', { body: { language: null } })
    await setLanguages(page.request, org, false)
  }

  await page.setViewportSize({ width: 390, height: 844 })
  await open(page, org)
  await expect(box(page)).toBeVisible()
  await inBothThemes(page)
  await shot(page, 'phone')
  const button = answer(page, 'KNA1.LAND1', 'same')
  for (let n = 0; n < 80 && !(await button.evaluate((one) => one === document.activeElement)); n++) await page.keyboard.press('Tab')
  await expect(button).toBeFocused()
  await expectFocusInSight(page)
  await expect(button).toHaveAccessibleDescription(/KNA1\.LAND1/)
  await page.keyboard.press('Enter')
  await expect(said(page)).toBeFocused()
  // the table that is gone has no name yet, so the agent can be asked about it; after that the source can be read again
  await page.keyboard.press('Tab')
  await expect(page.locator('[data-ask-repair]')).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(page.locator('[data-look-again]')).toBeFocused()
})

test('in a personal space the one person decides, and no word is about an organisation', async ({ org, browser }) => {
  await asPerson(browser, null, async (mia) => {
    const space = await ownSpace(mia, org)
    await Promise.all([setDatabases(mia.request, space, true), setCompanyMap(mia, space, true)])
    await emptied(mia, space)
    try {
      // an entry and the key of a source stay there for ever, so each run has its own
      const mine = randomUUID().slice(0, 8)
      erp = await connectErp(mia, space, { name: `ERP ${mine}` })
      const { source } = erp
      await approved(mia, space, [['object', customerOf(source, `customer-${mine}`)]], space.owner.email)
      await readAgain(mia, space, source)
      await inErp(erp, RENAME)
      await readAgain(mia, space, source)
      await open(mia, space)
      const renamed = box(mia, source).locator('[data-change]')
      await expect(renamed).toHaveAttribute('data-change-state', 'stopped')
      expect(await mia.locator('main').innerText()).not.toMatch(/organisation|\bowners?\b|\badmins?\b|administrator|colleague|\bteam\b/i)
      await renamed.locator('[data-answer="same"]').click()
      await expect(said(mia)).toBeFocused()
      expect(await stateOf(mia, space, `object/customer-${mine}`)).toBe('approved')
    } finally {
      await emptied(mia, space)
      await Promise.all([setDatabases(mia.request, space, false), setCompanyMap(mia, space, false)])
    }
  })
})
/** A person has one personal space for ever: what a run left there is not there for the next one. */
async function emptied(page: Page, space: TestOrg): Promise<void> {
  const client = platformClient(page.request)
  const params = { orgId: space.id }
  for (const { kind, id: entryId, revision } of (await client.call('companyMap.list', { params, query: { kind: 'object' } as never })).entries) await client.call('companyMap.decide', { params: { ...params, kind, entryId }, body: { decision: 'take_out', revision, note: '' } })
  for (const { id } of (await client.call('data.list', { params })).items) await client.call('data.delete', { params: { ...params, connectionId: id } })
  for (const { key } of await sourcesOf(page.request, space)) await client.call('companySources.delete', { params: { ...params, source: key } })
}

test('an ERP that writes its numbers in another way: no column is gone, and the page says how many keys find a partner now', async ({ page, org, addMember, browser }) => {
  // the service counts by itself, at the next minute of its clock: once before the change and once after it
  test.setTimeout(420_000)
  await addMember(org, 'admin@acme.test', 'admin')
  const crm = await connectErp(page, org, { name: 'CRM' })
  try {
    erp = await connectErp(page, org)
    const [account, debtor] = [{ ...customerOf('crm', 'crm-customer'), title: 'Account' }, { ...customerOf('erp', 'erp-customer'), title: 'Debtor' }]
    const inThing = (source: string) => ({ source, object: `${source}-customer`, key: 'number', zeros: 'none' })
    await approved(page, org, [
      ['object', account], ['object', debtor],
      ['thing', { id: 'buyer', title: 'Buyer', description: 'Who buys from us, in both systems.', leading: 'crm', in: { crm: inThing('crm'), erp: inThing('erp') }, source: { kind: 'person', ref: 'someone' }, owner: 'role:finance-lead', valid: { from: '2026-12-01', until: null } } as never],
    ])
    for (const source of ['crm', 'erp']) await readAgain(page, org, source)
    const titles = async () => (await recordOf(page, org, erp!.connectionId)).map(({ title }) => title)
    await expect.poll(titles, { timeout: 150_000, intervals: [2_000] }).toContain('The map counts which keys find their partner')
    await open(page, org, 'erp')
    await expect(box(page)).toBeHidden()

    await inErp(erp, `update dbo."KNA1" set "KUNNR" = 'K-' || "KUNNR" where "KUNNR" like '%2' or "KUNNR" like '%5' or "KUNNR" like '%7' or "KUNNR" like '%8'`)
    await readAgain(page, org)
    const sentence = 'Only 60% of the keys in dbo.KNA1.KUNNR find a partner in CRM. It was 100%'
    await expect.poll(() => stateOf(page, org, 'thing/buyer'), { timeout: 150_000, intervals: [2_000] }).toContain('outdated')
    await open(page, org, 'erp')
    await expect(line(page, sentence)).toBeVisible()
    expect(await stateOf(page, org, 'thing/buyer')).toBe('outdated: Many of its keys find no partner in another source any more.')
    await expect(line(page, sentence)).toContainText('60 keys were looked at')
    await expect(line(page, sentence)).toContainText('Buyer')
    await inBothThemes(page)
    expect(await layoutProblems(page)).toEqual([])
    await shot(page, 'cmp8-partners')
    // for somebody else who may ask both it is the same number, and their word counts for it
    await asPerson(browser, 'admin@acme.test', async (other) => {
      await open(other, org, 'erp')
      await expect(line(other, 'find a partner')).toContainText('60%')
      await answer(other, sentence, 'right').click()
      await expect(said(other)).toBeFocused()
      await expect(box(other)).toBeHidden()
    })
    expect(await stateOf(page, org, 'thing/buyer')).toBe('approved')
  } finally { await closeShop(crm.shop) }
})

test('an ERP that writes its countries in another way: no column is gone, the number would be 0, and the page says which word no row has any more', async ({ page, org, addMember }) => {
  // as with the keys above, the service counts at the next minute of its clock: once before the change and once after it
  test.setTimeout(420_000)
  await addMember(org, 'admin@acme.test', 'admin')
  erp = await connectErp(page, org)
  const german = (word: string) => numberOf('german-customers', 'Customers in Germany', 'customer', `count(country == '${word}')`)
  const abroad = (word: string) => numberOf('customers-abroad', 'Customers abroad', 'customer', `count(country != '${word}')`)
  await approved(page, org, [['object', CUSTOMER], ['number', numberOf('customers', 'Customers', 'customer', 'count()')], ['number', german('DE')], ['number', abroad('DE')]])
  await readAgain(page, org)
  const counted = async () => (await recordOf(page, org, erp!.connectionId)).filter(({ title }) => title === 'The map counts the words by which numbers choose their rows').length
  await expect.poll(counted, { timeout: 150_000, intervals: [2_000] }).toBeGreaterThan(0)
  await open(page, org, 'erp')
  await expect(box(page)).toBeHidden()

  await inErp(erp, `update dbo."KNA1" set "LAND1" = case "LAND1" when 'DE' then 'DEU' when 'FR' then 'FRA' else 'USA' end`)
  await readAgain(page, org)
  const sentence = 'No row has DE in dbo.KNA1.LAND1 any more'
  await expect.poll(async () => { await open(page, org, 'erp'); return line(page, sentence).count() }, { timeout: 150_000, intervals: [4_000] }).toBe(1)
  // both numbers that need the word, and not the one that counts everybody
  await expect(line(page, sentence)).toContainText('Customers in Germany')
  await expect(line(page, sentence)).toContainText('Customers abroad')
  expect(await stateOf(page, org, 'number/german-customers')).toBe('approved')
  await inBothThemes(page)
  expect(await layoutProblems(page)).toEqual([])
  await shot(page, 'cmp8-words')
  await expectNoSidewaysScroll(page, 'words')

  // whoever writes the new word into both is done: there is nothing to press
  await approved(page, org, [['number', german('DEU')], ['number', abroad('DEU')]], undefined, true)
  await expect.poll(async () => { await open(page, org, 'erp'); return line(page, sentence).count() }, { timeout: 150_000, intervals: [4_000] }).toBe(0)
})

test('@speed 1,000 entries rest on one column that is gone: the page stands within a second, and one press brings them all back', async ({ page, org, addMember }) => {
  test.setTimeout(420_000)
  await addMember(org, 'admin@acme.test', 'admin')
  erp = await connectErp(page, org)
  await approved(page, org, [['object', CUSTOMER]])
  const { request } = await signedInRequestContext('admin@acme.test')
  try {
    const ids = Array.from({ length: 1_000 }, (_, n) => `customers-${n}`)
    for (let from = 0; from < ids.length; from += 250) {
      const some = ids.slice(from, from + 250)
      await sendDrafts(page, org, some.map((id, n) => ({ kind: 'number', content: numberOf(id, `Customers ${from + n}`, 'customer', `count(country != 'C${from + n}')`, { source: { kind: 'person', ref: id } }) })))
      for (let at = 0; at < some.length; at += L.together) {
        const entries = await Promise.all(some.slice(at, at + L.together).map(async (id) => { const { digest: seen, revision } = await readEntry(page, org, `number/${id}`); return { kind: 'number' as const, id, seen, revision } }))
        await platformClient(request).call('companyMap.decideMany', { params: { orgId: org.id }, body: { decision: 'approve', entries } })
      }
    }
  } finally { await request.dispose() }
  await readAgain(page, org)
  await inErp(erp, RENAME)
  const changedAt = Date.now()
  await readAgain(page, org)
  const look = Date.now() - changedAt
  expect(await stateOf(page, org, 'number/customers-999')).toContain('outdated')
  const times: number[] = []
  for (let n = 0; n < 20; n++) {
    await page.goto('about:blank')
    await page.goto(pathOf(org, 'erp'), { waitUntil: 'commit' })
    // by the clock of the page: how often Playwright looks is no part of it
    times.push(await page.evaluate(async () => {
      while (!document.querySelector('[data-change] [data-answer="same"]')?.checkVisibility()) await new Promise(requestAnimationFrame)
      return Math.round(performance.now())
    }))
  }
  await expect(box(page).locator('[data-hits]')).toHaveAttribute('data-hits', '1001')
  const pressed = Date.now()
  await box(page).locator('[data-answer="same"]').click()
  await expect(said(page)).toBeFocused({ timeout: 60_000 })
  const p95 = { page: percentile(times, 0.95), look, press: Date.now() - pressed }
  expect(await stateOf(page, org, 'number/customers-999')).toBe('approved')
  test.info().annotations.push({ type: 'p95 in ms', description: JSON.stringify(p95) })
  console.log('p95 in ms', JSON.stringify(p95))
  if (await budgetCounts(page)) expect(p95.page).toBeLessThan(1_000)
})
