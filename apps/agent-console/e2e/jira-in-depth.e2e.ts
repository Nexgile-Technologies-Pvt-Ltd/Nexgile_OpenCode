/**
 * Jira in depth (ACT-4, #2138) on its page: boards, sprints, links, work logs, versions, projects and up to 50 issues at once, each tried with a made-up Jira before a package has it.
 * What ends for a whole team waits for a yes, and beside the question stands what becomes of each issue.
 */
import type { BrowserContext, Locator, Page } from '@playwright/test'
import { type Bench, expect, test } from './support/bench.ts'
import { fits } from './support/fits.ts'
import { looksRight } from './support/looks-right.ts'
import { settled } from './support/settled.ts'
import { signInEnds } from './support/sign-in-ends.ts'

const main = (page: Page) => page.getByRole('main')
const form = (page: Page) => main(page).getByRole('region', { name: /^Try it: / })
const field = (page: Page, name: string | RegExp) => form(page).getByLabel(name).first()
const tries = (page: Page): Locator => main(page).getByRole('region', { name: 'What came back' }).locator('tbody[data-try-of]')
const german = (page: Page) => page.getByRole('combobox', { name: 'Language' }).selectOption('Deutsch')
const inJira = (bench: Bench, command: string, input: object) => bench.tell('inSystem', { system: 'jira', command, input }) as Promise<any>
interface Sprint { id: number; name: string; state: string; issues: string[] }
const sprints = async (bench: Bench): Promise<Sprint[]> => ((await bench.tell('deskState', { system: 'jira' })) as { sprints: Sprint[] }).sprints
/** A name that no other test has. */
const unique = (name: string): string => `${name} ${crypto.randomUUID().slice(0, 6)}`

