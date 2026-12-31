/**
 * The databases that a chat can ask (WIS-4, docs/cloud/data-connections.md), their page under Settings, on the local stack with a made-up shop in its PostgreSQL:
 *
 * - The whole way: nothing is there, a wrong form, connect, the proof, choose, hide, allow a view, ask, the record, limits, people.
 * - What goes wrong: a refused password, an account that can write, a column that was hidden and is gone, somebody else who was faster, an answer that is lost.
 * - An Editor sees what is open to them, a Viewer nothing. One that is not there.
 * - 2,000 tables, 2,000 questions. 390 and 320 px, axe in both themes, the keyboard alone.
 * - The switch: off, and turned off while the page is open.
 */
import { randomUUID } from 'node:crypto'
import type { Page } from '@playwright/test'
import { expectNoSeriousViolations } from './support/axe.ts'
import { ask, bodyOf, change, checked, closeShop, connect, fillRecord, inShop, openShop, readConnection, setDatabases, type Shop } from './support/databases.ts'
import { expect, signedInRequestContext, signInAs, test, type TestOrg } from './support/fixtures.ts'
import { STAGING_DIR } from './support/people.ts'
import { en } from './support/session-checks.ts'
import { expectNoSidewaysScroll } from './studio/support/studio.ts'

let shop: Shop
test.beforeEach(async ({ page, org }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  await setDatabases(page.request, org, true)
  shop = await openShop(`e2e_${randomUUID().slice(0, 8)}`)
})
test.afterEach(async ({ page, org }) => {
  await page.goto('about:blank').catch(() => {})
  await signInAs(page, org.owner.email, '/account')
  await setDatabases(page.request, org, false)
  await closeShop(shop)
})

const WIDE = { width: 1440, height: 900 }
const words = (key: string, values?: Record<string, string | number>) => en(`web.data.${key}`, values)
const pathOf = (org: TestOrg, connectionId?: string) => `/o/${org.slug}/settings/databases${connectionId ? `?connection=${connectionId}` : ''}`
const dialog = (page: Page, name: string) => page.locator(`[data-settings-dialog="${name}"]`)
const field = (page: Page, name: string) => dialog(page, 'data-connect').locator(`[data-field="${name}"]`)
const tableRow = (page: Page, title: string) => page.locator(`[data-table-row="${title}"]`)
const fact = (page: Page, name: string) => page.locator(`[data-fact="${name}"]`)
const question = (page: Page, title: string) => page.locator('[data-question]').filter({ hasText: title })
const unsaved = (page: Page) => page.locator('[data-unsaved]')
async function open(page: Page, org: TestOrg, connectionId: string): Promise<void> {
  await page.goto(pathOf(org, connectionId))
  await expect(page.locator('[data-facts]')).toBeVisible()
}
async function inBothThemes(page: Page): Promise<void> {
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectNoSeriousViolations(page)
  }
}
async function save(page: Page): Promise<void> {
  await page.locator('[data-save-seen]').click()
  await expect(unsaved(page)).toHaveCount(0)
}
/** For the closing comment and the guide: `SHOTS=<folder>`. */
async function shot(page: Page, name: string): Promise<void> {
  const folder = process.env.SHOTS
  if (folder) await page.screenshot({ path: `${folder}/${name}.png`, fullPage: true })
}

