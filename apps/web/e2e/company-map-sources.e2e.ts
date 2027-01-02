/**
 * The page Sources of the company map (CMP-3, docs/cloud/company-map-sources.md), on the local stack: a real Runtime beside Cowork, both with the same made-up
 * shops in the stack's PostgreSQL. What no real Runtime says (300 databases, a name of 200 characters) comes from a made-up one.
 *
 * - From an empty page to one source with two ways, by hand; as the owner, as somebody who asks, as somebody who only looks, and for another organisation.
 * - A database that one person may ask; two that were joined by mistake; one that stops answering and comes back.
 * - Answers that take long or fail, a sign-in that ends, two people who change the same.
 * - 300 sources and 10,000 tables within a second; names of every script; narrow pages, both themes, the keyboard alone, German, a personal space.
 */
import { randomUUID } from 'node:crypto'
import type { Browser, Page } from '@playwright/test'
import { ask, bodyOf, change, closeShop, connect, openShop, readConnection, setDatabases, type Shop } from './support/databases.ts'
import { field, fact, inBothThemes, shot, tableRow, WIDE } from './support/databases-page.ts'
import { noMapTours, ownSpace } from './support/company-map-ask.ts'
import { dialog, done, found, foundOf, madeUpTable, MadeUpHouse, oneSource, pathOf, row, runtimeWith, say, sourcesOf, switchOn, takeInAll, toldOf, way } from './support/company-sources.ts'
import { expect, signInAs, signInEnds, test, type TestOrg } from './support/fixtures.ts'
import { said, setLanguages } from './support/languages.ts'
import { layoutProblems } from './support/layout.ts'
import { freshOwner } from './support/notifications.ts'
import { STAGING_DIR } from './support/people.ts'
import { budgetCounts } from './support/perf.ts'
import { platformClient } from './support/platform.ts'
import { en } from './support/session-checks.ts'
import { stack } from './support/stack.ts'
import { expectFocusInSight, expectNoSidewaysScroll } from './studio/support/studio.ts'

// The language is the person's: one that other tests sign in with too would read German in the middle of them
test.use({ orgOwner: freshOwner('map-sources') })

const shops: Shop[] = []
async function shopOf(name: string): Promise<Shop> {
  const shop = await openShop(`${name}_${randomUUID().slice(0, 8)}`)
  shops.push(shop)
  return shop
}
test.beforeEach(async ({ page, org }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  await switchOn(page.request, org, true)
  await page.setViewportSize(WIDE)
})
test.afterEach(async ({ page, org }) => {
  await page.unrouteAll({ behavior: 'ignoreErrors' })
  await page.goto('about:blank').catch(() => {})
  await signInAs(page, org.owner.email, '/unsubscribe')
  await switchOn(page.request, org, false)
  for (const shop of shops.splice(0)) await closeShop(shop)
})

/** Somebody else, in a browser of their own. */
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
const open = async (page: Page, org: TestOrg, key?: string): Promise<void> => {
  await page.goto(pathOf(org, key))
  await expect(key === undefined ? page.locator('[data-sources-page=""]') : oneSource(page)).toBeVisible()
}
const list = (page: Page) => page.locator('[data-source-table]')
const pills = (page: Page, key: string) => row(page, key).locator('td').last().locator('[data-said], .rounded-full')
const ODD = `<b>Größe</b> 😀 שלום & دفع "x" ${'w'.repeat(200)}`.slice(0, 200)

/** A word of 170 letters has to be broken somewhere. */
const problems = async (page: Page) => (await layoutProblems(page)).filter(({ kind, text }) => !(kind === 'broken word' && text.startsWith('wwww')))

