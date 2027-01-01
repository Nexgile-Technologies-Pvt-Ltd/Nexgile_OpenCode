/**
 * GRF-5: a large company map with the real service (docs/cloud/company-map-graph.md#a-large-map): it comes short, what is in an entry comes when somebody is near it, a field is found that nobody has
 * looked at, and the way from an invoice in Finance to a complaint is there. With made-up entries and every distance: `company-map-large.e2e.ts`.
 *
 * `LARGE=10000` for the long run: so many boxes, and as many links again. `LARGE=500` for what a company has after some months: the page is there in a second (built app, one worker). `TRIES=40` opens it so often.
 */
import { asOther, connectHelpDesk, rests } from './support/company-map-graph.ts'
import { askable, setCompanyMap } from './support/company-map-ask.ts'
import { fromCompany, sendDrafts } from './support/company-map.ts'
import { closeShop, setDatabases, type Shop } from './support/databases.ts'
import { expectNoSeriousViolations } from './support/axe.ts'
import { expect, signInAs, test } from './support/fixtures.ts'
import { STAGING_DIR } from './support/people.ts'
import { budgetCounts } from './support/perf.ts'

const BOXES = Math.min(10_000, Number(process.env.LARGE ?? 1_200))
const AREAS = ['Sales', 'Finance', 'Support', 'Stock', 'Production']
const NOUN: Readonly<Record<string, string>> = { Sales: 'Order', Finance: 'Invoice', Support: 'Complaint', Stock: 'Parcel', Production: 'Batch' }
const ADMIN = 'admin@acme.test'

let shop: Shop | undefined
test.beforeEach(async ({ page, org }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  test.setTimeout(BOXES > 2_000 ? 400_000 : 120_000)
  ;({ shop } = await askable(page, org, { notes: false }))
  await connectHelpDesk(page, org, shop)
})
test.afterEach(async ({ page, org }) => {
  await page.goto('about:blank').catch(() => {})
  await signInAs(page, org.owner.email, '/account')
  await Promise.all([setCompanyMap(page, org, false), setDatabases(page.request, org, false)])
  if (shop) await closeShop(shop)
  shop = undefined
})
/** One of five in each area belongs to its area's first one, the first ones belong to the customer, and each has a link to another one like it. */
function company(): Parameters<typeof sendDrafts>[2][number][] {
  const text = (title: string) => ({ type: 'string', title, agents_may: ['show', 'group'] })
  // each at a place of its own: two entries of one table in two calls would be one that got another name
  const source = (n: number) => fromCompany(`shop.table_${n}`)
  const object = (id: string, title: string, area: string, n: number) => ({ kind: 'object' as const, area, content: { id, title, source: source(n), table: `shop.table_${n}`, key: ['id'], fields: { id: text('Number'), customer_id: text('Buyer number'), state: text('State'), ...(n % 97 === 5 ? { rare: text(`Seal ${n}`) } : {}) } } })
  const link = (id: string, title: string, from: string, to: string, area: string, n: number) => ({ kind: 'link' as const, area, content: { id, title, source: source(n), from: { object: from, fields: ['customer_id'] }, to: { object: to, fields: ['id'] }, many: 'from' } })
  const all: Parameters<typeof sendDrafts>[2][number][] = [object('customer', 'Customer', 'Sales', 0)]
  for (let n = 1; n < BOXES; n++) {
    const area = AREAS[n % AREAS.length]!
    const noun = NOUN[area]!
    all.push(object(`o${n}`, `${noun} ${Math.ceil(n / AREAS.length)}`, area, n))
    all.push(link(`a${n}`, 'belongs to', `o${n}`, n <= AREAS.length ? 'customer' : `o${(n % AREAS.length) || AREAS.length}`, area, n))
  }
  return all
}

test('@speed somebody opens a large map, goes from Finance to an invoice, finds a field and the way to a complaint', async ({ page, browser, org, addMember }) => {
  await addMember(org, ADMIN, 'admin')
  const entries = company()
  for (let at = 0; at < entries.length; at += 2_500) await sendDrafts(page, org, entries.slice(at, at + 2_500))
  await asOther(browser, org, ADMIN, async (adam) => {
    const picture = adam.locator('[data-map-picture]')
    // from far one mark for each area; a smaller map has a box for each entry
    const isFar = BOXES > 1_000
    const isThere = (): Promise<void> => isFar ? expect(adam.locator('[data-stop]')).toHaveCount(AREAS.length, { timeout: 30_000 }) : expect(adam.locator('[data-stop]').first()).toBeAttached()
    await isThere()
    if (isFar) await expect(picture).toHaveAttribute('data-map-far', 'true')
    // a development build reads more files than the browser keeps the times of
    await adam.addInitScript(() => performance.setResourceTimingBufferSize(5_000))
    const times: number[] = []
    const sinceOpening: number[] = []
    let [took, bytes] = [0, 0]
    for (let n = 0; n < Number(process.env.TRIES ?? 3); n++) {
      await adam.reload()
      await isThere()
      const one = await adam.evaluate(async () => {
        const answer = performance.getEntriesByType('resource').find(({ name }) => name.endsWith('/company-map/graph')) as PerformanceResourceTiming
        await new Promise(requestAnimationFrame)
        return { page: performance.now(), all: performance.now() - answer.startTime, answer: answer.duration, bytes: answer.encodedBodySize }
      })
      times.push(Math.round(one.all))
      sinceOpening.push(Math.round(one.page))
      ;[took, bytes] = [Math.max(took, Math.round(one.answer)), one.bytes]
    }
    for (const all of [times, sinceOpening]) all.sort((a, b) => a - b)
    const p95 = (all: number[]): number => all.at(Math.ceil(all.length * 0.95) - 1)!
    console.log(`[company map] ${entries.length} entries with the real service: the answer took at most ${took} ms, ${Math.round(bytes / 1000)} KB; from the question to the picture ${times.join(', ')} ms, from opening the page ${sinceOpening.join(', ')} ms`)
    if (await budgetCounts(adam)) {
      expect(p95(times)).toBeLessThan(2_000)
      if (entries.length <= 1_000) expect(p95(sinceOpening)).toBeLessThan(1_000)
    }

    // from far to one invoice
    await adam.locator('[data-map-show] [data-area="Finance"]').click()
    const find = adam.getByRole('combobox', { name: 'Find an entry' })
    await find.fill('Invoice 17')
    await find.press('Enter')
    const open = adam.locator('[data-map-entry] h2')
    await expect(open).toHaveText('Invoice 17')
    // what is in it was not in the answer
    await expect(adam.locator('[data-entry-fields]')).toContainText('Buyer number')
    await adam.getByRole('button', { name: 'Find the way from here' }).click()
    await find.fill('Complaint 9')
    await adam.locator('[data-map-found] [role="option"]', { hasText: /^Complaint 9(?!\d)/ }).click()
    await expect(adam.locator('[data-way-hidden]')).toBeVisible()
    await adam.locator('[data-way-hidden] button').click()
    await expect(adam.locator('[data-way-steps] > li')).toHaveText([/^Invoice 17 belongs to Invoice 1 /, /^Invoice 1 belongs to Customer/, /^Complaint 1 belongs to Customer/, /^Complaint 9 belongs to Complaint 1 /])
    await rests(adam)
    await expectNoSeriousViolations(adam)

    // a field that only a few have, by its name
    await find.fill('Seal 490')
    await expect(adam.locator('[data-map-found] [role="option"]')).toHaveCount(1)
    await find.press('Enter')
    await expect(adam.locator('[data-entry-fields]')).toContainText('Seal 490')
  })
})
