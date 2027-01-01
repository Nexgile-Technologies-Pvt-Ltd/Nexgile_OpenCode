/**
 * A project of Studio that takes entries of the company map as copies and gives its own to it (CMP-5, docs/agents/from-company-map.md), on the local stack with a made-up ERP.
 *
 * - The whole way: what the map offers, a number with its table, a newer version with the tests that would say something else, and an entry that goes to the map and is approved there.
 * - Both changed the same place; somebody who only looks; somebody who may not ask the source; the platform says no, and an answer that is lost.
 * - Narrow pages, both themes, the keyboard alone, a personal space, and everything as before with the switch off.
 */
import { randomUUID } from 'node:crypto'
import type { Page } from '@playwright/test'
import { parse } from 'yaml'
import type { StudioProject } from '@nexgile/platform-client'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { asPerson, hasDecided, openEntry, readEntry, sendDrafts } from '../support/company-map.ts'
import { setCompanyMap } from '../support/company-map-ask.ts'
import { approved, type Erp } from '../support/company-map-changes.ts'
import { closeShop, setDatabases } from '../support/databases.ts'
import { inBothThemes, shot, WIDE } from '../support/databases-page.ts'
import { expect, signInAs, test, type TestOrg } from '../support/fixtures.ts'
import { layoutProblems } from '../support/layout.ts'
import { STAGING_DIR } from '../support/people.ts'
import { onPhone } from '../support/phone.ts'
import { budgetCounts, percentile, pressToShown } from '../support/perf.ts'
import { en } from '../support/session-checks.ts'
import { platformClient } from '../support/platform.ts'
import { giveRole, makeRole, rolesOn } from '../support/roles.ts'
import { ADMIN, changeInMap, dialog, DISCOUNT, line, looked, ofProject, said, salesDesk, save, take, TESTS, VIEWER, withMap, words } from './support/from-company-map.ts'
import { mapPath } from './support/map.ts'
import { projectPath, type TextFile } from './support/projects.ts'
import { changed, filesOf } from './support/releases.ts'
import { closeStudio, expectFocusInSight, expectNoSidewaysScroll, openStudio } from './support/studio.ts'

let erp: Erp | undefined
test.beforeEach(async ({ page, org, addMember }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  test.slow()
  await Promise.all([setDatabases(page.request, org, true), setCompanyMap(page, org, true), openStudio(page.request, org)])
  await page.setViewportSize(WIDE)
  await addMember(org, ADMIN, 'admin')
  erp = await withMap(page, org)
})
test.afterEach(async ({ page, org }) => {
  await page.unrouteAll({ behavior: 'ignoreErrors' })
  await page.goto('about:blank').catch(() => {})
  await signInAs(page, org.owner.email, '/unsubscribe')
  await Promise.all([setCompanyMap(page, org, false), setDatabases(page.request, org, false), closeStudio(page.request, org)])
  if (erp) await closeShop(erp.shop)
  erp = undefined
})

const openMap = async (page: Page, org: TestOrg, project: { id: string }, query: Parameters<typeof mapPath>[2] = {}) => {
  await page.goto(mapPath(org, project, query))
  await expect(line(page)).toBeVisible({ timeout: 60_000 })
}

const chosen = (page: Page, key: string) => dialog(page, 'choose-from-map').locator(`[data-choose="${key}"]`)
const newest = (page: Page) => line(page).locator('[data-map-newer]')
const fileOf = async (page: Page, org: TestOrg, project: { id: string }, path: string) => parse((await filesOf(page.request, org, project)).files.find((one) => one.path === path)!.content) as Record<string, any>
const TURNOVER_FILE = 'ontology/numbers/turnover.yaml'
/** The project has the turnover with its table, and two tests that ask for it. */
async function withCopies(page: Page, org: TestOrg) {
  const project = await salesDesk(page.request, org)
  await take(page.request, org, project, ['number/turnover'], { rowsFor: 'role:employee' })
  await save(page.request, org, project, TESTS)
  return project
}

