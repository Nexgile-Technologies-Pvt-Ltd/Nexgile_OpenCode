/** The page of Salesforce (ACT-6, #2140): its many actions under headings, and those that a person says yes to, tried with the made-up company. */
import type { BrowserContext, Locator, Page } from '@playwright/test'
import { type Bench, expect, test } from './support/bench.ts'
import { looksRight } from './support/looks-right.ts'
import { settled } from './support/settled.ts'
import { signInEnds } from './support/sign-in-ends.ts'
import { walkTo } from './support/walk.ts'

const main = (page: Page) => page.getByRole('main')
const form = (page: Page) => main(page).getByRole('region', { name: /^Try it: / })
const tries = (page: Page): Locator => main(page).getByRole('region', { name: 'What came back' }).locator('tbody[data-try-of]')

async function open(page: Page, bench: Bench, context: BrowserContext, action: string): Promise<void> {
  await bench.signInAs(context, 'Bea Builder', { salesroom: ['builder'] })
  await page.goto(`${bench.address}/areas/salesroom/connections/ready/salesforce?connection=salesforce&action=${action}`)
  await expect(form(page)).toBeVisible()
  await settled(page)
}
async function press(page: Page): Promise<Locator> {
  const before = await tries(page).count()
  await form(page).getByRole('button', { name: 'Try it', exact: true }).click()
  await expect(tries(page)).toHaveCount(before + 1)
  await expect(tries(page).first()).not.toHaveAttribute('data-state', 'works')
  return tries(page).first()
}
const made = async (bench: Bench, kind: string, fields: object): Promise<string> => ((await bench.tell('madeInSalesforce', { kind, fields })) as { id: string }).id

const field = (page: Page, name: string | RegExp) => form(page).getByLabel(name)
/** A list of the form, by the beginning of its name. */
const listOf = (page: Page, name: RegExp) => form(page).getByRole('group', { name }).first()
/** Writes the entries of a list in place of those of the example. */
async function list(page: Page, name: RegExp, values: readonly string[]): Promise<void> {
  const [its, before] = [listOf(page, name), await listOf(page, name).getByRole('textbox').count()]
  for (let index = before; index > values.length; index--) await its.getByRole('button', { name: /^Take out / }).last().click()
  for (let index = before; index < values.length; index++) await its.getByRole('button', { name: /^Add one to / }).click()
  for (const [index, value] of values.entries()) await its.getByRole('textbox').nth(index).fill(value)
}
const mailsTo = async (bench: Bench, domain: string): Promise<Array<{ to: string; subject: string; text: string }>> =>
  ((await bench.tell('deskState', { system: 'salesforce' })) as { mails: Array<{ to: string; subject: string; text: string }> }).mails.filter(({ to }) => to.endsWith(`@${domain}`))

test('its actions stand under headings and are found by words, by heading and by kind, with the starts below them', async ({ page, context, bench }) => {
  await open(page, bench, context, 'run-report')
  const table = main(page).getByRole('table', { name: 'Actions' })
  const headings = ['Reports', 'Campaigns', 'Emails and calls', 'Offers and leads', 'Cases', 'Contacts and companies', 'Notes, tasks and events', 'Records of any kind', 'Files']
  await expect(table.locator('tbody th[scope="rowgroup"], tbody th[scope="colgroup"]')).toHaveText(headings)
  await expect(main(page).getByRole('table', { name: 'Starts a run' })).toContainText('A lead became a customer')
  for (const words of ['Reads', 'Changes', 'Asks a person first']) await expect(table).toContainText(words)

  await main(page).getByRole('searchbox', { name: 'Find an action' }).fill('hand the accounts of a colleague to somebody else')
  await expect(table.getByRole('link', { name: 'Hand over records' })).toBeVisible()
  await main(page).getByRole('searchbox', { name: 'Find an action' }).fill('')
  await main(page).getByRole('combobox').filter({ hasText: 'Everything' }).selectOption('Campaigns')
  await main(page).getByRole('button', { name: 'Reads', exact: true }).click()
  await expect(table.getByRole('link')).toHaveText(['Find campaigns', 'Read a campaign', 'List the people in a campaign'])
})

