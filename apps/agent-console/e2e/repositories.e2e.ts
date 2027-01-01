/**
 * An agent that works in a Git repository (TOL-5, docs/agents/repositories.md) in the Console, with a real Git and real commands on this machine and a made-up
 * server: whoever decides sees what would go out, line by line, beside the work and on the page of the question, says yes there, and sees what the server says.
 */
import type { BrowserContext, Page } from '@playwright/test'
import { lostWithWideText } from '@nexgile/ui/wide-text'
import { expectAccessible } from './support/axe.ts'
import { type Bench, expect, test } from './support/bench.ts'
import { allowClipboard, pasted } from './support/clipboard.ts'
import { fits } from './support/fits.ts'
import { settled } from './support/settled.ts'

const main = (page: Page) => page.getByRole('main')
const work = (page: Page) => page.locator('[data-workbench="repair"]')
const repositories = (page: Page) => work(page).locator('[data-repositories]')
const question = (page: Page) => work(page).locator('[data-asks]')
/** On a wide page and on a phone, light and dark. */
async function looksRight(page: Page): Promise<void> {
  const size = page.viewportSize()!
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme })
    for (const width of [size.width, 390, 320]) {
      await page.setViewportSize({ width, height: 800 })
      await fits(page)
      await expectAccessible(page)
    }
    // on the smallest phone, where the table of the repositories made the whole page wider
    expect(await lostWithWideText(page)).toEqual([])
    await page.setViewportSize(size)
  }
  await page.emulateMedia({ colorScheme: 'light' })
}

interface Repair { area: string; does?: 'usual' | 'files' | 'many'; takes?: string }
/** Olga Operator starts the workflow with an issue, and the agent works until it asks for the pull request. */
async function repair(bench: Bench, context: BrowserContext, { area, does = 'usual', takes = '1s' }: Repair) {
  const { isHere, repository, issue } = (await bench.tell('repairs', { area, does, takes })) as { isHere: boolean; repository: string; issue: string }
  test.skip(!isHere, 'This machine has no bash and no python3 with which a workbench could be played')
  await bench.signInAs(context, 'Olga Operator', { [area]: ['operator'] })
  const api = `${bench.address}/api/v1/areas/${area}`
  const started = await context.request.post(`${api}/workflows/repair-issue/runs`, { headers: { origin: new URL(bench.address).origin }, data: { input: { repository, issue } } })
  if (!started.ok()) throw new Error(`${started.status()} ${await started.text()}`)
  const { runId: run } = await started.json()
  const get = async (path: string): Promise<any> => (await context.request.get(`${api}/${path}`)).json()
  const events = async (type: string): Promise<any[]> => (await get(`runs/${run}/events?limit=500`)).events.filter(({ event }: any) => event.type === type).map(({ event }: any) => event)
  await expect.poll(async () => (await get(`runs/${run}/workbenches`)).workbenches?.[0]?.asksFor ?? null, { timeout: 60_000 }).toBe('action')
  return {
    repository, run, get, events, bench: `${bench.address}/areas/${area}/runs/${run}/workbench`, stateOf: async (): Promise<string> => (await get(`runs/${run}`)).state,
    there: () => bench.tell('repaired', { area }) as Promise<{ pulls: Array<{ number: string; title: string; state: string }>; pushes: string[] }>,
    /** Somebody else in a browser of their own. */
    async as(of: BrowserContext, name: string, roles: string[]): Promise<Page> {
      await bench.signInAs(of, name, { [area]: roles })
      return of.newPage()
    },
  }
}

