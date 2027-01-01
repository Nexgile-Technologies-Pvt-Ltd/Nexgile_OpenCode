/**
 * The corner cases of the walks through the company map (PRV-6, docs/cloud/walks.md), on the local stack: an update of the platform in the middle of a form, a question and a draft; only some of the
 * switches on; and an organisation with 500 people.
 */
import type { CompanyMapList } from '@nexgile/platform-client'
import type { Page } from '@playwright/test'
import type { FakeResponder } from '../../electron/e2e/support/fake-llm-server.ts'
import { renewPlatform } from './support/admin.ts'
import { alone } from './support/alone.ts'
import { expectNoSeriousViolations } from './support/axe.ts'
import { ask, asked, call, ended, line, noMapTours, openAsk, resultsOf, setCompanyMap, useModel } from './support/company-map-ask.ts'
import { begin as beginEntry, entriesPath, field, readEntry } from './support/company-map.ts'
import { begin, card, closeSystems, isIn, openQuestion, readRun, twoSystems, type TwoSystems } from './support/company-map-drafts.ts'
import { setDatabases } from './support/databases.ts'
import { expect, signInAs, test, type TestOrg } from './support/fixtures.ts'
import { hasLoaded } from './support/layout.ts'
import { STAGING_DIR } from './support/people.ts'
import { platformClient } from './support/platform.ts'

const WIDE = { width: 1440, height: 900 }
/** While the platform is away every request fails, and the browser says so. */
const AWAY = /status of (?:50\d|401|409)|Failed to load resource|net::ERR|WebSocket|EventSource/

let systems: TwoSystems | undefined
test.beforeEach(() => { test.skip(!!STAGING_DIR(), 'it changes two switches and starts the platform again, which the staging run may not') })
test.afterEach(async ({ page, org }) => {
  await page.goto('about:blank').catch(() => {})
  await signInAs(page, org.owner.email, '/account')
  await closeSystems(page, org, systems)
  systems = undefined
})

const keysOf = async (page: Page, org: TestOrg): Promise<string[]> => {
  const keys: string[] = []
  for (let after: string | null = null; ;) {
    const { entries, next }: CompanyMapList = await platformClient(page.request).call('companyMap.list', { params: { orgId: org.id }, query: { ...(after !== null && { after }) } })
    keys.push(...entries.map(({ kind, id }) => `${kind}/${id}`))
    if (next === null) return keys
    after = next
  }
}

test('an update in the middle: what is typed stays, a draft goes on, and a question can be asked again', async ({ page, org, scriptedModel, consoleGuard }) => {
  test.setTimeout(420_000)
  consoleGuard.allow(AWAY)
  systems = await twoSystems(page, org)
  await noMapTours(page, org)
  await page.setViewportSize(WIDE)
  const { crm } = systems
  let isSlow = true
  const model: FakeResponder = (body) => (resultsOf(body) > 0 ? call('cannot_answer', { reasons: [{ why: 'other' }], closest: [] })
    : { ...call('count', { source: 'CRM', sql: 'select count(*) as n from sys_co.deals', check_sql: 'select sum(n) as n from (select stage, count(*) as n from sys_co.deals group by stage) c', row: 'last', unit: 'deals', checked_how: 'As the sum of the stages' }), ...(isSlow && { delayMs: 60_000 }) })
  await useModel(org, await scriptedModel(model))
  expect(crm).not.toBe('')

  await alone(async () => {
    // ---- a form: the update comes while somebody writes, and they press Save while nothing answers ----
    const description = 'What comes in on one day.\nAlso <b>abroad</b>.'
    await beginEntry(page, org, 'word', 'Takings', description)
    const save = page.locator('[data-write-save="draft"]')
    await renewPlatform(async () => { await save.click() })
    await expect(field(page, 'title').or(page.locator('[data-entry-card]')).first()).toBeVisible()
    // it was saved by itself when the platform was back, or the text is still there and the same button saves it
    await expect(async () => {
      if (await save.isVisible()) {
        await expect(field(page, 'description')).toHaveValue(description)
        if (await save.isEnabled()) await save.click()
      }
      await expect(page.locator('[data-entry-card]')).toBeVisible({ timeout: 2_000 })
    }).toPass({ timeout: 60_000 })
    expect((await readEntry(page, org, 'word/takings')).content).toMatchObject({ title: 'Takings', description })
    expect((await keysOf(page, org)).filter((key) => key.startsWith('word/'))).toEqual(['word/takings'])

    // ---- a draft: the update comes while the agent reads the tables ----
    const run = await begin(page, org)
    await renewPlatform()
    await expect(openQuestion(page)).toHaveCount(1, { timeout: 120_000 })
    // and once more, while it waits for an answer
    await renewPlatform()
    await openQuestion(page).getByRole('button', { name: 'KNA1', exact: true }).click()
    await expect(async () => {
      const again = openQuestion(page).getByRole('button', { name: 'KNA1', exact: true })
      if (await again.count() > 0 && await again.isEnabled()) await again.click({ timeout: 2_000 })
      expect((await readRun(page, org, run)).state).toBe('done')
    }).toPass({ timeout: 90_000 })
    await page.reload()
    await isIn(page, 'done')
    const keys = await keysOf(page, org)
    expect(new Set(keys).size).toBe(keys.length)
    expect(keys.filter((key) => key.startsWith('object/')).sort()).toEqual(['object/account', 'object/deal', 'object/kna1', 'object/vbak'])

    // ---- a question: the update comes while the model thinks ----
    const question = 'How many deals do we have?'
    await openAsk(page, org)
    const one = await ask(page, question)
    await expect(one).toHaveAttribute('data-asked-state', 'asking')
    isSlow = false
    await renewPlatform()
    await expect(asked(page).filter({ hasText: question }).last()).toHaveAttribute('data-asked-state', /card|failed|stopped/, { timeout: 90_000 })
    if (await asked(page).filter({ hasText: question }).last().getAttribute('data-asked-state') !== 'card') {
      await openAsk(page, org)
      await ended(await ask(page, question), 'card')
    }
    await expect(asked(page).filter({ hasText: question }).last().locator('[data-answer-number]')).toContainText('600')
    await expect(line(page)).toBeEnabled()
  }, { extend: (ms) => test.setTimeout(test.info().timeout + ms) })
  await expect(card(page)).toHaveCount(0)
})

