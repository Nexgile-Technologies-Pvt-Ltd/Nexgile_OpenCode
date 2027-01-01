/** The providers on the page "Models" (MDL-1, #2029): to add one with or without a key, to change how it signs in, to test it, and to take it away again. */
import type { BrowserContext, Locator, Page } from '@playwright/test'
import { expectAccessible } from './support/axe.ts'
import { type Bench, expect, test } from './support/bench.ts'
import { byHand } from './support/by-hand.ts'
import { fits } from './support/fits.ts'
import { heardOn, listen } from './support/heard.ts'
import { seen } from './support/opens-in.ts'
import { settled } from './support/settled.ts'

const REASON = 'Reason, for the record'
const main = (page: Page) => page.getByRole('main')
const dialog = (page: Page) => page.getByRole('dialog')
const card = (page: Page, name: string) => main(page).getByRole('region', { name, exact: true })
const hears = (page: Page, words: string | RegExp) => expect(page.getByRole('status').first()).toContainText(words)
const unique = (start: string): string => `${start}-${crypto.randomUUID().slice(0, 8)}`
/** On light and dark, on a wide screen and on two phones: nothing is cut off, and axe finds nothing. */
async function looksRight(page: Page): Promise<void> {
  const before = page.viewportSize()!
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    // 640: as a window of 1280 at a zoom of 200 %
    for (const width of [1440, 640, 390, 320]) {
      await page.setViewportSize({ width, height: 800 })
      await fits(page)
      if (width === 1440 || width === 320) await expectAccessible(page)
    }
  }
  await page.setViewportSize(before)
}

interface Connection {
  name: string
  signIn: string
  key: string
  change: { number: number; reason: string } | null
  waits: unknown
}
async function open(bench: Bench, context: BrowserContext, area: string, { name = 'Adam Admin', roles = ['administrator'] }: { name?: string; roles?: string[] } = {}) {
  const { id } = await bench.signInAs(context, name, { [area]: roles })
  const page = await context.newPage()
  await page.goto(`${bench.address}/areas/${area}/models`)
  const api = (method: string, path: string, data?: object) => context.request.fetch(`${bench.address}/api/v1/areas/${area}/${path}`, { method, headers: { origin: new URL(bench.address).origin }, data })
  const one = async (of: string): Promise<Connection | undefined> => (await (await api('GET', 'models')).json()).connections.find((each: Connection) => each.name === of)
  /** Without the page, as another window would. */
  const add = async (of: string, value: object, keys: object | null = null, reason = 'For the test'): Promise<void> => {
    const answer = await api('PUT', `models/connections/${of}`, { value, keys, replaces: (await one(of))?.change?.number ?? null, reason })
    if (!answer.ok()) throw new Error(`${of}: ${answer.status()} ${await answer.text()}`)
  }
  return { page, id, api, one, add }
}
const byIdentity = (address: string) => ({ kind: 'azure-openai', address, access: 'machine' })
const byKey = (address: string) => ({ kind: 'azure-openai', address, key: 'stored' })
/** Fills in the dialog that adds a provider in Azure, and leaves its reason to the test. */
async function fill(page: Page, name: string, address: string, model = ''): Promise<Locator> {
  const box = await byHand(page)
  await box.getByLabel('Name', { exact: true }).fill(name)
  await box.getByLabel('Address', { exact: true }).fill(address)
  await box.getByLabel('Model to test it with').fill(model)
  return box
}
async function saveNow(page: Page, reason: string): Promise<void> {
  await dialog(page).getByLabel(REASON).fill(reason)
  await dialog(page).getByRole('button', { name: 'Save now' }).click()
  await expect(dialog(page)).toHaveCount(0)
}

