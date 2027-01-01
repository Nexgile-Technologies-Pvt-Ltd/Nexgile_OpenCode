/** "Check everything" on the page of a ready connection (RDY-3, docs/agents/check-a-connection.md): the whole round with the account of a connection, against made-up systems. */
import { readFile } from 'node:fs/promises'
import type { BrowserContext, Download, Locator, Page } from '@playwright/test'
import { ALL_ON, type Bench, expect, test } from './support/bench.ts'
import { endCheck } from './support/checks.ts'
import { heardOn, listen } from './support/heard.ts'
import { looksRight } from './support/looks-right.ts'
import { walkTo } from './support/walk.ts'

const AREA = 'assay'
/** What the connections of the area are for: apps/agent-runtime/src/__tests__/checks-desk.ts. */
const SYSTEMS = { tasks: 'todoist', projects: 'clickup', bookings: 'calendly', tickets: 'zendesk', issues: 'linear', 'of-each': 'todoist', office: 'microsoft-365' } as const
type Connection = keyof typeof SYSTEMS

const main = (page: Page) => page.getByRole('main')
const german = (page: Page) => page.getByRole('combobox', { name: 'Language' }).selectOption('Deutsch')
const results = (page: Page): Locator => main(page).locator('[data-result]')
const result = (page: Page, name: string): Locator => main(page).locator(`[data-result="${name}"]`)
const button = (page: Page, name: string): Locator => main(page).getByRole('button', { name, exact: true })
const pathOf = (connection: Connection, area = AREA): string => `/areas/${area}/connections/ready/${SYSTEMS[connection]}/check?connection=${connection}`

async function open(page: Page, bench: Bench, context: BrowserContext, connection: Connection, { area = AREA, roles = ['administrator'], name = 'Ada Admin' } = {}): Promise<void> {
  await bench.signInAs(context, name, { [area]: roles })
  // another test may have left one at work
  if (area === AREA && roles.includes('administrator')) await endCheck(bench, context, connection)
  await page.goto(`${bench.address}${pathOf(connection, area)}`)
  await expect(page.getByRole('heading', { name: 'Check everything', level: 1 })).toBeVisible()
}
/** The form of a new check, whether there was one before or not: another test may have had this connection. */
async function toForm(page: Page): Promise<void> {
  const [again, radio] = [button(page, 'Check once more'), main(page).getByRole('radio', { name: 'Only read' })]
  await expect(again.or(radio)).toBeVisible()
  if (await again.isVisible()) await again.click()
  await expect(radio).toBeChecked()
}
/** Fills in what a check needs that may change something. */
async function filled(page: Page, { account, lasts = false }: { account: string; /** Also what nobody can take away again. */ lasts?: boolean }): Promise<void> {
  await toForm(page)
  await main(page).getByRole('radio', { name: 'Also make, change and delete things' }).check()
  await main(page).getByRole('textbox', { name: /^Name of the account/ }).fill(account)
  if (lasts) await main(page).getByRole('checkbox', { name: 'Also make what nobody can take away again' }).check()
}
const begin = (page: Page): Promise<void> => button(page, 'Begin').click()
const isOver = (page: Page, timeout = 60_000): Promise<void> => expect(button(page, 'Check once more')).toBeVisible({ timeout })
const saved = async (page: Page, name: string): Promise<{ name: string; text: string }> => {
  const [download] = (await Promise.all([page.waitForEvent('download'), button(page, name).click()])) as [Download, void]
  return { name: download.suggestedFilename(), text: await readFile(await download.path(), 'utf8') }
}

test.beforeEach(async ({ bench }) => void (await bench.tell('wholeChecks', { slowMs: 0, isSignInOver: false })))