test('from an empty page to one source with two ways, and what an owner, an editor, a viewer and another organisation see of it', async ({ page, org, addMember, browser, consoleGuard }) => {
  test.setTimeout(240_000)
  consoleGuard.allow(/status of (403|404)/)
  await addMember(org, 'member@acme.test', 'editor')
  await addMember(org, 'viewer@acme.test', 'viewer')
  const [crm, support] = [await shopOf('crm'), await shopOf('support')]

  // nothing there yet: the page says what to do first
  await open(page, org)
  await expect(page.getByText(say('none.title'))).toBeVisible()
  await expect(page.getByText(say('none.manage'))).toBeVisible()
  await shot(page, 'empty')
  await page.locator('[data-connect-first]').click()
  await expect(page.getByRole('dialog')).toContainText(say('connectBy.cowork'))
  await inBothThemes(page)
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(page.locator('[data-connect-first]')).toBeFocused()

  const runtime = await runtimeWith(page.request, org, 'Production', [{ name: 'crm-db', shop: crm }, { name: 'support', shop: support }])
  try {
    // in Cowork, with the form that Settings has
    await page.locator('[data-connect-source]').click()
    await page.getByRole('dialog').locator('[data-connect-by="cowork"]').click()
    await expect(dialog(page, 'data-connect')).toBeVisible()
    await field(page, 'system').selectOption('postgresql')
    for (const [name, value] of [['name', 'CRM'], ['host', runtime.host], ['port', String(runtime.port)], ['database', crm.database], ['user', crm.user], ['password', crm.password]] as const) await field(page, name).fill(value)
    await dialog(page, 'data-connect').locator('[data-more] summary').click()
    await dialog(page, 'data-connect').locator('[data-switch="plain"]').click()
    await dialog(page, 'data-connect').locator('[data-save]').click()
    await expect(dialog(page, 'data-connect')).toHaveCount(0)
    await expect(page.locator('[data-schema="sales"] input')).toBeVisible({ timeout: 30_000 })
    await page.locator('[data-schema="sales"] input').check()
    await page.locator('[data-save-seen]').click()
    await expect(page.locator('[data-unsaved]')).toHaveCount(0)

    await toldOf(page.request, org, ['crm-db', 'support'])
    await open(page, org)
    await expect(row(page, 'crm')).toContainText('PostgreSQL')
    await expect(row(page, 'crm')).toContainText(say('notInRuntime'))
    await expect(list(page)).toHaveAttribute('data-source-table', '1')
    await expect(found(page, 'crm-db')).toContainText('CRM')
    await shot(page, 'waits')
    // pressed twice, it happens once
    await found(page, 'crm-db').locator('[data-found-yes]').dblclick()
    await expect(done(page)).toBeFocused()
    await expect(row(page, 'crm').locator('[data-source-who]')).toHaveText('Cowork and Runtime “Production”')
    await expect(row(page, 'crm')).not.toContainText(say('notInRuntime'))
    await found(page, 'support').locator('[data-take-in]').click()
    await expect(row(page, 'support')).toContainText(say('notInCowork'))
    await expect(page.locator('[data-found]')).toHaveCount(0)
    await expect(list(page)).toHaveAttribute('data-source-table', '2')
    await shot(page, 'list')
    await inBothThemes(page)

    // one of them: both ways, what is in it, and what its keys lead to
    await row(page, 'crm').locator('[data-open-source]').click()
    await expect(page).toHaveURL(`${stack.web}${pathOf(org, 'crm')}`)
    await expect(page.getByRole('heading', { level: 2, name: 'CRM', exact: true })).toBeFocused()
    for (const kind of ['cowork', 'runtime'] as const) await expect(way(page, kind)).toHaveAttribute('data-way-state', 'ready')
    await expect(tableRow(page, 'sales.orders')).toBeVisible()
    await expect(tableRow(page, 'hr.people')).toContainText(say('inside.notChosen'))
    await shot(page, 'one-source')
    await inBothThemes(page)
    await tableRow(page, 'sales.customers').getByRole('button').click()
    await expect(page.getByRole('dialog')).toContainText('email')
    await inBothThemes(page)
    await page.keyboard.press('Escape')
    await expect(tableRow(page, 'sales.customers').getByRole('button')).toBeFocused()
    await page.locator('[data-back]').click()
    await expect(row(page, 'crm').locator('[data-open-source]')).toBeFocused()
    await page.goBack()
    await expect(oneSource(page)).toHaveAttribute('data-one-source', 'crm')
    await page.goForward()
    await expect(list(page)).toBeVisible()

    // who asks sees it once as well, with what they may ask, and nothing of what waits or of what is not open
    await asPerson(browser, 'member@acme.test', async (mia) => {
      await open(mia, org)
      await expect(row(mia, 'crm')).toBeVisible()
      await expect(list(mia)).toHaveAttribute('data-source-table', '1')
      await expect(row(mia, 'crm').locator('[data-source-who]')).toHaveText('Cowork and Runtime “Production”')
      for (const none of ['[data-connect-source]', '[data-sources-found]']) await expect(mia.locator(none)).toHaveCount(0)
      await expect(mia.locator('main')).not.toContainText('support')
      await shot(mia, 'as-member')
      await row(mia, 'crm').locator('[data-open-source]').click()
      await expect(tableRow(mia, 'sales.orders')).toBeVisible()
      await expect(tableRow(mia, 'hr.people')).toHaveCount(0)
      for (const none of ['[data-change-source]', '[data-join-source]', '[data-separate]', '[data-take-out]', '[data-way="no-cowork"]']) await expect(mia.locator(none)).toHaveCount(0)
      await mia.goto(pathOf(org, 'support'))
      await expect(mia.locator('[data-source-gone]')).toBeVisible()
      // what the page does not offer, its route refuses
      const client = platformClient(mia.request)
      await expect(client.call('companySources.update', { params: { orgId: org.id, source: 'crm' }, body: { name: 'Mine', expectedVersion: 2 } })).rejects.toMatchObject({ status: 403 })
      await expect(client.call('companySources.get', { params: { orgId: org.id, source: 'support' } })).rejects.toMatchObject({ status: 404 })
    })
    await asPerson(browser, 'viewer@acme.test', async (victor) => {
      await victor.goto(pathOf(org))
      await expect(victor.getByText(en('companyMap.ask.waits.right.title'))).toBeVisible()
      await expect(victor.locator('[data-try-again]')).toHaveCount(0)
      await expect(victor.locator('main')).not.toContainText('CRM')
      await inBothThemes(victor)
    })
    await asPerson(browser, 'owner@globex.test', async (grace) => {
      const answer = await grace.request.get(`${stack.web}/api/v1/orgs/${org.id}/company-map/sources`)
      expect(answer.status()).toBe(404)
      await grace.goto(pathOf(org))
      await expect(grace.locator('main')).not.toContainText('CRM')
    })
    // no address, no account and no database of anything in what the browser got
    const all = JSON.stringify([await sourcesOf(page.request, org), await foundOf(page.request, org), await (await page.request.get(`${stack.web}/api/v1/orgs/${org.id}/company-map/sources/crm/tables`)).json()])
    for (const secret of [runtime.host, String(runtime.port), crm.database, crm.user, crm.password]) expect(all).not.toContain(secret)
  } finally {
    await runtime.close()
  }
})

