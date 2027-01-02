/** Operators see what a release changes before they activate it, and step back as easily: in the Console with the real Runtime (CNS-4). */
import type { BrowserContext, Page } from '@playwright/test'
import { expectAccessible } from './support/axe.ts'
import { ALL_ON, expect, test, TOO_LARGE_FOR_NGINX, type Bench } from './support/bench.ts'
import { fits } from './support/fits.ts'
import { settled } from './support/settled.ts'

const main = (page: Page) => page.getByRole('main')
const h1 = (page: Page) => page.getByRole('heading', { level: 1 })
const region = (page: Page, name: string) => main(page).getByRole('region', { name })
const dialog = (page: Page) => page.getByRole('dialog')
/** Without the list of changes in the dialog of one of them. */
const active = (page: Page) => region(page, 'What works now').locator('> ul > li')
const LIMIT = (max: string) => `{ sum_of: "\${input.amount}", currency: EUR, max: "${max}", per: day, for: agent }`

async function open(bench: Bench, context: BrowserContext, area: string, path = '', roles = ['operator'], name = 'Otto Meyer'): Promise<Page> {
  await bench.signInAs(context, name, { [area]: roles })
  const page = await context.newPage()
  await page.goto(`${bench.address}/areas/${area}/releases${path}`)
  return page
}

const activateAt = (bench: Bench, area: string, id: string) => `${bench.address}/api/v1/areas/${area}/releases/${id}/activate`
const confirm = async (page: Page, reason: string, button: string) => {
  await dialog(page).getByLabel('Why?').fill(reason)
  await dialog(page).getByRole('button', { name: button }).click()
}

test('a new limit is read before it is activated, open runs stay with the old one, and one step back is as easy', async ({ context, bench }) => {
  const { releaseId: first } = await bench.tell('bookings', { area: 'forest', sponsor: 'Paula Sponsor', limit: LIMIT('5000.00') })
  const { releaseId: second } = await bench.tell('bookingRelease', { area: 'forest', limit: LIMIT('8000.00') })
  await bench.tell('book', { area: 'forest', isHeld: true })
  const page = await open(bench, context, 'forest')
  await expect(active(page)).toContainText(/bookings 1\.0\.\d+.*Active since .* For a test.*1 open run/s)
  await expect(active(page).getByRole('button')).toHaveCount(0)
  await expectAccessible(page)
  await region(page, 'All that are installed').getByRole('listitem').filter({ hasNotText: 'Active' }).getByRole('link').click()

  // what it lets the agent do stands on the page, and again beside the button that does it
  const changes = region(page, 'What it does that the active one does not')
  await expect(changes).toContainText(/Lets it do more, or fewer people look at it \(1\).*Action “Book a refund”.*Limit.*Before: At most EUR\s5,000\.00 a day, for each agent\..*After: At most EUR\s8,000\.00 a day/s)
  await expectAccessible(page)
  await main(page).getByRole('button', { name: /^Activate 1\.0\.\d+$/ }).click()
  await expect(dialog(page)).toContainText(/Before: At most EUR\s5,000\.00.*After: At most EUR\s8,000\.00/s)
  await expect(dialog(page)).toContainText(/1 open run of 1\.0\.\d+ stays with it until its end\./)
  await expectAccessible(page)
  await dialog(page).getByRole('button', { name: 'Activate now' }).click()
  await expect(dialog(page).getByText('Write a reason first.')).toBeVisible()
  await confirm(page, 'The finance team asked for it', 'Activate now')
  await expect(dialog(page)).toHaveCount(0)
  await expect(h1(page)).toBeFocused()
  await expect(region(page, 'Release')).toContainText(/Active.*Activated by.*Otto Meyer, on .*: The finance team asked for it/s)
  await expect(region(page, 'What it does that the one before did not')).toContainText('Limit')
  await expect(main(page).getByRole('button', { name: /^Activate/ })).toHaveCount(0)
  await bench.tell('letAnswer')

  await main(page).getByRole('link', { name: 'To all releases' }).click()
  await expect(active(page)).toContainText('The finance team asked for it')
  await active(page).getByRole('button', { name: /^Step back to 1\.0\.\d+$/ }).click()
  await expect(dialog(page)).toContainText(/Nothing lets it do more than before\..*Lets it do less, or more people look at it \(1\).*Before: At most EUR\s8,000\.00.*After: At most EUR\s5,000\.00/s)
  await confirm(page, 'It was too much', 'Step back now')
  await expect(dialog(page)).toHaveCount(0)
  await expect(active(page)).toContainText('It was too much')
  await expect(active(page)).toContainText('Otto Meyer')
  const at = `${bench.address}/api/v1/areas/forest/releases`
  expect(((await (await page.request.get(`${at}?only=active`)).json()) as { releases: unknown[] }).releases).toMatchObject([{ id: first, before: { id: second }, activated: { reason: 'It was too much' } }])
})

