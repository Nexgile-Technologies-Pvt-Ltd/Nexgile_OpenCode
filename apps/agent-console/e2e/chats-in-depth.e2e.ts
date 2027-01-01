/**
 * Notion, Telegram and Discord in depth (ACT-11, #2145) on their pages: a database with its columns, a question with buttons and who pressed one, and a role that only the list of the area allows,
 * each tried with a made-up system before a package has it.
 */
import type { BrowserContext, Locator, Page } from '@playwright/test'
import { type Bench, expect, test } from './support/bench.ts'
import { fits } from './support/fits.ts'
import { looksRight } from './support/looks-right.ts'
import { settled } from './support/settled.ts'

type App = 'notion' | 'telegram' | 'discord'
const main = (page: Page) => page.getByRole('main')
const form = (page: Page) => main(page).getByRole('region', { name: /^(?:Try it|Ausprobieren): / })
const field = (page: Page, name: string | RegExp) => form(page).getByLabel(name).first()
const tries = (page: Page): Locator => main(page).getByRole('region', { name: 'What came back' }).locator('tbody[data-try-of]')
const german = (page: Page) => page.getByRole('combobox', { name: 'Language' }).selectOption('Deutsch')
const inSystem = (bench: Bench, system: App, command: string, input: object) => bench.tell('inSystem', { system, command, input }) as Promise<any>
const address = (bench: Bench, app: App, action?: string) => `${bench.address}/areas/visits/connections/ready/${app}?connection=${app}${action === undefined ? '' : `&action=${action}`}`
/** The numbers of the made-up group, server and roles. */
const GROUP = '-1001700000001'
const SERVER = '1100000000000000000'
const [GENERAL, CATEGORY] = ['1100000000000000001', '1100000000000000005']
const [TESTER, MODERATOR] = ['1100000000000000101', '1100000000000000103']

const signIn = (bench: Bench, context: BrowserContext) => bench.signInAs(context, 'Adam Admin', { visits: ['administrator', 'builder'] })
async function go(page: Page, bench: Bench, app: App, action: string): Promise<void> {
  await page.goto(address(bench, app, action))
  await expect(form(page)).toBeVisible()
  // what the example leaves out comes with a button
  const more = form(page).getByRole('button', { name: /more fields? that/ }).last()
  if (await more.isVisible()) await more.click()
  await settled(page)
}
async function press(page: Page): Promise<Locator> {
  const before = await tries(page).count()
  await form(page).getByRole('button', { name: 'Try it', exact: true }).click()
  await expect(tries(page)).toHaveCount(before + 1)
  await expect(tries(page).first()).not.toHaveAttribute('data-state', 'works', { timeout: 20_000 })
  return tries(page).first()
}
async function sayYes(page: Page, one: Locator): Promise<void> {
  await settled(page)
  await one.getByRole('button', { name: 'Yes, do it' }).click()
  await expect(one).toHaveAttribute('data-state', 'done', { timeout: 20_000 })
}
async function done(page: Page): Promise<Locator> {
  const one = await press(page)
  await expect(one, await one.innerText()).toHaveAttribute('data-state', 'done')
  return one
}
/** The value beside this name in what came back. */
const cameBack = (one: Locator, name: string): Locator => one.locator('dt', { hasText: new RegExp(`^${name}`) }).first().locator('xpath=following-sibling::dd[1]')

