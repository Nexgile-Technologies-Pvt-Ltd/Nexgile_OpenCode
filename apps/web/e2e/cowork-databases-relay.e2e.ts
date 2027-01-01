/**
 * Databases that a chat can ask in the network of a company (WIS-4, docs/cloud/data-connections.md), on the local stack: the relay is the real program
 * (`apps/relay`), and the company behind it is made up (`infra/dev/company-network.ts`), with a PostgreSQL that only the relay reaches.
 *
 * - One that the relay signs in to, and one with an account of the platform: chosen in the form, checked, asked, and in the record of the network's page.
 * - The relay's file changes: another address closes it until somebody chooses it again, a system that is not in it any more says so.
 * - No relay, none that fits, a list that cannot be read. Whoever may not change the network access, and the switch that goes off.
 * - 360 px and 1,000 systems.
 */
import { readFileSync } from 'node:fs'
import { connect, createServer, type AddressInfo, type Server, type Socket } from 'node:net'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { expectNoSeriousViolations } from './support/axe.ts'
import { CompanySystems, turnSystemsOn } from './support/company-systems.ts'
import { ask, change, checked, readConnection, setDatabases } from './support/databases.ts'
import { expectNoSidewaysScroll } from './studio/support/studio.ts'
import { STAGING_DIR } from './support/people.ts'
import { en } from './support/session-checks.ts'
import { clientOf, expect, test, type SpecsTeam } from './specs/support/specs-fixtures.ts'

const [ADMIN, EDITOR] = ['admin@acme.test', 'editor@acme.test']
const words = (key: string, values?: Record<string, string | number>) => en(`web.data.${key}`, values)
const pathOf = ({ org }: SpecsTeam, connectionId?: string) => `/o/${org.slug}/settings/databases${connectionId ? `?connection=${connectionId}` : ''}`
const dialog = (page: Page, name: string) => page.locator(`[data-settings-dialog="${name}"]`)
const field = (page: Page, name: string) => dialog(page, 'data-connect').locator(`[data-field="${name}"]`)
const save = (page: Page) => dialog(page, 'data-connect').locator('[data-save]')
const offered = async (team: SpecsTeam) => (await clientOf(team).call('network.systems.list', { params: { orgId: team.orgId }, query: { limit: 100 } })).items
const systemRow = (page: Page, name: string) => page.locator('[data-settings-table="systems"] [data-row-key]').filter({ has: page.getByText(name, { exact: true }) })
async function inBothThemes(page: Page): Promise<void> {
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectNoSeriousViolations(page)
  }
}
async function shot(page: Page, name: string): Promise<void> {
  const folder = process.env.SHOTS
  if (folder) await page.screenshot({ path: `${folder}/${name}.png` })
}
/** Opens the form, says what every one of these has, and goes behind a relay. */
async function begin(page: Page, name: string): Promise<void> {
  await page.locator('[data-connect]').click()
  await field(page, 'system').selectOption('postgresql')
  await field(page, 'name').fill(name)
  await field(page, 'reach').selectOption('relay')
}
/** The same database at a second port: the relay takes no two systems with one name and one port. */
async function another(port: number): Promise<Server> {
  const server = createServer((from: Socket) => {
    const to = connect(port, '127.0.0.1')
    from.on('error', () => to.destroy()).on('close', () => to.destroy())
    to.on('error', () => from.destroy()).on('close', () => from.destroy())
    from.pipe(to).pipe(from)
  })
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  return server
}
const connectionIn = (page: Page) => new URL(page.url()).searchParams.get('connection')!

let company: CompanySystems
let team: SpecsTeam
let second: Server | undefined
test.beforeEach(async ({ page, browser, specsTeam }) => {
  test.skip(!!STAGING_DIR(), 'it changes switches, which the staging run may not')
  test.setTimeout(300_000)
  company = new CompanySystems({ database: true })
  team = await specsTeam(browser, [{ email: ADMIN, orgRole: 'admin' }, { email: EDITOR, orgRole: 'editor' }])
  await setDatabases(page.request, team.org, true)
  await page.setViewportSize({ width: 1440, height: 900 })
})
test.afterEach(async ({ page }) => {
  await page.goto('about:blank').catch(() => {})
  company?.close()
  second?.close()
  if (team) await setDatabases(page.request, team.org, false)
})