test('an administrator adds a resource in Azure without a key, with the keyboard alone, and sees what its identity may use', async ({ context, bench }) => {
  await listen(context)
  const { address } = await bench.tell('cloud')
  const name = unique('azure-eu')
  const { page, one } = await open(bench, context, 'furnace')
  await settled(page)
  await main(page).getByRole('link', { name: '+ Add a provider' }).press('Enter')
  const add = main(page).getByRole('button', { name: 'Fill it in by hand' })
  await settled(page)
  await add.press('Enter')
  const box = dialog(page)
  await expect(box.getByRole('combobox', { name: 'Provider' })).toBeFocused()
  await expect(box.getByRole('radio', { name: 'Managed identity' })).toBeChecked()
  await expect(box).toContainText('“Cognitive Services OpenAI User”')
  await expect(box.getByLabel(/never shown again/)).toHaveCount(0)
  await expectAccessible(page)

  // everything that is missing is said at once, and the keyboard goes to the first of it
  await box.getByRole('button', { name: 'Add it' }).press('Enter')
  await expect(box.getByLabel('Name', { exact: true })).toBeFocused()
  await expect(box).toContainText('Take small letters, digits and “-”')
  await expect(box).toContainText('Write a reason first.')
  await expectAccessible(page)
  await page.keyboard.type(name)
  await page.keyboard.press('Tab')
  await expect(box.getByLabel('Address', { exact: true })).toBeFocused()
  await page.keyboard.type(address)
  await page.keyboard.press('Tab')
  await expect(box.getByLabel('Labels')).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(box.getByRole('radio', { name: 'Managed identity' })).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(box.getByLabel('Client ID of the identity')).toBeFocused()
  await page.keyboard.press('Tab')
  await page.keyboard.press('Tab')
  await expect(box.getByLabel('Model to test it with')).toBeFocused()
  await page.keyboard.type('large')
  await page.keyboard.press('Tab')
  await expect(box.getByLabel(REASON)).toBeFocused()
  await page.keyboard.type('Keys are forbidden <b>here</b>')
  await page.keyboard.press('Tab')
  await page.keyboard.press('Enter')
  await expect(box).toHaveCount(0)

  // it stands first and is tested at once. The second sentence can take the place of the first within a second
  await expect(card(page, name)).toContainText('The identity “agents-finance” may use 1 deployment. No key is stored.')
  await expect.poll(async () => (await heardOn(page)).map(({ text }) => text)).toEqual(expect.arrayContaining(['Saved. It holds within five seconds.', 'The test is over: 1 of 1 is good.']))
  await expect(page.getByRole('heading', { level: 1, name: 'Models' })).toBeFocused()
  await expect(main(page).getByRole('region', { name: 'Providers' }).getByRole('heading', { level: 2 }).first()).toHaveText(name)
  await expect(card(page, name)).toContainText('Keys are forbidden <b>here</b>')
  await expect(card(page, name).getByRole('radio', { name: 'Managed identity' })).toBeChecked()
  expect(await one(name)).toMatchObject({ signIn: 'machine', key: 'none' })

  // another deployment of it
  await card(page, name).getByText('What was tested').press('Enter')
  await card(page, name).getByLabel('Name of a deployment').fill('small')
  await page.keyboard.press('Enter')
  await expect(card(page, name)).toContainText('The identity “agents-finance” may use 2 deployments.')
  await expect(card(page, name).getByRole('listitem').filter({ hasText: 'small: answers' })).toBeVisible()

  // and the role takes it
  const role = main(page).getByRole('region', { name: 'Role “main”', exact: true })
  await role.getByRole('button', { name: 'Add the first model' }).press('Enter')
  await expect(dialog(page).getByRole('option', { name: new RegExp(`^${name}: `) })).toBeAttached()
  await page.keyboard.press('Escape')

  // it is a setting like the others, with its reason and a way back
  await page.goto(`${bench.address}/areas/furnace/changes`)
  await expect(main(page)).toContainText('Keys are forbidden <b>here</b>')
  await expect(main(page)).toContainText(name)
})

