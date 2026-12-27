/**
 * Finding things again in a project that has been worked in for a year (#1663), on the local stack:
 *
 * - A project by the words of its name and its description: the words stand in the address, so back, a reload and a link keep them.
 * - Every try of the last 30 days, every decision about an entry of the map: in parts, with the keyboard, and what was asked for stays when
 *   something new comes, after a reload and on the way back.
 * - A case of a set by what stands in it. Whoever may not read the locked cases does not learn by a search what is in them.
 * - A part that cannot be read says so and can be asked for again. Phones of 320 px, axe in both themes.
 *
 * How many rows there can be is tested with PostgreSQL alone: `tries.integration.ts`, `studio-map.integration.ts`, `studio-tests.integration.ts`.
 */
import type { Page } from '@playwright/test'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { expect, signInAs, signedInRequestContext, test } from '../support/fixtures.ts'
import { closeMessages } from '../support/notices.ts'
import { STAGING_DIR } from '../support/people.ts'
import { platformClient } from '../support/platform.ts'
import { en } from '../support/session-checks.ts'
import { mapPath } from './support/map.ts'
import { example, makeProject } from './support/projects.ts'
import { expectNoSidewaysScroll, leaveStudio, openStudio, studioPaths } from './support/studio.ts'
import { keep, makeSet, refunds, testsPath } from './support/tests.ts'
import { FOUR_MODELS, triesPath, tryArea, TryRuntime } from './support/tries.ts'

test.beforeEach(async ({ page, org }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  await openStudio(page.request, org)
})
test.afterEach(async ({ page, org }) => leaveStudio(page, org))

const PHONE = { width: 320, height: 640 }
const NAME = 'Refund a customer'
const searchOf = (page: Page) => new URL(page.url()).searchParams.get('search')

async function inBothThemes(page: Page): Promise<void> {
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectNoSeriousViolations(page)
  }
}

test('a project among many: by words of its name and description, and the address keeps them', async ({ page, org }) => {
  const client = platformClient(page.request)
  const make = (title: string, description = '') => client.call('studio.projects.create', { params: { orgId: org.id }, body: { title, description } })
  const NAMES = ['Refund a customer', 'Answer a complaint', 'Pay an invoice', 'Order paper', 'Close the month']
  for (const name of NAMES) await make(name)
  await signInAs(page, org.owner.email, studioPaths.home(org.slug))
  const rows = page.locator('[data-studio-project-row]')
  const search = page.getByRole('searchbox', { name: en('studio.projects.find') })
  const status = page.locator('[data-found]')
  await expect(rows).toHaveCount(5)
  await expect(search, 'five projects are seen at once').toHaveCount(0)

  await make('Check an invoice', 'For Café Zürich: every invoice above 1,000 euros.')
  await make('<b>مرحبا</b> 👋', 'Büro & more')
  await page.reload()
  await expect(rows).toHaveCount(7)
  await expect(page.getByRole('search').getByRole('status')).toHaveText('7 projects')
  const long = await page.evaluate(() => history.length)
  await search.pressSequentially('INVOICE zurich cafe')
  await expect(rows).toHaveCount(1)
  await expect(rows).toContainText('Check an invoice')
  await expect(status).toHaveText('1 of 7 projects has these words')
  await expect.poll(() => searchOf(page)).toBe('INVOICE zurich cafe')
  expect(await page.evaluate(() => history.length), 'a letter is no step of the way back').toBe(long)

  // With the keyboard: into the project, and back to what was found
  await search.press('Tab')
  const link = page.getByRole('link', { name: 'Check an invoice', exact: true })
  await expect(link).toBeFocused()
  await link.press('Enter')
  await expect(page.locator('[data-studio-project][data-ready]')).toBeVisible()
  await page.goBack()
  await expect(search).toHaveValue('INVOICE zurich cafe')
  await expect(rows).toHaveCount(1)
  await page.reload()
  await expect(search).toHaveValue('INVOICE zurich cafe')
  await expect(rows).toHaveCount(1)

  await search.fill('invoice')
  await expect(rows).toHaveCount(2)
  await search.fill('مرحبا büro')
  await expect(rows).toHaveCount(1)
  await search.fill('invoice of nobody')
  await expect(rows).toHaveCount(0)
  await expect(status).toHaveText('0 of 7 projects have these words')
  await expect(page.locator('[data-found-none]')).toBeVisible()
  await inBothThemes(page)
  await search.fill('')
  await expect(rows).toHaveCount(7)
  await expect.poll(() => searchOf(page)).toBeNull()

  // A link that somebody sends, on a phone
  await page.setViewportSize(PHONE)
  await page.goto(`${studioPaths.home(org.slug)}?search=invoice`)
  await expect(rows).toHaveCount(2)
  await expect(search).toHaveValue('invoice')
  await expectNoSidewaysScroll(page, 'the projects that were found')
  await inBothThemes(page)
})

