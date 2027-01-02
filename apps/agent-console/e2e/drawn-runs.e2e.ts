/**
 * Runs that are drawn by lot for an audit (docs/agents/console.md#a-sample-by-lot): the draw in the place for files, the page with what was drawn, the check of
 * all records, the archive, and all of them on paper. Each test has an area of its own, whose runs have real records (`run` of the bench).
 */
import type { BrowserContext, Locator, Page } from '@playwright/test'
import { lostInHighContrast } from '@nexgile/ui/high-contrast'
import { lostOnPaper } from '@nexgile/ui/on-paper'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { expectAccessible } from './support/axe.ts'
import { expect, test, type Bench } from './support/bench.ts'
import { fits } from './support/fits.ts'

const main = (page: Page): Locator => page.getByRole('main')
const drawn = (page: Page): Locator => main(page).locator('[data-drawn]')
const sha = (text: string): string => createHash('sha256').update(text).digest('hex')
const byHand = (ids: readonly string[], word: string, count: number): string[] => ids.map((id) => [sha(`${word}:${id}`), id] as const).sort(([one], [other]) => (one < other ? -1 : 1)).slice(0, count).map(([, id]) => id)
const shown = (page: Page): Promise<string[]> => drawn(page).evaluateAll((rows) => rows.map((row) => row.getAttribute('data-drawn')!))

/** So many runs that are over, in an area where the runs can be searched. */
async function recorded(bench: Bench, area: string, count: number): Promise<string[]> {
  await bench.tell('bookings', { area, looks: true })
  const ids: string[] = []
  for (let n = 1; n <= count; n++) ids.push((await bench.tell('run', { area, caseKey: `Order ${String(n).padStart(3, '0')}` })).id)
  return ids
}
async function openLot(bench: Bench, context: BrowserContext, area: string, { words = '?show=list', roles = ['auditor'], menu = 'Save as', item = /^Some of them, drawn by lot/, title = 'Draw runs by lot' }: { words?: string; roles?: string[]; menu?: string; item?: RegExp; title?: string } = {}): Promise<{ page: Page; place: Locator }> {
  await bench.signInAs(context, 'Anna', { [area]: roles })
  const page = await context.newPage()
  await page.goto(`${bench.address}/areas/${area}/runs${words}`)
  await main(page).locator('summary', { hasText: menu }).click()
  await main(page).getByRole('button', { name: item }).click()
  return { page, place: main(page).getByRole('region', { name: title }) }
}

test('an auditor draws with a word of their own, checks all records, saves them, and everybody can work the draw out again', async ({ bench, context, browserName }) => {
  const ids = await recorded(bench, 'tombola', 12)
  const { page, place } = await openLot(bench, context, 'tombola')
  await expect(place.getByRole('heading', { name: 'Draw runs by lot' })).toBeFocused()
  await expect(place).toContainText('The lot falls on some of the 12 runs that were found.')
  await expect(place).toContainText('The filter names no last day.')
  // what the Runtime would not take is said at once, and nothing is sent
  const [count, word, draw] = [place.getByLabel('How many'), place.getByLabel('Word for the draw'), place.getByRole('button', { name: 'Draw', exact: true })]
  await expect(count).toHaveValue('25')
  for (const wrong of ['0', '501', '2.5', '', 'ten']) {
    await count.fill(wrong)
    await expect(count).toHaveAccessibleDescription('Type a whole number from 1 to 500.')
  }
  await count.fill('5')
  for (const wrong of ['Prüfung', '$(id)', ' -x', 'x'.repeat(61)]) {
    await word.fill(wrong)
    await expect(word).toHaveAccessibleDescription(/Use only the letters a to z/)
  }
  await draw.click()
  await expect(page).toHaveURL(/\/runs\?/)
  await expectAccessible(page)
  await word.fill('Audit 2026')
  await word.press('Tab')
  await draw.press('Enter')
  await expect(page).toHaveURL(/\/runs\/drawn\/[0-9a-f-]{36}$/)
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('5 of 12 runs, drawn by lot')
  await expect(page).toHaveTitle(/^Audit 2026 · 5 of 12 runs, drawn by lot/)
  await expect(drawn(page)).toHaveCount(5)
  await expect(main(page).getByRole('definition').first()).toHaveText('Last 7 days')
  expect(await shown(page)).toEqual(byHand(ids, 'Audit 2026', 5))
  await expect(main(page)).toContainText(sha(ids.toSorted().map((id) => `${id}\n`).join('')))

  await main(page).getByRole('button', { name: 'Check all records' }).click()
  await expect(main(page).getByText('All 5 records are as they were written')).toBeVisible()
  await expect(drawn(page).getByText('As it was written')).toHaveCount(5)
  await bench.tell('changeEvent', { run: (await shown(page))[2], number: 1, at: '2026-12-01T08:00:00.000Z' })
  await main(page).getByRole('button', { name: 'Check all records' }).click()
  await expect(main(page).getByText('1 of 5 records are not as they were written')).toBeVisible()
  await expect(drawn(page).nth(2)).toContainText('Not as it was written')
  await expectAccessible(page)

  const saving = page.waitForEvent('download')
  await main(page).getByRole('link', { name: 'Save all records (ZIP)' }).click()
  const archive = await saving
  expect(archive.suggestedFilename()).toMatch(/^drawn-runs-.*-records\.zip$/)
  const names = execFileSync('unzip', ['-Z1', await archive.path()], { encoding: 'utf8' }).trim().split('\n')
  expect(names.filter((name) => name.startsWith('runs/'))).toHaveLength(5)
  expect(execFileSync('unzip', ['-p', await archive.path(), 'checks.csv'], { encoding: 'utf8' }).split('\r\n')[3]).toContain('it was changed after it was written')

  // the way to one of them and back, and the draw stands among the files, also for the same word once more
  await drawn(page).first().getByRole('link').click()
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(/^Order \d{3}$/)
  await page.goBack()
  await expect(drawn(page)).toHaveCount(5)
  await main(page).getByRole('link', { name: 'Runs', exact: true }).click()
  await main(page).locator('summary', { hasText: 'Save as' }).click()
  await main(page).getByRole('button', { name: /^Some of them, drawn by lot/ }).click()
  await expect(place).toContainText('5 of 12, drawn with “Audit 2026”, until')
  await place.getByRole('link', { name: 'Show what was drawn with “Audit 2026”' }).click()
  expect(await shown(page)).toEqual(byHand(ids, 'Audit 2026', 5))
  if (browserName !== 'webkit') expect(await lostInHighContrast(page, { stops: 0 })).toEqual([])
})

