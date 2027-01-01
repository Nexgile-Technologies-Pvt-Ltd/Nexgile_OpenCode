/** The settings of a channel (CHN-2, #1990): an administrator adds Microsoft Teams, changes it and takes it away, and the bot works in the made-up Teams at once. */
import { readFileSync } from 'node:fs'
import type { BrowserContext, Page } from '@playwright/test'
import { expectAccessible } from './support/axe.ts'
import { type Bench, expect, test } from './support/bench.ts'
import { fits } from './support/fits.ts'
import { saidIn } from './support/said.ts'
import { settled } from './support/settled.ts'

/** `DEV_ENTRA` of infra/dev/fake-apps.ts. */
const BOT = { appId: '', tenant: '', secret: '' }
const REASON = 'Reason, for the record'
const main = (page: Page) => page.getByRole('main')
const box = (page: Page, name = 'Microsoft Teams') => main(page).getByRole('region', { name, exact: true })
const rows = (page: Page) => main(page).getByRole('region', { name: 'The channels of this area', exact: true }).getByRole('listitem')
const dialog = (page: Page) => page.getByRole('dialog')

async function open(bench: Bench, context: BrowserContext, area: string, { roles = ['administrator'], name = 'Adam Admin', path = 'channels' } = {}) {
  Object.assign(BOT, await bench.tell('teamsBot', { area }))
  await bench.signInAs(context, name, { [area]: roles })
  const page = await context.newPage()
  await page.goto(`${bench.address}/areas/${area}/${path}`)
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
  const get = async (path = 'channels/teams') => (await page.request.get(`${bench.address}/api/v1/areas/${area}/${path}`)).json()
  return { page, get }
}

async function fill(page: Page, where = box(page, 'Add Microsoft Teams'), more: { appId?: string; tenant?: string; name?: string; secret?: string | null } = {}): Promise<void> {
  await settled(page)
  const { appId, tenant, name = 'Finance agents', secret } = { ...BOT, ...more }
  await where.getByLabel('Microsoft App ID').fill(appId)
  await where.getByLabel('Tenant').fill(tenant)
  await where.getByLabel('Name of the bot').fill(name)
  if (secret !== null) await where.getByLabel('Secret of the bot, never shown again').fill(secret)
  await where.getByRole('checkbox', { name: /^Help desk/ }).check()
}

async function confirm(page: Page, press: string, reason: string | null = 'We work in Teams', now = press): Promise<void> {
  await settled(page)
  await main(page).getByRole('button', { name: press, exact: true }).click()
  if (reason !== null) await dialog(page).getByLabel(REASON).fill(reason)
  await dialog(page).getByRole('button', { name: now, exact: true }).click()
}

const says = async (bench: Bench, words: string, person = 'mia') => expect.poll(async () => (await bench.tell('teamsSays', { person })).said.join('\n'), { timeout: 15_000 }).toContain(words)
const replace = (page: Page, secret = 'Secret of the bot') => box(page).getByRole('button', { name: `Replace: ${secret}` })
const added = async (page: Page, ...more: [Parameters<typeof fill>[2]?]): Promise<void> => {
  await fill(page, undefined, ...more)
  await confirm(page, 'Add it')
  await expect(saidIn(box(page))).toContainText('Microsoft Teams is added.')
}

