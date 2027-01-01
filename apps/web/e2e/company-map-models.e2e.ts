/**
 * "Bring in a model that you have" (DRF-4, docs/cloud/company-map-models.md), on the local stack: models of dbt and Power BI over a made-up shop in the stack's PostgreSQL.
 *
 * - From a file to drafts that are tried in the shop, and approved by somebody else; what could not be translated is written by hand; a newer file proposes only what is new in it.
 * - A number that the map has already: keep ours, take theirs, two numbers. By keyboard, on a phone, in both themes.
 * - The folder of a repository; files that are no model; a line that breaks in the middle; two windows at once; 2,000 numbers.
 * - Without the switch, and for somebody who may only look, there is nothing of it.
 */
import { randomUUID } from 'node:crypto'
import type { Page } from '@playwright/test'
import { zipSync } from 'fflate'
import { setCompanyMap } from './support/company-map-ask.ts'
import { answerOf } from './support/company-map-match.ts'
import { bodyOf, change, closeShop, connect, openShop, setDatabases, type Shop } from './support/databases.ts'
import { inBothThemes, shot, WIDE } from './support/databases-page.ts'
import { expect, signInAs, signInEnds, test, type TestOrg } from './support/fixtures.ts'
import { layoutProblems } from './support/layout.ts'
import { STAGING_DIR } from './support/people.ts'
import { budgetCounts, percentile } from './support/perf.ts'
import { platformClient } from './support/platform.ts'
import { en } from './support/session-checks.ts'
import { expectFocusInSight, expectNoSidewaysScroll } from './studio/support/studio.ts'

const words = (key: string, values?: Record<string, string | number>): string => en(`companyMap.model.${key}`, values)
const pathOf = (org: TestOrg, rest = 'drafts/model') => `/o/${org.slug}/map/${rest}`

/** The shop as its dbt project says it: two tables, a link, four numbers, and one that no formula of the map can say. */
const MODEL = `semantic_models:
  - name: orders
    model: ref('orders')
    defaults: { agg_time_dimension: paid_at }
    entities:
      - { name: order, type: primary, expr: id }
      - { name: customer, type: foreign, expr: customer_id }
    dimensions:
      - { name: paid_at, type: time, type_params: { time_granularity: day } }
      - { name: is_test, type: categorical }
    measures:
      - { name: turnover, agg: sum, expr: total }
      - { name: orders, agg: count_distinct, expr: id }
  - name: customers
    model: ref('customers')
    entities:
      - { name: customer, type: primary, expr: id }
    dimensions:
      - { name: city, type: categorical }
    measures:
      - { name: customers, agg: count_distinct, expr: id }
metrics:
  - { name: turnover, label: Turnover, description: What we bill., type: simple, type_params: { measure: turnover } }
  - { name: orders, label: Number of orders, type: simple, type_params: { measure: orders } }
  - { name: average_order, label: Average order, type: ratio, type_params: { numerator: turnover, denominator: orders } }
  - { name: customers, label: Customers, type: simple, type_params: { measure: customers } }
  - { name: turnover_so_far, label: Turnover so far, type: cumulative, type_params: { measure: turnover, grain_to_date: year } }
`
/** The same project later: turnover is an average, and there is one number more. */
const NEWER = MODEL.replace('name: turnover, agg: sum', 'name: turnover, agg: average').replace("  - { name: customers, label: Customers,", "  - { name: cities, label: Cities, type: simple, type_params: { measure: cities } }\n  - { name: customers, label: Customers,")
  .replace('      - { name: customers, agg: count_distinct, expr: id }', '      - { name: customers, agg: count_distinct, expr: id }\n      - { name: cities, agg: count_distinct, expr: city }')

/** A name that somebody gave without thinking of our page. */
const ODD = `<b>Größe</b> 😀 שלום & دفع "x" ${'w'.repeat(120)}`.slice(0, 120)

/** A word of 100 letters has to be broken somewhere. */
const problems = async (page: Page) => (await layoutProblems(page)).filter(({ kind, text }) => !(kind === 'broken word' && text.startsWith('wwww')))

