/**
 * The corners of the page Databases (WIS-4, docs/cloud/data-connections.md), on the local stack with a made-up shop in its PostgreSQL:
 *
 * - A name of every script, a press twice, Back and Forward, a reload, two tabs, 200 % zoom and 360 pixels.
 * - Answers that take long, a save that the server loses, a line that is gone, and a sign-in that ends while somebody types.
 * - A personal space, where no word is about an organisation; and an organisation with 500 people.
 * - With 1,000 tables and 1,000 questions the page stands within a second.
 */
import { randomUUID } from 'node:crypto'
import { seedPeople } from './support/budgets.ts'
import { ask, bodyOf, change, closeShop, connect, fillRecord, openShop, readConnection, setDatabases, type Shop } from './support/databases.ts'
import { dialog, field, inBothThemes, open, pathOf, question, save, shot, tableRow, unsaved, WIDE, words } from './support/databases-page.ts'
import { expect, signInAs, signInEnds, test, type TestOrg } from './support/fixtures.ts'
import { STAGING_DIR } from './support/people.ts'
import { budgetCounts } from './support/perf.ts'
import { platformClient } from './support/platform.ts'
import { en } from './support/session-checks.ts'
import { expectNoSidewaysScroll } from './studio/support/studio.ts'

let shop: Shop
test.beforeEach(async ({ page, org }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  await setDatabases(page.request, org, true)
  shop = await openShop(`corner_${randomUUID().slice(0, 8)}`)
})
test.afterEach(async ({ page, org }) => {
  await page.goto('about:blank').catch(() => {})
  await signInAs(page, org.owner.email, '/unsubscribe')
  await setDatabases(page.request, org, false)
  await closeShop(shop)
})

/** As long as a name may be, with letters of several scripts and signs that a browser could take for its own. */
const ODD = `<b>Größe</b> 😀 שלום & دفع "x" ${'w'.repeat(24)}`.slice(0, 60)
const databases = async (page: Parameters<typeof open>[0], org: TestOrg) => (await platformClient(page.request).call('data.list', { params: { orgId: org.id } })).items

test('a name of every script, a press twice, Back and Forward, and a change that is not saved yet', async ({ page, org }) => {
  test.slow()
  await page.setViewportSize(WIDE)
  await page.goto(pathOf(org))
  await expect(page.getByText(words('list.none'))).toBeVisible()
  await page.locator('[data-connect]').first().click()
  await field(page, 'system').selectOption('postgresql')
  await field(page, 'name').fill(ODD)
  for (const [name, value] of [['host', shop.host], ['port', String(shop.port)], ['database', shop.database], ['user', shop.user], ['password', shop.password]] as const) await field(page, name).fill(value)
  await dialog(page, 'data-connect').locator('[data-more] summary').click()
  await dialog(page, 'data-connect').locator('[data-switch="plain"]').click()
  // twice, faster than the page can answer
  await dialog(page, 'data-connect').locator('[data-save]').dblclick()
  await expect(dialog(page, 'data-connect')).toHaveCount(0)
  await expect.poll(async () => (await databases(page, org)).map(({ name }) => name)).toEqual([ODD])
  const { id } = (await databases(page, org))[0]!
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(ODD)
  await expect(page.locator('main b')).toHaveCount(0)
  await expect(page.locator('[data-said="connection"]')).toHaveText(words('state.choose'), { timeout: 30_000 })

  // Back and Forward, a reload, and a change that is not saved yet
  await page.locator('[data-back]').click()
  await expect(page.locator('[data-connection]')).toHaveCount(1)
  await page.goBack()
  await expect(page.locator('[data-facts]')).toBeVisible()
  await page.goForward()
  await expect(page.locator('[data-connection]')).toHaveCount(1)
  await expect(page.locator('[data-facts]')).toHaveCount(0)
  await page.locator('[data-open-connection]').click()
  await page.reload()
  await expect(page.locator('[data-facts]')).toBeVisible()
  await page.locator('[data-schema="sales"] input').check()
  await expect(unsaved(page)).toBeVisible()
  await page.goBack()
  const leaving = page.getByRole('alertdialog').or(page.getByRole('dialog')).first()
  await expect(leaving).toContainText(words('seen.leaving'))
  await page.keyboard.press('Escape')
  await page.locator('[data-back]').click()
  await expect(leaving).toContainText(words('seen.leaving'))
  await page.keyboard.press('Escape')
  await expect(leaving).toHaveCount(0)
  await expect(page.locator('[data-schema="sales"] input')).toBeChecked()
  await save(page)
})

