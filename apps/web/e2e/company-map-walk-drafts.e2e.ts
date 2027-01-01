/**
 * The walk over the epic "The agent drafts, people decide" (DRF, #2428), on the local stack with two made-up systems of one company and a scripted model. Nobody writes an entry by hand.
 *
 * Olivia has a CRM, an ERP with five views, a handbook, and a dbt model of her team. The agent reads the systems and the handbook and drafts, she answers what it cannot know and approves. The model
 * of her team counts the turnover in another way, and she takes theirs. Then she asks for the turnover, sees that cancelled orders are in it, says so, and the agent finds why. She takes its change
 * and asks again. Every number is held against what this test counted by itself.
 *
 * The same once more on a phone and with the keyboard alone, and by somebody who may not ask these systems, for whom nothing of it is there. Each step leaves a picture and its time in
 * `NEXGILE_E2E_PICTURES`.
 */
import type { Locator, Page } from '@playwright/test'
import { offeredToolName, type FakeResponder } from '../../electron/e2e/support/fake-llm-server.ts'
import { ask, call, ended, noMapTours, openAsk, questionOf, setCompanyMap, useModel } from './support/company-map-ask.ts'
import { asPerson, openEntry, readEntry } from './support/company-map.ts'
import { begin, card, closeSystems, isIn, openQuestion, pathOf, readRun, TURNOVER, twoSystems, WITH_NUMBERS, type TwoSystems } from './support/company-map-drafts.ts'
import { putPaper, readsPapers } from './support/company-map-papers.ts'
import { button, dialog, wrongs } from './support/company-map-wrong.ts'
import { WIDE } from './support/databases-page.ts'
import { expect, test, type TestOrg } from './support/fixtures.ts'
import { STAGING_DIR } from './support/people.ts'
import { platformClient } from './support/platform.ts'
import { expectNoSidewaysScroll } from './studio/support/studio.ts'
import { Walk } from './walks/walk.ts'

/** The goal of the epic is an hour of a person. The pages may take a small part of it. */
const GOAL_SECONDS = 300
const HANDBOOK = `# How we speak

| Word | What it means |
| --- | --- |
| Deal | A deal is an offer to an account that is open, won or lost. |
| Cancelled | A cancelled order was taken back before it left the house, and nobody pays it. |
| Key account | A key account buys lamps for more than one shop. |
`
/** The same number as the view `v_sales_month`, by a team that forgot the cancelled orders, and one that the map does not have. */
const DBT = `semantic_models:
  - name: sales_orders
    model: ref('sales_orders')
    defaults: { agg_time_dimension: ordered_on }
    entities:
      - { name: sales_order, type: primary, expr: id }
    dimensions:
      - { name: ordered_on, type: time, type_params: { time_granularity: day } }
      - { name: state, type: categorical }
    measures:
      - { name: umsatz, agg: sum, expr: net }
      - { name: sales_orders_made, agg: count_distinct, expr: id }
metrics:
  - { name: umsatz, label: Umsatz, description: What we sold., type: simple, type_params: { measure: umsatz } }
  - { name: sales_orders_made, label: Orders made, type: simple, type_params: { measure: sales_orders_made } }
`
const QUESTION = 'What is our turnover?'
const model: FakeResponder = (body) => {
  if (questionOf(body).includes(QUESTION) && !offeredToolName(body, /^write_tables$/)) return call('count_with_map', { query: 'SELECT umsatz FROM sales_order', check_query: null, no_check: 'The map says how it is counted', row: 'last', value_column: null, unit: 'EUR' })
  return readsPapers()(body)
}
const euros = (cents: number): string => new Intl.NumberFormat('en', { minimumFractionDigits: 2 }).format(cents / 100)

type Press = (what: Locator) => Promise<void>
const click: Press = (what) => what.click()
const byKey: Press = async (what) => {
  await expect(what).toBeEnabled()
  await what.focus()
  await expect(what).toBeFocused()
  await what.page().keyboard.press(await what.evaluate((one) => one.matches('input[type="checkbox"], [role="switch"]')) ? 'Space' : 'Enter')
}