test('what stands still without its agent or its workflow is read before a release is activated or retired, and is a problem afterwards', async ({ context, bench }) => {
  const area = 'orrery'
  await bench.tell('bookings', { area, sponsor: 'Paula Sponsor' })
  const { releaseId: other } = await bench.tell('bookingRelease', { area, agent: 'refund-clerk', booker: 'Pays back' })
  const page = await open(bench, context, area, `/${other}`, ['administrator', 'operator'], 'Ada Lang')
  const keep = async (setting: string, value: object) => {
    const answer = await page.request.put(`${bench.address}/api/v1/areas/${area}/settings/${setting}`, { headers: { origin: new URL(bench.address).origin }, data: { value, replaces: null, reason: 'For a test' } })
    expect([answer.status(), (await answer.json()).error ?? null]).toEqual([200, null])
  }
  const limit = { for: 'agent', package: 'bookings', agent: 'refund-booker', atEnd: 'warn' }
  await keep('budgets.a-month', { ...limit, per: 'month', money: '50.00' })
  await keep('budgets.a-day', { ...limit, per: 'day', money: '5.00' })
  await keep('alerts.fails', { on: true, when: { kind: 'runs_failed', percent: 5, package: 'bookings', agent: 'refund-booker' }, forMinutes: 5, tell: [{ by: 'webhook', address: 'https://on-call.example/hook' }] })
  await keep('schedules.bookings_mail__k3f9a2xy', { title: 'Each morning', at: ['0 7 * * *'], timeZone: 'Europe/Berlin', input: { invoiceId: { value: 'INV-1' }, amount: { value: '10.00' } }, case: 'each_time' })

  // the other version has the workflow, and an agent with another name
  await page.reload()
  const notice = 'This stands still then, because its agent or its workflow is not there any more'
  await main(page).getByRole('button', { name: /^Activate 1\.0\.\d+$/ }).click()
  await expect(dialog(page)).toContainText(notice)
  await expect(dialog(page)).toContainText('2 limits for “Books refunds” stop nobody.')
  await expect(dialog(page)).toContainText('An alert about “Books refunds” never comes.')
  await expect(dialog(page)).not.toContainText('Each morning')
  await expectAccessible(page)
  await confirm(page, 'The agent has a better name', 'Activate now')
  await expect(dialog(page)).toHaveCount(0)
  await page.goto(`${bench.address}/areas/${area}/problems`)
  await expect(main(page)).toContainText('The budget "a-day" stops nobody: the active release of "bookings" has no agent "refund-booker".')
  await expect(main(page)).toContainText('The budget "a-month" stops nobody')
  await expect(main(page)).toContainText('The alert "fails" never comes')
  await expect(main(page)).not.toContainText('Each morning')

  // without any version the schedule stands still too; what does so already is not said again
  await page.goto(`${bench.address}/areas/${area}/releases/${other}`)
  await main(page).getByRole('button', { name: 'Retire it' }).click()
  await expect(dialog(page)).toContainText(notice)
  await expect(dialog(page)).toContainText('The schedule “Each morning” starts nothing.')
  await expect(dialog(page)).not.toContainText('Books refunds')
  await fits(page)
  await confirm(page, 'Nobody needs it', 'Retire now')
  await expect(dialog(page)).toHaveCount(0)
  await page.goto(`${bench.address}/areas/${area}/problems`)
  await expect(main(page)).toContainText('Each morning')
})

