/**
 * The walk over the epic "Talking with agents" (#2121): somebody works on a chart beside a chat for a whole morning, also from Teams, and whoever has no
 * right to it gets nothing of it. The two other parts of the walk are `visitors-walk.e2e.ts` and `ready-code.e2e.ts`.
 */
import { readFile } from 'node:fs/promises'
import type { Browser, BrowserContextOptions, Locator, Page } from '@playwright/test'
import { expectAccessible } from './support/axe.ts'
import { type Bench, expect, test } from './support/bench.ts'
import { fits } from './support/fits.ts'
import { phone } from './support/phone.ts'
import { talking } from './support/talk.ts'
import { focusShows } from './support/walk.ts'

const AREA = 'sheet-chat'
const reads = (last: string) => ({ tool: 'list-turnover', input: { first: '2026-01', last } })
const shows = (input: object) => ({ tool: 'show-sheet', input })
const byMonth = (source: number): object => ({ source, columns: [{ title: 'Month', field: 'month' }, { title: 'Turnover', field: 'amount', how: 'sum', unit: 'EUR' }], split: 'product' })
const SAYS = {
  'Make a chart of our turnover.': [reads('2026-06'), shows({ kind: 'chart', title: 'Turnover by month', data: [byMonth(1)], chart: { form: 'line' } }), 'Here is the turnover [source 1].'],
  'Columns, please.': [shows({ sheet: 1, chart: { form: 'columns' } }), 'These are columns.'],
  'Only the first quarter.': [reads('2026-03'), shows({ sheet: 1, data: [byMonth(2)], chart: { form: 'columns' } }), 'That is the first quarter [source 2].'],
  'Lamps in blue.': [shows({ sheet: 1, chart: { form: 'columns', colours: { Lamps: 'blue' } } }), 'They are blue.'],
  'One above the other.': [shows({ sheet: 1, chart: { form: 'columns', stacked: true, colours: { Lamps: 'blue' } } }), 'They stand one above the other.'],
  'Call it Our first quarter.': [shows({ sheet: 1, title: 'Our first quarter' }), 'It has the name.'],
  'As bars, from here.': [shows({ sheet: 1, chart: { form: 'bars' } }), 'These are bars.'],
  'How were the bulbs?': [reads('2026-03'), shows({ kind: 'chart', title: 'Bulbs', data: [byMonth(1)], chart: { form: 'bars' } }), 'They grew [source 1].'],
}

const pane = (page: Page): Locator => page.getByRole('complementary').filter({ has: page.locator('[data-sheet-pane]') })
const over = (page: Page): Locator => page.getByRole('dialog').filter({ has: page.locator('[data-sheet-pane]') })
const open = async (browser: Browser, more: BrowserContextOptions = {}) => {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'en-GB', acceptDownloads: true, ...more })
  context.setDefaultTimeout(15_000)
  return context
}
/** What is saved and which version it is stands above the table, a few stops before the cell. */
async function back(page: Page, to: Locator): Promise<void> {
  for (let stops = 0; !(await to.evaluate((one) => one === document.activeElement)); stops++) {
    expect(stops).toBeLessThan(15)
    await page.keyboard.press('Shift+Tab')
    await focusShows(page)
  }
}
async function pdfOf(sheet: Locator): Promise<{ name: string; bytes: Buffer }> {
  await sheet.locator('[data-sheet-save] > summary').click()
  const [download] = await Promise.all([sheet.page().waitForEvent('download'), sheet.locator('[data-sheet-as=pdf]').click()])
  return { name: download.suggestedFilename(), bytes: await readFile(await download.path()) }
}
/** The agent answers in the made-up Teams from now on, and Mia is known there. */
async function inTeams(bench: Bench, browser: Browser, mia: string): Promise<void> {
  const { appId, tenant, secret } = await bench.tell('teamsBot', { area: AREA })
  const context = await open(browser)
  await bench.signInAs(context, 'Adam Admin', { [AREA]: ['administrator'] })
  const at = `${bench.address}/api/v1/areas/${AREA}/channels/teams`
  const { change } = await (await context.request.get(at)).json()
  const settings = { appId, tenant, name: 'Figures', agents: ['turnover.turnover'], approvals: 'none', alsoForGood: false, questions: false }
  const saved = await context.request.put(at, { headers: { origin: new URL(bench.address).origin }, data: { settings, secrets: { secret }, replaces: change, reason: 'For the walk' } })
  expect(saved.ok(), await saved.text()).toBe(true)
  await bench.tell('linkedThere', { area: AREA, chat: 'teams', person: 'mia', id: mia })
  await context.close()
}