const file = (text: string, name = 'shop.yml') => ({ name, mimeType: 'application/yaml', buffer: Buffer.from(text) })
const step = (page: Page, at: 1 | 2 | 3) => page.locator(`[data-model-step="${at}"]`)
const count = (page: Page, name: 'objects' | 'links' | 'numbers' | 'left') => page.locator(`[data-model-count="${name}"]`)
const pair = (page: Page, id: string) => page.locator(`[data-model-pair="${id}"]`)
const line = (page: Page, id: string) => page.locator(`[data-model-number="${id}"]`)

async function choose(page: Page, files: Parameters<ReturnType<Page['locator']>['setInputFiles']>[0]): Promise<void> {
  await expect(step(page, 1)).toBeVisible()
  await page.locator('[data-model-input="files"]').setInputFiles(files)
}
/** To the second step, with the model under this name. */
async function compare(page: Page, text: string, name = 'shop'): Promise<void> {
  await choose(page, file(text))
  await page.locator('[data-model-name]').fill(name)
  await page.locator('[data-model-next]').click()
  await expect(step(page, 2)).toBeVisible()
}
async function takeIn(page: Page): Promise<void> {
  await page.locator('[data-model-take]').click()
  await expect(step(page, 3)).toBeVisible()
}
const entryOf = async (page: Page, org: TestOrg, kind: string, entryId: string) => platformClient(page.request).call('companyMap.get', { params: { orgId: org.id, kind, entryId } as never })
async function approve(page: Page, org: TestOrg, kind: string, entryId: string): Promise<string> {
  const { digest, revision } = await entryOf(page, org, kind, entryId)
  return answerOf(platformClient(page.request).call('companyMap.decide', { params: { orgId: org.id, kind, entryId } as never, body: { decision: 'approve', seen: digest, revision, note: '' } as never }))
}

let shop: Shop | undefined
/** The switch is on, and the shop is a source of the map. */
async function withShop(page: Page, org: TestOrg): Promise<Shop> {
  await Promise.all([setDatabases(page.request, org, true), setCompanyMap(page, org, true)])
  shop = await openShop(`model_${randomUUID().slice(0, 8)}`)
  const { id } = await connect(page.request, org, bodyOf(shop, { name: 'shop' }))
  await change(page.request, org, id, { seen: { schemas: ['sales'], tables: [] } })
  // a database becomes a source of the map by itself, a moment later
  await expect.poll(async () => (await platformClient(page.request).call('companySources.list', { params: { orgId: org.id }, query: {} as never })).items.map(({ key }) => key), { timeout: 120_000, intervals: [1_000] }).toEqual(['shop'])
  return shop
}
test.beforeEach(async ({ page }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  await page.setViewportSize(WIDE)
})
test.afterEach(async ({ page, org }) => {
  await page.unrouteAll({ behavior: 'ignoreErrors' })
  await page.goto('about:blank').catch(() => {})
  await signInAs(page, org.owner.email, '/account')
  await Promise.all([setCompanyMap(page, org, false), setDatabases(page.request, org, false)])
  if (shop) await closeShop(shop)
  shop = undefined
})

