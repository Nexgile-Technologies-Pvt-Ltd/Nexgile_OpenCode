/** The page "Connect documents" (KBS-8, #2001): an administrator connects an account with which knowledge bases read SharePoint, Google Drive, Confluence or Notion, tests it, and chooses what a base reads with it. */
import type { BrowserContext, Locator, Page } from '@playwright/test'
import { expectAccessible } from './support/axe.ts'
import { madeBase } from './support/bases.ts'
import { type Bench, expect, test } from './support/bench.ts'
import { fits } from './support/fits.ts'
import { settled } from './support/settled.ts'

const REASON = 'Reason, for the record'
const main = (page: Page): Locator => page.getByRole('main')
const button = (page: Page, name: string): Locator => main(page).getByRole('button', { name, exact: true })
const heading = (page: Page, name: string): Locator => page.getByRole('heading', { name, exact: true })
const dialog = (page: Page): Locator => page.getByRole('dialog')
const card = (page: Page, name: string): Locator => main(page).getByRole('radio', { name: new RegExp(`^${name}(?! Data)`) })
const way = (page: Page, name: string): Locator => main(page).getByRole('radio', { name, exact: true })
const field = (page: Page, name: string): Locator => main(page).getByLabel(name, { exact: true })
const secret = (page: Page, part: string): Locator => field(page, `${part}, never shown again`)
const found = (page: Page): Locator => main(page).getByLabel('What the test found')
const steps = (page: Page): Locator => main(page).getByRole('region', { name: /^What is done in .+ first$/ }).getByRole('listitem')
const listed = (page: Page): Locator => main(page).getByRole('table', { name: 'Connections' })
const NEW = 'connections/new-connection?kind=document_system'

interface Account {
  settings: { system: string; tenant?: string; client_id?: string; sites?: string[]; url?: string }
  secret: string
}
type Accounts = Record<'company-sharepoint' | 'company-drive' | 'company-wiki' | 'company-notes', Account>

async function open(bench: Bench, context: BrowserContext, area: string, path = NEW, { name = 'Adam Admin', roles = ['administrator', 'support'] } = {}) {
  await bench.signInAs(context, name, { [area]: roles }, { email: `${name.toLowerCase().replaceAll(' ', '.')}@acme.test` })
  const page = await context.newPage()
  await page.goto(`${bench.address}/areas/${area}/${path}`)
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
  const api = `${bench.address}/api/v1/areas/${area}`
  return {
    page,
    accounts: (await bench.tell('documentAccounts')) as Accounts,
    get: async (path: string) => (await page.request.get(`${api}/${path}`)).json(),
    /** As the form saves it. */
    save: async (connection: string, { settings, secret }: { settings: object; secret: object | null }) => {
      const answer = await page.request.put(`${api}/connections/${connection}`, { headers: { origin: new URL(bench.address).origin }, data: { kind: 'document_system', settings, secret, test: false, replaces: null, reason: 'The bases read there' } })
      expect([answer.status(), await answer.text()]).toEqual([200, expect.any(String)])
    },
  }
}
async function confirm(page: Page, press: string, reason: string | null = 'The bases read there'): Promise<void> {
  await settled(page)
  await button(page, press).click()
  if (reason !== null) await dialog(page).getByLabel(REASON).fill(reason)
  await dialog(page).getByRole('button', { name: 'Save now' }).click()
}
const sharePointIn = (page: Page, { settings }: Account) => async (): Promise<void> => {
  await field(page, 'Sites').fill(settings.sites!.join('\n'))
  await field(page, 'Tenant').fill(settings.tenant!)
  await field(page, 'Application ID').fill(settings.client_id!)
}