test('a mail from a template: whoever says yes reads each finished mail, sees who gets none and why, and exactly that goes out', async ({ page, context, bench }) => {
  const [domain, name] = [`lamps-${crypto.randomUUID().slice(0, 8)}.test`, crypto.randomUUID().slice(0, 4)]
  const company = await made(bench, 'Account', { Name: 'Northwind lamps' })
  const deal = await made(bench, 'Opportunity', { Name: `Offer 1182 ${name}`, StageName: 'Proposal/Price Quote', CloseDate: '2027-01-29', AccountId: company })
  const template = await made(bench, 'EmailTemplate', { Name: 'Offer: second reminder', DeveloperName: `Offer_${name}`, TemplateType: 'text', IsActive: true, FolderName: 'Sales', UiType: 'Aloha', Subject: 'Your offer ends on 29 January', Body: 'Dear {!Contact.FirstName} {!Contact.LastName},\n\nthe prices of {!Opportunity.Name} hold until Friday.' })
  const people = await Promise.all([['Kim', 'Example', {}], ['Noor', '<b>Sample</b> ÄÖÜ 🙂', {}], ['Robin', 'Quiet', { HasOptedOutOfEmail: true }]].map(([FirstName, LastName, more]) =>
    made(bench, 'Contact', { FirstName, LastName, AccountId: company, Email: `${String(FirstName).toLowerCase()}@${domain}`, ...(more as object) })))

  await open(page, bench, context, 'send-email-from-template')
  await field(page, /^Number of the template/).fill(template)
  await list(page, /^Numbers of the contacts and leads who get it/, people)
  await field(page, /^Number of the record that it is about/).fill(deal)
  const waits = await press(page)
  await expect(waits).toContainText('Waits for your yes')
  await expect(waits).toContainText('Dear Kim Example,')
  await expect(waits).toContainText('because it goes to many people')
  await expect(waits).toContainText('Goes to 2 people')
  await expect(waits).toContainText('Left out: 1 person who does not want mail')
  await expect(waits).toContainText('Robin Quiet')
  await expect(waits).toContainText(`Offer 1182 ${name} (Opportunity)`)
  await waits.getByRole('button', { name: 'The next one' }).click()
  await expect(waits).toContainText('Dear Noor <b>Sample</b> ÄÖÜ 🙂,')
  await looksRight(page)
  // nothing has left before the yes
  expect(await mailsTo(bench, domain)).toEqual([])
  await settled(page)
  await waits.getByRole('button', { name: 'Yes, do it' }).click()
  await expect(waits).toHaveAttribute('data-state', 'done')
  expect((await mailsTo(bench, domain)).map(({ to, subject, text }) => ({ to, subject, text })).sort((a, b) => a.to.localeCompare(b.to))).toEqual([
    { to: `kim@${domain}`, subject: 'Your offer ends on 29 January', text: `Dear Kim Example,\n\nthe prices of Offer 1182 ${name} hold until Friday.` },
    { to: `noor@${domain}`, subject: 'Your offer ends on 29 January', text: `Dear Noor <b>Sample</b> ÄÖÜ 🙂,\n\nthe prices of Offer 1182 ${name} hold until Friday.` },
  ])
  await expect(waits.getByRole('figure', { name: 'What Salesforce says' })).toContainText('Robin Quiet')
})

