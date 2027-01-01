/**
 * DGN-5 on the local stack: every feature has the place of its design from the start (docs/specs/features.md#how-a-feature-works-inside).
 *
 * - From the feature to the first word of its design in two presses. What is typed while the page is made and opens is in it once, in its order, with the caret
 *   where it was; the page is made with the first word. The design has the new name of its feature, and stands in both trees where the feature stands.
 * - A group has none until it has a text; the agent is offered where the page of the feature says something, and says why it does not begin.
 * - The connection goes, the page is loaded again, the server is slow or says no: the words stay, and are in the page afterwards, once.
 * - Two people begin at the same moment: one page with the words of both. A feature that is deleted and brought back has its design.
 * - A Viewer sees the place without buttons; another organisation gets 404; with the switch off there is no place, and all is as before.
 * - 1280, 390 and 320 px, light and dark, a name of 200 characters in several scripts.
 */
import type { Page } from '@playwright/test'
import type { FeatureDesign, ProjectDocumentSummary } from '@nexgile/platform-client'
import { setFlag } from '../support/admin.ts'
import { alone } from '../support/alone.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { OFFLINE_ERRORS } from '../support/guards.ts'
import { isDevelopmentVersion, percentile } from '../support/perf.ts'
import { en } from '../support/session-checks.ts'
import { sideways } from '../support/sideways.ts'
import { signInAs } from '../support/people.ts'
import { openFacts } from './support/facts.ts'
import { largeProduct } from './support/large-product.ts'
import { showTab } from './support/side-panel.ts'
import { seedDocument, storedMarkdown, untilStored } from './support/spec-editor.ts'
import { addProjectMember, clientOf, createProject, expect, openShown, reloadShown, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'
import { treeOf } from './support/tree-shop.ts'

const EDDIE = 'editor@acme.test'
const MIA = 'member@acme.test'
const VICTOR = 'viewer@acme.test'
const GUS = 'member@globex.test'
const m = (key: string, values?: Record<string, string | number>) => en(`specs.featureDesigns.${key}`, values)

const place = (page: Page) => page.locator('[data-design-place]')
const field = (page: Page) => page.locator('[data-design-first-field]')
const write = (page: Page) => page.locator('[data-design-place-write]')
const draft = (page: Page) => page.locator('[data-design-place-draft]')
const text = (page: Page) => page.locator('[data-editor-ready="true"]')
const treeRow = (page: Page, title: string) => treeOf(page).locator(`[role="treeitem"][title^="${title}"]`)

interface Shop {
  key: string
  id: string
  at: { orgId: string; projectId: string }
  url(path: string): string
  feature(title: string, name: string): Promise<ProjectDocumentSummary>
  designs(): Promise<ProjectDocumentSummary[]>
  designOf(featureId: string): Promise<FeatureDesign>
}
async function shopOf(team: SpecsTeam, key: string, isOn = true): Promise<Shop> {
  await setFlag('specs.full_depth', isOn ? '--allow-org' : '--deny-org', team.orgSlug)
  const project = await createProject(team, { name: 'Harbour shop', key })
  for (const email of Object.keys(team.people)) await addProjectMember(team, project.id, email, email === VICTOR ? 'viewer' : 'editor')
  const at = { orgId: team.orgId, projectId: project.id }
  const client = clientOf(team)
  return {
    key,
    id: project.id,
    at,
    url: (path) => `${specsPaths.project(team.orgSlug, key)}${path}`,
    feature: (title, name) => client.call('specs.projectDocs.create', { params: at, body: { kind: 'feature', title, name } }),
    designs: async () => (await client.call('specs.projectDocs.list', { params: at, query: { kind: 'system_design' } })).items,
    designOf: async (featureId) => (await client.call('specs.featureDesigns.list', { params: at, query: { featureId } })).items[0]!,
  }
}
/** The first section of a stored design. */
const firstSection = (markdown: string) => markdown.split(/^## .*$/m)[1]!.trim()

test('from a new feature to the first word of its design in two presses, and the design goes with its feature', async ({ browser, specsTeam }, testInfo) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [{ email: EDDIE, orgRole: 'editor' }])
  const shop = await shopOf(team, 'PLACE')
  const { page } = team.people[EDDIE]!
  const [cart, gift] = [await shop.feature('Cart', 'cart'), await shop.feature('Gift cards', 'gift-cards')]
  await clientOf(team).call('specs.features.move', { params: { orgId: team.orgId, documentId: gift.id }, body: { parentId: cart.id } })

  await openShown(page, team, shop.url('/features/gift-cards'), text(page))
  // press one: what belongs to the feature; press two: the design. The field has the focus
  await showTab(page, 'connections')
  await page.locator('[data-feature-design-write-myself]').click()
  await expect(page).toHaveURL(/\/design\/gift-cards$/)
  await expect(field(page)).toBeFocused()
  await expect(place(page)).toContainText(en('specs.featureDesigns.place.saves'))
  expect(await shop.designs()).toEqual([])

  // it is made with the first word, and typing goes on through all of it
  const made = page.waitForResponse((answer) => answer.request().method() === 'POST' && answer.url().endsWith('/feature-designs/places'))
  const SAID = 'We keep one row for each gift card, with what is left on it. A payment takes from it in one transaction, so nobody spends a card twice.'
  await page.keyboard.type(SAID, { delay: 25 })
  expect((await made).status()).toBe(201)
  await expect(text(page)).toBeVisible({ timeout: 30_000 })
  await expect(field(page)).toHaveCount(0, { timeout: 30_000 })
  await page.keyboard.type(' The log says who paid.', { delay: 25 })
  await expect(page).toHaveURL(/\/design\/gift-cards$/)
  const [design] = await shop.designs()
  expect(design).toMatchObject({ name: 'gift-cards', title: 'Gift cards' })
  await untilStored(team, design!.id, (markdown) => markdown.includes('who paid.'), 'the design says who paid')
  expect(firstSection(await storedMarkdown(team, design!.id))).toBe(`${SAID} The log says who paid.`)
  await expect(page.locator('[data-project-doc="gift-cards"]')).toBeVisible()

  // it stands below Cart, which holds others together and has none
  await page.setViewportSize({ width: 1440, height: 900 })
  await expect(treeRow(page, 'Gift cards')).toHaveAttribute('aria-current', 'page')
  await expect(treeRow(page, 'Cart')).toHaveAttribute('aria-expanded', 'true')
  expect(await treeRow(page, 'Cart').getAttribute('data-empty')).toBeNull()

  // a new name of the feature is the name of its design, also for who has it open
  await clientOf(team).call('specs.projectDocs.update', { params: { orgId: team.orgId, documentId: gift.id }, body: { name: 'vouchers', title: 'Vouchers' } })
  await expect(page).toHaveURL(/\/design\/vouchers$/, { timeout: 30_000 })
  await expect(treeRow(page, 'Vouchers')).toBeVisible({ timeout: 30_000 })

  // a group with a text of its own has a place, and the agent is offered there
  await seedDocument(team, cart.id, '# Cart\n\n## Overview\n\nWhat a buyer wants to buy.\n')
  await reloadShown(page, team, text(page))
  await expect(treeRow(page, 'Cart')).toHaveAttribute('data-empty', '')
  await treeRow(page, 'Cart').click()
  await expect(page).toHaveURL(/\/design\/cart$/)
  await expect(place(page)).toHaveAttribute('data-design-place', 'empty')
  await expect(draft(page)).toBeVisible()
  // nobody connected a model: the reason stands at the button, and no page is made
  team.people[EDDIE]!.consoleGuard.allow(/\/feature-designs$/)
  await draft(page).click()
  await expect(place(page).locator('[data-specs-problem], [data-connect-ai]').first()).toBeVisible()
  expect(await shop.designs()).toHaveLength(1)
  await testInfo.attach('place.png', { body: await page.screenshot(), contentType: 'image/png' })

  // deleted with its feature, and there again with it
  const owner = clientOf(team)
  await openShown(page, team, shop.url('/design/vouchers'), text(page))
  // the page asks once more for what stands beside it, and for a place of that name, and there is none of it
  team.people[EDDIE]!.consoleGuard.allow(/\/feature-designs\/places\/vouchers/)
  team.people[EDDIE]!.consoleGuard.allow(new RegExp(`/api/v1/.*${design!.id}`))
  await owner.call('specs.projectDocs.delete', { params: { orgId: team.orgId, documentId: gift.id } })
  await expect(page.locator('main')).toContainText(en('web.shell.notFound.title'), { timeout: 30_000 })
  await owner.call('specs.projectDocs.restore', { params: { orgId: team.orgId, projectId: shop.id, documentId: gift.id } })
  await openShown(page, team, shop.url('/design/vouchers'), text(page))
  await expect(text(page)).toContainText('who paid.')
})

