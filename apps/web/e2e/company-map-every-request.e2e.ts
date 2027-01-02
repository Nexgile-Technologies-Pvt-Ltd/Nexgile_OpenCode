/**
 * PRV-6: when the server cannot answer, every page of the company map says so and comes back with one press (docs/test-scenarios/company-map.md), on the local stack.
 *
 * Each page is opened, and what it asked for is asked again with one of the questions failing, one after the other: once the server has a mistake, once the line is gone. Then the page is as before
 * because the answer was nothing that it shows, or it says so in place of what is missing and has one button, which brings all of it back. Nothing is left out without a word.
 *
 * The pages come from the list of the tabs, so a new one is tried from its first day.
 */
import type { Page, Request, Route } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { askable, noMapTours, setCompanyMap } from './support/company-map-ask.ts'
import { connectHelpDesk, SMALL_MAP, smallMap } from './support/company-map-graph.ts'
import { fromCompany } from './support/company-map.ts'
import { closeShop, setDatabases, type Shop } from './support/databases.ts'
import { expect, signInAs, test } from './support/fixtures.ts'
import { STAGING_DIR } from './support/people.ts'
import { en } from './support/session-checks.ts'
import { steady } from './support/waits.ts'

let shop: Shop | undefined
test.beforeEach(async ({ page, org }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  test.setTimeout(600_000)
  ;({ shop } = await askable(page, org, { notes: false }))
  await connectHelpDesk(page, org, shop)
  await smallMap(page, org, [THING])
  await noMapTours(page, org)
  await page.setViewportSize({ width: 1440, height: 900 })
})
test.afterEach(async ({ page, org }) => {
  await page.goto('about:blank').catch(() => {})
  await signInAs(page, org.owner.email, '/account')
  await Promise.all([setCompanyMap(page, org, false), setDatabases(page.request, org, false)])
  if (shop) await closeShop(shop)
  shop = undefined
})

