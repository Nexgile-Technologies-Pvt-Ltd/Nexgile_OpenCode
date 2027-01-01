/**
 * GRF-5: several people look at the same company map and change it (docs/cloud/company-map-graph.md), on the local stack with the real service.
 *
 * - Each sees who else looks and what they have open, and never the name of an entry that is not for them.
 * - Two people change different things at the same moment: both are saved, and each sees the other's within two seconds, with the picture where it was.
 * - Whoever is taken out of the organisation while they look sees no more of it, and nobody sees them.
 *
 * With 20 people, two copies of the service and a page that is not heard of any more: `apps/platform-api/src/company-map/graph/__tests__/looking.integration.ts`.
 */
import type { Page } from '@playwright/test'
import { expectNoSeriousViolations } from './support/axe.ts'
import { asOther, box, changes, connectHelpDesk, graphPath, middle, openGraph, readEntry, rename, rests, save, smallMap } from './support/company-map-graph.ts'
import { askable, setCompanyMap } from './support/company-map-ask.ts'
import { closeShop, setDatabases, type Shop } from './support/databases.ts'
import { expect, signInAs, test } from './support/fixtures.ts'
import { STAGING_DIR } from './support/people.ts'
import { budgetCounts } from './support/perf.ts'
import { platformClient } from './support/platform.ts'
import { en } from './support/session-checks.ts'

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
const SOON = { timeout: 2_000 }

const who = (page: Page) => page.locator('[data-lookers-words]')
const facesAt = (page: Page, key: string) => page.locator(`[data-faces-at="${key}"]`)
const press = async (page: Page, key: string): Promise<void> => {
  const { x, y } = await middle(page, key)
  await page.mouse.click(x, y)
}
const stands = (page: Page): Promise<string> => page.locator('[data-stop]').first().evaluate((one) => one.parentElement!.style.transform)
const one = (name: string): string => en('companyMap.graph.lookers.one', { name })

test('@speed each sees who else looks and what they have open; both change something at the same moment, and both are saved', async ({ page, browser, org, addMember }) => {
  for (const [email, role] of [[EDITOR, 'editor'], [ADMIN, 'admin'], [VIEWER, 'viewer']] as const) await addMember(org, email, role)
  await asOther(browser, org, ADMIN, async (adam) => {
    await expect(who(adam)).toHaveCount(0)
    await asOther(browser, org, EDITOR, async (eddie) => {
      await expect(who(adam)).toHaveText(one('Eddie Editor'), SOON)
      await expect(who(eddie)).toHaveText(one('Adam Admin'), SOON)
      const at = await stands(adam)
      await press(eddie, 'object/parcel')
      await expect(facesAt(adam, 'object/parcel')).toHaveText('EE', SOON)
      await expect(box(adam, 'object/parcel')).toHaveAttribute('aria-label', new RegExp(`${en('companyMap.graph.lookers.opened', { name: 'Eddie Editor' })}$`))
      await press(eddie, 'number/turnover')
      await expect(facesAt(adam, 'number/turnover')).toHaveText('EE', SOON)
      await expect(facesAt(adam, 'object/parcel')).toHaveCount(0)
      expect(await stands(adam)).toBe(at)
      await expectNoSeriousViolations(adam)

      // who sees nothing of the systems sees that they look, and not at what
      await asOther(browser, org, VIEWER, async (victor) => {
        await expect(who(victor)).toHaveText(en('companyMap.graph.lookers.two', { name: 'Adam Admin', other: 'Eddie Editor' }), SOON)
        await expect(victor.locator('[data-faces-at], [data-map-lookers] [data-goes-to]')).toHaveCount(0)
        expect(await victor.content()).not.toMatch(/turnover/i)
        // a link to the way between two entries says of what is not for them the same as of what never was
        for (const ends of ['from=number/turnover&to=object/buyer', 'from=object/never-was&to=object/nor-this']) {
          await victor.goto(graphPath(org, ends))
          await expect(victor.locator('[data-map-way]')).toHaveText(new RegExp(`${en('companyMap.graph.way.label')}${en('companyMap.graph.way.gone')}$`.replaceAll('.', '\\.')))
        }
      })
      await expect(who(adam)).toHaveText(one('Eddie Editor'), SOON)

      // a face leads to what its person has open
      await adam.locator('[data-map-lookers] [data-goes-to="number/turnover"]').click()
      await expect(adam.locator('[data-map-entry="number/turnover"]')).toBeVisible()
      await expect(facesAt(eddie, 'number/turnover')).toHaveText('AA', SOON)
      await adam.keyboard.press('Escape')

      await rename(adam, 'object/buyer', 'Buyer of Adam')
      await rename(eddie, 'object/parcel', 'Parcel of Eddie')
      await rests(adam)
      const before = await stands(adam)
      await Promise.all([save(adam).click(), save(eddie).click()])
      const began = Date.now()
      for (const each of [adam, eddie]) await expect(changes(each).locator('[data-changes-saved]')).toBeVisible({ timeout: 20_000 })
      await expect(box(adam, 'object/parcel')).toHaveAttribute('aria-label', /^Parcel of Eddie,/, { timeout: 10_000 })
      await expect(box(eddie, 'object/buyer')).toHaveAttribute('aria-label', /^Buyer of Adam,/, { timeout: 10_000 })
      console.log(`[company map] two people save at the same moment: each has both after ${Date.now() - began} ms`)
      expect([(await readEntry(page, org, 'object/buyer')).title, (await readEntry(page, org, 'object/parcel')).title]).toEqual(['Buyer of Adam', 'Parcel of Eddie'])
      expect(await stands(adam)).toBe(before)

      // and from the page of somebody who only looks on: from the save to the picture
      const { content, revision } = await readEntry(eddie, org, 'word/takings')
      const then = Date.now()
      await platformClient(eddie.request).call('companyMap.change', { params: { orgId: org.id, kind: 'word', entryId: 'takings' }, body: { revision, content: { ...content, title: 'Takings of today' }, note: '' } } as never)
      await expect(box(adam, 'word/takings')).toHaveAttribute('aria-label', /^Takings of today,/, { timeout: 10_000 })
      const took = Date.now() - then
      console.log(`[company map] a change of somebody else is seen after ${took} ms`)
      if (await budgetCounts(page)) expect(took).toBeLessThan(2_000)
    })
    await expect(who(adam)).toHaveCount(0, SOON)
    // another page of the map is not the graph: nobody is seen there
    await asOther(browser, org, EDITOR, async (eddie) => {
      await expect(who(adam)).toHaveText(one('Eddie Editor'), SOON)
      await eddie.goto(`/o/${org.slug}/map/entries`)
      await expect(who(adam)).toHaveCount(0, SOON)
    })
  })
})

