/** The settings of Telegram (CHN-4, #1992): nothing goes there before an administrator has agreed that texts go through another company, and the record keeps who did. */
import type { BrowserContext, Page } from '@playwright/test'
import { expectAccessible } from './support/axe.ts'
import { type Bench, expect, test } from './support/bench.ts'
import { saidIn } from './support/said.ts'
import { settled } from './support/settled.ts'

const REASON = 'Reason, for the record'
const main = (page: Page) => page.getByRole('main')
const box = (page: Page, name = 'Telegram') => main(page).getByRole('region', { name, exact: true })
const rows = (page: Page) => main(page).getByRole('region', { name: /^(?:The channels of this area|Die Kanäle dieses Bereichs)$/ }).getByRole('listitem')
const dialog = (page: Page) => page.getByRole('dialog')
const fits = async (page: Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)

async function open(bench: Bench, context: BrowserContext, area: string, { roles = ['administrator'], path = 'channels?open=telegram', name = 'Adam Admin' } = {}) {
  await bench.signInAs(context, name, { [area]: roles })
  const page = await context.newPage()
  await page.goto(`${bench.address}/areas/${area}/${path}`)
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
  const get = async () => (await page.request.get(`${bench.address}/api/v1/areas/${area}/channels/telegram`)).json()
  return { page, get }
}
async function confirm(page: Page, press: string, now: string, reason = 'Our drivers have no company computer'): Promise<void> {
  await settled(page)
  await main(page).getByRole('button', { name: press, exact: true }).click()
  await dialog(page).getByLabel(REASON).fill(reason)
  await dialog(page).getByRole('button', { name: now, exact: true }).click()
}
const agree = 'I agree that texts go through Telegram'

test('an administrator adds Telegram, and only with the yes. The bot tells Telegram its address itself, and answers', async ({ context, bench }) => {
  const { token } = await bench.tell('telegramBot')
  const { page, get } = await open(bench, context, 'lightship', { path: 'channels' })
  await main(page).getByRole('link', { name: 'Add a channel' }).click()
  await main(page).getByRole('link', { name: 'Add Telegram' }).click()
  const adds = box(page, 'Add Telegram')
  await expect(adds.getByRole('heading', { level: 2 })).toBeFocused()
  await expect(adds.getByRole('listitem').first()).toContainText('Write to @BotFather in Telegram')
  await expect(adds).toContainText(`${bench.address}/api/v1/channels/telegram/lightship`)
  await expect(adds).toContainText('What people write to the bot, the files that they send and every answer go through the company behind Telegram')
  // nobody answers an approval there, and there are no channels
  await expect(adds).not.toContainText('Answer in channels')
  await expect(adds).not.toContainText('Approvals')
  await expectAccessible(page)

  await settled(page)
  await adds.getByLabel('Token of the bot, never shown again').fill(token)
  await adds.getByRole('button', { name: 'Add it' }).click()
  await expect(dialog(page)).toHaveCount(0)
  await expect(adds).toContainText('Choose at least one agent, or let the bot say when something waits.')
  await expect(adds).toContainText('Without this, Telegram cannot be added.')
  await expectAccessible(page)
  await adds.getByRole('checkbox', { name: /^Help desk/ }).check()
  await adds.getByRole('button', { name: 'Add it' }).press('Enter')
  await expect(dialog(page)).toHaveCount(0)
  await expect(adds.getByRole('switch', { name: agree })).toBeFocused()
  await adds.getByRole('switch', { name: agree }).press('Space')
  await expect(adds).not.toContainText('Without this, Telegram cannot be added.')
  await confirm(page, 'Add it', 'Add it')
  await expect(saidIn(box(page))).toContainText('Telegram is added.')
  await expect(rows(page)).toContainText('Works')
  await expect(rows(page)).toContainText('Bot “Nexgile Agents”, @nexgile_agents_bot')
  await expect(box(page)).toContainText(/Adam Admin agreed to this on .+\d{4}/)
  expect(await get()).toMatchObject({ from: 'page', isReady: true, settings: { agents: ['help.desk'] }, agreement: { by: { name: 'Adam Admin' } } })
  expect((await bench.tell('telegramSendsTo')).url).toBe(`${bench.address}/api/v1/channels/telegram/lightship`)
  expect(await page.content()).not.toContain(token)
  await expectAccessible(page)

  await bench.tell('inChatProgram', { app: 'telegram', command: 'say', input: { person: 'mia', text: 'Is INV-1 paid?' } })
  await expect.poll(async () => (await bench.tell('there', { chat: 'telegram', person: 'mia' })).shown.map(({ words }: { words: string }) => words).join('\n'), { timeout: 15_000 }).toContain('Sign in once with your company account')

  // taken back, the bot goes. The settings stay, and another administrator can agree again
  await confirm(page, 'Take back the agreement', 'Take it back', 'Our lawyers say no')
  await expect(saidIn(box(page))).toContainText('The agreement to Telegram is taken back.')
  await expect(rows(page)).toContainText('Nobody has agreed to it yet')
  await expect(box(page).getByRole('button', { name: 'Send a test message' })).toHaveCount(0)
  await expect(box(page).getByRole('checkbox', { name: /^Help desk/ })).toBeChecked()
  expect((await bench.tell('telegramSendsTo')).url).toBe('')
  await expectAccessible(page)
  await confirm(page, 'Agree to Telegram', 'Agree')
  await expect(rows(page)).toContainText('Works')
})

