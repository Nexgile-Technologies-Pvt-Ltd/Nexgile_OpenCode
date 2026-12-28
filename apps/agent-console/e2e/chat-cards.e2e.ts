/**
 * Approvals and questions that people answer in a chat program (CHN-5, #1993): the card in the made-up Slack and Teams, with the inbox of the Console
 * beside it, and the box in which an administrator says what may be answered there.
 */
import type { BrowserContext, Page } from '@playwright/test'
import { expectAccessible } from './support/axe.ts'
import { type Bench, expect, test } from './support/bench.ts'
import { saidIn } from './support/said.ts'
import { settled } from './support/settled.ts'

type Chat = 'slack' | 'teams'
interface Shown { id: string; words: string; buttons: string[] }

const REASON = 'Reason, for the record'
const [YES, NO] = ['Yes, once, with these values', 'No']
const EVERYTHING = { approvals: 'all', alsoForGood: true, questions: true }
const main = (page: Page) => page.getByRole('main')
const dialog = (page: Page) => page.getByRole('dialog')
const fits = async (page: Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)

/** Both chat programs work in this area, and people may answer this there. The page is the one of an administrator. */
async function withChats(bench: Bench, context: BrowserContext, area: string, answers: object = EVERYTHING): Promise<{ page: Page; set(channel: Chat, answers: object): Promise<void> }> {
  const teams = await bench.tell('teamsBot', { area })
  const slack = await bench.tell('slackApp', { area, beside: true })
  const settings = {
    slack: { settings: { name: 'Finance agents', agents: ['help.desk'], inChannels: true }, secrets: { botToken: slack.botToken, signingSecret: slack.signingSecret } },
    teams: { settings: { appId: teams.appId, tenant: teams.tenant, name: 'Finance agents', agents: ['help.desk'] }, secrets: { secret: teams.secret } },
  }
  await bench.signInAs(context, 'Adam Admin', { [area]: ['administrator'] })
  const page = await context.newPage()
  const at = (channel: Chat) => `${bench.address}/api/v1/areas/${area}/channels/${channel}`
  const set = async (channel: Chat, more: object): Promise<void> => {
    const { change } = await (await page.request.get(at(channel))).json()
    const answer = await page.request.put(at(channel), { headers: { origin: new URL(bench.address).origin }, data: { settings: { ...settings[channel].settings, ...more }, secrets: settings[channel].secrets, replaces: change, reason: 'We work there' } })
    expect(answer.ok(), await answer.text()).toBe(true)
  }
  await set('slack', answers)
  await set('teams', answers)
  return { page, set }
}

/** Somebody in a browser of their own, who is asked in both ways: on this page and in their chat with the bot. */
async function person(bench: Bench, context: BrowserContext, area: string, name: string, chat: Chat, key: string, roles: string[]): Promise<{ page: Page; id: string; card: ReturnType<typeof cardOf> }> {
  const { id } = await bench.signInAs(context, name, { [area]: roles })
  await bench.tell('linkedThere', { area, chat, person: key, id })
  return { page: await context.newPage(), id, card: cardOf(bench, chat, key) }
}
const cardOf = (bench: Bench, chat: Chat, key: string) => ({
  /** The newest message to them with these words. */
  async with(words: string | RegExp, buttons?: string[]): Promise<Shown> {
    let found: Shown | undefined
    await expect.poll(async () => {
      found = ((await bench.tell('there', { chat, person: key })).shown as Shown[]).findLast((one) => (typeof words === 'string' ? one.words.includes(words) : words.test(one.words)))
      return found && (buttons === undefined || JSON.stringify(found.buttons) === JSON.stringify(buttons)) ? 'there' : `not there: ${found?.words}`
    }, { timeout: 15_000 }).toBe('there')
    return found!
  },
  press: ({ id }: Shown, button: string, fields: Record<string, string> = {}) => bench.tell('pressThere', { chat, person: key, id, button, fields }),
})

