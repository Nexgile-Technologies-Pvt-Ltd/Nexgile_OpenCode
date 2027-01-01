/**
 * ONE-5 (#2445): which system leads, in a map with 1,000 entries, with two tabs, and with two people who decide at the same moment (docs/agents/who-counts.md). `TRIES=40` opens the page so often;
 * its time counts in the built app with one worker.
 */
import { setCompanyMap } from './support/company-map-ask.ts'
import { asOther } from './support/company-map-graph.ts'
import { sendDrafts } from './support/company-map.ts'
import { closeShop, setDatabases } from './support/databases.ts'
import { dialog, WIDE } from './support/databases-page.ts'
import { expect, signInAs, test } from './support/fixtures.ts'
import { STAGING_DIR } from './support/people.ts'
import { budgetCounts } from './support/perf.ts'
import { platformClient } from './support/platform.ts'
import { THING, twoClients, type TwoClients } from './support/two-clients.ts'

const ENTRIES = 1_000
let clients: TwoClients | undefined
test.beforeEach(() => test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not'))
test.afterEach(async ({ page, org }) => {
  await page.goto('about:blank').catch(() => {})
  await signInAs(page, org.owner.email, '/account')
  await Promise.all([setCompanyMap(page, org, false), setDatabases(page.request, org, false)])
  if (clients) await closeShop(clients.shop)
  clients = undefined
})

test('@speed among 1,000 entries the fields of a thing are there within a second', async ({ page, org, addMember }) => {
  test.setTimeout(240_000)
  await addMember(org, 'editor@acme.test', 'editor')
  clients = await twoClients(page, org, 'editor@acme.test')
  const text = (title: string) => ({ type: 'string', title, agents_may: ['show'] })
  await sendDrafts(page, org, Array.from({ length: ENTRIES - 3 }, (_, at) => ({
    kind: 'object' as const, content: { id: `order-${at}`, title: `Order ${at}`, source: { kind: 'database', ref: 'crm', place: `firm.orders_${at}` }, table: `firm.orders_${at}`, key: ['id'], fields: { id: text('Number'), total: text('Total') } },
  })))
  await page.setViewportSize(WIDE)
  await signInAs(page, 'editor@acme.test', `/o/${org.slug}/map/entries?entry=thing/${THING}`)
  const fields = page.locator('[data-leading-field="country"]')
  await expect(fields).toBeVisible()
  const times: number[] = []
  for (let n = 0; n < Number(process.env.TRIES ?? 3); n++) {
    await page.goto('about:blank')
    // the clock of the page, from the moment that it is opened
    await page.addInitScript(() => {
      const shown = (): void => { if (document.querySelector('[data-leading-field="country"]')) (window as { fieldsAt?: number }).fieldsAt ??= performance.now(); else requestAnimationFrame(shown) }
      requestAnimationFrame(shown)
    })
    await page.goto(`/o/${org.slug}/map/entries?entry=thing/${THING}`)
    await expect(fields).toBeVisible()
    times.push(Math.round((await page.waitForFunction(() => (window as { fieldsAt?: number }).fieldsAt).then((at) => at.jsonValue()))!))
  }
  times.sort((a, b) => a - b)
  console.log(`[which system leads] ${ENTRIES} entries: from opening the page to its fields ${times.join(', ')} ms`)
  if (await budgetCounts(page)) expect(times.at(Math.ceil(times.length * 0.95) - 1)!).toBeLessThan(1_000)
})

test('two people decide at the same moment: the second one is told, and nothing is overwritten in silence; a second tab, Back and Forward', async ({ page, browser, org, addMember, consoleGuard }) => {
  test.setTimeout(240_000)
  consoleGuard.allow(/Failed to load resource: the server responded with a status of 409/)
  await Promise.all(['editor@acme.test', 'member@acme.test'].map((who) => addMember(org, who, 'editor')))
  clients = await twoClients(page, org, 'editor@acme.test')
  const path = `/o/${org.slug}/map/entries?entry=thing/${THING}`
  const entry = () => platformClient(page.request).call('companyMap.get', { params: { orgId: org.id, kind: 'thing', entryId: THING } as never })
  await page.setViewportSize(WIDE)
  await signInAs(page, 'editor@acme.test', path)
  const before = (await entry()).revision
  await page.locator('[data-leading-field="in_charge"] [data-leading-decide]').click()
  const mine = dialog(page, 'map-leads')
  await mine.locator('[data-lead-choice="erp"] input').check()
  await asOther(browser, org, 'member@acme.test', async (mia) => {
    await mia.goto(path)
    await mia.locator('[data-leading-field="in_charge"] [data-leading-decide]').click()
    const theirs = dialog(mia, 'map-leads')
    await theirs.locator('[data-lead-choice="crm"] input').check()
    await theirs.locator('[data-lead-save="draft"]').click()
    await expect(theirs).toHaveCount(0)
    await expect(mia.locator('[data-leading-field="in_charge"] [data-leading-waits="crm"]')).toBeVisible()
  })
  await mine.locator('[data-lead-save="draft"]').click()
  // theirs stands, and whoever was second hears that it is another one now
  await expect.poll(async () => (await entry()).content.leads).toEqual({ name: 'crm', country: 'erp', in_charge: 'crm' })
  expect((await entry()).revision).toBe(before + 1)
  await expect(page.locator('main, [role="dialog"], [data-sonner-toaster]').filter({ hasText: /changed|another version|meanwhile/i }).first()).toBeVisible()

  // a second tab sees what the first one saves
  const second = await page.context().newPage()
  await second.goto(path)
  await expect(second.locator('[data-leading-field="in_charge"] [data-leading-waits="crm"]')).toBeVisible()
  await page.goto(path)
  await page.locator('[data-leading-field="in_charge"] [data-leading-decide]').click()
  await mine.locator('[data-lead-choice="erp"] input').check()
  await mine.locator('[data-lead-save="draft"]').click()
  await expect(page.locator('[data-leading-field="in_charge"] [data-leading-waits="erp"]')).toBeVisible()
  await expect(second.locator('[data-leading-field="in_charge"] [data-leading-waits="erp"]')).toBeVisible({ timeout: 15_000 })
  await second.close()

  // Back and Forward: nothing is open that nobody opened, and nothing is saved twice
  const saved = (await entry()).revision
  await page.locator('[data-leading-field="name"] [data-leading-decide]').click()
  await expect(mine).toBeVisible()
  await page.goBack()
  await page.goForward()
  await expect(page.locator('[data-leading-field="name"]')).toBeVisible()
  expect((await entry()).revision).toBe(saved)
})