/** The ERP in Cowork and in a Runtime, as one source. */
async function erpOfBoth(page: Page, org: TestOrg, run: (runtime: Awaited<ReturnType<typeof runtimeWith>>, connectionId: string) => Promise<void>): Promise<void> {
  const shop = await shopOf('erp')
  const runtime = await runtimeWith(page.request, org, 'Werk Süd', [{ name: 'erp', shop }])
  try {
    const { id } = await connect(page.request, org, bodyOf({ ...shop, host: runtime.host, port: runtime.port }, { name: 'ERP' }))
    await change(page.request, org, id, { seen: { schemas: ['sales'], tables: [] } })
    await toldOf(page.request, org, ['erp'])
    await open(page, org)
    await found(page, 'erp').locator('[data-found-yes]').click()
    // the way of Cowork is ready before the answer is here: who leaves the page earlier takes the press with them
    await expect(found(page, 'erp')).toHaveCount(0)
    await expect(row(page, 'erp')).toHaveAttribute('data-source-state', 'ready')
    await run(runtime, id)
  } finally {
    await runtime.close()
  }
}

test('a way that is cut is said within a minute, and is there again by itself', async ({ page, org }) => {
  test.setTimeout(240_000)
  await erpOfBoth(page, org, async (runtime, id) => {
    const begun = Date.now()
    await runtime.tell('cut')
    await expect(row(page, 'erp')).toHaveAttribute('data-source-state', 'partly', { timeout: 60_000 })
    console.log(`said after ${Math.round((Date.now() - begun) / 1_000)} s`)
    await expect(row(page, 'erp').locator('[data-way-down="runtime"]')).toContainText('Werk Süd')
    await shot(page, 'one-way-down')
    await inBothThemes(page)
    // Cowork hears of it with the first question
    expect(await ask(page.request, org, id, 'Orders', 'SELECT count(*) AS n FROM sales.orders')).toMatchObject({ rows: [] })
    // a source that is away is tried once in 30 seconds (ACR-9), also by the check that says it to everybody, and the list is read each 10
    await expect(row(page, 'erp')).toHaveAttribute('data-source-state', 'not_ready', { timeout: 60_000 })
    await expect(row(page, 'erp')).toContainText(say('way.failing'))
    await runtime.tell('lay')
    await expect(row(page, 'erp')).toHaveAttribute('data-source-state', 'partly', { timeout: 60_000 })
    await platformClient(page.request).call('data.check', { params: { orgId: org.id, connectionId: id } })
    await expect(row(page, 'erp')).toHaveAttribute('data-source-state', 'ready', { timeout: 30_000 })
  })
})

