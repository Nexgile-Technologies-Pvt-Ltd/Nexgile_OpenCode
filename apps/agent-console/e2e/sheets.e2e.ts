/** What an agent puts beside a conversation (TLK-1, docs/agents/sheets.md): charts, tables, documents and pages, with their versions, in a real browser with the real Runtime. */
import { readFile } from 'node:fs/promises'
import type { Browser, BrowserContext, BrowserContextOptions, Locator, Page, Route } from '@playwright/test'
import { expectAccessible } from './support/axe.ts'
import { type Bench, expect, test } from './support/bench.ts'
import { allowClipboard, pasted } from './support/clipboard.ts'
import { fits } from './support/fits.ts'
import { heardOn, listen } from './support/heard.ts'
import { phone } from './support/phone.ts'
import { answerOf, talking } from './support/talk.ts'

const reads = (first = '2026-01', last = '2026-06') => ({ tool: 'list-turnover', input: { first, last } })
const shows = (input: object) => ({ tool: 'show-sheet', input })
/** The turnover of the two products beside each other. */
const byMonth = (source = 1): object => ({ source, columns: [{ title: 'Month', field: 'month' }, { title: 'Turnover', field: 'amount', how: 'sum', unit: 'EUR' }], split: 'product' })
const chart = (more: object = {}, source = 1): object => shows({ kind: 'chart', title: 'Turnover by month', data: [byMonth(source)], chart: { form: 'columns' }, ...more })

async function open(browser: Browser, more: BrowserContextOptions = {}): Promise<BrowserContext> {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'en-GB', acceptDownloads: true, ...more })
  context.setDefaultTimeout(10_000)
  return context
}
const pane = (page: Page): Locator => page.getByRole('complementary').filter({ has: page.locator('[data-sheet-pane]') })
const over = (page: Page): Locator => page.getByRole('dialog').filter({ has: page.locator('[data-sheet-pane]') })
const card = (page: Page, name: string | RegExp): Locator => page.getByRole('main').getByRole('button', { name })
/** The table under a chart as a screen reader goes through it. */
const linesOf = async (sheet: Locator): Promise<string[]> => (await sheet.getByRole('grid').getByRole('row').allInnerTexts()).map((line) => line.replace(/\s*[\t\n]\s*/g, ' | ').trim())
/** `as`: the kind of the file, as `SheetPane` names it. */
async function saved(sheet: Locator, as: string): Promise<{ name: string; bytes: Buffer }> {
  await sheet.locator('[data-sheet-save] > summary').click()
  const [download] = await Promise.all([sheet.page().waitForEvent('download'), sheet.locator(`[data-sheet-as=${as}]`).click()])
  return { name: download.suggestedFilename(), bytes: await readFile(await download.path()) }
}
async function looksRight(page: Page): Promise<void> {
  await fits(page)
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectAccessible(page)
  }
}
const heard = async (page: Page): Promise<string[]> => (await heardOn(page)).filter(({ by }) => by === 'voice').map(({ text }) => text.trim())
const plan = (bench: Bench, area: string, says: Record<string, unknown[]>, more: object = {}): Promise<{ said: string; answers: string[] }> => bench.tell('sheets', { area, says, ...more })