test('an account in each system is connected and tested on its page, and a knowledge base chooses from what it may read', async ({ context, bench }) => {
  const { page, accounts, get } = await open(bench, context, 'gristmill', 'connections/new-connection')
  await main(page).getByRole('link', { name: 'Documents for knowledge bases' }).click()
  await expect(heading(page, 'Connect documents')).toBeVisible()
  // nothing is asked before a system is chosen
  await expect(main(page).getByRole('radio')).toHaveCount(5)
  await expect(main(page).getByRole('textbox')).toHaveCount(0)
  await expectAccessible(page)

  await card(page, 'SharePoint').check()
  await expect(page).toHaveURL(/system=sharepoint$/)
  await expect(steps(page)).toHaveCount(4)
  // nobody has reported a real account yet
  await expect(main(page)).toContainText('Tried with a made-up service')
  await expect(steps(page).nth(0)).toContainText('upload the public part of a certificate')
  await expect(steps(page).nth(1)).toContainText('of SharePoint Sites.Selected')
  // what is missing is said at each field, and the keyboard goes to the first one
  await settled(page)
  await button(page, 'Connect it').click()
  await expect(dialog(page)).toHaveCount(0)
  for (const name of ['Sites', 'Tenant', 'Application ID']) await expect(field(page, name)).toHaveAttribute('aria-invalid', 'true')
  await expect(secret(page, 'Certificate')).toHaveAttribute('aria-invalid', 'true')
  await expect(field(page, 'Sites')).toBeFocused()
  await expectAccessible(page)
  await sharePointIn(page, accounts['company-sharepoint'])()
  await secret(page, 'Certificate').fill(accounts['company-sharepoint'].secret)
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectAccessible(page)
  }
  await confirm(page, 'Connect it')

  const isTested = async (name: string, count: string): Promise<void> => {
    await expect(heading(page, name)).toBeVisible()
    await expect(main(page)).toContainText('Nobody has tested it yet.')
    await settled(page)
    await button(page, 'Test now').click()
    await expect(found(page).getByRole('listitem').filter({ hasText: 'It can read' })).toContainText(count, { timeout: 30_000 })
    await expect(found(page)).toContainText('The Runtime only reads there, and no agent can call this connection')
    // what is said of a release has nothing to do with it
    await expect(found(page)).not.toContainText('release')
  }
  await isTested('sharepoint', 'one place')
  await expectAccessible(page)
  const kept = await get('connections/sharepoint')
  expect([kept.kind, kept.secret, kept.settings]).toEqual(['document_system', 'kept', { ...accounts['company-sharepoint'].settings, sign_in: 'certificate' }])
  // nothing of its secret is anywhere on the page or in what the page was given
  for (const text of [JSON.stringify(kept), await page.content()]) expect(text).not.toContain(accounts['company-sharepoint'].secret.split('\n')[3]!)

  for (const [name, system, account, fill, part, count] of [
    ['google-drive', 'Google Drive', 'company-drive', async () => {}, 'Key file (JSON)', /It can read: .*places?$/],
    ['confluence', 'Confluence', 'company-wiki', () => field(page, 'Address').fill(accounts['company-wiki'].settings.url!), 'Token', /It can read: .*places?$/],
    ['notion', 'Notion', 'company-notes', async () => {}, 'Token', /It can read: .*places?$/],
  ] as const) {
    await page.goto(`${bench.address}/areas/gristmill/${NEW}`)
    await card(page, system).check()
    await expect(steps(page).first()).toBeVisible()
    await expectAccessible(page)
    await fill()
    await secret(page, part).fill(accounts[account].secret)
    await confirm(page, 'Connect it')
    await expect(heading(page, name)).toBeVisible()
    await settled(page)
    await button(page, 'Test now').click()
    await expect(found(page).getByRole('listitem').filter({ hasText: 'It can read' })).toHaveText(count, { timeout: 30_000 })
    expect((await get(`connections/${name}`)).settings).toEqual(accounts[account].settings)
  }

  // the list says for what they are, because agents know another SharePoint
  await page.goto(`${bench.address}/areas/gristmill/connections`)
  for (const title of ['SharePoint', 'Google Drive', 'Confluence', 'Notion']) await expect(listed(page)).toContainText(`${title} for knowledge bases`)

  // a base of this area has all of them to choose from, and one link leads here
  const base = await madeBase(bench, { area: 'gristmill' })
  await page.goto(`${bench.address}/areas/gristmill/knowledge-bases/${base}/sources/new`)
  for (const system of ['SharePoint', 'Google Drive', 'Confluence', 'Notion']) await expect(card(page, system)).toBeVisible()
  await card(page, 'SharePoint').check()
  await expect(main(page).getByRole('tree')).toContainText('IT Service')
  await main(page).getByRole('link', { name: 'Connect an account' }).click()
  await expect(heading(page, 'Connect documents')).toBeVisible()

  // whoever has connected one for this base comes back to a form that begins with it, and can still choose another one
  await page.goto(`${bench.address}/areas/gristmill/connections/all/notion?back=knowledge-bases/${base}/sources/new`)
  await main(page).getByRole('link', { name: 'This connection is made. Go on with the knowledge base.' }).click()
  await expect(card(page, 'Notion')).toBeChecked()
  await card(page, 'A website').check()
  await expect(main(page).getByLabel('Address of the website')).toBeVisible()
})

