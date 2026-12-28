/** The settings of Slack (CHN-3, #1991): the page makes the app with everything filled in, takes its secrets, and the bot works in the made-up Slack at once. */
import { readFileSync } from 'node:fs'
import type { BrowserContext, Page } from '@playwright/test'
import { expectAccessible } from './support/axe.ts'
import { type Bench, expect, test } from './support/bench.ts'
import { saidIn } from './support/said.ts'
import { settled } from './support/settled.ts'

const REASON = 'Reason, for the record'
const main = (page: Page) => page.getByRole('main')
const box = (page: Page, name = 'Slack') => main(page).getByRole('region', { name, exact: true })
const rows = (page: Page) => main(page).getByRole('region', { name: 'The channels of this area', exact: true }).getByRole('listitem')
const dialog = (page: Page) => page.getByRole('dialog')
const fits = async (page: Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)

async function open(bench: Bench, context: BrowserContext, area: string, { roles = ['administrator'], path = 'channels?open=slack', overSocket = false } = {}) {
  const app = await bench.tell('slackApp', { area, overSocket })
  await bench.signInAs(context, 'Adam Admin', { [area]: roles })
  const page = await context.newPage()
  await page.goto(`${bench.address}/areas/${area}/${path}`)
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
  const get = async () => (await page.request.get(`${bench.address}/api/v1/areas/${area}/channels/slack`)).json()
  return { page, get, app: app as Record<'botToken' | 'signingSecret' | 'appToken', string> }
}
async function confirm(page: Page, press: string, reason: string | null = 'We work in Slack', now = press): Promise<void> {
  await settled(page)
  await main(page).getByRole('button', { name: press, exact: true }).click()
  if (reason !== null) await dialog(page).getByLabel(REASON).fill(reason)
  await dialog(page).getByRole('button', { name: now, exact: true }).click()
}
async function add(page: Page): Promise<void> {
  const adds = box(page, 'Add Slack')
  await settled(page)
  await adds.getByLabel('Name of the bot').fill('Finance agents')
  await adds.getByRole('checkbox', { name: /^Help desk/ }).check()
  await confirm(page, 'Add it')
  await expect(saidIn(box(page))).toContainText('Slack is added.')
}
const says = async (bench: Bench, words: string, person = 'mia') => expect.poll(async () => (await bench.tell('slackSays', { person })).said.join('\n'), { timeout: 15_000 }).toContain(words)
const appOf = async (page: Page): Promise<any> => JSON.parse(new URL((await box(page).getByRole('link', { name: 'Make the app in Slack' }).getAttribute('href'))!).searchParams.get('manifest_json')!)

test('an administrator adds Slack: the page makes the app with everything in it, takes its secrets, and the bot works at once', async ({ context, bench }) => {
  const { page, get, app } = await open(bench, context, 'slipway', { path: 'channels' })
  await main(page).getByRole('link', { name: 'Add a channel' }).click()
  await main(page).getByRole('link', { name: 'Add Slack' }).click()
  const adds = box(page, 'Add Slack')
  await expect(adds.getByRole('heading', { level: 2 })).toBeFocused()
  await expect(adds.getByRole('listitem').first()).toContainText('Fill in what stands below, and add the channel. The secrets come later.')
  // most people ask there where others read too
  await expect(adds.getByRole('switch', { name: 'Answer in channels, not only in chats' })).toBeChecked()
  await adds.getByText('What the app may do in Slack').click()
  await expect(adds.getByRole('definition')).toHaveCount(10)
  for (const why of await adds.getByRole('definition').allInnerTexts()) expect(why).toMatch(/^[a-z].{8,}$/)
  await expect(adds.getByRole('link', { name: 'Make the app in Slack' })).toHaveCount(0)
  await expectAccessible(page)
  await adds.getByLabel('Name of the bot').fill('Finance agents')
  await adds.getByRole('checkbox', { name: /^Help desk/ }).check()
  await settled(page)
  await adds.getByRole('button', { name: 'Add it' }).click()
  await expect(dialog(page)).toContainText('Slack gives the secrets only to an app that exists.')
  await dialog(page).getByLabel(REASON).fill('We work in Slack')
  await dialog(page).getByRole('button', { name: 'Add it' }).click()
  await expect(saidIn(box(page))).toContainText('Slack is added.')
  await expect(rows(page)).toContainText('The secret of the bot is missing')

  // the steps stay until the secrets are there, and the way to Slack carries everything that the app needs
  await expect(box(page).getByRole('listitem').nth(1)).toContainText('Press “Make the app in Slack” then.')
  const link = box(page).getByRole('link', { name: 'Make the app in Slack' })
  await expect(link).toHaveAttribute('target', '_blank')
  expect(new URL((await link.getAttribute('href'))!).origin).toBe('https://api.slack.com')
  const url = `${bench.address}/api/v1/channels/slack/slipway`
  expect(await appOf(page)).toMatchObject({ display_information: { name: 'Finance agents' }, features: { slash_commands: [{ command: '/agents', url }] }, settings: { event_subscriptions: { request_url: url } } })
  const comes = page.waitForEvent('download')
  await box(page).getByRole('link', { name: 'Download the app file' }).click()
  const file = await comes
  expect(file.suggestedFilename()).toBe('slack-app.json')
  expect(JSON.parse(readFileSync(await file.path(), 'utf8'))).toEqual(await appOf(page))
  await expectAccessible(page)

  // whoever takes the wrong one of the secrets hears which one it is
  const [token, signing] = [box(page).getByLabel('Token of the bot, never shown again'), box(page).getByLabel('Signing secret, never shown again')]
  await expect(box(page).getByLabel('App-level token')).toHaveCount(0)
  await token.fill(app.appToken)
  await signing.fill(app.signingSecret)
  await confirm(page, 'Keep the new secret', null, 'Keep it')
  await expect(dialog(page).getByRole('alert')).toContainText('Bot User OAuth Token')
  await dialog(page).getByRole('button', { name: 'Go back' }).click()
  await expect(token).toHaveAttribute('aria-invalid', 'true')
  await token.fill(app.botToken)
  await confirm(page, 'Keep the new secret', null, 'Keep it')
  await expect(rows(page)).toContainText('Works')
  await expect(rows(page)).toContainText('Bot “Nexgile Agents”, Fabrikam')
  await expect(box(page).getByText(/set on .+ by Adam Admin/)).toHaveCount(2)
  await expect(box(page)).not.toContainText('Press “Make the app in Slack” then.')
  expect(await get()).toMatchObject({ from: 'page', isReady: true, settings: { name: 'Finance agents', agents: ['help.desk'], inChannels: true } })
  for (const secret of [app.botToken, app.signingSecret, app.appToken]) expect(await page.content()).not.toContain(secret)
  await expectAccessible(page)

  await bench.tell('inChatProgram', { app: 'slack', command: 'say', input: { person: 'mia', text: 'Is INV-1 paid?' } })
  await says(bench, '/channel-link')
  await settled(page)
  await box(page).getByRole('button', { name: 'Send a test message' }).click()
  await expect(box(page)).toContainText('The bot does not know you in Slack yet.')
})

