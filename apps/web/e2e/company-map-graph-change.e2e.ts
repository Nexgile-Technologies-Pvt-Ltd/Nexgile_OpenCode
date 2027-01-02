/**
 * GRF-2: the company map is changed in its graph (docs/cloud/company-map-graph.md), on the local stack with a made-up company whose customers stand in two sources.
 *
 * - A link is drawn and tried in the data, two boxes become one thing, a name changes in place; steps go back and forward; and one press saves all of it as one version.
 * - Two people: nobody sees what the other one has not saved, who may not approve makes drafts, and what somebody else changed or approved meanwhile stands beside it.
 * - Nothing is lost by a reload, a line that is gone, an answer that fails or a sign-in that ends.
 * - The corners: a link of a thing to itself, a second one, one that nobody supports; 12 numbers that hang on what goes out; who only looks; names that are hard to draw; small screens.
 *
 * What becomes of links, numbers and words, and 1,000 chains of changes by chance: `packages/agent-ontology/src/edit/__tests__`. Saving, rights, limits and the audit log:
 * `apps/platform-api/src/company-map/graph/__tests__`.
 */
import type { Browser, Page } from '@playwright/test'
import { asOther, box, changes, connectHelpDesk, dialog, draw, graphPath, menuOf, middle, openGraph, readEntry, rename, rests, save, SMALL_MAP, smallMap, versionOf, word } from './support/company-map-graph.ts'
import { approveAll, sendDrafts } from './support/company-map.ts'
import { askable, ownSpace, setCompanyMap } from './support/company-map-ask.ts'
import { bodyOf, closeShop, connect, setDatabases, type Shop } from './support/databases.ts'
import { inBothThemes, shot } from './support/databases-page.ts'
import { expect, signInAs, signInEnds, test, type TestOrg } from './support/fixtures.ts'
import { tabRound } from './support/keys.ts'
import { englishLeft, setLanguages } from './support/languages.ts'
import { layoutProblems } from './support/layout.ts'
import { freshOwner } from './support/notifications.ts'
import { STAGING_DIR } from './support/people.ts'
import { budgetCounts, percentile } from './support/perf.ts'
import { onPhone } from './support/phone.ts'
import { platformClient } from './support/platform.ts'
import { en } from './support/session-checks.ts'

// The language is the person's: one that other tests sign in with too would read German in the middle of them
test.use({ orgOwner: freshOwner('map-graph') })

let shop: Shop | undefined
test.beforeEach(async ({ page, org }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  test.slow()
  ;({ shop } = await askable(page, org, { notes: false }))
  await connectHelpDesk(page, org, shop)
  await smallMap(page, org)
  await page.setViewportSize({ width: 1440, height: 900 })
})
test.afterEach(async ({ page, org }) => {
  await page.goto('about:blank').catch(() => {})
  await signInAs(page, org.owner.email, '/account')
  await Promise.all([setCompanyMap(page, org, false), setDatabases(page.request, org, false)])
  if (shop) await closeShop(shop)
  shop = undefined
})

const EDITOR = 'editor@acme.test'
const ADMIN = 'admin@acme.test'
const VIEWER = 'viewer@acme.test'

