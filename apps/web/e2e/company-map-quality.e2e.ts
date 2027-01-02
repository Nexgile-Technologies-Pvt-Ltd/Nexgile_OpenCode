/**
 * PRV-2 (#2477): the page Quality of the company map (docs/cloud/company-map-quality.md), on the local stack with a made-up company in its PostgreSQL and a scripted model:
 *
 * - Questions of each kind are written down, measured, looked at and changed; what is wrong is counted again under Why?
 * - Whoever may not ask a source sees nothing of its questions; a viewer reads and changes nothing.
 * - Somebody else was faster, it is stopped in the middle, the page is left and opened again, the line is gone.
 * - A new version of the map that answers worse is measured by the clock of the service and does not count, until somebody who may approve says yes.
 * - Light, dark, 390 pixels, the keyboard alone.
 */
import { randomUUID } from 'node:crypto'
import type { Page } from '@playwright/test'
import { answersWith, askable, byCountry, counted, setCompanyMap, useModel } from './support/company-map-ask.ts'
import { ask, change, closeShop, keep, setDatabases, type Shop } from './support/databases.ts'
import { approveAll, asPerson, readEntry, sendDrafts } from './support/company-map.ts'
import { inBothThemes, shot, WIDE } from './support/databases-page.ts'
import { expect, signInAs, test, type TestOrg } from './support/fixtures.ts'
import { STAGING_DIR } from './support/people.ts'
import { platformClient } from './support/platform.ts'
import { en } from './support/session-checks.ts'
import { expectNoSidewaysScroll } from './studio/support/studio.ts'

const CUSTOMERS = 'How many customers do we have?'
const COUNTRIES = 'How many customers do we have by country?'
const NOBODY = 'Who will leave us next year?'
const OURS = 'not is_test and deleted_at is null'
const words = (key: string, values?: Record<string, string | number>): string => en(`companyMap.quality.${key}`, values)

let shop: Shop | undefined
let connectionId = ''
let customers = ''
test.beforeEach(async ({ page, org }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  test.slow()
  ;({ shop, connectionId } = await askable(page, org))
  customers = (await ask(page.request, org, connectionId, 'Customers', `select count(*) as n from shop.customers where ${OURS}`)).rows[0]![0]!
  await page.setViewportSize(WIDE)
})
test.afterEach(async ({ page, org }) => {
  await page.goto('about:blank').catch(() => {})
  await signInAs(page, org.owner.email, '/account')
  await Promise.all([setCompanyMap(page, org, false), setDatabases(page.request, org, false)])
  if (shop) await closeShop(shop)
  shop = undefined
})

const open = async (page: Page, org: TestOrg): Promise<void> => {
  await page.goto(`/o/${org.slug}/map/quality`)
  await expect(page.locator('[data-quality-page]')).toBeVisible({ timeout: 60_000 })
}
const row = (page: Page, question: string) => page.locator('[data-question]').filter({ hasText: question })
const tile = (page: Page, name: string) => page.locator(`[data-tile="${name}"] dd`)
const dialog = (page: Page) => page.locator('[data-settings-dialog="map-question"]')
const measured = (page: Page) => expect(page.locator('[data-measuring]')).toHaveCount(0, { timeout: 90_000 })
const sourceOf = async (page: Page, org: TestOrg): Promise<string> => (await platformClient(page.request).call('companySources.list', { params: { orgId: org.id }, query: {} })).items[0]!.key
const addByRoute = async (page: Page, org: TestOrg, question: string, is: string, source: string) => platformClient(page.request).call('companyMap.quality.add', { params: { orgId: org.id }, body: { id: randomUUID(), question, known: { kind: 'number', is }, sources: [source] } })