async function open(page: Page, bench: Bench, context: BrowserContext, action: string): Promise<void> {
  await bench.signInAs(context, 'Adam Admin', { visits: ['administrator', 'builder'] })
  await go(page, bench, action)
}
async function go(page: Page, bench: Bench, action: string): Promise<void> {
  await page.goto(`${bench.address}/areas/visits/connections/ready/jira?connection=jira&action=${action}`)
  await expect(form(page)).toBeVisible()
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
/** A board of its own with a sprint that runs: two issues are done in it, and `open` are not. */
async function runningSprint(bench: Bench, open: number): Promise<{ board: string; sprint: string; next: string; issues: string[] }> {
  const [board, sprint, next] = [unique('Shop board'), unique('Sprint'), unique('Next')]
  await inJira(bench, 'board', { name: board, projects: ['PAY'] })
  const issues: string[] = []
  for (let at = 0; at < open + 2; at++) issues.push((await inJira(bench, 'issue', { project: 'PAY', title: `Work ${at + 1} of ${sprint}` })).issue)
  for (const name of [sprint, next]) await inJira(bench, 'sprint', { board, name })
  await inJira(bench, 'sprint', { sprint, state: 'active', issues })
  for (const issue of issues.slice(0, 2)) await inJira(bench, 'change', { issue, state: 'Done' })
  // the search of the cloud is behind, and so is what it says of a sprint
  await bench.tell('minutesGoBy', { minutes: 2 })
  return { board, sprint, next, issues }
}

test('every action stands under what it is about, in both languages, with whether it reads, changes or asks first, and is found by the words of people', async ({ page, context, bench }) => {
  await bench.signInAs(context, 'Adam Admin', { visits: ['administrator', 'builder'] })
  await page.goto(`${bench.address}/areas/visits/connections/ready/jira?connection=jira`)
  await expect(page.getByRole('heading', { level: 1, name: 'Jira' })).toBeVisible()
  for (const heading of ['Boards and sprints', 'Links and work', 'Versions and projects']) await expect(main(page).getByRole('rowheader', { name: heading, exact: true })).toBeVisible()
  const line = (action: string) => main(page).getByRole('row').filter({ has: page.getByRole('link', { name: action, exact: true }) })
  for (const [action, effect] of [['List sprints', 'Reads'], ['Make a sprint', 'Changes'], ['Start a sprint', 'Asks a person first'], ['Close a sprint', 'Asks a person first'], ['Release a version', 'Asks a person first'], ['Make a project', 'Asks a person first']] as const)
    await expect(line(action), action).toContainText(effect)
  // it needs seven rights: a line has room for the first ones, and the opened action names each
  await expect(line('Read a sprint')).toContainText(/and [1-9] more/)
  await expect(line('Read a sprint')).not.toContainText('read:jql:jira')
  await line('Read a sprint').getByRole('link').click()
  await expect(main(page).getByText('read:jql:jira', { exact: true })).toBeVisible()
  await expect(main(page).getByText('read:sprint:jira-software', { exact: true })).toBeVisible()
  await looksRight(page)
  const search = main(page).getByRole('searchbox', { name: 'Find an action' })
  for (const [words, found] of [['finish the sprint', 'Close a sprint'], ['Sprint beenden', 'Close a sprint'], ['many issues at once', 'Make up to 50 issues'], ['duplicate of', 'Link two issues'], ['Zeit buchen', 'Write a work log']] as const) {
    await search.fill(words)
    await expect(main(page).getByRole('link', { name: new RegExp(`^${found}`) }).first(), words).toBeVisible()
    // a word of Jira itself, such as the sprint, does not bring each of its actions
    await expect(main(page).getByRole('link', { name: 'Find people', exact: true }), words).toHaveCount(0)
  }
  await search.fill('')
  await german(page)
  for (const heading of ['Boards und Sprints', 'Verknüpfungen und Arbeit', 'Versionen und Projekte']) await expect(main(page).getByRole('rowheader', { name: heading, exact: true })).toBeVisible()
  await fits(page)
  await looksRight(page)
})

test('a sprint ends after a yes, and the answer names each issue and what became of it: what was open is in the next one', async ({ page, context, bench }) => {
  const { board, sprint, next, issues } = await runningSprint(bench, 2)
  await open(page, bench, context, 'close-sprint')
  await expect(form(page)).toContainText('Made-up account')
  await field(page, /^Board/).fill(board)
  await field(page, /^Sprint/).fill(sprint)
  await field(page, /^Open issues go to/).fill(next)
  const waits = await press(page)
  await expect(waits).toContainText('Waits for your yes')
  await expect(waits).toContainText(/a whole team works with/)
  // what becomes of each stands there before anybody presses, and that nobody opens it again
  for (const issue of issues.slice(2)) await expect(waits).toContainText(issue)
  await expect(waits).toContainText('It cannot be taken back.')
  await looksRight(page)
  expect((await sprints(bench)).find(({ name }) => name === sprint)!.state).toBe('active')
  await sayYes(page, waits)
  const rows = waits.getByRole('table').last().getByRole('row')
  await expect(rows).toHaveCount(5)
  for (const [at, issue] of issues.entries()) await expect(rows.filter({ hasText: issue })).toContainText(at < 2 ? /done/i : /moved/i)
  await looksRight(page)
  const after = await sprints(bench)
  expect(after.find(({ name }) => name === sprint)!.state).toBe('closed')
  expect(after.find(({ name }) => name === next)!.issues.sort()).toEqual(issues.slice(2).sort())
})

test('the whole way: a sprint is made, ten issues go into it, it starts, two are linked, work is logged and a version goes out', async ({ page, context, bench }) => {
  test.setTimeout(180_000)
  const [board, sprint, version] = [unique('Way board'), unique('Way'), unique('9.1')]
  await inJira(bench, 'board', { name: board, projects: ['PAY'] })
  await open(page, bench, context, 'make-issues')
  const issues: string[] = []
  for (let at = 0; at < 10; at++) issues.push((await inJira(bench, 'issue', { project: 'PAY', title: `Step ${at + 1}` })).issue)

  await go(page, bench, 'make-sprint')
  await field(page, /^Board/).fill(board)
  await field(page, /^Name/).fill(sprint)
  await expect(await press(page)).toHaveAttribute('data-state', 'done')

  await go(page, bench, 'move-to-sprint')
  await field(page, /^Board/).fill(board)
  await field(page, /^Sprint/).fill(sprint)
  const keys = form(page).getByLabel(/^(?:Key|Issue)/)
  const add = form(page).getByRole('button', { name: /^Add/ }).first()
  while ((await keys.count()) < 10) await add.click()
  for (const [at, issue] of issues.entries()) await keys.nth(at).fill(issue)
  await expect(await press(page)).toHaveAttribute('data-state', 'done')
  expect((await sprints(bench)).find(({ name }) => name === sprint)!.issues.sort()).toEqual([...issues].sort())

  await go(page, bench, 'link-issues')
  await field(page, /^Key of the issue/).fill(issues[0]!)
  await field(page, /^What the first/).fill('blocks')
  await field(page, /^Key of the other/).fill(issues[1]!)
  await expect(await press(page)).toHaveAttribute('data-state', 'done')

  await go(page, bench, 'write-work-log')
  await field(page, /^Key of the issue/).fill(issues[0]!)
  await field(page, /^How long/).fill('2h 30m')
  await expect(await press(page)).toHaveAttribute('data-state', 'done')

  await inJira(bench, 'version', { project: 'PAY', name: version, issues: issues.slice(0, 3) })
  await bench.tell('minutesGoBy', { minutes: 2 })
  await go(page, bench, 'release-version')
  await field(page, /^Key of the project/).fill('PAY')
  await field(page, /^Version/).fill(version)
  const waits = await press(page)
  await expect(waits).toContainText('Waits for your yes')
  // the issues of it that are not done are named before
  await expect(waits).toContainText(issues[0]!)
  await sayYes(page, waits)
})

test('a board with 1,000 issues: they are there on the page in a second after the answer, and the page of Jira opens in a second', { tag: '@speed' }, async ({ page, context, bench }) => {
  test.setTimeout(180_000)
  const board = unique('Large board')
  await inJira(bench, 'board', { name: board, projects: ['PAY'] })
  await Promise.all(Array.from({ length: 1_000 }, (_, at) => inJira(bench, 'issue', { project: 'PAY', title: `Entry ${at + 1}` })))
  await bench.tell('minutesGoBy', { minutes: 2 })
  await open(page, bench, context, 'find-issues-on-board')
  await field(page, /^Board/).fill(board)
  const found = await press(page)
  await expect(found).toHaveAttribute('data-state', 'done')
  await expect(found).toContainText(/\d+ entries/)
  await looksRight(page)
  const took: number[] = []
  for (let time = 0; time < 21; time++) {
    const began = performance.now()
    await page.goto(`${bench.address}/areas/visits/connections/ready/jira?connection=jira${time % 2 === 0 ? '' : '&action=close-sprint'}`)
    await expect(main(page).getByRole('link', { name: 'Release a version', exact: true })).toBeVisible()
    took.push(performance.now() - began)
  }
  took.sort((a, b) => a - b)
  console.log(`the page of Jira, 21 times: ${Math.round(took[10]!)} ms in the middle, ${Math.round(took[19]!)} ms p95`)
  expect(took[19]!).toBeLessThan(1_000)
})

test('strange names stay as they were typed, and a fault, the end of the sign-in and a slow Jira lose nothing and make one sprint', async ({ page, context, bench }) => {
  const strange = `Zahlung über 1.000 € <b>nicht fett</b> 🧾 \u05ea\u05e9\u05dc\u05d5\u05dd ${'sehr lang '.repeat(20)}`.slice(0, 200).trim()
  const board = unique('Board <i>ü</i> 🧭')
  await inJira(bench, 'board', { name: board, projects: ['PAY'] })
  const { issue } = await inJira(bench, 'issue', { project: 'PAY', title: strange })
  await open(page, bench, context, 'read-issue')
  await field(page, /^Key/).fill(issue)
  await expect(await press(page)).toContainText(strange)
  await fits(page)

  await go(page, bench, 'make-sprint')
  const name = unique('Sprint <b>1</b> ü')
  await field(page, /^Board/).fill(board)
  await field(page, /^Name/).fill(name)
  const everythingStands = async () => {
    await expect(field(page, /^Board/)).toHaveValue(board)
    await expect(field(page, /^Name/)).toHaveValue(name)
  }
  const again = form(page).getByRole('button', { name: 'Try it', exact: true })
  const isTry = (url: URL) => /\/connections\/jira\/tries?$/.test(url.pathname)
  await page.route(isTry, (route) => (route.request().method() === 'GET' ? route.fallback() : route.fulfill({ status: 500, json: { error: { code: 'internal', message: 'Something went wrong.', requestId: 'r-42' } } })))
  await again.click()
  await expect(main(page).getByRole('alert')).toContainText('r-42')
  await everythingStands()
  await page.unroute(isTry)

  const signIn = await signInEnds(page)
  await again.click()
  await expect(page.getByRole('dialog', { name: 'You are signed out' })).toBeVisible()
  await signIn()
  await page.keyboard.press('Escape')
  await everythingStands()

  let sent = 0
  await page.route(isTry, async (route) => {
    if (route.request().method() === 'GET') return route.fallback()
    sent++
    await new Promise((done) => setTimeout(done, 5_000))
    await route.continue()
  })
  const before = await tries(page).count()
  await again.dblclick()
  await expect(tries(page)).toHaveCount(before + 1, { timeout: 20_000 })
  await expect(tries(page).first()).toHaveAttribute('data-state', 'done', { timeout: 20_000 })
  await expect(tries(page).first()).toContainText(name)
  expect([sent, (await sprints(bench)).filter((one) => one.name === name).length]).toEqual([1, 1])
})