/** Every page of the map, also those that no tab names. */
async function everyPage(page: Page, org: TestOrg): Promise<string[]> {
  await page.goto(`/o/${org.slug}/map`)
  await expect(page.locator('[data-map-tab]').first()).toBeVisible({ timeout: 60_000 })
  const tabs = await page.locator('[data-map-tab]').evaluateAll((all) => all.map((one) => one.getAttribute('data-map-tab')!))
  return [...tabs, 'drafts/new', 'entries?page=new', 'entries?page=new&make=word', 'example']
}

test('only some switches on: the map without databases, and databases without the map', async ({ page, org }) => {
  test.setTimeout(300_000)
  await page.setViewportSize(WIDE)
  const broken: string[] = []
  page.on('response', (response) => { if (new URL(response.url()).pathname.startsWith('/api/') && response.status() >= 400) broken.push(`${response.status()} ${response.request().method()} ${new URL(response.url()).pathname.replace(org.id, 'ORG')}`) })

  // ---- the map alone, from the first day on: each page opens, and none asks for what is not there ----
  await setCompanyMap(page, org, true)
  const visit = async (pages: readonly string[], when: string) => {
    for (const at of pages) {
      await page.goto(`/o/${org.slug}/map/${at}`)
      await expect(page.getByRole('heading', { level: 1 }), at).toBeVisible({ timeout: 60_000 })
      await hasLoaded(page)
      await expectNoSeriousViolations(page)
      expect(broken.splice(0), `${when}: ${at}`).toEqual([])
    }
  }
  await visit(await everyPage(page, org), 'nothing connected')
  expect(await page.locator('a[href$="/settings/data"], a[href*="/settings/databases"]').count()).toBe(0)

  // ---- a map with entries whose databases are switched off later ----
  systems = await twoSystems(page, org)
  await begin(page, org)
  await expect(openQuestion(page)).toHaveCount(1, { timeout: 60_000 })
  // what was found is in the map before the databases go, also where the machine has much to do
  await expect.poll(async () => (await keysOf(page, org)).length, { timeout: 60_000 }).toBeGreaterThan(0)
  await setDatabases(page.request, org, false)
  broken.splice(0)
  await visit(await everyPage(page, org), 'databases switched off')
  await page.goto(entriesPath(org))
  await expect(page.locator('[data-map-row]').first()).toBeVisible()

  // ---- databases without the map: no link, no page, no route, and a database is as it was ----
  await Promise.all([setDatabases(page.request, org, true), setCompanyMap(page, org, false)])
  broken.splice(0)
  await page.goto(`/o/${org.slug}/home`)
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
  expect(await page.locator(`a[href*="/o/${org.slug}/map"]`).count()).toBe(0)
  await page.goto(`/o/${org.slug}/settings/databases`)
  await expect(page.getByText('CRM', { exact: true }).first()).toBeVisible({ timeout: 30_000 })
  await expect(page.locator('main')).not.toContainText(/company map/i)
  await hasLoaded(page)
  expect(broken.splice(0)).toEqual([])
})