test('a database that is stopped and then deleted in Cowork leaves the other way, and says so at once', async ({ page, org }) => {
  test.setTimeout(180_000)
  await erpOfBoth(page, org, async (_runtime, id) => {
    await open(page, org, 'erp')
    await platformClient(page.request).call('data.update', { params: { orgId: org.id, connectionId: id }, body: { isPaused: true, expectedVersion: (await readConnection(page.request, org, id)).version } })
    await expect(way(page, 'cowork')).toHaveAttribute('data-way-state', 'paused', { timeout: 15_000 })
    await platformClient(page.request).call('data.delete', { params: { orgId: org.id, connectionId: id } })
    await expect(way(page, 'cowork')).toHaveAttribute('data-way-state', 'gone', { timeout: 15_000 })
    await expect(way(page, 'runtime')).toHaveAttribute('data-way-state', 'ready')
    await expect(fact(page, 'seen-by')).toContainText(say('seenBy.managers'))
    await page.locator('[data-change-source]').click()
    await expect(dialog(page, 'change-source').locator('[data-audience="cowork"]')).toHaveText(say('change.ofGone'))
    await page.keyboard.press('Escape')
    await shot(page, 'deleted-in-cowork')
    await inBothThemes(page)
    await way(page, 'cowork').locator('[data-separate]').click()
    await dialog(page, 'separate-source').locator('[data-separate-now]').click()
    await expect(way(page, 'cowork')).toHaveCount(0)
    await expect(way(page, 'no-cowork')).toBeVisible()
  })
})

test('one person may ask a database: nobody else hears of it. Two that were joined by mistake are two again', async ({ page, org, addMember, browser, consoleGuard }) => {
  test.setTimeout(240_000)
  consoleGuard.allow(/status of 409/)
  const eddie = await addMember(org, 'editor@acme.test', 'editor')
  await addMember(org, 'member@acme.test', 'editor')
  const [crm, erp] = [await shopOf('crm'), await shopOf('erp')]
  await connect(page.request, org, bodyOf(crm, { name: 'CRM' }))
  const secret = await connect(page.request, org, bodyOf(erp, { name: 'ERP of the board' }))
  await change(page.request, org, secret.id, { audience: { of: 'people', people: [eddie] } })
  await asPerson(browser, 'editor@acme.test', async (own) => {
    await open(own, org)
    await expect(list(own)).toHaveAttribute('data-source-table', '2')
  })
  await asPerson(browser, 'member@acme.test', async (mia) => {
    await open(mia, org)
    await expect(list(mia)).toHaveAttribute('data-source-table', '1')
    await expect(mia.locator('main')).not.toContainText('ERP')
    await mia.goto(pathOf(org, 'erp-of-the-board'))
    await expect(mia.locator('[data-source-gone]')).toBeVisible()
  })

  // by hand: the same system under two names
  await open(page, org, 'crm')
  await page.locator('[data-join-source]').click()
  const join = dialog(page, 'join-source')
  await join.locator('[data-join-with="erp-of-the-board"] input').check()
  await expect(join.locator('[data-join-says]')).toBeVisible()
  await inBothThemes(page)
  await join.locator('[data-join-now]').click()
  await expect(done(page)).toContainText('ERP of the board')
  await expect(way(page, 'cowork')).toHaveCount(2)
  await page.locator('[data-back]').click()
  await expect(list(page)).toHaveAttribute('data-source-table', '1')
  // it was a mistake
  await row(page, 'crm').locator('[data-open-source]').click()
  await way(page, 'cowork').filter({ hasText: 'ERP of the board' }).locator('[data-separate]').click()
  await expect(dialog(page, 'separate-source')).toContainText('ERP of the board')
  await inBothThemes(page)
  await dialog(page, 'separate-source').locator('[data-separate-now]').click()
  await done(page).getByRole('link').click()
  await expect(oneSource(page)).toHaveAttribute('data-one-source', 'erp-of-the-board')
  await expect(way(page, 'cowork')).toHaveCount(1)
  expect((await sourcesOf(page.request, org)).map(({ key, ways }) => [key, ways.length]).sort()).toEqual([['crm', 1], ['erp-of-the-board', 1]])
  // it is open for the same person as before
  await asPerson(browser, 'member@acme.test', async (mia) => {
    await open(mia, org)
    await expect(mia.locator('main')).not.toContainText('ERP')
  })
})