test('the time zone of a database: one that the world has, and taken without another check', async ({ page, org }) => {
  await page.setViewportSize(WIDE)
  const { id } = await connect(page.request, org, bodyOf(shop))
  const { proof } = await change(page.request, org, id, { seen: { schemas: ['sales'], tables: [] } })
  await open(page, org, id)
  await page.locator('[data-change-place]').click()
  await dialog(page, 'data-connect').locator('[data-more] summary').click()
  await expect(dialog(page, 'data-connect').getByText(words('hints.database.time_zone'))).toBeVisible()
  // nobody has to know how it is written, and a name that the world does not have cannot be chosen. The platform refuses it all the same
  await expect(field(page, 'time_zone').locator('option:checked')).toHaveText(words('form.clockUnsaid'))
  await expect(field(page, 'time_zone').locator('option[value="Berlin"]')).toHaveCount(0)
  const { settings, version } = await readConnection(page.request, org, id)
  const { sign_in: way, ...place } = settings!
  const refused = await platformClient(page.request).call('data.update', { params: { orgId: org.id, connectionId: id }, body: { expectedVersion: version, place: { way: way as 'password', settings: { ...place, time_zone: 'Berlin' }, relaySystemId: null } } }).catch((error: unknown) => error)
  expect(refused).toMatchObject({ status: 400 })
  await field(page, 'time_zone').selectOption('Europe/Berlin')
  await inBothThemes(page)
  await dialog(page, 'data-connect').locator('[data-save]').click()
  await expect(dialog(page, 'data-connect')).toHaveCount(0)
  await expect(page.locator('[data-said="connection"]')).toHaveText(words('state.ready'))
  const after = await readConnection(page.request, org, id)
  expect([after.settings?.time_zone, after.isChecking, after.proof]).toEqual(['Europe/Berlin', false, proof])
  await shot(page, 'time-zone-taken')
})

test('two tabs: what one of them does is on the other a little later, and both press "Check now" at once', async ({ page, org, consoleGuard }) => {
  test.slow()
  consoleGuard.allow(/status of 409/)
  await page.setViewportSize(WIDE)
  const { id } = await connect(page.request, org, bodyOf(shop))
  await change(page.request, org, id, { seen: { schemas: ['sales'], tables: [] } })
  await open(page, org, id)
  const other = await page.context().newPage()
  await other.setViewportSize(WIDE)
  await open(other, org, id)
  await page.locator('[data-pause="true"]').click()
  await expect(page.getByText(words('one.isPaused'))).toBeVisible()
  await expect(other.getByText(words('one.isPaused'))).toBeVisible({ timeout: 45_000 })
  await other.locator('[data-pause="false"]').click()
  await expect(other.locator('[data-said="connection"]')).toHaveText(words('state.ready'), { timeout: 30_000 })
  await expect(page.locator('[data-said="connection"]')).toHaveText(words('state.ready'), { timeout: 45_000 })
  await Promise.all([page, other].map((tab) => tab.locator('[data-check-now]').click()))
  for (const tab of [page, other]) await expect(tab.locator('[data-said="connection"]')).toHaveText(words('state.ready'), { timeout: 45_000 })
  await other.close()
})

test('1280 pixels at 200 % and a narrow phone, with the longest name there may be', async ({ page, org }) => {
  test.slow()
  const { id } = await connect(page.request, org, { ...bodyOf(shop), name: ODD })
  await change(page.request, org, id, { seen: { schemas: ['sales'], tables: [] } })
  await ask(page.request, org, id, ODD, `SELECT 1 AS "${'ü'.repeat(60)}"`)
  for (const [viewport, what] of [[{ width: 640, height: 450 }, '200 %'], [{ width: 360, height: 780 }, '360 pixels']] as const) {
    await page.setViewportSize(viewport)
    await page.goto(pathOf(org))
    await expect(page.locator('[data-connection]')).toBeVisible()
    await expectNoSidewaysScroll(page, `the list at ${what}`)
    await open(page, org, id)
    await expect(question(page, 'Größe')).toBeVisible()
    await page.locator('[data-open-question]').first().click()
    await expectNoSidewaysScroll(page, `one database at ${what}`)
    for (const [opens, name] of [['[data-change-place]', 'data-connect'], ['[data-change-limits]', 'data-limits'], ['[data-change-people]', 'data-people'], ['[data-delete]', 'data-delete']] as const) {
      await page.locator(opens).click()
      await expect(dialog(page, name)).toBeVisible()
      await expectNoSidewaysScroll(page, `${name} at ${what}`)
      await page.keyboard.press('Escape')
      await expect(dialog(page, name)).toHaveCount(0)
    }
  }
})