test('the card in Slack, and the inbox beside it: the same values, one answer, and both say where it was given', async ({ browser, bench }) => {
  const area = 'gantry'
  const [admins, olivias, eddies] = [await browser.newContext(), await browser.newContext(), await browser.newContext()]
  const { page: admin } = await withChats(bench, admins, area)
  const olivia = await person(bench, olivias, area, 'Olivia Owner', 'slack', 'olivia', ['finance-lead', 'approver', 'auditor'])
  const eddie = await person(bench, eddies, area, 'Eddie Editor', 'teams', 'eddie', ['finance-lead', 'approver'])
  await olivia.page.goto(`${bench.address}/areas/${area}/inbox`)
  await expect(olivia.page.getByRole('heading', { level: 1 })).toBeVisible()

  const ask = (caseKey: string, value = '500.01') => bench.tell('ask', { area, role: 'finance-lead', caseKey, isOfRefund: true, input: { invoiceId: caseKey, amount: value, reason: 'late' }, amount: { value, currency: 'EUR' } })
  const first = await ask('INV-2041')
  const card = await olivia.card.with('INV-2041', [YES, NO])
  const others = await eddie.card.with('INV-2041', [YES, NO])
  // the inbox beside it hears of it too, and says the same
  const entry = main(olivia.page).getByRole('listitem').filter({ hasText: 'INV-2041' })
  const more = olivia.page.getByRole('button', { name: /^Show \d+ new entr/ })
  await expect(entry.or(more).first()).toBeVisible()
  if (await more.isVisible()) await more.click()
  await entry.getByRole('link').first().click()
  await expect(main(olivia.page).getByRole('button', { name: /^Book the refund: EUR/ })).toBeVisible()
  for (const text of ['500.01', 'INV-2041', 'This cannot be undone.']) {
    await expect(main(olivia.page)).toContainText(text)
    expect(card.words).toContain(text)
    expect(others.words).toContain(text)
  }

  // yes in Slack: the page changes by itself, and so does the card of Eddie in Teams
  await olivia.card.press(card, YES, { 'field:why': 'The parcel came three weeks late.' })
  await expect(main(olivia.page).getByText(/Olivia Owner said yes\..* · in Slack/)).toBeVisible()
  await expect(main(olivia.page)).toContainText('The parcel came three weeks late.')
  await expect(main(olivia.page).getByRole('button', { name: /^Book the refund: EUR/ })).toHaveCount(0)
  await expectAccessible(olivia.page)
  expect((await eddie.card.with(/Olivia Owner said yes at \d\d:\d\d/, [])).id).toBe(others.id)
  expect((await olivia.card.with('Olivia Owner said yes at', [])).id).toBe(card.id)

  // no in the Console: both cards say it
  const second = await ask('INV-2042', '1234.50')
  const late = await olivia.card.with('INV-2042', [YES, NO])
  await eddie.page.goto(`${bench.address}/areas/${area}/inbox/${second.id}`)
  await settled(eddie.page)
  await main(eddie.page).getByRole('button', { name: 'No, with a reason' }).click()
  await eddie.page.getByLabel('Why not?').fill('The invoice belongs to somebody else.')
  await settled(eddie.page)
  await eddie.page.getByRole('button', { name: 'Say no' }).click()
  for (const { card: there } of [olivia, eddie]) expect((await there.with(/Eddie Editor said no at \d\d:\d\d/, [])).words).toContain('INV-2042')
  // whoever still has the old card on a slow screen hears who was first, and nothing happens
  await olivia.card.press(late, YES).catch(() => null)
  await expect(main(eddie.page)).not.toContainText('in Slack')

  // a question: what does not fit is said on the card, and then the page has the answer
  const form = { type: 'object', properties: { note: { type: 'string', title: 'What happens now?', maxLength: 200 }, amount: { type: 'string', format: 'decimal', title: 'How much?' } }, required: ['note', 'amount'] }
  const question = await bench.tell('question', { area, role: 'finance-lead', caseKey: 'INV-2043', title: 'What shall we do?', text: 'The customer has written again.', form })
  await olivia.page.goto(`${bench.address}/areas/${area}/inbox/${question.id}`)
  await expect(main(olivia.page).getByLabel('What happens now?')).toBeVisible()
  const asked = await olivia.card.with('INV-2043', ['Send the answer'])
  await olivia.card.press(asked, 'Send the answer', { 'field:note': 'We pay half of it.', 'field:amount': '1,250' })
  const again = await olivia.card.with('This can be read in two ways.', ['Send the answer'])
  await olivia.card.press(again, 'Send the answer', { 'field:note': 'We pay half of it.', 'field:amount': '1250.00' })
  await expect(main(olivia.page).getByText(/Olivia Owner.* · in Slack/)).toBeVisible()
  await expect(main(olivia.page)).toContainText('We pay half of it.')
  await expectAccessible(olivia.page)
  await eddie.card.with(/Olivia Owner answered/, [])

  // the story of the run names it, in German too, and so does the page on a phone
  await olivia.page.goto(`${bench.address}/areas/${area}/runs/${first.run}`)
  await expect(main(olivia.page)).toContainText('Olivia Owner')
  await main(olivia.page).getByText('Answered in').first().waitFor({ state: 'attached' })
  await olivia.page.goto(`${bench.address}/areas/${area}/inbox/${first.id}`)
  await olivia.page.getByLabel('Language').selectOption('de')
  await expect(main(olivia.page).getByText(/Olivia Owner hat zugestimmt\..* · in Slack/)).toBeVisible()
  for (const width of [390, 320]) {
    await olivia.page.setViewportSize({ width, height: 800 })
    await fits(olivia.page)
  }

  // the settings let nobody answer there any more: the card leads to the Console
  await ask('INV-2044')
  await olivia.card.with('INV-2044', [YES, NO])
  await admin.goto(`${bench.address}/areas/${area}/channels?open=slack`)
  await settled(admin)
  const box = main(admin).getByRole('region', { name: 'Slack', exact: true })
  await box.getByRole('radio', { name: 'None. They are answered in the Console' }).check()
  await box.getByRole('button', { name: 'Save', exact: true }).click()
  await dialog(admin).getByLabel(REASON).fill('Not there any more')
  await dialog(admin).getByRole('button', { name: 'Save now' }).click()
  await expect(saidIn(box)).toBeVisible()
  await olivia.card.with('This cannot be answered here any more. It still waits for you in the Console.', [])
  await eddie.card.with('INV-2044', [YES, NO])
  for (const context of [admins, olivias, eddies]) await context.close()
})