test('a site more and another account wait for a second administrator, a wrong secret is refused at once, and whoever takes the connection away hears what stops', async ({ context, bench, browser }) => {
  const { page, accounts, get, save } = await open(bench, context, 'haystack', 'connections')
  const { settings, secret: pem } = accounts['company-sharepoint']
  await save('intranet', { settings: { ...settings, sign_in: 'certificate' }, secret: { certificate: pem } })
  await page.goto(`${bench.address}/areas/haystack/connections/all/intranet`)
  await expect(field(page, 'Sites')).toHaveValue(settings.sites!.join('\n'))
  await expect(way(page, 'Certificate')).toBeChecked()
  await expect(main(page)).toContainText(/certificate.+\d{4}/i)

  // the same site in another writing is no other one
  await field(page, 'Sites').fill(`${settings.sites![0]}/`)
  await settled(page)
  await button(page, 'Save').click()
  await expect(dialog(page)).not.toContainText('Another administrator')
  await page.keyboard.press('Escape')
  await field(page, 'Sites').fill(`${settings.sites![0]}\nhttps://fabrikam.sharepoint.com/sites/handbook`)
  await settled(page)
  await button(page, 'Save').click()
  await expect(dialog(page)).toContainText('Another administrator has to agree first, because there is a site more to read.')
  await dialog(page).getByLabel(REASON).fill('The handbook too')
  await dialog(page).getByRole('button', { name: 'Save now' }).click()
  await expect(dialog(page)).toHaveCount(0)
  expect((await get('connections/intranet')).settings.sites).toEqual(settings.sites)

  // the second one agrees, and the secret stays
  const other = await browser.newContext()
  const max = await open(bench, other, 'haystack', 'changes', { name: 'Max Mustermann', roles: ['administrator'] })
  await main(max.page).getByRole('region', { name: 'Waits for another administrator' }).getByRole('button', { name: 'Agree' }).click()
  await dialog(max.page).getByRole('button', { name: 'Agree now' }).click()
  await expect.poll(async () => (await get('connections/intranet')).settings.sites.length).toBe(2)
  expect((await get('connections/intranet')).secret).toBe('kept')
  await other.close()

  // another app is another account
  await page.reload()
  await field(page, 'Application ID').fill('11111111-2222-3333-4444-555555555555')
  await expect(main(page)).toContainText('Another administrator has to agree before that holds. The secret that is kept is deleted then')
  await expectAccessible(page)
  await button(page, 'Throw the change away').click()
  await expect(field(page, 'Application ID')).toHaveValue(settings.client_id!)

  // a text that is no certificate is refused before anything is kept
  await button(page, 'Replace the secret').click()
  await secret(page, 'Certificate').fill('not a certificate')
  await settled(page)
  await button(page, 'Keep the new secret').click()
  await dialog(page).getByRole('button', { name: 'Keep it' }).click()
  await expect(dialog(page).getByRole('alert').or(dialog(page).locator('[class*=destructive]')).first()).toBeVisible()
  await expectAccessible(page)
  await dialog(page).getByRole('button', { name: 'Go back' }).click()
  await expect(secret(page, 'Certificate')).toHaveValue('not a certificate')
  await button(page, 'Keep the one that is there').click()

  // a base reads with it
  const base = await madeBase(bench, { area: 'haystack', title: 'IT help' })
  const origin = { origin: new URL(bench.address).origin }
  const { places } = await get(`knowledge-bases/${base}/source-places?connection=intranet`)
  const inside = await get(`knowledge-bases/${base}/source-places?${new URLSearchParams({ connection: 'intranet', within: places[0].id })}`)
  const made = await page.request.post(`${bench.address}/api/v1/areas/haystack/knowledge-bases/${base}/sources`, { headers: origin, data: { system: { connection: 'intranet', place: inside.places.find(({ kind }: { kind: string }) => kind === 'library').id } } })
  expect(made.status()).toBe(201)
  await page.reload()
  await expect(main(page).getByRole('region', { name: 'Knowledge bases that read with it' })).toContainText('IT help')
  await settled(page)
  await button(page, 'Remove').click()
  await expect(dialog(page)).toContainText('The knowledge base IT help reads documents with it. Without it nobody can ask who may read them there.')
  await page.keyboard.press('Escape')
})