let systems: TwoSystems | undefined
test.beforeEach(() => { test.skip(!!STAGING_DIR(), 'it changes two switches, which the staging run may not') })
test.afterEach(async ({ page, org }) => {
  await page.goto('about:blank').catch(() => {})
  await closeSystems(page, org, systems)
  systems = undefined
})

/** What is not decided yet, as `kind/id`. */
const undecided = async (page: Page, org: TestOrg): Promise<string[]> =>
  (await platformClient(page.request).call('companyMap.list', { params: { orgId: org.id }, query: { limit: 100 } })).entries.filter(({ state }) => state !== 'approved').map(({ kind, id }) => `${kind}/${id}`)

async function walkThrough(page: Page, org: TestOrg, walk: Walk, press: Press): Promise<string> {
  const looks = (where: string) => expectNoSidewaysScroll(page, where)
  const run = await walk.step({ what: 'the agent reads two systems and a handbook, and drafts', task: 'DRF-1', goalSeconds: 60 }, async () => {
    const paper = await putPaper(page, org, { name: 'How we speak.md', text: HANDBOOK })
    await page.goto(pathOf(org, '/new'))
    await expect(page.locator('[data-draft-source]')).toHaveCount(2, { timeout: 60_000 })
    await press(page.locator(`[data-draft-paper="file ${paper}"]`))
    await looks('the form of a draft')
    await walk.picture('1 what it reads', page)
    await press(page.locator('[data-begin-draft]'))
    await expect(card(page)).toBeVisible({ timeout: 30_000 })
    await isIn(page, 'asking')
    return /\/run\/([0-9a-f-]{36})/.exec(page.url())![1]!
  })
  await walk.step({ what: 'it asks what it cannot know, and has an answer for everything else', task: 'DRF-2' }, async () => {
    await expect(page.locator('[data-numbers] [data-number]').filter({ hasText: 'Umsatz' })).toContainText('v_sales_month')
    await looks('a draft that asks')
    await walk.picture('2 it asks', page)
    for (const name of ['v_margin', 'KNA1']) await press(openQuestion(page).getByRole('button', { name, exact: true }))
    await isIn(page, 'done')
    const { numbers, questions } = await readRun(page, org, run)
    // without a place there is no proposal, each one was tried or says why not, and what is left out says why
    expect(numbers.filter(({ state, places, tried, notTried, why }) => places.length === 0 || (state === 'left' ? why === null : tried === null && notTried === null))).toEqual([])
    expect(questions.filter(({ answer }) => answer === null)).toEqual([])
    await walk.picture('3 the draft', page)
  })
  await walk.step({ what: 'she reads and approves', task: 'DRF-1' }, async () => {
    for (let left = (await readRun(page, org, run)).openDrafts; left > 0;) {
      await page.goto(pathOf(org, `/run/${run}`))
      await expect(card(page)).toBeVisible()
      await press(page.locator('[data-group-decide]').first())
      await expect(page.locator('[data-entry-card]').first()).toBeVisible()
      await press(page.locator('[data-decide="approve"]').first())
      const before = left
      await expect.poll(async () => (left = (await readRun(page, org, run)).openDrafts), { timeout: 30_000 }).toBeLessThan(before)
    }
    // a word of the handbook stands in the map with the sentence and its document
    expect(JSON.stringify((await readEntry(page, org, 'word/key-account')).content)).toContain('more than one shop')
  })
  await walk.step({ what: 'the dbt model of her team comes in, and she takes their turnover', task: 'DRF-4' }, async () => {
    await page.goto(pathOf(org, '/model'))
    await page.locator('[data-model-input="files"]').setInputFiles({ name: 'sales.yml', mimeType: 'application/yaml', buffer: Buffer.from(DBT) })
    await press(page.locator('[data-model-next]'))
    await expect(page.locator('[data-model-step="2"]')).toBeVisible()
    await press(page.locator('[data-model-pair="umsatz"] [data-model-choose="theirs"]'))
    await looks('a model beside the map')
    await walk.picture('4 a model that she has', page)
    await press(page.locator('[data-model-take]'))
    await expect(page.locator('[data-model-step="3"]')).toBeVisible()
    await press(page.locator('[data-model-try]'))
    await expect(page.locator('[data-model-works="2"]')).toBeVisible({ timeout: 90_000 })
    await walk.picture('5 each number is tried', page)
    for (const key of ['number/umsatz', 'number/orders-made']) {
      await openEntry(page, org, key)
      const take = page.locator('[data-entry-part="proposals"] [data-decide="take"]')
      if (await take.count() > 0) await press(take.first())
      // what it gave before and what it gives now stand side by side before anybody approves
      const change = page.locator('[data-values-ask], [data-values="said"]').first()
      await expect(change).toBeVisible({ timeout: 30_000 })
      if (await change.getAttribute('data-values-ask') !== null) await press(change)
      await expect(page.locator('[data-values="said"]')).toBeVisible({ timeout: 30_000 })
      if (key === 'number/umsatz') await walk.picture('6 what this changes', page)
      await press(page.locator('[data-decide="approve"]').first())
      await expect.poll(async () => (await readEntry(page, org, key)).state, { timeout: 30_000 }).toBe('approved')
    }
    expect((await readEntry(page, org, 'number/umsatz')).content.formula).toBe('sum(net)')
    expect(await undecided(page, org)).toEqual([])
  })
  const wrong = await walk.step({ what: 'the turnover is wrong, and she says so', task: 'DRF-5' }, async () => {
    await openAsk(page, org)
    const one = await ask(page, QUESTION)
    await ended(one, 'card')
    await expect(one.locator('[data-answer-number]')).toContainText(euros(TURNOVER.ofAll))
    await press(button(one))
    await dialog(page).locator('[data-wrong-words]').fill('Orders that were cancelled are in it.')
    await dialog(page).locator('[data-wrong-number]').fill((TURNOVER.real / 100).toFixed(2))
    await looks('what is wrong')
    await walk.picture('7 this is wrong', page)
    await press(dialog(page).locator('[data-send-wrong]'))
    await expect(one.locator('[data-answer-card] [data-wrong-state]')).toHaveAttribute('data-wrong-state', 'found', { timeout: 90_000 })
    return (await one.getAttribute('data-asked'))!
  })
  await walk.step({ what: 'the agent knows why, and she takes its change', task: 'DRF-5' }, async () => {
    await page.goto(`/o/${org.slug}/map/quality`)
    await expect(wrongs(page)).toHaveAttribute('data-wrong-state', 'found')
    await expect(wrongs(page).locator('[data-wrong-entry-changes="number/umsatz"]')).toContainText('cancelled')
    await looks('what the agent proposes')
    await walk.picture('8 what the agent proposes', page)
    await press(wrongs(page).locator('[data-wrong-look]'))
    // nothing counts before a person said yes
    expect((await readEntry(page, org, 'number/umsatz')).content.where ?? null).toBeNull()
    await press(page.locator('[data-entry-part="proposals"] [data-decide="take"]'))
    await expect(page.locator('[data-values="said"]')).toBeVisible({ timeout: 30_000 })
    await press(page.locator('[data-decide="approve"]').first())
    await expect.poll(async () => { const { state, content } = await readEntry(page, org, 'number/umsatz'); return [state, content.where] }, { timeout: 30_000 }).toEqual(['approved', `state != "cancelled"`])
  })
  await walk.step({ what: 'she asks again, and it is right', task: 'DRF-5' }, async () => {
    await openAsk(page, org)
    const one = await ask(page, QUESTION)
    await ended(one, 'card')
    await expect(one.locator('[data-answer-number]')).toContainText(euros(TURNOVER.real))
    await looks('the right answer')
    await walk.picture('9 the right answer', page)
  })
  return wrong
}