test('from the page of the system: a check that may change something tries everything, leaves nothing, and says so in both languages', async ({ page, context, bench }) => {
  await bench.signInAs(context, 'Ada Admin', { [AREA]: ['administrator'] })
  await page.goto(`${bench.address}/areas/${AREA}/connections/ready/todoist?connection=tasks`)
  await main(page).getByRole('link', { name: 'Check everything', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Check everything', level: 1 })).toBeFocused()
  await expect(main(page)).toContainText('This connection leads to a made-up copy of Todoist.')
  await toForm(page)
  // whose account it is, the Runtime asks before anybody can say yes
  await main(page).getByRole('radio', { name: 'Also make, change and delete things' }).check()
  await expect(main(page)).toContainText('The connection signs in as “Mia Member”.')
  await looksRight(page)

  // without its name, or with another one, nothing begins, and what was typed stays
  const name = main(page).getByRole('textbox', { name: /^Name of the account/ })
  await begin(page)
  await expect(name).toBeFocused()
  await expect(name).toHaveAccessibleDescription(/Type the name of the account\./)
  await name.fill('Otto Other')
  await begin(page)
  await expect(name).toHaveAccessibleDescription(/That is not the name of this account\. Nothing has begun\./)
  await expect(name).toBeFocused()
  await expect(name).toHaveValue('Otto Other')
  await looksRight(page)

  await name.fill('Mia Member')
  await name.press('Enter')
  await isOver(page)
  await expect(results(page)).toHaveCount(10)
  for (const one of await results(page).all()) await expect(one).toContainText('works')
  await expect(main(page).getByRole('list', { name: 'How many of each' })).toHaveText('works 10')
  await expect(main(page)).toContainText('9 actions, 1 start')
  await expect(main(page)).toContainText('Nothing of what the check has made is left over there.')
  await expect(main(page)).toContainText(/Tried with this account on \d+ \w+ \d{4}/)
  expect((await bench.tell('marksOfChecks', { name: 'tasks' })).marks).toEqual([])
  await looksRight(page)

  const report = await saved(page, 'Save the report')
  expect(report.name).toMatch(/^nexgile-check-todoist-\d{4}-\d\d-\d\d-\d+\.md$/)
  expect(report.text).toContain('Nothing is left.')
  for (const word of ['Mia', 'acme', '@', 'Nexgile check ']) expect(report.text).not.toContain(word)
  await expect(main(page)).toContainText('The browser has the file.')
  await expect(button(page, 'Test that shows the difference')).toHaveCount(0)

  await german(page)
  await expect(page.getByRole('heading', { name: 'Alles prüfen', level: 1 })).toBeVisible()
  await expect(main(page).getByRole('list', { name: 'Wie viele von jedem' })).toHaveText('geht 10')
  await looksRight(page)

  // the pill stands on the page of the system too, beside the way to check it once more
  await page.goto(`${bench.address}/areas/${AREA}/connections/ready/todoist/test?connection=tasks`)
  await expect(main(page)).toContainText(/Am \d+\. \S+ \d{4} mit diesem Konto probiert/)
  await looksRight(page)
})

test('a check that may only read changes nothing over there, and says what it did not try', async ({ page, context, bench }) => {
  await open(page, bench, context, 'projects')
  await toForm(page)
  await begin(page)
  await isOver(page)
  await expect(main(page)).toContainText('It only read.')
  await expect(result(page, 'action make-task')).toContainText('not tried you did not allow it')
  expect((await bench.tell('marksOfChecks', { name: 'projects' })).marks).toEqual([])
  await looksRight(page)
})

test('where the system answers otherwise than our copy, it stands first, with the name of the field, and a test for an issue shows it', async ({ page, context, bench }) => {
  await open(page, bench, context, 'projects')
  await filled(page, { account: 'Eddie Editor' })
  await begin(page)
  await isOver(page)
  await expect(results(page).first()).toContainText('differs from our copy')
  await expect(results(page).first()).toContainText('.created_at” is missing. It could be called “date_created” now.')
  await looksRight(page)
  const file = await saved(page, 'Test that shows the difference')
  expect(file.name).toMatch(/clickup.*\.test\.ts$/)
  expect(file.text).toContain('created_at')
  expect(file.text).not.toMatch(/Eddie|@acme/)
  await german(page)
  await expect(results(page).first()).toContainText('.created_at“ fehlt.')
  await looksRight(page)
})

test('what only a person can do, the page asks for: it finds what they did, and goes on without what they do not do', async ({ page, context, bench }) => {
  await listen(context)
  await open(page, bench, context, 'bookings')
  await filled(page, { account: 'Mia Member', lasts: true })
  await begin(page)
  const asked = main(page).getByText('The check needs you in the other system')
  await expect(asked).toBeVisible({ timeout: 30_000 })
  await expect.poll(async () => (await heardOn(page)).filter(({ by, text }) => by === 'voice' && text.startsWith('The check needs you'))).toHaveLength(1)
  await looksRight(page)
  // another page shows the same question, and the first answer holds for both
  const second = await context.newPage()
  await second.goto(`${bench.address}${pathOf('bookings')}`)
  await expect(second.getByRole('main').getByText('The check needs you in the other system')).toBeVisible()
  const { last } = await (await context.request.get(`${bench.address}/api/v1/areas/${AREA}/connections/bookings/check`)).json()
  await bench.tell('doesForCheck', { name: 'bookings', question: last.question })
  await button(page, 'I do it now').click()
  await expect(second.getByRole('main').getByRole('button', { name: 'I do it now' })).toHaveCount(0)
  await second.close()
  // every other thing that it asks for is left out
  for (;;) {
    const more = button(page, 'Go on without it')
    await expect(more.or(button(page, 'Check once more'))).toBeVisible({ timeout: 60_000 })
    if (!(await more.isVisible())) break
    await more.click()
    await expect(more).toHaveCount(0)
  }
  await expect(results(page).filter({ hasText: 'differs' })).toHaveCount(0)
  await looksRight(page)
})

test('the sign-in ends in the middle: the page names what is left and where it is, and takes it away with one press when it can', async ({ page, context, bench }) => {
  await open(page, bench, context, 'tickets')
  // slow enough to do something between two of its requests
  await bench.tell('wholeChecks', { slowMs: 400 })
  await filled(page, { account: 'Adam Admin' })
  await begin(page)
  await expect.poll(async () => (await bench.tell('marksOfChecks', { name: 'tickets' })).marks.length, { timeout: 30_000, intervals: [50] }).toBeGreaterThan(0)
  await bench.tell('wholeChecks', { slowMs: 0, isSignInOver: true })
  await expect(main(page)).toContainText('Zendesk did not take the sign-in any more', { timeout: 30_000 })
  const left = main(page).getByRole('region', { name: /^\d+ things? (is|are) left over there$/ })
  await expect(left.getByRole('listitem').first()).toContainText(/^Nexgile check \d{6} /)
  await expect(left.getByRole('listitem').first()).toContainText('in the account “Adam Admin”')
  await expect(left.getByRole('link').first()).toHaveAttribute('href', /^https:\/\/acme\.zendesk\.com\//)
  await looksRight(page)
  // it is no secret on this page, and in no file
  expect((await saved(page, 'Save the report')).text).not.toMatch(/Nexgile check \d|zendesk\.com|Adam/)

  await bench.tell('wholeChecks', { isSignInOver: false })
  await button(page, 'Try again').click()
  await expect(left).toHaveCount(0, { timeout: 60_000 })
  expect((await bench.tell('marksOfChecks', { name: 'tickets' })).marks).toEqual([])
  await looksRight(page)
})

test('Stop ends it after the request that is on its way, also from another tab and after a reload, and nothing is left', async ({ page, context, bench }) => {
  await bench.tell('wholeChecks', { slowMs: 400 })
  await open(page, bench, context, 'issues')
  await filled(page, { account: 'Eddie Editor' })
  await begin(page)
  const bar = main(page).getByRole('progressbar', { name: 'The check is at work' })
  await expect(bar).toBeVisible()
  await expect.poll(async () => Number(await bar.getAttribute('aria-valuenow')), { timeout: 30_000 }).toBeGreaterThan(1)
  await expect(main(page)).toContainText(/Now: /)
  await looksRight(page)
  await page.reload()
  await expect(bar).toBeVisible()
  const second = await context.newPage()
  await second.goto(`${bench.address}${pathOf('issues')}`)
  await second.getByRole('main').getByRole('button', { name: 'Stop', exact: true }).click()
  await isOver(page)
  await expect(main(page)).toContainText('Somebody stopped the check.')
  await expect(results(page).filter({ hasText: 'the check was stopped before' })).not.toHaveCount(0)
  expect((await bench.tell('marksOfChecks', { name: 'issues' })).marks).toEqual([])
  await bench.tell('wholeChecks', { slowMs: 0 })
  await second.close()
})

test('two people begin at the same moment: one check, which both of them see', async ({ page, context, browser, bench }) => {
  await open(page, bench, context, 'tasks')
  // there was one before: whoever was slower has the form open, and sees the results of the other one all the same
  await filled(page, { account: 'Mia Member' })
  await begin(page)
  await isOver(page)
  const other = await browser.newContext()
  const theirs = await other.newPage()
  await open(theirs, bench, other, 'tasks', { name: 'Bo Second' })
  for (const one of [page, theirs]) await filled(one, { account: 'Mia Member' })
  await bench.tell('wholeChecks', { slowMs: 150 })
  await Promise.all([begin(page), begin(theirs)])
  for (const one of [page, theirs]) await expect(main(one).getByRole('progressbar')).toBeVisible()
  await bench.tell('wholeChecks', { slowMs: 0 })
  for (const one of [page, theirs]) await isOver(one)
  const [mine, yours] = await Promise.all([page, theirs].map((one) => main(one).getByText(/^Begun by /).textContent()))
  expect(mine).toBe(yours)
  await other.close()
})

test('in an area for real work a check may only read, and the page says why', async ({ page, context, bench }) => {
  await open(page, bench, context, 'tasks', { area: 'hallmark' })
  await toForm(page)
  const changes = main(page).getByRole('radio', { name: 'Also make, change and delete things' })
  await expect(changes).toBeDisabled()
  await expect(changes).toHaveAccessibleDescription('Not in this area, because it is there for real work. In an area for tests, a check can do it.')
  await looksRight(page)
  await begin(page)
  await isOver(page)
  await expect(result(page, 'action find-tasks')).toContainText('works')
})

test('nobody but an administrator of the area has it, whatever their address says', async ({ page, context, bench }) => {
  const asked = async (): Promise<number> => (await context.request.get(`${bench.address}/api/v1/areas/${AREA}/connections/tasks/check`)).status()
  for (const [person, role] of [['Eddie Editor', 'builder'], ['Olaf Operator', 'operator']] as const) {
    await bench.signInAs(context, person, { [AREA]: [role] })
    await page.goto(`${bench.address}/areas/${AREA}/connections/ready/todoist?connection=tasks`)
    await expect(page.getByRole('heading', { name: 'Todoist', level: 1 })).toBeVisible()
    await expect(main(page).getByRole('link', { name: /^Check everything/ })).toHaveCount(0)
    await page.goto(`${bench.address}${pathOf('tasks')}`)
    await expect(main(page)).toContainText('Only an administrator of the area can check a connection.')
    expect(await asked()).toBe(403)
  }
  await looksRight(page)
  // where the area has the chat, somebody without more of a role works on the pages for employees, and reads nothing of pages for others
  for (const [person, area, role, says, status] of [['Vera Viewer', AREA, 'viewer', ALL_ON ? 'There is no such page' : 'Your role does not show this page', 403], ['Grace Globex', 'hallmark', 'administrator', 'There is no such area, or you have no role in it', 404]] as const) {
    await bench.signInAs(context, person, { [area]: [role] })
    await page.goto(`${bench.address}${pathOf('tasks')}`)
    await expect(page.getByRole('heading', { name: says })).toBeVisible()
    expect(await asked()).toBe(status)
  }
})

test('where each person has an account of their own, the check asks for it first', async ({ page, context, bench }) => {
  await open(page, bench, context, 'of-each')
  await expect(main(page)).toContainText('Each person has an account of their own there, so the check works with yours.')
  await main(page).getByRole('radio', { name: 'Also make, change and delete things' }).check()
  await expect(main(page).getByRole('alert')).toContainText('Connect your own account first, under “Accounts”.')
  await expect(button(page, 'Begin')).toBeDisabled()
  await looksRight(page)
})

test('with the keyboard alone on a phone: begun, read and begun once more', async ({ page, context, bench }) => {
  await page.setViewportSize({ width: 320, height: 640 })
  await open(page, bench, context, 'tasks')
  const again = button(page, 'Check once more')
  await expect(again.or(button(page, 'Begin'))).toBeVisible()
  if (await again.isVisible()) {
    await walkTo(page, again)
    await page.keyboard.press('Enter')
    await expect(page.getByRole('heading', { name: 'Begin a check' })).toBeFocused()
  }
  await walkTo(page, main(page).getByRole('radio', { name: 'Only read' }))
  await page.keyboard.press('ArrowDown')
  await expect(main(page).getByRole('radio', { name: 'Also make, change and delete things' })).toBeFocused()
  const name = main(page).getByRole('textbox', { name: /^Name of the account/ })
  await walkTo(page, name)
  await page.keyboard.type('Mia Member')
  await page.keyboard.press('Enter')
  await isOver(page)
  await expect(page.getByRole('heading', { name: 'Todoist · account “Mia Member”' })).toBeFocused()
})