test('a dbt model becomes drafts that are tried in the shop, somebody else approves them, and a newer file proposes only what is new in it', async ({ page, org, addMember }) => {
  test.setTimeout(300_000)
  await addMember(org, 'editor@acme.test', 'editor')
  await withShop(page, org)

  // from the first page of the map's drafts
  await signInAs(page, 'editor@acme.test', pathOf(org, 'drafts'))
  await page.locator('[data-model-open]').click()
  await choose(page, file(MODEL))
  await expect(page.locator('[data-model-read="dbt"]')).toBeVisible()
  await expect(page.locator('[data-model-name]')).toHaveValue('shop')
  await shot(page, 'model-1')
  await inBothThemes(page)
  await page.locator('[data-model-next]').click()

  await expect(step(page, 2)).toBeVisible()
  await expect(count(page, 'objects')).toHaveAttribute('data-count', '2')
  await expect(count(page, 'links')).toHaveAttribute('data-count', '1')
  await expect(count(page, 'numbers')).toHaveAttribute('data-count', '4')
  await expect(count(page, 'left')).toHaveAttribute('data-count', '1')
  await expect(page.locator('[data-model-left-part="over_time"]')).toContainText('Turnover so far')
  await shot(page, 'model-2')
  await inBothThemes(page)
  await expectNoSidewaysScroll(page, 'what a model becomes')

  // one that could not be translated is written by hand, and the model is where it was
  await page.locator('[data-model-write]').click()
  await expect(page.locator('[data-write="title"]')).toHaveValue('Turnover so far')
  await page.goBack()
  await expect(step(page, 2)).toBeVisible()
  await expect(page.locator('[data-model-take]')).toHaveAttribute('data-model-take', '7')
  await takeIn(page)

  await expect(page.locator('[data-model-number]')).toHaveCount(4)
  await page.locator('[data-model-try]').click()
  await expect(page.locator('[data-model-works="4"]')).toBeVisible({ timeout: 90_000 })
  await expect(line(page, 'customers').locator('[data-model-value]')).toHaveText('400')
  await shot(page, 'model-3')
  await inBothThemes(page)

  // everything is a draft, and whoever brought it in approves nothing of it
  expect(await entryOf(page, org, 'number', 'turnover')).toMatchObject({ state: 'tested', content: { title: 'Turnover', object: 'order', formula: 'sum(total)' } })
  expect(await approve(page, org, 'number', 'turnover')).not.toBe('ok')
  await signInAs(page, org.owner.email, pathOf(org, 'drafts'))
  for (const [kind, id] of [['object', 'order'], ['number', 'turnover']] as const) expect([id, await approve(page, org, kind, id)]).toEqual([id, 'ok'])

  // the same file says nothing new; a newer one only what is new in it, and what counts stays until somebody approves
  await page.locator('[data-model="shop"] [data-model-newer]').click()
  await choose(page, file(MODEL))
  await page.locator('[data-model-next]').click()
  await expect(step(page, 2)).toContainText(words('nothingNew'))
  await expect(page.locator('[data-model-take]')).toHaveCount(0)
  await page.locator('[data-model-back]').click()
  await choose(page, file(NEWER))
  await page.locator('[data-model-next]').click()
  await expect(step(page, 2)).toBeVisible()
  // what is different stands open: the other formula of Turnover, which Average order is made of too, and the new number
  await expect(page.locator('[data-model-changes="2"] [data-model-entry]:visible')).toHaveCount(3)
  await expect(pair(page, 'turnover').locator('[data-model-choose]')).toHaveCount(2)
  await shot(page, 'model-newer')
  await takeIn(page)
  expect(await entryOf(page, org, 'number', 'turnover')).toMatchObject({ state: 'approved', content: { formula: 'sum(total)' } })
  expect(await entryOf(page, org, 'number', 'cities')).toMatchObject({ state: 'draft' })

  // whoever looks at the drafts and comes back finds what came in, and whoever presses once more begins with another model
  const toDrafts = page.locator('[data-bring-model] a').first()
  await expect(step(page, 3)).toBeVisible()
  await toDrafts.click()
  await expect(page.locator('[data-model-open]')).toBeVisible()
  await page.goBack()
  await expect(step(page, 3)).toBeVisible()
  await toDrafts.click()
  await page.locator('[data-model-open]').click()
  await expect(step(page, 1)).toBeVisible()
})