test('a name of every script, somebody who is responsible, two tabs that change the same, and taken out again', async ({ page, org, addMember, consoleGuard }) => {
  test.setTimeout(180_000)
  consoleGuard.allow(/status of 409/)
  await addMember(org, 'member@acme.test', 'editor')
  const house = await MadeUpHouse.open(page.request, org, ODD.slice(0, 60))
  await house.tells([{ name: ODD }, { name: 'sap', system: 'sap' }, { name: 'docs', system: 'mongodb', state: 'failing' }])
  await takeInAll(page.request, org)
  await open(page, org)
  const key = (await sourcesOf(page.request, org)).find(({ name }) => name.startsWith('<b>'))!.key
  await expect(row(page, key).locator('[data-open-source]')).toHaveAttribute('title', ODD.trim())
  await expect(page.locator('main b')).toHaveCount(0)
  await expect(row(page, 'docs')).toHaveAttribute('data-source-state', 'not_ready')
  await expect(row(page, 'docs')).toContainText('MongoDB')
  expect(await problems(page)).toEqual([])
  for (const viewport of [{ width: 1280, height: 800 }, { width: 640, height: 450 }, { width: 390, height: 844 }, { width: 360, height: 780 }]) {
    await page.setViewportSize(viewport)
    for (const at of [undefined, key]) {
      await open(page, org, at)
      await expectNoSidewaysScroll(page, `${at ? 'one source' : 'the list'} at ${viewport.width}`)
      expect(await problems(page), `${at ? 'one source' : 'the list'} at ${viewport.width}`).toEqual([])
    }
  }
  await shot(page, 'phone-long-name')
  await page.setViewportSize(WIDE)

  await open(page, org, key)
  const other = await page.context().newPage()
  await open(other, org, key)
  await page.locator('[data-change-source]').click()
  await dialog(page, 'change-source').locator('[data-source-name]').fill('')
  await dialog(page, 'change-source').locator('[data-save]').click()
  await expect(dialog(page, 'change-source')).toContainText(say('change.nameMissing'))
  await dialog(page, 'change-source').locator('[data-source-name]').fill('SAP')
  await dialog(page, 'change-source').locator('[data-save]').click()
  await expect(dialog(page, 'change-source')).toContainText(say('refused.nameTaken'))
  await expect(dialog(page, 'change-source').locator('[data-source-name]')).toHaveValue('SAP')
  await dialog(page, 'change-source').locator('[data-source-name]').fill('Lager')
  await dialog(page, 'change-source').locator('[data-source-about]').fill('What lies in the warehouse in Kassel.')
  await dialog(page, 'change-source').locator('[data-source-responsible]').selectOption({ label: 'Mia Member' })
  await dialog(page, 'change-source').locator('[data-audience-choice="everyone"]').check()
  await inBothThemes(page)

  // the other tab was faster: it is told, and what was typed stays
  await other.locator('[data-change-source]').click()
  await dialog(other, 'change-source').locator('[data-source-about]').fill('Another sentence.')
  await dialog(other, 'change-source').locator('[data-save]').click()
  await expect(dialog(other, 'change-source')).toHaveCount(0)
  await dialog(page, 'change-source').locator('[data-save]').click()
  await expect(dialog(page, 'change-source')).toContainText(say('refused.changed'))
  await expect(dialog(page, 'change-source').locator('[data-source-name]')).toHaveValue('Lager')
  await dialog(page, 'change-source').locator('[data-save]').click()
  await expect(dialog(page, 'change-source')).toHaveCount(0)
  await expect(page.getByRole('heading', { level: 2, name: 'Lager', exact: true })).toBeVisible()
  await expect(fact(page, 'responsible')).toContainText('Mia Member')
  await expect(other.getByRole('heading', { level: 2, name: 'Lager', exact: true })).toBeVisible({ timeout: 45_000 })
  await other.close()

  await page.locator('[data-take-out]').click()
  const out = page.getByRole('dialog').or(page.getByRole('alertdialog'))
  await expect(out).toContainText('Lager')
  await inBothThemes(page)
  await out.getByRole('textbox').fill('Lager')
  await out.getByRole('button', { name: say('takeOut.button') }).click()
  await expect(list(page)).toHaveAttribute('data-source-table', '2')
  // the Runtime still tells of it, so it waits again
  await expect(page.locator('[data-sources-found="1"]')).toBeVisible({ timeout: 45_000 })
})