test('the whole way: an offer, a number with its table, a newer version with its tests, and an entry that the map gets and approves', async ({ page, org, browser }) => {
  const project = await salesDesk(page.request, org)
  // the project connects the ERP, and the first view says that the map knows it
  await page.goto(projectPath(org, project))
  await expect(line(page)).toHaveAttribute('data-company-map', 'offers', { timeout: 60_000 })
  await expect(line(page)).toContainText('3 entries about ERP')
  await shot(page, 'offer')
  await line(page).locator('[data-map-later]').click()
  await expect(line(page)).toHaveCount(0)
  await openMap(page, org, project)
  await line(page).locator('[data-map-choose]').click()
  const choose = dialog(page, 'choose-from-map')
  await expect(choose.locator('[data-choose-entries="3"][data-ready]')).toBeVisible()
  await choose.locator('[data-choose-search]').fill('revenue')
  await expect(choose.locator('[data-choose-entry]')).toHaveCount(1)
  await chosen(page, 'number/turnover').check()
  await shot(page, 'choose')
  await choose.locator('[data-choose-look]').click()
  await looked(page)
  // what belongs to it stands there before anybody takes it
  const taking = dialog(page, 'take-from-map')
  await expect(taking.locator('[data-take-coming="new"] [data-take-entry="number/turnover"]')).toBeVisible()
  await expect(taking.locator('[data-take-coming="along"] [data-take-entry="object/invoice"]')).toBeVisible()
  await taking.locator('[data-rows-for]').selectOption('role:employee')
  await expect(taking.locator('[data-effect="findings"]').getByText('no role sees a row')).toHaveCount(0)
  await looked(page)
  await shot(page, 'take')
  await taking.locator('[data-take-from-map]').click()
  await expect(said(page)).toHaveText(words('taken_other', { number: '2' }), { timeout: 30_000 })
  await expect(line(page)).toHaveAttribute('data-company-map', 'same')
  await expect(line(page)).toContainText('1 table and 1 number from the company map. The project has a copy of version 3.')
  // the list beside it is the one of now, without a new load
  await expect(page.locator('[data-map-row]')).toHaveCount(2)
  expect(await fileOf(page, org, project, TURNOVER_FILE)).toMatchObject({ formula: 'sum(amount)', state: 'draft', company_map: expect.stringMatching(/^\d{4}-.*Z$/) })
  expect((await fileOf(page, org, project, 'ontology/objects/invoice.yaml')).questions).toMatchObject({ connection: 'erp', rows: [{ who: 'role:employee', all: true }] })
  await shot(page, 'taken')

  await save(page.request, org, project, [...TESTS, DISCOUNT])
  await changeInMap(page, org, 'number/turnover', { where: 'amount >= 0' })
  await openMap(page, org, project, { entry: { kind: 'number', id: 'turnover' } })
  await expect(line(page)).toContainText('Version 4 is there: 1 number changed. 2 tests of the project would give another result.', { timeout: 30_000 })
  await expect(line(page)).toContainText('Changed: “Turnover”. The project has a copy of version 3.')
  const entry = page.locator('[data-from-company-map]')
  await expect(entry).toHaveAttribute('data-from-company-map', 'newer')
  await expect(page.getByText('company_map')).toHaveCount(0)
  await shot(page, 'newer')
  await line(page).locator('[data-map-difference]').click()
  await looked(page)
  await expect(taking).toContainText('amount >= 0')
  await expect(taking).toContainText('Turnover: 60 before, 100 after')
  await shot(page, 'difference')
  await page.keyboard.press('Escape')
  await expect(taking).toHaveCount(0)

  // the same on the map, beside who uses it
  await page.goto(`/o/${org.slug}/map/versions`)
  const card = page.locator(`[data-map-project="${project.id}"]`)
  await expect(card.locator('[data-copy-of="3"]')).toHaveText('copy of version 3', { timeout: 60_000 })
  await expect(card.locator('[data-project-says]')).toHaveText('Version 4 is there: 1 number changed. 2 tests of the project would give another result.')
  await inBothThemes(page)
  await shot(page, 'versions')
  await card.locator('[data-give-own="number/discount"]').click()
  const giving = dialog(page, 'give-to-map')
  await expect(giving.locator('[data-given-entry="number/discount"]')).toHaveAttribute('data-given-becomes', 'new')
  await giving.locator('[data-give-note]').fill('Every department asks for it.')
  await shot(page, 'give')
  await giving.locator('[data-give-to-map]').click()
  await expect(card.locator('[data-map-said]')).toHaveText(words('gave_one', { number: '1' }))
  // one press takes the newer version: nobody has to say anything
  await card.locator('[data-map-newer]').click()
  await expect(card.locator('[data-map-said]')).toHaveText(words('taken_one', { number: '1' }), { timeout: 30_000 })
  await expect(card.locator('[data-copy-of="4"]')).toBeVisible()
  await expect(card).not.toHaveAttribute('data-behind')
  expect(await fileOf(page, org, project, TURNOVER_FILE)).toMatchObject({ where: 'amount >= 0' })

  // whoever gave it wrote it, and somebody else approves it in the map
  const mine = await readEntry(page, org, 'number/discount')
  expect([mine.state, mine.counts, mine.may.approve, mine.blocks.includes('own_work')]).toEqual(['draft', false, true, mine.blocks.includes('own_work')])
  await asPerson(browser, org, ADMIN, async (hers) => {
    await openEntry(hers, org, 'number/discount')
    await expect(hers.locator('[data-given-from]')).toHaveText('Project “Sales desk” in Studio')
    await shot(hers, 'entry')
    await hers.locator('[data-decide="approve"]').click()
    await hasDecided(hers)
  })
  await openMap(page, org, project)
  // now the map has one with its name: it is beside ours, and nobody has made ours a copy of it
  expect((await ofProject(page.request, org, project)).own).toEqual([{ kind: 'number', id: 'discount', title: 'Discount', inMap: true }])
})