test('the normal way: a chart, changed in words, an older version changed again, compared, saved', async ({ bench, browser }) => {
  const context = await open(browser)
  await listen(context)
  await allowClipboard(context)
  await plan(bench, 'sheet-one', {
    'Make me a chart of the turnover by month.': [reads(), chart({ chart: { form: 'line' } }), 'Here is the turnover [source 1].'],
    'As columns please.': [reads('2026-01', '2026-03'), chart({ sheet: 1 }, 2), 'These are columns [source 2].'],
    'Make the lamps blue.': [chart({ sheet: 1, data: undefined, chart: { form: 'columns', colours: { Lamps: 'blue' } } }), 'They are blue now.'],
    'Call it The first quarter.': [shows({ sheet: 1, title: 'The first quarter' }), 'It has another name.'],
    'And now as bars.': [shows({ sheet: 1, chart: { form: 'bars' } }), 'Bars, made from version 2.'],
  })
  // the page is open before the chart is made: what was there before it came does not open by itself
  const talk = await talking(bench, context, 'Good morning.', { area: 'sheet-one' })
  const { page, write } = talk
  await write('Make me a chart of the turnover by month.')
  const sheet = pane(page)
  await expect(sheet.getByRole('heading', { name: 'Turnover by month' })).toBeVisible()
  await expect(sheet).toContainText('Version 1 of 1')
  // the heading of the conversation is still in sight, because nothing is there to scroll
  await expect(page.getByRole('heading', { level: 1 })).toBeInViewport()
  expect(await linesOf(sheet)).toEqual(['Month | Lamps (EUR) | Bulbs (EUR)', 'Jan 2026 | 42,100.00 | 31,050.00', 'Feb 2026 | 48,300.50 | 33,200.00', 'Mar 2026 | 45,000.00 | 38,400.00', 'Apr 2026 | 19,200.00 | 16,000.00', 'May 2026 | -310.25 | 18,000.10', 'Jun 2026 | 21,000.00 | 0.00'])
  // what the drawing says with the keyboard is what stands in the table
  const drawing = sheet.getByRole('slider', { name: 'Turnover by month, 6 places. The arrow keys go from one to the next, and the table below has all the numbers.' })
  await drawing.focus()
  await page.keyboard.press('End')
  await page.keyboard.press('ArrowLeft')
  await expect(drawing).toHaveAttribute('aria-valuetext', 'May 2026: Lamps -310.25 EUR, Bulbs 18,000.10 EUR')
  await expect(sheet.locator('[data-sheet-value]')).toContainText('-310.25 EUR')
  // where the numbers come from, and the source opens with what was read
  const from = sheet.getByRole('button', { name: /^From “List the turnover: 2026-01, 2026-06” in Ledgerly, the finance system, read .*\(1\)$/ })
  await expect(from).toBeVisible()
  await expect(page.getByText('The agent sees “Turnover by month”, version 1, as you have it open.')).toBeVisible()
  await looksRight(page)
  await from.click()
  await expect(page.getByRole('complementary')).toContainText('The first month2026-01')
  await page.keyboard.press('Escape')
  await expect(sheet).toBeVisible()

  await write('As columns please.')
  await expect(sheet).toContainText('Version 2 of 2')
  await expect(sheet.locator('[data-sheet-chart=columns] svg rect')).not.toHaveCount(0)
  await write('Make the lamps blue.')
  await expect(sheet).toContainText('Version 3 of 3')
  await write('Call it The first quarter.')
  await expect(sheet.getByRole('heading', { name: 'The first quarter' })).toBeVisible()
  await expect(sheet).toContainText('Version 4 of 4')
  await expect.poll(async () => (await heard(page)).join(' ')).toContain('“The first quarter”, version 4, is ready.')

  // back to version 2, and changed from there: version 5 has its name and its colours, and nothing is lost
  for (const at of [3, 2]) {
    await sheet.getByRole('button', { name: 'The version before' }).click()
    await expect(sheet).toContainText(`Version ${at} of 4`)
  }
  await expect(sheet).toContainText('This is version 2 of 4. What you ask for now is made from this one.')
  await expect(page.getByText('The agent sees “Turnover by month”, version 2, as you have it open.')).toBeVisible()
  await write('And now as bars.')
  await expect(sheet).toContainText('Version 5 of 5')
  await expect(sheet.getByRole('heading', { name: 'Turnover by month' })).toBeVisible()
  await expect(sheet.locator('[data-sheet-chart=bars]')).toBeVisible()
  // what it has changed is told against the version from which it was made, and not against the one before it in the list
  await sheet.getByRole('button', { name: 'Compare', exact: true }).click()
  await expect(sheet.getByRole('region', { name: 'What version 5 has changed in version 2' })).toContainText('The form of the chart is another one.')
  await sheet.getByRole('button', { name: 'Compare', exact: true }).click()
  expect((await bench.tell('sheets', { area: 'sheet-one' })).said).toContain('The person has sheet 1 open now, version 2')
  const { versions } = await talk.get(`conversations/${talk.conversation}/sheets/1`)
  expect(versions.map(({ version, title }: { version: number; title: string }) => [version, title])).toEqual([[1, 'Turnover by month'], [2, 'Turnover by month'], [3, 'Turnover by month'], [4, 'The first quarter'], [5, 'Turnover by month']])
  await card(page, /^The first quarter/).click()
  await expect(sheet).toContainText('Version 4 of 5')

  // what is different, against the one before and against another one
  await sheet.getByRole('button', { name: 'Compare', exact: true }).click()
  const compared = sheet.getByRole('region', { name: 'What version 4 has changed in version 3' })
  await expect(compared).toBeVisible()
  await looksRight(page)
  await compared.getByRole('combobox', { name: 'Compare with' }).selectOption('1')
  await expect(sheet.getByRole('region', { name: 'What version 4 has changed in version 1' })).toContainText('The form of the chart is another one.')
  await sheet.getByRole('button', { name: 'Compare', exact: true }).click()
  await expect(drawing).toHaveCount(0)

  // as files, and as cells for a program that calculates
  const png = await saved(sheet, 'png')
  expect([png.name, png.bytes.subarray(1, 4).toString()]).toEqual(['The first quarter.png', 'PNG'])
  const pdf = await saved(sheet, 'pdf')
  expect([pdf.name, pdf.bytes.subarray(0, 5).toString()]).toEqual(['The first quarter.pdf', '%PDF-'])
  const svg = await saved(sheet, 'svg')
  expect(svg.bytes.toString()).toContain('The first quarter')
  const csv = await saved(sheet, 'csv')
  expect(csv.bytes.toString()).toBe('\uFEFFMonth,Lamps (EUR),Bulbs (EUR)\r\n2026-01,42100.00,31050.00\r\n2026-02,48300.50,33200.00\r\n2026-03,45000.00,38400.00\r\n')
  const xlsx = await saved(sheet, 'xlsx')
  expect([xlsx.name, xlsx.bytes.subarray(0, 2).toString()]).toEqual(['The first quarter.xlsx', 'PK'])
  await expect(sheet).toContainText('Saved as The first quarter.xlsx.')
  await sheet.getByRole('button', { name: 'Copy' }).click()
  await expect(sheet).toContainText('Copied.')
  expect(await pasted(page)).toBe('Month\tLamps (EUR)\tBulbs (EUR)\nJan 2026\t42,100.00\t31,050.00\nFeb 2026\t48,300.50\t33,200.00\nMar 2026\t45,000.00\t38,400.00')

  // somebody who loads the page anew has the same beside it
  await expect(page).toHaveURL(/\?sheet=1&version=4$/)
  await page.reload()
  await expect(sheet).toContainText('Version 4 of 5')
  // large, with the same in it, and back
  await sheet.getByRole('button', { name: 'Large' }).click()
  await expect(over(page).getByRole('grid')).toBeVisible()
  await looksRight(page)
  await page.keyboard.press('Escape')
  await expect(sheet).toBeVisible()
  await sheet.getByRole('button', { name: 'Close the sheet' }).click()
  await expect(sheet).toHaveCount(0)
  await expect(page).toHaveURL(/conversations\/[\w-]+$|\/chat\/[\w-]+$/)
  await expect(page.getByText('The agent sees')).toHaveCount(0)
  await answerOf(talk, 6)
  await context.close()
})

