/**
 * A run ends in the middle, and half of its work stands in other systems (#2215): what an operator reads before they end it, on its page afterwards, and about many at once. The
 * runs are real ones of the workflow `repair`, and what counts is what stands in the finance system.
 */
import type { BrowserContext, Locator, Page } from '@playwright/test'
import { expectAccessible } from './support/axe.ts'
import { expect, test, type Bench } from './support/bench.ts'
import { fits } from './support/fits.ts'
import { settled } from './support/settled.ts'

const main = (page: Page): Locator => page.getByRole('main')
const behind = (page: Page): Locator => main(page).locator('[data-left-behind]')
const lines = (page: Page): Locator => behind(page).locator('[data-left]')
const notDone = (page: Page): Locator => behind(page).locator('[data-not-done]')
const dialog = (page: Page): Locator => page.getByRole('dialog')
const ofRuns = (page: Page): Locator => main(page).getByRole('region', { name: 'List of runs' }).getByRole('row').filter({ has: page.getByRole('checkbox') })

async function open(bench: Bench, context: BrowserContext, area: string, path: string, roles: string[] = ['operator']): Promise<Page> {
  await bench.signInAs(context, 'Olga', { [area]: roles })
  const page = await context.newPage()
  await page.goto(`${bench.address}/areas/${area}/${path}`)
  await expect(main(page).getByRole('heading', { level: 1 })).toBeVisible()
  return page
}
const repair = async (bench: Bench, area: string, more: object): Promise<{ runId: string; invoiceId: string }> => bench.tell('repair', { area, ...more })
const asked = async (bench: Bench, invoiceId: string): Promise<string[]> => (await bench.tell('repairsAsked', { invoiceId })).map(({ what }: { what: string }) => what)

test('one run: the window says what it has done, the page what stands there, and the operator takes it back from the top', async ({ bench, context }) => {
  const parts = ['GA-1', 'GA-2']
  const { runId, invoiceId } = await repair(bench, 'burnisher', { asks: true, others: parts })
  const page = await open(bench, context, 'burnisher', `runs/${runId}`)
  // while it is open, its page says nothing of it
  await expect(main(page).getByText('A word for the customer').first()).toBeVisible()
  await expect(behind(page)).toHaveCount(0)

  await settled(page)
  await main(page).getByRole('button', { name: 'Stop' }).click()
  // to pause it leaves nothing behind
  await expect(dialog(page).locator('[data-before-end]')).toHaveCount(0)
  await dialog(page).getByLabel('End the open runs').check()
  const before = dialog(page).locator('[data-before-end]')
  await expect(before).toContainText('3 things that this run did stand in other systems. That stays there, and the rest of its work is not done.')
  await expect(before.getByRole('listitem')).toHaveCount(3)
  await expect(before.getByRole('listitem').first()).toContainText(`Book a refund · ${invoiceId} · `)
  await expectAccessible(page)
  await fits(page)
  await dialog(page).getByLabel('Why?').fill('The customer has called.')
  await dialog(page).getByRole('button', { name: 'Stop now' }).click()

  await expect(behind(page).getByRole('heading', { name: 'What stands in other systems' })).toBeVisible()
  await expect(behind(page)).toContainText('3 things that this run did stand in other systems.')
  await expect(behind(page)).toContainText('Take them back from the top: what was done last goes first.')
  await expect(behind(page)).toContainText('No step that changes something in another system is missing.')
  await expect(lines(page)).toHaveCount(3)
  await expect(lines(page).first()).toContainText(`Book a refund · ${invoiceId} · It is final: nothing in the package takes it back`)
  await expectAccessible(page)

  for (const [index, part] of ['GA-2', 'GA-1'].entries()) {
    const line = lines(page).filter({ hasText: part })
    await settled(page)
    await line.getByRole('link', { name: 'Take it back …' }).click()
    await expect(main(page).getByRole('heading', { level: 1 })).toHaveText('Take back: Put a part aside')
    await settled(page)
    await main(page).getByRole('button', { name: /^Take it back: Give the part free/ }).click()
    await expect(main(page).getByText(/^Olga took it back on /)).toBeVisible()
    expect(await asked(bench, part)).toEqual(['aside', 'free'])
    await main(page).getByRole('link', { name: 'Back to the run' }).click()
    await expect(lines(page).filter({ hasText: part })).toContainText(/Olga took it back on /)
    await expect(behind(page)).toContainText(index === 0 ? '1 was taken back.' : '2 were taken back.')
  }
})

