/** The page "Connections" (CNX-3, #2011): the catalogue of ready connections, what one system can do, and the ways to connect, test and take back an account. */
import { SUMMARIES } from '@nexgile/agent-connectors/catalogue'
import type { BrowserContext, Page } from '@playwright/test'
import { expectAccessible } from './support/axe.ts'
import { ALL_ON, type Bench, expect, test } from './support/bench.ts'
import { allowClipboard, pasted } from './support/clipboard.ts'
import { fits } from './support/fits.ts'
import { inSight } from './support/still.ts'

/** What is read out to a person who does not see the page. */
const voice = (page: Page) => page.getByRole('status')
const main = (page: Page) => page.getByRole('main')
const german = (page: Page) => page.getByRole('combobox', { name: 'Language' }).selectOption('Deutsch')
/** With every part on, the search of the web stands among them. */
const LISTED = SUMMARIES.length + (ALL_ON ? 1 : 0)
const cards = (page: Page) => main(page).getByRole('list', { name: 'Ready connections' }).getByRole('button')
const card = (page: Page, system: string) => cards(page).filter({ has: page.getByText(system, { exact: true }) })
const row = (page: Page, name: string | RegExp) => main(page).getByRole('row').filter({ has: page.getByRole('rowheader', { name }) })
const account = (page: Page, name: string) => main(page).getByRole('region', { name, exact: true })
/** On light and dark, on a wide screen and on two phones: nothing is cut off, and axe finds nothing. */
async function looksRight(page: Page): Promise<void> {
  const before = page.viewportSize()!
  await fits(page)
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectAccessible(page)
  }
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 700 })
    await fits(page)
    await expectAccessible(page)
  }
  await page.setViewportSize(before)
  await page.emulateMedia({ colorScheme: 'light' })
}
const open = async (page: Page, bench: Bench, area: string, rest = '') => page.goto(`${bench.address}/areas/${area}/connections${rest}`)
/** From the button of the Console over the pages of the Runtime and of the made-up Todoist, and back again. */
async function agree(page: Page, person: string): Promise<void> {
  await page.getByRole('button').click()
  await page.getByRole('link', { name: person }).click()
}
const asAdministrator = (bench: Bench, context: BrowserContext, area: string) => bench.signInAs(context, 'Adam Admin', { [area]: ['administrator'] })