test('for a Runtime that Slack cannot reach, the Runtime opens the line: no address, another secret, and the same answers', async ({ context, bench }) => {
  const { page, get, app } = await open(bench, context, 'boathouse', { overSocket: true })
  const adds = box(page, 'Add Slack')
  await expect(adds).toContainText('Let the Runtime open the line to Slack itself')
  await settled(page)
  await adds.getByRole('switch', { name: 'The Runtime opens the line to Slack' }).check()
  await expect(adds).not.toContainText('/api/v1/channels/slack/boathouse')
  await expect(adds).not.toContainText('it leads into the network of your company')
  await expect(adds).not.toContainText('Signing secret')
  await expect(adds.getByRole('button', { name: 'Give it: App-level token' })).toBeVisible()
  await expectAccessible(page)
  await add(page)
  expect(await appOf(page)).toMatchObject({ settings: { socket_mode_enabled: true } })
  expect(JSON.stringify(await appOf(page))).not.toContain('/api/v1/')
  await box(page).getByLabel('Token of the bot, never shown again').fill(app.botToken)
  await box(page).getByLabel('App-level token, never shown again').fill(app.appToken)
  await confirm(page, 'Keep the new secret', null, 'Keep it')
  await expect(rows(page)).toContainText('Works')
  expect(await get()).toMatchObject({ isReady: true, settings: { overSocket: true } })
  await bench.tell('inChatProgram', { app: 'slack', command: 'say', input: { person: 'mia', text: 'Is INV-1 paid?' } })
  await says(bench, '/channel-link')

  // back to events over the address: the signing secret is missing then, and the page says so before it is saved
  await settled(page)
  await box(page).getByRole('switch', { name: 'The Runtime opens the line to Slack' }).uncheck()
  await expect(box(page)).toContainText('/api/v1/channels/slack/boathouse')
  await expect(box(page).getByLabel('Signing secret, never shown again')).toBeVisible()
  // the one that is kept and not needed any more stays in sight
  await expect(box(page).getByRole('button', { name: 'Replace: App-level token' })).toBeVisible()
  await confirm(page, 'Save', 'Slack reaches us now', 'Save now')
  await expect(rows(page)).toContainText('The secret of the bot is missing')
  await expect(box(page)).toContainText('The bot cannot sign in: its secret is missing.')
  await expectAccessible(page)
})