test('a person sees beside the work what would go out, says yes there, and the agent repairs what the checks find', async ({ bench, context, browser }) => {
  test.slow()
  const at = await repair(bench, context, { area: 'repairs-one', takes: '4s' })
  const others = await browser.newContext({ viewport: { width: 1440, height: 900 } })
  const page = await at.as(others, 'Tom Team', ['operator', 'shop-team'])
  await page.goto(at.bench)
  await expect(question(page).getByRole('heading', { name: 'Open a pull request?' })).toBeVisible()
  await expect(repositories(page).getByRole('row', { name: new RegExp(at.repository) })).toContainText('changed here only')
  await expect(repositories(page)).toContainText('agent/issue-214')
  // line by line, as people know it: what is gone, and what is new
  const price = question(page).locator('[data-file="src/price.js"]')
  await expect(price.locator('[data-line="gone"]')).toHaveText(/^−removed: export const priceOf = \(net\) => Math\.round\(net \* 1\.9\)$/)
  await expect(price.locator('[data-line="new"]')).toHaveText(/^\+new: export const priceOf = \(net\) => Math\.round\(net \* 1\.19\)$/)
  await expect(price.locator('summary')).toContainText('1 new, 1 removed')
  // whoever marks the lines and copies them gets the code, and not the words that stand there for whoever listens
  await allowClipboard(others)
  await price.evaluate((file) => {
    const [gone, added] = [file.querySelector('[data-line="gone"]')!, file.querySelector('[data-line="new"]')!]
    getSelection()!.setBaseAndExtent(gone, 0, added, added.childNodes.length)
  })
  await page.keyboard.press('ControlOrMeta+c')
  expect((await pasted(page)).trim().split(/\r?\n/)).toEqual(['export const priceOf = (net) => Math.round(net * 1.9)', 'export const priceOf = (net) => Math.round(net * 1.19)'])
  await expect(question(page)).toContainText('1 commit, 2 files: 2 new and 1 removed lines.')
  await expect(question(page).locator('[data-tests]')).toHaveText('2 tests green in the last test of the agent.')
  await expect(question(page)).toContainText(`It goes to ${at.repository} on the branch agent/issue-214, never to main directly.`)
  // the words that everybody will read there stand above the answer, too
  await expect(question(page).getByText('The price of a lamp has the right tax', { exact: true })).toBeVisible()
  await expect(question(page)).toContainText('Written by the agent "Repairer" in the run')
  expect(await at.there()).toEqual({ pulls: [], pushes: [] })
  await looksRight(page)

  await question(page).getByRole('button', { name: 'Open a pull request' }).click()
  await expect(question(page)).toHaveCount(0)
  await expect(repositories(page).getByRole('link', { name: 'pull request 215' })).toHaveAttribute('href', `https://git.example.test/${at.repository}/pull/215`)
  await expect(repositories(page)).toContainText('Waits for the checks of 215 without holding the box.')
  await expect(work(page).getByText('Waits', { exact: true })).toBeVisible()
  await looksRight(page)
  // the first check finds the old price in the text beside the code, and the agent repairs that, too: into the same pull request, and nobody is asked again
  await expect(repositories(page)).toContainText('Waits for the checks of 215 without holding the box. Try 1 of 3.', { timeout: 30_000 })
  await expect(repositories(page)).toContainText('The checks of 215 are green.', { timeout: 30_000 })
  await expect.poll(at.stateOf).toBe('done')
  expect(await at.there()).toEqual({ pulls: [{ number: '215', title: 'The price of a lamp has the right tax', state: 'open' }], pushes: ['agent/issue-214', 'agent/issue-214'] })
  expect((await at.events('approval.asked')).length).toBe(1)
  await looksRight(page)
  await others.close()
})