test('a release whose agents may not use a system yet says so before and after it is activated, until somebody gives the access', async ({ context, bench }) => {
  const { releaseId: first } = await bench.tell('bookings', { area: 'chapel' })
  const { releaseId: second } = await bench.tell('bookingRelease', { area: 'chapel', limit: LIMIT('8000.00') })
  const operator = await open(bench, context, 'chapel', `/${second}`)
  const title = (text: string) => main(operator).getByText(text)
  await expect(title('Before it can use its systems here, somebody has to give the access')).toBeVisible()
  await expect(main(operator)).toContainText('“Books refunds” may not use yet: ledgerly.')
  await expect(main(operator)).toContainText('An administrator of this area gives the access, under “People and keys”.')
  await expectAccessible(operator)
  await main(operator).getByRole('button', { name: /^Activate 1\.0\.\d+$/ }).click()
  await confirm(operator, 'Finance asked for it', 'Activate now')
  await expect(title('It is active, and its calls to these systems are refused')).toBeVisible()
  await expectAccessible(operator)

  const other = await context.browser()!.newContext()
  try {
    const page = await open(bench, other, 'chapel', `/${second}`, ['administrator'], 'Dora of access')
    await main(page).getByRole('link', { name: 'Say who answers for it and what it may use' }).click()
    // the page has the people first, so the link leads to the first one that nobody answers for, with its form open
    await expect(page).toHaveURL(/\/areas\/chapel\/access\?for=/)
    await expect(main(page).getByLabel('Who answers for it?')).toBeFocused()
    const { missing } = (await (await page.request.get(`${bench.address}/api/v1/areas/chapel/identities`)).json()) as { missing: Array<{ kind: string; package: string; id: string; connections: string[] }> }
    expect(missing.length).toBeGreaterThan(0)
    const { id: sponsor } = await bench.signInAs(await context.browser()!.newContext(), 'Paula Sponsor', { chapel: ['approver'] })
    for (const { kind, package: of, id, connections } of missing) {
      const until = new Date(Date.now() + 100 * 86_400_000).toISOString().slice(0, 10)
      const answer = await page.request.put(`${bench.address}/api/v1/areas/chapel/identities/${kind}/${of}/${id}`, { data: { sponsor, until, connections: Object.fromEntries(connections.map((one) => [one, one])) }, headers: { origin: new URL(bench.address).origin } })
      expect(answer.ok(), await answer.text()).toBe(true)
    }
  } finally {
    await other.close()
  }
  // the page of the operator hears of it by itself
  await expect(title('It is active, and its calls to these systems are refused')).toHaveCount(0, { timeout: 20_000 })
  await expect(main(operator)).not.toContainText('may not use yet')
  await operator.goto(`${bench.address}/areas/chapel/releases/${first}`)
  await expect(region(operator, 'Release')).toBeVisible()
  await expect(main(operator)).not.toContainText('may not use yet')
})

test('a release that needs an account at a business system names what is missing and where somebody gives it, in both languages', async ({ context, bench }) => {
  const { releaseId } = await bench.tell('bookings', { area: 'harbour' })
  const right = { right: 'data:read_write', title: { en: 'Read and change tasks', de: 'Aufgaben lesen und ändern' } }
  const needs = [
    { connection: 'to-dos', system: 'Todoist', state: 'none', rights: [], page: 'https://app.todoist.com/' },
    { connection: 'shop-tasks', system: 'Todoist', state: 'ready', rights: [right, { right: 'data:delete', title: { en: 'Delete tasks', de: 'Aufgaben löschen' } }], page: 'https://app.todoist.com/app/settings/integrations' },
    { connection: 'old', system: 'Todoist', state: 'over', rights: [], page: 'https://app.todoist.com/' },
    { connection: 'gone', system: 'Todoist', state: 'taken_back', rights: [], page: 'https://app.todoist.com/' },
    // two things at once are two sentences
    { connection: 'narrow', system: 'Todoist', state: 'none', rights: [], page: 'https://app.todoist.com/', notAllowed: [{ id: 'delete-task', title: { en: 'Delete a task', de: 'Eine Aufgabe löschen' } }, { id: 'nobody-knows', title: { en: 'nobody-knows', de: 'nobody-knows' } }] },
    { connection: 'elsewhere', system: 'Todoist', state: 'ready', rights: [], page: 'https://app.todoist.com/', madeFor: 'Google Workspace' },
  ]
  let missingAccounts = needs
  // what the Runtime finds out about the accounts is tested there
  await context.route(`**/api/v1/areas/harbour/releases/${releaseId}`, async (route) => {
    const answer = await route.fetch()
    await route.fulfill({ response: answer, json: { ...((await answer.json()) as object), missingAccounts } })
  })
  const page = await open(bench, context, 'harbour', `/${releaseId}`)
  await expect(main(page).getByText('It is active, and its steps with these systems fail')).toBeVisible()
  const list = main(page).getByRole('listitem')
  // the area has the pages of the connections only with every part on
  await expect(list.filter({ hasText: '“to-dos”' })).toHaveText('“to-dos”: no account of Todoist is connected yet. An administrator of this area connects one.' + (ALL_ON ? ' Open the connection' : ''))
  await expect(list.filter({ hasText: '“shop-tasks”' })).toHaveText('“shop-tasks”: its account lacks Read and change tasks (data:read_write) and Delete tasks (data:delete). An administrator of Todoist gives it. Open the page of Todoist')
  await expect(list.filter({ hasText: '“old”' })).toContainText('the access to Todoist has ended')
  await expect(list.filter({ hasText: '“gone”' })).toContainText('has taken back the account of Todoist')
  await expect(list.filter({ hasText: '“narrow”' })).toHaveCount(2)
  await expect(list.filter({ hasText: '“narrow”: no account' })).toHaveCount(1)
  await expect(list.filter({ hasText: '“narrow”: its' })).toHaveText('“narrow”: its settings do not allow this: Delete a task and nobody-knows. An administrator of this area ticks it on the page of the connection.' + (ALL_ON ? ' Open the connection' : ''))
  await expect(list.filter({ hasText: '“elsewhere”' })).toHaveText('“elsewhere” leads to Todoist, and this release was made for Google Workspace. An administrator of this area makes a connection to Google Workspace.')
  const link = main(page).getByRole('link', { name: 'Open the page of Todoist' })
  await expect(link).toHaveCount(1)
  await expect(link).toHaveAttribute('href', 'https://app.todoist.com/app/settings/integrations')
  await expectAccessible(page)

  await page.setViewportSize({ width: 360, height: 740 })
  await page.getByRole('combobox', { name: 'Language' }).selectOption('Deutsch')
  await expect(list.filter({ hasText: '„shop-tasks“' })).toContainText('Dem Konto fehlt: Aufgaben lesen und ändern (data:read_write) und Aufgaben löschen (data:delete).')
  await fits(page)
  await expectAccessible(page)

  missingAccounts = []
  await page.reload()
  await expect(region(page, 'Version')).toBeVisible()
  await expect(main(page)).not.toContainText('Todoist')
})

