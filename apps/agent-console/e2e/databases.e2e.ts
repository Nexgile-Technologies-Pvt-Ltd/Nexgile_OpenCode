/** The page "Add a database" (DAT-2, #2004; DAT-3, #2005): an administrator connects one, the Runtime tests it before it keeps it, and an agent reads from it in the same moment. */
import type { BrowserContext, Page } from '@playwright/test'
import { expectAccessible } from './support/axe.ts'
import { type Bench, expect, test } from './support/bench.ts'
import { fits } from './support/fits.ts'
import { settled } from './support/settled.ts'
import { signInEnds } from './support/sign-in-ends.ts'

const REASON = 'Reason, for the record'
const main = (page: Page) => page.getByRole('main')
const button = (page: Page, name: string) => main(page).getByRole('button', { name, exact: true })
const heading = (page: Page, name: string) => page.getByRole('heading', { name, exact: true })
const listed = (page: Page, name: string) => main(page).getByRole('table', { name: 'Connections' }).getByRole('link', { name, exact: true })
const dialog = (page: Page) => page.getByRole('dialog')
const card = (page: Page, name: string) => main(page).getByRole('radio', { name: new RegExp(`^${name}`) })
const field = (page: Page, name: string) => main(page).getByLabel(name, { exact: true })
const secret = (page: Page, part: string) => field(page, `${part}, never shown again`)
const found = (page: Page) => main(page).getByLabel('What the test found')
const hears = (page: Page, words: string) => expect(page.getByRole('status').filter({ hasText: words })).toHaveCount(1)

interface Login {
  settings: Record<string, string | number>
  secret: Record<string, string>
}
type System = 'postgresql' | 'snowflake' | 'databricks' | 'bigquery' | 'redshift' | 'dynamodb'
type Logins = Record<System, { reads: Login; writes: Login }>
/** The words of the page for what a login has, in the order of the form. `More`: behind that line. */
const FIELDS: Record<System, { card: string; shown: Record<string, string>; more: Record<string, string>; secret: Record<string, string>; way?: string; read: string | object; rows: unknown }> = {
  postgresql: { card: 'PostgreSQL', shown: { host: 'Address', database: 'Database', user: 'User' }, more: { port: 'Port' }, secret: { password: 'Password' }, read: 'select part as "part", price as "price" from parts.stock', rows: [{ part: 'P-100', price: 14 }] },
  snowflake: { card: 'Snowflake', shown: { host: 'Account', warehouse: 'Warehouse', database: 'Database', user: 'User', role: 'Role, only with SELECT' }, more: { port: 'Port', account: 'Name of the account', schema: 'Schema' }, secret: { private_key: 'Private key' }, way: 'Key pair', read: `select order_no as "no" from orders where country = 'DE' and is_open order by order_no limit 2`, rows: [{ no: 'A-1000' }, { no: 'A-1012' }] },
  databricks: { card: 'Databricks', shown: { host: 'Workspace', warehouse_id: 'SQL warehouse', catalog: 'Catalog', schema: 'Schema', client_id: 'Service principal, only with SELECT' }, more: { port: 'Port' }, secret: { client_secret: 'Client secret' }, read: "select order_no as `no` from orders where country = 'DE' and is_open order by order_no limit 2", rows: [{ no: 'A-1000' }, { no: 'A-1012' }] },
  bigquery: { card: 'BigQuery', shown: { project: 'Project', dataset: 'Data set', location: 'Location' }, more: { host: 'Address', port: 'Port' }, secret: { key: 'Key file' }, way: 'Service account, with a key file', read: "select order_no as `no` from orders where country = 'DE' and is_open order by order_no limit 2", rows: [{ no: 'A-1000' }, { no: 'A-1012' }] },
  redshift: { card: 'Redshift', shown: { host: 'Cluster or workgroup', database: 'Database', schema: 'Schema', user: 'User' }, more: { port: 'Port' }, secret: { password: 'Password' }, way: 'Password', read: `select order_no as "no" from orders where country = 'DE' and is_open order by order_no limit 2`, rows: [{ no: 'A-1000' }, { no: 'A-1012' }] },
  dynamodb: { card: 'DynamoDB', shown: { region: 'Region' }, more: { host: 'Address', port: 'Port' }, secret: { access_key_id: 'Access key ID', secret_access_key: 'Secret access key' }, way: 'IAM, an access key', read: { table: 'orders', columns: { no: 'order_no' }, where: [{ column: 'customer_no', is: 'equals', value: 'C-1' }, { column: 'is_open', is: 'equals', value: true }], order: [{ column: 'placed_at', direction: 'up' }], limit: 2 }, rows: [{ no: 'A-1000' }, { no: 'A-1012' }] },
}