test('nothing that was typed is lost: no connection, a reload, a slow server, a page that somebody else began', async ({ browser, specsTeam }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [{ email: EDDIE, orgRole: 'editor' }, { email: MIA, orgRole: 'editor' }])
  const shop = await shopOf(team, 'KEPT')
  const { page, consoleGuard } = team.people[EDDIE]!
  const mia = team.people[MIA]!.page
  for (const [title, name] of [['One', 'one'], ['Two', 'two'], ['Three', 'three'], ['Four', 'four']] as const) await shop.feature(title, name)
  consoleGuard.allow(/\/feature-designs\/places$/)
  consoleGuard.allow(OFFLINE_ERRORS)

  // the line goes with the first word
  await openShown(page, team, shop.url('/design/one'), write(page))
  await write(page).click()
  await expect(field(page)).toBeFocused()
  // Escape before a word was typed: as if nobody had pressed; with a word it closes nothing
  await page.keyboard.press('Escape')
  await expect(write(page)).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(field(page)).toBeFocused()
  await page.context().setOffline(true)
  await page.keyboard.type('Written on the train, ', { delay: 15 })
  await expect(place(page)).toContainText(m('place.notSaved'))
  await page.keyboard.press('Escape')
  await page.keyboard.type('and more of it.', { delay: 15 })
  await expect(field(page)).toHaveValue('Written on the train, and more of it.')
  expect(await shop.designs()).toEqual([])
  await page.context().setOffline(false)
  await expect(text(page)).toContainText('Written on the train, and more of it.', { timeout: 60_000 })
  await expect(field(page)).toHaveCount(0)
  const [one] = await shop.designs()
  await untilStored(team, one!.id, (markdown) => markdown.includes('more of it.'), 'the words are stored')
  expect(firstSection(await storedMarkdown(team, one!.id))).toBe('Written on the train, and more of it.')

  // a reload before anything was sent, then one after the page was made, whose answer was lost
  await page.route(/\/feature-designs\/places$/, (route) => route.abort())
  await openShown(page, team, shop.url('/design/two'), write(page))
  await write(page).click()
  await page.keyboard.type('Before the reload ', { delay: 15 })
  await expect(place(page)).toContainText(m('place.notSaved'))
  await reloadShown(page, team, field(page))
  await expect(field(page)).toHaveValue('Before the reload ')
  await page.unroute(/\/feature-designs\/places$/)
  await page.route(/\/feature-designs\/places$/, async (route) => {
    await route.fetch()
    await route.abort()
  }, { times: 1 })
  await field(page).press('End')
  await page.keyboard.type('and after it.', { delay: 15 })
  await expect(text(page)).toContainText('Before the reload and after it.', { timeout: 60_000 })
  await expect(field(page)).toHaveCount(0)
  const two = (await shop.designs()).find((d) => d.name === 'two')!
  await untilStored(team, two.id, (markdown) => markdown.includes('after it.'), 'the words are stored')
  expect(firstSection(await storedMarkdown(team, two.id))).toBe('Before the reload and after it.')

  // five seconds for each answer: the field takes words all the time
  await page.route(/\/api\/v1\/orgs\/[^/]+\/(spec-projects|documents)\//, async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 5_000))
    await route.continue().catch(() => {})
  })
  await openShown(page, team, shop.url('/design/three'), write(page))
  await write(page).click()
  const SLOW = 'One word after another, for longer than the answer of the server takes, and not one of them is lost.'
  await page.keyboard.type(SLOW.slice(0, 30), { delay: 90 })
  await expect(place(page)).toContainText(m('place.making'))
  await page.keyboard.type(SLOW.slice(30), { delay: 90 })
  await expect(field(page)).toHaveCount(0, { timeout: 60_000 })
  await expect(text(page)).toContainText(SLOW)
  await page.unroute(/\/api\/v1\/orgs\/[^/]+\/(spec-projects|documents)\//)

  // two people at the same moment: one page, with the words of both
  for (const one of [page, mia]) {
    await openShown(one, team, shop.url('/design/four'), write(one))
    await write(one).click()
    await expect(field(one)).toBeFocused()
  }
  await Promise.all([page.keyboard.type('Eddie wrote this.', { delay: 20 }), mia.keyboard.type('Mia wrote that.', { delay: 20 })])
  for (const one of [page, mia]) {
    await expect(field(one)).toHaveCount(0, { timeout: 60_000 })
    for (const said of ['Eddie wrote this.', 'Mia wrote that.']) await expect(text(one)).toContainText(said, { timeout: 30_000 })
  }
  const four = (await shop.designs()).filter((d) => d.title === 'Four')
  expect(four).toHaveLength(1)
  await untilStored(team, four[0]!.id, (markdown) => markdown.includes('Eddie wrote this.') && markdown.includes('Mia wrote that.'), 'both wrote')
  expect(firstSection(await storedMarkdown(team, four[0]!.id)).split(/\n+/).sort()).toEqual(['Eddie wrote this.', 'Mia wrote that.'])
})

