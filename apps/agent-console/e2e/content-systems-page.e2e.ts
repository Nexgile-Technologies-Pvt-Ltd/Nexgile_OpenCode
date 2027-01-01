/**
 * Contentful, n8n, Algolia, arXiv and Hacker News (APP-3, #2148) on their pages: an entry is changed in two languages and published after a yes that sees what was there before, a workflow
 * over there gives its result, and long answers stay fast.
 */
import type { BrowserContext, Locator, Page } from '@playwright/test'
import { expectAccessible } from './support/axe.ts'
import { ALL_ON, type Bench, expect, test } from './support/bench.ts'
import { fits } from './support/fits.ts'
import { looksRight } from './support/looks-right.ts'
import { settled } from './support/settled.ts'
import { signInEnds } from './support/sign-in-ends.ts'

type System = 'contentful' | 'n8n' | 'algolia' | 'arxiv' | 'hacker-news'
/** "Opening hours", whose draft is another one than what everybody sees. */
const HOURS = 'demFH7vG2YkXiY9usAKOqW'
const main = (page: Page) => page.getByRole('main')
const form = (page: Page) => main(page).getByRole('region', { name: /^Try it: / })
const tries = (page: Page): Locator => main(page).getByRole('region', { name: 'What came back' }).locator('tbody[data-try-of]')
const go = async (page: Page, bench: Bench, system: System, action: string): Promise<void> => {
  await page.goto(`${bench.address}/areas/visits/connections/ready/${system}?connection=${system}&action=${action}`)
  await expect(form(page)).toBeVisible()
  await settled(page)
}
async function press(page: Page): Promise<Locator> {
  const before = await tries(page).count()
  await form(page).getByRole('button', { name: 'Try it', exact: true }).click()
  await expect(tries(page)).toHaveCount(before + 1)
  await expect(tries(page).first()).not.toHaveAttribute('data-state', 'works', { timeout: 30_000 })
  return tries(page).first()
}
const signedIn = (bench: Bench, context: BrowserContext) => bench.signInAs(context, 'Adam Admin', { visits: ['administrator', 'builder'] })
interface Entry { id: string; fields: Record<string, Record<string, unknown>>; seen: Record<string, Record<string, unknown>> }
async function entry(bench: Bench): Promise<Entry> {
  const { spaces } = (await bench.tell('deskState', { system: 'contentful' })) as { spaces: { fabrikam: { environments: { master: Entry[] } } } }
  return spaces.fabrikam.environments.master.find(({ id }) => id === HOURS)!
}

test('the opening hours are changed in two languages, and everybody sees them only after a yes that shows the words of before and of now', async ({ page, context, bench }) => {
  const [english, german] = [`From 8 to 20, <b>all days</b> 🙂 مرحبا بكم ${'Donaudampfschifffahrtsgesellschaft'.repeat(5)} ${crypto.randomUUID().slice(0, 6)}`, `Von 8 bis 20 Uhr, täglich für Sie geöffnet ${crypto.randomUUID().slice(0, 6)}`]
  const before = await entry(bench)
  await signedIn(bench, context)
  await go(page, bench, 'contentful', 'change-entry')
  const values = form(page).getByRole('textbox', { name: /^The value: a text/ })
  await values.nth(0).fill(english)
  await values.nth(1).fill(german)
  const changed = await press(page)
  await expect(changed).toHaveAttribute('data-state', 'done')
  await looksRight(page)
  const draft = await entry(bench)
  expect(draft.fields.summary).toEqual({ 'en-US': english, 'de-DE': german })
  expect(draft.seen).toEqual(before.seen)

  await go(page, bench, 'contentful', 'publish-entry')
  const waits = await press(page)
  await expect(waits).toContainText('Waits for your yes')
  await expect(waits).toContainText('because everybody can see it')
  for (const words of [String(before.seen.summary!['en-US']), english, String(before.seen.summary!['de-DE']), german]) await expect(waits).toContainText(words)
  await looksRight(page)
  expect((await entry(bench)).seen).toEqual(before.seen)
  await settled(page)
  await waits.getByRole('button', { name: 'Yes, do it' }).click()
  await expect(waits).toHaveAttribute('data-state', 'done')
  expect((await entry(bench)).seen.summary).toEqual({ 'en-US': english, 'de-DE': german })
})

const runsThere = async (bench: Bench) => ((await bench.tell('deskState', { system: 'n8n' })) as { sites: { fabrikam: { runs: Array<{ workflow: string; status: string }> } } }).sites.fabrikam.runs