async function open(bench: Bench, context: BrowserContext, area: string, path = 'connections/new-database', { name = 'Adam Admin', roles = ['administrator'] } = {}) {
  await bench.signInAs(context, name, { [area]: roles })
  const page = await context.newPage()
  await page.goto(`${bench.address}/areas/${area}/${path}`)
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
  return {
    page,
    logins: (await bench.tell('databases')) as Logins,
    /** What an agent gets over it. */
    rows: (connection: string, read: string | object): Promise<unknown> => (typeof read === 'string' ? bench.tell('rows', { area, connection, query: read }) : bench.tell('reads', { area, connection, operation: read, input: {} })),
    get: async (path: string) => (await page.request.get(`${bench.address}/api/v1/areas/${area}/${path}`)).json(),
  }
}
const MORE = 'More: port, encryption and what few need'
/** Opens whatever is folded, one after the other: an open one is no longer in the list. */
async function unfold(page: Page): Promise<void> {
  const folded = main(page).locator('details:not([open]) > summary')
  while ((await folded.count()) > 0) await folded.first().click()
}

async function fill(page: Page, system: System, { settings, secret: parts }: Login): Promise<void> {
  const { shown, more, secret: secrets, way } = FIELDS[system]
  for (const [name, label] of Object.entries(shown)) await field(page, label).fill(String(settings[name]))
  if (way) await main(page).getByRole('radio', { name: way, exact: true }).check()
  const fold = main(page).getByText(MORE)
  if (await main(page).locator('details:not([open]) > summary').filter({ hasText: MORE }).count()) await fold.click()
  for (const [name, label] of Object.entries(more)) await field(page, label).fill(String(settings[name]))
  // the made-up ones speak without encryption, on this machine alone
  await field(page, 'Encryption').selectOption({ value: 'off' })
  for (const [name, label] of Object.entries(secrets)) await secret(page, label).fill(parts[name]!)
}
/** Whether it answers, its certificate is right, it takes the account, the account can read, and it can change nothing. */
const answers = (page: Page) => found(page).getByRole('listitem').evaluateAll((all) => all.map((one) => one.dataset.state))
async function keep(page: Page, name: string, reason = 'The sales are there'): Promise<void> {
  await settled(page)
  await button(page, 'Keep it').click()
  await dialog(page).getByLabel(REASON).fill(reason)
  await dialog(page).getByRole('button', { name: 'Save now' }).click()
  await expect(heading(page, name)).toBeVisible()
}

for (const system of Object.keys(FIELDS) as System[]) {
  test(`${FIELDS[system].card}: tested, kept, and an agent reads from it at once`, async ({ context, bench }) => {
    const { page, logins, rows, get } = await open(bench, context, 'distillery')
    await card(page, FIELDS[system].card).check()
    await expect(page.getByRole('heading', { level: 2, name: FIELDS[system].card })).toBeVisible()
    await fill(page, system, logins[system].reads)
    // nothing can be kept before it was tested
    await expect(button(page, 'Keep it')).toHaveCount(0)
    await button(page, 'Test now').click()
    await hears(page, 'Everything is right: the account can read, and it cannot write. You can keep it now.')
    expect(await answers(page)).toEqual(['yes', 'not_tested', 'yes', 'yes', 'yes'])
    await expectAccessible(page)
    await keep(page, system)
    expect(await rows(system, FIELDS[system].read)).toEqual(FIELDS[system].rows)
    const kept = await get(`connections/${system}`)
    expect([kept.kind, kept.secret, kept.settings]).toEqual(['sql', 'kept', expect.objectContaining(logins[system].reads.settings)])
    // nothing of its secret is anywhere on the page or in what the page was given
    for (const part of Object.values(logins[system].reads.secret)) {
      expect(JSON.stringify(kept)).not.toContain(part.slice(40, 90) || part)
      expect(await page.content()).not.toContain(part.slice(40, 90) || part)
    }
    await expectAccessible(page)
  })
}