test('companies change hands after a yes: the answer names one that was refused, and why', async ({ page, context, bench }) => {
  const { users } = (await bench.tell('deskState', { system: 'salesforce' })) as { users: Record<string, string> }
  const [free, locked] = await Promise.all(['Lantern works', 'Beacon works'].map((Name) => made(bench, 'Account', { Name, OwnerId: users.eddie })))
  await bench.tell('inSalesforce', { command: 'lock', input: { record: locked } })
  const owners = async () => ((await bench.tell('deskState', { system: 'salesforce' })) as { accounts: Array<{ Id: string; OwnerId: string }> }).accounts.filter(({ Id }) => Id === free || Id === locked).map(({ OwnerId }) => OwnerId)

  await open(page, bench, context, 'hand-over-records')
  // the example has two of them
  for (const [index, value] of [free!, users.mia!, locked!, users.mia!].entries()) await listOf(page, /^Which record goes to whom/).getByRole('textbox').nth(index).fill(value)
  const waits = await press(page)
  await expect(waits).toContainText('because it changes who may do what')
  await expect(waits).toContainText('Mia Member: 2')
  expect(await owners()).toEqual([users.eddie, users.eddie])
  await settled(page)
  await waits.getByRole('button', { name: 'Yes, do it' }).click()
  await expect(waits).toHaveAttribute('data-state', 'done')
  await expect(waits).toContainText('What has changed hands: 1 · What was refused: 1')
  await expect(waits.getByRole('figure', { name: 'What Salesforce says' })).toContainText('the entity is locked for editing')
  expect((await owners()).sort()).toEqual([users.eddie, users.mia].sort())
  await looksRight(page)
})

const KINDS = /^Every kind of record that the question reads/
test('a question in SOQL reads only the kinds that the settings of the connection name', async ({ page, context, bench }) => {
  await open(page, bench, context, 'ask-in-soql')
  await list(page, KINDS, ['Contact'])
  for (let left = 2; left > 0; left--) await listOf(page, /^Values for the names behind a colon/).getByRole('button', { name: /^Take out / }).last().click()
  await field(page, /^The question/).fill('SELECT Name FROM Contact')
  const refused = await press(page)
  await expect(refused).toContainText('Not done')
  await expect(refused).toContainText('The settings of the connection "salesforce" do not allow this value of "kinds".')
  await list(page, KINDS, ['Account'])
  await field(page, /^The question/).fill('SELECT COUNT() FROM Account')
  const counted = await press(page)
  await expect(counted).toHaveAttribute('data-state', 'done')
  await expect(counted).toContainText(/How many there are: \d+/)
})

test('a report shows its groups and sums as Salesforce counts them', async ({ page, context, bench }) => {
  const { id } = (await bench.tell('inSalesforce', { command: 'report', input: { name: 'Open deals', shape: 'SUMMARY', columns: ['OPPORTUNITY_NAME', 'AMOUNT'], down: ['STAGE_NAME'], sums: ['s!AMOUNT', 'RowCount'], rows: 20_000 } })) as { id: string }
  await open(page, bench, context, 'run-report')
  await field(page, /^Number of the report/).fill(id)
  const run = await press(page)
  await expect(run).toHaveAttribute('data-state', 'done')
  await looksRight(page)
})

/** The focus can be seen: a line stands around it, and it is not outside the window. What a page gives the focus to by itself, to be read on from there, has none. */
async function focusShows(page: Page): Promise<void> {
  const seen = await page.evaluate(() => {
    const at = document.activeElement
    if (at === null || at === document.body || at.getAttribute('tabindex') === '-1') return true
    const [style, box] = [getComputedStyle(at), at.getBoundingClientRect()]
    return (style.outlineStyle !== 'none' || style.boxShadow !== 'none') && (box.height === 0 || (box.bottom > 0 && box.top < innerHeight))
  })
  expect(seen).toBe(true)
}