test('from two systems, a handbook and a dbt model to a map that answers, and a wrong answer makes it better', async ({ page, org, scriptedModel }) => {
  test.setTimeout(300_000)
  const walk = new Walk('The agent drafts, people decide')
  walk.begin()
  systems = await twoSystems(page, org, WITH_NUMBERS)
  await noMapTours(page, org)
  await useModel(org, await scriptedModel(model))
  await page.setViewportSize(WIDE)
  const began = performance.now()
  await walkThrough(page, org, walk, click)
  const seconds = Math.round((performance.now() - began) / 1_000)
  const { entries } = await platformClient(page.request).call('companyMap.list', { params: { orgId: org.id }, query: { limit: 100 } })
  walk.fact('What is in the map, and nobody wrote any of it', String(entries.length))
  walk.fact('From the first page to the right answer, without the time to read', `${seconds} s`)
  walk.write('the-agent-drafts-people-decide')
  expect(entries.length).toBeGreaterThanOrEqual(10)
  expect(seconds).toBeLessThan(GOAL_SECONDS)
})

test('the same on a phone and with the keyboard alone', async ({ page, org, scriptedModel }) => {
  test.setTimeout(300_000)
  const walk = new Walk('The agent drafts, people decide, on a phone and with the keyboard')
  walk.begin()
  systems = await twoSystems(page, org, WITH_NUMBERS)
  await noMapTours(page, org)
  await useModel(org, await scriptedModel(model))
  await page.setViewportSize({ width: 390, height: 844 })
  await walkThrough(page, org, walk, byKey)
  walk.write('the-agent-drafts-on-a-phone')
})