test('the name that a release has for a database stands in the form of each system that somebody chooses', async ({ context, bench }) => {
  const { page } = await open(bench, context, 'saltworks', 'connections/new-database?name=erp&back=releases/1')
  for (const one of ['PostgreSQL', 'Oracle', 'PostgreSQL']) {
    await card(page, one).check()
    await expect(heading(page, one)).toBeVisible()
    await expect(field(page, 'Name of the connection')).toHaveValue('erp')
  }
  // without a release it is the name of the system
  await page.goto(`${bench.address}/areas/saltworks/connections/new-database`)
  await card(page, 'Oracle').check()
  await expect(field(page, 'Name of the connection')).toHaveValue('oracle')
})

test('SQL Server without a password, and MongoDB: each way asks for what it needs, and that is what the Runtime gets', async ({ context, bench }) => {
  // systems that are no database stand there only with their part (app-sources.e2e.ts)
  await bench.asWritten('saltworks')
  const { page } = await open(bench, context, 'saltworks', 'connections/new-database?system=sqlserver')
  /** Chooses a way, fills in what it has, and hears what the Runtime was sent. Nothing answers at that address, so nothing can be kept. */
  const sent = async (system: string, way: string, typed: Record<string, string>, secrets: Record<string, string> = {}) => {
    await main(page).getByRole('radio', { name: way, exact: true }).check()
    await unfold(page)
    for (const [label, text] of Object.entries(typed)) await field(page, label).fill(text)
    for (const [label, text] of Object.entries(secrets)) await secret(page, label).fill(text)
    // no field for a secret stands there that this way does not have
    await expect(main(page).getByLabel(/, never shown again$/)).toHaveCount(Object.keys(secrets).length)
    const request = page.waitForRequest('**/connections/*/try')
    await button(page, 'Test now').click()
    const { settings, secret: parts } = (await request).postDataJSON()
    await expect(main(page).getByRole('alert').filter({ hasText: /./ })).toBeVisible()
    await expect(button(page, 'Keep it')).toHaveCount(0)
    expect(settings).toMatchObject({ system, host: '127.0.0.1', port: 1, database: 'shop' })
    const { system: _, host, port, database, ...others } = settings
    return [others, parts]
  }
  // the databases of this Runtime, and no search index and no system with documents, which have pages of their own
  await expect.poll(() => main(page).getByRole('group', { name: 'Which database?' }).getByRole('radio').evaluateAll((cards) => cards.map((one) => (one as HTMLInputElement).value)))
    .toEqual(['postgresql', 'sqlserver', 'oracle', 'mysql', 'snowflake', 'databricks', 'bigquery', 'redshift', 'mongodb', 'dynamodb'])
  await expect(main(page).getByRole('group', { name: 'How it signs in' }).getByRole('radio')).toHaveCount(5)
  await field(page, 'Address').fill('127.0.0.1')
  await field(page, 'Database').fill('shop')
  await unfold(page)
  await field(page, 'Port').fill('1')
  expect(await sent('sqlserver', 'Microsoft Entra, the identity of the machine', {})).toEqual([{ sign_in: 'machine' }, null])
  await expectAccessible(page)
  const [tenant, client_id] = ['acme.onmicrosoft.example', '11111111-2222-3333-4444-555555555555']
  const principal = { Tenant: tenant, 'Client ID': client_id }
  expect(await sent('sqlserver', 'Microsoft Entra, a secret', principal, { 'Client secret': 'made-up-secret' })).toEqual([{ sign_in: 'oauth', tenant, client_id }, { client_secret: 'made-up-secret' }])
  await main(page).getByRole('radio', { name: 'Microsoft Entra, a certificate', exact: true }).check()
  // what two ways share stays, and a secret does not
  await expect(field(page, 'Tenant')).toHaveValue(tenant)
  await expect(field(page, 'Client ID')).toHaveValue(client_id)
  await main(page).getByRole('radio', { name: 'Windows account, with Kerberos', exact: true }).check()
  expect(await sent('sqlserver', 'Windows account, with Kerberos', { 'Name of the service (SPN)': 'MSSQLSvc/sql1.corp.example:1433' })).toEqual([{ sign_in: 'kerberos', service_name: 'MSSQLSvc/sql1.corp.example:1433' }, null])
  expect(await sent('sqlserver', 'Password', { User: 'reader' }, { Password: 'made-up' })).toEqual([{ user: 'reader' }, { password: 'made-up' }])

  await card(page, 'MongoDB').check()
  await field(page, 'Address').fill('127.0.0.1')
  await field(page, 'Database').fill('shop')
  await unfold(page)
  await field(page, 'Port').fill('1')
  await field(page, 'Name of the replica set').fill('rs0')
  expect(await sent('mongodb', 'Password', { User: 'reader', 'Database of the account': 'shop' }, { Password: 'made-up' })).toEqual([{ replica_set: 'rs0', user: 'reader', auth_database: 'shop' }, { password: 'made-up' }])
  await expectAccessible(page)
  // the name of a cluster has no port and no replica set, and the page says it where they stand
  await main(page).getByRole('checkbox', { name: 'The address is the name of a cluster' }).check()
  await button(page, 'Test now').click()
  await expect(main(page).getByRole('alert').filter({ hasText: /./ })).toBeVisible()
  await expect(field(page, 'Port')).toHaveAttribute('aria-invalid', 'true')
})

