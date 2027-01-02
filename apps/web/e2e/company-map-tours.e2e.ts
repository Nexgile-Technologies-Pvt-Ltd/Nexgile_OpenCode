/**
 * The two short tours of the company map (PRV-5, docs/agents/tours.md) on the local stack: the map as a graph, and Ask. Every step has its place on the page, and the card leaves it free.
 *
 * - Offered once, left in the middle and gone on with from Help in another browser, and never by itself again.
 * - Whoever may only read has no step about deciding. Where the switch is off there is no tour and nothing that could be asked about one.
 * - Beside them in Help stands the guide of the page that is open.
 *
 * How a tour behaves beside dialogs, words that are not saved and a slow service is the same code as in Studio: `studio/tours.e2e.ts`. What is kept, and for whom:
 * `apps/platform-api/src/company-map/__tests__/tours.integration.ts`.
 */
import type { Locator, Page } from '@playwright/test'
import type { CompanyMapTourName } from '@nexgile/platform-client'
import { MAP_TABS } from '../src/company-map/tabs.ts'
import { MAP_TOURS } from '../src/company-map/tours/tours.ts'
import { expectNoSeriousViolations } from './support/axe.ts'
import { answersWith, ask, askable, counted, ended, pathOf, setCompanyMap, useModel } from './support/company-map-ask.ts'
import { ORDER, sendDrafts, TURNOVER } from './support/company-map.ts'
import { closeShop, setDatabases, type Shop } from './support/databases.ts'
import { type AddMember, expect, signInAs, test, type TestOrg } from './support/fixtures.ts'
import { STAGING_DIR } from './support/people.ts'
import { platformClient } from './support/platform.ts'
import { en } from './support/session-checks.ts'
import { expectNoSidewaysScroll } from './studio/support/studio.ts'

let shop: Shop | undefined
test.beforeEach(async ({ page, org }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  ;({ shop } = await askable(page, org))
})
test.afterEach(async ({ page, org }) => {
  await page.goto('about:blank').catch(() => {})
  await signInAs(page, org.owner.email, '/account')
  await Promise.all([setCompanyMap(page, org, false), setDatabases(page.request, org, false)])
  if (shop) await closeShop(shop)
  shop = undefined
})

/** Somebody new: a tour is offered once to a person, and the other tests share theirs. */
async function newPerson(page: Page, org: TestOrg, addMember: AddMember, path: string): Promise<string> {
  const email = `prv5-${test.info().workerIndex}-${Date.now().toString(36)}@example.test`
  await addMember(org, email, 'editor')
  await signInAs(page, email, path)
  return email
}

type Press = 'start' | 'later' | 'never' | 'back' | 'next' | 'done' | 'goOn' | 'close'
const graphPath = (org: { slug: string }): string => `/o/${org.slug}/map/graph`
const card = (page: Page, kind?: 'offer' | 'step' | 'away'): Locator => page.locator(kind ? `[data-tour-card="${kind}"]` : '[data-tour-card]')
const press = (page: Page, name: Press): Promise<void> => card(page).locator(`[data-tour-press="${name}"]`).click()
const place = (page: Page): Locator => page.locator('[data-tour-place]')
const inHelp = (page: Page, tour: CompanyMapTourName): Locator => page.locator(`[data-help-entry="tour-${tour}"]`)
const openHelp = (page: Page): Promise<void> => page.locator('[data-help-menu]').click()
const titleOf = (tour: CompanyMapTourName): string => en(MAP_TOURS.find(({ id }) => id === tour)!.title)