test('one that failed by itself: what is missing stands there too, for an auditor without a button, on paper and in German on a small screen', async ({ bench, context, browser }) => {
  const { runId } = await repair(bench, 'burnisher', { refuses: true, others: ['GB-1', 'GB-2', 'GB-3', 'GB-4', 'GB-5', 'GB-6', 'GB-7'] })
  const page = await open(bench, context, 'burnisher', `runs/${runId}`, ['auditor'])
  await expect(behind(page)).toContainText('7 things that this run did stand in other systems.')
  await expect(notDone(page)).toHaveText(['Book the refund: failed'])
  await expect(behind(page).getByRole('link', { name: 'Take it back …' })).toHaveCount(0)
  await expect(behind(page)).not.toContainText('Take them back from the top')
  await expect(lines(page)).toHaveCount(5)
  await settled(page)
  await behind(page).getByRole('button', { name: 'Show all 7' }).click()
  await expect(lines(page)).toHaveCount(7)
  // who goes on with the keyboard is at the first one that came
  await expect(lines(page).nth(5)).toBeFocused()
  await expectAccessible(page)
  // the other depths of the run show their own things
  await main(page).getByRole('link', { name: 'Steps' }).click()
  await expect(behind(page)).toHaveCount(0)
  await page.goto(`${bench.address}/areas/burnisher/runs/${runId}/print`)
  await expect(lines(page)).toHaveCount(7)

  const small = await browser.newContext({ locale: 'de-DE', viewport: { width: 320, height: 640 }, colorScheme: 'dark' })
  const german = await open(bench, small, 'burnisher', `runs/${runId}`)
  await expect(behind(german)).toContainText('7 Dinge, die dieser Lauf getan hat, stehen in anderen Systemen.')
  await expect(behind(german)).toContainText('Was er nicht mehr getan hat')
  await expect(notDone(german)).toHaveText(['Book the refund: fehlgeschlagen'])
  await expect(behind(german).getByRole('link', { name: 'Zurücknehmen …' })).toHaveCount(5)
  await fits(german)
  await expectAccessible(german)
  await small.close()
})

test('nothing is left to do here: with a reason, and then the page says so in place of the button, nobody lets it run again, and whoever repeats it is warned', async ({ bench, context }) => {
  const { runId, invoiceId } = await repair(bench, 'burnisher', { refuses: true, others: ['GE-1'] })
  const page = await open(bench, context, 'burnisher', `runs/${runId}`)
  await expect(main(page).getByRole('button', { name: 'Try the step again' })).toBeVisible()
  await settled(page)
  await behind(page).getByRole('button', { name: 'Nothing is left to do here …' }).click()
  await expect(dialog(page)).toContainText('In other systems nothing changes.')
  await dialog(page).getByRole('button', { name: 'Nothing is left to do' }).click()
  await expect(dialog(page)).toBeVisible()
  await dialog(page).getByLabel('What was done, or why does nothing have to be done?').fill('Mia has booked it by hand.')
  await expectAccessible(page)
  await fits(page)
  await dialog(page).getByRole('button', { name: 'Nothing is left to do' }).click()

  const said = behind(page).locator('[data-settled]')
  await expect(said).toContainText(/^Olga said on .+ that nothing is left to do here:/)
  await expect(said).toContainText('Mia has booked it by hand.')
  await expect(behind(page).getByRole('heading', { name: 'What stands in other systems' })).toBeFocused()
  await expect(behind(page).getByRole('button', { name: 'Nothing is left to do here …' })).toHaveCount(0)
  await expect(main(page).getByRole('button', { name: 'Try the step again' })).toHaveCount(0)
  await expect(main(page).getByText('Olga said that nothing is left to do here.')).toBeVisible()
  // what it has done stands there as before, and can still be taken back
  await expect(lines(page).filter({ hasText: 'GE-1' })).toContainText('It can be taken back')
  expect(await asked(bench, invoiceId)).not.toContain('free')
  await expectAccessible(page)

  await page.goto(`${bench.address}/areas/burnisher/runs/${runId}/repeat?step=book`)
  await expect(main(page)).toContainText(/Olga said on .+ that nothing is left to do in this run/)
  await expect(main(page)).toContainText('What somebody has done by hand since then, the new run does once more.')
  await expectAccessible(page)
})