test('a database of the company\'s network is chosen, asked, and closed when the relay\'s file changes', async ({ page }) => {
  // the switch of the network is off: nothing of relays is in the form
  await page.goto(pathOf(team))
  await page.locator('[data-connect]').click()
  await expect(field(page, 'host')).toBeVisible()
  await expect(field(page, 'reach')).toHaveCount(0)
  await page.keyboard.press('Escape')

  // on, and no relay is there yet
  await turnSystemsOn(team)
  await page.goto(pathOf(team))
  await begin(page, 'orders')
  await expect(page.locator('[data-relay-none="no-relay"]')).toHaveText(new RegExp(words('relay.noRelay')))
  await inBothThemes(page)

  // the relay connects while the form is open: what it offers shows by itself, and what was typed stays
  await company.open()
  const raw = new URL(company.at.addresses.database!)
  second = await another(Number(raw.port))
  const { port } = second.address() as AddressInfo
  const named = (other: string) => [{ ref: 'orders-raw', name: 'Orders with an account', address: `tcp://127.0.0.1:${port}`, names: [raw.hostname, other] }]
  company.more = named('orders.acme.internal')
  await company.connect(team, 'berlin-1')
  await expect(field(page, 'relaySystemId')).toBeVisible({ timeout: 60_000 })
  await expect(field(page, 'name')).toHaveValue('orders')
  await expect(field(page, 'relaySystemId').locator('option')).toHaveCount(3)
  // the web servers of the network are no PostgreSQL
  await expect(field(page, 'relaySystemId')).not.toContainText('Packages')
  await field(page, 'database').fill(raw.pathname.slice(1))
  await field(page, 'user').fill('nobody')
  await field(page, 'password').fill('of nobody')
  await save(page).click()
  await expect(field(page, 'relaySystemId')).toBeFocused()
  await expect(dialog(page, 'data-connect').getByText(words('wrong.relaySystemId'))).toBeVisible()
  await inBothThemes(page)
  const systems = await offered(team)
  const [signed, own] = ['Orders database', 'Orders with an account'].map((name) => systems.find((one) => one.name === name)!)
  await field(page, 'relaySystemId').selectOption(signed!.id)
  // the relay has the account, so nobody is asked for one
  for (const name of ['host', 'port', 'user', 'password', 'way', 'certificate-name']) await expect(field(page, name)).toHaveCount(0)
  await expect(dialog(page, 'data-connect').getByText(words('relay.signsIn'))).toBeVisible()
  await inBothThemes(page)
  await shot(page, 'relay-form')
  await save(page).click()
  await expect(page.locator('[data-check="no_write"][data-answer="yes"]')).toBeVisible({ timeout: 30_000 })
  await expect(page.locator('[data-fact="reached"]')).toContainText('Orders database')
  await expect(page.getByText(words('facts.secretAtRelay'))).toBeVisible()
  await inBothThemes(page)
  const orders = connectionIn(page)
  await change(page.request, team.org, orders, { seen: { schemas: ['public'], tables: [] } })
  const tables = await clientOf(team).call('data.tables', { params: { orgId: team.orgId, connectionId: orders }, query: {} })
  const table = `${tables.items[0]!.schema}.${tables.items[0]!.name}`
  expect(await ask(page.request, team.org, orders, 'how many', `SELECT count(*) FROM ${table}`)).toMatchObject({ state: 'ok', rows: [[expect.stringMatching(/^\d+$/)]] })

  // with an account of the platform: its certificate has one of the two names
  const password = readFileSync(join(company.folder, 'orders-db.password'), 'utf8').trim()
  await page.goto(pathOf(team))
  await begin(page, 'orders with an account')
  await field(page, 'relaySystemId').selectOption(own!.id)
  // the file does not let the relay call it yet, and the form says so
  await expect(page.locator('[data-relay-trouble="host_not_listed"]')).toBeVisible({ timeout: 30_000 })
  await inBothThemes(page)
  company.hosts = [`127.0.0.1:${port}`]
  await company.startAgain()
  await expect(page.locator('[data-relay-trouble]')).toHaveCount(0, { timeout: 60_000 })
  await field(page, 'certificate-name').selectOption(raw.hostname)
  await field(page, 'database').fill(raw.pathname.slice(1))
  await field(page, 'user').fill('nobody')
  await field(page, 'password').fill(password)
  await inBothThemes(page)
  await save(page).click()
  // the certificate is one of the company's own, which nobody named here
  await expect(page.locator('[data-check="certificate"][data-answer="no"]')).toBeVisible({ timeout: 30_000 })
  const withAccount = connectionIn(page)
  await page.locator('[data-change-place]').click()
  await expect(field(page, 'relaySystemId')).toHaveValue(own!.id)
  await expect(field(page, 'certificate-name')).toHaveValue(raw.hostname)
  await dialog(page, 'data-connect').locator('[data-more] summary').click()
  await field(page, 'ca').fill(company.at.certificate)
  await save(page).click()
  // the certificate decides who the server is, so the password is asked for again
  await expect(field(page, 'password')).toBeFocused()
  await field(page, 'password').fill(password)
  await save(page).click()
  await expect(page.locator('[data-check="certificate"][data-answer="yes"]')).toBeVisible({ timeout: 30_000 })
  await expect(page.locator('[data-check="sign_in"][data-answer="no"]')).toBeVisible()

  // the network's page says who asks through what, and has it in its record
  await page.goto(`/o/${team.org.slug}/settings/network`)
  await expect(systemRow(page, 'Orders database').locator('[data-system-databases]:visible')).toHaveText(en('web.settings.systems.databases', { names: 'orders' }))
  await expect(systemRow(page, 'Orders database').locator('[data-system-open="nobody"]:visible')).toBeVisible()
  await expect(systemRow(page, 'Packages').locator('[data-system-databases]')).toHaveCount(0)
  await inBothThemes(page)
  await shot(page, 'relay-network')
  await systemRow(page, 'Orders database').locator('[data-system-uses]:visible').click()
  await expect(dialog(page, 'system-uses').locator('[data-use-of="database"]:visible').first()).toHaveText(en('web.settings.systems.uses.database', { name: 'orders' }))
  await inBothThemes(page)
  await page.keyboard.press('Escape')
  await systemRow(page, 'Orders database').locator('[data-system-change]').click()
  await expect(dialog(page, 'system-access').locator('[data-system-databases-help]')).toContainText('orders')
  await inBothThemes(page)
  await page.keyboard.press('Escape')

  // an Editor asks it, and learns nothing of the network
  const asker = team.people[EDITOR]!.page
  await asker.goto(pathOf(team, orders))
  await expect(asker.locator('[data-facts]')).toBeVisible()
  await expect(asker.locator('[data-fact="reached"]')).toHaveCount(0)
  await expect(asker.getByText('Orders database')).toHaveCount(0)

  // another name for it in the relay's file is another machine: closed, until somebody chooses it again
  company.more = named('shop.acme.internal')
  await company.startAgain()
  await expect.poll(async () => (await readConnection(page.request, team.org, withAccount)).relay?.isChanged, { timeout: 60_000 }).toBe(true)
  await page.goto(pathOf(team, withAccount))
  await expect(page.locator('[data-relay-now="changed"]')).toBeVisible()
  await expect(page.locator('[data-said="connection"]')).toHaveText(words('state.failing'))
  await inBothThemes(page)
  await page.locator('[data-change-place]').click()
  await expect(page.locator('[data-relay-moved]')).toBeVisible()
  await inBothThemes(page)
  await save(page).click()
  await expect(field(page, 'password')).toBeFocused()
  await field(page, 'password').fill(password)
  await save(page).click()
  await expect(page.locator('[data-relay-now]')).toHaveCount(0)
  expect((await readConnection(page.request, team.org, withAccount)).relay).toMatchObject({ isChanged: false, isGone: false })

  // not in the file any more
  company.more = []
  await company.startAgain()
  await expect(page.locator('[data-relay-now="gone"]')).toBeVisible({ timeout: 60_000 })
  await inBothThemes(page)
  await page.locator('[data-change-place]').click()
  await expect(field(page, 'relaySystemId')).toHaveValue('')
  await save(page).click()
  await expect(field(page, 'relaySystemId')).toBeFocused()
  // back to one that the platform calls itself, with a server and a password of its own
  await field(page, 'reach').selectOption('direct')
  await expect(field(page, 'host')).toBeVisible()
  await field(page, 'password').fill('')
  await save(page).click()
  await expect(field(page, 'password')).toBeFocused()
  await page.keyboard.press('Escape')
  // the other one went on all the time
  expect(await ask(page.request, team.org, orders, 'how many now', `SELECT count(*) FROM ${table}`)).toMatchObject({ state: 'ok' })
})