test('who may not write sees the place without buttons; the map has it; every size; with the switch off it is not there', async ({ browser, specsTeam }, testInfo) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [{ email: EDDIE, orgRole: 'editor' }, { email: VICTOR, orgRole: 'viewer' }])
  const shop = await shopOf(team, 'SEEN')
  const { page } = team.people[EDDIE]!
  const victor = team.people[VICTOR]!.page
  const LONG = `Über <b>Straße</b> 🛒 שלום ${'langer Name '.repeat(20)}`.slice(0, 200).trim()
  const refunds = await shop.feature('Refunds', 'refunds')
  await shop.feature(LONG, 'long-name')

  await openShown(victor, team, shop.url('/design/refunds'), place(victor))
  await expect(place(victor)).toContainText(m('state.none'))
  await expect(place(victor)).toContainText('How it works')
  await expect(place(victor).locator('button')).toHaveCount(0)
  await expect(clientOf(team, team.people[VICTOR]!).call('specs.featureDesigns.begin', { params: shop.at, body: { featureId: refunds.id, text: 'x' } })).rejects.toMatchObject({ status: 403 })
  await expectNoSeriousViolations(victor)

  // on the map the features stand in their order, each with its design or its place
  await page.setViewportSize({ width: 1440, height: 900 })
  await openShown(page, team, shop.url('/design'), page.locator('[data-map-tree-group="features"]'))
  const onMap = page.locator('[data-map-tree-group="features"] a', { hasText: 'Refunds' })
  await expect(onMap).toHaveAttribute('href', shop.url('/design/refunds'))
  await expect(onMap).toHaveAccessibleName(new RegExp(en('specs.tree.notWritten')))
  await onMap.click()
  await expect(write(page)).toBeVisible()

  // by keyboard alone: the button, the field, a word
  await write(page).focus()
  await page.keyboard.press('Enter')
  await expect(field(page)).toBeFocused()
  await expect(field(page)).toHaveAccessibleName('How it works')

  const touch = await browser.newContext({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 800 } })
  const phone = await touch.newPage()
  await signInAs(phone, EDDIE)
  for (const colorScheme of ['light', 'dark'] as const) {
    for (const [on, width] of [[page, 1440], [page, 1280], [phone, 390], [phone, 320]] as const) {
      await on.emulateMedia({ colorScheme })
      await on.setViewportSize({ width, height: 800 })
      for (const path of ['/design/long-name', '/design/refunds']) {
        await openShown(on, team, shop.url(path), write(on))
        expect(await sideways(on), `${path} at ${width} px, ${colorScheme}`).toEqual([])
        if (on === phone) expect((await write(on).boundingBox())!.height, 'a thumb hits it').toBeGreaterThanOrEqual(44)
      }
      if (width === 1280 || width === 320) {
        await expectNoSeriousViolations(on)
        await testInfo.attach(`place-${width}-${colorScheme}.png`, { body: await on.screenshot(), contentType: 'image/png' })
        await write(on).click()
        await expect(field(on)).toBeFocused()
        await expectNoSeriousViolations(on)
      }
    }
  }
  await touch.close()
  await page.setViewportSize({ width: 1280, height: 800 })
  await openShown(page, team, shop.url('/design/long-name'), write(page))
  await expect(place(page).locator('h1')).toHaveText(LONG)

  // somebody of another organisation finds nothing
  const other = await browser.newContext()
  try {
    const gus = await other.newPage()
    await signInAs(gus, GUS)
    await gus.goto(shop.url('/design/refunds'))
    await expect(gus.locator('main')).toContainText(en('web.shell.notFound.title'), { timeout: 30_000 })
    for (const ask of [() => clientOf(team, gus).call('specs.featureDesigns.place', { params: { ...shop.at, name: 'refunds' } }), () => clientOf(team, gus).call('specs.featureDesigns.begin', { params: shop.at, body: { featureId: shop.id, text: 'x' } })]) await expect(ask()).rejects.toMatchObject({ status: 404 })
  } finally {
    await other.close()
  }

  // without the switch there is no place, and a new design is made with its window
  await setFlag('specs.full_depth', '--deny-org', team.orgSlug)
  await expect.poll(async () => (await shop.designOf(refunds.id)).place, { timeout: 30_000 }).toBeUndefined()
  await openShown(page, team, shop.url('/design/refunds'), page.locator('main', { hasText: en('web.shell.notFound.title') }))
  await openShown(page, team, shop.url('/features/refunds'), text(page))
  await openFacts(page)
  await page.locator('[data-feature-design-write-myself]').click()
  await expect(page.locator('[data-settings-dialog="new-design-doc"]')).toBeVisible()
})