/** A conversation that has begun, with the page of it open: what the agent puts beside it from now on opens by itself. */
async function begun(bench: Bench, context: BrowserContext, area: string, says: Record<string, unknown[]>, more: object = {}) {
  await plan(bench, area, says, more)
  return talking(bench, context, 'Good morning.', { area })
}

test('a person changes a cell, the name and a text by hand: the agent sees it, and nobody is written over in silence', async ({ bench, browser }) => {
  const context = await open(browser)
  await listen(context)
  const { page, write, get, conversation } = await begun(bench, context, 'sheet-four', {
    'A chart of it': [reads('2026-01', '2026-03'), chart(), 'Here it is [source 1].'],
    'What do you see?': [{ tool: 'read-sheet', input: { sheet: 1 } }, 'February is another one.'],
    'Write a report': [shows({ kind: 'document', title: 'Report', text: '# The first quarter\n\nLamps sold **well**.\n\n| Month | Lamps |\n| --- | --- |\n| January | 42,100 |' }), 'The report is there.'],
  })
  await write('A chart of it')
  const sheet = pane(page)
  const cell = (words: string): Locator => sheet.getByRole('gridcell', { name: words, exact: true })
  // with the keyboard: to the cell, Enter, the new value, Enter
  await cell('Jan 2026').focus()
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('ArrowRight')
  await expect(cell('48,300.50')).toBeFocused()
  await page.keyboard.press('Enter')
  const field = sheet.getByRole('textbox', { name: 'Lamps (EUR), new value' })
  await expect(field).toBeFocused()
  await field.fill('about 50')
  await page.keyboard.press('Enter')
  await expect(sheet.getByRole('alert')).toHaveText('A number belongs here, such as 1200.50.')
  await field.fill('50,000')
  await page.keyboard.press('Enter')
  await expect(sheet.getByRole('gridcell', { name: /^50,000\.00\s*, changed by hand$/ })).toBeFocused()
  await expect(sheet).toContainText('1 cell is changed and not saved yet.')
  await looksRight(page)
  // it is no version before somebody saves it, and what the agent makes in the meantime does not take its place
  await expect(sheet).toContainText('Version 1 of 1')
  await sheet.getByRole('button', { name: 'Save as version 2' }).click()
  await expect(sheet).toContainText('Saved as version 2. The agent sees it with your next message.')
  await expect(sheet).toContainText('Version 2 of 2')
  await expect(sheet.getByRole('button', { name: 'Change by hand' })).toBeFocused()
  await expect.poll(async () => (await heard(page)).join(' ')).toContain('Saved as version 2.')
  await write('What do you see?')
  await expect(page.getByText('February is another one.', { exact: true })).toBeVisible()
  const { said, answers } = await bench.tell('sheets', { area: 'sheet-four' })
  expect(said).toContain('which the person has made by hand')
  expect(answers.at(-1)).toMatch(/50000/)
  await page.getByRole('main').getByText('took 1 step').click()
  await expect(page.getByRole('main').getByText('Looked at “Turnover by month” beside the chat')).toBeVisible()

  // two windows: the second one is told, and what was written is still there
  const other = await context.newPage()
  await other.goto(page.url())
  await expect(pane(other)).toContainText('Version 2 of 2')
  for (const [at, name] of [[sheet, 'By the first'], [pane(other), 'By the second']] as const) {
    await at.getByRole('button', { name: 'Change by hand' }).click()
    await at.getByRole('textbox', { name: 'Name of the sheet' }).fill(name)
  }
  await sheet.getByRole('button', { name: 'Save as version 3' }).click()
  await expect(sheet.getByRole('heading', { name: 'By the first' })).toBeVisible()
  // also when they have scrolled down in it meanwhile
  await other.setViewportSize({ width: 1280, height: 560 })
  const save = pane(other).getByRole('button', { name: 'Save as version 3' })
  await save.scrollIntoViewIfNeeded()
  const inside = pane(other).locator('[data-sheet-body]')
  await inside.evaluate((body) => body.scrollTo(0, 60))
  expect(await inside.evaluate((body) => body.scrollTop)).toBe(60)
  await save.click()
  await expect(pane(other).getByText('There is a newer version of this sheet, so nothing was saved.')).toBeInViewport({ ratio: 1 })
  await expect(pane(other).getByRole('textbox', { name: 'Name of the sheet' })).toHaveValue('By the second')
  expect((await get(`conversations/${conversation}/sheets/1`)).versions).toHaveLength(3)
  await other.close()

  // a text, in Markdown
  await write('Write a report')
  await expect(sheet.getByRole('heading', { name: 'The first quarter' })).toBeVisible()
  await expect(sheet.getByRole('table')).toContainText('42,100')
  await sheet.getByRole('button', { name: 'Change by hand' }).click()
  const text = sheet.getByRole('textbox', { name: 'Text of the sheet' })
  await text.fill((await text.inputValue()).replace('**well**', '**very well**'))
  // Escape takes it back, and only that
  await page.keyboard.press('Escape')
  await expect(text).toHaveCount(0)
  await expect(sheet).toContainText('Lamps sold well.')
  await sheet.getByRole('button', { name: 'Change by hand' }).click()
  await text.fill((await text.inputValue()).replace('**well**', '**very well**'))
  await sheet.getByRole('button', { name: 'Save as version 2' }).click()
  await expect(sheet).toContainText('Lamps sold very well.')
  await sheet.getByRole('button', { name: 'Compare', exact: true }).click()
  await expect(sheet.locator('ins')).toHaveText([/very/])
  await looksRight(page)
  await sheet.getByRole('button', { name: 'Compare', exact: true }).click()
  expect((await saved(sheet, 'docx')).name).toBe('Report.docx')
  expect((await saved(sheet, 'md')).bytes.toString()).toContain('Lamps sold **very well**.')
  const html = await saved(sheet, 'html')
  expect([html.name, html.bytes.toString().includes('<strong>very well</strong>')]).toEqual(['Report.html', true])
  await context.close()
})