test('every action stands under what it is about, in both languages, with whether it reads, changes or asks first, and is found by the words of people', async ({ page, context, bench }) => {
  test.setTimeout(120_000)
  await signIn(bench, context)
  const search = main(page).getByRole('searchbox', { name: 'Find an action' })
  for (const [app, title, headings, effects, words, german_] of [
    ['notion', 'Notion', ['Pages', 'Blocks of a page', 'Databases and their rows', 'Comments and people'],
      [['Make a database', 'Changes'], ['Read the blocks of a page', 'Reads'], ['Change a column of a database', 'Sometimes asks a person first'], ['Delete a column of a database', 'Asks a person first'], ['Copy a page', 'Changes'], ['List the people of the workspace', 'Reads']],
      [['new table', 'Make a database'], ['duplicate a page', 'Copy a page'], ['Spalte löschen', 'Delete a column'], ['who is in the workspace', 'List the people']],
      ['Seiten', 'Blöcke einer Seite', 'Datenbanken und ihre Zeilen', 'Kommentare und Personen']],
    ['telegram', 'Telegram', ['Messages', 'Polls and buttons', 'Chats and groups'],
      [['Send a question with buttons', 'Changes'], ['Read which button was pressed', 'Reads'], ['Delete a message', 'Asks a person first'], ['Make an invitation to a group', 'Asks a person first'], ['Count the members of a chat', 'Reads']],
      [['buttons', 'Send a question with buttons'], ['Umfrage', 'Send a poll'], ['send a photo', 'Send a picture'], ['invite people', 'Make an invitation']],
      ['Nachrichten', 'Umfragen und Knöpfe', 'Chats und Gruppen']],
    ['discord', 'Discord', ['Messages', 'The server and its channels', 'Members and roles'],
      [['Give a role', 'Asks a person first'], ['Make a channel', 'Changes'], ['Read a server', 'Reads'], ['Delete a channel or a thread', 'Asks a person first'], ['Change a message', 'Changes']],
      [['Rolle geben', 'Give a role'], ['open a thread', 'Make a thread'], ['emoji', 'React to a message'], ['reply', 'Answer a message']],
      ['Nachrichten', 'Der Server und seine Kanäle', 'Mitglieder und Rollen']],
  ] as const) {
    await page.goto(address(bench, app))
    await expect(page.getByRole('heading', { level: 1, name: title })).toBeVisible()
    for (const heading of headings) await expect(main(page).getByRole('rowheader', { name: heading, exact: true }), heading).toBeVisible()
    const line = (action: string) => main(page).getByRole('row').filter({ has: page.getByRole('link', { name: action, exact: true }) })
    for (const [action, effect] of effects) await expect(line(action), action).toContainText(effect)
    await looksRight(page)
    for (const [asked, found] of words) {
      await search.fill(asked)
      await expect(main(page).getByRole('link', { name: new RegExp(`^${found}`) }).first(), asked).toBeVisible()
    }
    await search.fill('')
    await german(page)
    for (const heading of german_) await expect(main(page).getByRole('rowheader', { name: heading, exact: true }), heading).toBeVisible()
    await page.setViewportSize({ width: 390, height: 844 })
    await fits(page)
    await looksRight(page)
    await page.setViewportSize({ width: 1280, height: 800 })
    await page.getByRole('combobox', { name: 'Sprache' }).selectOption('English')
  }
})

test('a question with buttons goes to the group, somebody presses one, and the next read says who and which', async ({ page, context, bench }) => {
  // somebody has put the bot into the group
  await inSystem(bench, 'telegram', 'group', { person: 'mia' })
  await signIn(bench, context)
  await go(page, bench, 'telegram', 'send-choices')
  await field(page, /^Number of the chat/).fill(GROUP)
  await field(page, /^Question/).fill('The parcel for Kim Example came back. What shall happen?')
  const [gets, says] = [form(page).getByLabel(/^What the run gets/), form(page).getByLabel(/^What stands on the button/)]
  while ((await gets.count()) < 2) await form(page).getByRole('button', { name: /^Add/ }).first().click()
  for (const [at, [choice, title]] of [['again', 'Send again'], ['money', 'Money back']].entries()) {
    await gets.nth(at).fill(choice!)
    await says.nth(at).fill(title!)
  }
  await looksRight(page)
  const sent = await done(page)
  const message = (await cameBack(sent, 'Number of the message').innerText()).trim()
  await go(page, bench, 'telegram', 'read-choice')
  await field(page, /^Number of the chat/).fill(GROUP)
  await field(page, /^Number of the message/).fill(message)
  await expect(await done(page)).not.toContainText('Send again')
  await inSystem(bench, 'telegram', 'press', { person: 'mia', message_id: Number(message), data: 'choice:again' })
  const pressed = await done(page)
  await expect(pressed).toContainText('Somebody has pressed a button: yes')
  await expect(pressed).toContainText('again')
  await expect(pressed).toContainText('Mia')
  await looksRight(page)
  // another chat than the one of the list hears nothing
  await go(page, bench, 'telegram', 'send-message')
  await field(page, /^Number of the chat/).fill('5500112233')
  await field(page, /^Text/).fill('Not for you')
  await expect(await press(page)).toContainText(/allow/i)
})

test('a role goes to a member after a yes, and one that is not on the list is refused before Discord is called', async ({ page, context, bench }) => {
  await signIn(bench, context)
  await go(page, bench, 'discord', 'list-members')
  await field(page, /^Number of the server/).fill(SERVER)
  const everybody = await done(page)
  await expect(everybody).toContainText(/entr(?:y|ies)/)
  const mia = /\d{17,20}/.exec(await everybody.getByRole('row').filter({ hasText: 'Mia' }).first().innerText())?.[0] ?? ''
  expect(mia).toMatch(/^\d{17,20}$/)
  for (const [role, isAllowed] of [[MODERATOR, false], [TESTER, true]] as const) {
    await go(page, bench, 'discord', 'give-role')
    await field(page, /^Number of the server/).fill(SERVER)
    await field(page, /^Number of the person/).fill(mia)
    await field(page, /^Number of the role/).fill(role)
    const one = await press(page)
    if (!isAllowed) {
      await expect(one).toHaveAttribute('data-state', 'failed')
      await expect(one).toContainText(/allow/i)
      await looksRight(page)
      continue
    }
    await expect(one).toContainText('Waits for your yes')
    await looksRight(page)
    await sayYes(page, one)
    await expect(one).toContainText('Tester')
  }
  await page.setViewportSize({ width: 390, height: 844 })
  await german(page)
  await fits(page)
  await looksRight(page)
})