test('an account that may write is not kept, and what is wrong stands where somebody can repair it', async ({ context, bench }) => {
  const { page, logins, rows, get } = await open(bench, context, 'refinery', 'connections/new-database?system=snowflake')
  await expect(card(page, 'Snowflake')).toBeChecked()
  // the page says by itself what is missing, and asks nobody
  const { called } = await bench.tell('warehouse', { system: 'snowflake' })
  await button(page, 'Test now').click()
  await expect(field(page, 'Account')).toBeFocused()
  await expect(field(page, 'Account')).toHaveAttribute('aria-invalid', 'true')
  await expect(main(page)).toContainText('This is missing.')
  await fill(page, 'snowflake', logins.snowflake.writes)
  await button(page, 'Test now').click()
  await expect(main(page).getByRole('alert')).toContainText('The test found something wrong, so this is not kept.')
  expect(await answers(page)).toEqual(['yes', 'not_tested', 'yes', 'yes', 'no'])
  await expect(found(page)).toContainText('The account can change something')
  await expectAccessible(page)
  await expect(button(page, 'Keep it')).toHaveCount(0)

  // the key of nobody, a user that is not there, a limit that is no number: each at its own place
  await secret(page, 'Private key').fill('no key')
  await button(page, 'Test now').click()
  await expect(secret(page, 'Private key')).toHaveAttribute('aria-invalid', 'true')
  await expect(main(page).getByRole('alert')).toContainText('This secret does not fit')
  await secret(page, 'Private key').fill(logins.snowflake.reads.secret.private_key!)
  await field(page, 'User').fill('NOBODY')
  await button(page, 'Test now').click()
  await expect(main(page).getByRole('alert')).toContainText('The test found something wrong')
  expect(await answers(page)).toEqual(['yes', 'not_tested', 'no', 'not_tested', 'not_tested'])
  const limits = main(page).getByRole('group', { name: 'Limits of one question' })
  await limits.getByLabel('Most seconds for one question').fill('90')
  await button(page, 'Test now').click()
  await expect(limits.getByLabel('Most seconds for one question')).toBeFocused()
  await expect(limits).toContainText('Write a number from 1 to 60.')
  await limits.getByLabel('Most seconds for one question').fill('30')

  // an address where nothing answers
  await field(page, 'User').fill('NEXGILE_READS')
  await field(page, 'Role, only with SELECT').fill('NEXGILE_READS')
  await field(page, 'Port').fill('1')
  await button(page, 'Test now').click()
  await expect.poll(() => answers(page)).toEqual(['no', 'not_tested', 'not_tested', 'not_tested', 'not_tested'])
  await field(page, 'Port').fill(String(logins.snowflake.reads.settings.port))
  // what was found is of what stood there before
  await expect(found(page)).toHaveCount(0)
  await button(page, 'Test now').click()
  await hears(page, 'Everything is right')
  // another word is another account, until it is tested too; the way back is the one that was
  await field(page, 'Warehouse').fill('OTHER')
  await expect(button(page, 'Keep it')).toHaveCount(0)
  await field(page, 'Warehouse').fill('ASKS')
  await expect(button(page, 'Keep it')).toBeVisible()
  await keep(page, 'snowflake')
  expect((await get('connections/snowflake')).settings).toMatchObject({ most_seconds: 30, user: 'NEXGILE_READS' })
  expect(await rows('snowflake', FIELDS.snowflake.read)).toEqual(FIELDS.snowflake.rows)
  expect((await bench.tell('warehouse', { system: 'snowflake' })).called).toBeGreaterThan(called)
})

