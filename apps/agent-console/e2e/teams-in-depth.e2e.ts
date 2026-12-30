/** Teams in depth (#2136) on the page of Microsoft 365: a team is made, people write and answer in it, and it is archived again, with the made-up account of the area. */
import type { BrowserContext, Locator, Page } from '@playwright/test'
import { expectAccessible } from './support/axe.ts'
import { type Bench, expect, test } from './support/bench.ts'
import { fits } from './support/fits.ts'
import { settled } from './support/settled.ts'

const main = (page: Page) => page.getByRole('main')
const form = (page: Page) => main(page).getByRole('region', { name: /^Try it: / })
const tries = (page: Page) => main(page).getByRole('region', { name: 'What came back' }).locator('tbody[data-try-of]')
const details = (page: Page, action: string) => main(page).getByRole('region', { name: action, exact: true })

async function open(page: Page, bench: Bench, context: BrowserContext, action: string): Promise<void> {
  await bench.signInAs(context, 'Adam Admin', { workbench: ['administrator'] })
  await page.goto(`${bench.address}/areas/workbench/connections/ready/microsoft-365/accounts`)
  const first = page.getByRole('link', { name: 'Connect an account: talks' })
  await expect(first.or(page.getByRole('link', { name: 'Connect another account: talks' }))).toBeVisible()
  if (await first.isVisible()) {
    await first.click()
    await page.getByRole('button').click()
    await page.getByRole('link', { name: 'Adam Admin' }).click()
    await expect(main(page)).toContainText('admin@acme.test')
  }
  await page.goto(`${bench.address}/areas/workbench/connections/ready/microsoft-365?connection=talks&action=${action}`)
  await expect(form(page)).toBeVisible()
}

/** Tries an action with these values, each field by the beginning of its name. What the example of the action has beside them is taken out first. */
async function press(page: Page, action: string, fields: Record<string, string>, { empty = [], chosen = {} }: { empty?: string[]; /** What is chosen in a group of round buttons. */ chosen?: Record<string, string> } = {}): Promise<Locator> {
  await main(page).getByRole('link', { name: action, exact: true }).first().click()
  await expect(page.getByRole('heading', { name: `Try it: ${action}` })).toBeFocused()
  await settled(page)
  const more = form(page).getByRole('button', { name: /more fields? that/ })
  if (await more.isVisible() && (await more.getAttribute('aria-expanded')) !== 'true') await more.click()
  for (const [name, value] of [...empty.map((one) => [one, ''] as const), ...Object.entries(fields)]) {
    const box = form(page).getByLabel(new RegExp(`^${name}`)).first()
    if ((await box.evaluate(({ tagName }) => tagName, undefined, { timeout: 10_000 })) === 'SELECT') await box.selectOption(value)
    else await box.fill(value)
  }
  for (const [name, one] of Object.entries(chosen)) await form(page).getByRole('group', { name: new RegExp(`^${name}`) }).getByRole('radio', { name: one, exact: true }).check()
  const before = await tries(page).count()
  await form(page).getByRole('button', { name: 'Try it', exact: true }).click()
  await expect(tries(page)).toHaveCount(before + 1)
  await expect(tries(page).first()).not.toHaveAttribute('data-state', 'works', { timeout: 30_000 })
  return tries(page).first()
}
/** The page takes no answer in the first 0.7 seconds of a question, because nobody has read it yet. */
async function yes(one: Locator): Promise<Locator> {
  await expect(one).toHaveAttribute('data-state', 'waits')
  const button = one.getByRole('button', { name: 'Yes, do it', exact: true })
  await expect(button).toBeVisible()
  await one.page().waitForTimeout(800)
  await button.click()
  await done(one)
  return one
}
const done = (one: Locator) => expect(one).toHaveAttribute('data-state', 'done', { timeout: 30_000 })
/** What an answer says in this line. */
const told = async (one: Locator, name: string): Promise<string> => (await one.locator('dt', { hasText: new RegExp(`^${name}$`) }).first().locator('xpath=following-sibling::dd').first().innerText()).trim()
const looks = (one: Locator) => one.locator('[data-looks="message"]')

/** On light and dark, on a wide screen and on two phones: nothing is cut off, and axe finds nothing. */
async function looksRight(page: Page): Promise<void> {
  const before = page.viewportSize()!
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme })
    await fits(page)
    await expectAccessible(page)
  }
  await page.emulateMedia({ colorScheme: 'light' })
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 700 })
    await fits(page)
  }
  await page.setViewportSize(before)
}