test('a table of 5,000 lines: searched, filtered, sorted, and the agent knows which lines are left', { tag: '@speed' }, async ({ bench, browser }) => {
  const context = await open(browser)
  const { page, write } = await begun(bench, context, 'sheet-five', {
    'List all lamps': [reads(), shows({ kind: 'table', title: 'All lamps', data: [{ source: 1, columns: [{ title: 'Month', field: 'month' }, { title: 'Lamp', field: 'product' }, { title: 'Turnover', field: 'amount', unit: 'EUR' }] }] }), 'All of them [source 1].'],
    'How much is that together?': [{ tool: 'read-sheet', input: { sheet: 1, seen: true } }, 'I have looked at these lines.'],
  }, { sold: 5_000 })
  await write('List all lamps')
  const sheet = pane(page)
  const grid = sheet.getByRole('grid', { name: 'All lamps' })
  await expect(grid).toHaveAttribute('aria-rowcount', '5001')
  await expect(sheet).toContainText('5,000 lines')
  // only those in sight are in the page, and the last one is one press away
  expect(await grid.getByRole('row').count()).toBeLessThan(80)
  await grid.getByRole('gridcell').first().focus()
  await page.keyboard.press('Control+End')
  await expect(grid.getByRole('gridcell', { name: '14,997.99', exact: true })).toBeFocused()
  await looksRight(page)
  await grid.getByRole('button', { name: /^Turnover/ }).click()
  await grid.getByRole('button', { name: /^Turnover/ }).click()
  await expect(grid.getByRole('columnheader', { name: /^Turnover/ })).toHaveAttribute('aria-sort', 'descending')
  const started = Date.now()
  await sheet.getByRole('searchbox', { name: 'Search in the table' }).fill('No. 499')
  await expect(sheet).toContainText('11 of 5,000 lines.')
  expect(Date.now() - started).toBeLessThan(1_000)
  await sheet.getByRole('button', { name: 'Filter', exact: true }).click()
  await sheet.getByRole('textbox', { name: 'Turnover (EUR), from' }).fill('14980')
  await expect(sheet).toContainText('5 of 5,000 lines.')
  // what they are together stands there, worked out by a program
  await expect(sheet.locator('[data-sheet-sums]')).toHaveText('Σ Turnover74,944.80 EUR')
  await looksRight(page)
  await write('How much is that together?')
  await expect(page.getByText('I have looked at these lines.', { exact: true })).toBeVisible()
  const { said, answers } = await bench.tell('sheets', { area: 'sheet-five' })
  expect(said).toContain('No. 499')
  expect(answers.at(-1)).toContain('Lamp No. 4999')
  expect(answers.at(-1)).not.toContain('Lamp No. 499,')
  // the file has what is left
  const csv = (await saved(sheet, 'csv')).bytes.toString().trimEnd().split('\r\n')
  expect([csv.length, csv[1]]).toEqual([6, '2026-01,Lamp No. 4999,14994.98'])
  await sheet.getByRole('button', { name: 'Show all lines' }).click()
  await expect(sheet).toContainText('5,000 lines')
  // on paper: every line, and nothing of the page behind it. The browser takes what stands there right after it has said that it prints
  await page.evaluate(() => {
    window.print = () => {
      window.dispatchEvent(new Event('beforeprint'))
      const sheet = document.querySelector('dialog:modal')
      const isSeen = (element: Element | null | undefined): boolean => (element?.getBoundingClientRect().height ?? 0) > 0
      const last = [...(sheet?.querySelectorAll('tr') ?? [])].at(-1)
      document.body.dataset.printed = JSON.stringify({ rows: sheet?.querySelectorAll('tr').length, last: isSeen(last), whole: document.documentElement.scrollHeight > 100_000, chat: isSeen(document.querySelector('main textarea')), buttons: isSeen(sheet?.querySelector('[data-sheet-save]')) })
      window.dispatchEvent(new Event('afterprint'))
    }
  })
  await sheet.locator('[data-sheet-save] > summary').click()
  await page.evaluate(() => { const print = window.print; window.print = () => { document.documentElement.dataset.waits = ''; (window as unknown as { goOn: () => void }).goOn = print } })
  await sheet.locator('[data-sheet-as=print]').click()
  await expect(page.locator('html')).toHaveAttribute('data-waits', '')
  await page.emulateMedia({ media: 'print' })
  await page.evaluate(() => (window as unknown as { goOn: () => void }).goOn())
  expect(JSON.parse((await page.locator('body').getAttribute('data-printed'))!)).toEqual({ rows: 5_001, last: true, whole: true, chat: false, buttons: false })
  await page.emulateMedia({ media: 'screen' })
  // and then it stands beside the conversation again, with the few lines that are in sight
  await expect(sheet).toBeVisible()
  expect(await grid.getByRole('row').count()).toBeLessThan(80)
  await context.close()
})