test('the page of a release asks for its comparison once, whether it is the active one or not', async ({ context, bench }) => {
  const { releaseId: first } = await bench.tell('bookings', { area: 'dale', limit: LIMIT('5000.00') })
  const { releaseId: second } = await bench.tell('bookingRelease', { area: 'dale', limit: LIMIT('8000.00') })
  const asked: string[] = []
  context.on('request', (request) => {
    const { pathname, search } = new URL(request.url())
    if (pathname.endsWith('/changes')) asked.push(`${pathname.split('/').at(-2)}${search}`)
  })
  // the list that says which one is active comes last
  await context.route(/\/releases\?only=active/, async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 700))
    await route.continue()
  })
  const page = await open(bench, context, 'dale', `/${second}`)
  await expect(region(page, 'What it does that the active one does not')).toContainText('Limit')
  expect(asked).toEqual([`${second}?from=${first}`])
  await page.goto(`${bench.address}/areas/dale/releases/${first}`)
  const before = region(page, 'What it does that the one before did not')
  await expect(before).toContainText('nothing to compare it with')
  // the list is there now too
  await page.waitForResponse(/\/releases\?only=active/)
  await expect(before).toContainText('nothing to compare it with')
  expect(asked.slice(1)).toEqual([first])
})

test('somebody activates the release that a person looks at, and the list says so before the release does: it is never compared with itself', async ({ context, bench }) => {
  const { releaseId: first } = await bench.tell('bookings', { area: 'grove', sponsor: 'Paula Sponsor', limit: LIMIT('5000.00') })
  const { releaseId: second } = await bench.tell('bookingRelease', { area: 'grove', limit: LIMIT('8000.00') })
  const asked: string[] = []
  context.on('request', (request) => {
    const { pathname, search } = new URL(request.url())
    if (pathname.endsWith('/changes')) asked.push(`${pathname.split('/').at(-2)}${search}`)
  })
  const page = await open(bench, context, 'grove', `/${second}`)
  await expect(region(page, 'What it does that the active one does not')).toContainText('Limit')
  let letGo = (): void => undefined
  const isKnown = new Promise<void>((done) => (letGo = done))
  await context.route(new RegExp(`/releases/${second}$`), async (route) => {
    await isKnown
    await route.continue()
  })
  const answer = await page.request.post(activateAt(bench, 'grove', second), { data: { reason: 'For the test' }, headers: { origin: new URL(bench.address).origin } })
  expect(answer.ok(), await answer.text()).toBe(true)
  await expect(region(page, 'What it does that the one before did not')).toContainText('Limit', { timeout: 20_000 })
  letGo()
  await expect(region(page, 'Release')).toContainText('For the test', { timeout: 20_000 })
  expect(asked).toEqual([`${second}?from=${first}`, second])
})

test('a release that only gives an action another name: the page says that what was paid before can be paid again', async ({ context, bench }) => {
  await bench.tell('bookings', { area: 'shed', limit: LIMIT('5000.00') })
  const { releaseId } = await bench.tell('bookingRelease', { area: 'shed', limit: LIMIT('5000.00'), action: 'pay-back' })
  const page = await open(bench, context, 'shed', `/${releaseId}`)
  const changes = region(page, 'What it does that the active one does not')
  const said = /Lets it do more, or fewer people look at it \(\d\).*Has another id now: Action “Book a refund”.*For the Runtime this is a new action\. What it did under the old name counts no more, so the same work can be done a second time\..*Before: book-refund.*After: pay-back/s
  await expect(changes).toContainText(said)
  await expectAccessible(page)
  await main(page).getByRole('button', { name: /^Activate 1\.0\.\d+$/ }).click()
  await expect(dialog(page)).toContainText(said)
})