test('without the role at the resource, with a deployment that is not there and with a wrong key the card says what is missing', async ({ context, bench }) => {
  const { address, key } = await bench.tell('cloud', { identity: { roles: [] } })
  const name = unique('no-right')
  const { page, add } = await open(bench, context, 'furnace')
  try {
    const box = await fill(page, name, address, 'large')
    await box.getByLabel(REASON).fill('A first try')
    await box.getByRole('button', { name: 'Add it' }).click()
    await expect(card(page, name)).toContainText('“large”: It is not allowed in.')
    await expect(card(page, name)).toContainText('Cognitive Services OpenAI User')
    await hears(page, 'The test is over: 0 of 1 is good.')
    await expectAccessible(page)
  } finally {
    await bench.tell('cloud')
  }
  // somebody has given it the role in the portal
  await card(page, name).getByRole('button', { name: `Test: ${name}` }).click()
  await expect(card(page, name)).toContainText('The identity “agents-finance” may use 1 deployment.')
  await expect(card(page, name)).not.toContainText('It is not allowed in.')
  await card(page, name).getByText('What was tested').click()
  await card(page, name).getByLabel('Name of a deployment').fill('missing-one')
  await card(page, name).getByRole('button', { name: 'Test', exact: true }).last().click()
  await expect(card(page, name)).toContainText('“missing-one”: The vendor has no such model.')
  await expect(card(page, name)).toContainText('The identity “agents-finance” may use 1 deployment.')

  const other = unique('wrong-key')
  await add(other, byKey(address), { key: `${key}x` })
  await page.reload()
  await card(page, other).getByLabel('Name of a deployment').fill('large')
  await card(page, other).getByRole('button', { name: 'Test', exact: true }).click()
  await expect(card(page, other)).toContainText('“large”: The vendor refuses the key.')
  await card(page, other).getByRole('button', { name: 'New key' }).click()
  await expect(card(page, other).getByLabel('Key, never shown again')).toBeFocused()
  await page.keyboard.insertText(key)
  await card(page, other).getByRole('button', { name: 'Save' }).click()
  await expect(dialog(page)).toContainText('The next request signs in with it.')
  await expect(dialog(page).getByLabel(REASON)).toHaveCount(0)
  await dialog(page).getByRole('button', { name: 'Save now' }).click()
  await hears(page, 'The new key is kept.')
  // what a test said of the old key says nothing about the new one
  await expect(card(page, other)).not.toContainText('The vendor refuses the key.')
  await card(page, other).getByLabel('Name of a deployment').fill('large')
  await card(page, other).getByRole('button', { name: 'Test', exact: true }).click()
  await expect(card(page, other)).toContainText('1 deployment answers. Its key is stored encrypted, and no page shows it.')
})