test('from nothing to a database that answers and keeps its hidden columns', async ({ page, org, consoleGuard }) => {
  test.slow()
  consoleGuard.allow(/status of 400/)
  await page.setViewportSize(WIDE)
  await page.goto(pathOf(org))
  await expect(page.getByText(words('list.none'))).toBeVisible()
  await inBothThemes(page)
  await page.locator('[data-connect]').click()
  // nothing entered: each field says what it needs, and the first one has the focus
  await dialog(page, 'data-connect').locator('[data-save]').click()
  await expect(field(page, 'name')).toBeFocused()
  await expect(dialog(page, 'data-connect').getByText(words('wrong.missing')).first()).toBeVisible()
  await inBothThemes(page)
  const { settings, secret } = bodyOf(shop)
  await field(page, 'system').selectOption('postgresql')
  await field(page, 'name').fill('sales')
  await field(page, 'about').fill('What the shop sold, and to whom.')
  await field(page, 'host').fill(`https://${shop.host}`)
  for (const name of ['port', 'database', 'user'] as const) await field(page, name).fill(String(settings[name]))
  await field(page, 'password').fill(String(secret.password))
  await dialog(page, 'data-connect').locator('[data-save]').click()
  await expect(field(page, 'host')).toBeFocused()
  await expect(dialog(page, 'data-connect').getByText(words('wrong.host'))).toBeVisible()
  await field(page, 'host').fill(shop.host)
  await dialog(page, 'data-connect').locator('[data-more] summary').click()
  await dialog(page, 'data-connect').locator('[data-switch="plain"]').click()
  await inBothThemes(page)
  await dialog(page, 'data-connect').locator('[data-save]').click()

  // the proof comes by itself, and until something is chosen nobody can ask
  await expect(dialog(page, 'data-connect')).toHaveCount(0)
  await expect(page.locator('[data-check="no_write"][data-answer="yes"]')).toBeVisible({ timeout: 30_000 })
  await expect(page.locator('[data-check="certificate"][data-answer="not_tested"]')).toBeVisible()
  await expect(page.getByText(words('one.chooseNow'))).toBeVisible()
  await expect(page.locator('[data-table-row]')).toHaveCount(6)
  const connectionId = new URL(page.url()).searchParams.get('connection')!
  await page.locator('[data-schema="sales"] input').check()
  await tableRow(page, 'stock.articles').locator('input').check()
  await page.locator('[data-new-rule]').fill('email')
  await page.locator('[data-add-rule]').click()
  await expect(page.locator('[data-new-rule]')).toBeFocused()
  await tableRow(page, 'sales.customers').locator('[data-open-table]').click()
  await expect(dialog(page, 'data-table').locator('[data-column="email"]')).toHaveAttribute('data-shown', 'nothing')
  await dialog(page, 'data-table').locator('[data-column="phone"] select').selectOption('last_four')
  await inBothThemes(page)
  await dialog(page, 'data-table').locator('[data-done]').click()
  await expect(unsaved(page)).toHaveAttribute('data-unsaved', 'seen hidden')
  await inBothThemes(page)
  // nothing has changed yet
  expect((await readConnection(page.request, org, connectionId)).state).toBe('choose')
  await save(page)
  await expect(page.locator('[data-said="connection"]')).toHaveText(words('state.ready'))
  await expect(fact(page, 'hidden')).toContainText('email')

  // a view shows the address under another name: it is closed until somebody has looked at it
  await expect(page.locator('[data-to-look-at="1"]')).toBeVisible()
  expect(await ask(page.request, org, connectionId, 'the view', 'SELECT contact FROM sales.contact_list')).toMatchObject({ state: 'refused', reason: 'look_at_view' })
  await page.locator('[data-show-to-look-at]').click()
  await expect(page.locator('[data-table-row]')).toHaveCount(1)
  await tableRow(page, 'sales.contact_list').locator('[data-open-table]').click()
  await expect(dialog(page, 'data-table').locator('[data-view]')).toContainText('sales.customers')
  await dialog(page, 'data-table').locator('[data-column="contact"] select').selectOption('nothing')
  await dialog(page, 'data-table').locator('[data-switch="allow-view"]').click()
  await inBothThemes(page)
  await dialog(page, 'data-table').locator('[data-done]').click()
  await save(page)
  await expect(page.locator('[data-to-look-at]')).toHaveCount(0)

  // a question of each kind, and all of them in the record
  const count = await ask(page.request, org, connectionId, 'how many customers', 'SELECT count(*) FROM sales.customers')
  expect(count).toMatchObject({ state: 'ok', rows: [['400']] })
  expect((await ask(page.request, org, connectionId, 'a phone', 'SELECT phone FROM sales.customers ORDER BY id LIMIT 1')).rows).toEqual([['...0001']])
  expect(await ask(page.request, org, connectionId, 'an address', 'SELECT email FROM sales.customers')).toMatchObject({ state: 'refused', reason: 'hidden_column', rows: [] })
  expect(await ask(page.request, org, connectionId, 'an address through the view', 'SELECT contact FROM sales.contact_list')).toMatchObject({ state: 'refused', reason: 'hidden_column' })
  expect(await ask(page.request, org, connectionId, 'take one away', 'DELETE FROM sales.orders WHERE id = 1')).toMatchObject({ state: 'refused', reason: 'writes' })
  await page.reload()
  await expect(page.locator('[data-question]')).toHaveCount(6)
  await question(page, 'take one away').locator('[data-open-question]').click()
  await expect(question(page, 'take one away').locator('[data-statement]')).toHaveText('DELETE FROM sales.orders WHERE id = 1')
  await question(page, 'how many customers').locator('[data-open-question]').click()
  await expect(question(page, 'how many customers').locator('[data-question-fact="rows"]')).toContainText('1')
  await inBothThemes(page)
  await shot(page, 'page-light')
  await page.emulateMedia({ colorScheme: 'dark' })
  await shot(page, 'page-dark')
  await page.emulateMedia({ colorScheme: 'light' })
  await page.locator('[data-end-filter]').selectOption('refused')
  await expect(page.locator('[data-question]')).toHaveCount(4)

  // a limit of one megabyte: the question that would read more is not asked
  await page.locator('[data-change-limits]').click()
  const limits = dialog(page, 'data-limits')
  await limits.locator('[data-limit="bytes"]').fill('0.0001')
  await limits.locator('[data-save]').click()
  await expect(limits.locator('[data-limit="bytes"]')).toBeFocused()
  await inBothThemes(page)
  await limits.locator('[data-limit="bytes"]').fill('0.001')
  await limits.getByLabel(words('limits.perTerabyte')).fill('6.25')
  await limits.locator('[data-save]').click()
  await expect(limits).toHaveCount(0)
  expect(await ask(page.request, org, connectionId, 'all of it twice', 'SELECT a.id FROM sales.orders a CROSS JOIN sales.orders b')).toMatchObject({ state: 'over_limit', reason: 'bytes' })
  await page.locator('[data-end-filter]').selectOption('over_limit')
  await expect(question(page, 'all of it twice')).toBeVisible({ timeout: 30_000 })
})

