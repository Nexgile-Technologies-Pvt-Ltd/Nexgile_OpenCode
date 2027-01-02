/**
 * The page for all connections, with every kind that the settings know (CNX-1, #2009): an administrator adds one, tests it, gives a new secret beside the one of
 * before and removes it, and an agent works with it from the same moment on. What is special to one kind stands in `http-services`, `databases`, `mcp` and
 * `other-agents.e2e.ts`.
 */
import { SUMMARIES } from '@nexgile/agent-connectors/catalogue'
import type { BrowserContext, Locator, Page } from '@playwright/test'
import { inItsPlace } from '@nexgile/ui/from-right'
import { expectAccessible } from './support/axe.ts'
import { ALL_ON, type Bench, expect, test } from './support/bench.ts'
import { fits } from './support/fits.ts'
import { settled } from './support/settled.ts'
import { walkTo } from './support/walk.ts'

const REASON = 'Reason, for the record'
const main = (page: Page) => page.getByRole('main')
const heading = (page: Page, name: string) => page.getByRole('heading', { name, exact: true })
const button = (page: Page, name: string) => main(page).getByRole('button', { name, exact: true })
const dialog = (page: Page) => page.getByRole('dialog')
const field = (page: Page, label: string) => main(page).getByLabel(label, { exact: true })
const secret = (page: Page, part: string) => field(page, `${part}, never shown again`)
const card = (page: Page, name: string) => main(page).getByRole('region', { name, exact: true })
const table = (page: Page) => main(page).getByRole('table', { name: 'Connections' })
const row = (page: Page, name: string) => table(page).getByRole('row').filter({ has: page.getByRole('rowheader', { name, exact: true }) })
const listed = (page: Page, name: string) => table(page).getByRole('link', { name, exact: true })
const hears = (page: Page, words: string) => expect(page.getByRole('status').first()).toContainText(words)
/** No word stands over the edge of its box, and nothing scrolls to the side. */
async function nothingIsCut(page: Page): Promise<void> {
  await fits(page)
  const over = await main(page).evaluate((node) =>
    [...node.querySelectorAll('label, p, summary, h1, h2, legend, li, button, [role=cell], [role=rowheader]')]
      .filter((one) => one.clientWidth > 0 && one.scrollWidth > one.clientWidth + 1 && getComputedStyle(one).display !== 'inline' && !one.matches('.sr-only, .sr-only *'))
      .map((one) => one.textContent),
  )
  expect(over).toEqual([])
}
/** The words in the names of all ready connections that the list would have to break, because one of them is wider than its column. */
const brokenNames = (list: Locator) =>
  list.getByRole('row').nth(1).getByRole('cell').first().evaluate((cell, names) => {
    const was = cell.textContent
    const broken = names.flatMap((name) => name.split(/[ /-]/)).filter((word) => {
      cell.textContent = word
      const text = document.createRange()
      text.selectNodeContents(cell)
      return new Set([...text.getClientRects()].map(({ top }) => top)).size > 1
    })
    cell.textContent = was
    return broken
  }, SUMMARIES.map(({ name }) => name))
/** The day in so many days, in Tokyo, where the areas are. */
const inDays = (days: number): string => new Date(Date.now() + 9 * 3_600_000 + days * 86_400_000).toISOString().slice(0, 10)
/** Whether it answers, its certificate is right, it takes the account, the account can read, and it can change nothing. */
const answers = (page: Page) => card(page, 'Test').getByRole('listitem').evaluateAll((all) => all.flatMap((one) => one.dataset.state ?? []))

interface Systems {
  ledgerly: { url: string; key: string; user: string; password: string }
  servicely: { url: string; user: string; password: string }
  todoist: { url: string; key: string }
  google: { url: string; key: string }
  messages: { url: string; discord: string; channel: string; calendly: string }
  work: { url: string; atlassian: string; jiraHost: string; confluenceHost: string; asana: string; clickup: string; trello: string; contentful: string; algolia: string; keys: Record<string, string>; apps: Record<string, [client: string, secret: string]> }
  microsoft: { url: string; client: string; key: string; tenant: string }
  docusign: { url: string; host: string; signIn: string; account: string; client: string; user: string }
  parts: { url: string; key: string; digest: string }
  web: { url: string; key: string }
  git: { url: string; key: string }
  bank: { host: string; port: number; hostKey: string; user: string; password: string }
  signIn: { authorize_url: string; token_url: string }
}

async function open(bench: Bench, context: BrowserContext, area: string, path = 'connections', { name = 'Adam Admin', roles = ['administrator'] } = {}) {
  await bench.signInAs(context, name, { [area]: roles })
  const page = await context.newPage()
  await page.goto(`${bench.address}/areas/${area}/${path}`)
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
  const route = `${bench.address}/api/v1/areas/${area}`
  return {
    page,
    route,
    systems: (await bench.tell('systems')) as Systems,
    /** What an agent of the area gets over it. */
    reads: (connection: string, operation: object, input = {}): Promise<unknown> => bench.tell('reads', { area, connection, operation, input }),
    get: async (path: string) => {
      const answer = await page.request.get(`${route}/${path}`)
      expect([answer.status(), answer.ok() ? '' : await answer.text()]).toEqual([200, ''])
      return answer.json()
    },
  }
}

/** Whatever comes of it. */
async function confirmOnly(page: Page, press: string, reason: string | null = 'The team needs it', now = 'Save now'): Promise<void> {
  await settled(page)
  await button(page, press).click()
  if (reason !== null) await dialog(page).getByLabel(REASON).fill(reason)
  await dialog(page).getByRole('button', { name: now }).click()
}
async function confirm(...pressed: Parameters<typeof confirmOnly>): Promise<void> {
  await confirmOnly(...pressed)
  await expect(dialog(pressed[0])).toHaveCount(0)
}
async function testNow(page: Page): Promise<void> {
  await settled(page)
  await button(page, 'Test now').click()
  await expect(button(page, 'Test now')).toBeEnabled()
  await expect(card(page, 'Test').getByText(/ works\.$| takes the account\.$|found something wrong\.$/)).toBeVisible()
}
async function remove(page: Page, name: string): Promise<void> {
  await confirm(page, 'Remove', 'Nobody needs it', 'Remove it now')
  await expect(heading(page, 'Connections')).toBeVisible()
  await expect(listed(page, name)).toHaveCount(0)
}

interface Kind {
  name: string
  /** What somebody presses one after the other, from "Add a connection" on, and the name of the form that comes. */
  press: Array<[role: 'link' | 'button', name: string | RegExp]>
  form: string
  fill(page: Page, systems: Systems): Promise<void>
  /** On the button below the form, where it is another one. */
  create?: string
  /** In the list. */
  kind: string
  state: string
  answers: string[]
  /** What an agent asks there. Null: a function is called for a run only (`connection-kinds.integration.ts`). */
  read: { operation: object; input?: object; found: unknown } | null
  /** The secret by the name of its field. `hasTwo`: the one of before goes on beside a new one. */
  secret: { part: string; right(systems: Systems): string; hasTwo: boolean }
  /** What its state in the list is, and what an agent hears, with a secret that the system does not take. */
  refused?: { state: string; hears: string }
}