test('two releases that nobody can compare here: the page and the dialog say why, and the release can still be activated', async ({ context, bench }) => {
  await bench.tell('bookings', { area: 'glen', limit: LIMIT('5000.00') })
  const { releaseId } = await bench.tell('bookingRelease', { area: 'glen', limit: LIMIT('8000.00') })
  let reason = 'comparison_too_large'
  await context.route('**/releases/*/changes*', (route) => route.fulfill({ status: 409, json: { error: { code: 'conflict', message: 'x', reason, requestId: 'r-1' } } }))
  const page = await open(bench, context, 'glen', `/${releaseId}`)
  const changes = region(page, 'What it does that the active one does not')
  const said = 'These two releases are too large to be compared here: it took more than a minute, or more memory than there is. The command “nexgile-agents diff” compares their files on another machine.'
  await expect(changes.getByRole('alert')).toHaveText(said)
  await expectAccessible(page)
  await main(page).getByRole('button', { name: /^Activate/ }).click()
  await expect(dialog(page).getByRole('alert')).toHaveText(said)
  await confirm(page, 'Compared by hand', 'Activate now')
  await expect(dialog(page)).toHaveCount(0)
  await expect(region(page, 'Release')).toContainText('Compared by hand')

  reason = 'release_unusable'
  await page.reload()
  await expect(region(page, 'What it does that the one before did not').getByRole('alert')).toHaveText('One of the two releases cannot be read any more, so nobody can say what is different.')
})

for (const [when, area] of [['in the moment of the click', 'river'], ['while the question stands there', 'delta']] as const) test(`another operator is faster, ${when}: nothing is replaced that this person has not seen`, async ({ browser, bench }) => {
  await bench.tell('bookings', { area, limit: LIMIT('5000.00') })
  const { releaseId: mine } = await bench.tell('bookingRelease', { area, limit: LIMIT('8000.00') })
  const { releaseId: theirs } = await bench.tell('bookingRelease', { area, limit: LIMIT('9000.00') })
  const [one, two] = await Promise.all([browser.newContext(), browser.newContext()])
  const page = await open(bench, one, area, `/${mine}`)
  await main(page).getByRole('button', { name: /^Activate/ }).click()
  await dialog(page).getByLabel('Why?').fill('Mine')
  // the page finds out by itself within seconds, also behind the dialog; in the moment of the click it does not know yet
  if (area === 'river') await page.route('**/releases?only=active*', (route) => route.abort())
  const other = await open(bench, two, area, `/${theirs}`, ['operator'], 'Mia')
  await main(other).getByRole('button', { name: /^Activate/ }).click()
  await confirm(other, 'Theirs', 'Activate now')
  await expect(region(other, 'Release')).toContainText('Activated by')
  if (area === 'delta') {
    await page.waitForResponse(async (one) => one.url().includes('releases?only=active') && (await one.text()).includes(theirs), { timeout: 40_000 })
    await settled(page)
    await expect(dialog(page)).toContainText(/Before: At most EUR\s5,000\.00.*After: At most EUR\s8,000\.00/s)
  }
  await dialog(page).getByRole('button', { name: 'Activate now' }).click()
  await expect(dialog(page).getByRole('alert')).toContainText('Somebody else was faster: another release is active now.')
  await expect(dialog(page).getByLabel('Why?')).toHaveValue('Mine')
  await expectAccessible(page)
  expect(((await (await page.request.get(`${bench.address}/api/v1/areas/${area}/releases?only=active`)).json()) as { releases: Array<{ id: string }> }).releases[0]!.id).toBe(theirs)
  await page.unroute('**/releases?only=active*')
  await expect(dialog(page)).toContainText(/Before: At most EUR\s9,000\.00.*After: At most EUR\s8,000\.00/s, { timeout: 15_000 })
  await dialog(page).getByRole('button', { name: 'Activate now' }).click()
  await expect(region(page, 'Release')).toContainText('Activated by')
  await Promise.all([one.close(), two.close()])
})

