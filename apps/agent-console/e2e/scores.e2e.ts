/** The steps that work with scores (FLW-6, docs/agents/scores.md) in the Console: how sure the model was, the list in its new order, every answer with its score, and a letter that a person decides about. The models do what the letter says (`scored-letters-desk.ts`). */
import type { BrowserContext, Page } from '@playwright/test'
import { expectAccessible } from './support/axe.ts'
import { type Bench, expect, test } from './support/bench.ts'
import { fits } from './support/fits.ts'
import { read } from './support/talk.ts'

const main = (page: Page) => page.getByRole('main')
/** On a wide page and on a phone, light and dark. */
async function looksRight(page: Page): Promise<void> {
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectAccessible(page)
  }
  const size = page.viewportSize()!
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 800 })
    await fits(page)
    await expectAccessible(page)
  }
  await page.setViewportSize(size)
  await page.emulateMedia({ colorScheme: 'light' })
}

interface Earlier { id: string; text: string }
/** An operator has started the workflow with this letter, and it came to `state`. */
async function answered(bench: Bench, context: BrowserContext, letter: string, earlier: Earlier[], { area = 'scored-one', state = 'done' } = {}) {
  await bench.tell('scoredLetters', { area })
  await bench.signInAs(context, 'Olga Operator', { [area]: ['operator'] })
  const api = `${bench.address}/api/v1/areas/${area}`
  const started = await context.request.post(`${api}/workflows/letter/runs`, { headers: { origin: new URL(bench.address).origin }, data: { input: { number: `L-${crypto.randomUUID().slice(0, 8)}`, letter, earlier } } })
  if (!started.ok()) throw new Error(`${started.status()} ${await started.text()}`)
  const { runId: run } = await started.json()
  await expect.poll(async () => (await (await context.request.get(`${api}/runs/${run}`)).json()).state, { timeout: 30_000 }).toBe(state)
  return { run, address: `${bench.address}/areas/${area}/runs/${run}` }
}
const EARLIER: Earlier[] = [
  { id: 'A-1', text: 'We deliver on Saturdays, too. worth 1 of 5' }, { id: 'A-2', text: 'Your 200 pieces are on their way. worth 5 of 5' }, { id: 'A-3', text: '<b>Thank you</b> for your order 📦 worth 3 of 5' },
]

test('a letter that the model is sure of: each class with its score, the earlier answers in their order, and four drafts', async ({ bench, context }) => {
  const { address } = await answered(bench, context, 'Please send us 200 pieces. 93 % order, 5 % question, 2 % something else. drafts 3 4 3 5', EARLIER)
  const page = await context.newPage()
  await page.goto(address)
  const story = main(page)
  for (const words of [
    'Order: 0.93 · Question: 0.05 · Something else: 0.02 · Complaint: 0 · Invoice: 0', '1: A-2 · Your 200 pieces are on their way. worth 5 of 5 (1) · 2: A-3 · <b>Thank you</b> for your order 📦 worth 3 of 5 (0.6) · 3: A-1',
    // the four are written side by side, so any of them can be the best one
    /Answer \d of the step “Write the answer” has a score of 5 of 5\.Answeranswer: Draft 4, worth 5 of 5/, 'This answer is good enough.',
  ]) await expect(story).toContainText(words)
  await expect(story.getByText(/^Answer \d of the step/)).toHaveCount(4)
  await looksRight(page)

  // the same in German, with the numbers as they are written there. The texts of the package stay in its language
  await page.getByRole('combobox', { name: 'Language' }).selectOption('Deutsch')
  for (const words of ['Wie sicher', 'Order: 0,93 · Question: 0,05', 'In dieser Reihenfolge', 'Antwort 4 des Schritts „Write the answer“', 'Diese Antwort ist gut genug.']) await expect(story).toContainText(words)
  await looksRight(page)
})

test('a letter that it is not sure of waits for a person, who reads what the model said and decides', async ({ bench, context, browser }) => {
  const { address } = await answered(bench, context, 'Do you still have those chairs? 55 % order, 45 % question. drafts 5', EARLIER, { area: 'scored-two', state: 'waiting' })
  const page = await context.newPage()
  await page.goto(address)
  await expect(main(page)).toContainText('Order: 0.55 · Question: 0.45')
  await expect(main(page)).not.toContainText('Answer 1 of the step')

  const hers = await browser.newContext()
  await bench.signInAs(hers, 'Clara Clerk', { 'scored-two': ['service-clerk'] })
  const inbox = await hers.newPage()
  await inbox.goto(`${bench.address}/areas/scored-two/inbox`)
  await main(inbox).getByRole('link', { name: /A person says what it is about/ }).click()
  await expect(main(inbox)).toContainText('The model says "order", but it is not sure.')
  await expect(main(inbox)).toContainText('Do you still have those chairs?')
  await looksRight(inbox)
  await main(inbox).getByRole('radio', { name: 'It needs an answer' }).check({ timeout: 5_000 })
  const send = main(inbox).getByRole('button', { name: 'Send the answer' })
  await read(send)
  await send.click()

  // the page of the run follows by itself
  await expect(main(page)).toContainText('Answer 1 of the step “Write the answer” has a score of 5 of 5.', { timeout: 30_000 })
  await expect(main(page)).toContainText('The run is done.')
  await hers.close()
})

test('a list with a thousand entries is there in less than a second, with its first ones and how many more there are', { tag: '@speed' }, async ({ bench, context }) => {
  test.slow()
  const earlier = Array.from({ length: 1000 }, (_, n) => ({ id: `A-${n}`, text: `Earlier answer number ${n}, worth ${n % 6} of 5. ${'It is a longer text. '.repeat(5)}` }))
  const { address } = await answered(bench, context, 'Please send us 200 pieces. 93 % order. drafts 5', earlier, { area: 'scored-long' })
  const page = await context.newPage()
  const took: number[] = []
  for (let n = 0; n < 20; n++) {
    await page.goto('about:blank')
    await page.goto(address, { waitUntil: 'commit' })
    // asked in the page with each frame: `expect` looks again only after half a second
    took.push(await (await page.waitForFunction(() => document.querySelector('main')?.textContent.includes('and 992 more') && performance.now(), null, { polling: 'raf' })).jsonValue() as number)
  }
  took.sort((one, other) => one - other)
  console.log(`a run with a list of 1,000 entries: ${took[9]!.toFixed(0)} ms (median), ${took[18]!.toFixed(0)} ms (p95)`)
  expect(took[18]).toBeLessThan(1_000)
  await expect(main(page)).toContainText(/1: A-\d*[05]\b/)
  await looksRight(page)
})
