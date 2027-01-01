/**
 * What a person hears who does not see the company map (GRF-4, #2454, docs/cloud/company-map-graph.md), with Orca: from box to box along the links, a link drawn and taken
 * back, the same as a list, and a change that somebody else makes meanwhile.
 */
import { expect, type Page } from '@playwright/test'
import { askable, setCompanyMap } from '../support/company-map-ask.ts'
import { box, connectHelpDesk, dialog, graphPath, readEntry, smallMap, word } from '../support/company-map-graph.ts'
import { closeShop, setDatabases, type Shop } from '../support/databases.ts'
import { test } from '../support/fixtures.ts'
import { platformClient } from '../support/platform.ts'
import { en } from '../support/session-checks.ts'
import { said, saidSince } from '../../../agent-console/e2e/by-ear/said.ts'
import { open, press } from './support.ts'

let shop: Shop | undefined
test.afterEach(async ({ page, org }) => {
  await Promise.all([setCompanyMap(page, org, false), setDatabases(page.request, org, false)])
  if (shop) await closeShop(shop)
  shop = undefined
})

/** Everything that is heard after this key, as one text. */
async function hears(page: Page, key: string): Promise<string> {
  await saidSince(0)
  const from = said().length
  await page.keyboard.press(key)
  await expect.poll(() => said().length, { message: `Orca says something after ${key}`, timeout: 10_000 }).toBeGreaterThan(from)
  const all = (await saidSince(from)).join(' | ')
  console.log(`${key}: ${all}`)
  return all
}

test('the company map: from box to box, a link, a step back, the list, and what somebody else changes', async ({ page: first, org, browserName }) => {
  ;({ shop } = await askable(first, org, { notes: false }))
  await connectHelpDesk(first, org, shop)
  await smallMap(first, org)
  const page = await open(first, graphPath(org))

  await box(page, 'object/shop-order').focus()
  const order = (await saidSince(0)).join(' | ')
  console.log(`first: ${order.slice(-400)}`)
  // along the link: what it is, and then where it leads
  const keys = ['ArrowRight', 'ArrowLeft', 'ArrowUp', 'ArrowDown']
  let way = ''
  for (const key of keys) {
    await box(page, 'object/shop-order').focus()
    way = await hears(page, key)
    if (way.includes('Shop order was bought by Buyer')) break
  }
  expect(way).toContain('Shop order was bought by Buyer')
  expect(way).toMatch(/Buyer, Object in company, 1 link, 1 entry speaks about it, Approved/)

  // a link: what to do now, and that it was done
  await box(page, 'object/parcel').focus()
  expect(await hears(page, 'l')).toContain(word('pick.link', { title: 'Parcel' }))
  await box(page, 'object/shop-order').focus()
  const asked = await hears(page, 'Enter')
  // Firefox says what the dialog is called, and that it is a region
  expect(asked).toMatch(browserName === 'firefox' ? /New link .*region/ : /dialog/)
  await expect(dialog(page, 'link').locator('[data-link-tried]')).toHaveAttribute('data-link-tried', '1.000', { timeout: 30_000 })
  await dialog(page, 'link').locator('[data-link-word]').fill('brings')
  await press(page, dialog(page, 'link').locator('[data-draw-link]'), /Done, and not saved yet: .*Parcel.*brings.*Shop order/, { isCutOff: false })
  // what was open goes with it, and nobody is told that it is not in the map
  const back = await hears(page, 'Control+z')
  expect(back).toMatch(/Taken back: .*Parcel.*brings.*Shop order/)
  expect(back).toContain('Parcel, Object in company, 0 links, Approved')
  expect(back).not.toContain(en('companyMap.graph.beside.notThere'))

  // taken out with the menu: that it is done, and where the keyboard is now
  expect(await hears(page, 'm')).toContain(word('act.join'))
  expect(await hears(page, 'Escape')).toMatch(/Parcel, Object in company, 0 links, Approved/)
  await hears(page, 'm')
  expect(await hears(page, 'End')).toContain(word('act.out'))
  const out = await hears(page, 'Enter')
  expect(out).toMatch(/Done, and not saved yet: .*Parcel/)
  expect(out).toMatch(/, Approved push button/)
  await hears(page, 'Control+z')

  // the same as a list, at the same entry
  await box(page, 'object/shop-order').focus()
  expect(await hears(page, 't')).toMatch(/List with 10 items.*Shop order link/)
  expect(await hears(page, 'ArrowUp')).toMatch(/Parcel link/)
  expect(await hears(page, 'Enter')).toMatch(/Parcel heading/)
  expect(await hears(page, 'Escape')).toMatch(/Parcel (visited )?link/)
  expect(await hears(page, 't')).toMatch(/Parcel, Object in company, 0 links, Approved/)

  // somebody else changes an entry: it is said once, and the focus stays where it is
  const focused = await page.evaluate(() => (document.activeElement as HTMLElement).dataset.stop)
  await saidSince(0)
  const from = said().length
  const params = { orgId: org.id, kind: 'number' as const, entryId: 'turnover' }
  const { revision, content } = await readEntry(first, org, 'number/turnover')
  await platformClient(first.request).call('companyMap.change', { params, body: { revision, content: { ...content, description: 'The totals of all orders, without the cancelled ones.' } } } as never)
  const sentence = en('companyMap.graph.changed', { title: 'Turnover' })
  await expect.poll(() => said().slice(from).some((one) => one.includes(sentence)), { timeout: 30_000 }).toBe(true)
  expect((await saidSince(from)).filter((one) => one.includes(sentence))).toHaveLength(1)
  expect(await page.evaluate(() => (document.activeElement as HTMLElement).dataset.stop)).toBe(focused)
})