test('a try of yesterday: older ones in parts, which stay when a new one comes', async ({ page, org, consoleGuard }) => {
  const project = await makeProject(page.request, org, NAME, example('refund'))
  const runtime = await TryRuntime.connect(page.request, org, 'Berlin', { areas: [tryArea({ models: FOUR_MODELS })] })
  const client = platformClient(page.request)
  const params = { orgId: org.id, projectId: project.id }
  const start = async (models: (string | null)[]) => {
    const { tries } = await client.call('studio.tries.start', { params, body: { runtimeId: runtime.id, area: 'try-out', version: 1, start: { kind: 'workflow', id: 'refund' }, models, input: { invoiceId: 'INV-7', letter: 'It arrived broken.' } } })
    await runtime.take(tries.length)
    for (const { id } of tries) await runtime.end(id, { result: { state: 'done', output: null, problem: null, costUsd: '0.0052', startedAt: '2026-12-25T10:00:00.000Z', endedAt: '2026-12-25T10:00:09.000Z' } })
    return tries
  }
  // 54 tries: one, 13 times four models with the same input, and one
  const [oldest] = await start([null])
  for (let turn = 0; turn < 13; turn++) await start(FOUR_MODELS.map(({ role }) => role))
  await start([null])

  await signInAs(page, org.owner.email, triesPath(org, project))
  const lines = page.locator('[data-try-line]')
  const more = page.locator('[data-more-tries]')
  // One and twelve times four are 49. The four of the next line stay together, so they come with the next part
  await expect(lines).toHaveCount(13)
  await expect(more).toHaveText('Show older tries')
  consoleGuard.allow(/500|Failed to load resource/)
  await page.route((url) => url.pathname.endsWith('/tries') && url.searchParams.has('before'), (route) => route.fulfill({ status: 500, contentType: 'application/json', body: '{"error":{"code":"internal","message":"x","requestId":"r-1"}}' }))
  await more.press('Enter')
  const problem = page.locator('[data-try-part="list"] [data-studio-problem]')
  await expect(problem).toBeVisible()
  await expect(lines).toHaveCount(13)
  await page.unrouteAll({ behavior: 'wait' })
  await problem.getByRole('button').press('Enter')
  await expect(lines).toHaveCount(15)
  await expect(more).toHaveCount(0)
  await expect(problem).toHaveCount(0)

  // A colleague starts one: it comes to the top, and nothing goes away
  const [newest] = await start([null])
  await expect(page.locator(`[data-try-line="${newest!.id}"]`)).toBeVisible({ timeout: 30_000 })
  await expect(lines).toHaveCount(16)
  // The oldest one, and back from it
  const link = page.locator(`[data-try-line="${oldest!.id}"] a`)
  await link.press('Enter')
  await expect(page.locator(`[data-try-column="${oldest!.id}"]`)).toBeVisible()
  await page.goBack()
  await expect(lines).toHaveCount(16)
  await expect(link).toBeFocused()
  await page.reload()
  await expect(lines).toHaveCount(16)

  // By a link the list begins at the top. With the keyboard to the last part, and on with its first line
  await page.setViewportSize(PHONE)
  await page.goto(studioPaths.home(org.slug))
  await page.goto(triesPath(org, project))
  await expect(lines).toHaveCount(14)
  const last = await lines.last().getAttribute('data-try-line')
  await expectNoSidewaysScroll(page, 'the tries')
  await inBothThemes(page)
  await more.press('Enter')
  await expect(lines).toHaveCount(16)
  await expect(page.locator(`[data-try-line="${last}"] + li a`)).toBeFocused()
})

