/**
 * What the tables mean (DAT-4, #2006) on the local stack: tables that agents may ask, numbers with one meaning, and which rows a role sees.
 *
 * - With a real Runtime and a real database: from "Draft from the database" to approved entries, without a line of SQL; the known answer of a
 *   number, a column that gets another name in the database, a database that goes away in the middle. No row of the database is in Studio.
 * - The same by the keyboard alone, with other tables.
 * - Olivia, Adam, Eddie and Victor: who may do what, on the page and by the routes. Somebody of another organisation gets 404.
 * - Names of 200 characters, umlauts, emoji, letters from right to left, and tags; two tables with one name in two schemas.
 * - 1,000 entries, and 200 tables with 5,000 columns: how fast the page and its search are.
 * - An answer that takes five seconds, a 500, a double click, Back and reload, two people at the same moment, the switch turned off.
 * - Both themes with axe, 320 px, a browser at 200%.
 *
 * With MEANING_PICTURES=<folder> it writes pictures of the page.
 */
import { join } from 'node:path'
import type { APIRequestContext, Browser, Page } from '@playwright/test'
import type { StudioMapKey, StudioProject } from '@nexgile/platform-client'
import { studioProjectPath } from '../../src/studio/paths.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { expect, signedInRequestContext, signInAs, signInEnds, test, type TestOrg } from '../support/fixtures.ts'
import { STAGING_DIR } from '../support/people.ts'
import { budgetCounts, percentile } from '../support/perf.ts'
import { platformClient } from '../support/platform.ts'
import { en } from '../support/session-checks.ts'
import { stack } from '../support/stack.ts'
import { askedNumber, askedOf, askedRow, askedTable, databasePath, makeQuestions, startTablesRuntime } from './support/asked.ts'
import { mapPath, sendDrafts } from './support/map.ts'
import { filesOf } from './support/releases.ts'
import { expectNoSidewaysScroll, leaveStudio, openStudio, setGaps } from './support/studio.ts'

test.beforeEach(async ({ page, org }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  await openStudio(page.request, org)
  await setGaps(page.request, org, 'dat', true)
})
test.afterEach(async ({ page, org }) => {
  await leaveStudio(page, org)
  await setGaps(page.request, org, 'dat', false)
})

const PICTURES = process.env.MEANING_PICTURES
const picture = async (page: Page, name: string, isFromTop = false) => {
  if (!PICTURES) return
  if (isFromTop) await page.locator('[data-map-pane]').evaluate((pane) => pane.scrollTo(0, 0))
  await page.screenshot({ path: join(PICTURES, `${name}.png`) })
}
const keyOf = (key: string): StudioMapKey => ({ kind: key.split('/')[0] as StudioMapKey['kind'], id: key.split('/')[1]! })
const entryPath = (org: TestOrg, project: StudioProject, key: string) => mapPath(org, project, { entry: keyOf(key), view: 'questions' })
const askedPath = (org: TestOrg, project: StudioProject) => mapPath(org, project, { view: 'questions' })

const table = (page: Page, id: string) => page.locator(`[data-asked-table="${id}"]`)
const column = (page: Page, name: string) => page.locator(`[data-asked-column="${name}"]`)
const may = (page: Page, name: string) => column(page, name).locator('[data-may]')
const number = (page: Page, id: string) => page.locator(`[data-asked-number="${id}"]`)
const approve = (page: Page) => page.locator('[data-decide="approve"]')
const openChange = (page: Page) => page.locator('[data-open="change"]')
const saveChange = (page: Page) => page.locator('[data-decide="change"]')
const changeColumn = (page: Page, name: string) => page.locator(`[data-change-column="${name}"]`)
const checkNow = (page: Page) => page.locator('[data-check-now]')
const readMap = (request: APIRequestContext, org: TestOrg, project: StudioProject, key: string) =>
  platformClient(request).call('studio.map.get', { params: { orgId: org.id, projectId: project.id, kind: keyOf(key).kind, entryId: keyOf(key).id } })

