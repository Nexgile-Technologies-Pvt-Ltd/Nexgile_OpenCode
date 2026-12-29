/** What an agent calculates with code (SBX-3): its programs, charts and tables in a run, below an answer of a conversation, and beside a decision that rests on them. The model does what the message says (`talk-desk.ts`). */
import type { BrowserContext, Locator, Page } from '@playwright/test'
import { expectAccessible } from './support/axe.ts'
import { type Bench, expect, test } from './support/bench.ts'
import { heardOn, listen } from './support/heard.ts'
import { answerOf, invoice, read, talking } from './support/talk.ts'

const main = (page: Page): Locator => page.getByRole('main')
/** The page is arranged anew a moment after the window has another size. */
const fits = (page: Page) => expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)
const drawn = async (picture: Locator) => {
  await picture.scrollIntoViewIfNeeded()
  await expect.poll(() => picture.evaluate((one: HTMLImageElement) => (one.complete ? one.naturalWidth : 0))).toBeGreaterThan(100)
}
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

/** An operator has started the workflow of the agent that calculates, and it is over. */
async function counted(bench: Bench, context: BrowserContext, question: string, { area = 'reckon-one', at = '' } = {}) {
  await bench.tell('helpDesk', { area })
  await bench.signInAs(context, 'Olga Operator', { [area]: ['operator'] })
  const api = `${bench.address}/api/v1/areas/${area}`
  const started = await context.request.post(`${api}/workflows/figures/runs`, { headers: { origin: new URL(bench.address).origin }, data: { input: { question: `For the case: ${question}` } } })
  if (!started.ok()) throw new Error(`${started.status()} ${await started.text()}`)
  const { runId: run } = await started.json()
  await expect.poll(async () => (await (await context.request.get(`${api}/runs/${run}`)).json()).state).toBe('done')
  const page = await context.newPage()
  await page.goto(`${bench.address}/areas/${area}/runs/${run}${at}`)
  return { page, run, api }
}
const voiceOf = async (page: Page): Promise<string[]> => (await heardOn(page)).filter(({ by }) => by === 'voice').map(({ text }) => text)
const again = (page: Page): Locator => main(page).getByRole('button', { name: /^Run it once more/ })
const NAME = 'Spend by supplier'

test('the record of a run has the program, what it printed and its files, and the program runs once more', async ({ bench, context }) => {
  await listen(context)
  const { page, run } = await counted(bench, context, 'the spend of 40 suppliers')
  await expect(main(page)).toContainText('The agent “Analyst” wrote a program and asked to run it in a sealed box.')
  // as it was written, not as one line
  const program = main(page).getByRole('group', { name: 'Program', exact: true })
  await expect(program).toHaveCount(1)
  expect((await program.innerText()).split('\n').length).toBeGreaterThan(5)
  await expect(main(page)).toContainText('The program ended.')
  await expect(main(page)).toContainText('8570.00')
  await expect(main(page)).toContainText('A program of the agent “Analyst” made a file: Picture')
  await expect(main(page)).toContainText(`${NAME}.csv`)
  await again(page).focus()
  await page.keyboard.press('Enter')
  await expect(main(page).getByText('The same came out as in the run.')).toBeVisible()
  await expect(again(page)).toBeFocused()
  await expect.poll(() => voiceOf(page)).toContain('The same came out as in the run.')
  await looksRight(page)

  // from the sentence to the chart
  await main(page).getByRole('listitem').filter({ hasText: `${NAME}.png` }).getByRole('link', { name: 'Look at the file' }).last().click()
  await expect(page).toHaveURL(new RegExp(`/runs/${run}/files/`))
  const chart = page.getByRole('region', { name: `${NAME}.png` })
  await expect(chart).toContainText(/Picture · \d+ kB · made by a program of the agent “Analyst” · .* · nobody looked for viruses in it/)
  await drawn(chart.getByRole('img').first())
  const made = page.getByRole('region', { name: 'What the run made' })
  await expect(made.getByRole('listitem')).toHaveCount(2)
  await expect(page.getByRole('region', { name: 'What came in' })).toHaveCount(0)

  // and to the table
  await made.getByRole('link', { name: new RegExp(`^${NAME}.csv`) }).click()
  const table = page.getByRole('region', { name: `The first rows of ${NAME}.csv` })
  await expect(table.getByRole('row')).toHaveCount(21)
  await expect(table.getByRole('row').nth(2)).toHaveText(/2\s*Supplier 1\s*Köln\s*20\.00/)
  await expect(main(page)).toContainText('The first 20 of 41 rows')
  await looksRight(page)
  await page.reload()
  await expect(table.getByRole('row')).toHaveCount(21)
})