/** The step is there with its place, and the card lies on little of it. */
async function at(page: Page, tour: CompanyMapTourName, id: string, [number, of]: readonly [number, number]): Promise<void> {
  await expect(page.locator(`[data-tour-step="${id}"]`), `step ${id}`).toBeVisible({ timeout: 20_000 })
  await expect(card(page).getByRole('heading')).toHaveText(`${number} of ${of} · ${titleOf(tour)}`)
  await expect(place(page), `the place of ${id}`).toHaveCount(1)
  await expect(place(page)).toBeInViewport()
  await expect.poll(() => page.evaluate(() => {
    const [a, b] = ['[data-tour-place]', '[data-tour-card]'].map((one) => document.querySelector(one)?.getBoundingClientRect())
    if (!a || !b) return 1
    const across = Math.min(a.right, b.right, innerWidth) - Math.max(a.left, b.left, 0)
    const down = Math.min(a.bottom, b.bottom, innerHeight) - Math.max(a.top, b.top, 0)
    return (Math.max(0, across) * Math.max(0, down)) / (a.width * a.height)
  }), { message: `the card on the place of ${id}` }).toBeLessThan(0.35)
}
async function walk(page: Page, tour: CompanyMapTourName, ids: readonly string[], look: (id: string) => Promise<void> = async () => {}): Promise<void> {
  for (const [index, id] of ids.entries()) {
    await at(page, tour, id, [index + 1, ids.length])
    await look(id)
    await press(page, index === ids.length - 1 ? 'done' : 'next')
  }
  await expect(card(page)).toHaveCount(0)
}
const inBothThemes = async (page: Page): Promise<void> => {
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectNoSeriousViolations(page)
  }
}
const kept = (page: Page, orgId: string) => platformClient(page.request).call('companyMapTours.list', { params: { orgId } })

test('the tour of the graph comes once, is left in the middle and goes on from Help in another browser', async ({ page, org, browser, addMember }) => {
  await addMember(org, 'viewer@acme.test', 'viewer')
  await sendDrafts(page, org, [{ kind: 'object', content: ORDER }, { kind: 'number', content: TURNOVER }, { kind: 'word', content: { id: 'takings', title: 'Takings', means: 'number/turnover', words: ['revenue'] } }])
  await page.setViewportSize({ width: 1440, height: 900 })
  const email = await newPerson(page, org, addMember, graphPath(org))
  await expect(card(page, 'offer')).toContainText(en('companyMap.tours.graph.about'), { timeout: 60_000 })
  await expect(page.locator('[data-map-view]')).toBeVisible()
  await inBothThemes(page)
  await press(page, 'start')
  await at(page, 'map_graph', 'picture', [1, 6])
  await page.screenshot({ path: test.info().outputPath('graph.png') })
  await press(page, 'next')
  await at(page, 'map_graph', 'find', [2, 6])
  // what the card says can be done while it stands there
  await place(page).locator('input').or(place(page)).first().fill('turn')
  await expect(page.locator('[data-found]').first()).toHaveAttribute('data-found', 'number/turnover')
  await page.keyboard.press('Escape')
  await press(page, 'next')
  await at(page, 'map_graph', 'show', [3, 6])
  await press(page, 'close')
  await expect(card(page)).toHaveCount(0)
  await expect.poll(async () => (await kept(page, org.id)).tours.find(({ tour }) => tour === 'map_graph')?.step).toBe('show')
  await page.reload()
  await expect(page.locator('[data-map-view]')).toBeVisible({ timeout: 60_000 })
  await openHelp(page)
  await expect(inHelp(page, 'map_graph')).toHaveText(en('companyMap.tours.help.graphGoOn'))
  await expect(card(page)).toHaveCount(0)

  const other = await browser.newContext({ viewport: { width: 390, height: 844 } })
  try {
    const phone = await other.newPage()
    await signInAs(phone, email, graphPath(org))
    await expect(phone.locator('[data-map-view]')).toBeVisible({ timeout: 60_000 })
    await openHelp(phone)
    await inHelp(phone, 'map_graph').click()
    // a phone has no room for what the lines mean, so there is no step about it
    await at(phone, 'map_graph', 'show', [3, 5])
    await expectNoSidewaysScroll(phone, 'a step of the tour on a phone')
    await press(phone, 'back')
    await press(phone, 'back')
    await walk(phone, 'map_graph', ['picture', 'find', 'show', 'as', 'decide'], async (id) => {
      await phone.screenshot({ path: test.info().outputPath(`phone-${id}.png`) })
      if (id === 'picture' || id === 'decide') await inBothThemes(phone)
    })
    // it was seen to its end: Help begins at the front again
    await openHelp(phone)
    await expect(inHelp(phone, 'map_graph')).toHaveText(en('companyMap.tours.help.graph'))
  } finally {
    await other.close()
  }

  // somebody who may only read: what counts for them is not there yet, so the page shows its first steps and no tour
  const theirs = await browser.newContext({ viewport: { width: 1440, height: 900 } })
  try {
    const reader = await theirs.newPage()
    await signInAs(reader, 'viewer@acme.test', graphPath(org))
    await expect(reader.locator('[data-company-map]')).toBeVisible({ timeout: 60_000 })
    await expect(reader.locator('[data-map-view]')).toHaveCount(0)
    await expect(card(reader)).toHaveCount(0)
  } finally {
    await theirs.close()
  }
})