test('somebody without the right is offered nothing of it, and every address is closed; with the switch off it is so for everybody', async ({ page, org, browser, addMember, consoleGuard }) => {
  test.setTimeout(180_000)
  consoleGuard.allow(/status of (403|404)/)
  await addMember(org, 'viewer@acme.test', 'viewer')
  systems = await twoSystems(page, org, WITH_NUMBERS)
  await noMapTours(page, org)
  const run = await begin(page, org)
  await isIn(page, 'asking')
  const routes = (client: ReturnType<typeof platformClient>) => {
    const params = { orgId: org.id }
    return [
      client.call('companyMap.draftRuns.list', { params, query: {} }).then(({ runs }) => `list ${runs.length}`),
      client.call('companyMap.draftRuns.get', { params: { ...params, runId: run } }).then(() => 'get'),
      client.call('companyMap.draftRuns.stop', { params: { ...params, runId: run }, body: {} }).then(() => 'stop'),
    ].map((one) => one.catch((error: { status?: number }) => error.status ?? 0))
  }
  /** Whatever is not refused by the server. */
  const notRefused = async (by: Page) => (await Promise.all(routes(platformClient(by.request)))).filter((one) => one !== 403 && one !== 404)
  await asPerson(browser, org, 'viewer@acme.test', async (viewer) => {
    await viewer.goto(pathOf(org))
    await expect(viewer.locator('[data-may-not-draft]')).toBeVisible({ timeout: 30_000 })
    await expect(viewer.locator('[data-new-draft], [data-model-open], [data-run]')).toHaveCount(0)
    for (const at of [`/run/${run}`, '/new', '/model']) {
      await viewer.goto(pathOf(org, at))
      await expect(viewer.locator('main')).toBeVisible()
      await expect(viewer.locator('[data-run-card], [data-begin-draft], [data-model-input]')).toHaveCount(0)
      await expect(viewer.locator('main')).not.toContainText('v_sales_month')
    }
    // the list is there for everybody in the map, and for somebody who may ask neither system it is empty
    expect(await notRefused(viewer)).toEqual(['list 0'])
  })
  await setCompanyMap(page, org, false)
  await page.goto(pathOf(org, `/run/${run}`))
  await expect(page.locator('main')).toBeVisible()
  await expect(card(page)).toHaveCount(0)
  expect(await notRefused(page)).toEqual([])
})