test('whoever is taken out while they look sees no more of it and is not seen; with a slow line and after a line that was gone it goes on', async ({ page, browser, org, addMember, consoleGuard }) => {
  consoleGuard.allow(/Failed to load resource|status of 40[134]|ERR_INTERNET_DISCONNECTED|net::/)
  const userId = await addMember(org, EDITOR, 'editor')
  await openGraph(page, org)
  await asOther(browser, org, EDITOR, async (eddie) => {
    await expect(who(page)).toHaveText(one('Eddie Editor'), SOON)
    // the line of this page breaks, and comes back
    await page.context().setOffline(true)
    await press(eddie, 'object/ticket')
    await page.context().setOffline(false)
    await expect(facesAt(page, 'object/ticket')).toHaveText('EE', { timeout: 20_000 })
    // a second for each answer
    await eddie.route('**/api/v1/**', async (route) => { await new Promise((done) => setTimeout(done, 1_000)); await route.continue().catch(() => undefined) })
    await press(eddie, 'object/client')
    await expect(facesAt(page, 'object/client')).toHaveText('EE', { timeout: 4_000 })
    await eddie.unroute('**/api/v1/**')

    await platformClient(page.request).call('orgs.members.remove', { params: { orgId: org.id, userId } } as never)
    await expect(who(page)).toHaveCount(0, SOON)
    const again = await platformClient(eddie.request).call('companyMapGraph.here', { params: { orgId: org.id }, body: { window: crypto.randomUUID(), entry: 'object/client' } }).then(() => null, (error: { status?: number; message?: string }) => error)
    expect([again?.status, /client/i.test(again?.message ?? '')]).toEqual([404, false])
    await expect(who(page)).toHaveCount(0)
  })
})

test('two hours in a tab that nobody looks at: nothing is asked for, nobody sees this person, and the map is as it is now when they come back', async ({ page, browser, org, addMember }) => {
  await addMember(org, EDITOR, 'editor')
  await page.clock.install()
  await openGraph(page, org, 'entry=object/parcel')
  const shows = (state: 'visible' | 'hidden'): Promise<void> => page.evaluate((now) => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => now })
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => now === 'hidden' })
    document.dispatchEvent(new Event('visibilitychange'))
  }, state)
  const asked: string[] = []
  page.on('request', (request) => { if (/\/company-map\/(graph|events)/.test(request.url())) asked.push(`${request.method()} ${new URL(request.url()).pathname.split('/company-map')[1]}`) })
  await asOther(browser, org, EDITOR, async (eddie) => {
    await expect(facesAt(eddie, 'object/parcel')).toHaveText('OO', SOON)
    const before = await stands(page)
    await shows('hidden')
    await page.clock.fastForward('02:00:00')
    await expect(who(eddie)).toHaveCount(0, { timeout: 5_000 })
    await rename(eddie, 'object/parcel', 'Parcel of Eddie')
    await rename(eddie, 'object/ticket', 'Ticket of Eddie')
    await save(eddie).click()
    await expect(changes(eddie).locator('[data-changes-saved]')).toBeVisible({ timeout: 20_000 })
    expect(asked).toEqual([])
    await expect(page.locator('[data-map-entry] h2')).toHaveText('Parcel')

    const then = Date.now()
    await shows('visible')
    await page.clock.runFor(1_000)
    await expect(page.locator('[data-map-entry] h2')).toHaveText('Parcel of Eddie', { timeout: 10_000 })
    await expect(box(page, 'object/ticket')).toHaveAttribute('aria-label', /^Ticket of Eddie,/)
    console.log(`[company map] after two hours in the background the map is as it is now after ${Date.now() - then} ms`)
    expect(await stands(page)).toBe(before)
    await expect(facesAt(eddie, 'object/parcel')).toHaveText('OO', { timeout: 5_000 })
    // one line, and not one for each time that it would have been due
    expect(asked.filter((one) => one.endsWith('/events'))).toHaveLength(1)
    expect(asked.length).toBeLessThan(8)
  })
})