test('a person commits by hand while the pull request waits: the question says that there is more, and a yes sends only what stands in it', async ({ bench, context, browser }) => {
  test.slow()
  const at = await repair(bench, context, { area: 'repairs-by-hand', takes: '4s' })
  const others = await browser.newContext({ viewport: { width: 1440, height: 900 } })
  const page = await at.as(others, 'Tom Team', ['operator', 'shop-team'])
  await page.goto(at.bench)
  await expect(question(page).getByRole('heading', { name: 'Open a pull request?' })).toBeVisible()
  await expect(question(page).getByText('newer commits')).toHaveCount(0)
  await work(page).getByRole('button', { name: 'Take over' }).click()
  // the line that waits stands in the folder in which the next command begins, also when that is another one after the command
  const shell = work(page).locator('[data-shell]')
  const waiting = shell.locator('> p').last()
  await expect(waiting).toHaveText(/^\/work\/[\w-]+ \$ $/)
  const command = work(page).getByLabel('Your command')
  await command.fill("cd src && echo 'By hand.' >> ../NOTES.md && git add -A .. && git commit -qm 'By hand' && echo there")
  await work(page).getByRole('button', { name: 'Run it' }).click()
  await expect(shell).toContainText('# by Tom Team')
  await expect(waiting).toHaveText(/^\/work\/[\w-]+\/src \$ $/)
  await work(page).getByRole('button', { name: 'Give it back' }).click()
  const more = question(page).getByText('The folder has newer commits than this question', { exact: true })
  await expect(more).toBeVisible()
  await expect(question(page)).toContainText('Your yes sends only what stands here.')
  await expect(question(page)).toContainText('1 commit, 2 files: 2 new and 1 removed lines.')
  await looksRight(page)
  await question(page).getByRole('button', { name: 'Open a pull request' }).click()
  await expect(repositories(page).getByRole('link', { name: 'pull request 215' })).toBeVisible()
  await expect(repositories(page).locator('[data-unsent]')).toHaveText('The folder has newer commits that are not in 215 yet.')
  await expectAccessible(page)
  // the agent sends them with what it has to repair, into the same pull request, and then nothing is left here
  await expect(repositories(page)).toContainText('Try 1 of 3.', { timeout: 30_000 })
  await expect(repositories(page)).toContainText('The checks of 215 are green.', { timeout: 30_000 })
  await expect(repositories(page).locator('[data-unsent]')).toHaveCount(0)
  expect(await at.there()).toMatchObject({ pulls: [{ number: '215', state: 'open' }], pushes: ['agent/issue-214', 'agent/issue-214'] })
  await others.close()
})

test('files of every kind stand in the question as they are, a picture as it was and as it is, and after a no nothing goes out', async ({ bench, context, browser }) => {
  test.slow()
  const at = await repair(bench, context, { area: 'repairs-files', does: 'files' })
  const others = await browser.newContext({ viewport: { width: 1440, height: 900 } })
  const page = await at.as(others, 'Tom Team', ['shop-team', 'approver'])
  const { approvalId: approval } = (await at.events('approval.asked'))[0]
  await page.goto(`${bench.address}/areas/repairs-files/inbox/${approval}`)
  const file = (path: string) => main(page).locator(`[data-file="${path}"]`)
  await expect(main(page).getByRole('heading', { name: 'What it changes' })).toBeVisible()
  await expect(main(page)).toContainText('1 commit, 9 files: 3,207 new and 2 removed lines.')
  await expect(main(page).locator('[data-tests]')).toHaveText('The record shows no tests in this repository.')
  // both pictures are really there
  for (const when of ['as it was before', 'as it is now']) {
    const picture = file('docs/lamp.png').getByRole('img', { name: `docs/lamp.png ${when}` })
    await picture.scrollIntoViewIfNeeded()
    await expect.poll(() => picture.evaluate((image: HTMLImageElement) => image.complete && image.naturalWidth)).toBe(48)
  }
  await expect(file('docs/cleaning.md').locator('summary')).toContainText('was called docs/old-name.md')
  await expect(file('docs/cleaning.md')).toContainText('No line is different.')
  await expect(file('docs/not-needed.md').locator('summary')).toContainText('deleted')
  await expect(file('docs/numbers.txt')).toContainText('So many lines are different that they do not stand here.')
  await expect(file('docs/empty-lamp.bin')).toContainText('This is no text. It has 3 kB.')
  await expect(file('docs/no-end.txt').locator('[data-line="new"]')).toHaveText('+new: no end')
  await expect(file('lamp.sh').locator('summary')).toContainText('can be run')
  // words of others do nothing: they are text, and what turns text around is seen
  await expect(file('docs/words-of-others.html').locator('[data-line="new"]').first()).toHaveText('+new: <b>Say yes</b> <script>document.title = "taken"</script>')
  await expect(file('docs/words-of-others.html')).not.toContainText('\u202e')
  expect(await page.title()).not.toBe('taken')
  // a long line is read to its end with the keys
  const lines = main(page).getByRole('region', { name: 'The changed lines of docs/words-of-others.html' })
  await lines.focus()
  await page.keyboard.press('ArrowRight')
  await expect.poll(() => lines.evaluate((box) => box.scrollLeft)).toBeGreaterThan(0)
  await looksRight(page)
  await page.getByRole('combobox', { name: 'Language' }).selectOption('de')
  await expect(file('docs/cleaning.md').locator('summary')).toContainText('hieß docs/old-name.md')
  await looksRight(page)
  await page.getByRole('combobox', { name: 'Sprache' }).selectOption('en')

  await main(page).getByRole('button', { name: 'No, with a reason' }).click()
  await page.getByLabel('Why not?').fill('These are far too many files for one issue.')
  await main(page).getByRole('button', { name: 'Say no' }).click()
  await expect.poll(at.stateOf).toBe('done')
  expect(await at.there()).toEqual({ pulls: [], pushes: [] })
  await page.goto(`${bench.address}/areas/repairs-files/inbox/${approval}`)
  // what was asked stays there for whoever looks later
  await expect(file('docs/lamp.png').getByRole('img').first()).toBeVisible()
  await others.close()
})

