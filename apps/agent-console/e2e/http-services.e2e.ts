/** The pages for a service over HTTP (CNX-13, #2021): an administrator connects it with each way to sign in, and an agent reads over it in the same moment. */
import type { BrowserContext, Page } from '@playwright/test'
import { expectAccessible } from './support/axe.ts'
import { type Bench, expect, test } from './support/bench.ts'
import { settled } from './support/settled.ts'

const REASON = 'Reason, for the record'
const main = (page: Page) => page.getByRole('main')
/** Beside the list, the card has the name of the connection as its heading. */
const where = (page: Page) => main(page).getByRole('region', { name: /^(Where it is|yard|yardly)$/ })
const signIn = (page: Page) => main(page).getByRole('region', { name: 'How it signs in' })
const way = (page: Page, name: string) => signIn(page).getByRole('radio', { name, exact: true })
const button = (page: Page, name: string) => main(page).getByRole('button', { name, exact: true })
const heading = (page: Page, name: string) => page.getByRole('heading', { name, exact: true })
const listed = (page: Page, name: string) => main(page).getByRole('table', { name: 'Connections' }).getByRole('link', { name, exact: true })
const dialog = (page: Page) => page.getByRole('dialog')
const hears = (page: Page, words: string) => expect(page.getByRole('status').first()).toContainText(words)
const secret = (page: Page, part: string) => signIn(page).getByLabel(`${part}, never shown again`, { exact: true })
const fits = async (page: Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)

interface Pair {
  certificate: string
  key: string
}
interface Yardly {
  plain: string
  encrypted: string
  ca: string
  client: Pair
  ended: Pair
  endsSoon: Pair
  signing: Record<'rsa' | 'ec', { id: string; pem: string }>
  signIns: Record<string, any>
}
const both = ({ certificate, key }: Pair): string => `${certificate}\n${key}`

async function open(bench: Bench, context: BrowserContext, area: string, path = 'connections/new-http', { name = 'Adam Admin', roles = ['administrator'] } = {}) {
  await bench.signInAs(context, name, { [area]: roles })
  const page = await context.newPage()
  await page.goto(`${bench.address}/areas/${area}/${path}`)
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
  return {
    page,
    yardly: (await bench.tell('yardly')) as Yardly,
    /** What an agent gets over it. */
    delivery: (connection: string): Promise<string> => bench.tell('delivery', { area, connection }),
    get: async (path: string) => (await page.request.get(`${bench.address}/api/v1/areas/${area}/${path}`)).json(),
  }
}

async function place(page: Page, name: string, url: string): Promise<void> {
  await settled(page)
  await main(page).getByLabel('Name of the connection').fill(name)
  await where(page).getByLabel('Address', { exact: true }).fill(url)
}

async function confirm(page: Page, press: string, reason: string | null = 'The yard needs it', now = 'Save now'): Promise<void> {
  await settled(page)
  await button(page, press).click()
  if (reason !== null) await dialog(page).getByLabel(REASON).fill(reason)
  await dialog(page).getByRole('button', { name: now }).click()
}
async function connect(page: Page, name: string): Promise<void> {
  await confirm(page, 'Connect it')
  await expect(heading(page, name)).toBeVisible()
}
/** What stands behind "More". */
const more = (page: Page) => signIn(page).getByText('More, for systems that ask for it').click()