test('1,000 points are drawn in less than a second after the answer, and two sheets in one answer each have a card', { tag: '@speed' }, async ({ bench, browser }) => {
  const context = await open(browser)
  await context.addInitScript(() => {
    const seen: Record<string, number> = {}
    Object.assign(window, { seen })
    const look = (): void => {
      if (document.body?.innerText.includes('A line of all lamps.')) seen.answer ??= performance.now()
      if (document.querySelector('[data-sheet-chart=line] svg path')) seen.drawn ??= performance.now()
    }
    new MutationObserver(look).observe(document, { subtree: true, childList: true, characterData: true })
  })
  const { page, write } = await begun(bench, context, 'sheet-six', {
    'Draw all lamps': [
      reads(),
      { tools: [
        shows({ kind: 'chart', title: 'Lamps', data: [{ source: 1, columns: [{ title: 'Lamp', field: 'product' }, { title: 'Turnover', field: 'amount', how: 'sum', unit: 'EUR' }] }], chart: { form: 'line' } }),
        shows({ kind: 'diagram', title: 'The way of a lamp', text: 'flowchart LR\n  A[Shop] --> B[Customer]' }),
      ] },
      'A line of all lamps.',
    ],
    'A diagram with a mistake': [1, 2].map(() => shows({ kind: 'diagram', title: 'With a mistake', text: 'flowchart LR\n  A[Shop --> B' })).concat(['This one did not work.' as never]),
    'A program': [shows({ kind: 'code', title: 'Settings', text: '{\n  "lamps": "<b>3</b>"\n}', language: 'json' }), 'There.'],
    'No name': [shows({ kind: 'document', text: 'Only a line.' }), 'There.'],
  }, { sold: 1_000 })
  await write('Draw all lamps')
  await expect(page.getByText('A line of all lamps.', { exact: true })).toBeVisible()
  // the last one is the one that opens
  const sheet = pane(page)
  await expect(sheet.getByRole('img', { name: 'The way of a lamp' })).toBeVisible()
  await expect(card(page, /^Lamps Chart/)).toBeVisible()
  /** When the chart was there: at first after the answer, and then after a press. */
  const times = () => page.evaluate(() => (window as unknown as { seen: { drawn: number; answer: number } }).seen)
  const first = await times()
  const before = await page.evaluate(() => { delete (window as unknown as { seen: { drawn?: number } }).seen.drawn; return performance.now() })
  await card(page, /^Lamps Chart/).click()
  await expect(sheet.locator('[data-sheet-chart=line] svg')).toBeVisible()
  const took = [first.drawn - first.answer, (await times()).drawn - before].map(Math.round) as [number, number]
  console.log(`1,000 points are drawn ${took[0]} ms after the end of the answer, and ${took[1]} ms after a press`)
  expect(Math.max(...took)).toBeLessThan(1_000)
  await expect(sheet.getByRole('slider')).toHaveAttribute('aria-valuemax', '1000')
  await expect(sheet.getByRole('grid')).toHaveAttribute('aria-rowcount', '1001')
  await looksRight(page)

  // the whole page with the sheet beside it, from its address: `performance.now()` begins when the browser goes there
  const opened: number[] = []
  for (let time = 0; time < 12; time++) {
    await page.reload()
    await expect(sheet.locator('[data-sheet-chart=line] svg')).toBeVisible()
    opened.push(Math.round((await times()).drawn))
  }
  const slowest = opened.toSorted((x, y) => x - y)[Math.ceil(opened.length * 0.95) - 1]!
  console.log(`The page with a sheet of 1,000 lines is there after ${slowest} ms (p95 of ${opened.length})`)
  expect(slowest).toBeLessThan(1_000)

  await write('A diagram with a mistake')
  await expect(sheet).toContainText('This could not be drawn:')
  await expect(sheet).toContainText('A[Shop --> B')
  await looksRight(page)
  await write('A program')
  await expect(sheet).toContainText('"lamps": "<b>3</b>"')
  await write('No name')
  await expect(sheet.getByRole('heading', { name: 'Document' })).toBeVisible()
  await expect(sheet).toContainText('Only a line.')
  await expect(page.getByText('The agent sees “without a name”, version 1')).toBeVisible()
  await looksRight(page)
  await context.close()
})