const KINDS: Record<string, Kind> = {
  'a service over HTTP': {
    name: 'ledgerly-two',
    press: [['link', 'Service over HTTP']],
    form: 'Connect a service',
    async fill(page, { ledgerly }) {
      await field(page, 'Address').fill(ledgerly.url)
      await main(page).getByRole('radio', { name: 'Key in a header', exact: true }).check()
      await field(page, 'Name of the header').fill('X-Api-Key')
      await secret(page, 'Key').fill(ledgerly.key)
      await main(page).getByText('Its own authority, a description and limits').click()
      await field(page, 'What a test reads').fill('/customers?limit=1')
    },
    kind: 'HTTP',
    state: 'Answers',
    answers: ['yes', 'not_tested', 'yes', 'yes', 'not_tested'],
    read: { operation: { method: 'GET', path: '/customers', query: { limit: '1' } }, found: expect.objectContaining({ items: [expect.objectContaining({ id: expect.any(String) })] }) },
    secret: { part: 'Key', right: ({ ledgerly }) => ledgerly.key, hasTwo: true },
    refused: { state: 'Sign-in refused', hears: 'refused sign_in_needed' },
  },
  'a ready system': {
    name: 'to-dos',
    press: [['link', 'A ready system'], ['button', /^Todoist/], ['link', 'Connect it here: Todoist']],
    form: 'New connection: Todoist',
    async fill(page, { todoist }) {
      await main(page).getByRole('radio', { name: 'Key', exact: true }).check()
      await secret(page, 'Personal API token').fill(todoist.key)
      await main(page).getByText('More, which few need').click()
      await field(page, 'Address of a made-up copy').fill(todoist.url)
      await main(page).getByRole('checkbox', { name: 'Tests of packages and drafts may use it too' }).check()
    },
    kind: 'Todoist',
    state: 'Answers',
    // Todoist does not say what its token may do
    answers: ['yes', 'not_tested', 'yes', 'not_tested', 'not_tested'],
    read: { operation: { app: 'todoist', action: 'find-tasks', version: '1' }, input: { filter: 'search: a' }, found: expect.any(Array) },
    secret: { part: 'Personal API token', right: ({ todoist }) => todoist.key, hasTwo: true },
    refused: { state: 'Sign-in refused', hears: 'refused sign_in_needed' },
  },
  'ServiceNow': {
    name: 'tickets',
    press: [['link', 'ServiceNow']],
    form: 'New connection: ServiceNow',
    async fill(page, { servicely }) {
      await field(page, 'Address').fill(servicely.url)
      await main(page).getByRole('radio', { name: 'Password', exact: true }).check()
      await field(page, 'Name').fill(servicely.user)
      await secret(page, 'Password').fill(servicely.password)
    },
    kind: 'ServiceNow',
    state: 'Answers',
    answers: ['yes', 'not_tested', 'yes', 'yes', 'not_tested'],
    read: { operation: { table: 'incident', columns: { state: 'state' }, where: [], limit: 1 }, found: [{ state: expect.anything() }] },
    secret: { part: 'Password', right: ({ servicely }) => servicely.password, hasTwo: false },
    refused: { state: 'Sign-in refused', hears: 'refused sign_in_needed' },
  },
  'SharePoint': {
    name: 'policies',
    press: [['link', 'SharePoint']],
    form: 'New connection: SharePoint',
    async fill(page, { servicely, signIn }) {
      await field(page, 'Sites').fill('https://house.sharepoint.example/sites/policies')
      await field(page, 'Address where a person agrees').fill(signIn.authorize_url)
      await field(page, 'Address that gives the tokens').fill(signIn.token_url)
      await field(page, 'Client ID').fill('agents')
      await field(page, 'Scope').fill('offline_access Sites.Read.All')
      await secret(page, 'Client secret').fill('of-the-client')
      await main(page).getByText('More, which few need').click()
      await field(page, 'Address').fill(`${servicely.url}/graph`)
    },
    kind: 'SharePoint',
    state: 'Answers',
    answers: ['yes', 'not_tested', 'not_tested', 'not_tested', 'not_tested'],
    read: { operation: { search: 'x', limit: 3 }, found: 'not_sent bad_connection' },
    secret: { part: 'Client secret', right: () => 'of-the-client-anew', hasTwo: true },
  },
  'the web': {
    name: 'the-web',
    press: [['link', 'The web, on allowed sites']],
    form: 'New connection: The web, on allowed sites',
    async fill(page, { web }) {
      await field(page, 'Who searches').selectOption('Brave Search')
      await field(page, 'Allowed sites').fill('customs.example.test')
      await secret(page, 'Key').fill(web.key)
      await main(page).getByText('More, which few need').click()
      await field(page, 'Another address of the search').fill(web.url)
    },
    kind: 'The web, on allowed sites',
    state: 'Answers',
    answers: ['yes', 'not_tested', 'yes', 'yes', 'not_tested'],
    read: { operation: { search: '${input.words}', limit: 2 }, input: { words: 'customs opening hours Hamburg' }, found: expect.arrayContaining([expect.objectContaining({ address: expect.stringMatching(/^https:\/\/customs\.example\.test\//) })]) },
    secret: { part: 'Key', right: ({ web }) => web.key, hasTwo: true },
    refused: { state: 'Sign-in refused', hears: 'refused sign_in_needed' },
  },
  'a Git server': {
    name: 'code',
    press: [['link', 'Git server']],
    form: 'New connection: Git server',
    async fill(page, { git }) {
      await field(page, 'Which server').selectOption('GitHub')
      await field(page, 'Repositories').fill('acme/shop')
      await secret(page, 'Token').fill(git.key)
      // nobody takes a server that was tried with a copy only for one that was tried with an account
      await expect(main(page)).toContainText('This was tried with made-up servers that keep to the documents of the makers, and not yet with a real account.')
      await main(page).getByText('More, which few need').click()
      await field(page, 'Address').fill(git.url)
    },
    kind: 'Git server',
    state: 'Answers',
    answers: ['yes', 'not_tested', 'yes', 'yes', 'not_tested'],
    read: { operation: { git: 'issue' }, input: { repository: 'acme/shop', issue: '214' }, found: expect.objectContaining({ number: '214', title: 'The price of a lamp is far too high' }) },
    secret: { part: 'Token', right: ({ git }) => git.key, hasTwo: true },
    refused: { state: 'Sign-in refused', hears: 'refused sign_in_needed' },
  },
  'a server for files, where a second file says that a file is whole': {
    name: 'bank',
    press: [['link', 'Server for files (SFTP)']],
    form: 'New connection: Server for files (SFTP)',
    async fill(page, { bank }) {
      await field(page, 'Address').fill(bank.host)
      await field(page, 'Fingerprint of its key').fill(bank.hostKey)
      await field(page, 'Folder').fill('from-bank')
      await field(page, 'Name').fill(bank.user)
      await secret(page, 'Password').fill(bank.password)
      await main(page).getByText('More, which few need').click()
      await field(page, 'Port').fill(String(bank.port))
      await expect(field(page, 'Endings of files that are not whole yet')).toHaveAccessibleDescription(/When nothing stands here, these are \.filepart, \.part, \.partial and \.tmp\./)
      await field(page, 'Second file that says that a file is whole').fill('{name}.ok')
      await expect(field(page, 'Seconds without a change before a file is fetched')).toHaveValue('')
    },
    kind: 'Server for files (SFTP)',
    state: 'Answers',
    answers: ['yes', 'yes', 'yes', 'yes', 'not_tested'],
    // what the bank still writes is not there yet, and the second file is in no list
    read: { operation: { files_in: '/', limit: 5 }, found: [expect.objectContaining({ name: 'payments.csv', whole: true })] },
    secret: { part: 'Password', right: ({ bank }) => bank.password, hasTwo: false },
    refused: { state: 'Sign-in refused', hears: 'not_sent sign_in_needed' },
  },
  'a program of the company': {
    name: 'functions',
    press: [['link', 'Action worker']],
    form: 'New connection: Action worker',
    async fill(page) {
      await field(page, 'Name 1').fill('computeTax')
      await field(page, 'Its secrets').fill('tariff-key')
      await secret(page, 'tariff-key').fill('of-the-tariff')
    },
    kind: 'Action worker',
    state: 'Does not answer',
    answers: ['no', 'not_tested', 'not_tested', 'not_tested', 'not_tested'],
    read: null,
    secret: { part: 'tariff-key', right: () => 'of-the-tariff-anew', hasTwo: false },
  },
}

/** From the list to a form, and what is typed there. */
async function fillIn(page: Page, systems: Systems, { press, form, name, fill }: Kind): Promise<void> {
  await main(page).getByRole('link', { name: 'Add a connection' }).click()
  for (const [role, name] of press) await main(page).getByRole(role, { name, exact: true }).click()
  await expect(heading(page, form)).toBeVisible()
  await settled(page)
  await field(page, 'Name of the connection').fill(name)
  await fill(page, systems)
}

for (const [title, kind] of Object.entries(KINDS)) {
  test(`${title}: added, tested, used, with a new secret beside the old one, and removed`, async ({ context, bench }) => {
    const { page, systems, reads, get } = await open(bench, context, 'tinworks')
    const { name, secret: its, read, refused } = kind
    const line = row(page, name)
    const agentGets = async (what: unknown) => read && expect(await reads(name, read.operation, read.input)).toEqual(what)
    await fillIn(page, systems, kind)
    await nothingIsCut(page)
    await expectAccessible(page)
    await confirm(page, 'Connect it')
    await expect(heading(page, name)).toBeVisible()
    await agentGets(read?.found)
    await expect(card(page, 'Test')).toContainText('Nobody has tested it yet.')
    await testNow(page)
    expect(await answers(page)).toEqual(kind.answers)
    // it "works" only when the sign-in is known to be right, or nobody signs in
    if (kind.answers[0] === 'yes') await expect(card(page, 'Test')).toContainText(`“${name}” ${kind.answers[2] === 'yes' ? 'works.' : 'answers. Nobody knows yet whether it takes the account.'}`)
    await expect(line).toContainText(kind.kind)
    await expect(line).toContainText(kind.state)
    await nothingIsCut(page)
    await expectAccessible(page)

    await button(page, 'Replace the secret').click()
    await expect(secret(page, its.part)).toBeFocused()
    await secret(page, its.part).fill('wrong')
    await expect(field(page, 'The one of before goes on')).toHaveCount(its.hasTwo ? 1 : 0)
    if (its.hasTwo) await field(page, 'The one of before goes on').selectOption('For 7 days')
    // the test asks with what is saved, and the dialog says what becomes of the one of before
    await expect(card(page, 'Test')).toContainText('You have changed this connection. The test asks with what is saved.')
    await button(page, 'Keep the new secret').click()
    await expect(dialog(page)).toContainText(its.hasTwo ? 'The one before goes on for 7 days, and is deleted then.' : 'The one before is deleted, and nobody can read it back.')
    await dialog(page).getByRole('button', { name: 'Go back' }).click()
    await confirm(page, 'Keep the new secret', null, 'Keep it')
    await expect(button(page, 'Replace the secret')).toBeVisible()
    await expect(card(page, 'Who changed what')).toContainText('Adam Admin gave a secret.')
    await expect(card(page, 'Test')).not.toContainText('The test asks with what is saved.')
    if (refused) {
      await testNow(page)
      await expect(card(page, 'Test').getByRole('alert')).toContainText(`The test of “${name}” found something wrong.`)
      expect((await answers(page))[2]).toBe('no')
      await expect(line).toContainText(refused.state)
    }
    if (its.hasTwo) {
      // the system does not know the new one yet, so agents go on with the one of before, until somebody ends it
      await agentGets(read?.found)
      if (refused) await expect(card(page, 'Test')).toContainText('The system refused the new secret. The one of before still works, until')
      await confirm(page, 'End it now', null, 'End it now')
      await expect(main(page)).toContainText('The secret of before has ended.')
      await expect(main(page)).not.toContainText('The one of before still works, until')
      await expect(card(page, 'Who changed what')).toContainText('Adam Admin ended the secret of before.')
    }
    if (refused) await agentGets(refused.hears)

    await settled(page)
    await button(page, 'Replace the secret').click()
    await secret(page, its.part).fill(its.right(systems))
    await field(page, 'Ends on').fill(inDays(5))
    await confirm(page, 'Keep the new secret', null, 'Keep it')
    await expect(main(page)).toContainText('Secret ends in 5 days')
    await testNow(page)
    expect(await answers(page)).toEqual(kind.answers)
    // one that does not answer is the worse news
    await expect(line).toContainText(kind.answers[0] === 'yes' ? 'Secret ends in 5 days' : kind.state)
    await agentGets(read?.found)
    // no secret of the three stands on the page, or in what the page was given
    const known = JSON.stringify(await get(`connections/${name}`)) + (await page.content())
    expect(known).not.toContain(its.right(systems))

    await remove(page, name)
    await agentGets('no connection')
    expect((await get('connections')).connections.map((one: { name: string }) => one.name)).toEqual(['ledgerly'])
  })
}

test('a service, a database and an MCP server one after the other: under two minutes for each, and agents use all three at once', async ({ context, bench }) => {
  const { page, systems, reads } = await open(bench, context, 'printworks')
  const { postgresql } = (await bench.tell('databases')) as { postgresql: { reads: { settings: Record<string, string | number>; secret: { password: string } } } }
  const began = Date.now()
  const http = KINDS['a service over HTTP']!
  await fillIn(page, systems, http)
  await confirm(page, 'Connect it')
  await expect(heading(page, http.name)).toBeVisible()
  await testNow(page)
  await expect(card(page, 'Test')).toContainText('“ledgerly-two” works.')

  await main(page).getByRole('link', { name: 'Add a connection' }).click()
  await main(page).getByRole('link', { name: 'Database', exact: true }).click()
  await main(page).getByRole('radio', { name: /^PostgreSQL/ }).check()
  await settled(page)
  const { settings } = postgresql.reads
  for (const [label, name] of [['Address', 'host'], ['Database', 'database'], ['User', 'user']] as const) await field(page, label).fill(String(settings[name]))
  await main(page).getByText('More: port, encryption and what few need').click()
  await field(page, 'Port').fill(String(settings.port))
  await field(page, 'Encryption').selectOption({ value: 'off' })
  await secret(page, 'Password').fill(postgresql.reads.secret.password)
  await field(page, 'Name of the connection').fill('stock')
  await button(page, 'Test now').click()
  await confirm(page, 'Keep it')
  await expect(heading(page, 'stock')).toBeVisible()

  await page.goto(`${bench.address}/areas/printworks/connections`)
  await main(page).getByRole('link', { name: 'Add a connection' }).click()
  await main(page).getByRole('link', { name: 'MCP server', exact: true }).click()
  await settled(page)
  await main(page).getByLabel(/^(Or an address|The address of the server)$/).fill(systems.parts.url)
  await button(page, 'Look at it').click()
  await main(page).getByRole('radio', { name: 'Key', exact: true }).check()
  await field(page, 'Key or token').fill(systems.parts.key)
  await page.keyboard.press('Enter')
  await button(page, 'Allow the 4 that only read').click()
  await field(page, 'Name of the connection').fill('parts')
  await field(page, REASON).fill('The team needs it')
  await button(page, 'Save the connection').click()
  await expect(heading(page, 'parts')).toBeVisible()

  expect(await reads(http.name, http.read!.operation)).toMatchObject({ items: [{ id: expect.any(String) }] })
  expect(await reads('stock', { query: 'select part as "part", price as "price" from parts.stock', limit: 1 })).toEqual([{ part: expect.any(String), price: expect.any(Number) }])
  expect(await reads('parts', { tool: 'part_stock', digest: systems.parts.digest }, { part: 'P-100' })).toMatchObject({ stock: expect.any(Number) })
  expect(Date.now() - began).toBeLessThan(60_000)

  await page.goto(`${bench.address}/areas/printworks/connections`)
  await expect(table(page).getByRole('rowheader')).toHaveText(['ledgerly', 'ledgerly-two', 'parts', 'stock'])
  for (const [name, what] of [['ledgerly-two', 'HTTP'], ['parts', 'MCP server'], ['stock', 'PostgreSQL']] as const) await expect(row(page, name)).toContainText(what)
  // each of them stands beside the list, with its own words
  await listed(page, 'parts').click()
  await expect(main(page).getByRole('link', { name: 'Open the whole page' })).toBeVisible()
  await testNow(page)
  await expect(card(page, 'Test')).toContainText(/It can read: \d+ tools, texts and prompts/)
  await listed(page, 'stock').click()
  await expect(card(page, 'Test')).toContainText('It can only read')
  await expectAccessible(page)
})

test('nothing yet, and whom to ask: the empty page says what to do first', async ({ context, bench }) => {
  for (const [roles, words] of [[['administrator'], 'Add the first one: a ready system, a service of your company, a database or an MCP server.'], [['operator'], 'An administrator of the area adds one.']] as const) {
    await bench.signInAs(context, 'Somebody New', { printworks: [...roles] })
    const page = await context.newPage()
    await page.route('**/areas/printworks/connections', (route) => (route.request().resourceType() === 'document' ? route.continue() : route.fulfill({ json: { connections: [], unused: [] } })))
    await page.goto(`${bench.address}/areas/printworks/connections`)
    await expect(main(page)).toContainText('There is no connection yet.')
    await expect(main(page)).toContainText(words)
    await expect(table(page)).toHaveCount(0)
    await nothingIsCut(page)
    await expectAccessible(page)
    await page.close()
  }
})

test('who sees what of a connection, on the page and at the routes', async ({ context, bench }) => {
  const { page: made, route } = await open(bench, context, 'coppersmith', 'connections/new-connection?kind=servicenow')
  await settled(made)
  await field(made, 'Name of the connection').fill('tickets')
  await KINDS.ServiceNow!.fill(made, (await bench.tell('systems')) as Systems)
  await confirm(made, 'Connect it')
  await expect(heading(made, 'tickets')).toBeVisible()
  await made.close()
  const headers = { origin: new URL(bench.address).origin }
  const one = `${route}/connections/tickets`
  /** What each route answers to this person: the list, one, its changes, a test, a new secret, its end, the old one, the change, taking over, a try, the forms. */
  const asks = async ({ request }: Page): Promise<number[]> => {
    const said = [
      await request.get(`${route}/connections`), await request.get(one), await request.get(`${one}/changes`),
      await request.post(`${one}/test`, { headers }),
      await request.put(`${one}/secret`, { headers, data: { parts: { password: 'of-nobody' } } }), await request.put(`${one}/secret/end`, { headers, data: { endsAt: null } }), await request.delete(`${one}/secret/old`, { headers }),
      await request.put(one, { headers, data: { kind: 'servicenow', settings: { url: 'https://example.com', sign_in: { basic: { user: 'x' } } }, secret: null, test: false, replaces: 1, reason: 'x' } }),
      await request.post(`${one}/take-over`, { headers, data: { replaces: null, reason: 'x' } }),
    ]
    return said.map((answer) => answer.status())
  }
  const [NO, YES] = [403, 200]
  const seen: Record<string, { mayRead: boolean; mayOpen: boolean; mayTest: boolean }> = {
    operator: { mayRead: true, mayOpen: true, mayTest: true },
    auditor: { mayRead: true, mayOpen: true, mayTest: false },
    builder: { mayRead: true, mayOpen: false, mayTest: false },
    approver: { mayRead: false, mayOpen: false, mayTest: false },
    // of a package alone
    'accounting-clerk': { mayRead: false, mayOpen: false, mayTest: false },
  }
  for (const [role, { mayRead, mayOpen, mayTest }] of Object.entries(seen)) {
    await bench.signInAs(context, `Some ${role}`, { coppersmith: [role] })
    const page = await context.newPage()
    const [reads, opens, tests] = [mayRead, mayOpen, mayTest].map((may) => (may ? YES : NO))
    expect([role, ...(await asks(page))]).toEqual([role, reads, opens, role === 'builder' ? YES : opens, tests, NO, NO, NO, NO, NO])
    await page.goto(`${bench.address}/areas/coppersmith/connections/all/tickets`)
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
    await expect(row(page, 'tickets')).toHaveCount(mayRead ? 1 : 0)
    await expect(listed(page, 'tickets')).toHaveCount(mayOpen ? 1 : 0)
    await expect(card(page, 'Test')).toHaveCount(mayOpen ? 1 : 0)
    if (mayOpen) await expect(main(page)).toContainText('svc.agents')
    else await expect(main(page)).not.toContainText('svc.agents')
    await expect(button(page, 'Test now')).toHaveCount(mayTest ? 1 : 0)
    for (const what of ['Replace the secret', 'Say when it ends', 'Remove', 'Save']) await expect(button(page, what)).toHaveCount(0)
    await expect(main(page).getByRole('link', { name: 'Add a connection' })).toHaveCount(0)
    await expect(main(page).getByRole('textbox')).toHaveCount(0)
    await page.close()
  }
  // for somebody of another area nothing of it is there, and nothing says that it is
  await bench.signInAs(context, 'Grace Other', { finance: ['administrator'] })
  const page = await context.newPage()
  expect(await asks(page)).toEqual(Array.from({ length: 9 }, () => 404))
  const nowhere = await (await page.request.get(one)).text()
  expect(nowhere).not.toMatch(/tickets|servicenow/i)
  await page.goto(`${bench.address}/areas/coppersmith/connections/all/tickets`)
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
  await expect(page.locator('body')).not.toContainText('svc.agents')
})

test('a name of the settings file is taken, and an administrator takes that connection over and gives it back', async ({ context, bench }) => {
  const { page, get } = await open(bench, context, 'basketry', 'connections/new-connection?kind=http')
  await settled(page)
  await field(page, 'Name of the connection').fill('ledgerly')
  await field(page, 'Address').fill('https://ledger.example.com')
  await main(page).getByRole('radio', { name: 'Nothing', exact: true }).check()
  await button(page, 'Connect it').click()
  await expect(main(page)).toContainText('The area has a connection with this name already.')
  await expect(field(page, 'Name of the connection')).toBeFocused()
  await button(page, 'Throw the change away').click()

  await main(page).getByRole('link', { name: 'All connections' }).click()
  await listed(page, 'ledgerly').click()
  await expect(main(page)).toContainText('It stands in the settings file of the Runtime.')
  await expect(main(page).getByRole('textbox')).toHaveCount(0)
  const { settings } = await get('connections/ledgerly')
  await confirm(page, 'Take it over', 'From now on on the page', 'Take it over')
  await hears(page, '“ledgerly” is taken over. This page changes it now.')
  await expect(field(page, 'Address')).toHaveValue(settings.url)
  await expect(card(page, 'Who changed what')).toContainText('Adam Admin took the connection over from the settings file.')
  expect(await get('connections/ledgerly')).toMatchObject({ from: 'page', isInFile: true, settings })
  await nothingIsCut(page)
  await expectAccessible(page)
  await confirm(page, 'Give it back', 'The file is right', 'Give it back now')
  await expect(main(page)).toContainText('It stands in the settings file of the Runtime.')
  await expect(card(page, 'Who changed what')).toContainText('Adam Admin gave the connection back to the settings file.')
  expect(await get('connections/ledgerly')).toMatchObject({ from: 'file', settings })
})

test('what a release needs is not removed, and the names of who works with it stand there as people wrote them', async ({ context, bench }) => {
  const [title, booker] = [`Köln „Süd“ 🚚 שלום <b>fett</b> ${'Ersatzteilversorgung'.repeat(8)}`.slice(0, 120), '<img src=x onerror=alert(1)> bucht zurück']
  const { page, systems, get } = await open(bench, context, 'coppersmith')
  await fillIn(page, systems, { ...KINDS['a service over HTTP']!, name: 'finance-system' })
  await confirm(page, 'Connect it')
  await expect(heading(page, 'finance-system')).toBeVisible()
  await bench.tell('bookings', { area: 'coppersmith', name: 'refunds-here', title: JSON.stringify(title), booker: JSON.stringify(booker), connection: 'finance-system', readers: 5 })
  await page.reload()
  await expect(row(page, 'finance-system')).toContainText(title)
  await expect(main(page).getByRole('link', { name: booker })).toBeVisible()
  await expect(main(page).getByRole('heading', { name: title })).toBeVisible()
  await expect(main(page).locator('img, b')).toHaveCount(0)
  await nothingIsCut(page)
  await settled(page)
  await button(page, 'Remove').click()
  await expect(dialog(page)).toContainText(`This package needs it: ${inItsPlace(title)}. As long as its version is active, it cannot be removed.`)
  await dialog(page).getByLabel(REASON).fill('Nobody needs it')
  await dialog(page).getByRole('button', { name: 'Remove it now' }).click()
  await expect(dialog(page).getByRole('alert')).toContainText(/./)
  await nothingIsCut(page)
  await page.keyboard.press('Escape')
  await expect(dialog(page)).toHaveCount(0)
  expect(await get('connections/finance-system')).toMatchObject({ from: 'page', secret: 'kept' })
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 700 })
    await nothingIsCut(page)
    await expectAccessible(page)
  }
  await main(page).getByRole('link', { name: 'All connections' }).click()
  await expect(row(page, 'finance-system')).toContainText(title)
  await nothingIsCut(page)
})

test('two tabs and a double press: one connection, one change, and both tabs show the same', async ({ context, bench }) => {
  const { page, systems, get } = await open(bench, context, 'basketry')
  const kind = { ...KINDS['a service over HTTP']!, name: 'twice' }
  const other = await context.newPage()
  await other.goto(page.url())
  await fillIn(page, systems, kind)
  await fillIn(other, systems, kind)
  await field(other, 'What a test reads').fill('/customers?limit=9')
  await settled(page)
  await button(page, 'Connect it').click()
  await dialog(page).getByLabel(REASON).fill('Pressed twice')
  // an answer that takes a while: the second press and Enter come before it
  let asked = 0
  await page.route('**/connections/twice', async (route) => {
    if (route.request().method() === 'PUT') asked++
    await new Promise((done) => setTimeout(done, 600))
    await route.continue()
  })
  await dialog(page).getByRole('button', { name: 'Save now' }).dblclick()
  await page.keyboard.press('Enter')
  await expect(heading(page, 'twice')).toBeVisible()
  expect(asked).toBe(1)
  await page.unrouteAll({ behavior: 'wait' })
  const changes = async () => (await get('connections/twice/changes')).changes.map((one: { what: string }) => one.what)
  expect((await changes()).toSorted()).toEqual(['added', 'secret_stored'])

  // the other tab does not know it yet. What it sends is refused, and nothing is written over
  await confirmOnly(other, 'Connect it', 'From the other tab')
  await expect(dialog(other).getByRole('alert')).toContainText(/./)
  expect((await changes()).toSorted()).toEqual(['added', 'secret_stored'])
  await dialog(other).getByRole('button', { name: 'Go back' }).click()
  await expect(field(other, 'What a test reads')).toHaveValue('/customers?limit=9')
  expect((await get('connections/twice')).settings.test_path).toBe('/customers?limit=1')
  await button(other, 'Throw the change away').click()
  await main(other).getByRole('link', { name: 'All connections' }).click()
  await expect(listed(other, 'twice')).toBeVisible()

  // Back and Forward go from one connection to the next, and a reload stays there
  await listed(page, 'ledgerly').click()
  await expect(heading(page, 'ledgerly')).toBeVisible()
  await page.goBack()
  await expect(heading(page, 'twice')).toBeVisible()
  await page.goForward()
  await expect(heading(page, 'ledgerly')).toBeVisible()
  await page.goBack()
  await page.reload()
  await expect(heading(page, 'twice')).toBeVisible()

  // the list goes away when the window becomes narrower, and what somebody has typed stays, also the secret
  await button(page, 'Replace the secret').click()
  await secret(page, 'Key').fill('typed-already')
  await field(page, 'The one of before goes on').selectOption('For 30 days')
  await field(page, 'What a test reads').fill('/customers?limit=2')
  for (const width of [900, 1280]) {
    await page.setViewportSize({ width, height: 800 })
    await expect(table(page)).toHaveCount(width === 900 ? 0 : 1)
    await expect(secret(page, 'Key')).toHaveValue('typed-already')
    await expect(field(page, 'What a test reads')).toHaveValue('/customers?limit=2')
  }
  await field(page, 'What a test reads').fill('/customers?limit=1')
  await expect(field(page, 'The one of before goes on')).toHaveValue('30')
  // another connection, and back again: the secret is gone, and it stands nowhere
  await listed(page, 'ledgerly').click()
  await expect(heading(page, 'ledgerly')).toBeVisible()
  await page.goBack()
  await expect(button(page, 'Replace the secret')).toBeVisible()
  await expect(secret(page, 'Key')).toHaveCount(0)
})

test('a wrong key at a system that also answers strangers: nobody calls it a connection that works, and the page says how to find out', async ({ context, bench }) => {
  const { page, systems } = await open(bench, context, 'coppersmith')
  const kind = KINDS['a service over HTTP']!
  await fillIn(page, { ...systems, ledgerly: { ...systems.ledgerly, key: 'wrong' } }, { ...kind, name: 'open-door' })
  await field(page, 'What a test reads').fill('')
  await confirm(page, 'Connect it')
  await expect(heading(page, 'open-door')).toBeVisible()
  await testNow(page)
  expect(await answers(page)).toEqual(['yes', 'not_tested', 'not_tested', 'not_tested', 'not_tested'])
  await expect(card(page, 'Test')).toContainText('“open-door” answers. Nobody knows yet whether it takes the account.')
  await expect(card(page, 'Test')).not.toContainText('“open-door” works.')
  await expect(card(page, 'Test')).toContainText('write something that needs the sign-in into “What a test reads”, under “Its own authority, a description and limits”')

  await main(page).locator('summary').filter({ hasText: 'Its own authority, a description and limits' }).click()
  await field(page, 'What a test reads').fill('/customers?limit=1')
  await confirm(page, 'Save')
  await testNow(page)
  expect(await answers(page)).toEqual(['yes', 'not_tested', 'no', 'not_tested', 'not_tested'])
  // the line is not encrypted, and the no to the key changes nothing about that
  await expect(card(page, 'Test')).toContainText('The line is not encrypted, so there is no certificate')
  await remove(page, 'open-door')
})

test('a test that takes long, one without an answer, and a secret of which nobody knows whether it arrived', async ({ context, bench }) => {
  const { page, systems, get } = await open(bench, context, 'coppersmith')
  await fillIn(page, systems, { ...KINDS['a service over HTTP']!, name: 'slow-one' })
  await confirm(page, 'Connect it')
  await expect(heading(page, 'slow-one')).toBeVisible()
  await settled(page)
  const tests = '**/connections/slow-one/test'
  await page.route(tests, async (route) => {
    await new Promise((done) => setTimeout(done, 5000))
    await route.continue()
  })
  await button(page, 'Test now').click()
  await expect(card(page, 'Test')).toContainText('The Runtime asks')
  await expect(button(page, 'Test now')).toBeDisabled()
  await expect(card(page, 'Test')).toContainText('“slow-one” works.')
  await page.unroute(tests)

  await page.route(tests, (route) => route.abort())
  await button(page, 'Test now').click()
  await expect(card(page, 'Test').getByRole('alert')).toContainText(/./)
  await page.unroute(tests)
  await page.route(tests, (route) => route.fulfill({ status: 500, json: { error: { code: 'internal', message: 'x', requestId: 'req-1' } } }))
  await button(page, 'Test now').click()
  await expect(card(page, 'Test')).toContainText('req-1')
  await page.unroute(tests)

  // the line is gone behind the secret: it arrived, and the page cannot know that
  const secrets = '**/connections/slow-one/secret'
  await page.route(secrets, async (route) => {
    await route.fetch()
    await route.abort()
  })
  await button(page, 'Replace the secret').click()
  await secret(page, 'Key').fill(systems.ledgerly.key)
  await confirmOnly(page, 'Keep the new secret', null, 'Keep it')
  await expect(dialog(page)).toContainText('No answer came, so nobody knows whether the secret arrived. Send it once more: that does no harm.')
  await page.unroute(secrets)
  await dialog(page).getByRole('button', { name: 'Keep it' }).click()
  await expect(dialog(page)).toHaveCount(0)
  await expect(button(page, 'Replace the secret')).toBeVisible()
  expect(await get('connections/slow-one')).toMatchObject({ secret: 'kept' })
  await testNow(page)
  await expect(card(page, 'Test')).toContainText('“slow-one” works.')

  // the sign-in ends while somebody types
  await field(page, 'What a test reads').fill('/customers?limit=3')
  const cookies = await context.cookies()
  await settled(page)
  await button(page, 'Save').click()
  await dialog(page).getByLabel(REASON).fill('After a break')
  // at the last moment: the page asks for the stops now and then, and hears of it there too
  await context.clearCookies()
  await dialog(page).getByRole('button', { name: 'Save now' }).click()
  await expect(page.getByRole('dialog').last()).toContainText(/[Ss]ign/)
  await context.addCookies(cookies)
  await dialog(page).getByRole('button', { name: 'Save now' }).click()
  await hears(page, 'It is saved, and holds within five seconds.')
  expect((await get('connections/slow-one')).settings.test_path).toBe('/customers?limit=3')
})

test('from the area for tests to the one with real cases: the settings come along, the secret stays', async ({ context, bench }) => {
  const { page, systems, reads } = await open(bench, context, 'printworks')
  const kind = { ...KINDS['a service over HTTP']!, name: 'to-copy' }
  await fillIn(page, systems, kind)
  await confirm(page, 'Connect it')
  await expect(heading(page, 'to-copy')).toBeVisible()
  // in the one other area that this person looks after
  await bench.signInAs(context, 'Bea Both', { printworks: ['administrator'], coppersmith: ['administrator'], basketry: ['operator'] })
  await page.reload()
  await expect(main(page).getByRole('link', { name: 'Copy to Basketry' })).toHaveCount(0)
  await main(page).getByRole('link', { name: 'Copy to Coppersmith' }).click()
  await expect(main(page)).toContainText('Copied from “to-copy” in Printworks, without its secret.')
  await expect(field(page, 'Name of the connection')).toHaveValue('to-copy')
  await expect(field(page, 'Address')).toHaveValue(systems.ledgerly.url)
  await expect(field(page, 'Name of the header')).toHaveValue('X-Api-Key')
  await expect(secret(page, 'Key')).toHaveValue('')
  await expect(page.locator('body')).not.toContainText(systems.ledgerly.key)
  await expectAccessible(page)
  await settled(page)
  await button(page, 'Connect it').click()
  await expect(secret(page, 'Key')).toBeFocused()
  await secret(page, 'Key').fill(systems.ledgerly.key)
  await confirm(page, 'Connect it')
  await expect(page).toHaveURL(/\/areas\/coppersmith\/connections\/all\/to-copy$/)
  expect(await bench.tell('reads', { area: 'coppersmith', connection: 'to-copy', operation: kind.read!.operation, input: {} })).toMatchObject({ items: [{ id: expect.any(String) }] })
  // the first one is as it was
  expect(await reads('to-copy', kind.read!.operation)).toMatchObject({ items: [{ id: expect.any(String) }] })
})

test('with the keyboard alone: add, test, a new secret, the old one ends, and remove', async ({ context, bench }) => {
  const { page, systems } = await open(bench, context, 'basketry')
  // in a field for a day, the browser itself shows which part of it has the keyboard
  const isSeen = () => page.evaluate(() => document.activeElement!.matches(':focus-visible, [type=date]'))
  /** Tab by tab to something with this name, as somebody does who sees where they are. */
  const tabTo = async (name: string | RegExp, role: 'button' | 'link' | 'textbox' | 'radio' = 'button') => {
    const wanted = page.getByRole(role, { name, exact: true }).first()
    // behind the last one comes the browser itself, and then the first one again
    await walkTo(page, wanted, { each: async () => expect([name, (await isSeen()) || (await page.evaluate(() => document.activeElement === document.body))]).toEqual([name, true]) })
  }
  const press = async (name: string | RegExp, role: 'button' | 'link' = 'button') => {
    await tabTo(name, role)
    await page.keyboard.press('Enter')
  }
  const type = async (label: string, text: string) => {
    await walkTo(page, field(page, label), { presses: 60 })
    await page.keyboard.type(text)
  }
  await press(/Add a connection$/, 'link')
  await press('ServiceNow', 'link')
  await expect(heading(page, 'New connection: ServiceNow')).toBeFocused()
  await settled(page)
  await page.keyboard.press('Tab')
  await expect(field(page, 'Name of the connection')).toBeFocused()
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.type('by-hand')
  await type('Address', systems.servicely.url)
  await type('Name', systems.servicely.user)
  await type('Password, never shown again', systems.servicely.password)
  await press('Connect it')
  await expect(dialog(page).getByLabel(REASON)).toBeFocused()
  // Escape closes what was opened last, and the keyboard is where it was
  await page.keyboard.press('Escape')
  await expect(dialog(page)).toHaveCount(0)
  await expect(button(page, 'Connect it')).toBeFocused()
  await page.keyboard.press('Enter')
  await page.keyboard.type('With the keyboard')
  await press('Save now')
  await expect(heading(page, 'by-hand')).toBeFocused()
  await settled(page)
  await press('Test now')
  await expect(card(page, 'Test')).toContainText('“by-hand” works.')
  expect(await isSeen()).toBe(true)
  await press('Replace the secret')
  await expect(secret(page, 'Password')).toBeFocused()
  await page.keyboard.type(systems.servicely.password)
  await press('Keep the new secret')
  await press('Keep it')
  await expect(dialog(page)).toHaveCount(0)
  expect(await isSeen()).toBe(true)
  await press('Say when it ends')
  await page.keyboard.press('Escape')
  await press('Remove')
  await page.keyboard.type('Nobody needs it')
  await press('Remove it now')
  await expect(heading(page, 'Connections')).toBeFocused()
  await expect(listed(page, 'by-hand')).toHaveCount(0)
})

/** One of each kind stands in the settings file of this area, and each kind has its form. */
const PLACES = ['connections', 'connections?list=ready&system=todoist', ...['shop', 'orders-old', 'tickets', 'to-dos', 'functions'].map((name) => `connections/all/${name}`), 'connections/new-connection', ...['http', 'servicenow', 'sharepoint', 'worker', 'app&app=todoist', 'app&app=salesforce', 'app&app=google-workspace'].map((kind) => `connections/new-connection?kind=${kind}`)]
for (const [width, height, colorScheme, locale] of [[1440, 900, 'light', 'de-DE'], [1280, 800, 'dark', 'en-US'], [640, 450, 'light', 'en-US'], [390, 844, 'dark', 'de-DE'], [320, 568, 'light', 'de-DE']] as const) {
  test(`${width} pixels wide, ${colorScheme}, ${locale}: every kind and every form, and nothing is cut`, async ({ browser, bench }) => {
    const context = await browser.newContext({ viewport: { width, height }, colorScheme, locale, ...(width < 500 && { hasTouch: true, isMobile: true }) })
    const { page } = await open(bench, context, 'bellfoundry')
    for (const place of ['connections', 'connections/all/shop']) {
      // Playwright's WebKit loses its cookies when a page is left while its requests begin
      await page.waitForLoadState('networkidle')
      await page.goto(`${bench.address}/areas/bellfoundry/${place}`)
      // on a phone the page of one connection has no list beside it
      if (place !== 'connections' && width < 1200) continue
      const list = main(page).getByRole('table')
      await expect(list.getByRole('row').nth(1)).toBeVisible()
      expect(await brokenNames(list)).toEqual([])
    }
    await page.waitForLoadState('networkidle')
    for (const place of PLACES) {
      await page.goto(`${bench.address}/areas/bellfoundry/${place}`)
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
      await expect(main(page).getByRole('heading', { level: 1 })).toBeVisible()
      await page.waitForLoadState('networkidle')
      // what is folded away too
      const folds = main(page).locator('details:not([open]) > summary')
      for (let left = await folds.count(); left > 0; left--) await folds.first().click()
      await nothingIsCut(page)
      // words, never the settings as programs write them
      await expect(main(page)).not.toContainText(/\[object|\{"|connect\.|connections\.\w/)
      // every button is large enough for a thumb
      if (width < 500) {
        const small = await main(page).evaluate((node) => [...node.querySelectorAll('button, input:not([type=radio], [type=checkbox], [type=file]), select, textarea')].filter((one) => one.clientHeight > 0 && one.getBoundingClientRect().height < 43.5).map((one) => one.outerHTML.slice(0, 160)))
        expect([place, small]).toEqual([place, []])
      }
      await expectAccessible(page)
    }
    await context.close()
  })
}

test('the secret of its events: given, replaced with some days for the one of before, and ended; and the way there from a problem', async ({ context, bench }) => {
  const { page, systems, get } = await open(bench, context, 'coppersmith')
  const kind = { ...KINDS['a ready system']!, name: 'told' }
  await fillIn(page, systems, kind)
  await confirm(page, 'Connect it')
  await expect(heading(page, 'told')).toBeVisible()
  const ofEvents = card(page, 'Secret of its events')
  const typed = ofEvents.getByLabel(/^Secret of its events/)
  await expect(ofEvents).toContainText('Nobody has given it yet. Until then the Runtime refuses the events of this system and only asks it what is new.')
  await settled(page)
  await ofEvents.getByRole('button', { name: 'Give the secret' }).click()
  // nothing typed, and a day that is over
  await expect(ofEvents.getByLabel('The one of before goes on')).toHaveCount(0)
  await ofEvents.getByLabel('Ends on').fill(inDays(-3))
  await ofEvents.getByRole('button', { name: 'Keep the new secret' }).click()
  await expect(typed).toBeFocused()
  await expect(ofEvents.locator('[aria-invalid=true]')).toHaveCount(2)
  await expectAccessible(page)
  // everybody could guess one that is so short, and only the Runtime knows that
  await typed.fill('too-short')
  await ofEvents.getByLabel('Ends on').fill(inDays(9))
  await ofEvents.getByRole('button', { name: 'Keep the new secret' }).click()
  await expect(ofEvents).toContainText('The secret of the events has fewer than 24 bytes, so everybody could guess it.')
  await expect(ofEvents).not.toContainText('Something went wrong')
  await expect(typed).toBeFocused()
  await expect(ofEvents.getByLabel('Ends on')).toHaveValue(inDays(9))
  await typed.fill('first-of-the-events-0123456789')
  await ofEvents.getByRole('button', { name: 'Keep the new secret' }).click()
  await expect(ofEvents).toContainText('It is kept, and nobody can read it.')
  await expect(ofEvents).toContainText('It ends on')
  await expect(ofEvents).toContainText('The new secret is kept.')

  // another administrator writes another day while this one still types: nothing is overwritten, and the new day stands there (#2215)
  await ofEvents.getByRole('button', { name: 'Change the day' }).click()
  await ofEvents.getByLabel('Ends on').fill(inDays(20))
  const end = `${page.url().replace('/areas/', '/api/v1/areas/').replace('/connections/all/', '/connections/').replace(/[?#].*$/, '')}/secret/end`
  const theirs = new Date(Date.now() + 40 * 86_400_000).toISOString()
  expect((await page.request.put(end, { headers: { origin: new URL(page.url()).origin }, data: { endsAt: theirs, part: 'events' } })).status()).toBe(204)
  await ofEvents.getByRole('button', { name: 'Keep this day' }).click()
  await expect(ofEvents).toContainText('Somebody else was faster')
  // the day in the time zone of the area, as `inDays`
  await expect(ofEvents).toContainText(new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone: 'Asia/Tokyo' }).format(new Date(theirs)))
  await ofEvents.getByRole('button', { name: 'Change the day' }).click()
  await ofEvents.getByLabel('Ends on').fill(inDays(20))
  await ofEvents.getByRole('button', { name: 'Keep this day' }).click()
  await expect(ofEvents).toContainText('The day is kept.')

  await ofEvents.getByRole('button', { name: 'Replace the secret' }).click()
  await typed.fill('second-of-the-events-0123456789')
  await expect(ofEvents).toContainText('What the system signs with it is taken, too, until it signs with the new one.')
  await ofEvents.getByLabel('The one of before goes on').selectOption('For 7 days')
  await nothingIsCut(page)
  await expectAccessible(page)
  await ofEvents.getByRole('button', { name: 'Keep the new secret' }).click()
  await expect(ofEvents).toContainText('The one of before goes on until')
  await expect(ofEvents).toContainText('Nobody has said when it ends.')
  await ofEvents.getByRole('button', { name: 'End it now' }).click()
  await expect(page.getByRole('dialog')).toContainText('what the system signs with the one of before is refused')
  await expectAccessible(page)
  await page.getByRole('dialog').getByRole('button', { name: 'End it now' }).click()
  await expect(ofEvents).not.toContainText('The one of before goes on until')
  expect(JSON.stringify(await get('connections/told')) + (await page.content())).not.toMatch(/(first|second)-of-the-events/)
  await expectAccessible(page)

  for (const [code, about] of [['connection.refused', { connection: 'told' }], ['secret.new_refused', { secret: 'told' }]] as const) await bench.tell('trouble', { area: 'coppersmith', code, about, message: `The system does not take the secret of "told" (${code}).` })
  for (const code of ['connection.refused', 'secret.new_refused']) {
    await page.goto(`${bench.address}/areas/coppersmith/problems`)
    await main(page).getByRole('listitem').filter({ hasText: code }).getByRole('link', { name: 'To the connection' }).click()
    await expect(heading(page, 'told')).toBeVisible()
  }
})

test('Google Workspace with a service account: the form asks for the list and the key file, and agents reach nobody who is not on the list', async ({ context, bench }) => {
  const { page, systems: { google }, reads, get } = await open(bench, context, 'tinworks', 'connections/new-connection?kind=app&app=google-workspace')
  const names = field(page, 'In whose names it works')
  const key = secret(page, 'Key of the service account (JSON)')
  const meetings = (person: string) => reads('office', { app: 'google-workspace', action: 'find-events', version: '1' }, { person, from: '2027-01-11T08:00:00Z', until: '2027-01-12T08:00:00Z' })
  await settled(page)
  await field(page, 'Name of the connection').fill('office')
  await main(page).getByRole('radio', { name: 'Service account', exact: true }).check()
  await expect(main(page)).toContainText('Its key reaches everybody in your organisation: only the Runtime holds it to your list.')
  await main(page).getByText('More, which few need').click()
  await field(page, 'Address of a made-up copy').fill(google.url)
  await main(page).getByRole('checkbox', { name: 'Tests of packages and drafts may use it too' }).check()

  // without a list, and with what is no key file
  await key.fill('{"type": "authorized_user"}')
  await button(page, 'Connect it').click()
  await expect(names).toBeFocused()
  await names.fill('service-desk@fabrikam.test\nmember@acme.test')
  await confirmOnly(page, 'Connect it')
  await expect(dialog(page).getByRole('alert')).toContainText('This secret does not fit, so nothing was saved.')
  await expect(dialog(page).getByRole('alert')).toContainText('neither a private JSON Web Key nor the key file of an account')
  await expectAccessible(page)
  await dialog(page).getByRole('button', { name: 'Go back' }).click()
  await nothingIsCut(page)

  // how Google tells by itself what is new is folded away, and nobody has to know it
  await expect(main(page).getByText('So that the system tells by itself what is new. Without it, the Runtime asks for it.')).toBeVisible()
  await key.fill(google.key)
  await confirm(page, 'Connect it')
  await expect(heading(page, 'office')).toBeVisible()
  await expect(names).toHaveValue('service-desk@fabrikam.test\nmember@acme.test')
  expect((await get('connections/office')).settings).toEqual({ app: 'google-workspace', sign_in: { service_account: { acts_for: ['service-desk@fabrikam.test', 'member@acme.test'] } }, made_up: google.url })
  await testNow(page)
  await expect(card(page, 'Test')).toContainText('“office” works.')
  expect(await meetings('member@acme.test')).toEqual(expect.any(Array))
  // Google itself would give this one, too
  expect(await meetings('editor@acme.test')).toContain('value_not_allowed')
  expect(JSON.stringify(await get('connections/office')) + (await page.content())).not.toContain('PRIVATE KEY')
  await remove(page, 'office')
})

test('Microsoft 365 as a program: the form asks for the mailboxes, and agents reach none that is not on the list', async ({ context, bench }) => {
  const { page, systems: { microsoft }, reads, get } = await open(bench, context, 'tinworks', 'connections/new-connection?kind=app&app=microsoft-365')
  const mailboxes = field(page, 'Mailboxes in which it works')
  const mails = (mailbox?: string) => reads('mails', { app: 'microsoft-365', action: 'find-folders', version: '1' }, { ...(mailbox && { mailbox }) })
  await settled(page)
  await field(page, 'Name of the connection').fill('mails')
  await main(page).getByRole('radio', { name: /Each person/ }).check()
  await expect(mailboxes).toHaveCount(0)
  await expect(field(page, 'Shared mailboxes beside the own one')).toBeVisible()
  await main(page).getByRole('radio', { name: 'Program', exact: true }).check()
  await expect(mailboxes).toBeVisible()
  await main(page).getByText('More, which few need').click()
  await field(page, 'Address of a made-up copy').fill(microsoft.url)
  await main(page).getByRole('checkbox', { name: 'Tests of packages and drafts may use it too' }).check()
  await field(page, 'Client ID, or application ID').fill(microsoft.client)
  await main(page).getByLabel(/^Tenant of your company/).fill(microsoft.tenant)
  await secret(page, 'Client secret').fill(microsoft.key)
  await mailboxes.fill('invoices@fabrikam.test\nno address')
  await confirmOnly(page, 'Connect it')
  await expect(dialog(page).getByRole('alert')).toContainText('address')
  await dialog(page).getByRole('button', { name: 'Go back' }).click()
  await mailboxes.fill('invoices@fabrikam.test')
  await expectAccessible(page)
  await nothingIsCut(page)
  await confirm(page, 'Connect it')
  await expect(heading(page, 'mails')).toBeVisible()
  await testNow(page)
  await expect(card(page, 'Test')).toContainText('“mails” works.')
  // the first mailbox is meant when nothing names one
  expect(await mails()).toEqual(await mails('invoices@fabrikam.test'))
  // the rights of the program would open this one, too
  expect(await mails('service-desk@fabrikam.test')).toContain('value_not_allowed')
  expect(JSON.stringify(await get('connections/mails')) + (await page.content())).not.toContain(microsoft.key)
  await remove(page, 'mails')
})

/** Those where the company registers an app of its own, and an administrator agrees over there in a browser: what an agent reads afterwards. */
const AGREED: Record<string, [action: string, input: object]> = {
  linkedin: ['find-pages-i-look-after', {}], x: ['read-mentions', {}], youtube: ['list-videos-of-channel', {}], instagram: ['list-posts', {}],
}
for (const [app, [action, input]] of Object.entries(AGREED)) {
  test(`${app}: from the empty form to an account that somebody agreed with over there, a test and a first answer, in under three minutes`, async ({ context, bench }) => {
    const { page, systems: { work }, reads, get } = await open(bench, context, 'tinworks', `connections/new-connection?kind=app&app=${app}`)
    const began = Date.now()
    const [form, name, [client, key]] = [main(page), `own-${app}`, work.apps[app]!]
    await settled(page)
    await field(page, 'Name of the connection').fill(name)
    const ofArea = form.getByRole('radio', { name: 'One account for the area', exact: true })
    if (await ofArea.count()) await ofArea.check()
    // what has to be typed over there stands here to copy
    await expect(form).toContainText(`${bench.address}/connect/callback`)
    await field(page, 'Client ID, or application ID').fill(client)
    await secret(page, 'Client secret').fill(key)
    await form.getByText('More, which few need').click()
    await field(page, 'Address of a made-up copy').fill(work.url)
    await form.getByRole('checkbox', { name: 'Tests of packages and drafts may use it too' }).check()
    await expectAccessible(page)
    for (const width of [390, 320, 1280]) {
      await page.setViewportSize({ width, height: 900 })
      await nothingIsCut(page)
    }
    await confirm(page, 'Connect it')
    await expect(main(page)).toContainText('No account is connected yet.')
    await main(page).getByRole('link', { name: 'Connect an account' }).click()
    await page.getByRole('button').click()
    await page.getByRole(app === 'youtube' ? 'button' : 'link', { name: /Mia/ }).click()
    await expect(main(page)).toContainText(/Adam Admin connected it on /)
    await page.goto(`${bench.address}/areas/tinworks/connections/all/${name}`)
    await testNow(page)
    await expect(card(page, 'Test')).toContainText(`“${name}” works.`)
    expect(((await reads(name, { app, action, version: '1', limit: 5 }, input)) as unknown[]).length).toBeGreaterThan(0)
    expect(Date.now() - began).toBeLessThan(180_000)
    expect(JSON.stringify(await get(`connections/${name}`)) + (await page.content())).not.toContain(key)
    await remove(page, name)
  })
}

test('messages and dates: Discord and Calendly with a key, only into the channels of the form, and Slack as the bot that people know already', async ({ context, bench }) => {
  const { page, systems: { messages }, reads, get } = await open(bench, context, 'tinworks', 'connections/new-connection?kind=app&app=discord')
  const form = async (app: string, name: string) => {
    await page.goto(`${bench.address}/areas/tinworks/connections/new-connection?kind=app&app=${app}`)
    await settled(page)
    await field(page, 'Name of the connection').fill(name)
  }
  const madeUp = async () => {
    await main(page).getByText('More, which few need').click()
    await field(page, 'Address of a made-up copy').fill(messages.url)
    await main(page).getByRole('checkbox', { name: 'Tests of packages and drafts may use it too' }).check()
  }
  await form('discord', 'community')
  await madeUp()
  await secret(page, 'Token of a bot').fill(messages.discord)
  // one list for everything that writes there, and each action can have its own
  const all = main(page).getByLabel(/^Only these for “channel”, in all \d+ actions that have it$/)
  await expect(all).toHaveAccessibleDescription(/Nothing goes there before a line stands here\. What lies in one of them may go too/)
  await main(page).getByRole('button', { name: '“channel”: a list for each action by itself' }).click()
  await expect(field(page, '“Send a message to a channel”: only these for “channel”')).toBeFocused()
  await field(page, '“Send a file to a channel”: only these for “channel”').fill(messages.channel)
  await main(page).getByRole('button', { name: /^“channel”: one list for all \d+ actions$/ }).click()
  await expect(all).toBeFocused()
  await expect(all).toHaveValue(messages.channel)
  await expectAccessible(page)
  await nothingIsCut(page)
  await confirm(page, 'Connect it')
  await testNow(page)
  await expect(card(page, 'Test')).toContainText('“community” works.')
  expect(await reads('community', { app: 'discord', action: 'read-messages', version: '1', limit: 5 }, { channel: messages.channel })).toEqual([])
  await remove(page, 'community')

  await form('calendly', 'dates')
  await madeUp()
  await main(page).getByRole('radio', { name: 'Key', exact: true }).check()
  await secret(page, 'Personal access token').fill(messages.calendly)
  await confirm(page, 'Connect it')
  await testNow(page)
  await expect(card(page, 'Test')).toContainText('“dates” works.')
  expect(await reads('dates', { app: 'calendly', action: 'list-date-types', version: '1', limit: 5 })).toEqual(expect.arrayContaining([expect.objectContaining({ type: expect.any(String) })]))
  expect(JSON.stringify(await get('connections/dates')) + (await page.content())).not.toContain(messages.calendly)
  await remove(page, 'dates')

  // no second key, no right that a bot cannot have, and a sentence when the channel is not there
  await form('slack', 'chat')
  await main(page).getByRole('radio', { name: 'The bot of the channel' }).check()
  await expect(main(page).getByLabel(/never shown again/)).toHaveCount(0)
  await expect(main(page).getByText('channels:history,')).toBeVisible()
  await expect(main(page).getByText(/search:read/)).toHaveCount(0)
  await expectAccessible(page)
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 800 })
    await nothingIsCut(page)
  }
  await page.setViewportSize({ width: 1280, height: 800 })
  await confirm(page, 'Connect it')
  await testNow(page)
  await expect(card(page, 'Test')).toContainText('the bot of the channel "slack"')
  await remove(page, 'chat')
})

test('Docusign as a program: it makes the key itself, and the connection works after its user has agreed at the address on the page', async ({ context, bench }) => {
  const { page, systems: { docusign }, get } = await open(bench, context, 'tinworks', 'connections/new-connection?kind=app&app=docusign')
  const form = main(page)
  await settled(page)
  await field(page, 'Name of the connection').fill('contracts')
  await form.getByRole('radio', { name: 'Program with a key', exact: true }).check()
  await expect(form).toContainText('press “Generate RSA” there')
  await expect(form).toContainText(`${bench.address}/connect/callback`)
  await expect(form).not.toContainText('certificate.pem')
  await expect(form.getByLabel(/^Password of the key/)).toHaveCount(0)
  const notYet = form.getByText('The address stands here as soon as')
  const address = form.getByRole('group', { name: 'Address on which the user agrees' })
  await expect(notYet).toBeVisible()
  await expect(address).toHaveCount(0)
  await form.getByLabel(/^Host of the account/).fill(docusign.host)
  await form.getByLabel(/^API Account ID/).fill(docusign.account)
  await field(page, 'Client ID, or application ID').fill(docusign.client)
  await expect(notYet).toBeVisible()
  // no host of the sign-in, so nobody is sent there
  await form.getByLabel(/^Host of the sign-in/).fill('https://elsewhere.example/x?')
  await expect(address).toHaveCount(0)
  await form.getByLabel(/^Host of the sign-in/).fill(docusign.signIn)
  await expect(address).toHaveText(`https://${docusign.signIn}/oauth/auth?response_type=code&scope=signature%20impersonation&client_id=${docusign.client}&redirect_uri=${encodeURIComponent(`${bench.address}/connect/callback`)}`)
  await expect(notYet).toHaveCount(0)
  await form.getByLabel(/^User ID of the user/).fill(docusign.user)
  await form.getByText('More, which few need').click()
  await field(page, 'Address of a made-up copy').fill(docusign.url)
  await form.getByRole('checkbox', { name: 'Tests of packages and drafts may use it too' }).check()
  const { private_key: key } = await (await page.request.post(`${docusign.url}/_dev/docusign/rsa_key`)).json()
  await form.getByLabel(/^Private key/).fill(key)
  await expectAccessible(page)
  for (const width of [390, 320, 1280]) {
    await page.setViewportSize({ width, height: 900 })
    await nothingIsCut(page)
  }
  await confirm(page, 'Connect it')
  await testNow(page)
  await expect(card(page, 'Test')).toContainText('has not agreed over there that this client works in its name')
  // the user opens the address in a browser of their own
  const theirs = await context.newPage()
  await theirs.goto((await address.textContent())!)
  await theirs.getByText(/^Eddie Editor/).click()
  await expect(theirs.getByRole('heading', { name: 'This took too long' })).toBeVisible()
  await theirs.close()
  await testNow(page)
  await expect(card(page, 'Test')).toContainText('“contracts” works.')
  expect(JSON.stringify(await get('connections/contracts')) + (await page.content())).not.toContain(key.split('\n')[1])
  await remove(page, 'contracts')
})

/** The systems for issues, pages and tasks, and those for a visit: what the form of each asks for beside its key, and what an agent reads there. */
const WORK: Array<{ app: string; key: string; /** What else the secret has, and how it is called in `keys`. */ also?: [label: string, name: string]; fields?(systems: Systems['work']): Record<string, string>; read: [action: string, input: object] }> = [
  { app: 'jira', key: 'API token of a service account', fields: ({ atlassian }) => ({ 'Cloud ID of your site': atlassian, 'Name in the address of your Jira': 'acme' }), read: ['find-issues', { project: ['PAY'] }] },
  { app: 'jira-data-center', key: 'Personal access token', fields: ({ jiraHost }) => ({ 'Address of your Jira': jiraHost }), read: ['find-issues', { project: ['PAY'] }] },
  { app: 'confluence', key: 'API token of a service account', fields: ({ atlassian }) => ({ 'Cloud ID of your site': atlassian, 'Name in the address of your Confluence': 'acme' }), read: ['find-pages', { space: 'OPS' }] },
  { app: 'confluence-data-center', key: 'Personal access token', fields: ({ confluenceHost }) => ({ 'Address of your Confluence': confluenceHost }), read: ['find-pages', { space: 'OPS' }] },
  { app: 'github', key: 'Fine-grained personal access token', read: ['read-comments', { repo: 'acme/shop', issue: 2 }] },
  { app: 'linear', key: 'Personal API key', read: ['find-issues', { team: 'ENG' }] },
  { app: 'asana', key: 'Personal access token', fields: ({ asana }) => ({ 'Number of your workspace': asana }), read: ['find-tasks', { project: 'Website' }] },
  { app: 'trello', key: 'Token of your Trello app', fields: ({ trello }) => ({ 'API key of your Trello app': trello }), read: ['find-cards', { board: 'Website' }] },
  { app: 'clickup', key: 'Personal API token', fields: ({ clickup }) => ({ 'Number of your workspace': clickup }), read: ['find-tasks', { list: 'Shop' }] },
  { app: 'notion', key: 'Token of a connection', read: ['find-pages', { words: 'Handbook' }] },
  { app: 'google-maps', key: 'API key', fields: () => ({ 'Google Cloud project': 'acme-maps-2027' }), read: ['find-address', { address: 'Domkloster 4, 50667 Köln' }] },
  { app: 'apollo', key: 'API key', read: ['find-saved-companies', { name: 'Northwind' }] },
  { app: 'instantly', key: 'API key', read: ['find-campaigns', { name: 'Spring' }] },
  {
    app: 'contentful', key: 'Personal access token of a service account', fields: ({ contentful }) => ({ 'What stands behind "app."': 'contentful.com', 'Number of the space': contentful, 'The environments that it may use': 'master' }),
    read: ['find-entries', { words: 'opening' }],
  },
  { app: 'algolia', key: 'API key', fields: ({ algolia }) => ({ 'Application ID': algolia, 'Where the numbers of searches are kept': 'us' }), read: ['find', { index: 'products', words: 'chair' }] },
  { app: 'n8n', key: 'API key', also: ['Passphrase that signs the start of a workflow', 'n8n-passphrase'], fields: () => ({ 'Address of your n8n': 'fabrikam.app.n8n.cloud' }), read: ['list-workflows', { words: 'order' }] },
]
for (const { app, key, also, fields, read: [action, input] } of WORK) {
  test(`${app}: the form asks for what the system needs, the test names the account, and an agent reads there`, async ({ context, bench }) => {
    const { page, systems: { work }, reads, get } = await open(bench, context, 'tinworks', `connections/new-connection?kind=app&app=${app}`)
    const form = main(page)
    await settled(page)
    await field(page, 'Name of the connection').fill(`work-${app}`)
    const byKey = form.getByRole('radio', { name: 'Key', exact: true })
    if (await byKey.count()) await byKey.check()
    // nothing is sent before everything is there, and the first field that is missing has the focus
    await button(page, 'Connect it').click()
    await expect(dialog(page)).toHaveCount(0)
    await expect(form.locator('[aria-invalid="true"]').first()).toBeFocused()
    for (const [label, value] of Object.entries(fields?.(work) ?? {})) await form.getByLabel(new RegExp(`^${label}`)).fill(value)
    await form.getByLabel(new RegExp(`^${key}`)).first().fill(work.keys[app]!)
    if (also) await form.getByLabel(new RegExp(`^${also[0]}`)).fill(work.keys[also[1]]!)
    await form.getByText('More, which few need').click()
    await field(page, 'Address of a made-up copy').fill(work.url)
    // nobody takes a copy for the real system
    const isForTests = form.getByRole('checkbox', { name: 'Tests of packages and drafts may use it too' })
    await button(page, 'Connect it').click()
    await expect(isForTests).toBeFocused()
    await expect(form.getByText('It leads to a made-up copy, so tick this. Then nobody takes it for the real system.')).toBeVisible()
    await expect(dialog(page)).toHaveCount(0)
    await isForTests.check()
    await expect(form.getByText('It leads to a made-up copy, so tick this.')).toHaveCount(0)
    await expectAccessible(page)
    for (const width of [390, 320, 1280]) {
      await page.setViewportSize({ width, height: 900 })
      await nothingIsCut(page)
    }
    if (app === 'asana') {
      // what the Runtime refuses is said with the words that stand over the field, which come with the description of the system
      const number = form.getByLabel(/^Number of your workspace/)
      await number.fill('our workspace')
      await confirmOnly(page, 'Connect it')
      await expect(dialog(page).getByRole('alert')).toContainText(/Number of your workspace[^:]*:[^:]*: is not in the form that Asana needs/)
      await dialog(page).getByRole('button', { name: 'Go back' }).click()
      await expect(number).toHaveAttribute('aria-invalid', 'true')
      await number.fill(work.asana)
    }
    await confirm(page, 'Connect it')
    await testNow(page)
    await expect(card(page, 'Test')).toContainText(`“work-${app}” works.`)
    await expectAccessible(page)
    expect([await reads(`work-${app}`, { app, action, version: '1', limit: 5 }, input)].flat().length).toBeGreaterThan(0)
    const told = JSON.stringify(await get(`connections/work-${app}`)) + (await page.content())
    for (const secret of [work.keys[app]!, ...(also ? [work.keys[also[1]]!] : [])]) expect(told).not.toContain(secret)
    await remove(page, `work-${app}`)
  })
}

test('Algolia: the page asks for the smallest key first, and names the rights of a larger one only when more is allowed', async ({ context, bench }) => {
  const { page } = await open(bench, context, 'tinworks', 'connections/new-connection?kind=app&app=algolia')
  const form = main(page)
  const actions = form.getByRole('group', { name: /^Actions \(/ })
  const adds = actions.getByRole('checkbox', { name: /^Add records/ })
  await settled(page)
  await expect(form.getByText('Take the key “Search API Key” of Algolia. It is the smallest one, and it is enough for: Find records, Read a record.')).toBeVisible()
  await expect(actions.getByRole('checkbox', { name: /^Find records/ })).toBeChecked()
  await expect(adds).not.toBeChecked()
  await expectAccessible(page)
  await adds.check()
  const larger = 'What you allow needs more than the smallest key, “Search API Key”. Make a key in Algolia that has these rights and no others:'
  await expect(form.getByText(larger)).toBeVisible()
  await expect(form.getByText('Take the key “Search API Key”')).toHaveCount(0)
  await expect(form.getByRole('group', { name: larger })).toHaveText('addObject\nsearch', { useInnerText: true })
  await expectAccessible(page)
  for (const width of [390, 320, 1280]) {
    await page.setViewportSize({ width, height: 900 })
    await nothingIsCut(page)
  }
  await adds.uncheck()
  await expect(form.getByText('Take the key “Search API Key”')).toBeVisible()
})

test('where agents may write at GitHub stands in the form at once, and one list of repositories holds for all actions, also for those that are allowed later', async ({ context, bench }) => {
  const { page, systems: { work }, get } = await open(bench, context, 'tinworks', 'connections/new-connection?kind=app&app=github')
  const form = main(page)
  await settled(page)
  await field(page, 'Name of the connection').fill('held')
  await form.getByRole('radio', { name: 'Key', exact: true }).check()
  await form.getByLabel(/^Fine-grained personal access token/).first().fill(work.keys.github!)
  await expect(form.getByLabel(/^Branches in which agents may write/)).toHaveAccessibleDescription(/The main branch counts only with its whole name.*For example: agent\/ docs\//)
  await form.getByLabel(/^Branches in which agents may write/).fill('agent/ docs/')
  await form.getByText('More, which few need').click()
  await field(page, 'Address of a made-up copy').fill(work.url)
  await form.getByRole('checkbox', { name: 'Tests of packages and drafts may use it too' }).check()
  await form.getByRole('radio', { name: 'Only what is ticked' }).check()
  const actions = form.getByRole('group', { name: /^Actions/ })
  await actions.getByRole('checkbox', { name: 'Make a commit with several files' }).uncheck()
  await form.getByText('Hold more fields to a list').click()
  const all = form.getByLabel(/^Only these for “repo”, in all \d+ actions that have it$/)
  await all.fill('acme/shop\nacme/tools')
  await expectAccessible(page)
  for (const width of [390, 320, 1280]) {
    await page.setViewportSize({ width, height: 900 })
    await nothingIsCut(page)
  }
  await actions.getByRole('checkbox', { name: 'Make a commit with several files' }).check()
  // five branches with one list, and then each one has its own
  await form.getByRole('button', { name: '“branch”: a list for each action by itself' }).click()
  await expect(form.getByLabel('“Write a file”: only these for “branch”')).toBeFocused()
  await form.getByLabel('“Write a file”: only these for “branch”').fill('docs/start')
  await expect(form.getByLabel('“Make a branch”: only these for “branch”')).toHaveValue('')
  await confirm(page, 'Connect it')
  await expect(heading(page, 'held')).toBeVisible()
  const { settings } = (await get('connections/held')) as { settings: { fields: object; only: Record<string, Record<string, string[]>> } }
  expect(settings.fields).toEqual({ branches: 'agent/ docs/' })
  expect(settings.only['make-commit']).toEqual({ repo: ['acme/shop', 'acme/tools'] })
  expect(settings.only['write-file']).toEqual({ repo: ['acme/shop', 'acme/tools'], branch: ['docs/start'] })
  expect(Object.values(settings.only).filter(({ repo }) => repo?.length === 2).length).toBeGreaterThan(40)
  // whoever opens it again sees one list again, and what holds is not hidden
  await expect(form.getByLabel(/^Only these for “repo”, in all \d+ actions that have it$/)).toHaveValue('acme/shop\nacme/tools')
  await expect(form.getByLabel('“Write a file”: only these for “branch”')).toHaveValue('docs/start')
  await expect(form.getByLabel('“Make a branch”: only these for “branch”')).toBeHidden()
})

test('what waits for the yes of a person can go out without one, action by action, and a second administrator agrees to each one more', async ({ context, bench }) => {
  const { page, systems: { work }, get } = await open(bench, context, 'tinworks', 'connections/new-connection?kind=app&app=github')
  const form = main(page)
  await settled(page)
  const free = form.getByRole('group', { name: /^Without asking a person first/ })
  await expect(free).toHaveAccessibleDescription(/wait for the yes of a person/)
  // nothing is let go by itself
  for (const box of await free.getByRole('checkbox').all()) await expect(box).not.toBeChecked()
  // a name that nobody had here before: a connection that takes the place of a removed one waits for a second administrator as a whole
  await field(page, 'Name of the connection').fill('published')
  const byKey = form.getByRole('radio', { name: 'Key', exact: true })
  if (await byKey.count()) await byKey.check()
  await form.getByLabel(/^Fine-grained personal access token/).first().fill(work.keys.github!)
  await form.getByText('More, which few need').click()
  await field(page, 'Address of a made-up copy').fill(work.url)
  await form.getByRole('checkbox', { name: 'Tests of packages and drafts may use it too' }).check()
  await free.getByRole('checkbox', { name: 'Publish a release' }).check()
  await free.getByRole('checkbox', { name: 'Delete a draft of a release' }).check()
  // what nobody may do needs no yes
  await form.getByRole('radio', { name: 'Only what is ticked' }).check()
  await form.getByRole('group', { name: /^Actions/ }).getByRole('checkbox', { name: 'Delete a draft of a release' }).uncheck()
  await expect(free.getByRole('checkbox', { name: 'Delete a draft of a release' })).toHaveCount(0)
  await expect(free.getByRole('checkbox', { name: 'Publish a release' })).toBeChecked()
  await form.getByRole('radio', { name: 'Everything that the system offers here' }).check()
  await expectAccessible(page)
  for (const width of [390, 320, 1280]) {
    await page.setViewportSize({ width, height: 900 })
    await nothingIsCut(page)
  }
  await confirm(page, 'Connect it')
  await expect(heading(page, 'published')).toBeVisible()
  const saved = async () => ((await get('connections/published')) as { settings: { asks_nobody?: string[] } }).settings.asks_nobody
  expect(await saved()).toEqual(['publish-release'])
  // one less needs nobody, one more a second administrator
  const second = dialog(page).getByText('Something would go out that waits for the yes of a person now, so another administrator has to agree first.')
  await free.getByRole('checkbox', { name: 'Publish a release' }).uncheck()
  await button(page, 'Save').click()
  await expect(dialog(page)).toBeVisible()
  await expect(second).toHaveCount(0)
  await dialog(page).getByRole('button', { name: 'Go back' }).click()
  await free.getByRole('checkbox', { name: 'Delete a draft of a release' }).check()
  await button(page, 'Save').click()
  await expect(second).toBeVisible()
  await dialog(page).getByRole('button', { name: 'Go back' }).click()
  await confirm(page, 'Save')
  await expect(main(page)).toContainText('Wait for another administrator: published')
  expect(await saved()).toEqual(['publish-release'])
})

test('Microsoft 365 tells of a new mail by itself: the page makes the secret, the Runtime gives it to Microsoft, and the page of the starts says so', async ({ context, bench }) => {
  const { page, route, systems: { microsoft }, get } = await open(bench, context, 'coppersmith', 'connections/new-connection?kind=app&app=microsoft-365', { roles: ['administrator', 'operator'] })
  await settled(page)
  await field(page, 'Name of the connection').fill('mails')
  await main(page).getByRole('radio', { name: 'Program', exact: true }).check()
  await main(page).getByText('More, which few need').click()
  await field(page, 'Address of a made-up copy').fill(microsoft.url)
  await main(page).getByRole('checkbox', { name: 'Tests of packages and drafts may use it too' }).check()
  await field(page, 'Client ID, or application ID').fill(microsoft.client)
  await main(page).getByLabel(/^Tenant of your company/).fill(microsoft.tenant)
  await secret(page, 'Client secret').fill(microsoft.key)
  await field(page, 'Mailboxes in which it works').fill('invoices@fabrikam.test')
  await confirm(page, 'Connect it')
  await expect(heading(page, 'mails')).toBeVisible()

  // nobody has made it yet: the start works, and the page says what is missing
  await bench.tell('mailStart', { area: 'coppersmith', connection: 'mails' })
  const app = async () => (await get('starts')).starts.find((one: { app: { connection: string } | null }) => one.app?.connection === 'mails')?.app
  await expect.poll(async () => (await app())?.askedAt ?? null, { timeout: 20_000 }).not.toBeNull()
  const starts = await context.newPage()
  await starts.goto(`${bench.address}/areas/coppersmith/starts${ALL_ON ? '/systems' : ''}`)
  const start = main(starts).getByRole('listitem').filter({ hasText: 'mails' })
  await expect(start).toContainText('Microsoft 365: A mail came. The connection is “mails”.')
  await expect(start).toContainText('The Runtime asks Microsoft 365 every minute what is new.')
  await expect(start).toContainText('Microsoft 365 can also tell it at once. The Runtime gives it this address by itself:')
  await expect(start.getByRole('code')).toHaveText(`${bench.address}/api/v1/connection-events/coppersmith.mails`)
  await expect(start).toContainText('For that, an administrator makes the secret of its events on the page of the connection “mails”. Until then the Runtime only asks Microsoft 365.')
  await expect(start.getByRole('link')).toHaveCount(0)
  await expectAccessible(starts)

  // the page makes one, which nobody has to see
  const ofEvents = card(page, 'Secret of its events')
  const typed = ofEvents.getByLabel(/^Secret of its events/)
  await expect(ofEvents).toContainText('The Runtime gives it to the system by itself, with the address of the events.')
  await ofEvents.getByRole('button', { name: 'Make the secret' }).click()
  await expect(typed).toBeFocused()
  await expect(ofEvents).toContainText('This page has made a new one. You can write another one: 24 to 128 characters that nobody can guess.')
  const made = await typed.inputValue()
  expect(made).toMatch(/^[\w-]{43}$/)
  await nothingIsCut(page)
  await expectAccessible(page)
  await ofEvents.getByRole('button', { name: 'Keep the new secret' }).click()
  await expect(ofEvents).toContainText('It is kept, and nobody can read it.')
  await expect.poll(async () => (await app()).events.hasSecret).toBe(true)

  // Microsoft knows the address now, and tells of a mail at once
  await expect.poll(async () => {
    await bench.tell('microsoft', { command: 'mail', to: 'invoices@fabrikam.test', from: 'otto@northwind.test', subject: `Invoice ${Date.now()}`, text: 'Please pay.' })
    return (await app()).eventAt
  }, { timeout: 20_000, intervals: [1_000] }).not.toBeNull()
  await starts.reload()
  await expect(start).toContainText(/The last event of Microsoft 365 came on \d+ \w+ \d{4} at \d+:\d+\./)
  await expect(start).not.toContainText('an administrator makes the secret')
  await starts.getByRole('combobox', { name: 'Language' }).selectOption('Deutsch')
  await expect(start).toContainText('Microsoft 365 kann es auch sofort sagen. Die Runtime gibt ihm diese Adresse von selbst:')
  await expectAccessible(starts)
  await starts.getByRole('combobox', { name: 'Sprache' }).selectOption('English')

  // another one in its place is a new one, and leaving the form forgets it
  await ofEvents.getByRole('button', { name: 'Replace the secret' }).click()
  expect(await typed.inputValue()).not.toBe(made)
  await ofEvents.getByRole('button', { name: 'Throw the change away' }).click()
  await expect(typed).toHaveCount(0)
  const shown = await (await page.request.get(`${route}/connections/mails`)).text()
  for (const text of [shown, await page.content(), await starts.content()]) expect(text).not.toContain(made)
})

test('a thousand connections of five kinds: there within a second, found by their kind and their state, and each one opens beside the list', { tag: '@speed' }, async ({ context, bench }) => {
  const { page } = await open(bench, context, 'mintage', 'overview')
  const took: number[] = []
  for (let time = 0; time < 20; time++) {
    await page.goto(`${bench.address}/areas/mintage/overview`)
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
  test.info().annotations.push({ type: 'p95', description: `${Math.round(took[18]!)} ms, p50 ${Math.round(took[9]!)} ms` })
  expect(took[18]).toBeLessThan(1000)
  const find = main(page).getByRole('searchbox', { name: 'Find a connection' })
  for (const [text, count] of [['oracle', 200], ['todoist', 200], ['not tested yet', 1000], ['system-998', 1], ['no such thing', 0]] as const) {
    await find.fill(text)
    await expect(table(page).getByRole('rowheader').filter({ hasNotText: 'Name' })).toHaveCount(count)
  }
  // whoever pauses between two words keeps the space, although the address knows none at its end
  await find.fill('')
  await expect(page).not.toHaveURL(/find=/)
  await find.pressSequentially('not ')
  await expect(page).toHaveURL(/find=not/)
  await find.pressSequentially('tested')
  await expect(find).toHaveValue('not tested')
  await find.fill('system-998')
  await listed(page, 'system-998').click()
  await expect(heading(page, 'system-998')).toBeVisible()
  await expect(table(page)).toBeVisible()
})