test('who decided about an entry a year ago: all of its decisions, in parts', async ({ page, org, addMember }) => {
  test.setTimeout(120_000)
  const project = await makeProject(page.request, org, NAME, example('refund'))
  await addMember(org, 'admin@acme.test', 'admin')
  const { request: other } = await signedInRequestContext('admin@acme.test')
  const entry = { kind: 'rule', id: 'refund-allowed' } as const
  const at = { params: { orgId: org.id, projectId: project.id, kind: entry.kind, entryId: entry.id } }
  const [owner, admin] = [platformClient(page.request), platformClient(other)]
  let { revision } = await owner.call('studio.map.get', at)
  const give = async (number: number) => void ({ entry: { revision } } = await admin.call('studio.map.decide', { ...at, body: { decision: 'give', revision, owner: `role:desk-${number % 2}`, note: `Turn ${number}.` } }))
  for (let number = 1; number <= 103; number++) await give(number)

  await signInAs(page, org.owner.email, mapPath(org, project, { entry }))
  const decisions = page.locator('[data-decision]')
  const more = page.locator('[data-more-history]')
  await expect(decisions).toHaveCount(50)
  await expect(decisions.first()).toContainText('Turn 103.')
  await expect(more).toHaveText('Show older decisions')
  await more.press('Enter')
  await expect(decisions).toHaveCount(100)
  // The first one that came is where the person goes on: whoever only hears the page would not hear that something came (#1655)
  await expect(decisions.nth(50)).toBeFocused()
  await more.press('Enter')
  await expect(decisions).toHaveCount(103)
  await expect(more).toHaveCount(0)
  await expect(decisions.nth(100)).toBeFocused()
  const text = await decisions.allInnerTexts()
  expect(text.map((one) => Number(/Turn (\d+)\./.exec(one)![1])), 'each of them once, the last one first').toEqual(Array.from({ length: 103 }, (_, index) => 103 - index))

  // Another one, as long as the older ones are open: the page reads the entry again when somebody comes back to it
  await page.reload()
  await expect(decisions).toHaveCount(103)
  await give(104)
  await page.reload()
  await expect(decisions.first()).toContainText('Turn 104.')
  await expect.poll(() => decisions.count()).toBeGreaterThanOrEqual(103)

  await page.setViewportSize(PHONE)
  await page.goto(studioPaths.home(org.slug))
  await page.goto(mapPath(org, project, { entry }))
  await expect(decisions).toHaveCount(50)
  await more.scrollIntoViewIfNeeded()
  await expectNoSidewaysScroll(page, 'an entry with many decisions')
  await inBothThemes(page)
  await other.dispose()
})