test('a workflow over there is started with values of the form, its answer stands there, and it is on the list of runs', async ({ page, context, bench }) => {
  await signedIn(bench, context)
  await go(page, bench, 'n8n', 'start-workflow')
  await form(page).getByRole('textbox', { name: /^Its name, its number/ }).fill('Give it back')
  await form(page).getByRole('textbox', { name: 'Name of the field' }).fill('customer')
  await form(page).getByRole('textbox', { name: 'Value', exact: true }).fill('Müller & Söhne <b>')
  const started = await press(page)
  await expect(started).toContainText('Waits for your yes')
  await expect(started).toContainText('because it starts a program over there, which can do more')
  await looksRight(page)
  expect((await runsThere(bench)).filter(({ workflow }) => workflow === 'echo')).toEqual([])
  await settled(page)
  await started.getByRole('button', { name: 'Yes, do it' }).click()
  await expect(started).toHaveAttribute('data-state', 'done', { timeout: 30_000 })
  const number = /Number of the run: (\d+)/.exec(await started.innerText())![1]!
  await looksRight(page)

  await go(page, bench, 'n8n', 'read-run')
  await form(page).getByRole('textbox', { name: /^Its number, or the address/ }).fill(number)
  const run = await press(page)
  await expect(run).toHaveAttribute('data-state', 'done')
  await expect(run).toContainText('Müller & Söhne <b>')
  await looksRight(page)

  await go(page, bench, 'n8n', 'list-runs')
  await form(page).getByRole('textbox', { name: /^Its name, its number/ }).fill('Give it back')
  await form(page).getByRole('combobox', { name: /^Only those in this state/ }).selectOption('done')
  for (const when of [/^Started since/, /^Started until/]) await form(page).getByRole('textbox', { name: when }).fill('')
  await expect(await press(page)).toContainText(number)
})

test('1,000 more entries, and an index of a million: each answer stands there within its time, and the page opens in a second', { tag: '@speed' }, async ({ page, context, bench }) => {
  test.setTimeout(120_000)
  await bench.tell('inProjects', { system: 'contentful', command: 'many', input: { entries: 1_000 } })
  await bench.tell('inProjects', { system: 'algolia', command: 'alike', input: { records: 1_000_000 } })
  await signedIn(bench, context)
  await go(page, bench, 'contentful', 'find-entries')
  await form(page).getByRole('textbox', { name: /^Words that stand in it/ }).fill('many')
  await form(page).getByRole('radio', { name: 'Leave it open' }).check()
  await form(page).getByRole('button', { name: /^Take out/ }).click()
  await form(page).getByRole('textbox', { name: /^Changed since/ }).fill('')
  await form(page).getByRole('textbox', { name: /^So many at most/ }).fill('1000')
  const found = await press(page)
  await expect(found).toHaveAttribute('data-state', 'done')
  // a try shows the first of them
  await expect(found).toContainText('20 entries')
  await looksRight(page)
  await go(page, bench, 'algolia', 'list-indexes')
  await expect(await press(page)).toContainText('1000006')
  await looksRight(page)
  const took: number[] = []
  for (let time = 0; time < 21; time++) {
    const began = performance.now()
    await page.goto(`${bench.address}/areas/visits/${time % 3 === 0 ? 'connections/together/contents' : `connections/ready/${time % 3 === 1 ? 'contentful' : 'algolia'}`}`)
    await expect(main(page).getByRole('link', { name: /^(?:Find entries|Find records)$/ }).first()).toBeVisible()
    took.push(performance.now() - began)
  }
  took.sort((a, b) => a - b)
  console.log(`the pages of the five systems, 21 times: ${Math.round(took[10]!)} ms in the middle, ${Math.round(took[19]!)} ms p95`)
  expect(took[19]!).toBeLessThan(1_000)
})

test('each role sees what it may, its routes refuse the rest, and an area of somebody else is not there', async ({ browser, bench }) => {
  test.setTimeout(120_000)
  const OTHERS = 'Your role does not show this page'
  // who may not look at the area itself works on the pages for employees, where these are on, and there this page is none
  const AT_WORK = ALL_ON ? 'There is no such page' : OTHERS
  for (const [who, area, title, canTry, list, change, tried] of [
    ['administrator', 'visits', 'Contentful', 1, 200, 'may', 200], ['operator', 'visits', 'Contentful', 1, 200, 403, 200], ['builder', 'visits', 'Contentful', 1, 200, 403, 200], ['auditor', 'visits', 'Contentful', 0, 200, 403, 403],
    ['approver', 'visits', OTHERS, 0, 403, 403, 403], ['visits-lead', 'visits', AT_WORK, 0, 403, 403, 403], ['administrator', 'bakery', 'There is no such area, or you have no role in it', 0, 404, 404, 404],
  ] as const) {
    const context = await browser.newContext()
    await bench.signInAs(context, `Kim ${who} of ${area}`, { [area]: [who] })
    const page = await context.newPage()
    await page.goto(`${bench.address}/areas/visits/connections/ready/contentful?connection=contentful&action=find-entries`)
    await expect(main(page).getByRole('heading').first(), who).toHaveText(title)
    await expect(main(page).getByRole('button', { name: 'Try it', exact: true }), who).toHaveCount(canTry)
    const status = (method: string, path: string, body?: object): Promise<number> =>
      page.evaluate(async ([api, method, path, body]) => (await fetch(`${api}/${path}`, { method, ...(body !== null && { headers: { 'content-type': 'application/json' }, body }) })).status, [`${bench.address}/api/v1/areas/visits`, method, path, body ? JSON.stringify(body) : null] as const)
    expect([who, await status('GET', 'connections')]).toEqual([who, list])
    // an administrator is told what is wrong with an empty connection, and everybody else that they may not
    expect([who, await status('PUT', 'connections/contentful-2', {})]).toEqual([who, change === 'may' ? 400 : change])
    expect([who, await status('POST', 'connections/contentful/tries', { id: crypto.randomUUID(), action: 'find-entries', input: { most: 1 } })]).toEqual([who, tried])
    await context.close()
  }
})