test('an administrator connects a service with a certificate, with the keyboard alone, and an agent reads over it at once', async ({ context, bench }) => {
  const { page, yardly, delivery, get } = await open(bench, context, 'hopyard', 'connections')
  await expect(heading(page, 'Connections')).toBeVisible()
  await main(page).getByRole('link', { name: 'Add a connection' }).press('Enter')
  await main(page).getByRole('link', { name: 'Service over HTTP' }).press('Enter')
  await expect(heading(page, 'Connect a service')).toBeFocused()
  await settled(page)
  await expectAccessible(page)

  // what is missing is said before anything is sent, and the keyboard goes there
  await button(page, 'Connect it').press('Enter')
  await expect(main(page).getByLabel('Name of the connection')).toBeFocused()
  await expect(main(page).getByText('This is missing.')).toHaveCount(4)
  await expect(dialog(page)).toHaveCount(0)
  await expectAccessible(page)
  await page.keyboard.type('Yardly')
  await button(page, 'Connect it').press('Enter')
  await expect(main(page)).toContainText('Take small letters, digits and “-”, at most 63, and a letter first.')
  await main(page).getByLabel('Name of the connection').fill('yardly')
  await page.keyboard.press('Tab')
  await expect(where(page).getByLabel('Address', { exact: true })).toBeFocused()
  await page.keyboard.type(yardly.encrypted)
  await page.keyboard.press('Tab')
  await page.keyboard.press('Enter')
  await where(page).getByLabel('Certificate of its authority').fill(yardly.ca)
  await way(page, 'Password').focus()
  await page.keyboard.press('ArrowRight')
  await page.keyboard.press('ArrowRight')
  await expect(way(page, 'Certificate')).toBeChecked()
  await expect(way(page, 'Certificate')).toBeFocused()
  await secret(page, 'Certificate').fill(both(yardly.client))
  await expect(way(page, 'Certificate')).toHaveAccessibleDescription(/^$|mutual TLS/)
  await button(page, 'Connect it').press('Enter')
  await expect(dialog(page).getByRole('heading')).toHaveText('Connect “yardly”?')
  await expectAccessible(page)
  await dialog(page).getByLabel(REASON).fill('The yard asks for a certificate')
  await dialog(page).getByRole('button', { name: 'Save now' }).press('Enter')

  await expect(heading(page, 'yardly')).toBeFocused()
  await hears(page, 'It is saved, and holds within five seconds.')
  expect(await delivery('yardly')).toBe('W-77')
  await expect(signIn(page)).toContainText(/The certificate “nexgile-agents” of “Yardly, a made-up authority” holds until \d+ \w+ 20\d\d/)
  await expect(signIn(page)).toContainText('It is kept, and nobody can read it.')
  await expect(main(page)).toContainText('No agent and no workflow of a release in use works with “yardly”.')
  await expectAccessible(page)
  // the secret is nowhere any more, and the page has nothing to save
  const answer = JSON.stringify(await get('connections/yardly'))
  for (const text of [answer, await page.content()]) for (const lost of [...[yardly.client.key, yardly.client.certificate].map((text) => text.trim().split('\n').at(-3)!)]) expect(text).not.toContain(lost)
  await expect(button(page, 'Save')).toHaveCount(0)
  await page.goto(`${bench.address}/areas/hopyard/connections`)
  await listed(page, 'yardly').click()
  await expect(way(page, 'Certificate')).toBeChecked()
  await expect(where(page).getByLabel('Address', { exact: true })).toHaveValue(yardly.encrypted)
})