test('both changed the same place: nothing is taken before a person says for each place which text stays', async ({ page, org }) => {
  const project = await withCopies(page, org)
  const edit = (files: readonly TextFile[]) => changed(changed(files, TURNOVER_FILE, 'sum(amount)', 'sum(amount) * 2'), TURNOVER_FILE, 'What we have billed in a time.', 'Ours.')
  const { version } = await filesOf(page.request, org, project)
  const now = edit((await filesOf(page.request, org, project)).files).find(({ path }) => path === TURNOVER_FILE)!
  expect(await save(page.request, org, project, [now])).toBe(version + 1)
  await changeInMap(page, org, 'number/turnover', { formula: 'sum(amount) * 3', description: 'Theirs.', also: ['revenue', 'sales'] })
  await openMap(page, org, project)
  await expect(newest(page)).toBeVisible({ timeout: 30_000 })
  await expect(line(page).locator('[data-map-difference][data-ready]')).toBeVisible({ timeout: 30_000 })
  // the press that takes at once opens the look here, because a person has to decide
  await newest(page).click()
  await looked(page)
  const taking = dialog(page, 'take-from-map')
  await expect(taking.locator('[data-both-place]')).toHaveCount(2)
  await taking.locator('[data-take-from-map]').click()
  await expect(taking.locator('[data-both-missing]')).toBeVisible()
  expect((await filesOf(page.request, org, project)).version).toBe(version + 1)
  await expectNoSeriousViolations(page)
  await shot(page, 'both')
  await taking.locator('[data-both-place="formula"] [data-both-take="map"]').check()
  await taking.locator('[data-both-place="description"] [data-both-take="here"]').check()
  await looked(page)
  await expect(taking.locator('[data-both-missing]')).toHaveCount(0)
  await taking.locator('[data-take-from-map]').click()
  await expect(said(page)).toBeVisible({ timeout: 30_000 })
  // what the map changed elsewhere holds too
  expect(await fileOf(page, org, project, TURNOVER_FILE)).toMatchObject({ formula: 'sum(amount) * 3', description: 'Ours.', also: ['revenue', 'sales'], state: 'draft' })
  expect((await filesOf(page.request, org, project)).version).toBe(version + 2)
})

test('who may not ask the source reads that and nothing that the map says; who only looks sees the difference, and no way to take or to give', async ({ page, org, addMember, browser }) => {
  const project = await withCopies(page, org)
  await save(page.request, org, project, [DISCOUNT])
  const victor = await addMember(org, VIEWER, 'viewer')
  await changeInMap(page, org, 'number/turnover', { where: 'amount >= 0' })
  const nothingToPress = async (his: Page) => { for (const way of ['[data-map-newer]', '[data-map-choose]', '[data-map-give]', '[data-entry-give]']) await expect(his.locator(way), way).toHaveCount(0) }
  await asPerson(browser, org, VIEWER, async (his) => {
    await openMap(his, org, project, { entry: { kind: 'number', id: 'turnover' } })
    const entry = his.locator('[data-from-company-map]')
    await expect(entry).toHaveAttribute('data-from-company-map', 'closed', { timeout: 30_000 })
    await expect(entry).toContainText('You may not ask its source there.')
    await expect(line(his)).toHaveAttribute('data-company-map', 'same')
    await nothingToPress(his)
    // the map says nothing of a version whose entries he may not see, so nothing of the project either
    await his.goto(`/o/${org.slug}/map/versions`)
    await expect(his.locator('main')).toContainText(en('companyMap.versions.none'), { timeout: 60_000 })
    await expect(his.locator('[data-map-project]')).toHaveCount(0)
    await nothingToPress(his)
    // from now on he may ask the ERP, and still changes nothing
    await rolesOn(org)
    const client = platformClient(page.request)
    await giveRole(client, org, (await makeRole(client, org, { name: 'Asks the sources', rights: ['data.ask'] })).id, [victor])
    await openMap(his, org, project, { entry: { kind: 'number', id: 'turnover' } })
    await expect(line(his).locator('[data-map-difference][data-ready]')).toBeVisible({ timeout: 30_000 })
    await nothingToPress(his)
    await line(his).locator('[data-map-difference]').click()
    await looked(his)
    const taking = dialog(his, 'take-from-map')
    await expect(taking).toContainText('amount >= 0')
    await expect(taking.locator('[data-take-from-map]')).toHaveCount(0)
    await expectNoSeriousViolations(his)
    await shot(his, 'looks')
  })
})

