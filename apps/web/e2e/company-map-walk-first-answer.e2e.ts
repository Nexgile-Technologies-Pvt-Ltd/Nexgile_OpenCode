/**
 * The first walk through the company map (PRV-6, docs/cloud/walks.md), on the local stack: from nothing to the first answer. Olivia has a CRM, an ERP and an empty map. She connects both on their
 * page, lets the agent draft, answers what it asks, decides, and asks what only both together can answer. All of it is done on the pages, and the number on the card is held against what this test
 * counted by itself.
 *
 * The same once more in German, on a phone and with the keyboard alone, and by one person in a space of their own, where nobody else is asked anything.
 *
 * Each step leaves a picture and its time in `NEXGILE_E2E_PICTURES`.
 */
import type { Locator, Page } from '@playwright/test'
import { offeredToolName, type FakeResponder } from '../../electron/e2e/support/fake-llm-server.ts'
import { expectNoSeriousViolations } from './support/axe.ts'
import { ask, call, ended, noMapTours, setCompanyMap, useModel } from './support/company-map-ask.ts'
import { card, isIn, OF_OPEN_DEALS, openQuestion, openSystems, readRun, runOf } from './support/company-map-drafts.ts'
import { closeShop, setDatabases, type Shop } from './support/databases.ts'
import { dialog, field, pathOf as databasesPath, unsaved, WIDE } from './support/databases-page.ts'
import { expect, signInAs, signInNew, test, type TestOrg } from './support/fixtures.ts'
import { englishLeft, setLanguages, waitsForItsWords } from './support/languages.ts'
import { hasLoaded, layoutProblems } from './support/layout.ts'
import { freshOwner } from './support/notifications.ts'
import { STAGING_DIR } from './support/people.ts'
import { platformClient } from './support/platform.ts'
import { Walk } from './walks/walk.ts'

// The language is the person's: one that other tests sign in with too would read German in the middle of them
test.use({ orgOwner: freshOwner('map-walk') })

/** An hour for a person, with the time to read. The pages themselves may take a small part of it. */
const GOAL_SECONDS = 300
const QUESTION = 'What are the orders worth of customers with whom we have an open deal?'
/** With the names that the draft gave them. */
const QUERY = `select sum(o.NETWR) as worth from vbak o join customer c on c.KUNNR = o.KUNNR where exists (select 1 from deal d where d.belongs = c.id and d.stage = 'open')`

let shops: Shop[] = []
test.beforeEach(() => { test.skip(!!STAGING_DIR(), 'it changes two switches, which the staging run may not') })
test.afterEach(async ({ page, org }) => {
  await page.goto('about:blank').catch(() => {})
  await signInAs(page, org.owner.email, '/account')
  await Promise.all([setCompanyMap(page, org, false), setDatabases(page.request, org, false)])
  for (const shop of shops) await closeShop(shop)
  shops = []
})

/** How somebody presses a button: with the mouse, or from the keyboard, where it also has to be reached. */
type Press = (what: Locator) => Promise<void>
const click: Press = (what) => what.click()
const byKey: Press = async (what) => {
  await expect(what).toBeEnabled()
  await what.focus()
  await expect(what).toBeFocused()
  const isBox = await what.evaluate((one) => one.matches('input[type="checkbox"], [role="switch"]'))
  await what.page().keyboard.press(isBox ? 'Space' : 'Enter')
}
/** Who walks, and what is looked at wherever they are. */
interface Walker { press: Press; names: readonly [crm: string, erp: string]; question: string; looks?: (where: string) => Promise<void> }

const step = (page: Page, name: string) => page.locator(`[data-first-step="${name}"]`)
const overview = async (page: Page, org: TestOrg) => { await page.goto(`/o/${org.slug}/map`); await expect(page.locator('[data-map-first]')).toBeVisible({ timeout: 60_000 }) }

/** A database on its page: its address, its account, and what agents may see of it. */
async function connects(page: Page, org: TestOrg, shop: Shop, name: string, about: string, { press, looks }: Walker): Promise<void> {
  await page.goto(databasesPath(org))
  await press(page.locator('[data-connect]'))
  await field(page, 'system').selectOption('postgresql')
  for (const [at, value] of Object.entries({ name, about, host: shop.host, port: shop.port, database: shop.database, user: shop.user, password: shop.password })) await field(page, at).fill(String(value))
  await press(dialog(page, 'data-connect').locator('[data-more] summary'))
  await press(dialog(page, 'data-connect').locator('[data-switch="plain"]'))
  await looks?.('the form of a database')
  await press(dialog(page, 'data-connect').locator('[data-save]'))
  await expect(dialog(page, 'data-connect')).toHaveCount(0)
  await expect(page.locator('[data-check="no_write"][data-answer="yes"]')).toBeVisible({ timeout: 30_000 })
  await press(page.locator('[data-schema="sys_co"] input'))
  await looks?.('a database')
  await press(page.locator('[data-save-seen]'))
  await expect(unsaved(page)).toHaveCount(0)
}