/** What somebody types for each way, besides the address. */
const WAYS: Record<string, { name: string; fill(page: Page, yardly: Yardly): Promise<void> }> = {
  'a signed token': {
    name: 'Signed token',
    async fill(page, { signing, signIns: { token } }) {
      await signIn(page).getByLabel('Algorithm').selectOption('ES256')
      await secret(page, 'Private key').fill(signing.ec.pem)
      await more(page)
      await signIn(page).getByLabel('Name of the key').fill(signing.ec.id)
      await signIn(page).getByLabel('Issuer').fill(token.issuer)
      await signIn(page).getByLabel('Audience').fill(token.audience)
    },
  },
  'a token of OAuth, for which it signs with a key': {
    name: 'OAuth',
    async fill(page, { plain, signing, signIns: { oauth } }) {
      await signIn(page).getByLabel('Address that gives the tokens').fill(plain + oauth.tokenPath)
      await signIn(page).getByLabel('Client ID').fill(oauth.clientId)
      await more(page)
      await expect(secret(page, 'Client secret')).toBeVisible()
      await signIn(page).getByRole('checkbox', { name: 'It signs a token in place of a secret' }).check()
      await expect(secret(page, 'Client secret')).toHaveCount(0)
      await signIn(page).getByLabel('Algorithm').selectOption('PS256')
      await signIn(page).getByText('More, for systems that ask for it').last().click()
      await signIn(page).getByLabel('Name of the key').fill(signing.rsa.id)
      await secret(page, 'Private key').fill(signing.rsa.pem)
    },
  },
  'the signature of AWS, in a role': {
    name: 'AWS signature',
    async fill(page, { plain, signIns: { aws } }) {
      await signIn(page).getByLabel('Service').fill(aws.service)
      await signIn(page).getByLabel('Region').fill(aws.region)
      await secret(page, 'Access key ID').fill(aws.accessKeyId)
      await secret(page, 'Secret access key').fill(aws.secretAccessKey)
      await more(page)
      await signIn(page).getByLabel('Role', { exact: true }).fill(aws.role)
      await signIn(page).getByLabel('External ID').fill(aws.externalId)
      await signIn(page).getByLabel('Address that gives the role').fill(plain + aws.stsPath)
    },
  },
  'a signature over what is sent': {
    name: 'Signature over what is sent',
    async fill(page, { signIns: { signedBody } }) {
      await signIn(page).getByLabel('Header with the signature').fill('X-Yardly-Signature')
      await signIn(page).getByLabel('What is signed').fill('{time}.{number}.{method}.{path_and_query}.{body}')
      await secret(page, 'Key').fill(signedBody.key)
      await more(page)
      await signIn(page).getByLabel('What stands in it').fill('sha256={signature}')
      await signIn(page).getByLabel('Name of the key').fill(signedBody.keyId)
      for (const [at, [name, value]] of Object.entries({ 'X-Yardly-Time': '{time}', 'X-Yardly-Number': '{number}', 'X-Yardly-Key': '{key_id}' }).entries()) {
        if (at > 0) await signIn(page).getByRole('button', { name: 'Another one' }).click()
        await signIn(page).getByLabel(`Name ${at + 1}`).fill(name)
        await signIn(page).getByLabel(`Value ${at + 1}`).fill(value)
      }
    },
  },
  'a name and a password in the message': {
    name: 'Password in a SOAP message',
    async fill(page, { signIns: { soap } }) {
      await signIn(page).getByLabel('Name', { exact: true }).fill(soap.user)
      await secret(page, 'Password').fill(soap.password)
      await more(page)
      await signIn(page).getByLabel('Seconds for which a message holds').fill('60')
    },
  },
}
for (const [index, [title, { name, fill }]] of Object.entries(WAYS).entries()) {
  test(`${title}: somebody fills it in, and an agent reads over it at once`, async ({ context, bench }) => {
    const { page, yardly, delivery } = await open(bench, context, 'sawmill')
    const connection = `yard-${index + 1}`
    await place(page, connection, yardly.plain)
    await way(page, name).check()
    // a test sends no SOAP message, so nobody is asked what it reads
    const isInMessage = name === 'Password in a SOAP message'
    await expect(where(page).getByLabel('What a test reads')).toHaveCount(isInMessage ? 0 : 1)
    await fill(page, yardly)
    await expectAccessible(page)
    await connect(page, connection)
    // the page says "works" only when somebody has looked at the secret
    await settled(page)
    await button(page, 'Test now').click()
    const test = main(page).getByRole('region', { name: 'Test', exact: true })
    await expect(test).toContainText(isInMessage ? `“${connection}” answers. Nobody knows yet whether it takes the account.` : `“${connection}” works.`)
    await expect(test).toContainText('The line is not encrypted, so there is no certificate')
    if (isInMessage) await expect(test).toContainText('this sign-in stands inside of a SOAP message, and a test sends none. The first read of an agent shows it.')
    expect(await delivery(connection)).toBe('W-77')
    // what was typed is there as it was saved
    await page.reload()
    await expect(way(page, name)).toBeChecked()
    await expect(signIn(page).getByRole('button', { name: 'Replace the secret' })).toBeVisible()
    await expect(button(page, 'Save')).toHaveCount(0)
  })
}