test('questions of each kind are written down, measured, looked at, changed and taken away', async ({ page, org, scriptedModel }) => {
  await useModel(org, await scriptedModel(answersWith([[COUNTRIES, byCountry()], [CUSTOMERS, counted()], ['in Germany', counted()]])))
  await keep(page.request, org, connectionId, { title: 'Customers today', statement: `select count(*) as n from shop.customers where ${OURS}` })
  await open(page, org)
  await expect(page.locator('[data-no-questions]')).toHaveText(words('questions.none'))
  await expect(page.locator('[data-measure-now]')).toBeDisabled()
  await shot(page, 'empty')

  // a number, with the keyboard alone: what is missing is said, and the first field that is wrong has the focus
  await page.locator('[data-add-question]').press('Enter')
  await expect(dialog(page).locator('[data-question-text]')).toBeFocused()
  await dialog(page).locator('[data-save-question]').click()
  await expect(dialog(page).getByText(words('dialog.noQuestion'))).toBeVisible()
  await expect(dialog(page).getByText(words('dialog.noNumber'))).toBeVisible()
  await expect(dialog(page).getByText(words('dialog.noSource'))).toBeVisible()
  await inBothThemes(page)
  await page.keyboard.type(CUSTOMERS)
  await dialog(page).locator('[data-known-number]').fill('12,3')
  await expect(dialog(page).locator('[data-understood]')).toContainText('12.3')
  await dialog(page).locator('[data-known-number]').fill(Number(customers).toLocaleString('en'))
  await expect(dialog(page).locator('[data-understood]')).toContainText(Number(customers).toLocaleString('en'))
  await dialog(page).locator('[data-known-source]').check()
  await shot(page, 'dialog')
  await page.keyboard.press('Enter')
  await expect(dialog(page)).toHaveCount(0)
  await expect(page.locator('[data-question-said]')).toHaveText(words('said.added'))
  await expect(row(page, CUSTOMERS)).toHaveAttribute('data-verdict', 'not_measured')

  // rows, where the line that is none is named
  await page.locator('[data-add-question]').click()
  await dialog(page).locator('[data-question-text]').fill(COUNTRIES)
  await dialog(page).locator('[data-known-kind="rows"]').check()
  await dialog(page).locator('[data-known-rows]').fill('DE: 1\nFR')
  await expect(dialog(page).locator('[data-wrong-line="2"]')).toBeVisible()
  await dialog(page).locator('[data-known-rows]').fill('DE: 1\nFR\t2')
  await dialog(page).locator('[data-known-source]').check()
  await dialog(page).locator('[data-save-question]').click()
  await expect(row(page, COUNTRIES)).toContainText('2 rows')

  // what nobody can know, which everybody who sees the map sees
  await page.locator('[data-add-question]').click()
  await dialog(page).locator('[data-question-text]').fill(NOBODY)
  await dialog(page).locator('[data-known-kind="none"]').check()
  await dialog(page).locator('[data-save-question]').click()
  await expect(row(page, NOBODY)).toContainText(words('known.none'))

  // the same as a kept answer
  await page.locator('[data-add-question]').click()
  await dialog(page).locator('[data-question-text]').fill('How many customers are in Germany?')
  await dialog(page).locator('[data-known-kind="page"]').check()
  await dialog(page).getByRole('searchbox').fill('Customers')
  await dialog(page).locator('[data-page-choice]').check()
  await dialog(page).locator('[data-save-question]').click()
  await expect(row(page, 'in Germany')).toContainText('Customers today')

  await page.locator('[data-measure-now]').click()
  await expect(page.locator('[data-measuring]')).toBeVisible()
  await expect(page.locator('[data-stop-measure]')).toBeVisible()
  await shot(page, 'going')
  await measured(page)
  await expect(tile(page, 'answers')).toHaveText('2 of 3')
  await expect(tile(page, 'refusals')).toHaveText('1 of 1')
  await expect(page.locator('[data-tile="answers"]')).toHaveAttribute('data-reached', 'false')
  await expect(row(page, CUSTOMERS)).toHaveAttribute('data-verdict', 'right')
  await expect(row(page, NOBODY)).toHaveAttribute('data-verdict', 'right')
  await expect(row(page, 'in Germany')).toHaveAttribute('data-verdict', 'right')
  await expect(row(page, COUNTRIES)).toHaveAttribute('data-verdict', 'wrong')
  await expect(row(page, COUNTRIES).locator('[data-cell="now"]')).toContainText(words('came.wrong'))

  // Why? counts it again, and says it beside the known one
  await row(page, COUNTRIES).locator('[data-why]').click()
  await expect(row(page, COUNTRIES).locator('[data-now]')).toContainText('rows', { timeout: 30_000 })
  await expect(row(page, COUNTRIES).locator('[data-cell="now"]')).not.toContainText(words('came.wrong'))
  await expect(row(page, COUNTRIES).locator('[data-answer-number], [data-answer-chart], figure, table, svg').first()).toBeVisible()
  await shot(page, 'why')
  await inBothThemes(page)
  await expectNoSidewaysScroll(page, 'a wrong answer')
  await page.setViewportSize({ width: 390, height: 844 })
  await expectNoSidewaysScroll(page, 'a wrong answer on a phone')
  await shot(page, 'phone')
  await inBothThemes(page)
  await page.setViewportSize(WIDE)

  // changed: what was measured says nothing about it any more
  await row(page, COUNTRIES).locator('[data-change-question]').click()
  await expect(dialog(page).locator('[data-known-rows]')).toHaveValue('DE: 1\nFR: 2')
  await dialog(page).locator('[data-question-text]').fill('How many customers by country are there?')
  await dialog(page).locator('[data-save-question]').click()
  await expect(row(page, 'by country are there')).toContainText(words('verdict.old'))
  await row(page, 'by country are there').locator('[data-remove-question]').click()
  await page.locator('[data-settings-dialog="map-question-remove"] [data-confirm]').click()
  await expect(row(page, 'by country are there')).toHaveCount(0)
  await expect(tile(page, 'answers')).toHaveText('2 of 2')
  await expect(page.locator('[data-tile="answers"]')).toHaveAttribute('data-reached', 'true')
  await page.reload()
  await expect(tile(page, 'answers')).toHaveText('2 of 2', { timeout: 60_000 })
  await expect(page.locator('[data-measured]')).toContainText('direct/')
})