test('a warehouse that sleeps wakes up while the page waits, and an answer that gets lost is asked for again', async ({ context, bench }) => {
  const { page, logins } = await open(bench, context, 'malthouse', 'connections/new-database?system=databricks')
  await fill(page, 'databricks', logins.databricks.reads)
  await bench.tell('warehouse', { system: 'databricks', sleep: 6_000 })
  await button(page, 'Test now').click()
  await hears(page, 'The Runtime asks Databricks. One that sleeps takes up to a minute.')
  await expect(button(page, 'Test now')).toBeDisabled()
  await expectAccessible(page)
  await expect(page.getByRole('status').filter({ hasText: 'Everything is right' })).toHaveCount(1, { timeout: 20_000 })
  await field(page, 'Schema').fill('other')
  let times = 0
  await page.route('**/connections/databricks/try', (route) => (times++ === 0 ? route.abort() : route.continue()))
  await button(page, 'Test now').click()
  await expect(main(page).getByRole('alert')).toContainText('No answer came. A second test does no harm.')
  await expect(button(page, 'Keep it')).toHaveCount(0)
  await field(page, 'Schema').fill('shop')
  await button(page, 'Test now').click()
  // the words that were read out the first time are still there, so the page itself is asked
  await expect(main(page).getByText('Everything is right')).toBeVisible()
  expect((await bench.tell('warehouse', { system: 'databricks' })).running).toEqual([])
})

test('the Runtime makes a mistake, answers after five seconds, and the sign-in ends: what was typed stays, and it is kept once', async ({ context, bench }) => {
  const { page, logins, get } = await open(bench, context, 'malthouse', 'connections/new-database?system=snowflake')
  const { reads } = logins.snowflake
  const isTry = '**/connections/snowflake/try'
  const everythingStands = async () => {
    await expect(field(page, 'Account')).toHaveValue(String(reads.settings.host))
    await expect(field(page, 'Warehouse')).toHaveValue('ASKS')
    await expect(secret(page, 'Private key')).toHaveValue(reads.secret.private_key!)
  }
  await fill(page, 'snowflake', reads)
  await page.route(isTry, (route) => route.fulfill({ status: 500, json: { error: { code: 'internal', message: 'Something went wrong.', requestId: 'r-42' } } }))
  await button(page, 'Test now').click()
  await expect(main(page).getByRole('alert')).toContainText('r-42')
  await everythingStands()
  await expect(button(page, 'Keep it')).toHaveCount(0)
  await page.unroute(isTry)

  // signed out in the middle: the page asks for the sign-in, and the form is there afterwards
  const signIn = await signInEnds(page)
  await button(page, 'Test now').click()
  await expect(page.getByRole('dialog', { name: 'You are signed out' })).toBeVisible()
  await signIn()
  await page.keyboard.press('Escape')
  await everythingStands()

  // five seconds, and an impatient person
  let sent = 0
  await page.route(isTry, async (route) => {
    sent++
    await new Promise((done) => setTimeout(done, 5000))
    await route.continue()
  })
  await button(page, 'Test now').dblclick()
  await expect(main(page).getByText('Everything is right')).toBeVisible({ timeout: 15_000 })
  expect(sent).toBe(1)
  await everythingStands()

  await button(page, 'Keep it').click()
  await dialog(page).getByLabel(REASON).fill('The sales are there')
  let kept = 0
  await page.route('**/connections/snowflake', async (route) => {
    if (route.request().method() !== 'GET') kept++
    await new Promise((done) => setTimeout(done, 1000))
    await route.continue()
  })
  await dialog(page).getByRole('button', { name: 'Save now' }).dblclick()
  await expect(heading(page, 'snowflake')).toBeVisible()
  expect(kept).toBe(1)
  expect((await get('connections')).connections.filter((one: { name: string }) => one.name === 'snowflake')).toHaveLength(1)
})