test('somebody finds a system by its name, by its kind and by the task in both languages, and sees whose account it has', async ({ page, context, bench }) => {
  await bench.asWritten('brewery')
  await bench.tell('tasksRelease', { area: 'brewery' })
  await asAdministrator(bench, context, 'brewery')
  await page.goto(`${bench.address}/areas/brewery/overview`)
  await page.getByRole('navigation', { name: 'Pages' }).getByRole('link', { name: 'Connections' }).click()
  await page.getByRole('navigation', { name: 'Lists' }).getByRole('link', { name: 'Ready connections' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Ready connections' })).toBeFocused()
  await expect(main(page)).toContainText(`${SUMMARIES.length} systems`)
  await expect(cards(page)).toHaveCount(SUMMARIES.length)

  const search = page.getByRole('searchbox', { name: 'Find a system or a task' })
  for (const [text, found] of [['remind me of something', 'Make a task'], ['etwas abhaken', 'Finish a task'], ['Aufgabe loeschen', 'Delete a task'], ['a task was finished', 'A task was finished']] as const) {
    await search.fill(text)
    await expect(main(page).getByRole('link', { name: `${found} in Todoist` })).toBeVisible()
  }
  await search.fill('fly to the moon')
  await expect(main(page)).toContainText('Nothing in the catalogue does that.')
  await expect(voice(page)).toContainText('Nothing in the catalogue does that.')
  await expect(main(page)).toContainText(`0 of ${SUMMARIES.length} systems`)
  // what somebody looked for is the beginning of what they ask for
  await page.getByRole('button', { name: 'Ask for another system' }).click()
  await expect(page.getByRole('dialog').getByLabel('Which system?')).toHaveValue('fly to the moon')
  await page.keyboard.press('Escape')
  await expect(page.getByRole('button', { name: 'Ask for another system' })).toBeFocused()
  await page.getByRole('button', { name: 'Show all systems' }).click()
  await expect(search).toBeFocused()
  await expect(cards(page)).toHaveCount(SUMMARIES.length)
  await page.getByRole('button', { name: 'Finance and people' }).click()
  const inFinance = SUMMARIES.filter(({ group }) => group === 'finance')
  expect(inFinance.length).toBeLessThan(SUMMARIES.length)
  await expect(cards(page)).toHaveCount(inFinance.length)
  for (const { name } of inFinance) await expect(card(page, name)).toBeVisible()
  await expect(page).toHaveURL(/group=finance/)
  await page.reload()
  await expect(page.getByRole('button', { name: 'Finance and people' })).toHaveAttribute('aria-pressed', 'true')
  await page.getByRole('button', { name: 'Office', exact: true }).click()

  await card(page, 'Todoist').press('Enter')
  await expect(main(page).getByRole('heading', { level: 2, name: 'Todoist' })).toBeFocused()
  await expect(row(page, 'to-dos')).toContainText('No account yet')
  await expect(row(page, 'to-dos')).toContainText('The area')
  await expect(row(page, 'of-each')).toContainText('Nobody has signed in yet')
  await expect(row(page, 'with-key')).toContainText('Finish a task: asks a person')
  await expect(row(page, 'with-key')).toContainText('and 5 more')
  await expect(row(page, 'few')).toContainText('Make a taskFind tasks')
  await expect(row(page, 'few')).not.toContainText('more')
  await expect(row(page, 'of-each').getByRole('button')).toHaveCount(0)
  await page.getByRole('button', { name: 'Test “with-key”' }).click()
  await expect(row(page, 'with-key')).toContainText('Todoist answers, and the account works.')
  await expect(row(page, 'with-key')).toContainText('Eddie Editor')
  await expect(row(page, 'with-key')).toContainText('Connected')
  await expect(voice(page)).toContainText('Todoist answers, and the account works.')
  await page.getByRole('button', { name: 'Test “to-dos”' }).click()
  await expect(row(page, 'to-dos').getByRole('alert')).toContainText(/./)
  await expect(page).toHaveURL(/system=todoist/)
  await looksRight(page)
  await german(page)
  await expect(page.getByRole('heading', { level: 1, name: 'Fertige Verbindungen' })).toBeVisible()
  await expect(row(page, 'with-key')).toContainText('Eine Aufgabe erledigen: fragt einen Menschen')
  await fits(page)
  // a tablet: the words of the columns are longer in German, and beside the navigation there is little room for them
  await page.setViewportSize({ width: 820, height: 1000 })
  await fits(page)
  await open(page, bench, 'brewery', '/ready/todoist?connection=with-key')
  await expect(row(page, 'Aufgaben finden')).toBeVisible()
  await fits(page)
})

test('an action in full: its fields, its limits, what a second request does, and an example; and what the area allows', async ({ page, context, bench }) => {
  await bench.tell('tasksRelease', { area: 'cannery' })
  await asAdministrator(bench, context, 'cannery')
  await open(page, bench, 'cannery', '/ready/todoist?connection=with-key')
  await expect(page.getByRole('heading', { level: 1, name: 'Todoist' })).toBeVisible()
  await expect(main(page)).toContainText('Tried with a made-up service')
  const chosen = (name: string) => main(page).getByRole('region', { name, exact: true })
  await expect(chosen('Find tasks')).toContainText('text, up to 1,024 · has to be there')
  await expect(row(page, 'Read a task').getByRole('cell').nth(2)).toHaveText(/–$/)
  await expect(row(page, 'Make a task').getByRole('cell').nth(1)).toHaveText(/ChangesCan be put back$/)
  await expect(row(page, 'Make a task').getByRole('cell').nth(2)).toHaveText(/Nobody is asked$/)
  await expect(row(page, 'Delete a task').getByRole('cell').nth(1)).toHaveText(/ChangesFor good$/)
  await expect(row(page, 'Finish a task').getByRole('cell').nth(2)).toHaveText(/Asks a person$/)
  await expect(row(page, 'Delete a task').getByRole('cell').nth(3)).toHaveText(/data:delete$/)
  await expect(row(page, 'Comment on a task').getByRole('cell').nth(2)).toHaveText(/No agent uses it yet$/)
  await expect(row(page, 'A task was finished')).toContainText('Todoist can tell it at once.')

  await main(page).getByRole('link', { name: 'Make a task' }).press('Enter')
  await expect(page).toHaveURL(/connection=with-key&action=make-task/)
  await expect(chosen('Make a task').getByRole('heading', { name: 'Make a task' })).toBeFocused()
  await expect(chosen('Make a task')).toContainText('The same request twice does it once.')
  await expect(chosen('Make a task')).toContainText('“Delete a task” takes it back.')
  await expect(chosen('Make a task')).toContainText('The settings of the area can hold project to a list. They do not yet.')
  await expect(chosen('Make a task')).toContainText('one of: urgent, high, medium, normal')
  await expect(chosen('Make a task').getByRole('link', { name: 'What Todoist says about it' })).toHaveAttribute('href', /^https:\/\/developer\.todoist\.com\//)
  await page.getByRole('button', { name: 'Show it with made-up data' }).click()
  await expect(chosen('Make a task')).toContainText('POST /sync')
  await expect(chosen('Make a task')).toContainText('This comes back')
  await looksRight(page)
  await page.goBack()
  await expect(chosen('Find tasks')).toBeVisible()
  await expect(chosen('Find tasks')).not.toContainText('takes it back')
  await main(page).getByRole('link', { name: 'Delete a task' }).click()
  await expect(chosen('Delete a task')).toContainText('Nothing takes it back. What it removes is gone for good.')

  await page.getByRole('combobox', { name: 'Connection' }).selectOption('few')
  await expect(page).toHaveURL(/connection=few/)
  await expect(row(page, 'Find tasks').getByRole('cell').first()).toHaveText(/Yes$/)
  await expect(row(page, 'Delete a task').getByRole('cell').first()).toHaveText(/No$/)
  await expect(row(page, 'A task was finished').getByRole('cell').first()).toHaveText(/No$/)
  await main(page).getByRole('link', { name: 'Make a task' }).click()
  await expect(chosen('Make a task')).toContainText('project: only 6XGgm6PHrGgMpCFX')
  await main(page).getByRole('link', { name: 'Delete a task' }).click()
  await expect(chosen('Delete a task')).toContainText('The settings of the area do not allow it.')
  await main(page).getByRole('link', { name: 'A task was finished' }).click()
  await expect(chosen('A task was finished')).toContainText('What it gives back')
  await expect(page).toHaveURL(/start=task-finished/)

  await page.getByRole('searchbox', { name: 'Find an action' }).fill('tick off')
  await expect(row(page, 'Finish a task')).toBeVisible()
  await expect(row(page, 'Delete a task')).toHaveCount(0)
  await page.getByRole('searchbox', { name: 'Find an action' }).fill('fly to the moon')
  await expect(main(page)).toContainText('No action does that. Another word may find it.')
  await german(page)
  await expect(main(page)).toContainText('Keine Aktion tut das.')
})

test('an administrator connects an account for the area, tests it and takes it back, and the page says who it was', async ({ page, context, bench }) => {
  await asAdministrator(bench, context, 'dyery')
  await open(page, bench, 'dyery', '/ready/todoist/accounts')
  await expect(account(page, 'to-dos')).toContainText('No account is connected yet.')
  await expect(account(page, 'with-key').getByRole('button')).toHaveCount(0)
  await looksRight(page)
  await page.getByRole('link', { name: 'Connect an account: to-dos' }).click()
  await agree(page, 'Olivia Owner')
  await expect(page).toHaveURL(/\/areas\/dyery\/connections\/ready\/todoist\/accounts$/)
  await expect(account(page, 'to-dos')).toContainText('Connected')
  await expect(account(page, 'to-dos')).toContainText('The account is “Olivia Owner”.')
  await expect(account(page, 'to-dos')).toContainText(/Adam Admin connected it on \d+/)

  await page.getByRole('link', { name: 'Test', exact: true }).click()
  await expect(voice(page)).toContainText('Shown below: Test')
  const tested = main(page).getByRole('region', { name: 'to-dos' })
  await expect(tested.getByRole('definition')).toHaveText(['Yes', 'Yes Olivia Owner', 'Yes'])
  await expect(main(page).getByRole('region', { name: 'of-each' })).toContainText('there is no account of the area to test')
  await page.getByRole('button', { name: 'Test all' }).click()
  await expect(main(page)).toContainText('3 connections were tested.')
  await expect(main(page).getByRole('region', { name: 'few' }).getByRole('definition').first()).toHaveText('Yes')
  await looksRight(page)

  await page.getByRole('link', { name: 'Accounts', exact: true }).click()
  const takeBack = page.getByRole('button', { name: 'Take back the account of “to-dos”' })
  await takeBack.press('Enter')
  await expect(page.getByRole('button', { name: 'Yes, take it back' })).toBeFocused()
  await page.getByRole('button', { name: 'Go back' }).press('Enter')
  await expect(takeBack).toBeFocused()
  await takeBack.press('Enter')
  await page.getByRole('button', { name: 'Yes, take it back' }).press('Enter')
  await expect(account(page, 'to-dos')).toContainText('The account of “to-dos” is taken back.')
  await expect(voice(page)).toContainText('The account of “to-dos” is taken back.')
  await expect(account(page, 'to-dos').getByRole('heading')).toBeFocused()
  await expect(account(page, 'to-dos')).toContainText('The account was taken back')
  await expect(page.getByRole('link', { name: 'Connect it again: to-dos' })).toBeVisible()

  await page.getByRole('navigation', { name: 'Parts of this page' }).getByRole('link', { name: 'Changes', exact: true }).click()
  await page.getByRole('combobox', { name: 'Connection' }).selectOption('to-dos')
  await expect(main(page).getByRole('region', { name: 'Changes' }).getByRole('listitem')).toHaveText([/^Adam Admin took the account back\./, /^Adam Admin connected an account\./])
  await page.getByRole('combobox', { name: 'Connection' }).selectOption('few')
  await expect(main(page)).toContainText('Nobody has changed anything here yet.')
  await looksRight(page)

  // the browser asks for English, and the page of the Runtime on the way speaks what the person has chosen here
  await german(page)
  await page.getByRole('link', { name: 'Konten', exact: true }).click()
  await page.getByRole('link', { name: 'Noch einmal verbinden: to-dos' }).click()
  await expect(page.locator('html')).toHaveAttribute('lang', 'de')
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(/^Ein Konto für den Bereich „.+“ verbinden$/)
  await agree(page, 'Olivia Owner')
  await expect(account(page, 'to-dos')).toContainText('Verbunden')
})

test('a person connects an account of their own, and nobody without the role can connect, test or take back that of the area', async ({ page, context, bench }) => {
  await bench.tell('tasksRelease', { area: 'foundry', connection: 'of-each' })
  await bench.signInAs(context, 'Bea Builder', { foundry: ['builder'] })
  await open(page, bench, 'foundry', '/ready/todoist/accounts')
  await expect(account(page, 'to-dos')).toContainText('An administrator of the area connects one.')
  await expect(account(page, 'to-dos').getByRole('link')).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Test all' })).toHaveCount(0)
  await page.getByRole('link', { name: 'Connect your account: of-each' }).click()
  await agree(page, 'Eddie Editor')
  await expect(account(page, 'of-each')).toContainText(/Your account is connected since \d+/)
  await expect(account(page, 'of-each')).toContainText('1 person signed in')
  await page.getByRole('button', { name: 'Take back your own account of “of-each”' }).click()
  await expect(account(page, 'of-each')).toContainText('Agents cannot work for you in Todoist any more')
  await page.getByRole('button', { name: 'Yes, take it back' }).click()
  await expect(account(page, 'of-each')).toContainText('You have taken your access back.')
  await expect(account(page, 'of-each')).toContainText('Nobody has signed in yet')
  await page.getByRole('link', { name: 'Test', exact: true }).click()
  await expect(main(page)).toContainText('Nobody has tested it since it is as it is now.')
  await expect(main(page).getByRole('button')).toHaveCount(0)
  await page.getByRole('link', { name: 'Used by' }).click()
  await page.getByRole('combobox', { name: 'Connection' }).selectOption('of-each')
  const used = main(page).getByRole('region', { name: /Follow up late orders/ })
  await expect(used).toContainText('Tick a task off · Asks a person')
  await expect(used).toContainText('Take a task away · only to take back “Add a task”')
  await expect(used).toContainText('After a task is finished')
  await looksRight(page)
  await expect(used).toContainText('Follow up a late order – has no access to it yet')
  await expect(used.getByRole('link')).toHaveCount(0)
  await bench.signInAs(context, 'Adam Admin', { foundry: ['administrator'] })
  await page.reload()
  await used.getByRole('link', { name: 'Give access' }).click()
  // where the identities of agents are on, the link opens the form that gives the access, at its first field
  await expect(ALL_ON ? page.getByRole('form').getByRole('combobox').first() : page.getByRole('heading', { level: 1, name: 'People and keys' })).toBeFocused()
})

test('a release that does more than the settings of its connection allow: its page says so before a run fails, and so does the page of the connection', async ({ page, context, bench }) => {
  await bench.tell('tasksRelease', { area: 'dyery', connection: 'few' })
  await asAdministrator(bench, context, 'dyery')
  const { releases } = await (await page.request.get(`${bench.address}/api/v1/areas/dyery/releases`)).json()
  await page.goto(`${bench.address}/areas/dyery/releases/${releases.find((one: { package: string }) => one.package === 'tasks').id}`)
  const left = main(page).getByRole('listitem').filter({ hasText: '“few”' })
  await expect(left).toHaveCount(1)
  await expect(left).toContainText('“few”: its settings do not allow this: ')
  for (const title of ['Read a task', 'Finish a task', 'Open a finished task again', 'Delete a task', 'A task was finished']) await expect(left).toContainText(title)
  await expect(left).not.toContainText('Make a task')
  await looksRight(page)
  await german(page)
  await expect(main(page).getByRole('listitem').filter({ hasText: '„few“' })).toContainText('Ihre Einstellungen erlauben das nicht: Eine Aufgabe lesen')
  await page.getByRole('combobox', { name: 'Sprache' }).selectOption('English')

  await left.getByRole('link', { name: 'Open the connection' }).click()
  await expect(page).toHaveURL(/\/areas\/dyery\/connections\/all\/few$/)
  const used = main(page).getByRole('region', { name: /Follow up late orders/ })
  const lines = used.getByRole('listitem')
  const failing = 'the settings of this connection do not allow it, so it fails'
  await expect(lines.filter({ hasText: /^Tick a task off/ })).toContainText(failing)
  await expect(lines.filter({ hasText: /^Take a task away/ })).toContainText(failing)
  await expect(lines.filter({ hasText: /^After a task is finished/ })).toContainText(failing)
  await expect(lines.filter({ hasText: /^Add a task/ })).not.toContainText(failing)
  await looksRight(page)
})

test('the account stands first until somebody has connected one, and below the settings after that', async ({ page, context, bench }) => {
  await asAdministrator(bench, context, 'grindery')
  const heads = () => main(page).getByRole('heading', { level: 2 }).allTextContents()
  const isBefore = async (first: string, then: string) => { const all = await heads(); return all.includes(first) && all.indexOf(first) < all.indexOf(then) }
  await open(page, bench, 'grindery', '/all/to-dos')
  await expect.poll(() => isBefore('Account', 'How it signs in')).toBe(true)
  await looksRight(page)
  await main(page).getByRole('link', { name: 'Connect an account' }).click()
  await agree(page, 'Olivia Owner')
  await expect(page).toHaveURL(/\/areas\/grindery\/connections\//)
  await open(page, bench, 'grindery', '/all/to-dos')
  await expect(main(page)).toContainText('Adam Admin')
  await expect.poll(() => isBefore('How it signs in', 'Account')).toBe(true)
  // whoever takes it back stays where they are
  await main(page).getByRole('button', { name: /Take .*back/ }).click()
  await main(page).getByRole('button', { name: 'Yes, take it back' }).click()
  await expect(main(page).getByRole('region', { name: 'Account' }).getByRole('link', { name: /^Connect/ })).toBeVisible()
  expect(await isBefore('How it signs in', 'Account')).toBe(true)
  // everybody comes for their own, and a key belongs to nobody
  await open(page, bench, 'grindery', '/all/of-each')
  await expect.poll(() => isBefore('Account', 'How it signs in')).toBe(true)
  await open(page, bench, 'grindery', '/all/with-key')
  await expect.poll(heads).toContain('How it signs in')
  expect(await heads()).not.toContain('Account')
})

test('a program with a certificate: the command that makes it, whose certificate goes where, and the lines with the account', async ({ page, context, bench }) => {
  await bench.asWritten('hatchery')
  await allowClipboard(context)
  await asAdministrator(bench, context, 'hatchery')
  await open(page, bench, 'hatchery', '?system=salesforce')
  await (await inSight(main(page).getByRole('link', { name: 'Set up a connection' }))).click()
  const setUp = main(page).getByRole('region', { name: 'Set up a connection' })
  await setUp.getByRole('radio', { name: /shows a certificate/ }).check()
  await expect(setUp).not.toContainText('/connect/callback')
  await setUp.getByRole('button', { name: 'Copy the command' }).click()
  await expect(voice(page)).toContainText('The command is copied.')
  expect(await pasted(page)).toMatch(/^openssl req -x509 /)
  await expect(setUp).toContainText('You write down below which one it is: User name of the account that the agents work as.')
  await setUp.getByRole('button', { name: 'Copy the lines' }).click()
  await expect(voice(page)).toContainText('The lines are copied.')
  expect(await pasted(page)).toBe('salesforce:\n  kind: app\n  settings:\n    app: salesforce\n    sign_in: { certificate: { client_id: the-id-of-your-program, user: agents@example.com } }\n    fields:\n      site: "acme"\n  secret: { env: SALESFORCE_KEY }')
  await looksRight(page)
})

test('an area without a connection to the system gets the lines for its settings, and somebody else the words of a request', async ({ page, context, bench }) => {
  await bench.asWritten('hatchery')
  await allowClipboard(context)
  await asAdministrator(bench, context, 'hatchery')
  await open(page, bench, 'hatchery', '?system=todoist')
  await expect(main(page)).toContainText('No connection of this area leads to Todoist yet.')
  await expect(card(page, 'Todoist')).toContainText('Not connected')
  await (await inSight(main(page).getByRole('link', { name: 'Set up a connection' }))).click()
  const setUp = main(page).getByRole('region', { name: 'Set up a connection' })
  await expect(setUp).toContainText(`${bench.address}/connect/callback`)
  // before somebody registers the program, they read which rights it needs, and what each is for
  await expect(setUp).toContainText('When somebody agrees, Todoist is asked for these rights.')
  await expect(setUp.getByRole('group', { name: /^When somebody agrees, Todoist is asked/ })).toHaveText('data:delete\ndata:read_write')
  await expect(setUp.getByText('Make and change tasks')).toBeHidden()
  await setUp.getByText('What each one is for').press('Enter')
  await expect(setUp.getByRole('listitem').filter({ hasText: /^data:delete/ })).toBeVisible()
  await setUp.getByRole('button', { name: 'Copy the rights' }).click()
  await expect(voice(page)).toContainText('The rights are copied.')
  expect(await pasted(page)).toBe('data:delete\ndata:read_write')
  await looksRight(page)
  await setUp.getByRole('radio', { name: /With a key or a token/ }).check()
  await expect(setUp).not.toContainText('these rights')
  await expect(setUp).toContainText('It is called “Personal API token” there.')
  await setUp.getByRole('button', { name: 'Copy the lines' }).click()
  await expect(voice(page)).toContainText('The lines are copied.')
  expect(await pasted(page)).toBe('todoist:\n  kind: app\n  settings:\n    app: todoist\n    sign_in: key\n  secret: { env: TODOIST_KEY }')
  await looksRight(page)
  for (const tab of ['Test', 'Used by', 'Changes']) {
    await page.getByRole('link', { name: tab, exact: true }).click()
    await expect(main(page)).toContainText('No connection of this area leads to Todoist yet.')
  }
  await page.getByRole('link', { name: 'Actions', exact: true }).click()
  await expect(main(page).getByRole('columnheader')).toHaveText(['Action', 'What it does', 'Right in the system', 'Something that happens', 'How the Runtime learns of it', 'Right in the system'])

  await page.getByRole('link', { name: 'Ready connections' }).click()
  await page.getByRole('button', { name: 'Ask for another system' }).click()
  const dialog = page.getByRole('dialog', { name: 'Ask for another system' })
  await expect(dialog.getByLabel('Which system?')).toBeFocused()
  await page.keyboard.press('Escape')
  // in a low window it begins with what works today
  await page.setViewportSize({ width: 1093, height: 500 })
  await page.getByRole('button', { name: 'Ask for another system' }).click()
  await expect(dialog.getByText('You may not need to wait.')).toBeInViewport({ ratio: 1 })
  await expect(dialog.getByLabel('Which system?')).toBeFocused()
  await expect(dialog.getByRole('button', { name: 'Copy the request' })).toHaveCount(0)
  await dialog.getByLabel('Which system?').fill('Zoë’s <b>Lager</b> 📦')
  await dialog.getByLabel('What should agents do there?').fill('Count the boxes')
  await looksRight(page)
  await dialog.getByRole('button', { name: 'Copy the request' }).click()
  await expect(dialog).toContainText('The request is copied.')
  expect(await pasted(page)).toBe('Please add Zoë’s <b>Lager</b> 📦 to the catalogue of ready connections.\nWhat agents should do there: Count the boxes')
})

test('Google Workspace: each person signs in with their own account, and a service account reaches only the people on the list', async ({ page, context, bench }) => {
  await asAdministrator(bench, context, 'chandlery')
  await open(page, bench, 'chandlery', '?system=google-workspace')
  await expect(card(page, 'Google Workspace')).toContainText('Gmail, Calendar, Drive, Docs, Sheets and Tasks')
  await expect(row(page, 'office-of-each')).toContainText('Each person signs in')
  await expect(row(page, /^office(?!-)/)).toContainText('A service account, for 2 addresses')
  await looksRight(page)

  await open(page, bench, 'chandlery', '/ready/google-workspace/accounts')
  await expect(account(page, 'office')).toContainText('It works in the name of these 2 addresses and of nobody else:')
  await expect(account(page, 'office').getByRole('listitem')).toHaveText(['service-desk@fabrikam.test', 'member@acme.test'])
  await page.getByRole('link', { name: 'Connect your account: office-of-each' }).click()
  await page.getByRole('button').click()
  // Google lets a person leave out single rights: then nothing is connected, and the page says which one is missing and how it goes on
  await page.getByRole('checkbox', { name: 'https://www.googleapis.com/auth/calendar.events' }).uncheck()
  await page.getByRole('button', { name: /Mia Member/ }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Your account may not do enough' })).toBeVisible()
  await expect(main(page)).toContainText('If you left one out while you agreed, try again and leave it in.')
  await expect(main(page).getByRole('listitem')).toHaveText(['Read and change events (https://www.googleapis.com/auth/calendar.events)'])
  await expectAccessible(page)
  await page.getByRole('link', { name: 'Try again' }).click()
  await page.getByRole('button').click()
  await page.getByRole('button', { name: /Mia Member/ }).click()
  await expect(account(page, 'office-of-each')).toContainText(/Your account is connected since \d+/)
  await expect(account(page, 'office-of-each')).toContainText('1 person signed in')
  await looksRight(page)

  await page.getByRole('link', { name: 'Test', exact: true }).click()
  await page.getByRole('button', { name: /^Test “office”/ }).click()
  await expect(main(page).getByRole('region', { name: 'office', exact: true }).getByRole('definition').first()).toHaveText('Yes')
  await looksRight(page)
})

test('Microsoft 365: a person signs in and works in a shared mailbox too, and a program works only in the mailboxes of its list', async ({ page, context, bench }) => {
  await asAdministrator(bench, context, 'chandlery')
  await open(page, bench, 'chandlery', '/ready/microsoft-365/accounts')
  await expect(account(page, 'mails')).toContainText('It works in these 2 mailboxes and in no other:')
  await expect(account(page, 'mails').getByRole('listitem')).toHaveText(['invoices@fabrikam.test', 'service-desk@fabrikam.test'])
  await expect(account(page, 'mails-of-each')).toContainText('It works in its own mailbox, in this one, and in no other:')
  await page.getByRole('link', { name: 'Connect your account: mails-of-each' }).click()
  await agree(page, 'Mia Member')
  await expect(account(page, 'mails-of-each')).toContainText(/Your account is connected since \d+/)
  await looksRight(page)

  await page.getByRole('link', { name: 'Test', exact: true }).click()
  await page.getByRole('button', { name: 'Test “mails”' }).click()
  await expect(account(page, 'mails').getByRole('definition')).toHaveText([/^Yes/, /^Yes/, /^Yes/])
  await looksRight(page)

  // an action says which other right it needs for a shared mailbox
  await page.getByRole('link', { name: 'Actions', exact: true }).click()
  await expect(row(page, 'Send a mail')).toContainText('Mail.ReadWrite')
  await main(page).getByRole('link', { name: 'Send a mail' }).click()
  await expect(account(page, 'Send a mail')).toContainText('With “Mailbox, when it is not the own one”:')
  await expect(account(page, 'Send a mail')).toContainText('Mail.Send.Shared')
  // to this right a person cannot agree alone
  await expect(row(page, 'Find a room')).toContainText('Place.Read.All an administrator agrees over there')
  await looksRight(page)
})

test('a system with many actions shows them under headings, and the list can be held to what it is about, to reading or changing, and to what is new', async ({ page, context, bench }) => {
  const { actions } = SUMMARIES.find(({ id }) => id === 'microsoft-365')!
  await asAdministrator(bench, context, 'chandlery')
  await open(page, bench, 'chandlery', '/ready/microsoft-365')
  const table = main(page).getByRole('table', { name: 'Actions' })
  const links = table.getByRole('link')
  const show = (name: string) => main(page).getByRole('group', { name: 'Which actions' }).getByRole('button', { name, exact: true })
  await expect(links).toHaveCount(actions.length)
  await expect(show('All')).toHaveAttribute('aria-pressed', 'true')
  await expect(row(page, 'Delete a file').getByRole('cell').nth(1)).toHaveText(/ChangesFor good$/)
  await expect(row(page, 'Find mails').getByRole('cell').nth(1)).toHaveText(/Reads$/)
  // a heading is no action, and stands before what belongs to it
  await expect(row(page, /^Teams: write$/)).toHaveCount(1)
  await looksRight(page)

  await show('Changes').press('Enter')
  await expect(links).toHaveCount(actions.filter(({ changes }) => changes).length)
  await expect(row(page, 'Find mails')).toHaveCount(0)
  await expect(main(page).getByRole('table', { name: 'Starts a run' })).toHaveCount(0)
  await main(page).getByLabel('What it is about').selectOption('Lists in SharePoint')
  await expect(links).toHaveText(['Add an entry to a list', 'Change an entry of a list', 'Delete an entry of a list'])
  await expect(row(page, /^Teams: write$/)).toHaveCount(0)
  await main(page).getByLabel('Find an action').fill('refund a payment')
  await expect(main(page)).toContainText('No action does that.')
  await main(page).getByLabel('Find an action').fill('')
  await show('Reads').click()
  await expect(links).toHaveText(['List the lists of a site', 'Find entries of a list', 'Read an entry of a list'])
  await looksRight(page)

  // of the starts, those stand there that belong to the chosen heading
  await show('All').click()
  await expect(main(page).getByRole('table', { name: 'Starts a run' }).getByRole('link', { name: /./ })).toHaveText(['An entry of a list came or was changed'])
  await main(page).getByLabel('What it is about').selectOption('Tasks in Planner and To Do')
  await expect(main(page).getByRole('table', { name: 'Starts a run' })).toHaveCount(0)
  await main(page).getByLabel('What it is about').selectOption('Teams: find and read')
  await expect(links).toHaveCount(11)
  await expect(main(page).getByRole('table', { name: 'Starts a run' }).getByRole('link', { name: /./ }).first()).toHaveText('Somebody wrote in a channel')
  await expect(main(page).getByRole('table', { name: 'Starts a run' }).getByRole('row')).toHaveCount(2)
  await looksRight(page)

  await main(page).getByLabel('What it is about').selectOption('Everything')
  await german(page)
  await expect(row(page, 'Eine Datei löschen')).toContainText('Endgültig')
  await fits(page)
})

/** So many actions fit well into one test, and Microsoft 365 has far more. */
const AT_ONCE = 30
const OF_MICROSOFT = ((): Array<{ rest: string; title: { en: string; de: string } }> => {
  const { actions, starts } = SUMMARIES.find(({ id }) => id === 'microsoft-365')!
  return [...actions.map(({ id, title }) => ({ rest: `action=${id}`, title })), ...starts.map(({ id, title }) => ({ rest: `start=${id}`, title }))]
})()
for (const language of ['en', 'de'] as const) for (let from = 0; from < OF_MICROSOFT.length; from += AT_ONCE) {
  test(`Microsoft 365: every action and the start in full on a small phone, with an example, and nothing is cut (${language}, from ${from + 1})`, async ({ page, context, bench }) => {
    test.setTimeout(120_000)
    await asAdministrator(bench, context, 'chandlery')
    await page.setViewportSize({ width: 320, height: 700 })
    await open(page, bench, 'chandlery', '/ready/microsoft-365')
    if (language === 'de') await german(page)
    for (const { rest, title } of OF_MICROSOFT.slice(from, from + AT_ONCE)) {
      await main(page).locator(`a[href$="${rest}"]`).click()
      const chosen = main(page).getByRole('region', { name: title[language], exact: true })
      await expect(chosen.getByRole('heading', { name: title[language], exact: true })).toBeFocused()
      await chosen.getByRole('button', { name: language === 'en' ? 'Show it with made-up data' : 'Mit erfundenen Daten zeigen' }).click()
      await expect(chosen).toContainText(language === 'en' ? 'This comes back' : 'Das kommt zurück')
      await fits(page)
      if (language === 'en') await expectAccessible(page)
    }
  })
}

test('Slack, Discord, Telegram and Calendly: what each one can do, whether it is for good, and to whom it may write, in both languages', async ({ page, context, bench }) => {
  await asAdministrator(bench, context, 'chandlery')
  for (const [app, action, about, back] of [
    ['slack', 'Send a message to a channel', '"@channel" in the text stays plain text', 'For good'],
    ['discord', 'Send a message to a channel', 'A long text becomes several messages', 'Can be put back'],
    ['telegram', 'Send a message to a chat', 'only to people who wrote to it before', 'Can be put back'],
    ['calendly', 'Cancel a date', 'the guest has to book again', 'For good'],
  ] as const) {
    await open(page, bench, 'chandlery', `/ready/${app}`)
    await expect(row(page, action)).toContainText(back)
    await row(page, action).getByRole('link', { name: action }).click()
    await expect(main(page)).toContainText(about)
    if (app !== 'calendly') await expect(main(page)).toContainText('Nothing goes out before an administrator has listed')
    await expect(main(page)).not.toContainText('They do not yet.')
    await looksRight(page)
  }
  await german(page)
  await expect(row(page, 'Einen Termin absagen')).toBeVisible()
  await looksRight(page)
})

test('the page says which rights a program needs at Microsoft, and that they reach every mailbox, in both languages', async ({ page, context, bench }) => {
  await bench.asWritten('hatchery')
  await allowClipboard(context)
  await asAdministrator(bench, context, 'hatchery')
  await open(page, bench, 'hatchery', '?system=microsoft-365')
  await (await inSight(main(page).getByRole('link', { name: 'Set up a connection' }))).click()
  const setUp = main(page).getByRole('region', { name: 'Set up a connection' })
  for (const way of [/as a program, without a person/, /shows a certificate/]) {
    await setUp.getByRole('radio', { name: way }).check()
    await expect(setUp).toContainText('These rights reach everybody')
    await setUp.getByRole('button', { name: 'Copy the rights' }).click()
    // the names for a program, without a person: nothing of a shared mailbox
    expect((await pasted(page)).split('\n')).toEqual(['Calendars.ReadWrite', 'Mail.ReadWrite', 'Mail.Send', 'Place.Read.All', 'Sites.Selected', 'Tasks.ReadWrite.All', 'User.Read.All'])
    await setUp.getByRole('button', { name: 'Copy the lines' }).click()
    expect(await pasted(page)).toContain('acts_for: [service-desk@example.com]')
    await looksRight(page)
  }
  // a person agrees to rights that hold for them alone, so nothing warns there
  await setUp.getByRole('radio', { name: /Each person/ }).check()
  await expect(setUp).not.toContainText('These rights reach everybody')
  await setUp.getByRole('radio', { name: /as a program, without a person/ }).check()
  await german(page)
  await expect(main(page)).toContainText('Diese Rechte erreichen alle')
  await looksRight(page)
})

test('the page warns that the key of a service account reaches everybody, and has the rights and the list to copy, in both languages', async ({ page, context, bench }) => {
  await bench.asWritten('hatchery')
  await allowClipboard(context)
  await asAdministrator(bench, context, 'hatchery')
  await open(page, bench, 'hatchery', '?system=google-workspace')
  await (await inSight(main(page).getByRole('link', { name: 'Set up a connection' }))).click()
  const setUp = main(page).getByRole('region', { name: 'Set up a connection' })
  await setUp.getByRole('radio', { name: /With a service account/ }).check()
  await expect(setUp).toContainText('This key reaches everybody')
  await expect(setUp).toContainText('because Google Workspace does not hold it to a few people')
  await setUp.getByRole('button', { name: 'Copy the rights' }).click()
  const rights = (await pasted(page)).split(',\n')
  expect(rights).toContain('https://www.googleapis.com/auth/gmail.modify')
  await setUp.getByRole('button', { name: 'Copy the lines' }).click()
  expect(await pasted(page)).toContain('sign_in: { service_account: { acts_for: [')
  await looksRight(page)
  await german(page)
  await expect(main(page)).toContainText('Dieser Schlüssel erreicht alle')
  await looksRight(page)
})

test('whoever sets Microsoft 365 up reads which rights are needed and how many of them need an administrator there, on a phone in German too', async ({ page, context, bench }) => {
  await bench.asWritten('hatchery')
  await asAdministrator(bench, context, 'hatchery')
  await page.goto(`${bench.address}/areas/hatchery/connections/ready/microsoft-365/accounts`)
  const setUp = main(page).getByRole('region', { name: 'Set up a connection' })
  await expect(setUp).toContainText(/An administrator of Microsoft 365 has to agree to \d+ of them\./)
  await setUp.getByText('What each one is for').click()
  const each = setUp.getByRole('listitem').filter({ has: page.locator('code') })
  await expect(each.filter({ hasText: /^ChannelMessage\.Read\.All / })).toHaveText(/· an administrator agrees over there$/)
  await expect(each.filter({ hasText: /^Mail\.Send / })).toHaveText('Mail.Send Send mails in the own name')
  // a program without a person gets a list of its own, and that one alone
  await setUp.getByRole('radio', { name: /as a program, without a person/ }).check()
  await expect(setUp.getByRole('button', { name: 'Copy the rights' })).toHaveCount(1)
  await setUp.getByRole('radio', { name: /Each person uses their own account/ }).check()
  await page.getByRole('combobox', { name: 'Language' }).selectOption('de')
  await expect(main(page)).toContainText(/\d+ davon muss die Verwaltung von Microsoft 365 zustimmen\./)
  await main(page).getByText('Wofür jedes davon ist').click()
  await looksRight(page)
})

test('rights that are missing are named, with the link for whoever gives them, also when the browser does not let the page copy it', async ({ page, context, bench }) => {
  await asAdministrator(bench, context, 'glassworks')
  await page.route('**/api/v1/areas/glassworks/connections', async (route) => {
    const answer = await (await route.fetch()).json()
    const one = answer.connections.find(({ name }: { name: string }) => name === 'to-dos')
    one.ready.account = { state: 'ready', agreedBy: { id: 'x', name: 'Änne <b>Größer-\u202Eevil</b> 🦊 von und zu Donaudampfschifffahrtsgesellschaft' }, connectedAt: '2026-12-01T09:00:00.000Z' }
    one.ready.look = { at: '2026-12-01T09:00:00.000Z', account: { id: '1', name: 'A'.repeat(300) }, problem: null }
    one.ready.lacks = { rights: [{ right: 'data:delete', title: { en: 'Delete tasks', de: 'Aufgaben löschen' } }], page: 'https://app.todoist.com/app/settings/integrations/app-management' }
    return route.fulfill({ json: answer })
  })
  await page.addInitScript(() => Object.defineProperty(navigator, 'clipboard', { value: { writeText: () => Promise.reject(new Error('no')) } }))
  await open(page, bench, 'glassworks', '/ready/todoist?connection=to-dos')
  await expect(main(page)).toContainText('Needs attention')
  await expect(row(page, 'Delete a task')).toContainText('data:delete is missing')
  await expect(row(page, 'Make a task')).not.toContainText('is missing')
  const lacks = main(page).getByRole('region', { name: 'Rights that are missing' })
  await expect(lacks).toContainText('The account of “to-dos” lacks: “Delete tasks”.')
  await lacks.getByRole('button', { name: 'Copy the link for them' }).click()
  await expect(lacks).toContainText('The link is selected now: copy it yourself.')
  expect(await page.evaluate(() => getSelection()?.toString())).toBe('https://app.todoist.com/app/settings/integrations/app-management')
  await page.getByRole('link', { name: 'Accounts', exact: true }).click()
  await expect(account(page, 'to-dos')).toContainText('A right is missing')
  await expect(account(page, 'to-dos')).toContainText('Änne <b>Größer-[U+202E]evil</b> 🦊 von und zu')
  await looksRight(page)
  await page.getByRole('link', { name: 'Test', exact: true }).click()
  await expect(main(page).getByRole('region', { name: 'to-dos' }).getByRole('definition').last()).toHaveText('No data:delete')
  await looksRight(page)
  await open(page, bench, 'glassworks', '?system=todoist')
  await expect(row(page, 'to-dos')).toContainText('A right is missing')
  await looksRight(page)
})

test('the page is only where the part is on, and only for whoever may see it', async ({ page, context, bench }) => {
  await bench.asWritten('finance')
  await bench.signInAs(context, 'Rita Reads', { finance: ['administrator'], bakery: ['approver'], brewery: ['auditor'] })
  // the page is there in the bakery, and for other roles
  for (const [area, says] of [['finance', 'There is no such page'], ['bakery', 'Your role does not show this page']] as const) {
    await page.goto(`${bench.address}/areas/${area}/inbox`)
    await expect(page.getByRole('navigation', { name: 'Pages' }).getByRole('link', { name: 'Connections' })).toHaveCount(0)
    for (const rest of ['', '/ready/todoist', '/ready/todoist/accounts']) {
      await open(page, bench, area, rest)
      await expect(page.getByRole('heading', { level: 1 })).toHaveText(says)
    }
  }
  await open(page, bench, 'brewery', '/ready/todoist')
  await expect(page.getByRole('heading', { level: 1, name: 'Todoist' })).toBeVisible()
  for (const rest of ['/ready/nothing', '/ready/todoist/nothing', '/ready/__proto__', '/ready/%3Cb%3E']) {
    await open(page, bench, 'brewery', rest)
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('There is no such system in the catalogue.')
  }
  await page.getByRole('link', { name: 'Ready connections' }).click()
  await expect(main(page)).toContainText(`${LISTED} systems`)
  // the search of the web is no system with a card to open: where none is connected, it leads to the page that adds one
  await expect(cards(page)).toHaveCount(SUMMARIES.length)
  await open(page, bench, 'brewery', '?group=nothing&system=nothing&find=%F0%9F%A6%8A')
  await expect(main(page)).toContainText('Nothing in the catalogue does that.')
})

test('every time on the pages of a system is one of the area, also in the hour that comes twice, wherever somebody sits', async ({ browser, bench }) => {
  const context = await browser.newContext({ locale: 'en-GB', timezoneId: 'America/Los_Angeles' })
  const page = await context.newPage()
  await asAdministrator(bench, context, 'dyery')
  const [first, second] = ['2026-10-25T00:30:00.000Z', '2026-10-25T01:30:00.000Z']
  await page.route(/\/areas\/dyery\/connections$/, async (route) => {
    const answer = await route.fetch()
    const json = await answer.json()
    const ready = (one: { app: string }) => ({ ...one, usedAt: second, look: { at: first, account: null, problem: null }, account: { state: 'ready', connectedAt: second, agreedBy: { id: 'a', name: 'Adam Admin' } } })
    await route.fulfill({ json: { ...json, timeZone: 'Europe/Berlin', connections: json.connections.map((one: { name: string; ready?: { app: string } }) => (one.name === 'to-dos' ? { ...one, ready: ready(one.ready!) } : one)) } })
  })
  await page.route(/\/connections\/to-dos\/changes/, (route) => route.fulfill({ json: { changes: [{ number: 1, what: 'account_connected', by: { id: 'a', name: 'Adam Admin' }, at: second }], more: false } }))
  await open(page, bench, 'dyery', '?list=ready')
  await card(page, 'Todoist').click()
  await expect(row(page, 'to-dos')).toContainText('25 October 2026 at 02:30 (GMT+1)')
  await open(page, bench, 'dyery', '/ready/todoist/accounts')
  await expect(account(page, 'to-dos')).toContainText('Adam Admin connected it on 25 October 2026 at 02:30 (GMT+1)')
  await open(page, bench, 'dyery', '/ready/todoist/test')
  await expect(main(page).getByRole('region', { name: 'to-dos' })).toContainText('25 October 2026 at 02:30 (GMT+2)')
  await open(page, bench, 'dyery', '/ready/todoist/changes?connection=to-dos')
  await expect(main(page).getByRole('region', { name: 'Changes' }).getByRole('listitem')).toContainText('25 October 2026 at 02:30 (GMT+1)')
  await context.close()
})

test('the Runtime has a fault, and answers again', async ({ page, context, bench }) => {
  await asAdministrator(bench, context, 'glassworks')
  let isWrong = true
  await page.route('**/api/v1/areas/glassworks/connections/**', (route) => (isWrong ? route.fulfill({ status: 500, json: { error: { code: 'internal', message: 'x', requestId: 'r-1' } } }) : route.fallback()))
  await open(page, bench, 'glassworks', '/ready/todoist/used-by')
  await expect(main(page).getByRole('alert')).toContainText('r-1')
  isWrong = false
  await main(page).getByRole('button', { name: 'Try again' }).click()
  await expect(main(page)).toContainText('No agent and no workflow of a release in use works with “few”.')
  isWrong = true
  await page.getByRole('link', { name: 'Test', exact: true }).click()
  await page.getByRole('button', { name: 'Test “with-key”' }).click()
  await expect(main(page).getByRole('region', { name: 'with-key' }).getByRole('alert')).toContainText('r-1')
  await page.unroute('**/api/v1/areas/glassworks/connections/**')
  await page.route('**/api/v1/areas/glassworks/connections/**', (route) => route.abort())
  await page.getByRole('button', { name: 'Test “few”' }).click()
  await expect(main(page).getByRole('region', { name: 'few' }).getByRole('alert')).toContainText('A second test does no harm.')
})

test('a thousand systems are there within a second, and the search answers while somebody writes', { tag: '@speed' }, async ({ page, context, bench }) => {
  await asAdministrator(bench, context, 'hatchery')
  const one = { group: 'tickets', triedWith: 'made_up_service', signIn: ['area'], short: { en: 'Many things', de: 'Viele Dinge' }, words: { en: ['warehouse'], de: ['Lager'] } }
  const actions = Array.from({ length: 12 }, (_, n) => ({ id: `do-${n}`, title: { en: `Do thing ${n}`, de: `Ding ${n} tun` }, words: { en: ['stack of paper'], de: ['Stapel'] }, changes: true }))
  const many = Array.from({ length: 1000 - SUMMARIES.length }, (_, n) => ({ ...one, id: `made-up-${n}`, name: `Made up ${n}`, actions, starts: [] }))
  await page.route('**/assets/*.js', async (route) => {
    const answer = await route.fetch()
    const text = await answer.text()
    const first = `{"id":"${SUMMARIES[0]!.id}","name":`
    return route.fulfill({ response: answer, body: text.replace(`[${first}`, () => `${JSON.stringify(many).slice(0, -1)},${first}`) })
  })
  await open(page, bench, 'hatchery', '/ready/todoist')
  await expect(page.getByRole('heading', { level: 1, name: 'Todoist' })).toBeVisible()
  const times: number[] = []
  for (let round = 0; round < 20; round++) {
    // in the page: a test that asks from outside measures itself
    times.push(await page.evaluate(async () => {
      const link = document.querySelector<HTMLAnchorElement>('main a[href$="/connections?list=ready"]')!
      const start = performance.now()
      link.click()
      while (document.querySelectorAll('main ul > li > button').length < 1000) await new Promise(requestAnimationFrame)
      await new Promise(requestAnimationFrame)
      return performance.now() - start
    }))
    await page.goBack()
    await expect(page.getByRole('heading', { level: 1, name: 'Todoist' })).toBeVisible()
  }
  times.sort((a, b) => a - b)
  console.log(`1,000 systems: p50 ${Math.round(times[9]!)} ms, p95 ${Math.round(times[18]!)} ms`)
  expect(times[18]).toBeLessThan(1000)
  await page.goForward()
  await expect(main(page)).toContainText(`${ALL_ON ? '1,001' : '1,000'} systems`)
  const search = page.getByRole('searchbox', { name: 'Find a system or a task' })
  await search.pressSequentially('remind me of something')
  await expect(search).toHaveValue('remind me of something')
  await expect(cards(page).first()).toContainText('Todoist')
  await search.fill('made up 77')
  await expect(cards(page).first()).toContainText('Made up 77')
})