test('an auditor reads everything and has no button, and the Runtime refuses the call; an approver does not see the page', async ({ browser, bench }) => {
  await bench.tell('bookings', { area: 'lake', limit: LIMIT('5000.00') })
  const { releaseId } = await bench.tell('bookingRelease', { area: 'lake', limit: LIMIT('8000.00') })
  const [auditor, approver] = await Promise.all([browser.newContext(), browser.newContext()])
  const page = await open(bench, auditor, 'lake', '', ['auditor'], 'Ada Auditor')
  await expect(active(page)).toHaveCount(1)
  await expect(main(page).getByRole('button')).toHaveCount(0)
  await expect(main(page).getByText('Install a release from a file')).toHaveCount(0)
  await page.goto(`${bench.address}/areas/lake/releases/${releaseId}`)
  await expect(region(page, 'What it does that the active one does not')).toContainText('Limit')
  await main(page).getByRole('button', { name: 'Show the report' }).click()
  await expect(region(page, 'The report of its tests').getByRole('group')).toContainText('The rules')
  await expectAccessible(page)
  await expect(main(page).getByRole('button', { name: /Activate|Retire|Delete|Stop/ })).toHaveCount(0)
  const headers = { origin: new URL(bench.address).origin }
  for (const what of ['activate', 'retire', 'delete']) expect((await auditor.request.post(activateAt(bench, 'lake', releaseId).replace(/activate$/, what), { headers, data: { reason: 'x' } })).status()).toBe(403)
  const other = await open(bench, approver, 'lake', '', ['approver'], 'Vera')
  await expect(other.getByRole('link', { name: 'Releases' })).toHaveCount(0)
  await expect(main(other).getByText('bookings')).toHaveCount(0)
  await Promise.all([auditor.close(), approver.close()])
})

test('a file: none chosen, one that is no release, a real one, and the way from there to its comparison', async ({ context, bench }) => {
  await bench.tell('bookings', { area: 'hill', limit: LIMIT('5000.00') })
  const { base64 } = await bench.tell('bookingRelease', { area: 'hill', limit: LIMIT('8000.00'), asFile: true })
  const page = await open(bench, context, 'hill')
  const install = region(page, 'Install a release from a file')
  const button = install.getByRole('button', { name: 'Install' })
  await button.click()
  await expect(install.getByRole('alert')).toHaveText('Choose a file first.')
  const file = install.getByLabel('A signed release, such as')
  await file.setInputFiles({ name: 'empty.gz', mimeType: 'application/gzip', buffer: Buffer.alloc(0) })
  await button.click()
  await expect(install.getByRole('alert')).toHaveText('This file is empty.')
  await file.setInputFiles({ name: 'letter.gz', mimeType: 'application/gzip', buffer: Buffer.from('Dear customer') })
  await expect(install.getByRole('alert')).toHaveCount(0)
  await button.click()
  await expect(install).toContainText('This file is no signed release.')
  // nginx in front, as it is before somebody raises its limit; then one that is too large for the Runtime itself
  await page.route('**/areas/hill/releases', (route) => (route.request().method() === 'POST' ? route.fulfill(TOO_LARGE_FOR_NGINX) : route.continue()))
  await button.click()
  await expect(install.getByRole('alert')).toHaveText('Something in front of the Runtime, such as a proxy, takes no request as large as this. Nothing was changed. Ask the people who run it to raise that limit.')
  await expect(page.getByText(/has not answered since/)).toHaveCount(0)
  await expectAccessible(page)
  await page.unroute('**/areas/hill/releases')
  await file.setInputFiles({ name: 'film.gz', mimeType: 'application/gzip', buffer: Buffer.alloc(36_000_000, 'x') })
  await button.click()
  await expect(install.getByRole('alert')).toContainText('This is larger than what the Runtime takes. Nothing was changed.')
  await file.setInputFiles({ name: 'bookings.release.tar.gz', mimeType: 'application/gzip', buffer: Buffer.from(base64, 'base64') })
  await button.click()
  await expect(install).toContainText(/bookings 1\.0\.\d+ is installed.*New runs do not take it before somebody activates it\./s)
  await expectAccessible(page)
  await expect(region(page, 'All that are installed').getByRole('listitem')).toHaveCount(2)
  await install.getByRole('link', { name: 'See what is different, and activate it' }).click()
  await expect(region(page, 'What it does that the active one does not')).toContainText('Limit')
  await expect(region(page, 'Release')).toContainText('Installed by')
  await expect(region(page, 'Release')).toContainText('Otto Meyer')

  // the same file again when it works already: the page does not ask to activate it
  await main(page).getByRole('button', { name: /^Activate/ }).click()
  await confirm(page, 'Looked at it', 'Activate now')
  await expect(region(page, 'Release')).toContainText('Looked at it')
  await page.goto(`${bench.address}/areas/hill/releases`)
  await file.setInputFiles({ name: 'bookings.release.tar.gz', mimeType: 'application/gzip', buffer: Buffer.from(base64, 'base64') })
  await button.click()
  await expect(install).toContainText(/bookings 1\.0\.\d+ is installed.*It is the active one already: new runs work with it\./s)
  await expect(install.getByRole('link', { name: 'See this release' })).toBeVisible()
  await expect(install).not.toContainText('activate it')
})