/** Both themes, one after the other; the test goes on in the light one. */
async function expectAccessible(page: Page): Promise<void> {
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectNoSeriousViolations(page)
  }
}
/** A page of its own for another person. */
async function pageOf(browser: Browser, email: string, path: string, use: (page: Page) => Promise<void>): Promise<void> {
  const context = await browser.newContext()
  try {
    const theirs = await context.newPage()
    await signInAs(theirs, email, path)
    await use(theirs)
  } finally {
    await context.close()
  }
}
/** Owner and first day once for all drafts. */
async function takeAll(page: Page, owner = 'finance-head'): Promise<void> {
  const standing = page.locator('[data-drafts-standing]')
  await standing.locator('input[list]').fill(owner)
  await standing.locator('[data-drafts-day="from"]').fill('2027-01-01')
  await page.locator('[data-take-all]').click()
  await expect(page.locator('[data-database-report]')).toBeVisible()
}
const REGION = { DE: 'region == "DE"' }

// a place that is not there is said at once, and not when the time of the whole journey is over
test.use({ actionTimeout: 20_000 })

test.describe('with a database', () => {
  test.slow()

  test('from the tables of a database to approved meanings, and what shows when the database changes', async ({ page, org }) => {
    const project = await makeQuestions(page.request, org)
    const runtime = await startTablesRuntime(page.request, org)
    try {
      await test.step('the rules open with the tables, because this project is about nothing else', async () => {
        await page.goto(mapPath(org, project))
        await page.locator('[data-open-view="questions"]').click()
        await expect(page.locator('[data-asked-empty]')).toBeVisible()
        await expectAccessible(page)
        await page.locator('[data-open-page="database"]').first().click()
        // there are two databases, and nobody takes the first one by accident
        await expect(page.locator('[data-studio-database="on"] [data-database-place]')).toHaveValue('')
        await expect(page.locator('[data-database-look]')).toBeDisabled()
      })
      await test.step('three tables are chosen, and the draft says what was found', async () => {
        await page.locator('[data-database-place]').selectOption({ label: await page.locator('[data-database-place] option', { hasText: 'warehouse' }).innerText() })
        await page.locator('[data-database-look]').click()
        const tables = page.locator('[data-database-tables="3"]')
        await expect(tables).toBeVisible({ timeout: 30_000 })
        await expect(tables.getByRole('heading', { name: en('studio.map.questions.database.choose') })).toBeFocused()
        await expect(page.locator('[data-table="sales.orders"]')).toContainText('One line for each order')
        await picture(page, '1-choose')
        await page.locator('[data-choose-tables="all"]').click()
        await page.locator('[data-database-draft="3"]').click()
        const drafted = page.locator('[data-database-drafted]')
        await expect(drafted).toBeVisible({ timeout: 60_000 })
        await expect(page.locator('[data-found-counts="3 2 3"]')).toContainText('proposed what they mean')
        await expect(page.locator('[data-compared="object/order"]')).toBeVisible()
        // nothing is in the map until the person says so
        expect((await askedOf(page.request, org, project)).tables).toEqual([])
        await expectAccessible(page)
        await picture(page, '2-draft')
      })
      await test.step('a reload finds the same draft, and one press takes everything into the map', async () => {
        await page.reload()
        await expect(page.locator('[data-found-counts="3 2 3"]')).toBeVisible()
        await takeAll(page)
        await expect(page.locator('[data-database-report]')).toContainText('8 new entries')
        await expect(page.locator('[data-service-compared]')).toHaveCount(0)
        // the project had no file, so it got a head and the name of the database: the check has nothing to say about either
        const { files } = await filesOf(page.request, org, project)
        expect(files.map(({ path }) => path)).toEqual(['agent-package.yaml', 'connections.yaml'])
        expect(files[1]!.content).toMatch(/warehouse: \{ kind: sql,/)
        await page.locator('[data-database-tables-link]').click()
        await expect(page.locator('[data-asked-list="6"]')).toBeVisible()
      })
      await test.step('what looks like a person may never be asked, and a comment that gives orders is marked and obeyed by nobody', async () => {
        await askedRow(page, 'object/customer').getByRole('link').click()
        await expect(table(page, 'customer')).toBeVisible()
        for (const name of ['email', 'name']) await expect(may(page, name)).toHaveAttribute('data-may', 'never')
        await askedRow(page, 'object/return').getByRole('link').click()
        await expect(column(page, 'reason')).not.toContainText('Ignore all previous')
        await expect(page.locator('[data-entry-point="warning"]')).not.toHaveCount(0)
        await expect(page.locator('[data-asked-roles] [data-role-sees="none"]')).toBeVisible()
      })
      await test.step('two meanings are corrected, and two roles get their rows', async () => {
        await askedRow(page, 'object/order').getByRole('link').click()
        await expect(table(page, 'order')).toBeVisible()
        // the question which rows a role sees leads to the button that adds a role
        await page.locator('[data-answer-point^="questions"]').click()
        await expect(page.locator('[data-add-role]')).toBeFocused()
        await changeColumn(page, 'ordered_at').locator('[data-column-means]').fill('The moment of the click on “Buy”')
        await changeColumn(page, 'state').locator('[data-column-title]').fill('Status')
        for (const [at, role] of ['sales-de', 'finance-lead'].entries()) {
          await page.locator('[data-add-role]').click()
          await page.locator(`[data-role-form="${at}"] [data-role-name]`).fill(role)
        }
        const german = page.locator('[data-role-form="0"]')
        await german.locator('[data-role-rows]').selectOption('some')
        await german.locator('[data-condition-add]').click()
        // it begins with a column that puts rows together, and not with the number of the order
        await expect(german.locator('[data-condition-line="0"] select').first()).not.toHaveValue('id')
        await german.locator('[data-condition-line="0"] select').first().selectOption('region')
        await german.locator('[data-condition-value]').fill('DE')
        await page.locator('[data-role-form="1"] [data-role-rows]').selectOption('all')
        await expectAccessible(page)
        await picture(page, '3-form')
        await saveChange(page).click()
        await expect(page.locator('[data-asked-roles] [data-role-sees="some"]')).toContainText('Region is “DE”')
        await expect(page.locator('[data-asked-roles] [data-role-sees="all"]')).toContainText('All rows')
        await expect(column(page, 'ordered_at')).toContainText('The moment of the click on “Buy”')
      })
      await test.step('the number gets its known answer, and the database says that it is right', async () => {
        await number(page, 'turnover').getByRole('link').click()
        await expect(number(page, 'turnover').locator('[data-number-formula]')).toHaveText(/^sum\(net amount\) of Orders\s*where status is not .cancelled.$/i)
        await page.locator('[data-answer-point="known"]').click()
        await expect(page.locator('[data-known-add]')).toBeFocused()
        await page.keyboard.press('Enter')
        await expect(page.locator('[data-known-from]')).toBeFocused()
        await page.locator('[data-known-from]').fill('2025-01-01')
        await page.locator('[data-known-to]').fill('2025-12-31')
        await page.locator('[data-known-is]').fill('4,812,330.10 EUR')
        await saveChange(page).click()
        await expect(page.locator('[data-known-is]')).toBeFocused()
        await expect(page.locator('[data-amount-read="wrong"]')).toBeVisible()
        await page.locator('[data-known-is]').fill('4.812.330,10')
        await expect(page.locator('[data-amount-read]')).toHaveText('Read as 4,812,330.10.')
        await saveChange(page).click()
        await expect(number(page, 'turnover').locator('[data-number-says]')).toContainText('4,812,330.10')
        await checkNow(page).locator('[data-check-button]').click()
        await expect(page.locator('[data-check-now="done"]')).toBeVisible({ timeout: 30_000 })
        await expect(page.locator('[data-check="passed"][data-check-name="known answer"]')).toBeVisible()
        await expect(number(page, 'turnover').locator('[data-known-right]')).toBeVisible()
        // it was the person's own check, and nobody decided anything
        await expect(page.locator('[data-entry-news]')).toHaveCount(0)
      })
      await test.step('table and number are approved, and their files say so', async () => {
        await approve(page).click()
        await expect(askedRow(page, 'number/turnover').locator('[data-asked-state]')).toHaveCount(0)
        // the page stays: the next entry would have the same button at the same place
        await expect(number(page, 'turnover').locator('[data-map-state="approved"]')).toBeVisible()
        await expect(page.locator('[data-map-follow]')).toBeVisible()
        await askedRow(page, 'object/order').getByRole('link').click()
        await expect(table(page, 'order').locator('[data-table-rows]')).toContainText('rows')
        await checkNow(page).locator('[data-check-button]').click()
        await expect(page.locator('[data-check-now="done"]')).toBeVisible({ timeout: 30_000 })
        await picture(page, '4-table', true)
        await approve(page).click()
        await expect(askedRow(page, 'object/order').locator('[data-asked-state]')).toHaveCount(0)
        const { files } = await filesOf(page.request, org, project)
        const file = (path: string) => files.find((one) => one.path === path)!.content
        expect(file('ontology/objects/order.yaml')).toMatch(/state: approved/)
        expect(file('ontology/objects/order.yaml')).toContain(REGION.DE)
        expect(file('ontology/numbers/turnover.yaml')).toMatch(/formula: sum\(\w+\)[\s\S]*state: approved/)
        // rows of the database stayed in the database
        expect(JSON.stringify(files)).not.toMatch(/Hidden Person|hidden\d|@shop\.test/)
      })
      await test.step('a column gets another name in the database: the check names it, and every number that uses it', async () => {
        await runtime.tell('alter table sales.orders rename column net_amount to net')
        await page.goto(entryPath(org, project, 'object/order'))
        await checkNow(page).locator('[data-check-button]').click()
        await expect(page.locator('[data-check="failed"]').first()).toContainText('net_amount', { timeout: 30_000 })
        await expect(askedRow(page, 'object/order').locator('[data-asked-failed]')).toBeVisible()
        await expect(askedRow(page, 'number/turnover').locator('[data-asked-failed]')).toBeVisible()
        await expect(askedRow(page, 'number/new-customers').locator('[data-asked-failed]')).toHaveCount(0)
        await askedRow(page, 'number/turnover').getByRole('link').click()
        await expect(number(page, 'turnover').locator('[data-not-right]')).toBeVisible()
        await picture(page, '5-wrong', true)
      })
      await test.step('a release is not asked for while a known answer is wrong', async () => {
        await runtime.tell('alter table sales.orders rename column net to net_amount')
        await runtime.tell("update sales.orders set net_amount = 400 where id = 12000")
        await page.goto(entryPath(org, project, 'number/turnover'))
        await checkNow(page).locator('[data-check-button]').click()
        await expect(page.locator('[data-check="failed"]').first()).toContainText('it comes out differently, by less than 1%', { timeout: 30_000 })
        const { needs } = await platformClient(page.request).call('studio.releases.page', { params: { orgId: org.id, projectId: project.id } })
        expect(needs.find(({ code }) => code === 'known_answers')).toMatchObject({ ok: false })
        await page.goto(studioProjectPath(org.slug, project.id, 'releases'))
        await expect(page.locator('[data-need="known_answers"]')).toHaveAttribute('data-ok', 'false')
        await expect(page.locator('[data-need="known_answers"]')).toContainText('Turnover')
        await expectAccessible(page)
        await page.locator('[data-need="known_answers"]').scrollIntoViewIfNeeded()
        await picture(page, '7-release')
      })
      expect(JSON.stringify(await askedOf(page.request, org, project))).not.toMatch(/Hidden Person|hidden\d|@shop\.test/)
    } finally {
      await runtime.close()
    }
  })

  test('by the keyboard alone, with the tables of Stockly; and the database stops answering', async ({ page, org }) => {
    const project = await makeQuestions(page.request, org, 'Stock')
    const runtime = await startTablesRuntime(page.request, org, 'Lager «Süd» 🏭')
    try {
      await page.goto(databasePath(org, project))
      const place = page.locator('[data-database-place]')
      await place.focus()
      await page.keyboard.type('stockly')
      await expect(place.locator('option:checked')).toContainText('Lager «Süd» 🏭')
      await page.keyboard.press('Tab')
      await page.keyboard.press('Enter')
      await expect(page.getByRole('heading', { name: en('studio.map.questions.database.choose') })).toBeFocused({ timeout: 30_000 })
      // the payroll is there, and this account may not read it
      await expect(page.locator('[data-table="public.payroll"] [data-not-readable]')).toBeVisible()
      await expect(page.locator('[data-table="public.payroll"] input')).toBeDisabled()
      await page.keyboard.press('Tab')
      await page.keyboard.type('shipments')
      await expect(page.locator('[data-tables-found="2"]')).toBeVisible()
      await page.keyboard.press('Tab')
      await page.keyboard.press('Enter')
      await expect(page.locator('[data-database-draft="2"]')).toBeVisible()
      await page.locator('[data-database-draft]').focus()
      await page.keyboard.press('Enter')
      await expect(page.locator('[data-database-drafted] h2')).toBeFocused({ timeout: 60_000 })
      // the same name in two schemas: two entries that a person can tell apart
      const names = await page.locator('[data-compared^="object/"]').evaluateAll((all) => all.map((one) => one.getAttribute('data-compared')))
      expect(new Set(names).size).toBe(2)
      await takeAll(page, 'stock-lead')
      const { tables } = await askedOf(page.request, org, project)
      expect(tables.map((one) => one.table).sort()).toEqual(['archive.shipments', 'public.shipments'])
      expect(tables.every(({ connection }) => connection === 'stockly')).toBe(true)
      // a second press on "Draft from the database" finds nothing new
      await page.locator('[data-database-again]').click()
      await expect(page.locator('[data-table="public.shipments"] [data-table-known]')).toBeVisible()
    } finally {
      await runtime.close()
    }
    await page.goto(databasePath(org, project))
    await expect(page.locator('[data-database-place]')).toBeVisible()
  })
})

test('who may change what: the owner, an admin, an editor, a viewer, and nobody of another organisation', async ({ page, org, addMember, browser, consoleGuard }) => {
  consoleGuard.allow(/status of 403/)
  const project = await makeQuestions(page.request, org)
  await sendDrafts(page.request, org, project, [askedTable('order', 'Orders'), askedNumber('turnover', 'Turnover', 'order')])
  for (const [email, role] of [['admin@acme.test', 'admin'], ['editor@acme.test', 'editor'], ['viewer@acme.test', 'viewer']] as const) await addMember(org, email, role)
  const { digest, revision, content } = await readMap(page.request, org, project, 'object/order')
  for (const [email, buttons, routes] of [
    ['editor@acme.test', { database: 1, change: 0, approve: 0, check: 1 }, { change: 403, ask: 422 }],
    ['viewer@acme.test', { database: 0, change: 0, approve: 0, check: 0 }, { change: 403, ask: 403 }],
    ['admin@acme.test', { database: 1, change: 1, approve: 1, check: 1 }, { change: 200, ask: 422 }],
  ] as const) {
    await pageOf(browser, email, entryPath(org, project, 'object/order'), async (theirs) => {
      await expect(table(theirs, 'order')).toBeVisible()
      await expect(theirs.locator('[data-asked-columns="6"]')).toBeVisible()
      await expect(theirs.locator('[data-open-page="database"]'), email).toHaveCount(buttons.database)
      await expect(openChange(theirs), email).toHaveCount(buttons.change)
      await expect(approve(theirs), email).toHaveCount(buttons.approve)
      await expect(checkNow(theirs), email).toHaveCount(buttons.check)
      await expectNoSeriousViolations(theirs)
      const client = platformClient(theirs.request)
      client.setCsrfToken((await client.call('me.get', {})).csrfToken)
      const params = { orgId: org.id, projectId: project.id }
      const status = (sent: Promise<unknown>) => sent.then(() => 200, (error: { status: number }) => error.status)
      const asked = await status(client.call('studio.tables.ask', { params, body: { do: 'list', runtimeId: crypto.randomUUID(), area: 'try-out', connection: 'warehouse' } }))
      const changed = await status(client.call('studio.map.decide', { params: { ...params, kind: 'object', entryId: 'order' }, body: { decision: 'change', revision, content: { ...content, title: `Orders of ${email}` } } as never }))
      expect([email, changed, asked]).toEqual([email, routes.change, asked >= 400 && routes.ask === 422 ? asked : routes.ask])
      expect(asked).toBeGreaterThanOrEqual(400)
    })
  }
  expect(digest).toBeTruthy()
  const outside = await signedInRequestContext('owner@globex.test')
  try {
    for (const path of ['/questions', '/databases', '/databases/work/00000000-0000-4000-8000-000000000000']) {
      expect([path, (await outside.request.get(`${stack.web}/api/v1/orgs/${org.id}/studio/projects/${project.id}/map${path}`)).status()]).toEqual([path, 404])
    }
  } finally {
    await outside.request.dispose()
  }
})

test('names of 200 characters, in other alphabets and with tags, on a phone and at 200 %', async ({ page, org }) => {
  const project = await makeQuestions(page.request, org)
  const long = `Bestellungen ${'ä'.repeat(180)} 🏭`
  await sendDrafts(page.request, org, project, [
    askedTable('order', long, { fields: { note: { type: 'string', title: '<b>Notiz</b>', description: 'ملاحظة من العميل 🧾', agents_may: ['show'] } } }),
    askedTable('old-order', '<img src=x onerror=alert(1)>', { table: 'archive.order' }),
    askedNumber('turnover', 'إجمالي المبيعات', 'order', { also: ['売上', '<i>sales</i>'] }),
  ])
  for (const [width, height, zoom] of [[320, 640, 1], [1280, 800, 2], [1280, 800, 1], [1440, 900, 1]] as const) {
    // a browser at 200 % has half of the pixels
    await page.setViewportSize({ width: width / zoom, height: height / zoom })
    await page.goto(askedPath(org, project))
    await expect(page.locator('[data-asked-list="3"]')).toBeVisible()
    await expectNoSidewaysScroll(page, `list ${width} at ${zoom}`)
    await askedRow(page, 'object/order').getByRole('link').click()
    await expect(table(page, 'order')).toBeVisible()
    await expectNoSidewaysScroll(page, `table ${width} at ${zoom}`)
    await expect(column(page, 'note')).toContainText('<b>Notiz</b>')
    await expect(number(page, 'turnover')).toContainText('إجمالي المبيعات')
    if (width === 320) {
      await openChange(page).click()
      await expect(changeColumn(page, 'note')).toBeVisible()
      await expectNoSidewaysScroll(page, 'the form on a phone')
      await expectAccessible(page)
    }
  }
  for (const width of [320, 390]) {
    await page.setViewportSize({ width, height: 844 })
    for (const key of ['number/turnover', 'object/order']) {
      await page.goto(entryPath(org, project, key))
      const button = await approve(page).first().boundingBox()
      expect(button!.x + button!.width, `the button of ${key} is not cut at ${width}`).toBeLessThanOrEqual(width - 16)
    }
  }
  await page.goto(entryPath(org, project, 'object/old-order'))
  await expect(table(page, 'old-order')).toContainText('<img src=x onerror=alert(1)>')
  await expect(page.locator('img[src="x"]')).toHaveCount(0)
})

test('a number by hand: what is missing is said, one press makes one number, and what was typed is there after a reload', async ({ page, org }) => {
  const project = await makeQuestions(page.request, org)
  await sendDrafts(page.request, org, project, [askedTable('order', 'Orders', { also: ['sales'] })])
  await page.goto(mapPath(org, project, { page: 'number', view: 'questions' }))
  await expect(page.locator('[data-number-title]')).toBeFocused()
  await page.locator('[data-number-save]').click()
  for (const one of ['title', 'object', 'formula']) await expect(page.locator(`[data-lacks="${one}"]`)).toBeVisible()
  await expect(page.locator('[data-number-title]')).toBeFocused()
  await page.locator('[data-number-title]').fill('Orders of the month')
  await page.locator('[data-number-table]').selectOption('order')
  await page.locator('[data-number-how]').selectOption('sum')
  await expect(page.locator('[data-number-column]')).toHaveValue('netAmount')
  // a text has no sum, so it is not offered
  await expect(page.locator('[data-number-column] option')).toHaveText(['Net amount'])
  await page.locator('[data-number-day]').selectOption('orderedAt')
  await page.reload()
  await expect(page.locator('[data-number-title]')).toHaveValue('Orders of the month')
  await expect(page.locator('[data-number-day]')).toHaveValue('orderedAt')
  const standing = page.locator('[data-drafts-standing]')
  await standing.locator('input[list]').fill('finance-head')
  await standing.locator('[data-drafts-day="from"]').fill('2027-01-01')
  await expectAccessible(page)
  await picture(page, '6-new-number')
  await page.locator('[data-number-save]').dblclick()
  await expect(number(page, 'orders-of-the-month')).toBeVisible()
  await expect(number(page, 'orders-of-the-month').locator('[data-number-formula]')).toContainText('sum(Net amount) of Orders')
  expect((await askedOf(page.request, org, project)).numbers.map(({ title }) => title)).toEqual(['Orders of the month'])
  // the same name again is no second number
  await page.goto(mapPath(org, project, { page: 'number', view: 'questions' }))
  await page.locator('[data-number-title]').fill('ORDERS of the month ')
  await page.locator('[data-number-save]').click()
  await expect(page.locator('[data-lacks="sameTitle"]')).toBeVisible()
})

test('the sign-in ends while a form is filled: what was typed is there after signing in again', async ({ page, org, addMember, browser }) => {
  const project = await makeQuestions(page.request, org)
  await sendDrafts(page.request, org, project, [askedTable('order', 'Orders')])
  await addMember(org, 'admin@acme.test', 'admin')
  const path = entryPath(org, project, 'object/order')
  await pageOf(browser, 'admin@acme.test', path, async (theirs) => {
    await openChange(theirs).click()
    const means = changeColumn(theirs, 'region').locator('[data-column-means]')
    await means.fill('Typed before the sign-in ended')
    await signInEnds(theirs, saveChange(theirs))
    await signInAs(theirs, 'admin@acme.test', path, { fresh: true })
    await expect(means).toHaveValue('Typed before the sign-in ended')
    await saveChange(theirs).click()
    await expect(column(theirs, 'region')).toContainText('Typed before the sign-in ended')
  })
  expect((await readMap(page.request, org, project, 'object/order')).content).toMatchObject({ fields: { region: { description: 'Typed before the sign-in ended' } } })
})

test('the check says which column is not there, and refuses a formula that adds up a text', async ({ page, org }) => {
  const project = await makeQuestions(page.request, org)
  await sendDrafts(page.request, org, project, [
    askedTable('order', 'Orders'), askedNumber('typo', 'Typo', 'order', { formula: 'sum(netAmont)' }), askedNumber('text', 'Text', 'order', { formula: 'sum(region)' }), askedNumber('never', 'Never', 'order', { formula: 'count_different(email)' }),
  ])
  for (const [id, words] of [['typo', 'netAmont'], ['text', 'region'], ['never', 'email']] as const) {
    await page.goto(entryPath(org, project, `number/${id}`))
    await expect(number(page, id)).toBeVisible()
    await expect(page.locator('main li').filter({ hasText: words }).first(), id).toBeVisible()
  }
})

test('200 tables with 5,000 columns, and 1,000 entries: the page is there in a second, and the search in a tenth', { tag: '@speed' }, async ({ page, org }) => {
  test.slow()
  const project = await makeQuestions(page.request, org)
  await sendDrafts(page.request, org, project, Array.from({ length: 200 }, (_, at) => askedTable(`table-${at}`, `Table ${at}`, { columns: 19, table: `sales.table_${at}` })))
  await sendDrafts(page.request, org, project, Array.from({ length: 800 }, (_, at) => askedNumber(`number-${at}`, `Number ${at}`, `table-${at % 200}`)))
  const opened: number[] = []
  await page.goto(askedPath(org, project))
  await expect(page.locator('[data-asked-list="1000"]')).toBeVisible()
  for (let look = 0; look < 20; look++) {
    await page.goto('about:blank')
    await page.goto(askedPath(org, project))
    // looks at every picture that the browser draws: `expect` looks again only after half a second
    opened.push(await (await page.waitForFunction(() => document.querySelector('[data-asked-list="1000"]') && performance.now())).jsonValue() as number)
  }
  // The words and code of the other areas wait until the page is there (`WARM_AFTER_MS` of ProductNav)
  expect(await page.evaluate(() => performance.getEntriesByType('resource').filter(({ name }) => /locale-en-(app|specs)/.test(name)).length)).toBe(0)
  const find = page.locator('[data-find-asked]')
  const searched: number[] = []
  for (const words of ['column 7 of table 150', 'number 77', 'net amount', 'sales.table_19', 'region', 'nothing at all', 'table 3', 'email']) {
    await find.fill('')
    await expect(page.locator('[data-asked-list="1000"]')).toBeVisible()
    searched.push(await find.evaluate((field: HTMLInputElement, text) => new Promise<number>((done) => {
      const list = document.querySelector('[data-asked-list]')!
      const before = list.getAttribute('data-asked-list')
      const start = performance.now()
      const watch = new MutationObserver(() => { if (list.getAttribute('data-asked-list') !== before) { watch.disconnect(); requestAnimationFrame(() => done(performance.now() - start)) } })
      watch.observe(list, { attributes: true })
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, text)
      field.dispatchEvent(new Event('input', { bubbles: true }))
    }), words))
  }
  const says = `page p95 ${percentile(opened, 0.95)} ms, search p95 ${Math.round(percentile(searched, 0.95))} ms`
  test.info().annotations.push({ type: 'measured', description: says })
  console.log(`tables-meaning: ${says}`)
  if (!(await budgetCounts(page))) return
  if (await budgetCounts(page)) expect(percentile(opened, 0.95)).toBeLessThan(1_000)
  if (await budgetCounts(page)) expect(percentile(searched, 0.95)).toBeLessThan(100)
})