test('each person sees the questions whose sources they may ask, a viewer changes nothing, and another organisation finds nothing', async ({ page, org, addMember, browser, consoleGuard }) => {
  consoleGuard.allow(/status of (403|404)/)
  const source = await sourceOf(page, org)
  await addByRoute(page, org, CUSTOMERS, customers, source)
  await platformClient(page.request).call('companyMap.quality.add', { params: { orgId: org.id }, body: { id: randomUUID(), question: NOBODY, known: { kind: 'none' }, sources: [] } })
  for (const [email, role] of [['viewer@acme.test', 'viewer'], ['editor@acme.test', 'editor']] as const) await addMember(org, email, role)
  const as = async (email: string, what: (page: Page) => Promise<void>) => {
    const context = await browser.newContext({ viewport: WIDE })
    try {
      const own = await context.newPage()
      await signInAs(own, email, '/account')
      await what(own)
    } finally {
      await context.close()
    }
  }
  await as('editor@acme.test', async (editor) => {
    await open(editor, org)
    await expect(row(editor, CUSTOMERS)).toContainText(Number(customers).toLocaleString('en'))
    // the source is closed for them while they look
    await change(page.request, org, connectionId, { audience: { of: 'people', people: [org.owner.userId] } })
    await open(editor, org)
    await expect(row(editor, NOBODY)).toBeVisible()
    await expect(row(editor, CUSTOMERS)).toHaveCount(0)
    await expect(editor.locator('[data-known-questions="1"]')).toBeVisible()
    await expect(editor.locator('main')).not.toContainText('company')
  })
  await as('viewer@acme.test', async (viewer) => {
    await open(viewer, org)
    await expect(row(viewer, NOBODY)).toBeVisible()
    await expect(viewer.locator('[data-add-question], [data-measure-now]')).toHaveCount(0)
    await row(viewer, NOBODY).locator('[data-why]').click()
    await expect(row(viewer, NOBODY).locator('[data-why-words]')).toHaveText(words('why.notMeasured'))
    await expect(row(viewer, NOBODY).locator('[data-change-question], [data-remove-question]')).toHaveCount(0)
    await inBothThemes(viewer)
  })
  await as('owner@globex.test', async (stranger) => {
    await stranger.goto(`/o/${org.slug}/map/quality`)
    await expect(stranger.locator('[data-quality-page]')).toHaveCount(0)
    await expect(stranger.locator('body')).not.toContainText(NOBODY)
  })
})