test('another limit holds at once, another account waits for a second administrator, and its new secret is tested', async ({ context, browser, bench }) => {
  const { page, logins, rows, get } = await open(bench, context, 'smeltery', 'connections/new-database?system=redshift')
  await fill(page, 'redshift', logins.redshift.reads)
  await main(page).getByLabel('Name of the connection').fill('sales')
  await button(page, 'Test now').click()
  await hears(page, 'Everything is right')
  await keep(page, 'sales')
  const { called } = await bench.tell('warehouse', { system: 'redshift' })
  await main(page).getByLabel('Most rows from one question').fill('7')
  await settled(page)
  await button(page, 'Save').click()
  await dialog(page).getByLabel(REASON).fill('Seven are enough')
  await dialog(page).getByRole('button', { name: 'Save now' }).click()
  await hears(page, 'It is saved, and holds within five seconds.')
  expect((await get('connections/sales')).settings.most_rows).toBe(7)
  // nobody asked the database anything for that
  expect((await bench.tell('warehouse', { system: 'redshift' })).called).toBe(called)
  await button(page, 'Test now').click()
  await hears(page, 'Everything is right: the account can read, and it cannot write.')

  await field(page, 'User').fill(String(logins.redshift.writes.settings.user))
  await expect(main(page)).toContainText('Another administrator has to agree before that holds.')
  await settled(page)
  await button(page, 'Save').click()
  await dialog(page).getByLabel(REASON).fill('Another account')
  await dialog(page).getByRole('button', { name: 'Save now' }).click()
  await expect(main(page)).toContainText('See the change')
  expect(await rows('sales', FIELDS.redshift.read)).toEqual(FIELDS.redshift.rows)
  const second = await browser.newContext()
  const max = await open(bench, second, 'smeltery', 'changes', { name: 'Max Meier' })
  await settled(max.page)
  await main(max.page).getByRole('region', { name: 'Waits for another administrator' }).getByRole('button', { name: 'Agree' }).click()
  await dialog(max.page).getByRole('button', { name: 'Agree now' }).click()
  await expect.poll(async () => (await get('connections/sales')).secret).toBe('missing')
  await second.close()

  // the account may write, so its password is not kept, and the page says why
  await page.reload()
  await expect(main(page)).toContainText('Its secret is missing, so agents cannot use it yet.')
  await secret(page, 'Password').fill(logins.redshift.writes.secret.password!)
  await button(page, 'Test now').click()
  await expect(main(page).getByRole('alert').filter({ hasText: 'The test found something wrong' })).toBeVisible()
  await expect(button(page, 'Keep the new secret')).toHaveCount(1)
  await expect(button(page, 'Keep the new secret')).toHaveAttribute('aria-disabled', 'true')
  expect((await get('connections/sales')).secret).toBe('missing')
  await expectAccessible(page)
})