const link = (page: Page) => dialog(page, 'link')
const KNOWN = /^(?!now$)/
/** The dialog has an answer from the data: the share that finds a partner, or why there is none. */
const tried = (page: Page, how: string | RegExp = KNOWN) => expect(link(page).locator('[data-link-tried]')).toHaveAttribute('data-link-tried', how, { timeout: 30_000 })
const steps = (page: Page, count: number) => expect(changes(page)).toHaveAttribute('data-map-changes', String(count))
const saved = (page: Page) => expect(changes(page).locator('[data-changes-saved]')).toBeVisible({ timeout: 20_000 })
const label = (page: Page, key: string) => box(page, key).getAttribute('aria-label')
const keys = (page: Page) => page.locator('[data-stop]').evaluateAll((all) => all.map((one) => (one as HTMLElement).dataset.stop!).sort())
const pickBox = async (page: Page, key: string): Promise<void> => {
  const { x, y } = await middle(page, key)
  await page.mouse.click(x, y)
}
test('somebody draws a link, joins two boxes, changes a name, goes back and forward, and saves all of it as one version', async ({ page, org }) => {
  const before = await versionOf(page, org)
  const since = new Date().toISOString()
  await openGraph(page, org)
  const pressed = Date.now()
  await draw(page, 'object/parcel', 'object/shop-order')
  await expect(link(page).locator('[data-link-from]')).toHaveText('Parcel')
  await expect(link(page).locator('[data-link-to]')).toHaveText('Shop order')
  // the field that holds the number of an order was found, and every parcel has its order
  await tried(page, '1.000')
  await expect(link(page).locator('[data-link-field="0"]')).toHaveValue('order_id')
  await expect(link(page).locator('[data-link-tried]')).toContainText('(100%)')
  await link(page).locator('[data-link-word]').fill('brings')
  await link(page).locator('[data-draw-link]').click()
  await steps(page, 1)
  const drawn = Date.now() - pressed

  // the clients of the help desk are buyers of the shop: what leads, what both have, and what becomes of the others is said first
  await menuOf(page, 'object/client', 'join')
  await expect(page.locator('[data-map-picking="join"]')).toBeVisible()
  await pickBox(page, 'object/buyer')
  const join = dialog(page, 'join')
  await expect(join.locator('[data-join-tried]')).toHaveAttribute('data-join-tried', KNOWN, { timeout: 30_000 })
  await expect(join.locator('[data-join-tried]')).toContainText('(100%)')
  await expect(join.locator('[data-effect]')).not.toHaveCount(0)
  await join.locator('[data-join-name]').fill('Customer')
  await join.locator('[data-join]').click()
  await steps(page, 2)
  await expect(box(page, 'thing/customer')).toBeVisible()
  await expect(box(page, 'object/client')).toHaveCount(0)

  await rename(page, 'number/buyers', 'Number of customers')
  await steps(page, 3)
  for (const words of [word('did.link', { title: 'brings', from: 'Parcel', to: 'Shop order' }), word('did.join', { from: 'Client', into: 'Customer' }), word('did.rename', { title: 'Number of customers', was: 'Number of buyers' })]) await expect(changes(page)).toContainText(words)
  const all = await keys(page)
  for (let left = 2; left >= 0; left--) { await page.locator('[data-desk-undo]').click(); await steps(page, left) }
  await expect(box(page, 'object/client')).toBeVisible()
  expect(await label(page, 'number/buyers')).toContain('Number of buyers')
  await expect(save(page)).toBeDisabled()
  // what was taken back can be done again, also after a reload, and with the keys that everybody knows
  await page.reload()
  await page.locator('[data-desk-redo]').click()
  await steps(page, 1)
  await box(page, 'object/parcel').focus()
  await page.keyboard.press('ControlOrMeta+Shift+z')
  await steps(page, 2)
  await page.keyboard.press('ControlOrMeta+Shift+z')
  await steps(page, 3)
  await page.keyboard.press('ControlOrMeta+z')
  await steps(page, 2)
  await page.keyboard.press('ControlOrMeta+Shift+z')
  await expect.poll(() => keys(page)).toEqual(all)

  // the open entry stands above the changes: a press on their number brings all of them onto the screen, and so does Save with what became of them
  await pickBox(page, 'number/buyers')
  await expect(page.locator('[data-map-entry="number/buyers"]')).toBeVisible()
  await page.locator('[data-desk-count]').click()
  await expect(changes(page).locator('[data-changes-back]')).toBeInViewport()
  await expect(save(page)).toHaveText(word('saveAs', { number: before + 1 }))
  await save(page).dblclick()
  await saved(page)
  await expect(changes(page).locator('[data-changes-saved]')).toBeInViewport({ ratio: 1 })
  const took = Date.now() - pressed
  expect(await versionOf(page, org)).toBe(before + 1)
  await expect(page.locator('[data-desk-count]')).toHaveCount(0)
  await page.reload()
  await rests(page)
  await expect.poll(() => keys(page)).toEqual(all)
  await expect(changes(page)).toHaveCount(0)
  const [customer, buyers, brings] = [await readEntry(page, org, 'thing/customer'), await readEntry(page, org, 'number/buyers'), await readEntry(page, org, 'link/brings')]
  expect([customer.state, buyers.title, brings.state]).toEqual(['approved', 'Number of customers', 'approved'])
  expect(brings.content).toMatchObject({ from: { object: 'parcel', fields: ['order_id'] }, to: { object: 'shop-order', fields: ['id'] }, many: 'none' })
  // everybody who has bought something is counted as before, although the number is over the joined thing now
  const values = await platformClient(page.request).call('companyMapVersions.values', { params: { orgId: org.id }, body: { id: 'buyers', before: { at: since }, after: { at: new Date().toISOString() } } })
  expect(values.periods).toHaveLength(1)
  expect(Number(values.periods[0]!.before.value)).toBeGreaterThan(0)
  expect(values.periods[0]!.after.value).toBe(values.periods[0]!.before.value)
  console.log(`[company map] a link from the first press to the picture: ${drawn} ms; the whole chain saved after ${took} ms`)
  expect(drawn).toBeLessThan(30_000)
})

test('a link between two sources, one of a thing to itself, a second one, and one that nothing supports', async ({ page, org }) => {
  await openGraph(page, org)
  await draw(page, 'object/shop-order', 'object/buyer')
  await tried(page, '1.000')
  await expect(link(page).locator('[data-link-same]')).toContainText('was bought by')
  await page.keyboard.press('Escape')
  await expect(link(page)).toHaveCount(0)

  // the shop writes 42 where the help desk writes C-00042: one of the two becomes a thing with a key that both share
  await draw(page, 'object/shop-order', 'object/client')
  await tried(page, /^0\.[5-9]/)
  await expect(link(page).locator('[data-link-field="0"]')).toHaveValue('customer_id')
  await expect(link(page).locator('[data-link-as-thing]')).toBeVisible()
  await shot(page, 'link-two-sources', false)
  // another field: a rule is looked for again. Nobody is a client by the sum of an order, and what fits by chance is said to be worth little
  await link(page).locator('[data-link-field="0"]').selectOption('state')
  await tried(page, /^(0\.000|no_rule|no_keys)$/)
  await link(page).locator('[data-link-field="0"]').selectOption('total')
  await expect(link(page).locator('[data-link-by-chance]')).toBeVisible({ timeout: 30_000 })
  await link(page).locator('[data-link-field="0"]').selectOption('customer_id')
  await tried(page, /^0\.[5-9]/)
  await link(page).locator('[data-link-word]').fill('asked for help as')
  await link(page).locator('[data-draw-link]').click()
  await expect(box(page, 'thing/client-2')).toBeVisible()
  await steps(page, 1)

  // to itself: nothing looks like it, and it can be drawn all the same
  await menuOf(page, 'object/buyer', 'link')
  await page.locator('[data-pick-itself]').click()
  await tried(page, KNOWN)
  await expect(link(page).locator('[data-draw-link]')).toBeDisabled()
  await link(page).locator('[data-link-field="0"]').selectOption('country')
  await link(page).locator('[data-link-many]').selectOption('from')
  await tried(page, /^(0\.000|no_rule|no_keys)$/)
  await link(page).locator('[data-link-word]').fill('was brought by')
  await link(page).locator('[data-draw-link]').click()
  await steps(page, 2)
  await save(page).click()
  await saved(page)
  expect((await readEntry(page, org, 'link/was-brought-by')).content).toMatchObject({ from: { object: 'buyer', fields: ['country'] }, to: { object: 'buyer', fields: ['id'] } })
  const thing = (await readEntry(page, org, 'thing/client-2')).content as { in: Record<string, { object: string; strip?: string }> }
  expect(Object.values(thing.in)).toMatchObject([{ object: 'client', strip: expect.stringContaining('C') }])

  // whoever knows more than the picture takes the whole form, with both ends in it
  await draw(page, 'object/ticket', 'object/buyer')
  await link(page).locator('[data-link-by-hand]').click()
  await expect(dialog(page, 'new')).toBeVisible()
  await expect(dialog(page, 'new')).toContainText('Ticket')
  await expect(dialog(page, 'new')).toContainText('Buyer')
})