test('an administrator adds Microsoft Teams, and the bot works at once', async ({ context, bench }) => {
  const { page, get } = await open(bench, context, 'quay')
  await expect(main(page)).toContainText('This area has no channel yet.')
  await expect(main(page)).toContainText('the page says step by step what to do')
  await expectAccessible(page)
  await main(page).getByRole('link', { name: 'Add a channel' }).click()
  const choose = main(page).getByRole('region', { name: 'Which chat program do your people use?' })
  await expect(choose.getByRole('heading', { level: 2 })).toBeFocused()
  await expect(choose.getByRole('listitem')).toHaveText([/^Microsoft Teams/, /^Slack/, /^Telegram/])
  await expectAccessible(page)
  await choose.getByRole('link', { name: 'Add Microsoft Teams' }).click()
  const adds = box(page, 'Add Microsoft Teams')
  await expect(adds.getByRole('heading', { level: 2 })).toBeFocused()
  await expect(adds.getByRole('listitem').first()).toContainText('Create an “Azure Bot” in the Azure portal')
  await expect(adds).toContainText(`${bench.address}/api/v1/channels/teams/quay`)
  await expect(adds).toContainText('it leads into the network of your company')
  await expectAccessible(page)
  await added(page)
  await expect(box(page).getByRole('heading', { level: 2 })).toBeFocused()
  await expect(rows(page)).toHaveCount(1)
  await expect(rows(page)).toContainText('Works')
  await expect(rows(page)).toContainText('Help desk')
  await expect(rows(page)).toContainText('Bot “Finance agents”')
  await expect(box(page)).toContainText(/set on .+ by Adam Admin/)
  await expect(main(page).getByRole('link', { name: 'Add a channel' })).toHaveAttribute('href', /\?open=new$/)
  expect(await get()).toMatchObject({ from: 'page', isReady: true, settings: { appId: BOT.appId, name: 'Finance agents', agents: ['help.desk'] } })
  expect(await page.content()).not.toContain(BOT.secret)
  await expectAccessible(page)

  // somebody writes to the bot, and it hears them
  await bench.tell('inChatProgram', { command: 'say', input: { person: 'mia', text: 'Is INV-1 paid?' } })
  await says(bench, '/channel-link')

  // the app file is one that Teams would take
  const comes = page.waitForEvent('download')
  await box(page).getByRole('link', { name: 'Download the app file' }).click()
  const file = await comes
  expect(file.suggestedFilename()).toBe('teams-app-quay.zip')
  expect(readFileSync(await file.path()).subarray(0, 2).toString()).toBe('PK')

  // the bot does not know who asks for a test message, and the page says what to do first
  await settled(page)
  await box(page).getByRole('button', { name: 'Send a test message' }).click()
  await expect(box(page)).toContainText('The bot does not know you in Microsoft Teams yet.')

  // when only one is left, nobody is asked which one
  const { token } = await bench.tell('telegramBot')
  const telegram = await page.request.put(`${bench.address}/api/v1/areas/quay/channels/telegram`, { headers: { origin: new URL(bench.address).origin }, data: { settings: { agents: ['help.desk'] }, secrets: { botToken: token }, replaces: null, reason: 'For a test' } })
  expect(telegram.status()).toBe(200)
  await page.reload()
  await expect(main(page).getByRole('link', { name: 'Add a channel' })).toHaveAttribute('href', /\?open=slack$/)
})