test('Microsoft Entra asks for the tenant and writes the rest, and what the page wrote is Entra again when it is opened', async ({ context, bench }) => {
  const { page, get } = await open(bench, context, 'sawmill')
  // a number, because a name that nobody knows is refused, and a test asks no service for names on the internet
  await place(page, 'house', 'https://9.9.9.9/orders')
  await way(page, 'Microsoft Entra').check()
  await signIn(page).getByLabel('Tenant').fill('https://house.example')
  await signIn(page).getByLabel('Application ID').fill('7d1c')
  await signIn(page).getByLabel('Scope').fill('api://orders/.default')
  await secret(page, 'Client secret').fill('made-up')
  await button(page, 'Connect it').click()
  await expect(signIn(page).getByLabel('Tenant')).toBeFocused()
  await expect(signIn(page)).toContainText('A tenant is an ID or a domain, without an address around it.')
  await signIn(page).getByLabel('Tenant').fill('house.example')
  await signIn(page).getByLabel('What proves the application').selectOption('certificate')
  await expect(secret(page, 'Client secret')).toHaveCount(0)
  await secret(page, 'Certificate').fill(both(((await bench.tell('yardly')) as Yardly).client))
  await connect(page, 'house')
  expect((await get('connections/house')).settings.sign_in).toEqual({ oauth: { token_url: 'https://login.microsoftonline.com/house.example/oauth2/v2.0/token', client_id: '7d1c', scope: 'api://orders/.default', signed: { as: 'client', algorithm: 'PS256', certificate_as: 'x5t#S256' } } })
  await page.reload()
  await expect(way(page, 'Microsoft Entra')).toBeChecked()
  await expect(signIn(page).getByLabel('Tenant')).toHaveValue('house.example')
  await expect(signIn(page)).toContainText('The certificate “nexgile-agents”')
})

test('a secret that does not fit is never kept: the page says at which field, and what was typed stays', async ({ context, bench }) => {
  const { page, yardly, delivery, get } = await open(bench, context, 'vineyard')
  await place(page, 'yardly', yardly.encrypted)
  await where(page).getByText('Its own authority, a description and limits').click()
  const file = where(page).locator('input[type=file]')
  await file.setInputFiles({ name: 'ca.der', mimeType: 'application/octet-stream', buffer: Buffer.from([0x30, 0x82, 0x00, 0xff]) })
  await expect(where(page).getByRole('alert')).toContainText('it is not a text')
  await file.setInputFiles({ name: 'ca.pem', mimeType: 'application/x-pem-file', buffer: Buffer.from(yardly.ca) })
  await expect(where(page).getByLabel('Certificate of its authority')).toHaveValue(yardly.ca)
  await way(page, 'Certificate').check()
  for (const [pair, words] of [[yardly.ended, 'ended'], [{ certificate: yardly.client.certificate, key: yardly.signing.ec.pem }, 'key']] as const) {
    await secret(page, 'Certificate').fill(both(pair))
    await confirm(page, 'Connect it')
    await expect(dialog(page).getByRole('alert')).toContainText('This secret does not fit, so nothing was saved.')
    await expect(dialog(page).getByRole('alert')).toContainText(words)
    await expectAccessible(page)
    await dialog(page).getByRole('button', { name: 'Go back' }).click()
    await expect(secret(page, 'Certificate')).toHaveValue(both(pair))
    await expect(secret(page, 'Certificate')).toHaveAttribute('aria-invalid', 'true')
  }
  expect((await page.request.get(`${bench.address}/api/v1/areas/vineyard/connections/yardly`)).status()).toBe(404)
  // what the settings refuse stands at its field too
  await where(page).getByLabel('Address', { exact: true }).fill('https://10.0.0.5/yard')
  await secret(page, 'Certificate').fill(both(yardly.endsSoon))
  await confirm(page, 'Connect it')
  await expect(dialog(page).getByRole('alert')).toContainText('The Runtime cannot use this.')
  await expect(dialog(page).getByRole('alert')).toContainText('Address: ')
  await dialog(page).getByRole('button', { name: 'Go back' }).click()
  await expect(where(page).getByLabel('Address', { exact: true })).toHaveAttribute('aria-invalid', 'true')
  await where(page).getByLabel('Address', { exact: true }).fill(yardly.encrypted)
  await connect(page, 'yardly')
  await expect(signIn(page)).toContainText('Ends in 5 days')
  expect(await delivery('yardly')).toBe('W-77')

  // a better one in its place, and one press leaves the one that is there
  await signIn(page).getByRole('button', { name: 'Replace the secret' }).click()
  await expect(secret(page, 'Certificate')).toBeFocused()
  await signIn(page).getByRole('button', { name: 'Keep the one that is there' }).click()
  await expect(signIn(page)).toContainText('Ends in 5 days')
  await signIn(page).getByRole('button', { name: 'Replace the secret' }).click()
  await secret(page, 'Certificate').fill(both(yardly.client))
  await confirm(page, 'Keep the new secret', null, 'Keep it')
  await hears(page, 'The new secret is kept.')
  await expect(signIn(page)).not.toContainText('Ends in')
  await expect(signIn(page)).toContainText('The certificate “nexgile-agents”')
  expect(await delivery('yardly')).toBe('W-77')
  expect((await get('connections/yardly')).change).toBe(1)
})