test('two people: what is not saved is not seen, who may not approve makes drafts, and a change of somebody else stands beside the own one', async ({ page, browser, org, addMember }) => {
  await addMember(org, EDITOR, 'editor')
  await addMember(org, ADMIN, 'admin')
  await addMember(org, VIEWER, 'viewer')
  const before = await versionOf(page, org)
  await asOther(browser, org, EDITOR, async (eddie) => {
    await asOther(browser, org, ADMIN, async (adam) => {
      await rename(eddie, 'word/takings', 'Takings of the day')
      await expect(save(eddie)).toHaveText(word('save'))
      await expect(changes(eddie)).toContainText(word('then'))
      await adam.reload()
      await rests(adam)
      expect(await label(adam, 'word/takings')).toContain('Takings')
      expect(await label(adam, 'word/takings')).not.toContain('of the day')
      await save(eddie).click()
      await saved(eddie)
      await expect(changes(eddie).locator('[data-saved-as="draft"]')).toContainText('Takings of the day')
      expect(await versionOf(page, org)).toBe(before)

      // a change over an entry that somebody approved a second ago is said, and nothing is saved over it in silence
      await rename(eddie, 'word/takings', 'Money of the day')
      const { digest: seen, revision } = await readEntry(adam, org, 'word/takings')
      await platformClient(adam.request).call('companyMap.decide', { params: { orgId: org.id, kind: 'word', entryId: 'takings' }, body: { decision: 'approve', seen, revision } })
      // without a press: the page hears of it. A press that is faster is told by the map (`desk.test.ts`)
      await expect(changes(eddie).locator('[data-changes-meanwhile="approved"]')).toBeVisible()
      expect((await readEntry(eddie, org, 'word/takings')).title).toBe('Takings of the day')
      await save(eddie).click()
      await saved(eddie)

      // both change the same entry
      await rename(eddie, 'number/turnover', 'Turnover of Eddie')
      await adam.reload()
      await rests(adam)
      await rename(adam, 'number/turnover', 'Turnover of Adam')
      await save(adam).click()
      await saved(adam)
      await save(eddie).click({ timeout: 2_000 }).catch(() => undefined)
      await expect(changes(eddie).locator('[data-changes-clash="1"]')).toBeVisible()
      await expect(save(eddie)).toBeDisabled()
      await eddie.locator('[data-compare]').click()
      const both = dialog(eddie, 'compare')
      await expect(both.locator('[data-compare-side="mine"]')).toContainText('Turnover of Eddie')
      await expect(both.locator('[data-compare-side="theirs"]')).toContainText('Turnover of Adam')
      await inBothThemes(eddie)
      await shot(eddie, 'compare', false)
      await both.locator('[data-take="mine"]').click()
      await both.locator('[data-compare-done]').click()
      await expect(save(eddie)).toBeEnabled()
      await save(eddie).click()
      await saved(eddie)
      expect((await readEntry(eddie, org, 'number/turnover')).title).toBe('Turnover of Eddie')
      // and the other way: theirs holds, and nothing of the own change is left
      await rename(eddie, 'object/parcel', 'Parcel of Eddie')
      await adam.reload()
      await rests(adam)
      await rename(adam, 'object/parcel', 'Parcel of Adam')
      await save(adam).click()
      await saved(adam)
      await expect(changes(eddie).locator('[data-changes-clash="1"]')).toBeVisible({ timeout: 70_000 })
      await eddie.locator('[data-compare]').click()
      await both.locator('[data-take="theirs"]').click()
      await both.locator('[data-compare-done]').click()
      await expect(eddie.locator('[data-desk-count]')).toHaveCount(0)
      await expect.poll(() => label(eddie, 'object/parcel')).toContain('Parcel of Adam')
    })
  })
  // who only looks has the picture, and nothing with which it changes
  await asOther(browser, org, VIEWER, async (victor) => {
    // the rows of both systems are not for them, so nothing that is made of them is there
    expect(await keys(victor)).toEqual(['word/working-day'])
    const { x, y } = await middle(victor, 'word/working-day')
    await victor.mouse.click(x, y)
    await expect(victor.locator('[data-map-entry="word/working-day"]')).toBeVisible()
    await victor.mouse.click(x, y, { button: 'right' })
    for (const what of ['[data-map-menu]', '[data-map-new]', '[data-entry-acts]', '[data-desk-save]', '[data-map-changes]']) await expect(victor.locator(what)).toHaveCount(0)
    const answer = await victor.request.post(`/api/v1/orgs/${org.id}/company-map/graph/changes`, { data: { entries: [] }, failOnStatusCode: false })
    expect(answer.status()).toBe(403)
  })
})

