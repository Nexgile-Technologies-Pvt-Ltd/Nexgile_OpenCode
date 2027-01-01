/** The page "Add a database" for the systems that are none (ACR-8, #2463): an administrator connects Salesforce, SAP, ServiceNow and Dynamics 365, each at a made-up one of its own, and an agent asks them like a database. */
import type { BrowserContext, Page } from '@playwright/test'
import { expectAccessible } from './support/axe.ts'
import { type Bench, expect, test } from './support/bench.ts'
import { fits } from './support/fits.ts'
import { settled } from './support/settled.ts'

const AREA = 'saltern'
const main = (page: Page) => page.getByRole('main')
const button = (page: Page, name: string) => main(page).getByRole('button', { name, exact: true })
const card = (page: Page, name: string) => main(page).getByRole('radio', { name: new RegExp(`^${name}`) })
const field = (page: Page, name: string) => main(page).getByLabel(name, { exact: true })
const found = (page: Page) => main(page).getByLabel('What the test found')

type System = 'salesforce' | 'sap' | 'servicenow' | 'dynamics'
interface Source { settings: Record<string, string | number>; secret: string; query: string; answer: object[] }
/** The words of the page for what the settings have. `SAP` cannot say what an account may change, and the page says that. */
const FIELDS: Record<System, { card: string; way?: string; shown: Record<string, string>; secret: string; provesRights: boolean }> = {
  salesforce: { card: 'Salesforce', shown: { host: 'Address', port: 'Port', client_id: 'Consumer key' }, secret: 'Client secret', provesRights: true },
  sap: { card: 'SAP', way: 'Password', shown: { host: 'Address', port: 'Port', services: 'Services that may be seen', client: 'Client', user: 'User' }, secret: 'Password', provesRights: false },
  servicenow: { card: 'ServiceNow', way: 'OAuth', shown: { host: 'Address', port: 'Port', client_id: 'Client ID' }, secret: 'Client secret', provesRights: true },
  dynamics: { card: 'Dynamics 365', way: 'Microsoft Entra, a secret', shown: { host: 'Environment', port: 'Port', tenant: 'Tenant', client_id: 'Application ID', sign_in_url: 'Address of the sign-in' }, secret: 'Client secret', provesRights: true },
}

async function open(bench: Bench, context: BrowserContext, area = AREA): Promise<Page> {
  await bench.signInAs(context, 'Adam Admin', { [area]: ['administrator'] })
  const page = await context.newPage()
  await page.goto(`${bench.address}/areas/${area}/connections/new-database`)
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
  return page
}
async function fill(page: Page, system: System, { settings, secret }: Source): Promise<void> {
  const { way, shown, secret: part } = FIELDS[system]
  if (way) await main(page).getByRole('radio', { name: way, exact: true }).check()
  await main(page).getByText('More: port, encryption and what few need').click()
  for (const [name, label] of Object.entries(shown)) await field(page, label).fill(String(settings[name]))
  // the made-up ones speak without encryption, on this machine alone
  await field(page, 'Encryption').selectOption({ value: 'off' })
  await field(page, `${part}, never shown again`).fill(secret)
}

for (const system of Object.keys(FIELDS) as System[]) {
  const { card: title, provesRights } = FIELDS[system]
  test(`${title}: tested without a try to write, kept, and an agent asks it with SQL`, async ({ context, bench }) => {
    const source = (await bench.tell('app_source', { system })) as Source
    const page = await open(bench, context)
    await card(page, title).check()
    await expect(page.getByRole('heading', { level: 2, name: title })).toBeVisible()
    await expect(main(page)).toContainText('The test asks the system what the account may do there, and writes nothing.')
    await expect(main(page)).toContainText('So far this was tried with a made-up service that follows the documents of the maker, and not with a real account.')
    await fill(page, system, source)
    const limits = main(page).getByRole('group', { name: 'Limits of one question' })
    await limits.getByLabel('Most calls for one question').fill('21')
    await button(page, 'Test now').click()
    await expect(limits.getByLabel('Most calls for one question')).toBeFocused()
    await expect(limits).toContainText('Write a number from 1 to 20.')
    await limits.getByLabel('Most calls for one question').fill('12')
    await button(page, 'Test now').click()
    await expect.poll(() => found(page).getByRole('listitem').evaluateAll((all) => all.map((one) => one.dataset.state))).toEqual(['yes', 'not_tested', 'yes', 'yes', provesRights ? 'yes' : 'not_tested'])
    await expect(found(page)).toContainText(provesRights ? 'It can only read' : 'The system does not say whether the account may change something. Over this connection nothing can send a change')
    await expectAccessible(page)
    await fits(page)
    await settled(page)
    await button(page, 'Keep it').click()
    const dialog = page.getByRole('dialog')
    await dialog.getByLabel('Reason, for the record').fill('The sales are there')
    await dialog.getByRole('button', { name: 'Save now' }).click()
    await expect(page.getByRole('heading', { name: system, exact: true })).toBeVisible()
    expect(await bench.tell('rows', { area: AREA, connection: system, query: source.query })).toEqual(source.answer)
    const seen = (await bench.tell('app_source', { system, seen: true })) as string[]
    expect(seen.filter((one) => !one.startsWith('GET ') && !/token/.test(one))).toEqual([])
    expect(await page.content()).not.toContain(source.secret)
  })
}

test('an area without the part has the databases alone, and a card of them is the same as before', async ({ context, bench }) => {
  await bench.asWritten('saltworks')
  const page = await open(bench, context, 'saltworks')
  await expect(card(page, 'PostgreSQL')).toBeVisible()
  for (const { card: title } of Object.values(FIELDS)) await expect(card(page, title)).toHaveCount(0)
  const answer = await page.request.post(`${bench.address}/api/v1/areas/saltworks/connections/crm/try`, {
    headers: { origin: new URL(bench.address).origin }, data: { kind: 'sql', settings: { system: 'servicenow', host: 'acme.service-now.com', user: 'reads' }, secret: { password: 'made-up' }, test: false, replaces: null },
  })
  expect(answer.status()).toBe(400)
  expect(JSON.stringify(await answer.json())).toContain('is a business system that is asked like a database, and those are off in this area')
})