test('what stands in the way is said before the button is pressed, and after it too', async ({ context, bench }) => {
  // an area without connections and without a model
  const { releaseId } = await bench.tell('bookingRelease', { area: 'purchasing' })
  const page = await open(bench, context, 'purchasing')
  await expect(main(page).getByText('No release is active in this area yet. Install one below, and activate it.')).toBeVisible()
  await page.goto(`${bench.address}/areas/purchasing/releases/${releaseId}`)
  await expect(main(page)).toContainText(/It cannot be activated here now.*This area does not have these connections: ledgerly\..*The settings name no model for these roles: main\./s)
  await expect(region(page, 'What it does that the active one does not')).toContainText('No other release of this package is active')
  await main(page).getByRole('button', { name: /^Activate/ }).click()
  await confirm(page, 'All the same', 'Activate now')
  await expect(dialog(page).getByRole('alert')).toContainText(/This area does not have a connection that it needs\. An administrator sets it up first\..*ledgerly/s)
  await expectAccessible(page)
  await dialog(page).getByRole('button', { name: 'Go back' }).click()

  await main(page).getByRole('button', { name: 'Delete it' }).click()
  await confirm(page, 'Not for us', 'Delete now')
  await expect(page).toHaveURL(`${bench.address}/areas/purchasing/releases`)
  await expect(main(page).getByText('There is none.')).toBeVisible()
})

test('the answer to an activation is lost: the page finds out that it was done; then it is retired, with a stop of the release beside it', async ({ context, bench }) => {
  await bench.tell('bookings', { area: 'coast', limit: LIMIT('5000.00') })
  const { releaseId } = await bench.tell('bookingRelease', { area: 'coast', limit: LIMIT('8000.00') })
  const page = await open(bench, context, 'coast', `/${releaseId}`)
  await page.route('**/activate', async (route) => {
    await route.fetch()
    await route.abort()
  })
  await main(page).getByRole('button', { name: /^Activate/ }).click()
  await confirm(page, 'Once', 'Activate now')
  await expect(dialog(page)).toHaveCount(0)
  await expect(region(page, 'Release')).toContainText('Once')

  await main(page).getByRole('button', { name: 'Stop', exact: true }).click()
  await confirm(page, 'Wait', 'Stop now')
  await expect(main(page).getByText(/^Stopped: the release “bookings/)).toBeVisible()
  await main(page).getByRole('button', { name: 'Retire it' }).click()
  await expect(dialog(page)).toContainText('After that no release of this package is active, and nothing new starts.')
  // the Runtime takes 1,000 characters here, so the field does not take more of them either
  await dialog(page).getByLabel('Why?').fill('')
  await page.keyboard.insertText(`It is over. ${'x'.repeat(1_500)}`)
  await expect(dialog(page).getByLabel('Why?')).toHaveValue(`It is over. ${'x'.repeat(988)}`)
  await dialog(page).getByRole('button', { name: 'Retire now' }).click()
  await expect(region(page, 'Release')).toContainText('Retired')
  await expect(region(page, 'Release')).toContainText('It is over')
  await expect(main(page).getByRole('button', { name: /^Activate/ })).toBeVisible()
})