test('what goes wrong says so, and nothing is lost', async ({ page, org, addMember, consoleGuard }) => {
  test.slow()
  consoleGuard.allow(/status of (400|404|409|503)/)
  await page.setViewportSize(WIDE)
  // a password that is refused: the check says which step, and the right one is entered without the rest again
  const { id } = await connect(page.request, org, { ...bodyOf(shop), settings: { ...bodyOf(shop).settings, user: 'nobody_here' } })
  await open(page, org, id)
  await expect(page.locator('[data-said="connection"]')).toHaveText(words('state.failing'))
  await expect(page.locator('[data-check="sign_in"][data-answer="no"]')).toBeVisible()
  await inBothThemes(page)
  await page.locator('[data-change-place]').click()
  await expect(field(page, 'password')).toHaveValue('')
  await expect(dialog(page, 'data-connect').getByText(words('form.secretKept'))).toBeVisible()
  await field(page, 'user').fill(shop.writer)
  await dialog(page, 'data-connect').locator('[data-save]').click()
  // the account of the shop can write: it is not taken, whatever else is right
  await expect(page.locator('[data-check="no_write"][data-answer="no"]')).toBeVisible({ timeout: 30_000 })
  await expect(page.locator('[data-said="connection"]')).toHaveText(words('state.failing'))
  await page.locator('[data-change-place]').click()
  await field(page, 'user').fill(shop.user)
  await dialog(page, 'data-connect').locator('[data-save]').click()
  await expect(page.locator('[data-said="connection"]')).toHaveText(words('state.choose'), { timeout: 30_000 })
  // another server gets no password that was entered for this one
  await page.locator('[data-change-place]').click()
  await field(page, 'host').fill('localhost')
  await dialog(page, 'data-connect').locator('[data-save]').click()
  await expect(field(page, 'password')).toBeFocused()
  await expect(dialog(page, 'data-connect').getByText(words('wrong.secretAgain'))).toBeVisible()
  await dialog(page, 'data-connect').getByRole('button', { name: en('cloud.common.cancel') }).click()

  // two people at once: the slower one sees it, keeps their choice, and decides
  await addMember(org, 'admin@acme.test', 'admin')
  const other = await signedInRequestContext('admin@acme.test')
  await page.locator('[data-schema="sales"] input').check()
  await page.locator('[data-new-rule]').fill('email')
  await page.locator('[data-add-rule]').click()
  await change(other.request, org, id, { seen: { schemas: ['stock'], tables: [] } })
  await page.locator('[data-save-seen]').click()
  await expect(page.locator('[data-refused]')).toHaveText(words('refused.changed'))
  await expect(page.locator('[data-schema="sales"] input')).toBeChecked()
  expect((await readConnection(page.request, org, id)).seen.schemas).toEqual(['stock'])
  await expect(page.locator('[data-save-seen]')).toBeEnabled()
  await save(page)
  expect(await readConnection(page.request, org, id)).toMatchObject({ seen: { schemas: ['sales'] }, state: 'ready' })
  await other.request.dispose()

  // the hidden column has another name in the database: the table is closed until somebody says which one it is
  await change(page.request, org, id, { hidden: [{ schema: 'sales', table: 'customers', column: 'email', shown: 'nothing' }] })
  await inShop(shop, 'alter table sales.customers rename column email to mail_address')
  await open(page, org, id)
  await page.locator('[data-check-now]').click()
  await expect(tableRow(page, 'sales.customers')).toHaveAttribute('data-table-state', 'lost_rule', { timeout: 30_000 })
  expect(await ask(page.request, org, id, 'the new name', 'SELECT mail_address FROM sales.customers')).toMatchObject({ state: 'refused', reason: 'lost_rule', rows: [] })
  await tableRow(page, 'sales.customers').locator('[data-open-table]').click()
  await inBothThemes(page)
  await page.locator('[data-lost="email"] [data-lost-next]').selectOption('mail_address')
  await page.locator('[data-lost="email"] [data-lost-hide]').click()
  await expect(page.locator('[data-lost]')).toHaveCount(0)
  await dialog(page, 'data-table').locator('[data-done]').click()
  await save(page)
  expect(await ask(page.request, org, id, 'the new name again', 'SELECT mail_address FROM sales.customers')).toMatchObject({ state: 'refused', reason: 'hidden_column' })

  // an answer that does not come
  await page.route('**/data-connections/*/tables?*', (route) => route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: { code: 'unavailable', message: 'away', requestId: 'made-up' } }) }))
  await page.locator('[data-schema-filter]').selectOption('stock')
  await expect(page.locator('[data-not-read]').first()).toBeVisible({ timeout: 30_000 })
  await inBothThemes(page)
  await page.unroute('**/data-connections/*/tables?*')
  await page.locator('[data-try-again]').last().click()
  await expect(tableRow(page, 'stock.articles')).toBeVisible()

  // paused, gone on, deleted
  await page.locator('[data-pause="true"]').click()
  await expect(page.getByText(words('one.isPaused'))).toBeVisible()
  await page.locator('[data-pause="false"]').click()
  await expect(page.locator('[data-said="connection"]')).toHaveText(words('state.ready'), { timeout: 30_000 })
  await page.locator('[data-delete]').click()
  await dialog(page, 'data-delete').getByRole('textbox').fill('sales')
  await dialog(page, 'data-delete').getByRole('button', { name: words('remove.button') }).click()
  await expect(page.getByText(words('list.none'))).toBeVisible()
  await page.goto(pathOf(org, id))
  await expect(page.getByRole('heading', { name: words('one.goneTitle') })).toBeVisible()
  await inBothThemes(page)
})

