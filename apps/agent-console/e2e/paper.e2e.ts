/** Pages of the Console on paper (Ctrl+P, "Save as PDF"): an auditor gets a sheet, not a screen. Each page of the menu is in `every-part.e2e.ts`. */
import type { Page } from '@playwright/test'
import { lostOnPaper } from '@nexgile/ui/on-paper'
import { expect, test } from './support/bench.ts'
import { BUTTONS } from './support/buttons.ts'
import { settled } from './support/settled.ts'

const main = (page: Page) => page.getByRole('main')

test('the charts of the runs keep their bars on paper, and a dark page is white there', async ({ page, context, bench, browserName }) => {
  const { releaseId } = await bench.tell('bookings', { area: 'augur', looks: true, pays: true })
  await bench.tell('runsToFind', { area: 'augur', count: 40, release: releaseId })
  await bench.signInAs(context, 'Olga', { augur: ['operator'] })
  await page.emulateMedia({ colorScheme: 'dark' })
  await page.goto(`${bench.address}/areas/augur/runs?view=charts`)
  await expect(main(page).getByRole('heading', { name: 'Runs with an error' })).toBeVisible()
  expect(await lostOnPaper(page)).toEqual([])

  test.skip(browserName !== 'chromium', 'Playwright makes a PDF in Chromium only')
  const isDark = () => page.evaluate(() => document.documentElement.classList.contains('dark'))
  await page.evaluate(() => addEventListener('beforeprint', () => { document.title = `printed ${document.documentElement.classList.contains('dark') ? 'dark' : 'white'}` }))
  await page.pdf({ format: 'A4' })
  await expect(page).toHaveTitle('printed white')
  expect(await isDark()).toBe(true)
})

test('a window that is open is printed once and whole, without the page behind it, and the bar for what is chosen covers no line', async ({ page, context, bench, browserName }) => {
  const cases = Array.from({ length: 45 }, (_, n) => ({ key: `letter-${n + 1}`, daysAgo: 1, files: [{ name: `order-${n + 1}.txt` }] }))
  await bench.tell('filesOfArea', { area: 'bookcase', cases, many: 0 })
  await bench.signInAs(context, 'Olga', { bookcase: ['operator'] })
  await page.goto(`${bench.address}/areas/bookcase/files`)
  await page.getByRole('checkbox', { name: 'Choose: order-1.txt', exact: true }).check()
  expect(await lostOnPaper(page)).toEqual([])
  await main(page).getByRole('button', { name: 'Delete now', exact: true }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('textbox').fill('Nobody needs it any more.')
  expect(await lostOnPaper(page)).toEqual([])

  test.skip(browserName !== 'chromium', 'Playwright makes a PDF in Chromium only')
  const sheets = async () => (await page.pdf({ format: 'A4' })).toString('latin1').split(/\/Type \/Page\b/).length - 1
  expect(await sheets()).toBe(1)
  // a reason that is longer than a sheet
  await dialog.getByRole('textbox').fill(Array.from({ length: 70 }, (_, n) => `Reason ${n + 1}`).join('\n'))
  expect(await lostOnPaper(page)).toEqual([])
  expect(await sheets()).toBe(2)
  await dialog.getByRole('button', { name: 'Go back' }).click()
  expect(await sheets()).toBeGreaterThan(2)
})

test('the picture of a run is whole on paper, a long one over several sheets, and that of two runs too', async ({ page, context, bench, browserName }) => {
  const { slow, quick } = await bench.tell('refundsToCompare', { area: 'lounge' })
  const { runId } = await bench.tell('runWithRounds', { area: 'rotunda', rounds: 2, steps: 40 })
  await bench.signInAs(context, 'Olga', { lounge: ['operator'], rotunda: ['operator'] })
  const pages: ReadonlyArray<readonly [path: string, last: string, below: string, sheets: number]> = [
    [`lounge/runs/${slow}/picture?step=invoice`, 'booked', '[data-step-side]', 2],
    [`lounge/runs/compare/${slow}/${quick}`, 'booked', '[data-both-sides]', 3],
    [`rotunda/runs/${runId}/picture`, 'count-40', '[data-step-side]', 6],
  ]
  for (const [path, last, below, sheets] of pages) {
    await page.goto(`${bench.address}/areas/${path}`)
    const card = main(page).locator(`[data-step="${last}"]`).last()
    await expect(card).toBeAttached()
    expect(await lostOnPaper(page)).toEqual([])
    // the last step lies in the picture, and not over what comes below it
    await page.setViewportSize({ width: 718, height: 1047 })
    await page.emulateMedia({ media: 'print' })
    const [step, next] = [await card.boundingBox(), await main(page).locator(below).first().boundingBox()]
    expect(step!.y + step!.height).toBeLessThan(next!.y)
    expect(step!.x + step!.width).toBeLessThan(718)
    await page.emulateMedia({ media: null })
    await page.setViewportSize({ width: 1280, height: 720 })
    if (browserName !== 'chromium') continue
    // and the screen shows the same place as before
    const place = () => main(page).locator('[data-canvas-picture]').evaluate((room) => [room.scrollLeft, room.scrollTop])
    await main(page).locator('[data-canvas-picture]').evaluate((room) => { room.scrollTop = 150 })
    const before = await place()
    expect((await page.pdf({ format: 'A4' })).toString('latin1').split(/\/Type \/Page\b/).length - 1).toBeLessThanOrEqual(sheets)
    expect(await place()).toEqual(before)
  }
})

/** By a button of the page: a decision, a workbench with its dark terminal, a long form, a window over its page, and a request with what was found. */
const THINGS = ['yes to an approval', 'yes to a pull request beside the work', 'the test of a database before it is kept', 'a part of the area that goes on', 'the answer to a person about their data']
for (const name of THINGS)
  test(`${name}: nothing is lost on paper, each word stands out from white although the page is dark, and the button is not there`, async ({ context, bench, browserName }) => {
    test.skip(browserName !== 'chromium', 'one browser says it for all')
    const { page, button } = await BUTTONS[name]!.open(bench, context)
    await settled(page)
    await page.emulateMedia({ colorScheme: 'dark' })
    expect(await lostOnPaper(page, { words: true })).toEqual([])
    await page.emulateMedia({ media: 'print' })
    await expect(button()).toBeHidden()
  })