test('what people may answer there: nothing at first, then what an administrator chooses, with the keyboard alone', async ({ context, bench }) => {
  const area = 'winch'
  const { page, set } = await withChats(bench, context, area, {})
  const get = async () => (await (await page.request.get(`${bench.address}/api/v1/areas/${area}/channels/slack`)).json()).settings
  await page.goto(`${bench.address}/areas/${area}/channels?open=slack`)
  await settled(page)
  const box = main(page).getByRole('region', { name: 'Slack', exact: true })
  const part = box.getByRole('region', { name: 'What people may answer in Slack' })
  const save = box.getByRole('button', { name: 'Save', exact: true })
  const [none, upTo, all] = [part.getByRole('radio', { name: /^None/ }), part.getByRole('radio', { name: /^Up to an amount/ }), part.getByRole('radio', { name: /^All of them/ })]
  const [forGood, questions] = [part.getByRole('switch', { name: 'Also what cannot be undone' }), part.getByRole('switch', { name: 'Questions too' })]
  await expect(none).toBeChecked()
  await expect(questions).not.toBeChecked()
  await expect(forGood).toHaveCount(0)
  await expect(part.getByLabel('The most')).toHaveCount(0)
  await expect(save).toHaveCount(0)
  await expectAccessible(page)

  await none.focus()
  await page.keyboard.press('ArrowDown')
  await expect(all).toBeChecked()
  await page.keyboard.press('ArrowDown')
  await expect(upTo).toBeChecked()
  await page.keyboard.press('Tab')
  await expect(part.getByLabel('The most')).toBeFocused()
  // two ways to read it, nothing at all, and no currency
  for (const [typed, currency, says] of [['1,250', 'EUR', 'This can be read in two ways'], ['', 'EUR', 'This is missing.'], ['0', 'EUR', 'Write an amount above 0'], ['500', 'EU', 'Write three letters, such as EUR.']] as const) {
    await part.getByLabel('The most').fill(typed)
    await part.getByRole('textbox', { name: 'Currency' }).fill(currency)
    await save.click()
    await expect(dialog(page)).toHaveCount(0)
    await expect(part.locator('[aria-invalid=true]')).toHaveCount(1)
    await expect(part.locator('[aria-invalid=true]')).toBeFocused()
    await expect(part).toContainText(says)
  }
  await expectAccessible(page)
  await part.getByLabel('The most').fill('1 250.50')
  await part.getByRole('textbox', { name: 'Currency' }).fill('chf')
  const saves = async (): Promise<void> => {
    await settled(page)
    await save.focus()
    await page.keyboard.press('Enter')
    await dialog(page).getByLabel(REASON).fill('People are in Slack all day')
    await dialog(page).getByRole('button', { name: 'Save now' }).press('Enter')
    await expect(dialog(page)).toHaveCount(0)
    await expect(saidIn(box)).toBeVisible()
    await expect(save).toHaveCount(0)
  }
  await saves()
  expect(await get()).toEqual({ name: 'Finance agents', command: '/agents', agents: ['help.desk'], inChannels: true, approvals: { upTo: { value: '1250.50', currency: 'CHF' } } })

  // everything, and no agent any more: the bot only asks people
  await all.check()
  await expect(part.getByLabel('The most')).toHaveCount(0)
  await forGood.press('Space')
  await questions.press('Space')
  await box.getByRole('checkbox', { name: /^Help desk/ }).uncheck()
  await saves()
  expect(await get()).toEqual({ name: 'Finance agents', command: '/agents', agents: [], inChannels: true, approvals: 'all', alsoForGood: true, questions: true })
  await page.reload()
  await settled(page)
  await expect(all).toBeChecked()
  await expect(forGood).toBeChecked()
  await expect(questions).toBeChecked()

  // nothing left: then it needs an agent
  await questions.press('Space')
  await none.check()
  await expect(forGood).toHaveCount(0)
  await save.click()
  await expect(box).toContainText('Choose at least one agent, or let people answer approvals or questions here.')
  await box.getByRole('checkbox', { name: /^Help desk/ }).check()
  await saves()
  expect(await get()).toEqual({ name: 'Finance agents', command: '/agents', agents: ['help.desk'], inChannels: true })

  // light, dark, in German, on a phone
  await set('slack', { approvals: { upTo: { value: '1250.50', currency: 'EUR' } }, questions: true })
  await page.reload()
  await page.getByLabel('Language').selectOption('de')
  const inGerman = main(page).getByRole('region', { name: 'Slack', exact: true })
  await expect(inGerman.getByRole('radio', { checked: true })).toBeVisible()
  await expect(inGerman.locator('input[inputmode=decimal]')).toHaveValue('1250,50')
  expect(await main(page).innerText()).not.toMatch(/channels\.answers|Questions too|cannot be undone/)
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme })
    for (const width of [1280, 390, 320]) {
      await page.setViewportSize({ width, height: 800 })
      await fits(page)
      await expectAccessible(page)
    }
  }
})