test('all of them stand on paper, each on a page of its own with its check, and the button waits until they are there', async ({ bench, context, browserName }) => {
  const ids = await recorded(bench, 'ballot-box', 28)
  const { page, place } = await openLot(bench, context, 'ballot-box')
  await place.getByLabel('How many').fill('27')
  await place.getByLabel('Word for the draw').fill('paper')
  await place.getByRole('button', { name: 'Draw', exact: true }).click()
  await expect(drawn(page)).toHaveCount(27)
  await main(page).getByRole('link', { name: 'For paper or PDF' }).click()
  const sheets = main(page).locator('[data-on-paper]')
  await expect(sheets).toHaveCount(25)
  await expect(main(page).getByText('of 25 runs are there. Wait for the others before you print.')).toHaveCount(0, { timeout: 30_000 })
  await expect(main(page).getByRole('button', { name: 'Print or save as PDF' })).toHaveCount(1)
  await expect(main(page).getByRole('button', { name: 'Print or save as PDF' })).not.toHaveAttribute('aria-disabled', 'true')
  expect(await sheets.evaluateAll((all) => all.map((one) => one.getAttribute('data-on-paper')))).toEqual(byHand(ids, 'paper', 25))
  await expect(sheets.getByText(/events are as they were written|event, as it was written/)).toHaveCount(25)
  await expect(sheets.first()).toContainText('1 of 27, drawn by lot')
  await expectAccessible(page)
  expect(await lostOnPaper(page, { words: true })).toEqual([])
  if (browserName === 'chromium') expect((await page.pdf({ format: 'A4' })).toString('latin1').split(/\/Type \/Page\b/).length - 1).toBeGreaterThan(25)
  await main(page).getByRole('link', { name: '26 to 27' }).click()
  await expect(sheets).toHaveCount(2)
  expect(await sheets.evaluateAll((all) => all.map((one) => one.getAttribute('data-on-paper')))).toEqual(byHand(ids, 'paper', 27).slice(25))
})

test('in German, on a phone, with fewer than somebody wanted, and after it is gone', async ({ bench, context }) => {
  await recorded(bench, 'straws', 3)
  await bench.signInAs(context, 'Anna', { straws: ['auditor'] })
  const first = await context.newPage()
  await first.goto(`${bench.address}/areas/straws/runs?show=list`)
  await first.getByRole('combobox', { name: 'Language' }).selectOption('Deutsch')
  await expect(first.getByRole('heading', { level: 1 })).toHaveText('Läufe')
  await first.close()
  const { page, place } = await openLot(bench, context, 'straws', { menu: 'Speichern als', item: /^Einige davon, für eine Prüfung/, title: 'Läufe durch das Los ziehen' })
  await page.setViewportSize({ width: 390, height: 844 })
  await expect(place).toContainText('Das Los fällt auf einige der 3 gefundenen Läufe.')
  await fits(page)
  await expectAccessible(page)
  await place.getByRole('button', { name: 'Ziehen', exact: true }).click()
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('3 von 3 Läufen, durch das Los gezogen')
  await expect(main(page)).toContainText('Mehr als diese 3 gibt es nicht. Es fehlt also nichts.')
  await main(page).getByRole('button', { name: 'Alle Protokolle prüfen' }).click()
  await expect(main(page).getByText('Alle 3 Protokolle sind so, wie sie geschrieben wurden')).toBeVisible()
  for (const width of [320, 390, 768, 1280]) {
    await page.setViewportSize({ width, height: 900 })
    for (const colorScheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme })
      await fits(page)
    }
    await expectAccessible(page)
  }
  const address = page.url()
  const file = address.split('/').at(-1)!
  expect((await page.request.delete(`${bench.address}/api/v1/areas/straws/run-files/${file}`, { headers: { origin: new URL(address).origin } })).status()).toBe(204)
  await page.goto(address)
  await expect(main(page).getByText('Diese Ziehung gibt es hier nicht mehr')).toBeVisible()
  await fits(page)
  await expectAccessible(page)
})