test('how it goes under load stands beside the questions for whoever looks after the sources, and for nobody else', async ({ page, org, addMember, browser, consoleGuard }) => {
  consoleGuard.allow(/status of 503/)
  const card = (of: Page) => of.locator('[data-under-load]')
  // nobody has asked over several sources yet, so there is nothing to say
  await open(page, org)
  await expect(page.locator('[data-known-questions]')).toBeVisible()
  await expect(card(page)).toHaveCount(0)
  const load = { days: 30, most: { people: 50, answers: 240, at: '2027-01-04T08:00:00.000Z', ms: 2_900 }, away: { questions: 1_200, ms: 5_000 }, stopped: 3, largest: { rows: 5_000_000, ms: 500, memoryBytes: 262_144_000 } }
  let isAway = true
  await page.route('**/company-map/quality/load', (route) => (isAway ? route.fulfill({ status: 503, json: { error: { code: 'unavailable', message: 'x', requestId: 'r' } } }) : route.fulfill({ json: load })))
  await open(page, org)
  await expect(card(page).getByRole('heading', { name: words('load.title') })).toBeVisible()
  isAway = false
  await card(page).getByRole('button').click()
  await expect(card(page).locator('dd')).toHaveText([/within 2\.9/, /^1,200 questions, refused within 5/, /^3 questions, and no half answer$/, /^5,000,000 rows, 0\.5.*250\.0.MB$/])
  await expect(card(page)).toContainText('50 people at once')
  await inBothThemes(page)
  await shot(page, 'company-map-under-load')
  await page.setViewportSize({ width: 360, height: 780 })
  await expectNoSidewaysScroll(page, 'how it goes under load, on a phone')
  await addMember(org, 'editor@acme.test', 'editor')
  const context = await browser.newContext({ viewport: WIDE })
  try {
    const editor = await context.newPage()
    await signInAs(editor, 'editor@acme.test', '/account')
    const sent: string[] = []
    editor.on('request', (request) => { if (request.url().endsWith('/quality/load')) sent.push(request.url()) })
    await open(editor, org)
    await expect(editor.locator('[data-known-questions]')).toBeVisible()
    expect([sent, await card(editor).count()]).toEqual([[], 0])
  } finally {
    await context.close()
  }
})