test('the platform says no, an answer is lost, and somebody was faster: nothing is taken twice, and the page says what is so now', async ({ page, org, consoleGuard }) => {
  consoleGuard.allow(/status of (409|503)|ERR_FAILED|Failed to fetch/)
  const project = await withCopies(page, org)
  await changeInMap(page, org, 'number/turnover', { where: 'amount >= 0' })
  const { version } = await filesOf(page.request, org, project)
  await page.route('**/company-map/effect', (route) => route.fulfill({ status: 503, json: { error: { code: 'unavailable', message: 'Made up.', requestId: 'r1' } } }))
  await openMap(page, org, project)
  await expect(newest(page)).toBeVisible({ timeout: 30_000 })
  // without the look nobody takes anything by one press
  await newest(page).click()
  const taking = dialog(page, 'take-from-map')
  await expect(taking.locator('[data-take-from-map]')).toBeDisabled()
  await expect(taking.getByRole('button', { name: en('common.retry') })).toBeVisible({ timeout: 30_000 })
  await shot(page, 'failed')
  await page.unroute('**/company-map/effect')
  await taking.getByRole('button', { name: en('common.retry') }).click()
  await looked(page)
  // it is written, and the answer does not come back
  let sent = 0
  await page.route('**/company-map/take', async (route) => { sent++; if (sent === 1) { await route.fetch(); await route.abort() } else await route.continue() })
  await taking.locator('[data-take-from-map]').click()
  await expect.poll(async () => (await filesOf(page.request, org, project)).version).toBe(version + 1)
  // either the page asks again by itself, or it says that it does not know and the person presses again
  await expect(said(page).or(taking.getByRole('alert'))).toBeVisible({ timeout: 30_000 })
  if (await said(page).count() === 0) await taking.locator('[data-take-from-map]').click()
  await expect(said(page)).toBeVisible({ timeout: 30_000 })
  expect((await filesOf(page.request, org, project)).version).toBe(version + 1)
  await expect(line(page)).toHaveAttribute('data-company-map', 'same')

  // another text is approved while the difference is open
  await changeInMap(page, org, 'number/turnover', { where: 'amount >= 10' })
  await openMap(page, org, project)
  await line(page).locator('[data-map-difference]').click()
  await looked(page)
  await changeInMap(page, org, 'number/turnover', { where: 'amount >= 20' })
  await taking.locator('[data-take-from-map]').click()
  await expect(taking).toContainText(words('refused.newerMap'), { timeout: 30_000 })
  await expect(taking).toContainText('amount >= 20')
  expect((await filesOf(page.request, org, project)).version).toBe(version + 1)
  await looked(page)
  await taking.locator('[data-take-from-map]').click()
  await expect(said(page)).toBeVisible({ timeout: 30_000 })
  expect(await fileOf(page, org, project, TURNOVER_FILE)).toMatchObject({ where: 'amount >= 20' })
})

/** The project behind the map, with something to take and something to give. */
async function withAllOfIt(page: Page, org: TestOrg) {
  const project = await withCopies(page, org)
  await save(page.request, org, project, [DISCOUNT, { path: 'ontology/numbers/bonus.yaml', content: DISCOUNT.content.replace('id: discount', 'id: bonus').replace('title: Discount', 'title: Bonus') }])
  await changeInMap(page, org, 'number/turnover', { where: 'amount >= 0' })
  return project
}