test('a program that comes out in another way says so, and why one cannot run now', async ({ bench, context }) => {
  await listen(context)
  const { page } = await counted(bench, context, 'Count with a mistake', { area: 'reckon-two' })
  await expect(main(page)).toContainText('The program ended with an error of its own.')
  await expect(main(page)).toContainText('ValueError: The table has no column amount')
  // what the answer says can be anything: only the page is asked here
  const answers = (body: object) => page.route('**/again', (route) => route.fulfill({ json: body }), { times: 1 })
  await answers({
    isSame: false, output: { text: '4 lines\n', isSame: false }, errors: { text: '', isSame: false }, exit: 0, brokeOff: null, tookMs: 5,
    files: [{ name: '<b>now</b>.csv', bytes: 3, is: 'new' }, { name: 'old.csv', bytes: 3, is: 'missing' }, { name: 'same.csv', bytes: 3, is: 'same' }, { name: 'other.csv', bytes: 3, is: 'other' }],
  })
  await again(page).click()
  await expect(main(page).getByText('Something else came out than in the run.')).toBeVisible()
  await expect(main(page).getByRole('region', { name: 'It printed something else:' })).toHaveText('4 lines')
  await expect(main(page)).toContainText('This time there were no errors.')
  for (const words of ['<b>now</b>.csv: it did not write this file in the run', 'old.csv: it wrote this file in the run, and this time it did not', 'same.csv: the same', 'other.csv: something else is in it now']) await expect(main(page).getByRole('listitem').filter({ hasText: words }).last()).toBeVisible()
  await looksRight(page)

  await page.route('**/again', (route) => route.abort(), { times: 1 })
  await again(page).click()
  await expect(main(page).getByRole('alert')).toHaveText('The answer did not arrive. Nothing was changed by it, so you can press the button again.')
  // the box is not there any more
  await bench.tell('boxes', { isAway: true })
  await again(page).click()
  await expect(main(page).getByRole('alert')).toHaveText('The service of the sealed boxes does not answer. Try it again in a moment.')
  await bench.tell('boxes')
  // two presses are one, and it says so while it works
  const asked: string[] = []
  page.on('request', (request) => { if (request.url().endsWith('/again')) asked.push(request.url()) })
  await page.route('**/again', async (route) => { await page.waitForTimeout(1500); await route.continue() })
  await again(page).dblclick()
  await expect(main(page).getByText('The program runs once more in a sealed box, with the same files.')).toBeVisible()
  await expect(main(page).getByText('The same came out as in the run.')).toBeVisible()
  expect(asked).toHaveLength(1)
  await expect.poll(async () => (await voiceOf(page)).slice(-2)).toEqual(['The program runs once more in a sealed box, with the same files. The run and its record stay as they are.', 'The same came out as in the run.'])
})

test('whoever may not see the values sees no program, and gets no button', async ({ bench, context, browser }) => {
  const { run } = await counted(bench, context, 'the spend of 3 suppliers', { area: 'reckon-two' })
  const other = await browser.newContext({ locale: 'en-GB' })
  await bench.signInAs(other, 'Berta Builder', { 'reckon-two': ['builder'] })
  const page = await other.newPage()
  await page.goto(`${bench.address}/areas/reckon-two/runs/${run}`)
  await expect(main(page)).toContainText('The program ended.')
  await expect(main(page)).not.toContainText('Supplier')
  await expect(again(page)).toHaveCount(0)
  await main(page).getByRole('link', { name: 'Files', exact: true }).click()
  await expect(main(page)).toContainText('2 files')
  await expect(main(page)).not.toContainText(NAME)
  await other.close()
})