test('another address waits for a second administrator, a change of somebody else is told, and the connection is removed', async ({ context, browser, bench }) => {
  const { page, yardly, delivery, get } = await open(bench, context, 'ropewalk')
  await place(page, 'yardly', `${yardly.plain}/`)
  await way(page, 'Password in a SOAP message').check()
  await WAYS['a name and a password in the message']!.fill(page, yardly)
  await connect(page, 'yardly')

  // how many at once is no matter of where it leads
  await where(page).getByText('Its own authority, a description and limits').click()
  await where(page).getByLabel('Most requests at the same time').fill('0')
  await expect(main(page)).toContainText('You have changed this connection. It is not saved yet.')
  await button(page, 'Save').click()
  await expect(where(page).getByLabel('Most requests at the same time')).toBeFocused()
  await expect(where(page)).toContainText(/Write a number from 1 to \d+\./)
  await where(page).getByLabel('Most requests at the same time').fill('3')
  await confirm(page, 'Save')
  await hears(page, 'It is saved, and holds within five seconds.')
  await expect(button(page, 'Save')).toHaveCount(0)
  expect((await get('connections/yardly')).settings.at_once).toBe(3)
  expect(await delivery('yardly')).toBe('W-77')

  const second = await browser.newContext()
  const max = await open(bench, second, 'ropewalk', 'connections/http/yardly', { name: 'Max Meier' })
  // Max is faster, and Adam sees it before anything is written over
  await where(page).getByLabel('Most requests in a second').fill('7')
  await where(max.page).getByText('Its own authority, a description and limits').click()
  await where(max.page).getByLabel('Most requests in a second').fill('9')
  await confirm(max.page, 'Save', 'Nine are enough')
  await hears(max.page, 'It is saved, and holds within five seconds.')
  await confirm(page, 'Save')
  await expect(dialog(page)).toContainText('Max Meier has changed this connection in the meantime')
  await expect(dialog(page)).toContainText('Nine are enough')
  expect((await get('connections/yardly')).settings.per_second).toBe(9)
  await dialog(page).getByRole('button', { name: 'Go back' }).click()
  await expectAccessible(page)
  await button(page, 'Show what holds now').click()
  await expect(where(page).getByLabel('Most requests in a second')).toHaveValue('9')

  await where(page).getByLabel('Address', { exact: true }).fill(yardly.plain)
  await expect(signIn(page)).toContainText('Another administrator has to agree before that holds. The secret that is kept is deleted then')
  await expect(signIn(page).getByRole('button', { name: 'Replace the secret' })).toHaveCount(0)
  await confirm(page, 'Save', 'The yard has moved')
  await expect(main(page)).toContainText('See the change')
  expect((await get('connections/yardly')).settings.url).toBe(`${yardly.plain}/`)
  expect(await delivery('yardly')).toBe('W-77')
  await expectAccessible(page)

  await max.page.goto(`${bench.address}/areas/ropewalk/changes`)
  await settled(max.page)
  await main(max.page).getByRole('region', { name: 'Waits for another administrator' }).getByRole('button', { name: 'Agree' }).click()
  await dialog(max.page).getByRole('button', { name: 'Agree now' }).click()
  await expect.poll(async () => (await get('connections/yardly')).settings.url).toBe(yardly.plain)

  // now its secret is asked for again, and until then an agent hears why it cannot work
  await page.reload()
  await expect(signIn(page)).toContainText('Its secret is missing, so agents cannot use it yet.')
  expect(await delivery('yardly')).not.toBe('W-77')
  await secret(page, 'Password').fill(yardly.signIns.soap.password)
  await confirm(page, 'Keep the new secret', null, 'Keep it')
  await expect(signIn(page).getByRole('button', { name: 'Replace the secret' })).toBeVisible()
  expect(await delivery('yardly')).toBe('W-77')

  await settled(page)
  await button(page, 'Remove').click()
  await expect(dialog(page)).toContainText('No package in use works with it. Its secret is deleted.')
  await dialog(page).getByLabel(REASON).fill('Nobody needs it')
  await dialog(page).getByRole('button', { name: 'Remove it now' }).click()
  await expect(heading(page, 'Connections')).toBeVisible()
  await expect(listed(page, 'ledgerly')).toBeVisible()
  await expect(listed(page, 'yardly')).toHaveCount(0)
  expect(await delivery('yardly')).toBe('no connection')
  await page.goto(`${bench.address}/areas/ropewalk/connections/http/yardly`)
  await expect(main(page).getByRole('alert')).toBeVisible()
  await second.close()
})