test('answers that take long, a server that falls, and a sign-in that ends while somebody types', async ({ page, org, consoleGuard }) => {
  test.setTimeout(240_000)
  consoleGuard.allow(/status of (401|403|500)|Failed to load resource|net::ERR/)
  const house = await MadeUpHouse.open(page.request, org, 'House')
  await house.tells([{ name: 'erp' }, { name: 'crm' }])
  await house.tables('erp', [madeUpTable('sales', 'orders')])
  const [side] = (await foundOf(page.request, org)).filter(({ name }) => name === 'erp').flatMap(({ side: of }) => (of.kind === 'source' ? [] : [of]))
  await platformClient(page.request).call('companySources.takeIn', { params: { orgId: org.id }, body: { ways: [side!] } })
  const ROUTES = '**/api/v1/**/company-map/sources**'
  const falls = { status: 500, contentType: 'application/json', body: JSON.stringify({ error: { code: 'internal', message: 'made up', requestId: 'made-up' } }) }

  await page.route(ROUTES, async (route) => { await new Promise((end) => setTimeout(end, 5_000)); await route.continue().catch(() => {}) })
  await page.goto(pathOf(org))
  await expect(page.getByRole('status').filter({ hasText: say('loading') }).first()).toBeVisible({ timeout: 20_000 })
  await expect(page.getByText(say('none.title'))).toHaveCount(0)
  await expect(row(page, 'erp')).toBeVisible({ timeout: 20_000 })
  await page.unroute(ROUTES)

  await page.route(ROUTES, (route) => route.fulfill(falls))
  await page.goto(pathOf(org))
  const again = page.locator('main').getByRole('button', { name: en('allWork.tryAgain') }).first()
  await expect(again).toBeVisible()
  await inBothThemes(page)
  await shot(page, 'try-again')
  await page.unroute(ROUTES)
  await again.click()
  await expect(row(page, 'erp')).toBeVisible()

  // "Take in": the server falls, and then it goes
  await page.route('**/company-map/sources/take-in', (route) => route.fulfill(falls))
  await found(page, 'crm').locator('[data-take-in]').click()
  await expect(page.locator('.web-request-error').filter({ hasText: en('web.common.unexpected') })).toBeVisible()
  await page.unroute('**/company-map/sources/take-in')
  await found(page, 'crm').locator('[data-take-in]').click()
  await expect(row(page, 'crm')).toBeVisible()

  const words = 'Everything that the company has ordered since it began.'
  await row(page, 'erp').locator('[data-open-source]').click()
  await page.locator('[data-change-source]').click()
  await dialog(page, 'change-source').locator('[data-source-about]').fill(words)
  await page.route('**/company-map/sources/erp', (route) => (route.request().method() === 'PATCH' ? route.abort('connectionfailed') : route.continue()))
  await dialog(page, 'change-source').locator('[data-save]').click()
  await expect(dialog(page, 'change-source')).toContainText(en('cloud.common.offline'))
  await expect(dialog(page, 'change-source').locator('[data-source-about]')).toHaveValue(words)
  await page.unroute('**/company-map/sources/erp')
  await signInEnds(page, dialog(page, 'change-source').locator('[data-save]'))
  await signInAs(page, org.owner.email, pathOf(org, 'erp'))
  await expect(page.locator('[data-kept-typing] [data-kept-words]').filter({ hasText: words })).toBeVisible({ timeout: 30_000 })
})