test('what cannot be right stands at its field, with the keyboard alone, and nothing is lost', async ({ context, bench }) => {
  const { page, get } = await open(bench, context, 'causeway', { path: 'channels?open=teams' })
  const adds = box(page, 'Add Microsoft Teams')
  const add = adds.getByRole('button', { name: 'Add it' })
  await settled(page)
  await add.focus()
  await page.keyboard.press('Enter')
  await expect(dialog(page)).toHaveCount(0)
  await expect(adds.getByLabel('Microsoft App ID')).toBeFocused()
  await expect(adds).toContainText('Choose at least one agent, or let people answer approvals or questions here.')
  await expectAccessible(page)
  await page.keyboard.type('my-bot')
  await adds.getByLabel('Tenant').fill('https://acme.onmicrosoft.com/')
  await adds.getByLabel('Name of the bot').fill('x'.repeat(40))
  await expect(adds.getByLabel('Name of the bot')).toHaveValue('x'.repeat(30))
  await adds.getByText('Whose app it is, and its colour').click()
  await adds.getByLabel('Colour of the picture').fill('teal')
  await add.press('Enter')
  await expect(adds).toContainText('This is no App ID.')
  await expect(adds).toContainText('This is no tenant.')
  await expect(adds).toContainText('Write a colour as #')
  await adds.getByLabel('Colour of the picture').fill('#aa3300')
  await expect(adds).not.toContainText('Write a colour as #')

  // the Runtime looks at what the page cannot know: a certificate without its key
  await fill(page, adds, { name: '<b>Jörg</b> 🐝' })
  await adds.getByRole('button', { name: 'Give it: Certificate of the bot' }).click()
  const certificate = adds.getByLabel('Certificate of the bot, never shown again')
  await expect(certificate).toBeFocused()
  await certificate.fill('-----BEGIN CERTIFICATE-----\nAAAA\n-----END CERTIFICATE-----')
  await confirm(page, 'Add it')
  await expect(dialog(page).getByRole('alert')).toContainText('Certificate of the bot: ')
  await expectAccessible(page)
  await dialog(page).getByRole('button', { name: 'Go back' }).click()
  await expect(certificate).toHaveAttribute('aria-invalid', 'true')
  await expect(adds.getByLabel('Name of the bot')).toHaveValue('<b>Jörg</b> 🐝')
  await expect(adds.getByLabel('Secret of the bot, never shown again')).toHaveValue(BOT.secret)
  expect((await get()).from).toBeNull()

  // what was typed stays while they look at another page. The secret does not
  await page.getByRole('navigation', { name: 'Pages' }).getByRole('link', { name: 'Overview' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Causeway' })).toBeVisible()
  await page.goBack()
  await expect(adds.getByLabel('Name of the bot')).toHaveValue('<b>Jörg</b> 🐝')
  await expect(adds.getByLabel('Secret of the bot, never shown again')).toHaveValue('')
  await adds.getByRole('button', { name: 'Throw the change away' }).click()
  await expect(adds.getByLabel('Name of the bot')).toHaveValue('')

  // without a secret it is added all the same, and says what is missing
  await fill(page, adds, { name: '<b>Jörg</b> 🐝', secret: null })
  await settled(page)
  await add.press('Enter')
  await expect(dialog(page)).toContainText('Without a secret the bot cannot sign in yet.')
  await page.keyboard.press('Escape')
  await expect(add).toBeFocused()
  await confirm(page, 'Add it')
  await expect(rows(page)).toContainText('The secret of the bot is missing')
  await expect(box(page)).toContainText('The bot cannot sign in: its secret is missing.')
  await expectAccessible(page)
  await box(page).getByLabel('Secret of the bot, never shown again').fill(BOT.secret)
  await confirm(page, 'Keep the new secret', null, 'Keep it')
  await expect(rows(page)).toContainText('Works')
  await expect(rows(page)).toContainText('Bot “<b>Jörg</b> 🐝”')
  await expect(box(page)).not.toContainText('its secret is missing')
})

test('a wrong secret, a better one, another bot, and none at all', async ({ context, bench }) => {
  const { page, get } = await open(bench, context, 'viaduct', { path: 'channels?open=teams' })
  await added(page, { secret: 'not-the-secret' })
  await expect(rows(page)).toContainText('The login of the bot is refused')
  await box(page).getByRole('button', { name: 'Close' }).click()
  await expect(box(page)).toHaveCount(0)
  await expectAccessible(page)
  await rows(page).getByRole('link', { name: 'New secret for Microsoft Teams' }).click()
  const secret = box(page).getByLabel('Secret of the bot, never shown again')
  await expect(secret).toBeVisible()
  await settled(page)
  await secret.fill(BOT.secret)
  await confirm(page, 'Keep the new secret', null, 'Keep it')
  await expect(saidIn(box(page))).toContainText('The new secret is kept.')
  await expect(rows(page)).toContainText('Works')
  expect((await get()).change).toBe(1)

  // one press leaves the one that is there
  await settled(page)
  await replace(page).click()
  await expect(secret).toBeFocused()
  await box(page).getByRole('button', { name: 'Keep the one that is there' }).click()
  await expect(replace(page)).toBeVisible()

  // another name keeps the secret, another bot does not
  await box(page).getByLabel('Name of the bot').fill('Viaduct agents')
  await box(page).getByRole('switch', { name: 'Answer in channels, not only in chats' }).check()
  await expect(box(page)).toContainText('You have changed something here. It is not saved yet.')
  await confirm(page, 'Save', 'A better name', 'Save now')
  await expect(saidIn(box(page))).toContainText('The settings of Microsoft Teams are saved')
  expect(await get()).toMatchObject({ change: 2, isReady: true, settings: { name: 'Viaduct agents', inChannels: true } })
  await settled(page)
  await box(page).getByLabel('Microsoft App ID').fill('12345678-1234-1234-1234-123456789abc')
  await expect(replace(page)).toHaveCount(0)
  await main(page).getByRole('button', { name: 'Save', exact: true }).click()
  await expect(dialog(page)).toContainText('It is another bot now, so the secrets of the one before are deleted.')
  await dialog(page).getByLabel(REASON).fill('Another one')
  await dialog(page).getByRole('button', { name: 'Save now' }).click()
  await expect(rows(page)).toContainText('The secret of the bot is missing')
  expect(await get()).toMatchObject({ isReady: false, secrets: [{ state: 'missing' }, { state: 'missing' }] })
  await bench.tell('inChatProgram', { command: 'say', input: { person: 'victor', text: 'Hello?' } })
  expect((await bench.tell('teamsSays', { person: 'victor' })).said).toEqual([])

  await settled(page)
  await box(page).getByRole('button', { name: 'Remove' }).click()
  await expect(dialog(page)).toContainText('The secrets of the bot are deleted.')
  await expectAccessible(page)
  await dialog(page).getByLabel(REASON).fill('Nobody needs it')
  await dialog(page).getByRole('button', { name: 'Remove it now' }).click()
  await expect(saidIn(main(page))).toContainText('Microsoft Teams is removed. Nobody gets an answer there any more.')
  await expect(main(page)).toContainText('This area has no channel yet.')
  await expect(box(page, 'Add Microsoft Teams')).toBeVisible()
})

test('two administrators at the same moment: nobody writes over the other without knowing it', async ({ context, browser, bench }) => {
  const { page, get } = await open(bench, context, 'footbridge', { path: 'channels?open=teams' })
  const second = await browser.newContext()
  const max = await open(bench, second, 'footbridge', { name: 'Max Meier', path: 'channels?open=teams' })
  await fill(max.page, undefined, { name: 'Of Max' })
  await added(page)
  await confirm(max.page, 'Add it', 'Me too')
  await expect(dialog(max.page).getByRole('alert')).toBeVisible()
  await expect(dialog(max.page)).toContainText('Adam Admin has changed these settings in the meantime')
  expect((await get()).settings.name).toBe('Finance agents')
  await dialog(max.page).getByRole('button', { name: 'Go back' }).click()
  await expectAccessible(max.page)
  await main(max.page).getByRole('button', { name: 'Show what holds now' }).click()
  await expect(box(max.page).getByLabel('Name of the bot')).toHaveValue('Finance agents')

  await box(max.page).getByLabel('Name of the bot').fill('Of Max')
  await confirm(max.page, 'Save', 'A better name', 'Save now')
  await expect(saidIn(box(max.page))).toContainText('are saved')
  expect((await get()).settings.name).toBe('Of Max')
  await second.close()
})

test('who sees what: an auditor reads, an operator sends a test message, others and other areas find nothing', async ({ context, bench }) => {
  const { page: made } = await open(bench, context, 'aqueduct', { path: 'channels?open=teams' })
  await added(made)
  const route = `${bench.address}/api/v1/areas/aqueduct/channels/teams`
  const origin = new URL(bench.address).origin
  const saves = async () => (await made.request.put(route, { headers: { origin }, data: { settings: { appId: BOT.appId, tenant: BOT.tenant, name: 'x', agents: ['help.desk'] }, secrets: {}, replaces: 1, reason: 'x' } })).status()

  const { page } = await open(bench, context, 'aqueduct', { name: 'Ada Auditor', roles: ['auditor'] })
  await rows(page).getByRole('link', { name: 'Settings of Microsoft Teams' }).click()
  await expect(box(page)).toContainText('An administrator of the area changes this.')
  await expect(box(page).getByLabel('Microsoft App ID')).toHaveValue(BOT.appId)
  await expect(box(page).getByLabel('Microsoft App ID')).toHaveAttribute('readonly', '')
  await expect(box(page)).toContainText(/set on .+ by Adam Admin/)
  for (const name of ['Save', 'Remove', 'Send a test message', 'Replace: Secret of the bot']) await expect(box(page).getByRole('button', { name, exact: true })).toHaveCount(0)
  await expect(main(page).getByRole('link', { name: 'Add a channel' })).toHaveCount(0)
  await expectAccessible(page)
  expect(await saves()).toBe(403)

  const { page: operator } = await open(bench, context, 'aqueduct', { name: 'Otto Operator', roles: ['operator'], path: 'channels?open=teams' })
  await expect(rows(operator).getByRole('button', { name: 'Send a test message in Microsoft Teams' })).toBeVisible()
  await expect(rows(operator).getByRole('link')).toHaveCount(0)
  await expect(box(operator)).toHaveCount(0)
  expect([(await made.request.get(route)).status(), await saves()]).toEqual([403, 403])
  await bench.signInAs(context, 'Grace Other', { finance: ['administrator'] })
  expect([(await made.request.get(route)).status(), await saves()]).toEqual([404, 404])
})

test('what the settings file sets up is shown and not changed, and where no page may change anything it says who can', async ({ context, bench }) => {
  await bench.asWritten('jetty', 'isthmus')
  const { page } = await open(bench, context, 'jetty')
  await expect(rows(page)).toContainText('Works')
  await expect(rows(page)).toContainText('Bot “Agents of the jetty”')
  await rows(page).getByRole('link', { name: 'Settings of Microsoft Teams' }).click()
  await expect(box(page)).toContainText('It stands in the settings file of the Runtime.')
  await expect(box(page)).toContainText('The settings file says where it lies.')
  await expect(box(page)).not.toContainText('TEAMS_BOT')
  for (const name of ['Save', 'Remove']) await expect(box(page).getByRole('button', { name, exact: true })).toHaveCount(0)
  await expect(box(page)).toContainText('Refunds')
  await expect(box(page).getByRole('checkbox')).toHaveCount(0)
  await expect(box(page).getByRole('link', { name: 'Download the app file' })).toBeVisible()
  await expectAccessible(page)

  const { page: none } = await open(bench, context, 'isthmus')
  await expect(main(none)).toContainText('This area has no channel yet.')
  await expect(main(none)).toContainText('Pages may not change settings in this area. An administrator turns the part “Changing settings” on, on the page “New parts”. Or whoever looks after the Runtime adds a channel in its settings.')
  await expect(main(none).getByRole('link', { name: 'New parts', exact: true })).toBeVisible()
  await expect(main(none).getByRole('link', { name: 'Add a channel' })).toHaveCount(0)
  await none.goto(`${bench.address}/areas/isthmus/channels?open=teams`)
  await expect(box(none, 'Add Microsoft Teams')).toContainText('Pages may not change settings in this area.')
  await expect(main(none).getByRole('button', { name: 'Add it' })).toHaveCount(0)
  for (const unknown of ['pigeons', '__proto__', '%3Cimg%20src=x%3E']) {
    await none.goto(`${bench.address}/areas/isthmus/channels?open=${unknown}`)
    await expect(main(none).getByRole('alert')).toBeVisible()
    await expect(none.getByRole('heading', { level: 1, name: 'Channels' })).toBeVisible()
  }
})

test('dark, in German, on a phone and at the largest zoom; with 1,000 agents the box is there within a second', { tag: '@speed' }, async ({ context, bench }) => {
  const { page } = await open(bench, context, 'gangway', { path: 'channels?open=teams' })
  await added(page)
  await page.getByLabel('Language').selectOption('de')
  await expect(page.getByRole('heading', { level: 1, name: 'Kanäle' })).toBeVisible()
  const words = await main(page).innerText()
  expect(words).not.toMatch(/channels\.|Secret of the bot|Answer in channels/)
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme })
    for (const width of [1280, 390, 320]) {
      await page.setViewportSize({ width, height: 700 })
      await fits(page)
      await expectAccessible(page)
    }
  }
  await page.setViewportSize({ width: 1280, height: 900 })
  await page.emulateMedia({ colorScheme: 'light' })
  await page.getByLabel(/Sprache|Language/).selectOption('en')
  // put in by the page itself: with `route`, Safari's engine now and then ends with an error of its own when a page is left while its files still come
  await page.addInitScript(() => {
    const plain = globalThis.fetch
    const fetch = async (url: string, init?: RequestInit): Promise<Response> => {
      const answer = await plain(url, init)
      if (!url.endsWith('/channels/teams') || !answer.ok) return answer
      return Response.json({ ...(await answer.json()), agents: Array.from({ length: 1000 }, (_, n) => ({ id: `crowd.agent-${n}`, title: `Agent ${n} of many` })) })
    }
    Object.assign(globalThis, { fetch })
  })
  const took: number[] = []
  for (let time = 0; time < 20; time++) {
    await page.goto(`${bench.address}/areas/gangway/overview`)
    await expect(page.getByRole('heading', { level: 1, name: 'Gangway' })).toBeVisible()
    await page.goto(`${bench.address}/areas/gangway/channels?open=teams`, { waitUntil: 'commit' })
    // asked in the page with each frame: `expect` looks again only after half a second
    took.push(await (await page.waitForFunction(() => [...document.querySelectorAll('main label')].some((one) => one.textContent.includes('of many') && one.checkVisibility()) && performance.now(), null, { polling: 'raf' })).jsonValue() as number)
    await expect(box(page).getByRole('checkbox').first()).toBeVisible()
  }
  const p95 = took.sort((a, b) => a - b)[18]!
  console.log(`the box with 1,000 agents: ${p95} ms (p95 of ${took.length})`)
  expect(p95).toBeLessThan(1000)
  await box(page).getByLabel('Search for an agent').fill('agent 99')
  await expect(box(page).getByRole('checkbox', { name: /^Agent 99 / })).toBeVisible()
  await expect(box(page).getByRole('checkbox', { name: /^Agent 100 / })).toHaveCount(0)
  await box(page).getByLabel('Search for an agent').fill('zzz')
  await expect(box(page)).toContainText('No agent has these letters in its name.')
})