test('another way to sign in is chosen in the card, its secret is typed once, and no answer and no page ever shows it', async ({ context, bench }) => {
  const { address, signIn, secret } = await bench.tell('cloud')
  const name = unique('azure-eu')
  const { page, add, one } = await open(bench, context, 'furnace')
  const answers: string[] = []
  page.on('response', async (response) => {
    if (response.url().includes('/api/')) answers.push(await response.text().catch(() => ''))
  })
  await add(name, byIdentity(address))
  await page.reload()
  const it = card(page, name)
  await it.getByRole('radio', { name: 'Managed identity' }).focus()
  await page.keyboard.press('ArrowRight')
  await expect(it.getByRole('radio', { name: 'Service principal' })).toBeFocused()
  await hears(page, 'You have changed this provider. It is not saved yet.')
  await it.getByRole('button', { name: 'Save' }).click()
  await expect(it.getByLabel('Tenant')).toBeFocused()
  await expect(it.getByText('This is missing.')).toHaveCount(3)
  await expectAccessible(page)
  await it.getByRole('button', { name: 'Throw the change away' }).click()
  await expect(it.getByRole('radio', { name: 'Managed identity' })).toBeChecked()
  await expect(it.getByRole('heading', { level: 2 })).toBeFocused()

  await it.getByRole('button', { name: `Change “${name}”` }).click()
  await expect(it.getByLabel('Client ID of the identity')).toBeFocused()
  await it.getByRole('radio', { name: 'Service principal' }).check()
  await it.getByLabel('Tenant').fill('tenant-1')
  await it.getByLabel('Client ID').fill('client-1')
  await it.getByLabel('Client secret, never shown again').fill(secret)
  expect(await it.getByLabel('Client secret, never shown again').getAttribute('type')).toBe('password')
  // the made-up sign-in stands beside the made-up resource, and not at Microsoft
  await it.getByText('More, for those who need it').click()
  await it.getByLabel('Address of the sign-in').fill(signIn)

  // what nobody has saved stays while somebody looks at another page, and the secret does not
  await page.getByRole('navigation', { name: 'Pages' }).getByRole('link', { name: 'Changes' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Changes' })).toBeFocused()
  await page.goBack()
  await expect(it.getByLabel('Client ID')).toHaveValue('client-1')
  await expect(it.getByLabel('Client secret, never shown again')).toHaveValue('')
  await it.getByLabel('Client secret, never shown again').fill(secret)
  await it.getByRole('button', { name: 'Save' }).click()
  await saveNow(page, 'The machine moves')
  await expect(it).toContainText('Not tested yet. Its key is stored encrypted, and no page shows it.')
  expect(await one(name)).toMatchObject({ signIn: 'client', key: 'kept' })
  await it.getByLabel('Name of a deployment').fill('large')
  await it.getByRole('button', { name: 'Test', exact: true }).click()
  await expect(it).toContainText('The identity “agents-client” may use 1 deployment. Its key is stored encrypted, and no page shows it.')

  // to change something else needs no key, and the kept one stays
  await it.getByRole('button', { name: `Change “${name}”` }).click()
  await expect(it.getByLabel('Tenant')).toHaveValue('tenant-1')
  await expect(it.getByLabel(/never shown again/)).toHaveCount(0)
  await expect(it).toContainText('Nothing is changed yet.')
  await it.getByLabel('Seconds until the first word').fill('30')
  await it.getByRole('button', { name: 'Save' }).click()
  await saveNow(page, 'It is slow in the morning')
  await expect(it).toContainText('Its key is stored encrypted, and no page shows it.')

  // back to the identity of the machine: the key goes at once
  await it.getByRole('radio', { name: 'Managed identity' }).check()
  await it.getByRole('button', { name: 'Save' }).click()
  await expect(dialog(page)).toContainText('The key that is kept is deleted.')
  await saveNow(page, 'Without a key again')
  await expect(it).toContainText('No key is stored.')
  expect(await one(name)).toMatchObject({ signIn: 'machine', key: 'none' })

  expect(answers.length).toBeGreaterThan(5)
  expect(answers.filter((text) => text.includes(secret))).toEqual([])
  expect(await page.content()).not.toContain(secret)
  await page.goto(`${bench.address}/areas/furnace/changes`)
  await expect(main(page)).toContainText('Without a key again')
  expect(await page.content()).not.toContain(secret)
})

test('another address waits for a second administrator, and then its key has to be given again', async ({ context, browser, bench }) => {
  const { address, key } = await bench.tell('cloud')
  const name = unique('moves')
  const { page, add, one } = await open(bench, context, 'furnace')
  await add(name, byKey(address), { key })
  await page.reload()
  const it = card(page, name)
  await it.getByRole('button', { name: `Change “${name}”` }).click()
  await it.getByLabel('Address', { exact: true }).fill(address.replace('127.0.0.1', 'models.example.com').replace(/^http:/, 'https:').replace(/:\d+\/.*$/, ''))
  await expect(it).toContainText('Its requests go elsewhere now. Another administrator has to agree before that holds. The key that is kept is deleted then, and somebody gives the new one here.')
  await expectAccessible(page)
  await it.getByRole('button', { name: 'Save' }).click()
  await expect(dialog(page)).toContainText('Another administrator has to agree first')
  await saveNow(page, 'The resource moves to another region')
  await hears(page, 'It waits for another administrator.')
  await expect(it).toContainText('A change of Adam Admin waits for another administrator.')
  await expect(it).toContainText('Azure, 127.0.0.1')
  await expect(it.getByRole('button', { name: 'Change' })).toHaveCount(0)
  // whoever wants it cannot agree to it
  expect(await one(name)).toMatchObject({ key: 'kept', waits: {} })
  const others = await browser.newContext()
  const second = await open(bench, others, 'furnace', { name: 'Berta Boss' })
  await card(second.page, name).getByRole('link', { name: 'To the settings of the area' }).click()
  const waiting = main(second.page).getByRole('listitem').filter({ hasText: 'The resource moves to another region' }).first()
  await waiting.getByRole('button', { name: 'Agree' }).click()
  await dialog(second.page).getByRole('button', { name: 'Agree now' }).click()
  await expect(dialog(second.page)).toHaveCount(0)
  await others.close()

  await page.reload()
  await expect(it).toContainText('Azure, models.example.com')
  await expect(it).toContainText('Its key is missing, so none of its models answers.')
  await expect(it.getByRole('button', { name: /^Test/ })).toHaveCount(0)
  await it.getByRole('button', { name: 'Give the key' }).click()
  await it.getByRole('button', { name: 'Save' }).click()
  await expect(it).toContainText('This is missing.')
  await it.getByLabel('Key, never shown again').fill('made-up-key')
  await it.getByRole('button', { name: 'Save' }).click()
  await dialog(page).getByRole('button', { name: 'Save now' }).click()
  await hears(page, 'The new key is kept.')
  await expect(it).toContainText('Its key is stored encrypted, and no page shows it.')
})

test('what cannot be used is said at its field, and what was written stays', async ({ context, bench }) => {
  const { address } = await bench.tell('cloud')
  const name = unique('inside')
  const { page, one, add } = await open(bench, context, 'furnace')
  await add(name, byIdentity(address))
  await page.reload()
  const box = await fill(page, name, 'http://10.0.0.7:8080/v1')
  await box.getByLabel(REASON).fill('Try it')
  await box.getByRole('button', { name: 'Add it' }).click()
  await expect(box).toContainText('There is a provider with this name already.')
  const other = unique('inside')
  await box.getByLabel('Name', { exact: true }).fill(other)
  await box.getByRole('button', { name: 'Add it' }).click()
  await expect(box.getByRole('alert')).toContainText('Address')
  await expect(box.getByLabel('Address', { exact: true })).toHaveAttribute('aria-invalid', 'true')
  await expect(box.getByLabel('Address', { exact: true })).toHaveValue('http://10.0.0.7:8080/v1')
  await expect(box.getByLabel(REASON)).toHaveValue('Try it')
  await expectAccessible(page)
  expect(await one(other)).toBeUndefined()

  // another provider asks for other things
  await box.getByLabel('Provider').selectOption('Google Vertex AI')
  await expect(box.getByLabel('Project')).toBeVisible()
  await expect(box.getByLabel('Location')).toBeVisible()
  await expect(box).toContainText('“Vertex AI User”')
  await box.getByLabel('Provider').selectOption('Amazon Bedrock')
  await expect(box.getByLabel('Region')).toBeVisible()
  await box.getByRole('radio', { name: 'Access key' }).check()
  await expect(box.getByLabel('Secret access key, never shown again')).toBeVisible()
  await box.getByLabel('Provider').selectOption('Anthropic')
  await expect(box.getByRole('radio')).toHaveCount(0)
  await expect(box.getByLabel('Key, never shown again')).toBeVisible()
  await box.getByLabel('Provider').selectOption('OpenAI, or a server that answers in the same way')
  await expect(box.getByRole('radio', { name: 'No key' })).toBeVisible()
  await expect(box.getByLabel('Name', { exact: true })).toHaveValue(other)
  await looksRight(page)
})

test('one that a role uses is not taken away, and without the role it goes with its key', async ({ context, bench }) => {
  const { address, key } = await bench.tell('cloud')
  const name = unique('old')
  const { page, id, api, one, add } = await open(bench, context, 'furnace')
  await add(name, byKey(address), { key })
  await bench.tell('settings', { area: 'furnace', by: id, changes: [{ name: 'models.main', value: { connection: name, model: 'large' }, reason: 'For now' }] })
  await page.reload()
  const it = card(page, name)
  await expect(it).toContainText('Used by main.')
  const away = it.getByRole('button', { name: 'Take it away' })
  await expect(away).toHaveAttribute('aria-disabled', 'true')
  await expect(away).toHaveAccessibleDescription('To take it away, give these roles other models first.')
  // the page is not the one that holds it
  const number = (await one(name))!.change!.number
  expect((await api('POST', `settings/modelConnections.${name}/back`, { to: 0, replaces: number, reason: 'Away' })).status()).toBe(400)
  // its test asks the models of the roles, with their values
  await it.getByRole('button', { name: `Test: ${name}` }).click()
  await expect(it).toContainText('1 deployment answers.')

  await bench.tell('settings', { area: 'furnace', by: id, changes: [{ name: 'models.main', value: { connection: 'own', model: 'large' }, reason: 'Another one' }] })
  await page.reload()
  await expect(it).not.toContainText('Used by')
  await away.click()
  await expect(dialog(page)).toContainText('Its key is deleted at once.')
  await dialog(page).getByLabel(REASON).fill('The contract is over')
  await dialog(page).getByRole('button', { name: 'Take it away' }).click()
  await hears(page, `“${name}” is taken away.`)
  await expect(it).toHaveCount(0)
  await expect(page.getByRole('heading', { level: 1 })).toBeFocused()
  expect(await one(name)).toBeUndefined()
})

test('two administrators change the same provider: the second one is told who was faster, and nothing is overwritten in silence', async ({ context, browser, bench }) => {
  const { address } = await bench.tell('cloud')
  const name = unique('shared')
  const { page, add, one } = await open(bench, context, 'furnace')
  await add(name, byIdentity(address))
  await page.reload()
  const it = card(page, name)
  await it.getByRole('button', { name: `Change “${name}”` }).click()
  await it.getByText('More, for those who need it').click()
  await it.getByLabel('Seconds until the first word').fill('30')

  const others = await browser.newContext()
  const second = await open(bench, others, 'furnace', { name: 'Berta Boss' })
  await second.add(name, { ...byIdentity(address), nextPieceWithin: 20 }, null, 'It hangs at noon')
  await others.close()

  await it.getByRole('button', { name: 'Save' }).click()
  await dialog(page).getByLabel(REASON).fill('It is slow')
  await dialog(page).getByRole('button', { name: 'Save now' }).click()
  await expect(dialog(page)).toContainText('Berta Boss has changed this provider in the meantime')
  await expect(dialog(page)).toContainText('It hangs at noon')
  await expect(dialog(page).getByLabel(REASON)).toHaveValue('It is slow')
  await expectAccessible(page)
  expect(await one(name)).toMatchObject({ change: { reason: 'It hangs at noon' } })
  await page.keyboard.press('Escape')
  await it.getByRole('button', { name: 'Show what holds now' }).click()
  await it.getByRole('button', { name: `Change “${name}”` }).click()
  await expect(it.getByLabel('Seconds between two pieces of an answer')).toHaveValue('20')
  await expect(it.getByLabel('Seconds until the first word')).toHaveValue('')
})

test('where two have to agree a new one waits, and where the settings file has locked them nobody adds one', async ({ context, bench }) => {
  const { address } = await bench.tell('cloud')
  const name = unique('waits')
  const { page, one } = await open(bench, context, 'crucible')
  const box = await fill(page, name, address, 'large')
  await box.getByLabel(REASON).fill('For the second quarter')
  await box.getByRole('button', { name: 'Add it' }).click()
  await expect(box).toHaveCount(0)
  await hears(page, 'It waits for another administrator.')
  await expect(main(page)).toContainText(`“${name}” waits for another administrator.`)
  await expect(main(page)).toContainText('Adam Admin: For the second quarter')
  await expect(card(page, name)).toHaveCount(0)
  expect(await one(name)).toBeUndefined()
  await expectAccessible(page)
  await main(page).getByRole('region', { name: 'Providers' }).getByRole('link', { name: 'To the settings of the area' }).first().click()
  await expect(page.getByRole('heading', { level: 1, name: 'Changes' })).toBeFocused()

  await bench.signInAs(context, 'Adam Admin', { bloomery: ['administrator'] })
  await page.goto(`${bench.address}/areas/bloomery/models`)
  await expect(card(page, 'azure')).toContainText('Set in the settings file.')
  await expect(main(page).getByRole('link', { name: '+ Add a provider' })).toHaveCount(0)
  await expect(card(page, 'azure').getByRole('radio')).toHaveCount(0)
  await expect(card(page, 'azure').getByRole('button', { name: 'Test: azure' })).toBeVisible()
})

test('who may see the providers and who may change them, asked of the page and of the routes', async ({ context, browser, bench }) => {
  const { address } = await bench.tell('cloud')
  const name = unique('rights')
  const administrator = await open(bench, context, 'furnace')
  await administrator.add(name, byIdentity(address))
  const number = (await administrator.one(name))!.change!.number
  const change = { value: byIdentity(address), keys: null, replaces: number, reason: 'x' }
  for (const [roles, sees, tests] of [[['auditor'], 200, 403], [['builder'], 200, 403], [['operator'], 200, 400], [['approver'], 403, 403], [[], 404, 404]] as const) {
    const others = await browser.newContext()
    const { page, api } = await open(bench, others, 'furnace', { name: `Somebody as ${roles[0] ?? 'nothing'}`, roles: [...roles] })
    const refused = roles.length === 0 ? 404 : 403
    const statuses = [
      await api('GET', 'models'), await api('GET', `models/connections/${name}`), await api('PUT', `models/connections/${name}`, change), await api('PUT', `models/connections/${name}/key`, { keys: { key: 'x' }, seen: number }),
      await api('POST', `settings/modelConnections.${name}/back`, { to: 0, replaces: number, reason: 'x' }), await api('POST', 'models/test', { connection: name, model: 'large', thinking: 'off' }),
    ].map((answer) => answer.status())
    // an operator tests what the roles have, and nothing else
    expect([roles[0], ...statuses.slice(0, 5)]).toEqual([roles[0], sees, refused, refused, refused, refused])
    expect([roles[0], tests === 400 ? statuses[5]! >= 400 : statuses[5] === tests]).toEqual([roles[0], true])
    if (sees === 200) {
      await expect(card(page, name)).toContainText('Azure, 127.0.0.1')
      await expect(card(page, name).getByRole('button')).toHaveCount(0)
      await expect(card(page, name).getByRole('radio')).toHaveCount(0)
      await expect(main(page).getByRole('link', { name: '+ Add a provider' })).toHaveCount(0)
    }
    await others.close()
  }
  expect(await administrator.one(name)).toMatchObject({ change: { number } })
})

test('an area with no provider at all says what to do first', async ({ context, bench }) => {
  const { page } = await open(bench, context, 'furnace')
  await page.route(/\/api\/v1\/areas\/furnace\/models$/, async (route) => {
    const answer = await route.fetch()
    await route.fulfill({ response: answer, json: { ...(await answer.json()), connections: [], newOnes: [] } })
  })
  await page.reload()
  await expect(main(page)).toContainText('There is no provider yet. Add one first, and then choose a model for each role.')
  await expect(main(page).getByRole('button', { name: 'Add the first model' })).toHaveCount(0)
  await expectAccessible(page)
})

test('a thousand providers: the page is there within a second, and one is found by its name', { tag: '@speed' }, async ({ context, bench }) => {
  const { page } = await open(bench, context, 'trove')
  const times: number[] = []
  for (let n = 0; n < 20; n++) {
    await page.goto(`${bench.address}/areas/trove/overview`)
    const link = page.getByRole('navigation', { name: 'Pages' }).getByRole('link', { name: 'Models' })
    await expect(main(page)).toContainText('What is looked for in texts')
    const began = performance.now()
    await link.click()
    await seen(main(page).getByRole('region', { name: 'Providers' }).getByRole('heading', { level: 2 }).first())
    times.push(performance.now() - began)
  }
  const p95 = times.toSorted((a, b) => a - b)[18]!
  test.info().annotations.push({ type: 'p95', description: `${Math.round(p95)} ms` })
  expect(p95).toBeLessThan(1000)
  const providers = main(page).getByRole('region', { name: 'Providers' })
  await expect(providers.getByRole('region')).toHaveCount(20)
  await providers.getByRole('button', { name: /^Show (?:9\d\d|1,0\d\d) more providers$/ }).click()
  await expect(providers.getByRole('region')).toHaveCount(40)
  await main(page).getByRole('searchbox').fill('provider-0777')
  await page.keyboard.press('Enter')
  await expect(card(page, 'provider-0777')).toBeVisible()
  await expect(providers.getByRole('region')).toHaveCount(1)
  await main(page).getByRole('searchbox').fill('nobody has this')
  await page.keyboard.press('Enter')
  await expect(main(page)).toContainText('No role, no model and no provider fits this search.')
  await expect(providers).toHaveCount(0)
})

test('light and dark, in both languages, on every width: nothing is wider than the page, and all of it can be read', async ({ context, bench }) => {
  const { address } = await bench.tell('cloud')
  const { page, add } = await open(bench, context, 'furnace')
  const name = `a-${'very-long-name-'.repeat(3)}${crypto.randomUUID().slice(0, 6)}`
  await add(name, byIdentity(address), null, 'Donaudampfschifffahrtsgesellschaftskapitänsmützenhalterung مراجعة 🧾')
  await page.reload()
  await page.getByRole('combobox', { name: 'Language' }).selectOption('Deutsch')
  await expect(main(page).getByRole('heading', { level: 1, name: 'Modelle' })).toBeVisible()
  await expect(card(page, name)).toBeVisible()
  await looksRight(page)
  await card(page, name).getByRole('button', { name: `„${name}“ ändern` }).click()
  await card(page, name).getByRole('radio', { name: 'Dienstprinzipal' }).check()
  await looksRight(page)
  await card(page, name).getByRole('button', { name: 'Die Änderung verwerfen' }).click()
  await main(page).getByRole('link', { name: '+ Anbieter hinzufügen' }).click()
  await main(page).getByRole('button', { name: 'Von Hand ausfüllen' }).click()
  await looksRight(page)
})
