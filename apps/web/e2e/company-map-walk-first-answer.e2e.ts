/**
 * The first walk through the company map (PRV-6, docs/cloud/walks.md), on the local stack: from nothing to the first answer. Olivia has a CRM, an ERP and an empty map. She connects both on their
 * page, lets the agent draft, answers what it asks, decides, and asks what only both together can answer. All of it is done on the pages, and the number on the card is held against what this test
 * counted by itself.
 *
 * Each step leaves a picture and its time in `NEXGILE_E2E_PICTURES`.
 */
import type { Page } from '@playwright/test'
import { offeredToolName } from '../../electron/e2e/support/fake-llm-server.ts'
import { ask, call, ended, noMapTours, setCompanyMap, useModel } from './support/company-map-ask.ts'
import { card, isIn, OF_OPEN_DEALS, openQuestion, openSystems, readRun, runOf } from './support/company-map-drafts.ts'
import { closeShop, setDatabases, type Shop } from './support/databases.ts'
import { dialog, field, pathOf as databasesPath, save, WIDE } from './support/databases-page.ts'
import { expect, signInAs, test, type TestOrg } from './support/fixtures.ts'
import { STAGING_DIR } from './support/people.ts'
import { Walk } from './walks/walk.ts'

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

const step = (page: Page, name: string) => page.locator(`[data-first-step="${name}"]`)
const overview = async (page: Page, org: TestOrg) => { await page.goto(`/o/${org.slug}/map`); await expect(page.locator('[data-map-first]')).toBeVisible({ timeout: 60_000 }) }

/** A database on its page: its address, its account, and what agents may see of it. */
async function connects(page: Page, org: TestOrg, shop: Shop, name: string, about: string): Promise<void> {
  await page.goto(databasesPath(org))
  await page.locator('[data-connect]').click()
  await field(page, 'system').selectOption('postgresql')
  for (const [at, value] of Object.entries({ name, about, host: shop.host, port: shop.port, database: shop.database, user: shop.user, password: shop.password })) await field(page, at).fill(String(value))
  await dialog(page, 'data-connect').locator('[data-more] summary').click()
  await dialog(page, 'data-connect').locator('[data-switch="plain"]').click()
  await dialog(page, 'data-connect').locator('[data-save]').click()
  await expect(dialog(page, 'data-connect')).toHaveCount(0)
  await expect(page.locator('[data-check="no_write"][data-answer="yes"]')).toBeVisible({ timeout: 30_000 })
  await page.locator('[data-schema="sys_co"] input').check()
  await save(page)
}

test('from nothing to the first answer over two systems', async ({ page, org, scriptedModel }) => {
  test.setTimeout(300_000)
  const walk = new Walk('From nothing to the first answer')
  walk.begin()
  shops = await openSystems()
  await Promise.all([setDatabases(page.request, org, true), setCompanyMap(page, org, true)])
  await noMapTours(page, org)
  // it has nothing to add to what the programs found, and knows how the question is asked with the names of the map
  await useModel(org, await scriptedModel((body) => (offeredToolName(body, /^write_tables$/) ? call('finish', {})
    : call('count_with_map', { query: QUERY, check_query: null, no_check: 'The map says how it is counted', row: 'last', value_column: null, unit: 'EUR' }))))
  await page.setViewportSize(WIDE)
  const began = performance.now()

  await walk.step({ what: 'the empty map says what to do first', task: 'PRV-5' }, async () => {
    await overview(page, org)
    await expect(step(page, 'sources')).toHaveAttribute('aria-current', 'step')
    await walk.picture('1 an empty map', page)
  })
  await walk.step({ what: 'the CRM and the ERP are connected', task: 'ONE-4' }, async () => {
    await connects(page, org, shops[0]!, 'CRM', 'Our customers and the deals with them.')
    await walk.picture('2 a database is connected', page)
    await connects(page, org, shops[1]!, 'ERP', 'Customers and their orders.')
    await overview(page, org)
    await expect(step(page, 'sources')).toContainText('CRM')
    await expect(step(page, 'draft')).toHaveAttribute('aria-current', 'step')
    await walk.picture('3 both are there', page)
  })
  await walk.step({ what: 'the agent drafts, and asks what it cannot know', task: 'DRF-1', goalSeconds: 60 }, async () => {
    await step(page, 'draft').locator('[data-step-do]').click()
    await expect(page.locator('[data-draft-source]')).toHaveCount(2)
    await page.locator('[data-begin-draft]').click()
    await expect(openQuestion(page)).toHaveCount(1, { timeout: 60_000 })
    await walk.picture('4 the agent asks which table counts', page)
    await openQuestion(page).getByRole('button', { name: 'KNA1', exact: true }).click()
    await isIn(page, 'done')
    await walk.picture('5 the draft', page)
  })
  const run = runOf(page)
  await walk.step({ what: 'Olivia reads and approves', task: 'DRF-1' }, async () => {
    for (let left = (await readRun(page, org, run)).openDrafts; left > 0;) {
      await page.goto(`/o/${org.slug}/map/drafts/run/${run}`)
      await expect(card(page)).toBeVisible()
      await page.locator('[data-group-decide]').first().click()
      await expect(page.locator('[data-of-draft]')).toBeVisible()
      await page.locator('[data-decide="approve"]').first().click()
      const before = left
      await expect.poll(async () => (left = (await readRun(page, org, run)).openDrafts), { timeout: 30_000 }).toBeLessThan(before)
    }
    await walk.picture('6 everything is decided', page)
  })
  await walk.step({ what: 'the first answer over both systems', task: 'ACR-3', goalSeconds: 30 }, async () => {
    await page.goto(`/o/${org.slug}/map/ask`)
    const one = await ask(page, QUESTION)
    await ended(one, 'card')
    await expect(one.locator('[data-answer-number]')).toContainText(new Intl.NumberFormat('en', { minimumFractionDigits: 0 }).format(OF_OPEN_DEALS.worth))
    await expect(one.locator('[data-asked-source]')).toHaveText('CRM, ERP')
    await one.locator('[data-worked-out-of]').click()
    await expect(one.locator('[data-worked-out] [data-plan="ok"]')).toBeVisible()
    await walk.picture('7 the first answer', page)
  })
  const seconds = Math.round((performance.now() - began) / 1_000)
  walk.fact('From the empty map to the answer, without the time to read', `${seconds} s`)
  walk.write('from-nothing-to-the-first-answer')
  expect(seconds).toBeLessThan(GOAL_SECONDS)
})