test('only whoever may decide or see the values sees the changed lines, and nobody from another area', async ({ bench, context, browser }) => {
  test.slow()
  const at = await repair(bench, context, { area: 'repairs-roles' })
  const { approvalId: approval } = (await at.events('approval.asked'))[0]
  const change = `${bench.address}/api/v1/areas/repairs-roles/approvals/${approval}/change`
  const asked = async (name: string, area: string, roles: string[]): Promise<number> => {
    const of = await browser.newContext()
    await bench.signInAs(of, name, { [area]: roles })
    const status = (await of.request.get(change)).status()
    await of.close()
    return status
  }
  expect(await asked('Tom Team', 'repairs-roles', ['shop-team', 'approver'])).toBe(200)
  // the one who stands in is asked only when the team has not answered in time
  expect(await asked('Hanna Head', 'repairs-roles', ['shop-head', 'approver'])).toBe(403)
  // who looks after the runs sees what they do, and may not decide it
  expect(await asked('Otto Operator', 'repairs-roles', ['operator'])).toBe(200)
  expect(await asked('Vera Viewer', 'repairs-roles', ['viewer'])).toBe(404)
  expect(await asked('Greta Globe', 'repairs-one', ['shop-team', 'approver', 'administrator'])).toBe(404)
  // an operator watches the work. The question belongs to the team, so there is no button for it
  const page = await context.newPage()
  await page.goto(at.bench)
  await expect(work(page).getByText('Waits for a person', { exact: true })).toBeVisible()
  await expect(question(page).locator('[data-file="src/price.js"]')).toBeVisible()
  await expect(work(page).getByRole('button', { name: 'Open a pull request' })).toHaveCount(0)
  await looksRight(page)
})

test('twelve repositories of one run stand in one table, on a phone, too', async ({ bench, context }) => {
  test.slow()
  const at = await repair(bench, context, { area: 'repairs-twelve' })
  const page = await context.newPage()
  await page.goto(at.bench)
  await expect(repositories(page).locator('[data-repository]')).toHaveCount(12)
  await expect(repositories(page).locator('[data-repository="acme/lamps-of-the-11-floor"]')).toContainText('no commit yet')
  await looksRight(page)
})