test('who sees what: operators and auditors read, others and other areas find nothing, and the route refuses what the page does not offer', async ({ context, bench }) => {
  const { page: made, logins } = await open(bench, context, 'oilmill', 'connections/new-database?system=postgresql')
  await fill(made, 'postgresql', logins.postgresql.reads)
  await button(made, 'Test now').click()
  await hears(made, 'Everything is right')
  await keep(made, 'postgresql')
  const origin = new URL(bench.address).origin
  const route = `${bench.address}/api/v1/areas/oilmill/connections/postgresql`
  const tries = (page: Page) => page.request.post(`${route}/try`, { headers: { origin }, data: { kind: 'sql', settings: logins.postgresql.reads.settings, secret: logins.postgresql.reads.secret, test: false, replaces: 1 } })
  for (const role of ['auditor', 'operator']) {
    const { page } = await open(bench, context, 'oilmill', 'connections', { name: `Some ${role}`, roles: [role] })
    await listed(page, 'postgresql').click()
    await expect(main(page).getByRole('link', { name: 'Add a connection' })).toHaveCount(0)
    await expect(heading(page, 'postgresql')).toBeVisible()
    await expect(main(page)).toContainText('An administrator of the area changes this.')
    await expect(main(page)).toContainText(String(logins.postgresql.reads.settings.user))
    await expect(main(page).getByRole('textbox')).toHaveCount(0)
    // a test changes nothing, so an operator may start one
    await expect(main(page).getByRole('button')).toHaveText([...(role === 'operator' ? ['Test now'] : []), 'All changes'])
    await expectAccessible(page)
    expect((await tries(page)).status()).toBe(403)
    await page.goto(`${bench.address}/areas/oilmill/connections/new-database`)
    await expect(main(page)).toContainText('An administrator of the area changes this.')
    await expect(main(page).getByRole('radio')).toHaveCount(0)
  }
  for (const [name, roles, status] of [['Some approver', { oilmill: ['approver'] }, 403], ['Grace Other', { finance: ['administrator'] }, 404]] as const) {
    await bench.signInAs(context, name, structuredClone(roles) as unknown as Record<string, string[]>)
    expect([name, (await made.request.get(route)).status(), (await tries(made)).status()]).toEqual([name, status, status])
  }
})

test('where pages change no settings, the page says who can, and shows what the settings file has', async ({ context, bench }) => {
  await bench.asWritten('papermill')
  const { page } = await open(bench, context, 'papermill', 'connections')
  await listed(page, 'orders').click()
  await expect(main(page).getByRole('link', { name: 'Add a connection' })).toHaveCount(0)
  await expect(main(page)).toContainText('It stands in the settings file of the Runtime.')
  await expect(main(page)).toContainText('db.example.com')
  await expect(main(page).getByRole('textbox')).toHaveCount(0)
  await page.goto(`${bench.address}/areas/papermill/connections/new-database`)
  await expect(main(page)).toContainText('Pages may not change settings in this area.')
  // a system that this Runtime does not know, and a name that is not there
  await page.goto(`${bench.address}/areas/papermill/connections/database/nobody`)
  await expect(main(page).getByRole('alert')).toBeVisible()
})

test('beside 1,000 connections the page is there within a second', { tag: '@speed' }, async ({ context, bench }) => {
  const { page } = await open(bench, context, 'brickworks', 'connections')
  await expect(listed(page, 'sales-999')).toBeAttached()
  const took: number[] = []
  for (let time = 0; time < 20; time++) {
    const link = main(page).getByRole('link', { name: 'Add a connection' })
    await expect(link).toBeVisible()
    took.push(
      await link.evaluate(async (one: HTMLElement) => {
        const began = performance.now()
        const next = () => new Promise((done) => requestAnimationFrame(done))
        one.click()
        let card: HTMLElement | null = null
        while (!(card = document.querySelector('main a[href$="new-database"]'))) await next()
        card.click()
        while (document.querySelectorAll('main input[type=radio]').length < 8) await next()
        return performance.now() - began
      }),
    )
    await page.goBack()
    await page.goBack()
  }
  took.sort((a, b) => a - b)
  // 95 of 100
  expect(took[18]).toBeLessThan(1000)
})