test('the tour of Ask says first that nobody can ask yet, then leads through a question, and nobody who said no gets another one', async ({ page, org, addMember, scriptedModel }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await newPerson(page, org, addMember, pathOf(org))
  // without a model there is nothing to show, so nothing is offered, and Help has a tour that says what is missing
  await expect(page.locator('[data-waits]')).toBeVisible({ timeout: 60_000 })
  await openHelp(page)
  await inHelp(page, 'map_ask').click()
  await expect(page.locator('[data-tour-step="line"]')).toContainText(en('companyMap.tours.ask.notYet'))
  await expect(place(page)).toHaveAttribute('data-waits', /.*/)
  await press(page, 'close')

  await useModel(org, await scriptedModel(answersWith([['How many customers do we have', counted()]])))
  await page.goto(pathOf(org))
  await expect(page.locator('[data-ask-line="new"]')).toBeVisible({ timeout: 60_000 })
  await expect(card(page)).toHaveCount(0)
  await ended(await ask(page, 'How many customers do we have?'), 'card')
  await openHelp(page)
  await inHelp(page, 'map_ask').click()
  await expect(card(page, 'step')).toBeVisible()
  const ids = await page.locator('[data-examples]').isVisible() ? ['line', 'examples', 'answer', 'before', 'sources'] : ['line', 'answer', 'before', 'sources']
  await walk(page, 'map_ask', ids, async (id) => {
    await page.screenshot({ path: test.info().outputPath(`ask-${id}.png`) })
    if (id === 'answer') await inBothThemes(page)
  })

  // "Do not show this again" is for all of them: the graph offers nothing, and Help still has both
  await platformClient(page.request).call('companyMapTours.keep', { params: { orgId: org.id, tour: 'map_ask' }, body: { step: null, address: null, quiet: true } })
  await sendDrafts(page, org, [{ kind: 'object', content: ORDER }])
  await page.goto(graphPath(org))
  await expect(page.locator('[data-map-view]')).toBeVisible({ timeout: 60_000 })
  await openHelp(page)
  await expect(inHelp(page, 'map_graph')).toHaveText(en('companyMap.tours.help.graph'))
  await expect(inHelp(page, 'map_ask')).toBeVisible()
  await expect(card(page)).toHaveCount(0)
})

test('each page of the map has its guide under Help, which opens in a tab of its own', async ({ page, org }) => {
  for (const { id, guide } of MAP_TABS) {
    await page.goto(`/o/${org.slug}/map/${id}`)
    await expect(page.locator(`[data-company-map="${id}"]`)).toBeVisible({ timeout: 60_000 })
    await openHelp(page)
    const entry = page.locator('[data-help-entry="map-guide"]')
    await expect(entry).toHaveText(en('companyMap.help.guide'))
    const [opened] = await Promise.all([page.context().waitForEvent('page'), entry.click()])
    await expect(opened, id).toHaveURL(new RegExp(`/guides/${guide}$`))
    await expect(opened.locator(`[data-guide="${guide}"] h1`), id).toBeVisible()
    await opened.close()
    await expect(page, 'the page of the map stays').toHaveURL(new RegExp(`/map/${id}$`))
  }
})