test('answers that take five seconds, that fail and that never come: the page says so and offers to try again, and the words of the form stay, also when the sign-in ends', async ({ page, context, bench }) => {
  test.setTimeout(120_000)
  await signedIn(bench, context)
  const LIST = /\/areas\/visits\/connections(?:\?|$)/
  let how: 'slow' | 'fails' | 'gone' | 'fine' = 'slow'
  await page.route(LIST, async (route) => {
    if (route.request().method() !== 'GET' || how === 'fine') return route.fallback()
    if (how === 'gone') return route.abort('connectionreset')
    if (how === 'fails') return route.fulfill({ status: 500, json: { error: { code: 'internal', message: 'Something went wrong here.', requestId: 'r-1' } } })
    await new Promise((resolve) => setTimeout(resolve, 5_000))
    await route.fallback()
  })
  const TOGETHER = `${bench.address}/areas/visits/connections/together/contents`
  await page.goto(TOGETHER)
  await expect(main(page)).toContainText('Loading…')
  const there = main(page).getByRole('link', { name: 'n8n: Check everything' })
  await expect(there).toBeVisible({ timeout: 15_000 })
  how = 'fails'
  await page.goto(TOGETHER)
  await expect(main(page).getByRole('alert')).toContainText('Something went wrong in the Runtime.')
  how = 'fine'
  await main(page).getByRole('button', { name: 'Try again' }).click()
  await expect(there).toBeVisible()
  // nobody answers at all: it goes on by itself
  how = 'gone'
  await page.goto(TOGETHER)
  await expect(main(page)).toContainText('It goes on when the Runtime answers.', { timeout: 15_000 })
  how = 'fine'
  await expect(there).toBeVisible({ timeout: 30_000 })

  await go(page, bench, 'contentful', 'change-entry')
  const words = form(page).getByRole('textbox', { name: /^The value: a text/ }).first()
  await words.fill('Written for a long time')
  const signIn = await signInEnds(page)
  await form(page).getByRole('button', { name: 'Try it', exact: true }).click()
  const over = page.getByRole('dialog', { name: 'You are signed out' })
  await expect(over).toBeVisible()
  await signIn()
  await expect(over).toBeHidden({ timeout: 20_000 })
  await expect(words).toHaveValue('Written for a long time')
  expect((await entry(bench)).fields.summary!['en-US']).not.toBe('Written for a long time')
})

test('at 1280 pixels, zoomed to twice its size, and with less movement, nothing is cut off', async ({ page, context, bench }) => {
  await signedIn(bench, context)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  for (const [width, height] of [[1_280, 800], [640, 400]] as const) {
    await page.setViewportSize({ width, height })
    for (const path of ['connections/together/contents', ...['contentful', 'algolia', 'n8n', 'arxiv', 'hacker-news'].map((id) => `connections/ready/${id}`)]) {
      await page.goto(`${bench.address}/areas/visits/${path}`)
      await expect(main(page).getByRole('link', { name: /^(?:Find|List|Newest|New) / }).first()).toBeVisible()
      await fits(page)
      await expectAccessible(page)
    }
  }
})

test('in an area without the part "connections" there is neither the page of the five, nor one of them, nor their routes', async ({ page, context, bench }) => {
  await bench.asWritten('finance')
  await bench.signInAs(context, 'Adam Admin', { finance: ['administrator'], visits: ['administrator'] })
  for (const path of ['together/contents', 'ready/arxiv', 'ready/contentful?action=find-entries']) {
    await page.goto(`${bench.address}/areas/finance/connections/${path}`)
    await expect(main(page).getByRole('heading').first(), path).toHaveText('There is no such page')
    await expect(main(page).getByText(/arXiv|Hacker News|Contentful|Algolia|n8n/), path).toHaveCount(0)
  }
  // the list of what the file of the area names is older than this part
  const status = (method: string, path: string): Promise<number> =>
    page.evaluate(async ([address, method]) => (await fetch(address, { method, headers: { 'content-type': 'application/json' }, body: '{}' })).status, [`${bench.address}/api/v1/areas/finance/connections/${path}`, method] as const)
  expect([await status('PUT', 'arxiv'), await status('POST', 'arxiv/test'), await status('POST', 'arxiv/tries')]).toEqual([404, 404, 404])
})