test('an Editor sees what is open to them, and a Viewer nothing', async ({ page, org, addMember, consoleGuard }) => {
  test.slow()
  consoleGuard.allow(/status of (403|404)/)
  await page.setViewportSize(WIDE)
  const { id } = await connect(page.request, org, bodyOf(shop))
  await change(page.request, org, id, { seen: { schemas: ['sales'], tables: [] }, hidden: [{ schema: null, table: null, column: 'email', shown: 'nothing' }] })
  await connect(page.request, org, bodyOf(shop, { name: 'people of the shop' })).then((other) => change(page.request, org, other.id, { seen: { schemas: ['hr'], tables: [] }, audience: { of: 'people', people: [] } }))
  await ask(page.request, org, id, 'what the owner asked', 'SELECT count(*) FROM sales.orders')
  const editor = await addMember(org, 'editor@acme.test', 'editor')
  await addMember(org, 'viewer@acme.test', 'viewer')

  await signInAs(page, 'editor@acme.test', '/account')
  await ask(page.request, org, id, 'what the editor asked', 'SELECT count(*) FROM sales.customers')
  await page.goto(pathOf(org))
  await expect(page.locator('[data-connection]')).toHaveCount(1)
  await page.locator('[data-connection="sales"] [data-open-connection]').click()
  await expect(page.locator('[data-facts]')).toBeVisible()
  await expect(page.locator('[data-table-row]')).toHaveCount(3)
  await expect(tableRow(page, 'sales.contact_list')).toHaveCount(0)
  await expect(page.locator('[data-question]')).toHaveCount(1)
  await expect(question(page, 'what the editor asked')).toBeVisible()
  for (const name of ['connect', 'change-place', 'pause', 'delete', 'check-now', 'change-limits', 'change-people', 'new-rule', 'save-seen']) await expect(page.locator(`[data-${name}]`)).toHaveCount(0)
  await expect(page.getByText(shop.user)).toHaveCount(0)
  await tableRow(page, 'sales.customers').locator('[data-open-table]').click()
  await expect(dialog(page, 'data-table').locator('[data-column="email"]')).toHaveAttribute('data-shown', 'nothing')
  await expect(dialog(page, 'data-table').locator('select')).toHaveCount(0)
  await inBothThemes(page)
  await page.keyboard.press('Escape')
  await inBothThemes(page)

  // the owner opens the other one for this Editor alone
  await signInAs(page, org.owner.email, '/account')
  await page.goto(pathOf(org))
  await page.locator('[data-connection="people of the shop"] [data-open-connection]').click()
  await page.locator('[data-change-people]').click()
  await dialog(page, 'data-people').locator(`[data-person="${editor}"] input`).check()
  await inBothThemes(page)
  await dialog(page, 'data-people').locator('[data-save]').click()
  await expect(page.locator('[data-audience="people"]')).toContainText('Eddie Editor')
  await signInAs(page, 'editor@acme.test', '/account')
  await page.goto(pathOf(org))
  await expect(page.locator('[data-connection]')).toHaveCount(2)

  await signInAs(page, 'viewer@acme.test', '/account')
  await page.goto(pathOf(org, id))
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
  await expect(page.locator('[data-facts]')).toHaveCount(0)
  await expect(page.getByRole('link', { name: en('web.settings.databases.title'), exact: true })).toHaveCount(0)
})