/** The line is gone: every question to the service fails as when nobody answers. */
test('a right that ends in the middle: nothing is saved in their name, what they typed stays, and it can be saved once the right is back', async ({ page, browser, org, addMember, consoleGuard }) => {
  consoleGuard.allow(/Failed to load resource|status of 403/)
  const userId = await addMember(org, EDITOR, 'editor')
  const roleTo = (role: string) => platformClient(page.request).call('orgs.members.update', { params: { orgId: org.id, userId }, body: { role } } as never)
  const before = (await readEntry(page, org, 'object/buyer')).title
  await asOther(browser, org, EDITOR, async (theirs) => {
    await rename(theirs, 'object/buyer', 'Typed by Eddie')
    await steps(theirs, 1)
    await roleTo('viewer')
    await save(theirs).click()
    await expect(changes(theirs).locator('[data-changes-problem]')).toContainText(en('companyMap.quality.refused.notAllowed'), { timeout: 20_000 })
    await steps(theirs, 1)
    expect((await readEntry(page, org, 'object/buyer')).title).toBe(before)
    // the page knows it by now: what is not saved can be looked at, and no key begins anything more
    await theirs.reload()
    await steps(theirs, 1)
    await box(theirs, 'object/buyer').focus()
    for (const key of ['m', 'l', 'j']) await theirs.keyboard.press(key)
    await expect(theirs.locator('[role="menu"], [data-map-picking]')).toHaveCount(0)
    await expect(box(theirs, 'object/buyer')).toBeFocused()
    await save(theirs).click()
    await expect(changes(theirs).locator('[data-changes-problem]')).toContainText(en('companyMap.quality.refused.notAllowed'), { timeout: 20_000 })
    await roleTo('editor')
    await theirs.locator('[data-save-again]').click()
    await saved(theirs)
  })
  expect((await readEntry(page, org, 'object/buyer')).title).toBe('Typed by Eddie')
})

const cutLine = (page: Page, isCut: boolean) => page.context().setOffline(isCut)

test('nothing is lost by a reload, a line that is gone, an answer that fails and a sign-in that ends', async ({ page, org, consoleGuard }) => {
  consoleGuard.allow(/Failed to load resource|ERR_INTERNET_DISCONNECTED|WebSocket|status of (401|500)|dynamically imported module/)
  const TIMES = 30
  const some = ['object/buyer', 'object/client', 'object/parcel', 'object/shop-order', 'object/ticket', 'number/turnover', 'number/buyers', 'word/takings']
  await openGraph(page, org)
  let fails = false
  await page.route('**/company-map/graph/changes', (route) => (fails ? route.fulfill({ status: 500, contentType: 'application/json', body: '{"error":{"code":"internal","message":"made up"}}' }) : route.continue()))
  const problem = changes(page).locator('[data-changes-problem]')
  /** Changes that are not saved, and how many of them somebody has pressed Save for without an answer: those are saved by themselves as soon as the map can be asked again. */
  let count = 0
  let sent = 0
  let presses = 0
  page.on('request', (one) => { if (one.method() === 'POST' && one.url().endsWith('/company-map/graph/changes')) presses++ })
  for (let n = 1; n <= TIMES; n++) {
    await rename(page, some[n % some.length]!, `Name ${n}`)
    await steps(page, ++count)
    const how = n % 10 === 0 ? 'sign-in' : (['reload', 'line', 'fails'] as const)[n % 3]!
    if (how === 'reload') {
      await page.reload()
      await rests(page)
      count -= sent
      sent = 0
    }
    if (how === 'sign-in') {
      const before = presses
      await signInEnds(page, save(page))
      // the page may have been at the sign-in before the press
      if (presses > before) sent ||= count
      await signInAs(page, org.owner.email, graphPath(org))
      await rests(page)
      count -= sent
      sent = 0
    }
    if (how === 'fails') {
      fails = true
      await save(page).click()
      await expect(problem).toBeVisible({ timeout: 20_000 })
      fails = false
      sent ||= count
    }
    if (how === 'line') {
      await cutLine(page, true)
      await save(page).click()
      await expect(problem).toBeVisible({ timeout: 20_000 })
      await steps(page, count)
      await cutLine(page, false)
      await saved(page)
      count -= sent || count
      sent = 0
    }
    await steps(page, count)
  }
  // and what somebody was typing, when the page is loaded again in the middle of it
  await menuOf(page, 'object/buyer', 'name')
  await page.locator('[data-name-title]').fill('Half a na')
  await page.reload()
  await expect(page.locator('[data-name-title]')).toHaveValue('Half a na')
  await page.locator('[data-name-save]').click()
  await steps(page, count + 1)
  await save(page).click()
  await saved(page)
  for (const [at, key] of some.entries()) {
    const last = Array.from({ length: TIMES }, (_, n) => n + 1).findLast((n) => n % some.length === at)
    expect([key, (await readEntry(page, org, key)).title]).toEqual([key, key === 'object/buyer' ? 'Half a na' : `Name ${last}`])
  }
})