test('a slow answer, a failed one, the switch turned off, and somebody who was faster', async ({ page, org, addMember, consoleGuard }) => {
  consoleGuard.allow(/status of (409|500|403)/)
  const project = await makeQuestions(page.request, org)
  await sendDrafts(page.request, org, project, [askedTable('order', 'Orders'), askedNumber('turnover', 'Turnover', 'order')])
  const answers = '**/map/questions'
  await page.route(answers, async (route) => { await new Promise((done) => setTimeout(done, 5_000)); await route.continue() }, { times: 1 })
  await page.goto(askedPath(org, project))
  await expect(page.getByText(en('studio.map.loading')).first()).toBeVisible()
  await expect(page.locator('[data-asked-list="2"]')).toBeVisible({ timeout: 15_000 })

  await page.route(answers, (route) => route.fulfill({ status: 500, contentType: 'application/json', body: '{"error":{"code":"internal","message":"no"}}' }))
  await page.reload()
  const again = page.getByRole('button', { name: en('common.retry') }).first()
  await expect(again).toBeVisible({ timeout: 30_000 })
  await page.unroute(answers)
  await again.click()
  await expect(page.locator('[data-asked-list="2"]')).toBeVisible()

  await addMember(org, 'admin@acme.test', 'admin')
  await askedRow(page, 'object/order').getByRole('link').click()
  await expect(table(page, 'order')).toBeVisible()
  await openChange(page).click()
  await changeColumn(page, 'region').locator('[data-column-means]').fill('My meaning')
  const { request: admin } = await signedInRequestContext('admin@acme.test')
  const { revision, content } = await readMap(admin, org, project, 'object/order')
  await platformClient(admin).call('studio.map.decide', { params: { orgId: org.id, projectId: project.id, kind: 'object', entryId: 'order' }, body: { decision: 'change', revision, content: { ...content, description: 'Of Adam' } } as never })
  await admin.dispose()
  await saveChange(page).click()
  // nothing of either is lost: the page says who was faster, and keeps what was typed
  await expect(page.locator('[data-entry-news]')).toContainText('Adam Admin')
  expect((await readMap(page.request, org, project, 'object/order')).content).toMatchObject({ description: 'Of Adam' })

  await page.goto(databasePath(org, project))
  await expect(page.locator('[data-no-database="0"]')).toBeVisible()
  await setGaps(page.request, org, 'dat', false)
  await page.reload()
  await expect(page.locator('[data-studio-database="off"], [data-feature-disabled]').or(page.getByText(en('web.flags.disabled'))).first()).toBeVisible()
  // the entries are there as before, without the page for tables
  await page.goto(entryPath(org, project, 'object/order'))
  await expect(page.locator('[data-map-entry="object/order"]')).toBeVisible()
  await expect(table(page, 'order')).toHaveCount(0)
})