/** With one thumb: each button is as high and as wide as a finger. */
async function hasRoomForThumbs(sheet: Locator): Promise<void> {
  for (const button of await sheet.getByRole('button').filter({ visible: true }).all()) {
    const box = (await button.boundingBox())!
    expect(Math.min(box.width, box.height), await button.evaluate((one) => one.outerHTML.slice(0, 200))).toBeGreaterThanOrEqual(24)
  }
  for (const name of ['data-sheet-close', 'data-sheet-earlier', 'data-sheet-save']) {
    const box = (await sheet.locator(`[${name}]`).first().boundingBox())!
    expect([name, Math.min(box.width, box.height) >= 44]).toEqual([name, true])
  }
}

for (const width of [390, 320]) {
  test(`on a telephone of ${width} pixels, in German: the sheet comes from below, and the conversation goes on behind it`, async ({ bench, browser, browserName }) => {
    const context = await open(browser, { ...phone(browserName), viewport: { width, height: 740 }, locale: 'de-DE' })
    const { page, write } = await begun(bench, context, 'sheet-seven', {
      'Zeig mir den Umsatz': [reads(), shows({ kind: 'chart', title: 'Umsatz je Monat, für alle Filialen in der Donaudampfschifffahrtsgesellschaft', data: [byMonth()], chart: { form: 'columns' } }), 'Hier ist er [source 1].'],
      'Als Linie': [shows({ sheet: 1, chart: { form: 'line' } }), 'Als Linie.'],
    })
    await write('Zeig mir den Umsatz')
    const first = card(page, /^Umsatz je Monat.*Fassung 1 von 1/)
    // nothing covers what somebody reads or writes, before they ask for it
    await expect(first).toBeVisible()
    await expect(over(page)).toHaveCount(0)
    await expect(page.getByText(/^Der Agent sieht/)).toHaveCount(0)
    await fits(page)
    await first.tap()
    const sheet = over(page)
    await expect(sheet.getByRole('grid')).toContainText('48.300,50')
    await expect(sheet.getByRole('heading')).toBeFocused()
    // the buttons are at the lower end, where a thumb is
    const box = (await sheet.locator('[data-sheet-save] > summary').boundingBox())!
    expect(box.y).toBeGreaterThan(740 * 0.8)
    await hasRoomForThumbs(sheet)
    await looksRight(page)
    await sheet.getByRole('slider').tap()
    await expect(sheet.locator('[data-sheet-value]')).toBeVisible()
    expect((await saved(sheet, 'csv')).bytes.toString()).toContain('Month;Lamps (EUR);Bulbs (EUR)\r\n2026-01;42100,00;31050,00')
    await sheet.getByRole('button', { name: 'Blatt schließen' }).tap()
    await expect(sheet).toHaveCount(0)
    await expect(first).toBeFocused()

    // it is closed, and still what the person means
    const line = page.getByText(/^Der Agent sieht „Umsatz je Monat.*Fassung 1, so wie Sie es offen haben\.$/)
    await expect(line).toBeVisible()
    await looksRight(page)
    await write('Als Linie')
    await expect(card(page, /Fassung 2 von 2/)).toBeVisible()
    expect((await bench.tell('sheets', { area: 'sheet-seven' })).said).toContain('The person has sheet 1 open now, version 1')
    await expect(page.getByText(/^Der Agent sieht .*Fassung 2, so wie/)).toBeVisible()
    await page.getByRole('button', { name: 'Dem Agenten nicht zeigen' }).tap()
    await expect(page.getByText(/^Der Agent sieht/)).toHaveCount(0)
    await context.close()
  })
}

