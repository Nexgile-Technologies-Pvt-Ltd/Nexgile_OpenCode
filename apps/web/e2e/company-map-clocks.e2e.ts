/**
 * By which clock a database writes (PRV-8, docs/cloud/data-connections.md): a till that writes 31 March, 23:30, and says no time zone, on the local stack.
 *
 * - Whoever describes its table reads that nobody has said the clock, and gets to the database with one press. So does whoever reads the entry.
 * - The time zone is chosen under "More settings", stands on the page of the database, needs no password, and can be taken out. From then on the order counts for March.
 * - A narrow page, both themes, the keyboard.
 */
import { randomUUID } from 'node:crypto'
import { approveAll, begin, openEntry, readEntry, saveDraft, sendDrafts } from './support/company-map.ts'
import { noMapTours, setCompanyMap } from './support/company-map-ask.ts'
import { bodyOf, change, checked, closeShop, connect, inShop, openShop, readConnection, setDatabases, type Shop } from './support/databases.ts'
import { dialog, fact, field, inBothThemes, open, shot, WIDE, words } from './support/databases-page.ts'
import { expect, signInAs, test } from './support/fixtures.ts'
import { STAGING_DIR } from './support/people.ts'
import { expectNoSidewaysScroll } from './studio/support/studio.ts'

let shop: Shop | undefined
test.beforeEach(async ({ page }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  await page.setViewportSize(WIDE)
})
test.afterEach(async ({ page, org }) => {
  await page.goto('about:blank').catch(() => {})
  await signInAs(page, org.owner.email, '/unsubscribe')
  await Promise.all([setCompanyMap(page, org, false), setDatabases(page.request, org, false)])
  if (shop) await closeShop(shop)
  shop = undefined
})

test('a source that says no time zone is asked about where its table is described, and its days are right once somebody has answered', async ({ page, context, org }) => {
  test.slow()
  await setDatabases(page.request, org, true)
  await setCompanyMap(page, org, true)
  await noMapTours(page, org)
  shop = await openShop(`e2e_${randomUUID().slice(0, 8)}`)
  await inShop(shop, `create table sales.receipts (no int primary key, rung_at timestamp not null, cents int not null); insert into sales.receipts values (1, '2026-03-31 23:30', 1200), (2, '2026-04-15 12:00', 800); grant select on sales.receipts to ${shop.user}`)
  const { id } = await connect(page.request, org, bodyOf(shop, { name: 'Tills' }))
  await checked(page.request, org, id)
  await change(page.request, org, id, { seen: { schemas: [], tables: [{ schema: 'sales', name: 'receipts' }] } })


  // ── whoever describes the table ──
  await begin(page, org, 'object', 'Receipt')
  await page.locator('select[data-write="source"]').selectOption({ label: 'Tills' })
  const tables = page.locator('[data-change-group="table"]').getByRole('combobox')
  await tables.fill('receipts')
  await page.getByRole('option', { name: /receipts/ }).first().click()
  // whoever sits in Berlin has it there already
  await page.locator('[data-object-clock]').selectOption('Europe/Berlin')
  const unsaid = page.locator('[data-clock-unsaid]')
  await expect(unsaid).toContainText('Tills writes times without a time zone')
  await unsaid.scrollIntoViewIfNeeded()
  await inBothThemes(page)
  await shot(page, 'form-of-a-thing', false)
  await page.setViewportSize({ width: 360, height: 800 })
  await expectNoSidewaysScroll(page, 'the form of a thing at 360 px')
  await page.setViewportSize(WIDE)
  const [database] = await Promise.all([context.waitForEvent('page'), unsaid.locator('[data-to-database]').click()])

  // ── whoever looks after the database, in the tab beside ──
  await database.locator('[data-change-place]').click()
  const more = dialog(database, 'data-connect').locator('[data-more] summary')
  await more.focus()
  await database.keyboard.press('Enter')
  const zone = field(database, 'time_zone')
  await expect(zone).toHaveValue('')
  await expect(zone.locator('option').first()).toHaveText(words('form.clockUnsaid'))
  await expect(dialog(database, 'data-connect').getByText(words('hints.database.time_zone'))).toBeVisible()
  await zone.selectOption({ label: 'Europe/Berlin' })
  await inBothThemes(database)
  await zone.evaluate((one) => one.scrollIntoView({ block: 'center' }))
  await shot(database, 'form-of-the-database', false)
  await dialog(database, 'data-connect').locator('[data-save]').click()
  await expect(dialog(database, 'data-connect')).toHaveCount(0)
  await expect(fact(database, 'clock')).toContainText('Europe/Berlin')
  await checked(page.request, org, id)
  expect((await readConnection(page.request, org, id)).settings).toMatchObject({ time_zone: 'Europe/Berlin' })

  // ── whoever wrote the entry: it is right now, and says so again once the clock is taken out ──
  await page.bringToFront()
  const key = await saveDraft(page, 'Receipt')
  const points = async () => (await readEntry(page, org, key)).open.map(({ code }) => code)
  expect(await points()).not.toContain('clock_unsaid')
  const counted = async (month: string, last: string) => (await (await page.request.get(`/api/v1/orgs/${org.id}/company-map/numbers/receipts/value?from=${month}-01&to=${month}-${last}`)).json() as { value: string }).value
  await sendDrafts(page, org, [{ kind: 'number', content: { id: 'receipts', title: 'Receipts', object: key.split('/')[1], formula: 'count()', unit: 'receipts', day: 'rung_at' } }])
  await approveAll(page, org, [key, 'number/receipts'])
  expect([await counted('2026-03', '31'), await counted('2026-04', '30')]).toEqual(['1', '1'])

  await database.bringToFront()
  await database.locator('[data-change-place]').click()
  await dialog(database, 'data-connect').locator('[data-more] summary').click()
  await zone.selectOption('')
  await dialog(database, 'data-connect').locator('[data-save]').click()
  await expect(dialog(database, 'data-connect')).toHaveCount(0)
  await expect(fact(database, 'clock')).toHaveCount(0)
  await database.close()
  expect(await points()).toContain('clock_unsaid')
  expect([await counted('2026-03', '31'), await counted('2026-04', '30')]).toEqual(['0', '2'])
  await openEntry(page, org, key)
  await expect(page.locator('[data-entry-part="open"], [data-entry-point="warning"]').first()).toContainText('nobody has said by which clock the source writes it')
  await shot(page, 'entry', false)
})
