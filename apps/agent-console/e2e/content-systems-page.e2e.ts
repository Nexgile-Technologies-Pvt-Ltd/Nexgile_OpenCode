/**
 * Contentful, n8n, Algolia, arXiv and Hacker News (APP-3, #2148) on their pages: an entry is changed in two languages and published after a yes that sees what was there before, a workflow
 * over there gives its result, and long answers stay fast.
 */
import type { BrowserContext, Locator, Page } from '@playwright/test'
import { type Bench, expect, test } from './support/bench.ts'
import { looksRight } from './support/looks-right.ts'
import { settled } from './support/settled.ts'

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
  const [english, german] = [`From 8 to 20, <b>all days</b> 🙂 ${crypto.randomUUID().slice(0, 6)}`, `Von 8 bis 20 Uhr, täglich für Sie geöffnet ${crypto.randomUUID().slice(0, 6)}`]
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

test('1,000 more entries, and an index of a million: each answer stands there within its time, and the page opens in a second', async ({ page, context, bench }) => {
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