test('by the keyboard alone: take in, open, change, back', async ({ page, org }) => {
  test.setTimeout(120_000)
  const house = await MadeUpHouse.open(page.request, org, 'House')
  await house.tells([{ name: 'erp' }])
  await house.tables('erp', [madeUpTable('sales', 'orders')])
  await open(page, org)
  const tabTo = async (to: string) => {
    for (let n = 0; n < 40; n++) {
      await page.keyboard.press('Tab')
      await expectFocusInSight(page)
      if (await page.evaluate((at) => document.activeElement?.matches(at) ?? false, to)) return
    }
    throw new Error(`Tab does not get to ${to}`)
  }
  await tabTo('[data-take-in]')
  await page.keyboard.press('Enter')
  await expect(done(page)).toBeFocused()
  await expect(row(page, 'erp')).toBeVisible()
  await page.locator('[data-map-tab="sources"]').focus()
  await tabTo('[data-open-source]')
  await page.keyboard.press('Enter')
  await expect(page.getByRole('heading', { level: 2, name: 'erp', exact: true })).toBeFocused()
  await tabTo('[data-change-source]')
  await page.keyboard.press('Enter')
  await expect(dialog(page, 'change-source').locator('[data-source-name]')).toBeFocused()
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.type('ERP')
  await page.keyboard.press('Enter')
  await expect(page.locator('[data-change-source]')).toBeFocused()
  await expect(page.getByRole('heading', { level: 2, name: 'ERP', exact: true })).toBeVisible()
  await tabTo('[data-table-row] button')
  await page.keyboard.press('Enter')
  await expect(page.getByRole('dialog')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(tableRow(page, 'sales.orders').getByRole('button')).toBeFocused()
})

test('@speed 300 sources, one with 10,000 tables: within a second, page by page, and found again by a search', async ({ page, org }) => {
  test.setTimeout(300_000)
  const house = await MadeUpHouse.open(page.request, org, 'House')
  await house.tells([{ name: 'a large one' }, ...Array.from({ length: 299 }, (_, n) => ({ name: `system ${String(n + 1).padStart(3, '0')}` }))])
  await house.tables('a large one', Array.from({ length: 10_000 }, (_, n) => madeUpTable(`s${n % 20}`, `table_${String(n).padStart(5, '0')}`)))
  await open(page, org)
  await expect(page.locator('[data-sources-found="300"]')).toBeVisible()
  await expect(page.locator('[data-found]')).toHaveCount(5)
  await takeInAll(page.request, org)
  await house.isThere()
  const times: Record<'open' | 'source' | 'tables' | 'back' | 'search', number[]> = { open: [], source: [], tables: [], back: [], search: [] }
  const since = async (kind: keyof typeof times, what: () => Promise<unknown>) => { const begun = performance.now(); await what(); times[kind].push(performance.now() - begun) }
  const has = (selector: string, count: number) => page.waitForFunction(([at, n]) => document.querySelectorAll(at as string).length === n, [selector, count] as const, { polling: 'raf' })
  await open(page, org)
  await has('[data-source]', 50)
  for (let n = 0; n < 20; n++) {
    await page.goto('about:blank')
    await page.goto(`/o/${org.slug}/map/graph`)
    await expect(page.locator('[data-map-tab="sources"]')).toBeVisible()
    await since('open', async () => { await page.locator('[data-map-tab="sources"]').click(); await has('[data-source]', 50) })
    await since('source', async () => { await row(page, 'a-large-one').locator('[data-open-source]').click(); await has('[data-table-row]', 50) })
    await since('tables', async () => { await page.locator('[data-source-tables]').getByRole('searchbox').fill(`table_0${String(n + 10)}1`); await has('[data-table-row]', 10) })
    await since('back', async () => { await page.locator('[data-back]').click(); await page.waitForFunction(() => document.querySelector('[data-source]')?.checkVisibility() === true, undefined, { polling: 'raf' }) })
    await since('search', async () => { await page.getByRole('searchbox', { name: say('search') }).fill(`system 1${String(n).padStart(2, '0')}`); await has('[data-source]', 1) })
  }
  await page.getByRole('searchbox', { name: say('search') }).fill('nobody has this')
  await expect(page.getByText(say('noneFound'))).toBeVisible()
  await page.getByRole('searchbox', { name: say('search') }).fill('')
  await has('[data-source]', 50)
  for (let shown = 100; shown <= 300; shown += 50) { await page.locator('[data-more-sources]').click(); await has('[data-source]', shown) }
  await expect(page.locator('[data-more-sources]')).toHaveCount(0)
  await inBothThemes(page)
  const p95 = Object.fromEntries(Object.entries(times).map(([kind, all]) => [kind, Math.round(all.sort((a, b) => a - b)[Math.ceil(all.length * 0.95) - 1]!)]))
  test.info().annotations.push({ type: 'p95 in ms', description: JSON.stringify(p95) })
  console.log('p95 in ms', JSON.stringify(p95))
  if (await budgetCounts(page)) for (const ms of Object.values(p95)) expect(ms).toBeLessThan(1_000)
})

test('in German nothing is cut, and in a personal space no word is about an organisation', async ({ page, org, browser }) => {
  test.setTimeout(180_000)
  const house = await MadeUpHouse.open(page.request, org, 'Werk Süd')
  await house.tells([{ name: 'erp' }, { name: 'lager', state: 'failing' }, { name: 'crm', place: 'crm' }])
  await house.tables('erp', [madeUpTable('sales', 'orders')])
  const other = await MadeUpHouse.open(page.request, org, 'Cloud')
  await other.tells([{ name: 'crm-prod', place: 'crm' }])
  await setLanguages(page.request, org, true)
  try {
    await platformClient(page.request).call('me.update', { body: { language: 'de' } })
    await open(page, org)
    await expect(found(page, 'erp').getByRole('button')).toHaveText(said('de', 'companyMap.sources.found.take'))
    await inGerman(page, 'waits')
    await found(page, 'erp').getByRole('button').click()
    await expect(row(page, 'erp')).toBeVisible()
    for (const viewport of [WIDE, { width: 360, height: 780 }]) {
      await page.setViewportSize(viewport)
      await open(page, org)
      await expect(row(page, 'erp')).toBeVisible()
      await inGerman(page, `list ${viewport.width}`)
      await open(page, org, 'erp')
      await expect(tableRow(page, 'sales.orders')).toBeVisible()
      await inGerman(page, `one ${viewport.width}`)
      for (const [opens, name] of [['[data-change-source]', 'change-source'], ['[data-join-source]', 'join-source']] as const) {
        await page.locator(opens).click()
        await expect(dialog(page, name)).toBeVisible()
        await inGerman(page, `${name} ${viewport.width}`)
        await page.keyboard.press('Escape')
      }
    }
    await shot(page, 'phone-german')
  } finally {
    await platformClient(page.request).call('me.update', { body: { language: null } })
    await setLanguages(page.request, org, false)
  }

  await asPerson(browser, null, async (mia) => {
    const space = await ownSpace(mia, org)
    await switchOn(mia.request, space, true, ['cloud.company_map', 'cloud.data_agent'])
    await noMapTours(mia, space)
    const shop = await shopOf('own')
    await emptied(mia, space)
    try {
      const speaksOfNoOrganisation = async (where: string) => expect(await mia.locator('main, [role="dialog"]').allInnerTexts().then((all) => all.join('\n')), where).not.toMatch(/organisation|\bowners?\b|\badmins?\b|administrator|colleague|\bteam\b/i)
      await open(mia, space)
      await expect(mia.getByText(say('none.title'))).toBeVisible()
      await speaksOfNoOrganisation('nothing there yet')
      await connect(mia.request, space, bodyOf(shop))
      // the key of one that is gone is never given again
      await open(mia, space, (await sourcesOf(mia.request, space))[0]!.key)
      await expect(fact(mia, 'system')).toBeVisible()
      await speaksOfNoOrganisation('one source')
      for (const none of ['responsible', 'seen-by']) await expect(fact(mia, none)).toHaveCount(0)
      await mia.locator('[data-change-source]').click()
      await expect(dialog(mia, 'change-source')).toBeVisible()
      await speaksOfNoOrganisation('the change')
    } finally {
      await emptied(mia, space)
      await switchOn(mia.request, space, false, ['cloud.company_map', 'cloud.data_agent'])
    }
  })
})
/** A person has one personal space for ever: what a run left there is not there for the next one. */
async function emptied(page: Page, space: TestOrg): Promise<void> {
  const client = platformClient(page.request)
  for (const { id } of (await client.call('data.list', { params: { orgId: space.id } })).items) await client.call('data.delete', { params: { orgId: space.id, connectionId: id } })
  for (const { key } of await sourcesOf(page.request, space)) await client.call('companySources.delete', { params: { orgId: space.id, source: key } })
}
async function inGerman(page: Page, what: string): Promise<void> {
  expect(await layoutProblems(page), what).toEqual([])
  await expectNoSidewaysScroll(page, what)
}

test('with the switch off there is no page, no link and no route, and Databases is as before', async ({ page, org, consoleGuard }) => {
  consoleGuard.allow(/status of (403|404)/)
  await setDatabases(page.request, org, true)
  const shop = await shopOf('crm')
  const { id } = await connect(page.request, org, bodyOf(shop, { name: 'CRM' }))
  await open(page, org)
  await expect(row(page, 'crm')).toBeVisible()
  await switchOn(page.request, org, false, ['cloud.company_map'])
  await page.reload()
  await expect(page.locator('[data-sources-page]')).toHaveCount(0)
  const answer = await page.request.get(`${stack.web}/api/v1/orgs/${org.id}/company-map/sources`)
  expect([answer.status(), (await answer.json()).error.code]).toEqual([403, 'feature_disabled'])
  await page.goto(`/o/${org.slug}/settings/databases?connection=${id}`)
  await expect(page.locator('[data-facts]')).toBeVisible()
  await expect(page.locator('main')).not.toContainText(/company map/i)
  // the databases are switched off, the map is not: the source is still said, and how it is
  await switchOn(page.request, org, true, ['cloud.company_map'])
  await setDatabases(page.request, org, false)
  await open(page, org)
  await expect(row(page, 'crm')).toHaveAttribute('data-source-state', 'not_ready')
})