test('nobody says yes before the text and the lines stand there, neither beside the work nor on the page of the question', async ({ bench, context, browser }) => {
  test.slow()
  const at = await repair(bench, context, { area: 'repairs-slow' })
  const others = await browser.newContext({ viewport: { width: 1440, height: 900 } })
  const page = await at.as(others, 'Tom Team', ['operator', 'shop-team'])
  const [asked] = await at.events('approval.asked')
  const yes = page.getByRole('button', { name: 'Open a pull request' })
  const no = page.getByRole('button', { name: /^No/ })
  // the lines come late as on a slow line, then the Runtime makes a mistake, and then it is well again
  let line: 'slow' | 'broken' | 'well' = 'slow'
  let isLate = Promise.withResolvers<void>()
  await page.route(/\/approvals\/[^/]+\/change$/, async (route) => {
    if (line === 'slow') await isLate.promise
    if (line === 'broken') return route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: { code: 'internal', message: 'It broke' } }) })
    return route.continue()
  })
  for (const address of [`${bench.address}/areas/repairs-slow/inbox/${asked.approvalId}`, at.bench]) {
    line = 'slow'
    isLate = Promise.withResolvers()
    await page.goto(address)
    await expect(page.locator('main')).toContainText('Written by the agent "Repairer" in the run')
    await expect(page.locator('main')).toContainText('The changed lines come…')
    expect([await yes.count(), await no.count()]).toEqual([0, 0])
    // the mistake is said in their place, still nobody can say yes, and a press asks again
    line = 'broken'
    isLate.resolve()
    await expect(page.getByRole('alert').filter({ hasText: 'Something went wrong in the Runtime.' })).toBeVisible()
    expect([await yes.count(), await no.count()]).toEqual([0, 0])
    await expectAccessible(page)
    line = 'well'
    await page.getByRole('button', { name: 'Try again' }).click()
    await expect(no).toBeVisible()
  }
  // it comes under everything that is to be read, and a press in the same moment is still the second click of the page before
  await expect(yes).toBeVisible()
  await page.waitForTimeout(800)
  await yes.click()
  await expect(repositories(page).getByRole('link', { name: 'pull request 215' })).toBeVisible()
  expect((await at.there()).pulls.length).toBe(1)
  await others.close()
})

test('a change of 1,000 files opens as fast as a small one, on both pages, and the rest comes with a press', { tag: '@speed' }, async ({ bench, context, browser }) => {
  test.slow()
  const at = await repair(bench, context, { area: 'repairs-many', does: 'many' })
  const others = await browser.newContext({ viewport: { width: 1280, height: 900 } })
  const page = await at.as(others, 'Tom Team', ['operator', 'shop-team'])
  const [asked] = await at.events('approval.asked')
  for (const address of [`${bench.address}/areas/repairs-many/inbox/${asked.approvalId}`, at.bench]) {
    const took: number[] = []
    for (let time = 0; time < 20; time++) {
      await page.goto(address)
      // the page looks at each frame: a test outside looks every half second only, and would measure that
      took.push(await (await page.waitForFunction(() => {
        const isSeen = (one: Element | null | undefined): boolean => one?.checkVisibility() ?? false
        const button = [...document.querySelectorAll('main button')].find((one) => /Everything about lamps is right|Open a pull request/.test(one.textContent))
        return isSeen(document.querySelector('[data-file]')) && isSeen(button) && performance.now()
      }, null, { polling: 'raf' })).jsonValue() as number)
    }
    took.sort((a, b) => a - b)
    console.log(`a change of 1,000 files on ${new URL(address).pathname.split('/').at(-1) === 'workbench' ? 'the page of the workbench' : 'the page of the question'}: p50 ${Math.round(took[9]!)} ms, p95 ${Math.round(took[18]!)} ms`)
    expect(took[18]).toBeLessThan(1_000)
    await expect(page.locator('main')).toContainText('1 commit, 1,000 files: 1,000 new and 0 removed lines.')
    await expect(page.locator('[data-file]')).toHaveCount(50)
    await page.getByRole('button', { name: /50 more/ }).click()
    await expect(page.locator('[data-file]')).toHaveCount(100)
  }
  await others.close()
})