test('a run that somebody lets run again says nothing of it, and one that is done neither', async ({ bench, context }) => {
  const { runId } = await repair(bench, 'burnisher', { others: ['GC-1'] })
  const page = await open(bench, context, 'burnisher', `runs/${runId}`)
  await expect(main(page).getByText('Done', { exact: true }).first()).toBeVisible()
  await expect(behind(page)).toHaveCount(0)
})

test('many at once: how many have begun, which ones these are, and afterwards which have left something', async ({ bench, context }) => {
  const begun = [(await repair(bench, 'bradawl', { asks: true })).runId, (await repair(bench, 'bradawl', { asks: true, others: ['GD-1'] })).runId]
  const page = await open(bench, context, 'bradawl', `runs/${begun[0]}`)
  await settled(page)
  await main(page).getByRole('button', { name: 'Stop' }).click()
  await dialog(page).getByLabel('What').selectOption({ index: 1 })
  await dialog(page).getByLabel('End the open runs').check()
  await expect(dialog(page)).toContainText('2 of them have done something in other systems already. That stays there, and the rest of their work is not done.')
  const [list] = await Promise.all([context.waitForEvent('page'), dialog(page).getByRole('link', { name: 'Show these runs' }).click()])
  await expect(ofRuns(list)).toHaveCount(2)
  await expectAccessible(list)
  await list.close()

  await dialog(page).getByLabel('Why?').fill('The prices are wrong.')
  await dialog(page).getByRole('button', { name: 'Stop now' }).click()
  await page.goto(`${bench.address}/areas/bradawl/agents`)
  const held = main(page).locator('[data-ended-runs]')
  await expect(held).toContainText('It has ended 2 runs. 2 of them have left something in other systems.')
  await expectAccessible(page)
  await settled(page)
  await held.getByRole('link', { name: 'Show these runs' }).click()
  await expect(ofRuns(page)).toHaveCount(2)
  await expect(page).toHaveURL(/has=left/)
  await expect(main(page)).toContainText('Something left behind in other systems')
  const ofTheStop = page.url()

  // the page with everything that somebody has to look at leads to them too
  await page.goto(`${bench.address}/areas/bradawl/problems`)
  const part = main(page).getByRole('region', { name: 'Half done in other systems' })
  await expect(part).toContainText(/^Half done in other systems\d+ runs of the last 90 days ended in the middle, and something that they did stands in other systems\./)
  await expectAccessible(page)
  await settled(page)
  await part.getByRole('link', { name: 'Look at what is left to do' }).click()
  await expect(main(page)).toContainText('Something left behind in other systems')
  await expect(ofRuns(page).first()).toBeVisible()
  await page.goto(ofTheStop)

  // somebody has seen to both of them
  await expect(ofRuns(page)).toHaveCount(2)
  await settled(page)
  for (const box of await ofRuns(page).getByRole('checkbox').all()) await box.check()
  await main(page).getByRole('button', { name: 'Nothing is left to do in these …' }).click()
  await expect(dialog(page)).toContainText('Is nothing left to do in 2 runs?')
  await dialog(page).getByLabel('What was done, or why does nothing have to be done?').fill('The customers know.')
  await dialog(page).getByRole('button', { name: 'Nothing is left to do' }).click()
  await expect(ofRuns(page)).toHaveCount(0)
  await expect(dialog(page)).toHaveCount(0)
  await page.goto(`${bench.address}/areas/bradawl/agents`)
  await expect(held).toContainText('It has ended 2 runs. None of them has left anything in other systems.')
})