test('a thing on which 12 numbers hang goes out with them, answers that take long or fail, and names that are hard to draw', async ({ page, org, consoleGuard }) => {
  consoleGuard.allow(/Failed to load resource|status of 500/)
  const numbers = Array.from({ length: 12 }, (_, n) => ({ kind: 'number' as const, content: { id: `n-${n}`, title: `Parcels of kind ${n}`, description: 'How many there are.', object: 'parcel', formula: 'count()', unit: 'parcels', source: { kind: 'database', ref: 'company', place: `stock.deliveries, kind ${n}` } } }))
  const LONG = `‏الطلبات <b>Übergröße</b> 🪑 ${'sehr lange '.repeat(20)}`.slice(0, 200)
  await sendDrafts(page, org, numbers)
  await approveAll(page, org, numbers.map(({ content }) => `number/${content.id}`))
  await openGraph(page, org)
  // every answer takes its time: the dialog says that it reads, and can be left
  let wait = 1_500
  let fails = false
  await page.route('**/company-map/graph/texts*', async (route) => {
    await new Promise((done) => setTimeout(done, wait))
    return fails ? route.fulfill({ status: 500, contentType: 'application/json', body: '{"error":{"code":"internal","message":"made up"}}' }) : route.continue()
  })
  await menuOf(page, 'object/parcel', 'out')
  const out = dialog(page, 'out')
  await expect(out).toContainText(word('reading'))
  await expect(out.locator('[data-effect][data-becomes="out"]')).toHaveCount(12, { timeout: 15_000 })
  await expect(out.locator('[data-take-out]')).toContainText('13')
  await inBothThemes(page)
  await out.locator('[data-take-out]').click()
  await steps(page, 1)
  await expect(box(page, 'number/n-3')).toHaveCount(0)
  await page.locator('[data-desk-undo]').click()
  await expect(box(page, 'number/n-3')).toBeVisible()
  await page.locator('[data-desk-redo]').click()

  // an answer that fails is said in a sentence, and the same button asks again
  ;[wait, fails] = [0, true]
  await menuOf(page, 'object/ticket', 'name')
  await expect(page.locator('[data-edit-failed]')).toBeVisible()
  fails = false
  await page.locator('[data-edit-failed] button').click()
  await page.locator('[data-name-title]').fill(LONG)
  await page.locator('[data-name-save]').click()
  await steps(page, 2)
  await expect(changes(page).locator('[data-change="rename"]')).toContainText('<b>Übergröße</b>')
  expect(await changes(page).locator('b, img').count()).toBe(0)
  await menuOf(page, 'object/ticket', 'change')
  await expect(dialog(page, 'change').locator('[data-write="title"]')).toHaveValue(LONG.trim())
  expect(await layoutProblems(page)).toEqual([])
  // whoever takes it over as it was has changed nothing
  await dialog(page, 'change').locator('[data-write-save="draft"]').click()
  await expect(dialog(page, 'change')).toHaveCount(0)
  await steps(page, 2)
  await save(page).click()
  await saved(page)
  expect(await layoutProblems(page)).toEqual([])
  const { entries } = await platformClient(page.request).call('companyMapGraph.get', { params: { orgId: org.id } })
  expect(entries.filter(({ kind }) => kind === 'number').map(({ id }) => id).sort()).toEqual(['buyers', 'turnover'])
  expect(entries.find(({ id }) => id === 'ticket')?.title).toBe(LONG.trim())
})

/** What people wrote: the names of entries, fields and sources. */
const THEIRS = 'h1, h2, [data-stop], [data-goes-to], [data-effect] p, [data-change], [data-link-from], [data-link-to], dd, option, select, textarea, [data-entry-more], [data-map-entry] li'
const SCREENS = [[390, 844], [360, 740], [720, 450], [1280, 800], [1440, 900]] as const
/** With the button beside the open entry, as somebody with a thumb or a keyboard does it. */
async function fromButton(page: Page, key: string, act: string): Promise<void> {
  await box(page, key).focus()
  await page.keyboard.press('Enter')
  await page.locator(`[data-map-entry="${key}"] [data-entry-acts]`).click()
  await page.locator(`[data-entry-act="${act}"]`).click()
}
const pickOther = async (page: Page, key: string): Promise<void> => {
  await expect(page.locator('[data-map-picking]')).toBeVisible()
  await box(page, key).focus()
  await page.keyboard.press('Enter')
}

test('every dialog holds on a phone, at 200 %, in German and in the dark', async ({ browser, org }) => {
  const touch = await browser.newContext({ viewport: { width: 1440, height: 900 }, hasTouch: true })
  const page = await touch.newPage()
  await signInAs(page, org.owner.email, graphPath(org))
  await setLanguages(page.request, org, true)
  await platformClient(page.request).call('me.update', { body: { language: 'de' } })
  await openGraph(page, org)
  await expect(page.locator('html')).toHaveAttribute('lang', 'de', { timeout: 30_000 })
  const found: string[] = []
  const holds = async (what: string): Promise<void> => {
    for (const text of await englishLeft(page, 'de', THEIRS)) found.push(`${what}: still in English: ${text}`)
    for (const [width, height] of SCREENS) {
      await page.setViewportSize({ width, height })
      await rests(page)
      for (const { kind, text, where } of await layoutProblems(page, '[data-stop], h1')) found.push(`${what} ${width}: ${kind}, ${text} (${where})`)
      if (width < 400) for (const [is, all] of Object.entries(await onPhone(page))) for (const one of all as string[]) if (!one.includes('data-stop')) found.push(`${what} ${width}: ${is}, ${one}`)
      await shot(page, `${what}-${width}`, false)
    }
    await page.setViewportSize({ width: 390, height: 844 })
    await inBothThemes(page)
    await page.setViewportSize({ width: 1440, height: 900 })
    await rests(page)
  }
  const closes = async (): Promise<void> => { await page.keyboard.press('Escape'); await expect(page.locator('[data-settings-dialog]')).toHaveCount(0) }

  await fromButton(page, 'object/shop-order', 'link')
  await pickOther(page, 'object/client')
  await tried(page, /^0\.[5-9]/)
  await holds('link')
  await closes()
  await fromButton(page, 'object/client', 'join')
  await pickOther(page, 'object/buyer')
  await expect(dialog(page, 'join').locator('[data-join-tried]')).toHaveAttribute('data-join-tried', KNOWN, { timeout: 30_000 })
  await holds('join')
  await dialog(page, 'join').locator('[data-join-name]').fill('Customer')
  await dialog(page, 'join').locator('[data-join]').click()
  await steps(page, 1)
  await holds('changes')
  await fromButton(page, 'thing/customer', 'split')
  await expect(dialog(page, 'split').locator('[data-split]')).toBeEnabled()
  await holds('split')
  await closes()
  await fromButton(page, 'object/shop-order', 'out')
  await expect(dialog(page, 'out').locator('[data-take-out]')).toBeEnabled()
  await holds('out')
  await closes()
  await fromButton(page, 'number/turnover', 'name')
  await expect(page.locator('[data-name-title]')).toBeVisible()
  await holds('name')
  await page.keyboard.press('Escape')
  await save(page).click()
  await saved(page)
  await holds('saved')
  await platformClient(page.request).call('me.update', { body: { language: null } })
  await setLanguages(page.request, org, false)
  await touch.close()
  expect(found).toEqual([])
})