test('a phone, a narrow window and 200 %: nothing reaches past the edge, and a thumb hits each button', async ({ page, org, browser }) => {
  const project = await withAllOfIt(page, org)
  const look = async (his: Page, at: string, isPhone: boolean) => {
    const fits = async (what: string) => {
      await expectNoSidewaysScroll(his, `${what} at ${at}`)
      expect(await layoutProblems(his), `${what} at ${at}`).toEqual([])
      if (!isPhone) return
      const { wide, small } = await onPhone(his)
      // behind a dialog stands nothing to press; beside the line stand parts of Studio that are not of this map
      const ours = await his.getByRole('dialog').count() > 0 ? small : small.filter((one) => /\[data-(map-(difference|newer|choose|give|later)|entry-(give|difference|in-map)|give-o)/.test(one))
      expect({ wide, small: ours }, `${what} at ${at}`).toEqual({ wide: [], small: [] })
    }
    await openMap(his, org, project)
    await expect(line(his).locator('[data-map-difference][data-ready]')).toBeVisible({ timeout: 30_000 })
    await fits('the line')
    await shot(his, `line-${at}`, false)
    await line(his).locator('[data-map-difference]').click()
    await looked(his)
    await fits('the difference')
    await shot(his, `difference-${at}`, false)
    await his.keyboard.press('Escape')
    await expect(dialog(his, 'take-from-map')).toHaveCount(0)
    await line(his).locator('[data-map-choose]').click()
    await expect(dialog(his, 'choose-from-map').locator('[data-ready]')).toBeVisible()
    await fits('the choice')
    await shot(his, `choice-${at}`, false)
    await his.keyboard.press('Escape')
    await line(his).locator('[data-map-give]').click()
    const give = dialog(his, 'choose-for-map')
    await give.locator('[data-give="number/bonus"]').check()
    await fits('what to give')
    await give.locator('[data-give-look]').click()
    await expect(dialog(his, 'give-to-map').locator('[data-give-effect][data-ready]')).toBeVisible()
    await fits('what the map gets')
    await shot(his, `give-${at}`, false)
    await his.keyboard.press('Escape')
    await openMap(his, org, project, { entry: { kind: 'number', id: 'turnover' } })
    await his.locator('[data-from-company-map]').scrollIntoViewIfNeeded()
    await fits('the entry')
    await his.goto(`/o/${org.slug}/map/versions`)
    await expect(his.locator('[data-map-project] [data-map-difference][data-ready]')).toBeVisible({ timeout: 60_000 })
    await his.locator('[data-map-project]').scrollIntoViewIfNeeded()
    await fits('the map')
    await shot(his, `versions-${at}`, false)
  }
  const isFirefox = test.info().project.name === 'firefox'
  for (const width of [390, 360]) {
    const context = await browser.newContext({ viewport: { width, height: 780 }, hasTouch: true, ...(!isFirefox && { isMobile: true }), baseURL: new URL(page.url()).origin })
    try {
      const his = await context.newPage()
      await signInAs(his, 'owner@acme.test')
      await look(his, String(width), true)
    } finally { await context.close() }
  }
  for (const [width, height] of [[1280, 800], [720, 450]] as const) {
    await page.setViewportSize({ width, height })
    await look(page, String(width), false)
  }
})

test('both themes, and everything with the keyboard alone', async ({ page, org }) => {
  const project = await withAllOfIt(page, org)
  await page.setViewportSize(WIDE)
  await openMap(page, org, project)
  await inBothThemes(page)
  await line(page).locator('[data-map-difference]').click()
  await looked(page)
  await inBothThemes(page)
  await page.keyboard.press('Escape')
  // the focus is where it was, and the next press takes it
  await expect(line(page).locator('[data-map-difference]')).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(newest(page)).toBeFocused()
  await expectFocusInSight(page)
  await page.keyboard.press('Enter')
  await expect(said(page)).toBeVisible({ timeout: 30_000 })
  await expect(line(page)).toHaveAttribute('data-company-map', 'same')
  // choosing and taking without a mouse
  for (let n = 0; n < 40 && !(await line(page).locator('[data-map-choose]').evaluate((one) => one === document.activeElement)); n++) await page.keyboard.press('Tab')
  await page.keyboard.press('Enter')
  await expect(dialog(page, 'choose-from-map').locator('[data-choose-search]')).toBeFocused()
  await page.keyboard.type('customer')
  await expect(dialog(page, 'choose-from-map').locator('[data-choose-entry]')).toHaveCount(2)
  for (let n = 0; n < 6 && !(await chosen(page, 'object/customer').evaluate((one) => one === document.activeElement)); n++) await page.keyboard.press('Tab')
  await page.keyboard.press('Space')
  await expect(chosen(page, 'object/customer')).toBeChecked()
  await page.keyboard.press('Enter')
  await looked(page)
  for (let n = 0; n < 8 && !(await dialog(page, 'take-from-map').locator('[data-take-from-map]').evaluate((one) => one === document.activeElement)); n++) await page.keyboard.press('Tab')
  await page.keyboard.press('Enter')
  await expect(said(page)).toBeVisible({ timeout: 30_000 })
  await expect(line(page)).toContainText('2 tables and 1 number from the company map.')
})

/** Two hundred characters with everything that a name can have. */
const ODD = `${'Umsätze für “Größe” <b>fett</b> & 😀 شركة '.repeat(5)}`.slice(0, 199).trimEnd() + '…'

test('odd names, an own entry with the same name, a link to nothing, and an entry that the map took out', async ({ page, org }) => {
  const word = { id: 'bill', title: ODD, description: `${ODD} is what we ask for.`, also: ['<i>Rechnung</i>'], source: { kind: 'person', ref: 'someone' }, valid: { from: '2026-12-01', until: null }, owner: 'role:finance-lead' }
  const link = { id: 'invoice-customer', title: 'Invoice to customer', description: 'Who gets the bill.', from: { object: 'invoice', fields: ['customer'] }, to: { object: 'customer', fields: ['number'] }, many: 'from', source: { kind: 'person', ref: 'someone' }, valid: { from: '2026-12-01', until: null }, owner: 'role:finance-lead' }
  await approved(page, org, [['word', word as never], ['link', link as never]])
  // the same id with another meaning, made by the project itself
  const own = { ...DISCOUNT, path: TURNOVER_FILE, content: DISCOUNT.content.replace('id: discount', 'id: turnover').replace('title: Discount', 'title: Turnover of staff') }
  const project = await salesDesk(page.request, org, [own], `Desk ${ODD}`.slice(0, 100))
  await openMap(page, org, project, { entry: { kind: 'number', id: 'turnover' } })
  await expect(page.locator('[data-from-company-map]')).toHaveAttribute('data-from-company-map', 'beside')
  await line(page).locator('[data-map-choose]').click()
  await expect(dialog(page, 'choose-from-map').locator('[data-ready]')).toBeVisible()
  // the list begins with the source that the project connects, and a word has none
  await dialog(page, 'choose-from-map').locator('[data-choose-source]').selectOption('')
  await expect(dialog(page, 'choose-from-map').getByText(ODD, { exact: true })).toBeVisible()
  await expect(dialog(page, 'choose-from-map').locator('b, i')).toHaveCount(0)
  for (const key of ['word/bill', 'link/invoice-customer']) await chosen(page, key).check()
  await shot(page, 'odd')
  expect(await layoutProblems(page)).toEqual([])
  await dialog(page, 'choose-from-map').locator('[data-choose-look]').click()
  await looked(page)
  const taking = dialog(page, 'take-from-map')
  // a link brings both of its ends, which the project does not have
  for (const end of ['object/invoice', 'object/customer']) await expect(taking.locator(`[data-take-coming="along"] [data-take-entry="${end}"]`)).toBeVisible()
  expect(await layoutProblems(page)).toEqual([])
  await taking.locator('[data-take-from-map]').dblclick()
  await expect(said(page)).toHaveText(words('taken_other', { number: '4' }), { timeout: 30_000 })
  const { version } = await filesOf(page.request, org, project)
  expect(version).toBe(2)
  // a reload in the middle and another tab show the same
  const tab = await page.context().newPage()
  await openMap(tab, org, project)
  await expect(line(tab)).toContainText('2 tables, 1 link, and 1 word from the company map.')
  await tab.close()

  // ours stays until somebody says for each place which text it is
  await openMap(page, org, project, { entry: { kind: 'number', id: 'turnover' } })
  await page.locator('[data-entry-difference]').click()
  await looked(page)
  const whole = taking.locator('[data-both-place=""]')
  await expect(taking).toContainText(words('both.aboutOwn_one', { number: '1' }))
  for (const text of ['Turnover of staff', 'sum(amount) * 0.02', 'What we have billed in a time.']) await expect(whole).toContainText(text)
  await expect(whole).not.toContainText('Not there')
  await shot(page, 'own')
  // what is different stands there with each of the two choices
  for (const take of ['here', 'map']) {
    await whole.locator(`[data-both-take="${take}"]`).check()
    await looked(page)
    await expect(whole).toContainText('Turnover of staff')
  }
  await taking.locator('[data-take-from-map]').click()
  await expect(said(page)).toBeVisible({ timeout: 30_000 })
  expect(await fileOf(page, org, project, TURNOVER_FILE)).toMatchObject({ title: 'Turnover', formula: 'sum(amount)', company_map: expect.any(String) })

  // the map takes the word out: the project goes on with its copy, and says so
  await platformClient(page.request).call('companyMap.decide', { params: { orgId: org.id, kind: 'word', entryId: 'bill' }, body: { decision: 'take_out', revision: (await readEntry(page, org, 'word/bill')).revision } })
  await openMap(page, org, project, { entry: { kind: 'word', id: 'bill' } })
  await expect(line(page).locator('[data-map-gone="1"]')).toContainText(ODD)
  await expect(page.locator('[data-from-company-map]')).toHaveAttribute('data-from-company-map', 'gone')
  expect(await layoutProblems(page)).toEqual([])
  await shot(page, 'gone')
  expect((await filesOf(page.request, org, project)).files.some(({ content }) => content.includes('Umsätze für'))).toBe(true)
})

test('slow answers, and a sign-in that ends: the page says that it waits, and what was typed is still there', async ({ page, org, consoleGuard }) => {
  consoleGuard.allow(/status of 401/)
  const project = await salesDesk(page.request, org)
  await take(page.request, org, project, ['number/turnover'], { rowsFor: 'role:employee' })
  await save(page.request, org, project, [DISCOUNT])
  await page.route('**/company-map/**', async (route) => { await new Promise((wait) => setTimeout(wait, 4_000)); await route.continue().catch(() => {}) })
  await openMap(page, org, project)
  await line(page).locator('[data-map-choose]').click()
  await expect(dialog(page, 'choose-from-map').getByText(words('choose.reading'))).toBeVisible()
  await expect(dialog(page, 'choose-from-map').locator('[data-ready]')).toBeVisible({ timeout: 30_000 })
  await page.keyboard.press('Escape')
  await page.unroute('**/company-map/**')
  await page.locator('[data-map-give]').click()
  await dialog(page, 'choose-for-map').locator('[data-give="number/discount"]').check()
  await dialog(page, 'choose-for-map').locator('[data-give-look]').click()
  const giving = dialog(page, 'give-to-map')
  await giving.locator('[data-give-note]').fill('Every department asks for it.')
  await expect(giving.locator('[data-give-effect][data-ready]')).toBeVisible()
  // the sign-in ends while the form is filled in
  await page.context().clearCookies()
  await giving.locator('[data-give-to-map]').click()
  await expect(page.locator('input[type="email"]')).toBeVisible({ timeout: 20_000 })
  await signInAs(page, org.owner.email, mapPath(org, project, { entry: { kind: 'number', id: 'discount' } }))
  expect((await ofProject(page.request, org, project)).own).toMatchObject([{ id: 'discount', inMap: false }])
  await page.locator('[data-entry-give]').click({ timeout: 60_000 })
  await expect(giving.locator('[data-give-effect][data-ready]')).toBeVisible()
  await expect(giving.locator('[data-give-note]')).toHaveValue('Every department asks for it.')
  await giving.locator('[data-give-to-map]').click()
  await expect(said(page)).toHaveText(words('gave_one', { number: '1' }), { timeout: 30_000 })
  expect((await readEntry(page, org, 'number/discount')).state).toBe('draft')
})

test('in a personal space the one person takes and gives alone, and no word is about an organisation', async ({ org, browser }) => {
  const MIA = 'member@acme.test'
  const context = await browser.newContext({ viewport: WIDE })
  try {
    const mia = await context.newPage()
    await signInAs(mia, MIA, '/account')
    const client = platformClient(mia.request)
    const { org: personal } = await client.call('me.personalSpace.create', {})
    const space: TestOrg = { ...org, id: personal.id, slug: personal.slug, name: personal.name, owner: { ...org.owner, email: MIA } }
    await Promise.all([setDatabases(mia.request, space, true), setCompanyMap(mia, space, true), openStudio(mia.request, space)])
    // an entry stays there for ever, so each run has its own
    const id = `bill-${randomUUID().slice(0, 8)}`
    let project: { id: string } | undefined
    try {
      const word = { id, title: 'Bill', description: 'What we ask for.', source: { kind: 'person', ref: 'someone' }, valid: { from: '2026-12-01', until: null }, owner: 'role:finance-lead' }
      await approved(mia, space, [['word', word as never]], MIA)
      project = await salesDesk(mia.request, space, [], `Desk ${id}`)
      const noOrganisation = async (what: string) => expect(await mia.locator('body').innerText(), what).not.toMatch(/organisation|\bowners?\b|\badmins?\b|administrator|colleague|\bteam\b/i)
      await openMap(mia, space, project as StudioProject)
      await line(mia).locator('[data-map-choose]').click()
      await chosen(mia, `word/${id}`).check()
      await noOrganisation('the choice')
      await dialog(mia, 'choose-from-map').locator('[data-choose-look]').click()
      await looked(mia)
      await noOrganisation('the look')
      await dialog(mia, 'take-from-map').locator('[data-take-from-map]').click()
      await expect(said(mia)).toHaveText(words('taken_one', { number: '1' }), { timeout: 30_000 })
      await changeInMap(mia, space, `word/${id}`, { description: 'What they pay.' }, MIA)
      await mia.goto(`/o/${space.slug}/map/versions`)
      const card = mia.locator(`[data-map-project="${project.id}"]`)
      await card.locator('[data-map-newer]').click({ timeout: 60_000 })
      await expect(card.locator('[data-map-said]')).toHaveText(words('taken_one', { number: '1' }), { timeout: 30_000 })
      // what the project says in another way goes back, and the same person decides it there
      const path = (await filesOf(mia.request, space, project as StudioProject)).files.find(({ content }) => content.includes(id))!.path
      const files = changed((await filesOf(mia.request, space, project as StudioProject)).files, path, 'What they pay.', 'What they owe.')
      await save(mia.request, space, project, files.filter((one) => one.path === path))
      await openMap(mia, space, project as StudioProject, { entry: { kind: 'word', id } })
      await mia.locator('[data-entry-give]').click()
      const giving = dialog(mia, 'give-to-map')
      await expect(giving.locator('[data-given-becomes="beside"]')).toBeVisible()
      await noOrganisation('what the map gets')
      await giving.locator('[data-give-to-map]').click()
      await expect(said(mia)).toHaveText(words('gave_one', { number: '1' }), { timeout: 30_000 })
      expect((await readEntry(mia, space, `word/${id}`)).proposals).toHaveLength(1)
    } finally {
      const { revision } = await readEntry(mia, space, `word/${id}`)
      await client.call('companyMap.decide', { params: { orgId: space.id, kind: 'word', entryId: id }, body: { decision: 'take_out', revision } })
      if (project) await client.call('studio.projects.delete', { params: { orgId: space.id, projectId: project.id } } as never)
      await Promise.all([setCompanyMap(mia, space, false), setDatabases(mia.request, space, false), closeStudio(mia.request, space)])
    }
  } finally { await context.close() }
})

test('@speed with 1,000 entries somebody chooses, sees what is newer and looks at the difference within a second', async ({ page, browser, org }) => {
  test.setTimeout(300_000)
  const source = { kind: 'person', ref: 'someone' }
  await asPerson(browser, org, ADMIN, async (hers) => { await sendDrafts(hers, org, Array.from({ length: 1_000 }, (_, n) => ({ kind: 'word', content: { id: `word-${n}`, title: `Word ${n}`, description: 'A word of the shop.', source } }))) })
  const client = platformClient(page.request), params = { orgId: org.id }
  const entries = []
  for (let after: string | null | undefined; after !== null;) {
    const found = await client.call('companyMap.list', { params, query: { limit: 100, state: 'draft', ...(after !== undefined && { after }) } as never })
    entries.push(...found.entries.map(({ kind, id, digest, revision }) => ({ kind, id, seen: digest!, revision })))
    after = found.next
  }
  expect(entries).toHaveLength(1_000)
  for (let at = 0; at < entries.length; at += 50) await client.call('companyMap.decideMany', { params, body: { decision: 'approve', entries: entries.slice(at, at + 50) } })
  const project = await salesDesk(page.request, org)
  await take(page.request, org, project, entries.map(({ id }) => `word/${id}`))
  await changeInMap(page, org, 'word/word-7', { description: 'Another word of the shop.' })

  const times: Record<'choose' | 'page' | 'difference' | 'map', number[]> = { choose: [], page: [], difference: [], map: [] }
  const ready = (shown: string) => page.evaluate(async (wanted) => {
    while (!document.querySelector(wanted)) await new Promise(requestAnimationFrame)
    return Math.round(performance.now())
  }, shown)
  for (let n = 0; n < 20; n += 1) {
    await page.goto('about:blank')
    await page.goto(mapPath(org, project), { waitUntil: 'commit' })
    times.page.push(await ready('[data-company-map="newer"]'))
    await expect(line(page).locator('[data-map-difference][data-ready]')).toBeVisible({ timeout: 30_000 })
    times.choose.push(await pressToShown(page, '[data-map-choose]', '[data-choose-entries][data-ready]'))
    await page.keyboard.press('Escape')
    times.difference.push(await pressToShown(page, '[data-map-difference]', '[data-settings-dialog="take-from-map"] [data-map-effect][data-ready]'))
    await page.goto('about:blank')
    await page.goto(`/o/${org.slug}/map/versions`, { waitUntil: 'commit' })
    times.map.push(await ready('[data-map-project] [data-project-says]'))
  }
  const p95 = Object.entries(times).map(([what, all]) => [what, percentile(all, 0.95)] as const)
  console.log(`[company map] 1,000 copies in a project: p95 in ms of 20 ${p95.map(([what, time]) => `${what} ${time}`).join(', ')}`)
  for (const [what, time] of p95) test.info().annotations.push({ type: `p95 in ms: ${what}`, description: String(time) })
  // all of it is found, and a long list stays one that somebody can use
  await openMap(page, org, project)
  await line(page).locator('[data-map-choose]').click()
  await dialog(page, 'choose-from-map').locator('[data-choose-search]').fill('Word 990')
  await expect(dialog(page, 'choose-from-map').locator('[data-choose-entries="1"]')).toBeVisible()
  if (await budgetCounts(page)) for (const [what, time] of p95) expect(time, what).toBeLessThan(1_000)
})

test('with the switch off the same project is as before, on each page', async ({ page, org }) => {
  const project = await withCopies(page, org)
  await changeInMap(page, org, 'number/turnover', { where: 'amount >= 0' })
  await setCompanyMap(page, org, false)
  const asked: string[] = []
  page.on('request', (request) => { if (/\/company-map(\/|$|\?)/.test(new URL(request.url()).pathname)) asked.push(request.url()) })
  await page.goto(mapPath(org, project, { entry: { kind: 'number', id: 'turnover' } }))
  await expect(page.getByRole('heading', { name: 'Turnover' })).toBeVisible({ timeout: 60_000 })
  await expect(page.locator('[data-company-map], [data-from-company-map]')).toHaveCount(0)
  await expect(page.getByText('company_map')).toHaveCount(0)
  await page.goto(projectPath(org, project))
  await expect(page.getByRole('heading', { name: 'Sales desk' })).toBeVisible({ timeout: 60_000 })
  await expect(page.locator('[data-company-map]')).toHaveCount(0)
  expect(asked).toEqual([])
})