test('what cannot be right stands at its field; several shared channels are a list; what somebody typed for the other way is not sent', async ({ context, bench }) => {
  const { page, get, app } = await open(bench, context, 'drawbridge')
  const adds = box(page, 'Add Slack')
  await settled(page)
  await adds.getByText('Its command, its colour, and channels shared with other companies').click()
  await expect(adds.getByLabel('Command')).toHaveValue('')
  await adds.getByLabel('Command').fill('agents')
  await adds.getByLabel('Shared channels in which the agents may answer').fill('#general')
  await adds.getByRole('button', { name: 'Add it' }).press('Enter')
  await expect(dialog(page)).toHaveCount(0)
  await expect(adds.getByLabel('Name of the bot')).toBeFocused()
  await expect(adds).toContainText('Write a slash and then letters')
  await expect(adds).toContainText('These are no numbers of channels.')
  await expectAccessible(page)
  await adds.getByLabel('Command').fill('/Finance')
  await adds.getByLabel('Shared channels in which the agents may answer').fill('C0123456789, C0ABCDEF123\u0020 G0ABCDEF123,C0123456789')
  await adds.getByRole('button', { name: 'Give it: Signing secret' }).click()
  await adds.getByLabel('Signing secret, never shown again').fill('not one at all')
  await adds.getByRole('switch', { name: 'The Runtime opens the line to Slack' }).check()
  await add(page)
  expect((await get()).settings).toMatchObject({ command: '/finance', shared: ['C0123456789', 'C0ABCDEF123', 'G0ABCDEF123'], overSocket: true })
  await expect(box(page).getByLabel('Shared channels in which the agents may answer')).toHaveValue('C0123456789, C0ABCDEF123, G0ABCDEF123')
  await expect(box(page)).not.toContainText('It is not saved yet')

  // the app is made with what is saved, and not with what stands in the fields
  await settled(page)
  await box(page).getByLabel('Name of the bot').fill('Others')
  await expect(box(page)).toContainText('The app gets the settings as they were saved last.')
  expect((await appOf(page)).display_information.name).toBe('Finance agents')
  await box(page).getByRole('button', { name: 'Throw the change away' }).click()

  // Slack takes back the token: the table and the box say it
  await box(page).getByLabel('Token of the bot, never shown again').fill(app.botToken.replace(/.$/, 'x'))
  await box(page).getByLabel('App-level token, never shown again').fill(app.appToken)
  await confirm(page, 'Keep the new secret', null, 'Keep it')
  await expect(rows(page)).toContainText('The login of the bot is refused')
  await confirm(page, 'Remove', 'We do without it', 'Remove it now')
  await expect(rows(page)).toHaveCount(0)
  expect(await get()).toMatchObject({ from: null, appLink: null })
})

test('an auditor sees the rights and the steps and changes nothing; in German, dark, on a phone and at the largest zoom', async ({ context, bench, browser }) => {
  const { page } = await open(bench, context, 'marina')
  await add(page)
  const other = await browser.newContext()
  const { page: audits } = await open(bench, other, 'marina', { roles: ['auditor'] })
  await expect(box(audits)).toContainText('Token of the bot')
  await expect(box(audits).getByRole('button', { name: 'Keep the new secret' })).toHaveCount(0)
  await expect(box(audits).getByRole('textbox', { name: 'Name of the bot' })).not.toBeEditable()
  await expectAccessible(audits)
  await other.close()

  await page.getByLabel('Language').selectOption('de')
  await expect(page.getByRole('heading', { level: 1, name: 'Kanäle' })).toBeVisible()
  await box(page).getByText('Was die App in Slack darf').click()
  await box(page).getByText('Befehl, Farbe und mit anderen Firmen geteilte Kanäle').click()
  expect(await main(page).innerText()).not.toMatch(/channels\.slack|Secret of the bot|Answer in channels|hears|Make the app/)
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme })
    for (const width of [1280, 390, 320]) {
      await page.setViewportSize({ width, height: 700 })
      await fits(page)
      await expectAccessible(page)
    }
  }
})

test('a conversation from a thread shows what the agent has read of the others, folded and as plain text', async ({ context, bench }) => {
  const area = 'talk-seven'
  await bench.tell('helpDesk', { area })
  const { id } = await bench.signInAs(context, 'Mia', { [area]: ['employee'] })
  const before = [{ by: 'Adam <b>Admin</b>', at: '2026-12-28T08:00:00.000Z', text: 'The lamp came broken. <img src=x onerror=alert(1)>' }, { by: 'Victor', at: '2026-12-28T08:01:00.000Z', text: `Second line\nand ${'a very long word'.replaceAll(' ', '').repeat(30)}` }]
  const { conversation } = await bench.tell('askedInThread', { area, person: id, text: 'When are you open?', before })
  const page = await context.newPage()
  await page.goto(`${bench.address}/areas/${area}/conversations/${conversation}`)
  const said = page.getByRole('article', { name: /^You/ })
  await expect(said).toContainText('When are you open?')
  await expect(said.getByText('The lamp came broken.')).toBeHidden()
  await said.getByText('The agent has read 2 messages of others before this one').click()
  await expect(said.getByText('The lamp came broken. <img src=x onerror=alert(1)>')).toBeVisible()
  await expect(said).toContainText('Adam <b>Admin</b>')
  await expect(page.getByText('We are open until six.')).toBeVisible()
  await expectAccessible(page)
  await page.setViewportSize({ width: 320, height: 700 })
  await fits(page)
})