test('who may not change the network access, a list that does not come, a thousand systems and a phone', async ({ page, consoleGuard }) => {
  consoleGuard.allow(/status of 503/)
  await turnSystemsOn(team)
  await company.open()
  company.more = Array.from({ length: 990 }, (_, at) => ({ ref: `one-${at}`, name: `Database ${at} ${'of the works '.repeat(at % 6)}`.trim(), address: `tcp://db-${at}.acme.internal:5432` }))
  await company.connect(team, 'berlin-1')
  await expect.poll(async () => (await clientOf(team).call('network.systems.list', { params: { orgId: team.orgId }, query: { limit: 1 } })).total, { timeout: 60_000 }).toBeGreaterThan(990)
  const signed = (await clientOf(team).call('network.systems.list', { params: { orgId: team.orgId }, query: { q: 'Orders database' } })).items[0]!

  await page.setViewportSize({ width: 360, height: 780 })
  await page.route('**/network/systems?*', (route) => route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: { code: 'unavailable', message: 'away', requestId: 'made-up' } }) }))
  await page.goto(pathOf(team))
  await begin(page, 'orders')
  await expect(dialog(page, 'data-connect').locator('[data-not-read]')).toBeVisible({ timeout: 30_000 })
  await inBothThemes(page)
  await page.unroute('**/network/systems?*')
  await dialog(page, 'data-connect').locator('[data-try-again]').click()
  await expect(field(page, 'relaySystemId').locator('option')).toHaveCount(992, { timeout: 30_000 })
  await expectNoSidewaysScroll(page, 'the form at 360 px')
  await inBothThemes(page)
  // of the last kind there is none that fits: only what the relay signs in to by itself was taken out
  await field(page, 'relaySystemId').selectOption(signed.id)
  await field(page, 'system').selectOption('sqlserver')
  await expect(field(page, 'relaySystemId')).toHaveValue('')
  await expect(field(page, 'relaySystemId').locator(`option[value="${signed.id}"]`)).toHaveCount(0)
  await field(page, 'system').selectOption('postgresql')
  await field(page, 'relaySystemId').selectOption(signed.id)
  await field(page, 'database').fill(new URL(company.at.addresses.database!).pathname.slice(1))
  await shot(page, 'relay-phone')
  await save(page).click()
  await expect(dialog(page, 'data-connect')).toHaveCount(0)
  await expect(page.locator('[data-facts]')).toBeVisible()
  const id = connectionIn(page)
  expect((await checked(page.request, team.org, id)).proof?.onlyReads).toBe(true)
  await expectNoSidewaysScroll(page, 'the page at 360 px')

  // the switch of the network goes off: it says that it does not work, its name can be changed and where it is cannot
  await turnSystemsOn(team, false)
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto(pathOf(team, id))
  await page.locator('[data-check-now]').click()
  await expect(page.locator('[data-said="connection"]')).toHaveText(words('state.failing'), { timeout: 60_000 })
  await page.locator('[data-change-place]').click()
  await expect(page.locator('[data-relay-locked]')).toBeVisible()
  for (const name of ['relaySystemId', 'database', 'host']) await expect(field(page, name)).toHaveCount(0)
  await inBothThemes(page)
  await field(page, 'name').fill('orders of the works')
  await save(page).click()
  await expect(dialog(page, 'data-connect')).toHaveCount(0)
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('orders of the works')
  expect((await readConnection(page.request, team.org, id)).relay).toMatchObject({ systemId: signed.id })
})