const TABS = [...readFileSync(new URL('../src/company-map/tabs.ts', import.meta.url), 'utf8').matchAll(/\{ id: '([a-z]+)'/g)].map(([, id]) => id!)
const THING = { kind: 'thing' as const, content: { id: 'customer', title: 'Customer', in: { company: { object: 'buyer', key: 'id' }, support: { object: 'client', key: 'client_no' } }, leading: 'company', source: fromCompany('shop.customers') } }
/** One entry of each kind that this map has. */
const ONE_OF_EACH = [...new Map([...SMALL_MAP, THING].map(({ kind, content }) => [kind, `${kind}/${content.id}`])).values()]
const GROUPS: ReadonlyArray<readonly [string, readonly string[]]> = [
  ['every tab', [...TABS, 'sources/company']],
  ['an entry of each kind, on its page', ONE_OF_EACH.map((key) => `entries?entry=${key}`)],
  ['an entry of each kind, beside the picture, and the form for a new one', [...ONE_OF_EACH.map((key) => `graph?entry=${key}`), 'entries?page=new&make=number', 'entries?page=new&make=object']],
]
/**
 * What may fail without a word, because what it says stands there in another way or is no part of the page: the names of other entries (their ids stand there instead), how many entries there are in all
 * (beside the name of the map), and the short tours that somebody has seen.
 */
const EXTRAS = [/^\/company-map\/entries\//, /^\/company-map\?limit$/, /^\/company-map\/tours$/]

const AGAIN = new RegExp(`^(?:${[en('common.retry'), en('cloud.common.tryAgain')].join('|')})$`)
const BROKEN = { status: 500, contentType: 'application/json', body: JSON.stringify({ error: { code: 'internal', message: 'made up', requestId: 'made-up' } }) }

for (const [name, places] of GROUPS) {
  test(`each question of a page fails, one after the other: ${name}`, async ({ page, org, consoleGuard }) => {
    consoleGuard.allow(/Failed to load resource/)
    const found: string[] = []
    for (const place of places) {
      const asked = new Set<string>()
      const note = (request: Request) => { const one = questionOf(request, org.id); if (one) asked.add(one) }
      page.on('request', note)
      const before = await opened(page, org.slug, place)
      page.off('request', note)
      const again = page.locator('main').getByRole('button', { name: AGAIN })
      // a page can have such a button for something else, as for a question that no model answers
      const buttons = await again.count()
      for (const [at, one] of [...asked].entries()) {
        const fails = async (route: Route) => (questionOf(route.request(), org.id) !== one ? route.fallback() : at % 2 === 0 ? route.fulfill(BROKEN) : route.abort('internetdisconnected'))
        await page.route('**/company-map**', fails)
        await page.route('**/data-**', fails)
        const isOpenEntry = one === `/company-map/entries/${place.split('entry=')[1] ?? ''}`
        const isExtra = !isOpenEntry && EXTRAS.some((extra) => extra.test(one))
        await opened(page, org.slug, place)
        // a question that failed is asked again by itself in some places, so it can take a moment until the page says so
        const without = await settled(async () => ((await again.count()) > buttons || isExtra ? true : (await textOf(page)) === before))
        await page.unrouteAll({ behavior: 'wait' })
        // on a busy machine the page can be there a moment later
        const now = without ? before : await textOf(page)
        if (now !== before) {
          found.push(`${place}: without ${one} something is missing, and nobody is told: ${difference(before, now)}`)
          continue
        }
        // one button for each part of the page that is missing
        for (let left = await again.count(); left > buttons; left--) {
          // a part may ask again by itself just now, and its button goes before it is pressed
          const isGone = async () => (await again.count()) < left
          await again.first().click({ timeout: 10_000 }).catch(async (error: unknown) => { if (!await isGone()) throw error })
          if (!await settled(isGone)) found.push(`${place}: ${one} can be read again, and the button for it brings nothing`)
        }
        if (isExtra || await settled(async () => (await textOf(page)) === before)) continue
        const back = await textOf(page)
        if (back !== before) found.push(`${place}: ${one} came back, and the page did not: ${difference(before, back)}`)
      }
    }
    expect(found).toEqual([])
  })
}

/** Whether it comes to this within some seconds. */
const settled = (is: () => Promise<boolean>): Promise<boolean> => expect.poll(is, { timeout: 8_000 }).toBe(true).then(() => true, () => false)
/** What a page asks for about the map and the sources, without the values: `/company-map?limit`. The open line for news is no answer that a page waits for. */
function questionOf(request: Request, orgId: string): string | null {
  const url = new URL(request.url())
  const rest = url.pathname.split(`/api/v1/orgs/${orgId}`)[1]
  if (request.method() !== 'GET' || !rest || !/^\/(?:company-map|data-)/.test(rest) || rest === '/company-map/events' || rest.endsWith('/here')) return null
  return `${rest}${url.searchParams.size > 0 ? `?${[...url.searchParams.keys()].join('&')}` : ''}`
}
/** All words of the page, when it waits for nothing more. How long something is ago changes by itself. */
async function textOf(page: Page): Promise<string> {
  const read = () => page.evaluate(() => {
    const waits = [...document.querySelectorAll('main [data-answer-waits], main [aria-busy="true"]')].some((one) => one.checkVisibility())
    return waits ? `${Math.random()}` : document.querySelector('main')!.innerText.replace(/\s+/g, ' ').replace(/\b(?:\d+ (?:seconds?|minutes?) ago|just now|now)\b/g, 'just now').trim()
  })
  return steady(read, 600, { timeout: 30_000, what: 'the page' })
}
async function opened(page: Page, slug: string, place: string): Promise<string> {
  await page.goto('about:blank')
  await page.goto(`/o/${slug}/map/${place}`)
  await expect(page.locator('main')).toContainText(en('companyMap.title'), { timeout: 20_000 })
  return textOf(page)
}
/** The first words that are others. */
function difference(before: string, after: string): string {
  let at = 0
  while (before[at] === after[at] && at < before.length) at++
  return `"${before.slice(Math.max(0, at - 30), at + 90)}" is now "${after.slice(Math.max(0, at - 30), at + 90)}"`
}