test('with the keyboard alone: a link, two boxes that become one, a name, one step back, and Save; the focus is always somewhere', async ({ browserName, page, org }) => {
  await openGraph(page, org)
  const press = async (...all: string[]): Promise<void> => { for (const key of all) await page.keyboard.press(key) }
  const at = (what: string) => page.locator(`${what}:focus`)
  const to = async (what: string): Promise<void> => {
    for (let n = 0; n < 60; n++) {
      if (await page.evaluate((one) => document.activeElement?.matches(one) ?? false, what)) return
      await tabRound(page)
    }
    throw new Error(`Tab does not reach ${what}`)
  }
  const choose = async (key: string, act: string): Promise<void> => {
    await box(page, key).focus()
    await press('Enter')
    await expect(page.locator(`[data-map-entry="${key}"]`)).toBeVisible()
    await to('[data-entry-acts]')
    await press('Enter')
    await expect(page.locator('[role="menu"] [data-entry-act]:focus')).toHaveCount(1)
    for (let n = 0; n < 9 && !(await at(`[data-entry-act="${act}"]`).count()); n++) await press('ArrowDown')
    await press('Enter')
  }
  // one letter begins a link, and the arrow keys and Enter end it
  await box(page, 'object/parcel').focus()
  await press('l')
  await expect(page.locator('[data-map-picking="link"]')).toBeVisible()
  await box(page, 'object/shop-order').focus()
  await press('Enter')
  await tried(page, '1.000')
  // the word that the page offers is marked, so what somebody types stands in its place
  await to('[data-link-word]')
  await page.keyboard.type('brings')
  await expect(page.locator('[data-link-word]')).toHaveValue('brings')
  // WebKit keeps Enter for the words that the field offers
  if (browserName === 'webkit') await to('[data-draw-link]')
  await press('Enter')
  await steps(page, 1)
  await expect(page.locator('body:focus')).toHaveCount(0)
  // also from the card of the open entry
  await box(page, 'object/client').focus()
  await press('Enter')
  await expect(page.locator('[data-map-entry="object/client"] h2')).toBeFocused()
  await press('j')
  await expect(page.locator('[data-map-picking="join"]')).toBeVisible()
  await pickOther(page, 'object/buyer')
  await expect(dialog(page, 'join').locator('[data-join-tried]')).toHaveAttribute('data-join-tried', KNOWN, { timeout: 30_000 })
  await to('[data-join-name]')
  await press('ControlOrMeta+a')
  await page.keyboard.type('Customer')
  await press('Enter')
  await steps(page, 2)
  await choose('number/buyers', 'name')
  await expect(at('[data-name-title]')).toBeVisible()
  await page.keyboard.type('Customers')
  await press('Enter')
  await steps(page, 3)
  // Escape closes what was opened last, and nothing else
  await choose('number/turnover', 'name')
  await expect(at('[data-name-title]')).toBeVisible()
  await page.keyboard.type('Nothing')
  await press('Escape')
  await expect(page.locator('[data-name-form]')).toHaveCount(0)
  await expect(page.locator('[data-map-entry="number/turnover"]')).toBeVisible()
  await steps(page, 3)
  await press('ControlOrMeta+z')
  await steps(page, 2)
  await press('ControlOrMeta+Shift+z')
  await steps(page, 3)
  const lost = await page.evaluate(() => document.activeElement === document.body)
  expect(lost).toBe(false)
  // the menu of a box comes with a letter, and after the box is taken out the focus is at the nearest one
  await box(page, 'number/turnover').focus()
  await press('m')
  await expect(page.locator('[data-map-menu="number/turnover"] [data-entry-act]:focus')).toHaveCount(1)
  await press('Escape')
  await expect(box(page, 'number/turnover')).toBeFocused()
  // End goes to the last line, also for somebody who presses it before the menu has given the first line the focus
  await press('m', 'End')
  await expect(at('[role="menu"] [data-entry-act="out"]')).toHaveCount(1)
  await press('Enter')
  // a word speaks about it, so what becomes of that is said first
  await expect(dialog(page, 'out').locator('[data-take-out]')).toBeEnabled()
  await to('[data-take-out]')
  await press('Enter')
  await expect(box(page, 'number/turnover')).toHaveCount(0)
  await expect(page.locator('[data-stop]:focus')).toHaveCount(1)
  await expect(page.locator('[data-desk-said]')).toContainText('Turnover')
  await press('ControlOrMeta+z')
  await expect(box(page, 'number/turnover')).toHaveCount(1)
  await expect(page.locator('[data-stop]:focus')).toHaveCount(1)
  await to('[data-desk-save]')
  await press('Enter', 'Enter')
  await saved(page)
  // "not saved yet" stays nowhere, for somebody who reads the page with a screen reader
  await expect(page.locator('[data-desk-said]')).toHaveText('')
  expect((await readEntry(page, org, 'number/buyers')).title).toBe('Customers')
  expect((await readEntry(page, org, 'thing/customer')).state).toBe('approved')
})