test('@perf a project of 1,000 features that nobody designed: each place opens in under a second, and the database holds none of them', async ({ browser, browserName, specsTeam }) => {
  test.setTimeout(300_000)
  test.skip(browserName !== 'chromium', 'the budget is measured in Chromium')
  const team = await specsTeam(browser, [{ email: EDDIE, orgRole: 'editor' }])
  const { page } = team.people[EDDIE]!
  test.skip(await isDevelopmentVersion(page), 'the budget is the built app\'s: run it against `cloud:dev --web=dist`')
  await setFlag('specs.full_depth', '--allow-org', team.orgSlug)
  const large = await largeProduct(team, 'PLAIN', 1_000, { designs: 0, specs: 0 })
  const { designPlaces = [], features } = await clientOf(team).call('specs.contents.tree', { params: large.params })
  // every one of them says something, so each has a place
  expect([features.length, designPlaces.length]).toEqual([1_000, 1_000])
  await addProjectMember(team, large.params.projectId, EDDIE, 'editor')
  await page.setViewportSize({ width: 1440, height: 900 })
  await openShown(page, team, `${large.home}/design/${designPlaces[0]!.name}`, write(page))
  const inView = treeOf(page).locator('[role="treeitem"][data-empty]')
  await expect(inView.first()).toBeVisible()
  expect(await inView.count(), 'rows that are drawn').toBeLessThan(200)
  await alone(async () => {
    const titles = (await inView.evaluateAll((rows) => rows.slice(0, 12).map((row) => row.querySelector('[dir="auto"]')!.textContent!)))
    const took: number[] = []
    for (const title of [...titles.slice(1), titles[0]!]) {
      // from the press to the page of this feature, drawn
      const opened = page.evaluate((name) => new Promise<number>((done) => {
        addEventListener('pointerdown', () => {
          const from = performance.now()
          const look = () => (document.querySelector('[data-design-place] h1')?.textContent === name && document.querySelector('[data-design-place-write]') ? requestAnimationFrame(() => done(performance.now() - from)) : setTimeout(look, 5))
          look()
        }, { once: true, capture: true })
      }), title)
      await treeOf(page).locator('[role="treeitem"][data-empty]', { has: page.getByText(title, { exact: true }) }).first().click()
      took.push(await opened)
    }
    console.log(`[DGN-5] 1,000 places: opened in ${took.map(Math.round).join(', ')} ms`)
    expect(percentile(took, 0.95), 'a place, inside of the app').toBeLessThan(1_000)
  })
  expect((await clientOf(team).call('specs.projectDocs.list', { params: large.params, query: { kind: 'system_design' } })).items).toEqual([])
})