test('Studio signed a release again that is here: the page says that only the report is new, and offers it until it is installed; an auditor only reads it', async ({ context, browser, bench }) => {
  await bench.tell('bookings', { area: 'meadow', limit: LIMIT('5000.00') })
  await bench.signInAs(context, 'Olga', { meadow: ['operator'] })
  const page = await context.newPage()
  const [id, digest] = [crypto.randomUUID(), 'b'.repeat(64)]
  let [isSignedAgain, state, posts, lost] = [true, 'installed', 0, true]
  const listed = async (on: import('@playwright/test').Page) => {
    await on.route('**/studio/releases', (route) => route.fulfill({ json: { connection: { name: 'Hall 3', organization: 'Acme', heardAt: null, refused: null, clockBehindMs: 0 }, releases: [{ package: 'refund', version: '3.0.0', digest, bytes: 1, state: 'published', installed: { id, state, isActive: true }, isSignedAgain }] } }))
  }
  await listed(page)
  await page.route(`**/studio/releases/${digest}/install`, async (route) => {
    posts++
    // the first answer gets lost, and nothing was done
    if (lost) return route.abort('connectionreset')
    isSignedAgain = false
    await route.fulfill({ json: { release: { id, package: 'refund', version: '3.0.0', isActive: true }, missingConnections: [], missingModels: [], missingReserves: [], missingAccess: [] } })
  })
  await page.goto(`${bench.address}/areas/meadow/releases`)
  const studio = region(page, 'New in Studio')
  await expect(studio.getByRole('listitem')).toHaveText(/^refund 3\.0\.0It is here already\. In Studio it was signed again, with the report of newer tests\. Installing it brings that report, and nothing else changes\.Install$/)
  await expectAccessible(page)
  const button = studio.getByRole('button', { name: 'Install the new signature of refund 3.0.0 from Studio' })
  await button.click()
  // the release was here before, and that is no sign that it was installed now
  await expect(studio.getByRole('alert')).not.toBeEmpty()
  await expect(studio).not.toContainText('refund 3.0.0 is installed')
  lost = false
  await button.click()
  await expect(studio).toContainText('refund 3.0.0 is installed')
  await expect(studio).toContainText('It is the active one already: new runs work with it.')
  await expect(studio).toContainText('Everything that Studio has for this area is installed here.')
  expect(posts).toBe(2)

  // one whose key nobody trusts any more: installing it brings the trust back, and the page says that first
  ;[isSignedAgain, state] = [true, 'revoked']
  const other = await browser.newContext()
  await bench.signInAs(other, 'Ada', { meadow: ['auditor'] })
  const reads = await other.newPage()
  await listed(reads)
  await reads.goto(`${bench.address}/areas/meadow/releases`)
  await expect(region(reads, 'New in Studio')).toContainText('It is here, and is not trusted any more.')
  await expect(region(reads, 'New in Studio').getByRole('button')).toHaveCount(0)
  await expect(region(reads, 'New in Studio')).toContainText('An operator of this area installs them.')
  await expect(region(reads, 'New in Studio').getByRole('link')).toHaveCount(0)
  await other.close()

  // whoever gives the roles of this area, and has not this one, finds the way to it (#2211)
  const third = await browser.newContext()
  await bench.signInAs(third, 'Olivia', { meadow: ['administrator'] })
  const gives = await third.newPage()
  await listed(gives)
  await gives.goto(`${bench.address}/areas/meadow/releases`)
  await region(gives, 'New in Studio').getByRole('link', { name: 'See who has this role, or give it to somebody' }).click()
  await expect(gives.getByRole('heading', { level: 1, name: 'People and keys' })).toBeVisible()
  await third.close()
})

test('in German on a small screen with the keyboard alone; releases of Studio can be installed from the same page', async ({ browser, bench }) => {
  await bench.tell('bookings', { area: 'meadow', limit: LIMIT('5000.00') })
  const { releaseId } = await bench.tell('bookingRelease', { area: 'meadow', limit: LIMIT('8000.00') })
  const context = await browser.newContext({ locale: 'de-DE', viewport: { width: 320, height: 640 } })
  await bench.signInAs(context, 'Otto', { meadow: ['operator'] })
  const page = await context.newPage()
  // no Studio is here: what it has is made up, and studio.integration.ts holds the way of a file from the real one
  const digest = 'a'.repeat(64)
  await page.route('**/studio/releases', (route) => route.fulfill({ json: { connection: { name: 'Halle 3', organization: 'Acme', heardAt: null, refused: null, clockBehindMs: 0 }, releases: [{ package: 'refund', version: '3.0.0', digest, bytes: 1, state: 'published', installed: null }, { package: 'refund', version: '2.0.0', digest: 'b'.repeat(64), bytes: 1, state: 'taken_back', installed: null }] } }))
  await page.route(`**/studio/releases/${digest}/install`, (route) => route.fulfill({ status: 409, json: { error: { code: 'conflict', message: 'x', reason: 'taken_back', requestId: 'r-1' } } }))
  await page.goto(`${bench.address}/areas/meadow/releases`)
  const studio = region(page, 'Neu in Studio')
  await expect(studio.getByRole('listitem')).toHaveCount(1)
  await fits(page)
  await expectAccessible(page)
  await studio.getByRole('button', { name: 'refund 3.0.0 aus Studio installieren' }).focus()
  await page.keyboard.press('Enter')
  await expect(studio).toContainText('Sie wurde in Studio zurückgenommen.')
  await fits(page)

  await page.goto(`${bench.address}/areas/meadow/releases/${releaseId}`)
  await expect(region(page, 'Was sie anders macht als die aktive')).toContainText(/Vorher: Höchstens 5\.000,00\sEUR am Tag/)
  await fits(page)
  await main(page).getByRole('button', { name: /aktivieren$/ }).focus()
  await page.keyboard.press('Enter')
  await expect(dialog(page)).toContainText('Neue Läufe nehmen sie ab diesem Moment.')
  await fits(page)
  await expectAccessible(page)
  await page.keyboard.type('Neues Limit')
  await page.keyboard.press('Tab')
  await page.keyboard.press('Enter')
  await expect(region(page, 'Version')).toContainText('Aktiviert von')
  await fits(page)
  await expectAccessible(page)
  await context.close()
})