test('two tabs of one person, a Save that takes five seconds, Back and Forward, and with the switch off there is nothing of it', async ({ page, org }) => {
  await openGraph(page, org)
  await rename(page, 'object/buyer', 'Buyer of both')
  const before = await versionOf(page, org)
  // a tab that the browser made from this one has the same changes; an empty one has none
  const [twin] = await Promise.all([page.waitForEvent('popup'), page.evaluate(() => void window.open(location.href))])
  const other = await page.context().newPage()
  await other.goto(graphPath(org))
  for (const tab of [twin, other]) { await expect(tab.locator('[data-stop]').first()).toBeVisible({ timeout: 30_000 }); await rests(tab) }
  await steps(twin, 1)
  await expect(changes(other)).toHaveCount(0)
  await Promise.all([save(page).click(), save(twin).click()])
  await expect(page.locator('[data-changes-meanwhile="there"], [data-changes-saved]')).toBeVisible({ timeout: 20_000 })
  await expect(twin.locator('[data-changes-clash]')).toHaveCount(0)
  await expect(twin.locator('[data-desk-count]')).toHaveCount(0, { timeout: 20_000 })
  await expect(twin.locator('[data-changes-meanwhile="there"], [data-changes-saved]')).toBeVisible()
  expect(await versionOf(page, org)).toBe(before + 1)
  for (const tab of [twin, other]) { await tab.reload(); await expect.poll(() => label(tab, 'object/buyer')).toContain('Buyer of both'); await tab.close() }

  await page.route('**/company-map/graph/changes', async (route) => { await new Promise((done) => setTimeout(done, 5_000)); await route.continue().catch(() => undefined) })
  await rename(page, 'number/buyers', 'People who bought')
  await save(page).click()
  await expect(save(page)).toHaveAttribute('aria-busy', 'true')
  await expect(save(page)).toHaveText(word('saving'))
  await page.keyboard.press('Enter')
  // nobody changes what is on its way
  await menuOf(page, 'object/parcel', 'name')
  await expect(page.locator('[data-name-form]')).toHaveCount(0)
  await saved(page)
  expect(await versionOf(page, org)).toBe(before + 2)
  await page.unroute('**/company-map/graph/changes')

  // Back and Forward walk through what was open, and take no change away
  await rename(page, 'object/ticket', 'Question')
  for (let n = 0; n < 20; n++) await pickBox(page, n % 2 ? 'object/buyer' : 'object/parcel')
  await expect(page.locator('[data-map-entry="object/buyer"]')).toBeVisible()
  for (let n = 0; n < 20; n++) await page.goBack()
  await steps(page, 1)
  for (let n = 0; n < 20; n++) await page.goForward()
  await expect(page.locator('[data-map-entry="object/buyer"]')).toBeVisible()
  await steps(page, 1)

  // an open page goes on telling what its person looks at, and the browser would log that it is refused now
  await page.goto('about:blank')
  await setCompanyMap(page, org, false)
  const answer = await platformClient(page.request).call('companyMapGraph.save', { params: { orgId: org.id }, body: { entries: [{ do: 'change', kind: 'object', id: 'ticket', revision: 1, content: { title: 'x' } }], approve: false, note: '' } }).then(() => null, (error: { code: string }) => error.code)
  expect(answer).toBe('feature_disabled')
})

test('a personal space: the first entry is made in the picture, and no word is about an organisation', async ({ org, browser }) => {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } })
  const page = await context.newPage()
  const space = await ownSpace(page, org)
  const client = platformClient(page.request)
  await Promise.all([setDatabases(page.request, space, true), setCompanyMap(page, space, true)])
  const { id: connectionId } = await connect(page.request, space, bodyOf(shop!, { name: 'company' }))
  const speaksOfNoOrganisation = async (): Promise<void> =>
    expect(await page.locator('main, [role="dialog"]').allInnerTexts().then((all) => all.join('\n'))).not.toMatch(/organisation|\bowners?\b|\badmins?\b|colleague|everybody|whoever|somebody|nobody/i)
  const named = `Space ${Date.now()}`
  try {
    await sendDrafts(page, space, [SMALL_MAP[0]!])
    // the space of this person is kept from one run to the next, and there it counts already, or another test has taken it out
    const { state: before, revision } = await readEntry(page, space, 'object/buyer')
    if (before === 'removed') await client.call('companyMap.decide', { params: { orgId: space.id, kind: 'object', entryId: 'buyer' }, body: { decision: 'bring_back', revision } })
    if ((await readEntry(page, space, 'object/buyer')).state !== 'approved') await approveAll(page, space, ['object/buyer'])
    await openGraph(page, space)
    // in the empty room of the picture, wherever what was made in the runs before stands, and there it stands
    const room = await page.locator('[data-map-picture]').evaluate((picture) => {
      const { left, top, width, height } = picture.getBoundingClientRect()
      const boxes = [...picture.querySelectorAll('[data-stop]')].map((one) => one.getBoundingClientRect())
      for (let y = top + 120; y < top + height - 120; y += 40) for (let x = left + 120; x < left + width - 120; x += 40) {
        if (boxes.every((box) => x < box.left - 20 || x > box.right + 20 || y < box.top - 20 || y > box.bottom + 20)) return { x, y }
      }
      return null
    })
    await page.mouse.click(room!.x, room!.y, { button: 'right' })
    await page.locator('[data-map-menu=""] [data-entry-new="word"]').click()
    await dialog(page, 'new').locator('[data-write="title"]').fill(named)
    await dialog(page, 'new').locator('[data-write="description"]').fill('What I mean by it.')
    await dialog(page, 'new').locator('button[type="submit"]').click()
    await steps(page, 1)
    await expect(save(page)).toContainText(/version/i)
    await speaksOfNoOrganisation()
    await save(page).click()
    await saved(page)
    await expect(changes(page).locator('[data-saved-as="counts"]')).toContainText(named)
    await speaksOfNoOrganisation()
  } finally {
    await client.call('data.delete', { params: { orgId: space.id, connectionId } })
    await Promise.all([setDatabases(page.request, space, false), setCompanyMap(page, space, false)])
    await context.close()
  }
})