test('one case among many: in every list at once, and a locked one only for those who may read it', async ({ page, org, addMember, browser, baseURL }) => {
  const project = await makeProject(page.request, org, NAME, example('refund'))
  await addMember(org, 'editor@acme.test', 'editor')
  const set = await makeSet(page.request, org, project)
  // 100.00 to 159.00 paid as the rule says; 60 more where the people of then said no
  await keep(page.request, org, project, set, refunds(60))
  await keep(page.request, org, project, set, refunds(120).split('\n').map((line, index) => (index > 60 ? line.replace('yes', 'no') : line)).join('\n'))
  const client = platformClient(page.request)
  const params = { orgId: org.id, projectId: project.id, setId: set.id }
  const caseOf = async (search: string) => (await client.call('studio.tests.cases', { params, query: { state: 'ready', search } })).cases
  const [locked] = await caseOf('117.00')
  await client.call('studio.tests.lock', { params, body: { cases: [locked!.id], locked: true } })

  await signInAs(page, org.owner.email, testsPath(org, project, { set: set.id }))
  await closeMessages(page)
  const search = page.getByRole('searchbox', { name: en('studio.tests.search.label') })
  const cards = page.locator('[data-cases][data-ready] > ul > li')
  const lists = page.locator('[data-case-list]')
  const status = page.locator('[data-found]')
  await expect(lists).toHaveText(['Questions (60)', 'Ready (59)', 'Locked (1)', 'Left out (0)'])
  await expect(cards).toHaveCount(50)
  await expect(page.getByText('not searched')).toHaveCount(0)

  // All of the set is searched and not what stands on the page: 219.00 is the last of the questions
  await search.pressSequentially('219.00')
  await expect(cards).toHaveCount(1)
  await expect(cards).toContainText('219.00')
  await expect(status).toHaveText('1 case of this list')
  await expect(lists).toHaveText(['Questions (1)', 'Ready (0)', 'Locked (0)', 'Left out (0)'])
  await expect(search).toBeFocused()
  await expect.poll(() => searchOf(page)).toBe('219.00')

  // The other lists say how many they have, and keep the words
  await search.fill('1') // 160 to 199, 201 and 210 to 219
  await expect(lists).toHaveText(['Questions (51)', 'Ready (59)', 'Locked (1)', 'Left out (0)'])
  await search.fill('Paid 117,00')
  await expect(cards).toHaveCount(0)
  await expect(page.getByText(en('studio.tests.search.none'))).toBeVisible()
  await expect(lists).toHaveText(['Questions (0)', 'Ready (0)', 'Locked (1)', 'Left out (0)'])
  await page.locator('[data-case-list="locked"]').press('Enter')
  await expect(cards).toHaveCount(1)
  await expect(cards).toContainText('117.00')
  await expect(search).toHaveValue('Paid 117,00')
  await page.reload()
  await expect(cards).toHaveCount(1)
  await expect(search).toHaveValue('Paid 117,00')
  await page.goBack()
  await expect(page.locator('[data-case-list="open"]')).toHaveAttribute('aria-current', 'page')
  await expect(cards).toHaveCount(0)

  // More than one part, on a phone and with the keyboard
  await page.setViewportSize(PHONE)
  await page.goto(testsPath(org, project, { set: set.id, cases: 'ready', search: 'paid' }))
  await expect(cards).toHaveCount(50)
  await expect(status).toHaveText('59 cases of this list')
  await expectNoSidewaysScroll(page, 'the cases that were found')
  await inBothThemes(page)
  await page.locator('[data-more-cases]').press('Enter')
  await expect(cards).toHaveCount(59)
  expect(await cards.nth(50).evaluate((one) => one.contains(document.activeElement)), 'the keyboard goes on at the first new case').toBe(true)

  // Whoever may not read the locked cases: the same answer as for something that is nowhere, on the page and from the service
  const context = await browser.newContext({ baseURL })
  const editor = await context.newPage()
  const answers: string[] = []
  editor.on('response', (response) => { if (/\/cases\?/.test(response.url())) void response.text().then((text) => answers.push(text), () => {}) })
  await signInAs(editor, 'editor@acme.test', testsPath(org, project, { set: set.id, cases: 'ready', search: '117.00' }))
  await expect(editor.locator('[data-cases="ready"][data-ready]')).toContainText(en('studio.tests.search.none'))
  await expect(editor.locator('[data-case-list]')).toHaveText(['Questions (0)', 'Ready (0)', 'Left out (0)'])
  await expect(editor.getByText('The locked case is not searched, because only Owners, Admins and Studio approvers can read it.')).toBeVisible()
  const nowhere = editor.getByRole('searchbox', { name: en('studio.tests.search.label') })
  await nowhere.fill('999.99')
  await expect.poll(() => answers.length).toBe(2)
  expect(answers[0], 'the search for a locked case and for none').toBe(answers[1])
  expect(answers[0]).not.toContain('117.00')
  await context.close()
})