test('on a phone and in German nothing is cut off; a machine of its own and an own Confluence ask for what they need; and whoever only reads sees no field', async ({ context, bench, browser }) => {
  const { page, get } = await open(bench, context, 'tileworks', `${NEW}&system=sharepoint`)
  await page.setViewportSize({ width: 390, height: 844 })
  await way(page, 'Identity of the machine').check()
  await expect(steps(page).first()).toContainText('managed identity')
  await expect(field(page, 'Tenant')).toHaveCount(0)
  await expect(main(page).getByLabel(/, never shown again$/)).toHaveCount(0)
  await field(page, 'Sites').fill('https://fabrikam.sharepoint.com/sites/it-service')
  await field(page, 'Client ID of the identity').fill('66666666-7777-8888-9999-000000000000')
  await confirm(page, 'Connect it')
  // the cloud of the machine is an address of the installation: only its settings file opens it
  await expect(dialog(page)).toContainText('connectionHosts')
  await dialog(page).getByRole('button', { name: 'Go back' }).click()
  await expect(field(page, 'Client ID of the identity')).toHaveValue('66666666-7777-8888-9999-000000000000')
  await expect(way(page, 'Identity of the machine')).toHaveAttribute('aria-invalid', 'true')

  // what somebody has typed stays while they look at another system
  await card(page, 'Notion').check()
  await card(page, 'SharePoint').check()
  await expect(field(page, 'Sites')).toHaveValue('https://fabrikam.sharepoint.com/sites/it-service')

  await main(page).getByRole('radio', { name: /^Confluence Data Center/ }).check()
  await field(page, 'Name of the connection').fill('wiki')
  await field(page, 'Address').fill('http://wiki.acme.test')
  await secret(page, 'Token').fill('made-up-token')
  await confirm(page, 'Connect it')
  await expect(dialog(page)).toContainText('Address')
  await dialog(page).getByRole('button', { name: 'Go back' }).click()
  await expect(field(page, 'Address')).toHaveAttribute('aria-invalid', 'true')
  expect((await get('connections')).connections.map(({ name }: { name: string }) => name)).not.toContain('wiki')

  const german = await browser.newContext({ locale: 'de-DE' })
  const { page: seite, accounts, save } = await open(bench, german, 'tileworks', NEW)
  for (const width of [390, 320]) {
    await seite.setViewportSize({ width, height: 844 })
    for (const system of ['SharePoint', 'Google Drive', 'Confluence', 'Notion']) {
      await card(seite, system).check()
      await expect(seite.getByRole('heading', { name: `Was zuerst in ${system} geschieht` })).toBeVisible()
      await fits(seite)
    }
  }
  await expectAccessible(seite)
  expect(await main(seite).textContent()).not.toMatch(/connect\.\w+/)
  await save('notizen', { settings: accounts['company-notes'].settings, secret: { token: accounts['company-notes'].secret } })
  await german.close()

  // an operator reads what holds, and no field and no step is there
  const reader = await browser.newContext()
  const otto = await open(bench, reader, 'tileworks', 'connections/all/notizen', { name: 'Otto Operator', roles: ['operator'] })
  await expect(main(otto.page)).toContainText('Notion')
  await expect(main(otto.page)).toContainText('Token of an internal connection')
  await expect(main(otto.page).getByRole('textbox')).toHaveCount(0)
  await expect(button(otto.page, 'Save')).toHaveCount(0)
  await expectAccessible(otto.page)
  await otto.page.goto(`${bench.address}/areas/tileworks/${NEW}`)
  await expect(main(otto.page).getByRole('radio')).toHaveCount(0)
  await reader.close()
})