test('a thing with a thousand numbers: one change more than a save can hold is said with what to do, and a thousand are saved at once', async ({ page, org }) => {
  const numbers = Array.from({ length: 1_000 }, (_, n) => ({ kind: 'number' as const, content: { id: `n-${n}`, title: `Tickets of kind ${n}`, description: `How many there are of kind ${n}.`, object: 'ticket', formula: `count(topic == 'kind ${n}')`, unit: 'tickets', source: { kind: 'database', ref: 'support', place: 'help.tickets' } } }))
  for (let at = 0; at < numbers.length; at += 250) expect((await sendDrafts(page, org, numbers.slice(at, at + 250))).added).toBe(250)
  const count = async (): Promise<number> => (await platformClient(page.request).call('companyMap.list', { params: { orgId: org.id }, query: { limit: 1, kind: 'number' } })).total
  const before = await count()
  const takeOut = async (key: string, entries: number): Promise<void> => {
    await openGraph(page, org, `entry=${key}`)
    await menuOf(page, key, 'out')
    const out = dialog(page, 'out')
    if (entries > 1) {
      await expect(out.locator('[data-take-out]')).toContainText(entries.toLocaleString('en'))
      await out.locator('[data-take-out]').click()
    }
    await expect(out).toHaveCount(0)
    await steps(page, 1)
  }
  const tooMany = changes(page).locator('[data-changes-too-many]')

  // the thing and its thousand numbers
  await takeOut('object/ticket', 1_001)
  await expect(tooMany).toHaveText(en('companyMap.graph.edit.changes.tooMany', { number: '1,001', max: '1,000' }))
  await expect(save(page)).toBeDisabled()
  await shot(page, 'too-many')
  // one step back, and it can be done in two
  await page.locator('[data-desk-undo]').click()
  await expect(tooMany).toHaveCount(0)
  await takeOut('number/n-7', 1)
  await save(page).click()
  await saved(page)
  await takeOut('object/ticket', 1_000)
  await expect(tooMany).toHaveCount(0)
  await save(page).click()
  await saved(page)
  expect(await count()).toBe(before - 1_000)
})

test('@speed a map of 1,000 entries is there within a second, and a change stands in it at once', async ({ page, org, browserName }) => {
  const words = Array.from({ length: 990 }, (_, n) => ({ kind: 'word' as const, content: { id: `word-${n}`, title: `Word ${n}`, description: `What we mean by it, number ${n}.`, source: { kind: 'person', ref: `Olivia ${n}` } } }))
  for (let at = 0; at < words.length; at += 330) await sendDrafts(page, org, words.slice(at, at + 330))
  const counts = browserName === 'chromium' && test.info().config.workers === 1 && (await budgetCounts(page))
  const open = async (): Promise<number> => {
    await page.goto(graphPath(org))
    // from the first byte of the page to the first box of the map on the screen
    return page.waitForFunction(() => document.querySelector('[data-stop]') && performance.now(), undefined, { polling: 'raf' }).then(async (one) => Math.round(Number(await one.jsonValue())))
  }
  const [size, onPhone, opens] = [page.viewportSize()!, [] as number[], [] as number[]]
  // on a phone it is one thing with what goes with it, out of the same 1,000
  await page.setViewportSize({ width: 390, height: 844 })
  for (let n = 0; n < (counts ? 20 : 3); n++) onPhone.push(await open())
  await expect(page.locator('[data-map-around]')).toBeVisible()
  await page.setViewportSize(size)
  for (let n = 0; n < (counts ? 20 : 3); n++) opens.push(await open())
  await rests(page)
  const changed: number[] = []
  for (let n = 0; n < 10; n++) {
    await menuOf(page, 'object/buyer', 'name')
    await page.locator('[data-name-title]').fill(`Buyer ${n}`)
    changed.push(await page.evaluate(async (name) => {
      const from = performance.now()
      document.querySelector<HTMLElement>('[data-name-save]')!.click()
      while (!document.querySelector('[data-stop="object/buyer"]')?.getAttribute('aria-label')?.includes(name)) await new Promise(requestAnimationFrame)
      return Math.round(performance.now() - from)
    }, `Buyer ${n}`))
  }
  const pressed = Date.now()
  await save(page).click()
  await saved(page)
  console.log(`[company map] 1,000 entries: content p95 ${percentile(opens, 0.95)} ms of ${opens.length}, on a phone ${percentile(onPhone, 0.95)} ms; a change stands in the picture after ${percentile(changed, 0.95)} ms (p95 of 10); saved after ${Date.now() - pressed} ms`)
  if (!counts) return
  expect(percentile(opens, 0.95)).toBeLessThan(1_000)
  expect(percentile(onPhone, 0.95)).toBeLessThan(1_000)
  expect(percentile(changed, 0.95)).toBeLessThan(200)
})