test('somebody else was faster, it is stopped in the middle, and the page that was left shows where it is', async ({ page, org, scriptedModel, consoleGuard }) => {
  consoleGuard.allow(/status of 4\d\d|ERR_INTERNET_DISCONNECTED|Failed to (fetch|load)/)
  let isSlow = true
  await useModel(org, await scriptedModel(() => ({ ...counted(), ...(isSlow && { delayMs: 4_000 }) })))
  const source = await sourceOf(page, org)
  const { id, revision } = await addByRoute(page, org, CUSTOMERS, '1', source)
  for (let n = 2; n <= 9; n++) await addByRoute(page, org, `${CUSTOMERS.slice(0, -1)} in branch ${n}?`, customers, source)

  // a form that was open while a colleague changed the question
  await open(page, org)
  await expect(page.locator('[data-only]')).toBeVisible()
  await row(page, CUSTOMERS).locator('[data-why]').click()
  await row(page, CUSTOMERS).locator('[data-change-question]').click()
  await platformClient(page.request).call('companyMap.quality.change', { params: { orgId: org.id, questionId: id }, body: { seen: revision, question: CUSTOMERS, known: { kind: 'number', is: '2' }, sources: [source] } })
  await dialog(page).locator('[data-known-number]').fill('3')
  await dialog(page).locator('[data-save-question]').click()
  await expect(dialog(page).locator('[data-refused]')).toContainText(words('refused.changed'))
  await page.keyboard.press('Escape')
  await expect(row(page, CUSTOMERS).locator('[data-cell="known"]')).toContainText('2')

  await page.locator('[data-measure-now]').dblclick()
  await expect(page.locator('[data-measuring]')).toBeVisible()
  await page.goto(`/o/${org.slug}/map/entries`)
  await open(page, org)
  await expect(page.locator('[data-measuring]')).toBeVisible()
  await page.locator('[data-stop-measure]').click()
  await expect(page.locator('[data-measure-ended="person"]')).toBeVisible({ timeout: 30_000 })
  expect((await platformClient(page.request).call('companyMap.quality.get', { params: { orgId: org.id } })).running).toBeNull()

  // the line is gone when it is pressed: it says so, and the next press measures
  isSlow = false
  await page.context().setOffline(true)
  await page.locator('[data-measure-now]').click()
  await expect(page.getByText(en('cloud.common.offline')).first()).toBeVisible()
  await page.context().setOffline(false)
  await page.locator('[data-measure-now]').click()
  await expect(page.locator('[data-measure-ended]')).toHaveCount(0, { timeout: 30_000 })
  await measured(page)
  await expect(tile(page, 'answers')).toHaveText('8 of 9')
  await page.locator('[data-only]').selectOption('wrong')
  await expect(page.locator('[data-question]')).toHaveCount(1)
  await page.getByRole('searchbox').fill('branch 4')
  await expect(page.locator('[data-no-questions]')).toHaveText(words('questions.noneFound'))
  await page.locator('[data-only]').selectOption('')
  await expect(page.locator('[data-question]')).toHaveCount(1)
})

test('without a model only the programs are measured, and with databases switched off nothing is', async ({ page, org }) => {
  await addByRoute(page, org, CUSTOMERS, customers, await sourceOf(page, org))
  await open(page, org)
  await expect(page.locator('[data-no-model]')).toContainText(words('noModel.nothing'))
  await expect(page.locator('[data-measure-now]')).toBeDisabled()
  await inBothThemes(page)
  await setDatabases(page.request, org, false)
  await open(page, org)
  await expect(page.locator('[data-databases-off]')).toBeVisible()
})

const CUSTOMER = {
  id: 'customer', title: 'Customer', description: 'Who buys from us.', table: 'shop.customers', key: ['id'], questions: { connection: 'company', rows: [], time_zone: 'Europe/Berlin' },
  fields: { id: { type: 'string', title: 'Number' }, country: { type: 'string', title: 'Country', agents_may: ['show', 'group'] } },
}
const HOW_MANY = { id: 'customers', title: 'Customers', description: 'Who is not a test and was not deleted.', object: 'customer', formula: 'count()' }
const WORSE = 'Everybody who ever was in the list.'