test('a chart is changed five times in words and once by hand, from two versions back it goes on, it becomes a PDF, and the next one is asked for in Teams', async ({ bench, browser, browserName }) => {
  test.setTimeout(150_000)
  const context = await open(browser)
  await bench.tell('sheets', { area: AREA, says: SAYS })
  // the page is open before the chart is made: what was there before it came does not open by itself
  const { page, write, conversation, id, get } = await talking(bench, context, 'Good morning.', { area: AREA })
  const sheet = pane(page)
  await write('Make a chart of our turnover.')
  await expect(sheet).toContainText('Version 1 of 1')
  let version = 1
  for (const words of Object.keys(SAYS).slice(1, 6)) {
    await write(words)
    await expect(sheet).toContainText(`Version ${++version} of ${version}`)
  }
  await expect(sheet.getByRole('heading', { name: 'Our first quarter' })).toBeVisible()
  await expect(sheet.getByRole('button', { name: /^From “List the turnover: 2026-01, 2026-03” in Ledgerly/ })).toBeVisible()

  // by hand, and with the keyboard alone from here to the PDF
  const cell = sheet.getByRole('gridcell', { name: '48,300.50', exact: true })
  await cell.focus()
  await page.keyboard.press('Enter')
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.type('48,500.50')
  await page.keyboard.press('Enter')
  await back(page, sheet.getByRole('button', { name: 'Save as version 7' }))
  await page.keyboard.press('Enter')
  await expect(sheet).toContainText('Version 7 of 7')
  await expect(sheet).toContainText('changed by hand')

  await back(page, sheet.getByRole('button', { name: 'The version before' }))
  await page.keyboard.press('Enter')
  await expect(sheet).toContainText('Version 6 of 7')
  await page.keyboard.press('Enter')
  await expect(sheet).toContainText('This is version 5 of 7. What you ask for now is made from this one.')
  await expect(sheet.getByRole('heading', { name: 'Turnover by month' })).toBeVisible()
  await expect(cell).toBeVisible()
  const pdf = await pdfOf(sheet)
  expect([pdf.name, pdf.bytes.subarray(0, 5).toString()]).toEqual(['Turnover by month.pdf', '%PDF-'])
  await write('As bars, from here.')
  await expect(sheet).toContainText('Version 8 of 8')
  const { versions } = await get(`conversations/${conversation}/sheets/1`)
  expect(versions.map(({ version, title }: { version: number; title: string }) => `${version} ${title}`)).toEqual(['1 Turnover by month', '2 Turnover by month', '3 Turnover by month', '4 Turnover by month', '5 Turnover by month', '6 Our first quarter', '7 Our first quarter', '8 Turnover by month'])

  // the same agent in Teams: the answer names the chart, and its button leads to it, for Mia
  await inTeams(bench, browser, id)
  await bench.tell('inChatProgram', { app: 'teams', command: 'say', input: { person: 'mia', text: 'How were the bulbs?' } })
  let link = ''
  await expect.poll(async () => {
    const { said } = await bench.tell('teamsSays', { person: 'mia' })
    link = /http[^"\\]+\?sheet=1&version=1/.exec((said as string[]).join('\n').replaceAll('\\u0026', '&'))?.[0] ?? ''
    return link === '' ? said.at(-1) : 'there'
  }, { timeout: 20_000 }).toBe('there')
  const { said } = await bench.tell('teamsSays', { person: 'mia' })
  expect(said.join('\n')).toContain('“Bulbs” stands beside this answer. You see it in the Console.')
  // no number of it went to Teams
  expect(said.join('\n')).not.toMatch(/31,?050/)
  await page.goto(link)
  await expect(pane(page).getByRole('heading', { name: 'Bulbs' })).toBeVisible()
  await expect(pane(page)).toContainText('31,050.00')

  // on her telephone, in German: the same conversation, with what stands beside it
  const german = await open(browser, { ...phone(browserName), locale: 'de-DE' })
  await german.addCookies(await context.cookies())
  const small = await german.newPage()
  await small.goto(`${bench.address}/work/${AREA}/chat/${conversation}`)
  await small.getByRole('main').getByRole('button', { name: /^Turnover by month.*Fassung 8 von 8/ }).tap()
  await expect(over(small).getByRole('grid')).toContainText('48.300,50')
  await fits(small)
  await expectAccessible(small)

  // whoever is not her, and whoever has no right in the area at all, gets nothing of it, also with the link
  for (const [name, roles] of [['Olaf', { [AREA]: ['employee'] }], ['Nobody', {}]] as const) {
    const other = await open(browser)
    await bench.signInAs(other, name, roles as Record<string, string[]>)
    const their = await other.newPage()
    for (const to of [link, page.url(), `${bench.address}/areas/${AREA}/conversations/${conversation}`]) {
      await their.goto(to)
      await expect(their.getByRole('heading', { level: 1 })).toBeVisible()
      await expect(their.locator('[data-sheet-pane]')).toHaveCount(0)
      await expect(their.getByText(/Turnover by month|Bulbs/)).toHaveCount(0)
    }
    for (const path of ['', '/sheets/1', '/sheets/1/versions/1', '/sheets/1/versions/1/file?as=xlsx', '/messages', '/export']) {
      expect([name, path, (await other.request.get(`${bench.address}/api/v1/areas/${AREA}/conversations/${conversation}${path}`)).status()]).toEqual([name, path, 404])
    }
    await other.close()
  }
  await german.close()
  await context.close()
})