test('with the keyboard alone, and what was typed stays while the person looks at another page', async ({ context, bench }) => {
  const { page, logins } = await open(bench, context, 'saltworks')
  await main(page).getByRole('radio').first().focus()
  for (let step = 0; step < 4; step++) await page.keyboard.press('ArrowRight')
  await expect(card(page, 'Snowflake')).toBeChecked()
  await expect(card(page, 'Snowflake')).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(field(page, 'Name of the connection')).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(field(page, 'Account')).toBeFocused()
  await page.keyboard.type('acme.example.test')
  await fill(page, 'snowflake', logins.snowflake.reads)
  await page.getByRole('navigation', { name: 'Pages' }).getByRole('link', { name: 'Overview' }).click()
  await expect(heading(page, 'Saltworks')).toBeVisible()
  await page.goBack()
  await expect(card(page, 'Snowflake')).toBeChecked()
  await expect(field(page, 'Warehouse')).toHaveValue('ASKS')
  // the secret does not stay
  await expect(secret(page, 'Private key')).toHaveValue('')
  // MySQL and MariaDB share a card, and each has a form of its own
  await card(page, 'MySQL, MariaDB').check()
  await field(page, 'System').selectOption({ label: 'MariaDB' })
  await expect(page.getByRole('heading', { level: 2, name: 'MariaDB' })).toBeVisible()
  await expect(field(page, 'Name of the connection')).toHaveValue('mariadb')
  await expect(page).toHaveURL(/system=mariadb$/)
})

test('dark, in German, on a phone and at the largest zoom: nothing is cut, and nobody is left out', async ({ browser, bench }) => {
  for (const [width, height] of [[1440, 900], [1280, 800], [640, 450], [390, 844], [320, 568]] as const) {
    const context = await browser.newContext({ viewport: { width, height }, colorScheme: 'dark', locale: 'de-DE', ...(width < 500 && { hasTouch: true, isMobile: true }) })
    const { page, logins } = await open(bench, context, 'saltworks')
    await expect(heading(page, 'Eine Datenbank hinzufügen')).toBeVisible()
    await fits(page)
    for (const one of await main(page).getByRole('radio').all()) {
      await one.check()
      const ways = await main(page).getByRole('group', { name: 'Wie sie sich anmeldet' }).getByRole('radio').all()
      for (const way of ways.length === 0 ? [null] : ways) {
        await way?.check()
        await unfold(page)
        await fits(page)
        // no word stands over the edge of its box, and no limit is too narrow for its number
        expect(await main(page).evaluate((node) => [...node.querySelectorAll('label, p, summary, option, h2')].filter((inner) => inner.scrollWidth > inner.clientWidth + 1 && getComputedStyle(inner).display !== 'inline' && !inner.classList.contains('sr-only')).map((inner) => inner.textContent))).toEqual([])
        expect(Math.min(...(await main(page).locator('[data-field^=most_] input').evaluateAll((all) => all.map((input) => input.getBoundingClientRect().width))))).toBeGreaterThanOrEqual(64)
      }
    }
    await expectAccessible(page)
    await card(page, 'Redshift').check()
    await main(page).getByRole('radio', { name: 'Passwort', exact: true }).check()
    const { settings, secret: parts } = logins.redshift.writes
    await main(page).getByLabel('Cluster oder Arbeitsgruppe').fill(String(settings.host))
    await main(page).getByLabel('Datenbank', { exact: true }).fill(String(settings.database))
    await main(page).getByLabel('Benutzer', { exact: true }).fill(String(settings.user))
    await main(page).getByLabel('Passwort, wird nie wieder gezeigt').fill(parts.password!)
    await unfold(page)
    await main(page).getByLabel('Port', { exact: true }).fill(String(settings.port))
    await main(page).getByLabel('Verschlüsselung', { exact: true }).selectOption({ value: 'off' })
    await settled(page)
    await main(page).getByRole('button', { name: 'Jetzt testen', exact: true }).click()
    await expect(main(page).getByRole('alert')).toContainText('Der Test hat etwas Falsches gefunden')
    await fits(page)
    await expectAccessible(page)
    await context.close()
  }
})