test('answers that take long, a save that is lost, and a sign-in that ends while somebody types', async ({ page, org, consoleGuard }) => {
  test.slow()
  consoleGuard.allow(/status of (401|403|500)|Failed to load resource|net::ERR/)
  await page.setViewportSize(WIDE)
  const { id } = await connect(page.request, org, bodyOf(shop))
  await change(page.request, org, id, { seen: { schemas: ['sales'], tables: [] } })

  // every answer takes five seconds: something says that it is read, and nothing says that there is nothing
  await page.route('**/data-connections**', async (route) => { await new Promise((done) => setTimeout(done, 5_000)); await route.continue().catch(() => {}) })
  await page.goto(pathOf(org))
  await expect(page.getByRole('status').filter({ hasText: words('reading') })).toBeVisible({ timeout: 20_000 })
  await expect(page.getByText(words('list.none'))).toHaveCount(0)
  await expect(page.locator('[data-connection="sales"]')).toBeVisible({ timeout: 20_000 })
  await page.goto(pathOf(org, id))
  await expect(page.getByRole('status').filter({ hasText: words('reading') }).first()).toBeVisible({ timeout: 20_000 })
  await expect(tableRow(page, 'sales.orders')).toBeVisible({ timeout: 30_000 })
  await page.unroute('**/data-connections**')

  // the server falls, then the line is gone: what was chosen and typed stays
  await page.locator('[data-schema="stock"] input').check()
  for (const answer of ['falls', 'gone'] as const) {
    await page.route(`**/data-connections/${id}`, (route) => (route.request().method() !== 'PATCH' ? route.continue() : answer === 'gone' ? route.abort('connectionfailed')
      : route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: { code: 'internal', message: 'made up', requestId: 'made-up' } }) })))
    await page.locator('[data-save-seen]').click()
    await expect(page.locator('.web-request-error').filter({ hasText: answer === 'gone' ? en('cloud.common.offline') : en('web.common.unexpected') })).toBeVisible()
    await expect(page.locator('[data-schema="stock"] input')).toBeChecked()
    await expect(page.locator('[data-save-seen]')).toBeEnabled()
    await page.unroute(`**/data-connections/${id}`)
  }
  await save(page)
  expect((await readConnection(page.request, org, id)).seen.schemas).toEqual(['sales', 'stock'])

  // the sign-in ends: the words wait for the same person, and a key does not
  const said = 'Everything that the shop has sold since it began, without the orders of our tests.'
  await page.goto(pathOf(org))
  await page.locator('[data-connect]').first().click()
  await field(page, 'system').selectOption('bigquery')
  await field(page, 'name').fill('The large one')
  await field(page, 'about').fill(said)
  await dialog(page, 'data-connect').locator('[data-is-secret]').first().fill('{"a key that nobody keeps": "in the browser"}')
  await field(page, 'project').fill('made-up-project')
  await signInEnds(page, dialog(page, 'data-connect').locator('[data-save]'))
  expect(await page.evaluate(() => JSON.stringify({ ...sessionStorage, ...localStorage }))).not.toContain('a key that nobody keeps')
  await signInAs(page, org.owner.email, pathOf(org))
  await expect(page.locator('[data-kept-typing] [data-kept-words]').filter({ hasText: said })).toBeVisible({ timeout: 30_000 })
  await inBothThemes(page)
})

test('a personal space: one person has the whole of it, and no word is about an organisation', async ({ org, browser }) => {
  test.slow()
  const context = await browser.newContext({ viewport: WIDE })
  const page = await context.newPage()
  const email = 'member@acme.test'
  await signInAs(page, email)
  const { org: personal } = await platformClient(page.request).call('me.personalSpace.create', {})
  const space: TestOrg = { ...org, id: personal.id, slug: personal.slug, name: personal.name, owner: { ...org.owner, email } }
  await setDatabases(page.request, space, true)
  try {
    const speaksOfNoOrganisation = async (where: string) => expect(await page.locator('main, [role="dialog"]').allInnerTexts().then((all) => all.join('\n')), where).not.toMatch(/organisation|\bowners?\b|\badmins?\b|administrator|colleague|\bteam\b/i)
    await page.goto(pathOf(space))
    await expect(page.getByText(words('list.none'))).toBeVisible()
    await speaksOfNoOrganisation('nothing there yet')
    const { id } = await connect(page.request, space, bodyOf(shop))
    await open(page, space, id)
    await speaksOfNoOrganisation('one that is new')
    await expect(page.locator('[data-change-people]')).toHaveCount(0)
    await page.locator('[data-schema="sales"] input').check()
    await page.locator('[data-new-rule]').fill('email')
    await page.locator('[data-add-rule]').click()
    await save(page)
    expect(await ask(page.request, space, id, 'how many', 'SELECT count(*) AS n FROM sales.orders')).toMatchObject({ state: 'ok', rows: [['9000']] })
    expect(await ask(page.request, space, id, 'who', 'SELECT email FROM sales.customers')).toMatchObject({ state: 'refused' })
    await expect(question(page, 'who')).toBeVisible({ timeout: 30_000 })
    await speaksOfNoOrganisation('one that was asked')
    for (const [opens, name] of [['[data-change-place]', 'data-connect'], ['[data-change-limits]', 'data-limits'], ['[data-table-row="sales.contact_list"] [data-open-table]', 'data-table'], ['[data-delete]', 'data-delete']] as const) {
      await page.locator(opens).click()
      await expect(dialog(page, name)).toBeVisible()
      await speaksOfNoOrganisation(name)
      await page.keyboard.press('Escape')
    }
    await shot(page, 'personal-space')
    // it goes, so that the next run begins with none
    await platformClient(page.request).call('data.delete', { params: { orgId: space.id, connectionId: id } })
  } finally {
    await setDatabases(page.request, space, false)
    await context.close()
  }
})