test('a number that the map has already: keep ours, take theirs or two numbers, by keyboard and on a phone', async ({ page, org }) => {
  test.setTimeout(240_000)
  await withShop(page, org)
  await signInAs(page, org.owner.email, pathOf(org))
  await compare(page, MODEL, 'shop')
  await takeIn(page)

  // the same numbers in the project of another team, three of them counted in another way
  const theirs = MODEL.replace('name: turnover, agg: sum', 'name: turnover, agg: average').replace('name: orders, agg: count_distinct, expr: id', 'name: orders, agg: count_distinct, expr: customer_id').replace('name: customers, agg: count_distinct, expr: id', 'name: customers, agg: count_distinct, expr: city')
  await page.goto(pathOf(org))
  await compare(page, theirs, 'team')
  await expect(page.locator('[data-model-already="4"]')).toBeVisible()
  // the two objects and the link are in the map already, and everything of the model is in the list
  await expect(page.locator('[data-model-rest]')).toHaveAttribute('data-model-rest', 'same:3')
  await expect(page.getByText(words('rest.notTaken_one', { number: 1 }))).toHaveCount(0)
  await expect(page.locator('[data-model-waits="4"]')).toBeVisible()
  await expect(page.locator('[data-model-take]')).toHaveCount(0)

  await pair(page, 'turnover').locator('[data-model-choose="ours"]').focus()
  await page.keyboard.press('Enter')
  await page.keyboard.press('Tab')
  await expect(pair(page, 'turnover').locator('[data-model-choose="theirs"]')).toBeFocused()
  await expectFocusInSight(page)
  await expect(pair(page, 'turnover')).toHaveAttribute('data-choice', 'ours')
  await pair(page, 'number-of-orders').locator('[data-model-choose="theirs"]').press('Space')
  await pair(page, 'customers').locator('[data-model-choose="both"]').press('Space')
  await expect(page.locator('[data-model-waits="1"]')).toBeVisible()
  await expect(page.locator('[data-model-take]')).toHaveAttribute('data-model-take', '2')
  await shot(page, 'model-already')
  await inBothThemes(page)

  await page.setViewportSize({ width: 390, height: 844 })
  await expectNoSidewaysScroll(page, 'a model on a phone')
  expect(await layoutProblems(page)).toEqual([])
  await shot(page, 'model-already-phone')
  await page.setViewportSize(WIDE)
  await takeIn(page)
  await expect(page.locator('[data-model-undecided="1"]')).toBeVisible()
  await expect(page.locator('[data-model-number]')).toHaveCount(2)
  await expect(page.locator('[data-model-number]').filter({ hasText: 'Customers (team)' })).toHaveCount(1)
  expect(await entryOf(page, org, 'number', 'turnover')).toMatchObject({ content: { formula: 'sum(total)' } })
  expect(await entryOf(page, org, 'number', 'number-of-orders')).toMatchObject({ content: { formula: 'count_different(customer_id)' } })
})

test('a folder of a repository', async ({ page, org, fakeGithub, consoleGuard }) => {
  test.setTimeout(180_000)
  consoleGuard.allow(/status of 404/)
  await withShop(page, org)
  const { repositories: [repository] } = await fakeGithub.installApp(org, { repositories: ['hello-world'] })
  await fakeGithub.pushCommit(repository!.fullName, { 'analytics/models/shop.yml': MODEL, 'analytics/README.md': '# The shop\n' }, 'The model of the shop')
  await signInAs(page, org.owner.email, pathOf(org))
  await page.locator('[data-model-from="repository"]').check()
  const form = page.locator('[data-model-repository]')
  await form.locator('select').selectOption({ label: repository!.fullName })
  await page.locator('[data-model-path]').fill('analytics/nothing')
  await page.locator('[data-model-fetch]').click()
  await expect(page.getByRole('alert')).toBeVisible()
  await page.locator('[data-model-path]').fill('analytics')
  await page.locator('[data-model-fetch]').click()
  await expect(page.locator('[data-model-read="dbt"]')).toBeVisible()
  expect(await layoutProblems(page)).toEqual([])
  await page.locator('[data-model-name]').fill('shop')
  await page.locator('[data-model-next]').click()
  await expect(step(page, 2)).toBeVisible()
  expect(await layoutProblems(page)).toEqual([])
  await takeIn(page)
  await page.goto(pathOf(org, 'drafts'))
  await expect(page.locator('[data-model="shop"]')).toContainText(repository!.fullName)
})