test('the bot can say when something waits, without any agent', async ({ context, bench }) => {
  const { token } = await bench.tell('telegramBot')
  const { page, get } = await open(bench, context, 'pontoon')
  const adds = box(page, 'Add Telegram')
  await settled(page)
  await adds.getByLabel('Token of the bot, never shown again').fill('nexgile_agents_bot')
  await adds.getByRole('switch', { name: 'Say when something waits' }).check()
  await adds.getByRole('switch', { name: agree }).check()
  await confirm(page, 'Add it', 'Add it')
  await expect(dialog(page).getByRole('alert')).toContainText('BotFather shows it as a number')
  await dialog(page).getByRole('button', { name: 'Go back' }).click()
  // what was typed and said is still there
  await expect(adds.getByRole('switch', { name: agree })).toBeChecked()
  await adds.getByLabel('Token of the bot, never shown again').fill(token)
  await confirm(page, 'Add it', 'Add it')
  await expect(rows(page)).toContainText('Works')
  expect((await get()).settings).toEqual({ agents: [], tellsWhatWaits: true })
})

test('an auditor sees who agreed and changes nothing. In German, dark, on a phone and at the largest zoom', async ({ context, bench, browser }) => {
  const { token } = await bench.tell('telegramBot')
  const { page } = await open(bench, context, 'seawall')
  // set up over the API without the yes: the page says that the bot does nothing
  const answer = await context.request.put(`${bench.address}/api/v1/areas/seawall/channels/telegram`, { headers: { origin: new URL(bench.address).origin }, data: { settings: { agents: ['help.desk'] }, secrets: { botToken: token }, replaces: null, reason: 'By a script' } })
  expect(answer.status()).toBe(200)
  await page.reload()
  await expect(box(page)).toContainText('Nobody has agreed to Telegram yet, so the bot does nothing')
  await expectAccessible(page)
  const other = await browser.newContext()
  const { page: audits } = await open(bench, other, 'seawall', { roles: ['auditor'], name: 'Olga Auditor' })
  await expect(box(audits)).toContainText('An administrator of this area has to agree first.')
  await expect(box(audits).getByRole('button', { name: 'Agree to Telegram' })).toHaveCount(0)
  await confirm(page, 'Agree to Telegram', 'Agree')
  await audits.reload()
  await expect(box(audits)).toContainText('Adam Admin agreed to this on')
  await expect(box(audits).getByRole('button', { name: 'Take back the agreement' })).toHaveCount(0)
  await expectAccessible(audits)
  await other.close()

  await page.getByLabel('Language').selectOption('de')
  await expect(page.getByRole('heading', { level: 1, name: 'Kanäle' })).toBeVisible()
  await expect(box(page)).toContainText('Adam Admin hat dem am')
  expect(await main(page).innerText()).not.toMatch(/channels\.|Token of the bot|agreed|Say when/)
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme })
    for (const width of [1440, 1280, 640, 390, 320]) {
      await page.setViewportSize({ width, height: 700 })
      await fits(page)
      await expectAccessible(page)
    }
  }
})