test('in an organisation with 500 people a few of them are found and chosen', async ({ page, org }) => {
  test.slow()
  await page.setViewportSize(WIDE)
  await seedPeople(org, 500, undefined, 'editor')
  const { id } = await connect(page.request, org, bodyOf(shop))
  await change(page.request, org, id, { seen: { schemas: ['sales'], tables: [] } })
  await open(page, org, id)
  await page.locator('[data-change-people]').click()
  const people = dialog(page, 'data-people')
  await people.locator('[data-audience-choice="people"]').check()
  await expect(people.locator('[data-person]')).toHaveCount(50)
  const all = (await platformClient(page.request).call('orgs.members.list', { params: { orgId: org.id }, query: { limit: 100 } })).items.filter(({ role }) => role === 'editor')
  const chosen = all.slice(-3)
  for (const { displayName, userId } of chosen) {
    await people.getByRole('searchbox').fill(displayName!)
    await people.locator(`[data-person="${userId}"] input`).check()
  }
  await expect(people.getByText(words('people.chosen_other', { number: 3, count: 3 }))).toBeVisible()
  await inBothThemes(page)
  await people.locator('[data-save]').click()
  await expect(people).toHaveCount(0)
  expect((await readConnection(page.request, org, id)).people.map((one) => one.id).sort()).toEqual(chosen.map(({ userId }) => userId).sort())
  await expect(page.locator('[data-audience="people"]')).toContainText(chosen[0]!.displayName!)
})

test('@speed with 1,000 tables and 1,000 questions the page stands within a second', async ({ page, org }) => {
  test.setTimeout(300_000)
  await page.setViewportSize(WIDE)
  shop = await openShop(shop.name, { tables: 1_000 })
  const { id } = await connect(page.request, org, bodyOf(shop))
  await change(page.request, org, id, { seen: { schemas: ['stock'], tables: [] } })
  await fillRecord(id, 1_000)
  const times: Record<'list' | 'database' | 'find', number[]> = { list: [], database: [], find: [] }
  const since = async (kind: keyof typeof times, what: () => Promise<void>) => { const begun = performance.now(); await what(); times[kind].push(performance.now() - begun) }
  await page.goto(pathOf(org))
  await expect(page.locator('[data-connection]')).toBeVisible()
  for (let n = 0; n < 20; n++) {
    await since('database', async () => {
      await page.locator('[data-open-connection]').click()
      await expect(page.locator('[data-table-row]')).toHaveCount(50)
      await expect(page.locator('[data-question]')).toHaveCount(50)
    })
    await since('find', async () => {
      await page.getByRole('searchbox', { name: words('tables.search') }).fill(`part_00${String(n + 10)}`)
      await expect(page.locator('[data-table-row]')).toHaveCount(10)
    })
    await since('list', async () => {
      await page.locator('[data-back]').click()
      await expect(page.locator('[data-connection]')).toBeVisible()
    })
  }
  const p95 = Object.fromEntries(Object.entries(times).map(([kind, all]) => [kind, Math.round(all.sort((a, b) => a - b)[Math.ceil(all.length * 0.95) - 1]!)]))
  test.info().annotations.push({ type: 'p95 in ms', description: JSON.stringify(p95) })
  console.log('p95 in ms', JSON.stringify(p95))
  if (await budgetCounts(page)) for (const ms of Object.values(p95)) expect(ms).toBeLessThan(1_000)
})