test('what is no model says so, and a line that breaks or a second window leaves nothing half done', async ({ page, org, context, consoleGuard }) => {
  test.setTimeout(240_000)
  consoleGuard.allow(/Failed to load resource|ERR_/)
  await withShop(page, org)
  await signInAs(page, org.owner.email, pathOf(org))
  for (const [code, one] of [
    ['not_a_model', file('hello: world\n', 'notes.yml')], ['not_readable', file('metrics:\n  - name: a\n name: [\n')], ['power_bi_report', { name: 'sales.pbix', mimeType: 'application/octet-stream', buffer: Buffer.from(zipSync({ DataModel: new Uint8Array(64), Version: new Uint8Array(2) })) }],
  ] as const) {
    await choose(page, one)
    await expect(page.locator(`[data-model-refused="${code}"]`)).toBeVisible()
    await expect(page.locator('[data-model-next]')).toHaveCount(0)
  }
  await shot(page, 'model-refused')
  await compare(page, MODEL)

  // the line is away: nothing is lost on the page. Then an answer gets lost after the platform did it, and what comes in comes once
  let times = 0
  let line: 'away' | 'loses' | 'there' = 'away'
  await page.route('**/company-map/models/take', async (route) => {
    times++
    if (line === 'there') return route.continue()
    if (line === 'loses') { line = 'there'; await route.fetch() }
    await route.abort('connectionreset')
  })
  await page.locator('[data-model-take]').click()
  await expect(page.getByText(en('cloud.common.offline')).first()).toBeVisible()
  await expect(step(page, 2)).toBeVisible()
  expect(times).toBeGreaterThan(0)
  line = 'loses'
  await takeIn(page)
  await expect(page.locator('[data-model-number]')).toHaveCount(4)

  // another window with the same file has nothing to take in
  const beside = await context.newPage()
  await beside.goto(pathOf(org))
  await compare(beside, MODEL)
  await expect(step(beside, 2)).toContainText(words('nothingNew'))
  await beside.close()
  const { entries } = await platformClient(page.request).call('companyMap.list', { params: { orgId: org.id }, query: { limit: 100 } as never })
  expect(entries).toHaveLength(7)
})

test('the sign-in ends after somebody chose, answers take long, and names are of every script', async ({ page, org, consoleGuard }) => {
  test.setTimeout(240_000)
  consoleGuard.allow(/status of 401/)
  await withShop(page, org)
  await signInAs(page, org.owner.email, pathOf(org))
  await compare(page, MODEL)
  await takeIn(page)
  const odd = MODEL.replace('name: turnover, agg: sum', 'name: turnover, agg: average').replace('metrics:\n', `metrics:\n  - { name: tests_only, label: ${JSON.stringify(ODD)}, type: simple, type_params: { measure: orders }, filter: "{{ Dimension('order__is_test') }} = true" }\n`)
  await page.goto(pathOf(org))
  await compare(page, odd, 'team')
  await pair(page, 'turnover').locator('[data-model-choose="both"]').click()
  await signInEnds(page, page.locator('[data-model-take]'))
  await signInAs(page, org.owner.email, pathOf(org))

  // the files are kept nowhere, so they are chosen again. What the person said about the numbers is still there
  await page.route('**/company-map/models/compare', async (route) => { await new Promise((done) => { setTimeout(done, 3_000) }); await route.continue() })
  await choose(page, file(odd))
  await page.locator('[data-model-name]').fill('team')
  await page.locator('[data-model-next]').click()
  await expect(page.getByRole('status').filter({ hasText: words('looking') }).first()).toBeVisible()
  await expect(step(page, 2)).toBeVisible()
  await expect(pair(page, 'turnover')).toHaveAttribute('data-choice', 'both')

  for (const width of [1_280, 720, 360]) {
    await page.setViewportSize({ width, height: 800 })
    await expectNoSidewaysScroll(page, `a model at ${width} px`)
    expect(await problems(page), `${width} px`).toEqual([])
  }
  await page.setViewportSize(WIDE)
  await takeIn(page)
  await expect(page.locator('[data-model-number]').filter({ hasText: '<b>Größe</b> 😀' })).toHaveCount(1)
  expect(await problems(page)).toEqual([])
})