test('with the keyboard alone, and what is wrong is said: a line that is gone, a server that fails, one that takes its time', async ({ bench, browser }) => {
  const context = await open(browser, { viewport: { width: 1280, height: 800 } })
  await listen(context)
  const { page, write } = await begun(bench, context, 'sheet-eight', {
    'A chart please': [reads(), chart(), 'Here it is [source 1].'],
    'Another one': [shows({ sheet: 1, title: 'Another name' }), 'It has another name.'],
    'Something else': [shows({ kind: 'document', title: 'A note', text: 'A word.' }), 'A note is there.'],
  })
  await write('A chart please')
  const sheet = pane(page)
  await expect(sheet).toContainText('Version 1 of 1')
  await looksRight(page)
  // closed with Escape from anywhere in it, and opened again from its card
  await sheet.getByRole('button', { name: 'Large' }).focus()
  await page.keyboard.press('Escape')
  await expect(sheet).toHaveCount(0)
  await expect(card(page, /^Turnover by month/)).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(sheet.getByRole('heading')).toBeFocused()
  // the card of an open sheet has a line around it, and another one when it has the focus
  const lineOf = () => card(page, /^Turnover by month/).evaluate((one) => getComputedStyle(one).outlineWidth)
  expect(await lineOf()).toBe('1px')
  await card(page, /^Turnover by month/).focus()
  expect(await lineOf()).toBe('2px')
  // Escape closes what was opened last: the list, the field of a cell, and then the sheet
  const save = sheet.locator('[data-sheet-save] > summary')
  await save.focus()
  await page.keyboard.press('Enter')
  await expect(sheet.getByRole('button', { name: 'Drawing (SVG)' })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(sheet.getByRole('button', { name: 'Drawing (SVG)' })).toBeHidden()
  await expect(save).toBeFocused()
  await sheet.getByRole('gridcell', { name: '42,100.00' }).dblclick()
  await expect(sheet.getByRole('textbox', { name: 'Lamps (EUR), new value' })).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(sheet.getByRole('gridcell', { name: '42,100.00' })).toBeFocused()

  // somebody writes in it: what the agent makes in the meantime waits
  await sheet.getByRole('button', { name: 'Change by hand' }).click()
  const name = sheet.getByRole('textbox', { name: 'Name of the sheet' })
  await name.fill('My name')
  await write('Something else')
  await expect(card(page, /^A note/)).toBeVisible()
  await expect(name).toHaveValue('My name')

  // the server fails, then the line is gone: a sentence, and what was written is still there
  const change = /\/sheets\/1\/versions$/
  const failures: [says: string, fails: (route: Route) => Promise<void>][] = [
    ['Something went wrong here.', (route) => route.fulfill({ status: 500, json: { error: { code: 'internal', message: 'Something went wrong.', requestId: 'r-1' } } })],
    ['No answer came, and it was not done.', (route) => route.abort()],
  ]
  for (const [says, fails] of failures) {
    await page.route(change, fails)
    await sheet.getByRole('button', { name: 'Save as version 2' }).click()
    await expect(sheet.getByRole('alert')).toContainText(says)
    await expect(name).toHaveValue('My name')
    await looksRight(page)
    await page.unroute(change)
  }
  // pressed twice, while it takes its time
  await page.route(change, async (route) => { await new Promise((done) => setTimeout(done, 700)); await route.continue() })
  await sheet.getByRole('button', { name: 'Save as version 2' }).dblclick()
  await expect(sheet).toContainText('Is being made…')
  await expect(sheet).toContainText('Version 2 of 2')
  await page.unroute(change)
  await expect(sheet.getByRole('heading', { name: 'My name' })).toBeVisible()
  // the answer is lost: the page finds out that it was saved
  await sheet.getByRole('button', { name: 'Change by hand' }).click()
  await name.fill('My second name')
  await page.route(change, async (route) => { await route.fetch(); await route.abort() })
  await sheet.getByRole('button', { name: 'Save as version 3' }).click()
  await expect(sheet).toContainText('Version 3 of 3')
  await expect(sheet.getByRole('heading', { name: 'My second name' })).toBeVisible()
  await expect(sheet.getByRole('alert').filter({ hasText: /./ })).toHaveCount(0)
  await page.unroute(change)

  // a sheet that takes its time, and one that does not come. A page can ask for it twice, and `unroute` lets the second question through
  await page.route(/\/sheets\/2(\?|$)/, async (route) => { await new Promise((done) => setTimeout(done, 1_500)); await route.continue().catch(() => undefined) })
  await card(page, /^A note/).click()
  await expect(sheet.locator('[data-sheet-waits]')).toBeVisible()
  await expectAccessible(page)
  await expect(sheet).toContainText('A word.')
  await sheet.getByRole('button', { name: 'Close the sheet' }).click()
  await page.unroute(/\/sheets\/2(\?|$)/)
  await page.route(/\/sheets\/1(\?|$)/, (route) => route.fulfill({ status: 500, json: { error: { code: 'internal', message: 'Something went wrong.', requestId: 'r-1' } } }))
  await page.reload()
  await card(page, /^Turnover by month/).click()
  await expect(sheet.getByRole('button', { name: 'Try again' })).toBeVisible()
  await expectAccessible(page)
  await page.unroute(/\/sheets\/1(\?|$)/)
  await sheet.getByRole('button', { name: 'Try again' }).click()
  await expect(sheet.getByRole('grid')).toBeVisible()
  await context.close()
})