test('what was typed stays while the person looks at another page, the secret does not, and one press throws it away', async ({ context, bench }) => {
  const { page } = await open(bench, context, 'apiary')
  await place(page, 'hives', 'https://hives.example.com')
  await signIn(page).getByLabel('Name', { exact: true }).fill('Jörg <b>🐝</b>')
  await secret(page, 'Password').fill('made-up')
  // another way has fields of its own, and the way back shows the first ones again
  await way(page, 'Key in a header').check()
  await signIn(page).getByLabel('Name of the header').fill('X-Hive')
  await way(page, 'Password').check()
  await expect(signIn(page).getByLabel('Name', { exact: true })).toHaveValue('Jörg <b>🐝</b>')
  await page.getByRole('navigation', { name: 'Pages' }).getByRole('link', { name: 'Overview' }).click()
  await expect(heading(page, 'Apiary')).toBeVisible()
  await page.goBack()
  await expect(heading(page, 'Connect a service')).toBeVisible()
  await expect(main(page).getByLabel('Name of the connection')).toHaveValue('hives')
  await expect(signIn(page).getByLabel('Name', { exact: true })).toHaveValue('Jörg <b>🐝</b>')
  await expect(secret(page, 'Password')).toHaveValue('')
  await button(page, 'Throw the change away').click()
  await expect(main(page).getByLabel('Name of the connection')).toHaveValue('')
  await expect(button(page, 'Throw the change away')).toHaveCount(0)
})

test('who sees what: operators and auditors read, others and other areas find nothing, and the route refuses what the page does not offer', async ({ context, bench }) => {
  const { page: made, yardly } = await open(bench, context, 'apiary')
  await place(made, 'yard', yardly.plain)
  await way(made, 'Password in a SOAP message').check()
  await WAYS['a name and a password in the message']!.fill(made, yardly)
  await connect(made, 'yard')
  const origin = new URL(bench.address).origin
  const route = `${bench.address}/api/v1/areas/apiary/connections/yard`
  const saves = (page: Page) => page.request.put(route, { headers: { origin }, data: { kind: 'http', settings: { url: 'https://example.com', sign_in: 'none' }, secret: null, test: false, replaces: 1, reason: 'x' } })
  for (const role of ['auditor', 'operator']) {
    const { page } = await open(bench, context, 'apiary', 'connections', { name: `Some ${role}`, roles: [role] })
    await listed(page, 'yard').click()
    await expect(main(page).getByRole('link', { name: 'Add a connection' })).toHaveCount(0)
    await expect(heading(page, 'yard')).toBeVisible()
    await expect(main(page)).toContainText('An administrator of the area changes this.')
    await expect(where(page)).toContainText(yardly.plain)
    await expect(signIn(page)).toContainText('Password in a SOAP message')
    await expect(main(page).getByRole('textbox')).toHaveCount(0)
    // a test changes nothing, so an operator may start one
    await expect(main(page).getByRole('button')).toHaveText([...(role === 'operator' ? ['Test now'] : []), 'All changes'])
    await expectAccessible(page)
    expect((await saves(page)).status()).toBe(403)
    await page.goto(`${bench.address}/areas/apiary/connections/new-http`)
    await expect(main(page)).toContainText('An administrator of the area changes this.')
    await expect(main(page).getByRole('textbox')).toHaveCount(0)
  }
  for (const [name, roles, status] of [['Some approver', { apiary: ['approver'] }, 403], ['Grace Other', { finance: ['administrator'] }, 404]] as const) {
    await bench.signInAs(context, name, structuredClone(roles) as unknown as Record<string, string[]>)
    expect([name, (await made.request.get(route)).status(), (await saves(made)).status()]).toEqual([name, status, status])
  }
})