async function fromNothing(page: Page, org: TestOrg, walk: Walk, walker: Walker): Promise<void> {
  const { press, names: [crm, erp], question, looks } = walker
  await walk.step({ what: 'the empty map says what to do first', task: 'PRV-5' }, async () => {
    await overview(page, org)
    await expect(step(page, 'sources')).toHaveAttribute('aria-current', 'step')
    await looks?.('the first page')
    await walk.picture('1 an empty map', page)
  })
  await walk.step({ what: 'the CRM and the ERP are connected', task: 'ONE-4' }, async () => {
    await connects(page, org, shops[0]!, crm, 'Our customers and the deals with them.', walker)
    await walk.picture('2 a database is connected', page)
    await connects(page, org, shops[1]!, erp, 'Customers and their orders.', walker)
    await overview(page, org)
    await expect(step(page, 'sources')).toContainText(crm)
    await expect(step(page, 'draft')).toHaveAttribute('aria-current', 'step')
    await walk.picture('3 both are there', page)
  })
  await walk.step({ what: 'the agent drafts, and asks what it cannot know', task: 'DRF-1', goalSeconds: 60 }, async () => {
    await press(step(page, 'draft').locator('[data-step-do]'))
    await expect(page.locator('[data-draft-source]')).toHaveCount(2)
    await looks?.('the form of a draft')
    await press(page.locator('[data-begin-draft]'))
    await expect(openQuestion(page)).toHaveCount(1, { timeout: 60_000 })
    await looks?.('a question of the agent')
    await walk.picture('4 the agent asks which table counts', page)
    await press(openQuestion(page).getByRole('button', { name: 'KNA1', exact: true }))
    await isIn(page, 'done')
    await looks?.('a draft')
    await walk.picture('5 the draft', page)
  })
  const run = runOf(page)
  await walk.step({ what: 'they read and approve', task: 'DRF-1' }, async () => {
    for (let left = (await readRun(page, org, run)).openDrafts; left > 0;) {
      await page.goto(`/o/${org.slug}/map/drafts/run/${run}`)
      await expect(card(page)).toBeVisible()
      await press(page.locator('[data-group-decide]').first())
      await expect(page.locator('[data-entry-card]')).toBeVisible()
      await looks?.('a proposal')
      await press(page.locator('[data-decide="approve"]').first())
      const before = left
      await expect.poll(async () => (left = (await readRun(page, org, run)).openDrafts), { timeout: 30_000 }).toBeLessThan(before)
    }
    await walk.picture('6 everything is decided', page)
  })
  await walk.step({ what: 'the first answer over both systems', task: 'ACR-3', goalSeconds: 30 }, async () => {
    await page.goto(`/o/${org.slug}/map/ask`)
    const one = await ask(page, question)
    await ended(one, 'card')
    await expect(one.locator('[data-answer-number]')).toContainText(new Intl.NumberFormat(await page.locator('html').getAttribute('lang') ?? 'en', { minimumFractionDigits: 0 }).format(OF_OPEN_DEALS.worth))
    await expect(one.locator('[data-asked-source]')).toHaveText(`${crm}, ${erp}`)
    await press(one.locator('[data-worked-out-of]'))
    await expect(one.locator('[data-worked-out] [data-plan="ok"]')).toBeVisible()
    await looks?.('an answer')
    await walk.picture('7 the first answer', page)
  })
}
/** It has nothing to add to what the programs found, and knows how the question is asked with the names of the map. */
const model: FakeResponder = (body) => (offeredToolName(body, /^write_tables$/) ? call('finish', {})
  : call('count_with_map', { query: QUERY, check_query: null, no_check: 'The map says how it is counted', row: 'last', value_column: null, unit: 'EUR' }))

test('from nothing to the first answer over two systems', async ({ page, org, scriptedModel }) => {
  test.setTimeout(300_000)
  const walk = new Walk('From nothing to the first answer')
  walk.begin()
  shops = await openSystems()
  await Promise.all([setDatabases(page.request, org, true), setCompanyMap(page, org, true)])
  await noMapTours(page, org)
  await useModel(org, await scriptedModel(model))
  await page.setViewportSize(WIDE)
  const began = performance.now()
  await fromNothing(page, org, walk, { press: click, names: ['CRM', 'ERP'], question: QUESTION })
  const seconds = Math.round((performance.now() - began) / 1_000)
  walk.fact('From the empty map to the answer, without the time to read', `${seconds} s`)
  walk.write('from-nothing-to-the-first-answer')
  expect(seconds).toBeLessThan(GOAL_SECONDS)
})