test('on a phone nothing is wider than the screen, and the keyboard alone is enough', async ({ page, org }) => {
  test.slow()
  const { id } = await connect(page.request, org, bodyOf(shop, { name: `a name of sixty letters ${'x'.repeat(36)}` }))
  await change(page.request, org, id, { seen: { schemas: ['sales'], tables: [] }, hidden: [{ schema: null, table: null, column: 'email', shown: 'nothing' }] })
  await ask(page.request, org, id, 'x'.repeat(120), `SELECT count(*) AS ${'y'.repeat(60)} FROM sales.orders`)
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 844 })
    await page.goto(pathOf(org))
    await expect(page.locator('[data-connection]')).toBeVisible()
    await expectNoSidewaysScroll(page, `the list at ${width} px`)
    await open(page, org, id)
    await expect(page.locator('[data-table-row]').first()).toBeVisible()
    await page.locator('[data-open-question]').first().click()
    await page.locator('[data-new-rule]').fill('city')
    await page.locator('[data-add-rule]').click()
    await expectNoSidewaysScroll(page, `one database at ${width} px`)
    await inBothThemes(page)
    await shot(page, `phone-${width}`)
    await page.locator('[data-discard]').click()
    for (const [opens, name] of [['[data-change-place]', 'data-connect'], ['[data-change-limits]', 'data-limits'], ['[data-change-people]', 'data-people'], ['[data-table-row="sales.customers"] [data-open-table]', 'data-table']] as const) {
      await page.locator(opens).click()
      await expect(dialog(page, name)).toBeVisible()
      await expectNoSidewaysScroll(page, `${name} at ${width} px`)
      await inBothThemes(page)
      await page.keyboard.press('Escape')
      await expect(dialog(page, name)).toHaveCount(0)
      await expect(page.locator(opens)).toBeFocused()
    }
  }
  await page.setViewportSize(WIDE)
  await open(page, org, id)
  await page.locator('[data-schema="stock"] input').focus()
  await page.keyboard.press('Space')
  await page.locator('[data-new-rule]').focus()
  await page.keyboard.type('phone')
  await page.keyboard.press('Enter')
  await page.locator('[data-save-seen]').focus()
  await page.keyboard.press('Enter')
  await expect(unsaved(page)).toHaveCount(0)
  expect(await readConnection(page.request, org, id)).toMatchObject({ seen: { schemas: ['sales', 'stock'] }, hidden: [{ column: 'email' }, { column: 'phone' }] })
})