test('a team with two channels and three people is made, somebody is answered by name, the answer is changed and taken back, and the team is archived', async ({ page, context, bench }) => {
  test.setTimeout(240_000)
  const name = `Month end ${Date.now() % 100_000}`
  await open(page, bench, context, 'make-team')
  const made = await press(page, 'Make a team', { Name: name, 'Name of its first channel': 'Closing' }, { empty: ['What it is for'] })
  await expect(made).toContainText('because it changes who may do what')
  await yes(made)
  const team = await told(made, 'Number of the team')
  await looksRight(page)

  // a slash is no sign that Teams takes, and nobody asks Teams for it
  const wrong = await press(page, 'Make a channel', { 'Number of the team': team, Name: 'In / out' })
  await expect(wrong).toHaveAttribute('data-state', 'failed')
  await expect(wrong).toContainText('/')
  const channel = await press(page, 'Make a channel', { 'Number of the team': team, Name: 'Invoices, Zölle 🧾' })
  await done(channel)
  const number = await told(channel, 'Number of the channel')
  for (const person of ['member@acme.test', 'editor@acme.test', 'nora@acme.test']) await yes(await press(page, 'Add somebody to a team', { 'Number of the team': team, 'Mail address of the person': person }))
  const members = await press(page, 'See who is in a team', { 'Number of the team': team })
  await expect(members).toContainText('4 entries')

  // the example of the action calls everybody who follows the channel. Without the call nobody is asked, and with it a person says yes first
  await done(await press(page, 'Write into a channel of Teams', { 'Number of the channel': number, Text: 'No hurry with it.' }, { empty: ['Subject'], chosen: { 'Call everybody': 'Leave it open' } }))
  const began = await press(page, 'Write into a channel of Teams', { 'Number of the channel': number, Text: 'Who has the list of open invoices?', Subject: 'Month end' }, { chosen: { 'Call everybody': 'channel' } })
  await expect(began).toContainText('because it goes to many people')
  await yes(began)
  await expect(looks(began)).toContainText('Who has the list of open invoices?')
  const answer = await press(page, 'Answer in a talk of a channel', { 'Number of the channel': number, 'Number of the message': await told(began, 'Number of the message'), Text: '[@Mia Member](mention:member@acme.test): 14 are open.\nThe list comes today.' })
  await done(answer)
  await expect(looks(answer)).toContainText(/Answer · /)
  await expect(looks(answer).locator('strong')).toHaveText('@Mia Member')
  await expect(looks(answer)).toContainText('Adam Admin')
  await looksRight(page)

  const [message, parent] = [await told(answer, 'Number of the message'), await told(answer, 'For an answer, number of the message that begins the talk')]
  const place = { 'Number of the channel': number, 'Number of the message, or': message, 'For an answer in a channel': parent }
  const changed = await press(page, 'Change an own message', { ...place, Text: '15 are open.' }, { empty: ['The text that stands there now'] })
  await done(changed)
  await expect(changed).toContainText('14 are open.')
  await expect(changed).toContainText('15 are open.')
  await done(await press(page, 'React to a message', { ...place, 'One emoji': '👍' }))
  await done(await press(page, 'Take an own message back', place))
  const gone = await press(page, 'Read one message of Teams', place)
  await expect(looks(gone)).toContainText('This message was deleted.')

  const archived = await yes(await press(page, 'Archive a team', { 'Number of the team': team }))
  await expect(archived).toContainText(name)
  await expect(await press(page, 'Write into a channel of Teams', { 'Number of the channel': number, Text: 'Too late' }, { chosen: { 'Call everybody': 'Leave it open' } })).toHaveAttribute('data-state', 'failed')
  // the way back stands below the try
  await tries(page).nth(1).getByRole('link', { name: 'Bring an archived team back' }).click()
  await expect(page.getByRole('heading', { name: 'Try it: Bring an archived team back' })).toBeFocused()
  await settled(page)
  await expect(form(page).getByLabel(/^Number of the team/)).toHaveValue(team)
  const before = await tries(page).count()
  await form(page).getByRole('button', { name: 'Try it', exact: true }).click()
  await expect(tries(page)).toHaveCount(before + 1)
  await done(tries(page).first())
})

test('the page says for each action whose account does it and what an administrator has to allow, in both languages', async ({ page, context, bench }) => {
  await open(page, bench, context, 'read-channel-messages')
  const read = details(page, 'Read the messages of a channel')
  await expect(read).toContainText('It works with the account of a person and with the one of the area, but not as a program.')
  await expect(read).toContainText('An administrator of Microsoft 365 has to agree first to ChannelMessage.Read.All.')
  await main(page).getByRole('link', { name: 'Write into a chat of Teams', exact: true }).first().click()
  await expect(details(page, 'Write into a chat of Teams')).toContainText('Each person can agree to this for their own account')
  // the notes of a meeting are not allowed here, because nobody has named them
  await main(page).getByRole('link', { name: 'Read what was said in a meeting', exact: true }).first().click()
  await expect(details(page, 'Read what was said in a meeting')).toContainText('do not allow it')
  await page.getByRole('combobox', { name: 'Language' }).selectOption('Deutsch')
  await expect(main(page)).toContainText('aber nicht als Programm.')
  await expect(main(page)).toContainText('Zuerst muss dort die Verwaltung von Microsoft 365 zustimmen: ')
  await looksRight(page)
})

test('"everything" leaves out what is more private, and it is allowed only when somebody ticks it', async ({ page, context, bench }) => {
  await bench.signInAs(context, 'Adam Admin', { tinworks: ['administrator'] })
  await page.goto(`${bench.address}/areas/tinworks/connections/new-connection?kind=app&app=microsoft-365`)
  await settled(page)
  const what = main(page).getByRole('region', { name: 'What agents may do there' })
  await expect(what).toContainText(/Not among them: .* and \d+ more\. That is more private than the rest or needs more rights/)
  await what.getByRole('radio', { name: 'Only what is ticked' }).check()
  const notes = what.getByRole('checkbox', { name: /^Read what was said in a meeting/ })
  await expect(notes).not.toBeChecked()
  await expect(what.getByRole('checkbox', { name: 'Read the messages of a channel', exact: true })).toBeChecked()
  await expect(notes).toHaveAccessibleName(/More private than the rest/)
  await looksRight(page)
  await notes.focus()
  await page.keyboard.press('Space')
  await expect(notes).toBeChecked()
  await what.getByRole('radio', { name: 'Everything that the system offers here' }).check()
  await expect(what).toContainText('Not among them: ')
})