test('a version that answers worse is measured by the clock, does not count, and counts when somebody who may approve says yes', async ({ page, org, addMember, browser, scriptedModel }) => {
  test.setTimeout(420_000)
  // the model goes by the words of the map that it is given
  await useModel(org, await scriptedModel((body) => answersWith([[CUSTOMERS, JSON.stringify(body).includes(WORSE) ? counted({ sql: 'select count(*) as n from shop.customers', check_sql: 'select sum(1) as n from shop.customers' }) : counted()]])(body)))
  await addMember(org, 'editor@acme.test', 'editor')
  const versionsOf = async () => (await platformClient(page.request).call('companyMapVersions.list', { params: { orgId: org.id }, query: {} })).versions
  await asPerson(browser, org, 'editor@acme.test', async (editor) => { await sendDrafts(editor, org, [{ kind: 'object', content: CUSTOMER }, { kind: 'number', content: HOW_MANY }]) })
  await approveAll(page, org, ['object/customer', 'number/customers'])
  await addByRoute(page, org, CUSTOMERS, customers, await sourceOf(page, org))
  await open(page, org)
  await page.locator('[data-measure-now]').click()
  await measured(page)
  await expect(tile(page, 'answers')).toHaveText('1 of 1')
  await expect(page.locator('[data-what-waits]')).toHaveCount(0)

  // somebody else writes the change, and the owner approves it
  await asPerson(browser, org, 'editor@acme.test', async (editor) => {
    const { revision, content } = await readEntry(editor, org, 'number/customers')
    await platformClient(editor.request).call('companyMap.change', { params: { orgId: org.id, kind: 'number', entryId: 'customers' }, body: { revision, content: { ...content, description: WORSE }, note: '' } })
  })
  await approveAll(page, org, ['number/customers'])
  const approvedAt = Date.now()
  await open(page, org)
  const waits = page.locator('[data-what-waits]')
  await expect(waits).toHaveAttribute('data-what-waits', 'waits')
  await expect(waits).toContainText(words('gate.until.version', { version: words('version', { number: 2 }) }))
  await shot(page, 'gate-waits')
  await inBothThemes(page)
  const [newest, before] = await versionsOf()
  expect([newest!.waits, newest!.counts, before!.waits, before!.counts]).toEqual([true, false, false, true])
  await waits.locator('[data-what-changed]').click()
  await expect(page.locator('[data-waits]')).toHaveText(en('companyMap.versions.waits'))
  await shot(page, 'gate-versions')

  // nobody presses anything: the service measures it, and the page says so by itself
  await open(page, org)
  await expect(waits).toHaveAttribute('data-what-waits', 'worse', { timeout: 200_000 })
  console.info(`[prv-2] measured and decided ${Math.round((Date.now() - approvedAt) / 1000)} s after the approval`)
  await expect(waits).toHaveAttribute('role', 'alert')
  await expect(waits).toContainText(words('gate.then.decide'))
  await expect(page.locator('[data-tile="wrong"] dd')).toHaveText('1')
  await shot(page, 'gate-worse')
  await inBothThemes(page)
  await page.emulateMedia({ colorScheme: 'dark' })
  await shot(page, 'gate-worse-dark')
  await page.emulateMedia({ colorScheme: 'light' })
  await page.setViewportSize({ width: 360, height: 800 })
  await expectNoSidewaysScroll(page, 'what waits on a phone')
  await shot(page, 'gate-worse-phone')
  await page.setViewportSize(WIDE)

  // the message says it to whoever may approve, and leads to the question
  const inbox = await platformClient(page.request).call('me.notifications.list', { query: { orgId: org.id } })
  expect(inbox.items.filter(({ type }) => type === 'company_map.worse').map(({ payload }) => payload)).toEqual([{ what: 'version', worse: 1 }])
  await waits.locator('[data-show-worse]').click()
  await expect(page).toHaveURL(/\/map\/quality\?only=worse$/)
  await expect(page.locator('[data-question]')).toHaveCount(1)
  await expect(waits.locator('[data-show-worse]')).toHaveCount(0)
  await row(page, CUSTOMERS).locator('[data-why]').click()
  await expect(row(page, CUSTOMERS).locator('[data-why-words]')).toContainText(words('wasRight'))

  // an editor sees it, and cannot decide it
  await asPerson(browser, org, 'editor@acme.test', async (editor) => {
    await open(editor, org)
    await expect(editor.locator('[data-what-waits="worse"]')).toContainText(words('gate.then.others'))
    await expect(editor.locator('[data-let-count]')).toHaveCount(0)
  })

  // with the keyboard: not yet, and then yes
  const letIt = waits.locator('[data-let-count]')
  await letIt.press('Enter')
  const sure = page.locator('[data-settings-dialog="map-let-count"]')
  await expect(sure).toBeVisible()
  await shot(page, 'gate-dialog')
  await inBothThemes(page)
  await page.keyboard.press('Escape')
  await expect(sure).toHaveCount(0)
  await expect(letIt).toBeFocused()
  await expect(waits).toBeVisible()
  await letIt.press('Enter')
  await sure.locator('[data-confirm]').dblclick()
  await expect(sure).toHaveCount(0)
  await expect(waits).toHaveCount(0)
  expect((await versionsOf())[0]).toMatchObject({ waits: false, counts: true })
  await page.reload()
  await expect(page.locator('[data-quality-page]')).toBeVisible({ timeout: 60_000 })
  await expect(waits).toHaveCount(0)
})