/** What people and systems wrote: names of databases, tables and entries, and what is asked. */
const THEIRS = 'h1, h2, h3, select, dd, td, [data-draft-source], [data-group], [data-asks], [data-of-draft], [data-asked-question], [data-worked-out], [data-schema], [data-table-row]'
/** What the made-up people and the scripted model wrote themselves, in English. */
const WRITTEN = new Set(['Our customers and the deals with them.', 'Companies that buy from us', 'Account', 'The map says how it is counted'])

test('the same in German, on a phone and with the keyboard alone', async ({ page, org, scriptedModel }) => {
  test.setTimeout(420_000)
  const walk = new Walk('From nothing to the first answer, in German, on a phone, with the keyboard')
  walk.begin()
  shops = await openSystems()
  await Promise.all([setDatabases(page.request, org, true), setCompanyMap(page, org, true), setLanguages(page.request, org, true)])
  await noMapTours(page, org)
  await platformClient(page.request).call('me.update', { body: { language: 'de' } })
  await useModel(org, await scriptedModel(model))
  await page.setViewportSize({ width: 390, height: 844 })
  const found: string[] = []
  const looked = new Set<string>()
  const looks = async (where: string) => {
    if (looked.has(where)) return
    looked.add(where)
    await hasLoaded(page)
    await expect(page.locator('html')).toHaveAttribute('lang', 'de')
    for (const text of await englishLeft(page, 'de', THEIRS)) if (!WRITTEN.has(text)) found.push(`${where}: in English, ${text}`)
    for (const text of await waitsForItsWords(page, 'de', THEIRS)) found.push(`${where}: not translated, ${text}`)
    for (const { kind, text, where: at } of await layoutProblems(page)) if (kind !== 'cut hint') found.push(`${where}: ${kind}, ${text} (${at})`)
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), where).toBeLessThanOrEqual(0)
    await expectNoSeriousViolations(page)
  }
  try {
    await fromNothing(page, org, walk, { press: byKey, names: ['Vertrieb Süd', 'Warenwirtschaft'], question: 'Was sind die Bestellungen der Kunden mit offenem Geschäft wert?', looks })
  } finally {
    await platformClient(page.request).call('me.update', { body: { language: null } })
    await setLanguages(page.request, org, false)
  }
  walk.write('from-nothing-in-german-on-a-phone')
  expect(found).toEqual([])
})

test('the same by one person in a space of their own: nobody else is asked, and no word is about an organisation', async ({ org, browser, scriptedModel }) => {
  test.setTimeout(300_000)
  const walk = new Walk('From nothing to the first answer, in a personal space')
  walk.begin()
  shops = await openSystems()
  const context = await browser.newContext({ viewport: WIDE })
  const page = await context.newPage()
  // somebody new, because a personal space outlives the test and this walk begins with an empty map
  const email = `prv6-${test.info().workerIndex}-${Date.now().toString(36)}@example.test`
  await signInNew(page, email, '/account')
  const client = platformClient(page.request)
  const { org: personal } = await client.call('me.personalSpace.create', {})
  const space: TestOrg = { ...org, id: personal.id, slug: personal.slug, name: personal.name, owner: { ...org.owner, email } }
  const found: string[] = []
  const looks = async (where: string) => {
    // the card of the walks tells of the people of a made-up company
    for (const text of await page.locator('main, [role="dialog"]').evaluateAll((all) => all.map((one) => { const walks = one.querySelector<HTMLElement>('[data-walks]'); return (one as HTMLElement).innerText.replace(walks?.innerText ?? '', '') }))) {
      const word = /[^\n]*(?:organisation|\bowners?\b|\badmins?\b|colleague|somebody else|everybody)[^\n]*/i.exec(text)
      if (word) found.push(`${where}: ${word[0]}`)
    }
  }
  try {
    await Promise.all([setDatabases(page.request, space, true), setCompanyMap(page, space, true)])
    await noMapTours(page, space)
    await useModel(space, await scriptedModel(model))
    await fromNothing(page, space, walk, { press: click, names: ['CRM', 'ERP'], question: QUESTION, looks })
    walk.write('from-nothing-in-a-personal-space')
    expect([...new Set(found)]).toEqual([])
  } finally {
    for (const { id } of (await client.call('data.list', { params: { orgId: space.id } })).items) await client.call('data.delete', { params: { orgId: space.id, connectionId: id } })
    await Promise.all([setDatabases(page.request, space, false), setCompanyMap(page, space, false)])
    await context.close()
  }
})