test('2,000 tables and 2,000 questions are read in parts and found by their name', async ({ page, org }) => {
  test.slow()
  await page.setViewportSize(WIDE)
  await openShop(shop.name, { tables: 2_000 }).then((again) => { shop = again })
  const { id } = await connect(page.request, org, bodyOf(shop))
  await change(page.request, org, id, { seen: { schemas: ['stock'], tables: [] } })
  await fillRecord(id, 2_000)
  const begun = Date.now()
  await open(page, org, id)
  await expect(page.locator('[data-table-row]')).toHaveCount(50)
  await expect(page.locator('[data-question]')).toHaveCount(50)
  expect(Date.now() - begun).toBeLessThan(5_000)
  await page.locator('[data-more-tables]').click()
  await expect(page.locator('[data-table-row]')).toHaveCount(100)
  await page.locator('[data-more-questions]').click()
  await expect(page.locator('[data-question]')).toHaveCount(100)
  await page.getByRole('searchbox', { name: words('tables.search') }).fill('part_0177')
  await expect(page.locator('[data-table-row]')).toHaveCount(10)
  await page.getByRole('searchbox', { name: words('record.search') }).fill('Question 1999')
  await expect(page.locator('[data-question]')).toHaveCount(1)
})

test('with the switch off there is no page and no link, also when it is turned off while the page is open', async ({ page, org, consoleGuard }) => {
  test.slow()
  consoleGuard.allow(/status of 403/)
  await page.setViewportSize(WIDE)
  const link = page.getByRole('link', { name: en('web.settings.databases.title'), exact: true })
  const { id } = await connect(page.request, org, bodyOf(shop))
  await open(page, org, id)
  await expect(link).toBeVisible()
  await setDatabases(page.request, org, false)
  await expect(page.locator('[data-facts]')).toHaveCount(0, { timeout: 70_000 })
  await page.goto(`/o/${org.slug}/settings/general`)
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
  await expect(link).toHaveCount(0)
  await page.goto(pathOf(org, id))
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
  await expect(page.locator('[data-facts]')).toHaveCount(0)
  // what was connected is there again with the switch
  await setDatabases(page.request, org, true)
  await open(page, org, id)
  await checked(page.request, org, id)
})