test('a personal space: nothing speaks of an organisation, and a model whose tables are not connected comes in and says so', async ({ org, browser }) => {
  test.setTimeout(120_000)
  const context = await browser.newContext({ viewport: WIDE })
  const own = await context.newPage()
  await signInAs(own, 'member@acme.test', '/account')
  const { org: personal } = await platformClient(own.request).call('me.personalSpace.create', {})
  const space: TestOrg = { ...org, id: personal.id, slug: personal.slug, name: personal.name }
  await Promise.all([setDatabases(own.request, space, true), setCompanyMap(own, space, true)])
  try {
    const ofOthers = /organisation|\badmins?\b|colleague|\bteam\b/i
    const says = async () => expect(await own.locator('main').innerText()).not.toMatch(ofOthers)
    // a person has one personal space, which stays after the run: the numbers of the last one are there
    const mark = randomUUID().slice(0, 8)
    await own.goto(pathOf(space, 'drafts'))
    await expect(own.locator('[data-model-open]')).toBeVisible()
    await says()
    await own.goto(pathOf(space))
    await expect(step(own, 1)).toBeVisible()
    await says()
    await compare(own, MODEL.replaceAll(/label: ([^,]+),/g, `label: $1 ${mark},`).replaceAll(/name: (turnover|orders|customers|average_order)\b/g, `name: $1_${mark}`).replaceAll(/measure: (turnover|orders|customers)\b/g, `measure: $1_${mark}`).replace('numerator: turnover', `numerator: turnover_${mark}`).replace('denominator: orders', `denominator: orders_${mark}`), `own-${mark}`)
    await says()
    await takeIn(own)
    await expect(own.locator('[data-model-number]').filter({ hasText: `Turnover ${mark}` })).toHaveCount(1)
    await says()
    expect(await problems(own)).toEqual([])
  } finally {
    await Promise.all([setCompanyMap(own, space, false), setDatabases(own.request, space, false)])
    await context.close()
  }
})

test('2,000 numbers are in the map within ten seconds @speed', async ({ page, org }) => {
  test.setTimeout(240_000)
  await withShop(page, org)
  await signInAs(page, org.owner.email, pathOf(org))
  const many = MODEL.replace(/metrics:[\s\S]*/, `metrics:\n${Array.from({ length: 2_000 }, (_, at) => `  - { name: n_${at}, label: Number ${at}, type: simple, type_params: { measure: turnover }, filter: "{{ Dimension('order__is_test') }} = false and ${at} = ${at}" }`).join('\n')}\n`)
  const from = Date.now()
  await compare(page, many, 'large')
  const compared = Date.now() - from
  // two objects, a link, and the two measures that no number of the file uses
  await expect(page.locator('[data-model-take]')).toHaveAttribute('data-model-take', String(2_000 + 2 + 3))
  const second = Date.now()
  await takeIn(page)
  const taken = Date.now() - second
  console.log(`2,000 numbers: read and compared in ${compared} ms, taken in in ${taken} ms`)
  const opens: number[] = []
  for (let time = 0; time < 20; time++) {
    await page.goto('about:blank')
    await page.goto(pathOf(org, 'drafts'), { waitUntil: 'commit' })
    // by the clock of the page: how often Playwright looks is no part of it
    opens.push(await page.evaluate(async () => {
      while (!document.querySelector('[data-model="large"]')) await new Promise(requestAnimationFrame)
      return Math.round(performance.now())
    }))
  }
  console.log(`the page of the drafts opens in ${percentile(opens, 0.95)} ms (p95) with 2,005 entries`)
  if (await budgetCounts(page)) {
    expect(compared + taken).toBeLessThan(10_000)
    expect(percentile(opens, 0.95)).toBeLessThan(1_000)
  }
})

test('whoever may only look sees no way to bring one in, and without the switch there is nothing of it', async ({ page, org, addMember, consoleGuard }) => {
  consoleGuard.allow(/status of (403|404)/)
  await addMember(org, 'viewer@acme.test', 'viewer')
  await setCompanyMap(page, org, true)
  await signInAs(page, 'viewer@acme.test', pathOf(org, 'drafts'))
  await expect(page.getByText(words('notAllowed'))).toBeVisible()
  await expect(page.locator('[data-model-open]')).toHaveCount(0)
  await page.goto(pathOf(org))
  await expect(page.getByText(words('notAllowed'))).toBeVisible()
  await expect(page.locator('[data-model-input]')).toHaveCount(0)
  const client = platformClient(page.request)
  expect(await answerOf(client.call('companyMapModels.tables', { params: { orgId: org.id }, body: { tables: [{ name: 'orders' }] } as never }))).toBe('forbidden')

  await signInAs(page, org.owner.email, '/account')
  await setCompanyMap(page, org, false)
  await page.goto(pathOf(org))
  await expect(page.locator('[data-model-page]')).toHaveCount(0)
  expect(await answerOf(client.call('companyMapModels.list', { params: { orgId: org.id } }))).not.toBe('ok')
})