test('where pages change no settings, the page says who can, and shows what the settings file has', async ({ context, bench }) => {
  const { page } = await open(bench, context, 'creamery', 'connections')
  await listed(page, 'ledgerly').click()
  await expect(main(page).getByRole('link', { name: 'Add a connection' })).toHaveCount(0)
  await expect(main(page)).toContainText('It stands in the settings file of the Runtime.')
  await expect(signIn(page)).toContainText('Nothing')
  await expect(main(page).getByRole('textbox')).toHaveCount(0)
  await page.goto(`${bench.address}/areas/creamery/connections/new-http`)
  await expect(main(page)).toContainText('Pages may not change settings in this area.')
})

test('1,000 connections are there within a second and can be searched', async ({ context, bench }) => {
  const { page } = await open(bench, context, 'windmill', 'overview')
  const took: number[] = []
  for (let time = 0; time < 20; time++) {
    await page.goto(`${bench.address}/areas/windmill/overview`)
    const link = page.getByRole('navigation', { name: 'Pages' }).getByRole('link', { name: 'Connections' })
    await expect(link).toBeVisible()
    took.push(
      await link.evaluate(async (one: HTMLElement) => {
        const began = performance.now()
        one.click()
        while (document.querySelectorAll('main [role=rowheader]').length < 1000) await new Promise((done) => requestAnimationFrame(done))
        return performance.now() - began
      }),
    )
  }
  took.sort((a, b) => a - b)
  // 95 of 100
  expect(took[18]).toBeLessThan(1000)
  await main(page).getByRole('searchbox', { name: 'Find a connection' }).fill('service-777')
  await expect(main(page).getByRole('rowheader')).toHaveCount(1)
  await listed(page, 'service-777').click()
  await expect(heading(page, 'service-777')).toBeVisible()
})

test('dark, in German, on a phone and at the largest zoom: nothing is cut, and nobody is left out', async ({ browser, bench }) => {
  for (const [width, height] of [[1440, 900], [640, 450], [390, 844], [320, 568]] as const) {
    const context = await browser.newContext({ viewport: { width, height }, colorScheme: 'dark', locale: 'de-DE', ...(width < 500 && { hasTouch: true, isMobile: true }) })
    const { page, yardly } = await open(bench, context, 'tilery', 'connections/new-http')
    await expect(heading(page, 'Einen Dienst verbinden')).toBeVisible()
    await fits(page)
    const card = main(page).getByRole('region', { name: 'Wie sie sich anmeldet' })
    for (const one of await card.getByRole('radio').all()) {
      await one.check()
      for (const fold of await card.locator('details:not([open]) > summary').all()) await fold.click()
      await fits(page)
      // no word stands over the edge of its box
      expect(await card.evaluate((node) => [...node.querySelectorAll('label, p, summary, option')].filter((inner) => inner.scrollWidth > inner.clientWidth + 1 && getComputedStyle(inner).display !== 'inline').map((inner) => inner.textContent))).toEqual([])
    }
    await expectAccessible(page)
    const name = `hof-${width}`
    await main(page).getByLabel('Name der Verbindung').fill(name)
    await main(page).getByLabel('Adresse', { exact: true }).fill(`${yardly.plain}/${'sehr-langer-pfad/'.repeat(12)}`)
    await card.getByRole('radio', { name: 'Gar nicht', exact: true }).check()
    await settled(page)
    await main(page).getByRole('button', { name: 'Verbinden', exact: true }).click()
    await fits(page)
    await expectAccessible(page)
    await dialog(page).getByRole('textbox').fill('Für den Hof')
    await dialog(page).getByRole('button', { name: 'Jetzt speichern' }).click()
    await expect(heading(page, name)).toBeVisible()
    await fits(page)
    await expectAccessible(page)
    await context.close()
  }
})