test('a channel for a case under the category of the list, and a message in it', async ({ page, context, bench }) => {
  await signIn(bench, context)
  await go(page, bench, 'discord', 'make-channel')
  await field(page, /^Number of the server/).fill(SERVER)
  await field(page, /^Name/).fill(`Case ${crypto.randomUUID().slice(0, 6)}`)
  await field(page, /^Number of the category/).fill(CATEGORY)
  const made = await done(page)
  const channel = (await cameBack(made, 'Number of the channel').innerText()).trim()
  expect(channel).toMatch(/^\d{17,20}$/)
  for (const [where, isAllowed] of [[channel, true], [GENERAL, true], ['1100000000000000002', false]] as const) {
    await go(page, bench, 'discord', 'send-message')
    await field(page, /^Number of the channel/).fill(where)
    await field(page, /^Text/).fill('The parcel is on its way back.')
    await field(page, /^Number of the message that it answers/).fill('')
    const one = await press(page)
    await expect(one, where).toHaveAttribute('data-state', isAllowed ? 'done' : 'failed')
  }
  await looksRight(page)
})

test('a database with its columns, and a column that becomes another kind loses nothing unless somebody says so', async ({ page, context, bench }) => {
  test.setTimeout(120_000)
  await signIn(bench, context)
  const called = `Suppliers ${crypto.randomUUID().slice(0, 6)}`
  const { page: home } = await inSystem(bench, 'notion', 'page', { title: `For ${called}`, text: 'Who brings what.' })
  await go(page, bench, 'notion', 'make-database')
  await field(page, /^The page above it/).fill(home)
  await field(page, 'Name').fill(called)
  // the columns of the example are those of the drawing: a choice, a day and a person
  const names = form(page).getByLabel(/^Name of the column/)
  expect(await names.evaluateAll((all) => all.map((one) => (one as HTMLInputElement).value))).toEqual(expect.arrayContaining(['Country', 'Checked on', 'Contact']))
  await looksRight(page)
  const made = await done(page)
  await expect(made).toContainText('Checked on')
  const database = (await cameBack(made, 'Number of the database').innerText()).trim()
  await inSystem(bench, 'notion', 'page', { title: 'Lamp House', database: called, values: { Country: 'Germany' } })
  await go(page, bench, 'notion', 'change-column')
  await field(page, /^The database/).fill(database)
  await field(page, /^The column/).fill('Country')
  await field(page, /^Kind\. /).selectOption('choices')
  await expect(await done(page)).toContainText('choices')
  // a country is no number: nothing is changed, and the page says why
  await field(page, /^Kind\. /).selectOption('number')
  const refused = await press(page)
  await expect(refused).toHaveAttribute('data-state', 'failed')
  await expect(refused).toContainText('1 of 1 rows have something in "Country" that a column of the kind "number" cannot hold')
  await looksRight(page)
  // what may be lost waits for a yes, and says so before
  await form(page).getByRole('group', { name: /^What the column cannot hold any more/ }).getByRole('radio', { name: 'yes', exact: true }).check()
  await expect(main(page)).toContainText('A person says yes first, because it deletes something.')
  const waits = await press(page)
  await expect(waits).toContainText('Waits for your yes')
  await looksRight(page)
  await sayYes(page, waits)
  await expect(waits).toContainText('number')
  await page.setViewportSize({ width: 390, height: 844 })
  await fits(page)
  await looksRight(page)
})

test('a page with 1,000 blocks: they are there, and the page of Notion opens in a second', { tag: '@speed' }, async ({ page, context, bench }) => {
  test.setTimeout(180_000)
  const { page: long } = await inSystem(bench, 'notion', 'page', { title: `A long page ${crypto.randomUUID().slice(0, 6)}`, text: Array.from({ length: 1_000 }, (_, at) => `Line ${at + 1} of the list.`).join('\n\n') })
  await signIn(bench, context)
  await go(page, bench, 'notion', 'read-blocks')
  await field(page, /^The page/).fill(long)
  await expect(await done(page)).toContainText(/[\d,]+ entries/)
  await looksRight(page)
  const took: number[] = []
  for (let time = 0; time < 21; time++) {
    const began = performance.now()
    await page.goto(address(bench, 'notion', time % 2 === 0 ? undefined : 'read-blocks'))
    await expect(main(page).getByRole('link', { name: 'Read the blocks of a page', exact: true })).toBeVisible()
    took.push(performance.now() - began)
  }
  took.sort((a, b) => a - b)
  console.log(`the page of Notion, 21 times: ${Math.round(took[10]!)} ms in the middle, ${Math.round(took[19]!)} ms p95`)
  expect(took[19]!).toBeLessThan(1_000)
})