test('in a conversation the chart and the table stand below the answer, and the program behind it', async ({ bench, context }) => {
  const { page, get, conversation } = await talking(bench, context, 'Draw the spend of 40 suppliers, please', { area: 'reckon-one' })
  await expect(main(page)).toContainText('You spent EUR 8570.00')
  const chart = main(page).getByRole('img', { name: `${NAME}.png: a picture that the agent made` })
  await drawn(chart)
  const table = page.getByRole('region', { name: `The first rows of ${NAME}.csv` })
  await expect(table.getByRole('row')).toHaveCount(21)
  await expect(main(page).getByRole('link', { name: `${NAME}.csv` })).toHaveAttribute('href', /\/files\/file-[\da-f-]+\/content$/)
  await main(page).getByText('ran 1 program').click()
  await main(page).getByText('Calculated with code').click()
  await expect(page.getByRole('region', { name: 'The program' })).toContainText('import struct, zlib')
  await expect(page.getByRole('region', { name: 'What it printed' })).toHaveText('8570.00')
  await looksRight(page)
  // the number in the answer leads to the program that worked it out
  await main(page).getByRole('button', { name: 'Source 1 Calculated by code of the agent' }).click()
  const source = page.getByRole('complementary', { name: 'Source 1 Calculated by code of the agent' })
  await expect(source.getByRole('region', { name: 'What it printed' })).toHaveText('8570.00')
  await looksRight(page)
  // the window was small in between, and it is still open
  await source.getByRole('button', { name: 'Close' }).click()
  // after a reload everything is there again
  await page.reload()
  await drawn(chart)
  const answer = await answerOf({ get, conversation }, 1)
  expect(answer.parts.filter(({ kind }: { kind: string }) => kind === 'file')).toHaveLength(2)

  // on a phone the list of a menu stays in the window, wherever its button stands in the row
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 800 })
    await main(page).getByText('Export', { exact: true }).click()
    const entry = page.getByRole('link', { name: 'To read (Markdown)' })
    await expect(entry).toBeInViewport({ ratio: 1 })
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)
    await page.keyboard.press('Escape')
    await expect(entry).toBeHidden()
  }
})

test('a refund whose amount a program worked out: a person reads that, sees the program, and decides', async ({ bench, context }) => {
  const number = invoice()
  const { page, card } = await talking(bench, context, `Pay the sum back for ${number}.`, { area: 'reckon-three', invoices: { [number]: '42.50' } })
  const refund = card('Book a refund: EUR 42.50')
  await expect(refund).toContainText('Waits for your yes')
  await refund.getByText('More about it').click()
  await expect(refund).toContainText('A program of the agent worked out the amount. No system, no rule, no file and no person has said it, so a person checks it.')
  await expect(refund).toContainText('Calculated by code of the agent')
  await expect(refund.getByRole('region', { name: 'The program' })).toContainText('print(f"{20 + 22.5:.2f}")')
  await looksRight(page)
  const yes = refund.getByRole('button', { name: 'Yes, do it' })
  await read(yes)
  await yes.click()
  await expect(main(page)).toContainText(`EUR 42.50 for ${number}: it is on its way.`)
})

test('in German', async ({ bench, browser }) => {
  const context = await browser.newContext({ locale: 'de-DE', viewport: { width: 390, height: 800 }, hasTouch: true, isMobile: true })
  const { page } = await counted(bench, context, 'the spend of 25 suppliers')
  await expect(main(page)).toContainText('Ein Programm des Agenten „Analyst“ hat eine Datei erstellt: Bild')
  await main(page).getByRole('button', { name: /^Noch einmal ausführen/ }).tap()
  await expect(main(page).getByText('Es kam dasselbe heraus wie im Lauf.')).toBeVisible()
  await fits(page)
  await main(page).getByRole('link', { name: 'Dateien', exact: true }).tap()
  await expect(page.getByRole('region', { name: 'Was der Lauf erstellt hat' })).toBeVisible()
  await page.getByRole('link', { name: new RegExp(`^${NAME}.csv`) }).tap()
  await expect(main(page)).toContainText('Die ersten 20 von 26 Zeilen')
  await fits(page)
  await expectAccessible(page)
  await context.close()
})