test('with the keyboard alone: find the action, fill it in, press twice, read the question and say yes', async ({ page, context, bench }) => {
  const long = `${'Müllerstraße 🖨 <b>x</b> '.repeat(4)}שלום עולם`
  const lead = await made(bench, 'Lead', { FirstName: 'Kim', LastName: "O'Neill", Company: long, Email: `kim-${crypto.randomUUID().slice(0, 8)}@lamps.test` })
  await open(page, bench, context, 'run-report')
  const each = () => focusShows(page)
  await walkTo(page, main(page).getByRole('searchbox', { name: 'Find an action' }), { each })
  await page.keyboard.type('turn a lead into a customer')
  const found = main(page).getByRole('table', { name: 'Actions' }).getByRole('link', { name: 'Turn a lead into a customer' })
  await walkTo(page, found, { each })
  await page.keyboard.press('Enter')
  await expect(form(page)).toHaveAccessibleName('Try it: Turn a lead into a customer')
  await settled(page)
  const number = field(page, /^Number of the lead/)
  await walkTo(page, number, { each })
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.type(lead)
  // the example names a company and a contact that exist: here both are new
  for (const name of [/^Number of the company/, /^Number of the contact/]) {
    await walkTo(page, field(page, name), { each })
    await page.keyboard.press('ControlOrMeta+a')
    await page.keyboard.press('Delete')
  }
  await walkTo(page, form(page).getByRole('button', { name: 'Try it', exact: true }), { each })
  // twice at once: one try
  await page.keyboard.press('Enter')
  await page.keyboard.press('Enter')
  await expect(tries(page)).toHaveCount(1)
  const waits = tries(page).first()
  await expect(waits).toContainText('Waits for your yes')
  await expect(waits).toContainText(long)
  await looksRight(page)
  await settled(page)
  await walkTo(page, waits.getByRole('button', { name: 'Yes, do it' }), { each })
  await page.keyboard.press('Enter')
  await expect(waits).toHaveAttribute('data-state', 'done')
  await focusShows(page)
  await expect(page.locator('body')).not.toBeFocused()
  const { accounts } = (await bench.tell('deskState', { system: 'salesforce' })) as { accounts: Array<{ Name: string }> }
  expect(accounts.filter(({ Name }) => Name === long)).toHaveLength(1)
})

test('slow answers, a fault and a sign-in that ends: a waiting state, one sentence, and what was typed is still there', async ({ page, context, bench }) => {
  await open(page, bench, context, 'ask-in-soql')
  const question = "SELECT Name FROM Account WHERE Name = 'Zoë & \\'Söhne\\''"
  const own = field(page, /^The question/)
  await list(page, KINDS, ['Account'])
  for (let left = 2; left > 0; left--) await listOf(page, /^Values for the names behind a colon/).getByRole('button', { name: /^Take out / }).last().click()
  await own.fill(question)
  const press = form(page).getByRole('button', { name: 'Try it', exact: true })
  const POSTS = /\/tries(\/[^/]+\/answer)?$/

  await page.route(POSTS, (route) => (route.request().method() === 'POST' ? route.fulfill({ status: 500, json: { error: { code: 'internal', message: 'Something went wrong.', requestId: 'r-1' } } }) : route.fallback()))
  await press.click()
  await expect(form(page).getByRole('alert').filter({ hasText: 'Something went wrong in the Runtime.' })).toBeVisible()
  await expect(own).toHaveValue(question)
  await expect(tries(page)).toHaveCount(0)
  await page.unroute(POSTS)

  await page.route(POSTS, async (route) => {
    if (route.request().method() === 'POST') await new Promise((then) => setTimeout(then, 5_000))
    await route.fallback()
  })
  await press.click()
  await expect(form(page)).toContainText('Being sent…')
  await expect(press).toBeDisabled()
  await expect(tries(page).first()).toHaveAttribute('data-state', 'done', { timeout: 20_000 })
  await expect(tries(page)).toHaveCount(1)
  await page.unroute(POSTS)

  await own.fill(`${question} LIMIT 5`)
  const signIn = await signInEnds(page)
  await press.click()
  await expect(page.getByRole('dialog', { name: 'You are signed out' })).toBeVisible()
  await signIn()
  await expect(page.getByRole('dialog', { name: 'You are signed out' })).toBeHidden({ timeout: 20_000 })
  await expect(own).toHaveValue(`${question} LIMIT 5`)
  await press.click()
  await expect(tries(page)).toHaveCount(2)
  await expect(tries(page).first()).toHaveAttribute('data-state', 'done')
})
