/** What an agent puts beside a conversation (TLK-1, docs/agents/sheets.md): charts, tables, documents and pages, with their versions, in a real browser with the real Runtime. */
import { readFile } from 'node:fs/promises'
import type { Browser, BrowserContext, BrowserContextOptions, Locator, Page } from '@playwright/test'
import { expectAccessible } from './support/axe.ts'
import { type Bench, expect, test } from './support/bench.ts'
import { allowClipboard, pasted } from './support/clipboard.ts'
import { fits } from './support/fits.ts'
import { heardOn, listen } from './support/heard.ts'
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
  const talk = await talking(bench, context, 'Make me a chart of the turnover by month.', { area: 'sheet-one' })
  const { page, write } = talk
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
  await answerOf(talk, 5)
  await context.close()
})
