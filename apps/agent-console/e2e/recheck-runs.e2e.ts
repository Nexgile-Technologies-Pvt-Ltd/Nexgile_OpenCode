/**
 * An agent was wrong for a while, and people look again at the runs that are done already (#2215, docs/agents/rechecks.md), in the Console with the real Runtime: from the list of the runs to
 * the file for whoever asks what was done. What its buttons do when an answer goes wrong is in buttons.e2e.ts, and the rules in apps/agent-runtime/src/__tests__/rechecks.integration.ts.
 */
import { readFile } from 'node:fs/promises'
import type { BrowserContext, Page } from '@playwright/test'
import { expectAccessible } from './support/axe.ts'
import { type Bench, expect, test } from './support/bench.ts'
import { fits } from './support/fits.ts'
import { settled } from './support/settled.ts'

const main = (page: Page) => page.getByRole('main')
const dialog = (page: Page) => page.getByRole('dialog')
const title = (page: Page, name: string | RegExp) => page.getByRole('heading', { level: 1, name })
const button = (page: Page, name: string | RegExp) => main(page).getByRole('button', { name })
const link = (page: Page, name: string | RegExp) => main(page).getByRole('link', { name })
const openCase = (page: Page) => main(page).locator('[data-one-case]')
const caseNow = async (page: Page): Promise<string> => (await openCase(page).getAttribute('data-one-case'))!
const row = (page: Page, run: string) => main(page).locator(`[data-run="${run}"]`)
const number = (page: Page, state: string) => main(page).locator(`[data-number="${state}"] strong`)
/** Whoever does not see the page hears it. */
const hears = (page: Page, words: string | RegExp) => expect(page.getByRole('status').first()).toContainText(words)
const WHY = 'The agent refunded the net amount. Compare it with the gross amount of the invoice.'

async function open(bench: Bench, context: BrowserContext, area: string, path: string, name: string, roles = ['operator']) {
  const { id } = await bench.signInAs(context, name, { [area]: roles })
  const page = await context.newPage()
  page.setDefaultTimeout(15_000)
  await page.goto(path.startsWith('http') ? path : `${bench.address}/areas/${area}/${path}`)
  return { page, id }
}
const runsIn = async (bench: Bench, area: string, count: number): Promise<string[]> => {
  const runs: string[] = []
  // one after the other, so that the oldest is known
  for (let at = 1; at <= count; at++) runs.push(((await bench.tell('repair', { area, invoiceId: `INV-${at}`, amount: `${at}0.00`, others: [`PART-${at}`] })) as { runId: string }).runId)
  return runs
}

test('from the runs of a wrong week to the last one of them: two people share the work, take back what was wrong, and a third one reads the proof', async ({ bench, context, browser }) => {
  test.slow()
  const area = 'froe'
  const runs = await runsIn(bench, area, 6)
  const { page } = await open(bench, context, area, 'runs?last=24h&workflow=repair&package=repairs', 'Olga Operator')
  await link(page, 'Recheck these runs').press('Enter')

  await expect(title(page, 'Recheck runs')).toBeFocused()
  await expect(main(page).locator('[data-which]')).toHaveText(/^The runs of this filter: .*Last 24 hours.*\.$/)
  const form = main(page).getByRole('form', { name: 'Recheck runs' })
  await expect(form).toContainText('6 runs can be looked at again, of 6 that were found.')
  await expectAccessible(page)
  await fits(page)
  await form.getByRole('button', { name: 'Begin with 6 runs' }).press('Enter')
  await expect(form.getByLabel('What was wrong?')).toBeFocused()
  await expect(form.getByRole('alert').first()).toHaveText('Say what was wrong, and what to look at.')
  await page.keyboard.type(WHY)
  await form.getByLabel('Name').fill('Net in place of gross')
  await form.getByRole('button', { name: 'Begin with 6 runs' }).press('Enter')

  await expect(title(page, 'Net in place of gross')).toBeFocused()
  await hears(page, 'The recheck has begun.')
  await expect(main(page).locator('[data-why]')).toHaveText(WHY)
  await expect(main(page).getByRole('progressbar', { name: 'How far the recheck is' })).toHaveAttribute('aria-valuetext', '0 of 6 looked at')
  await expect(number(page, 'open')).toHaveText('6')
  await expectAccessible(page)
  await fits(page)
  const address = page.url()

  // a colleague who knows the cases gets the address. Nobody gets what somebody else has open
  const others = await browser.newContext()
  const { page: second } = await open(bench, others, area, address, 'Abel Approver', ['approver'])
  await expect(title(second, 'Net in place of gross')).toBeVisible()
  await expect(second.getByRole('button', { name: 'End', exact: true })).toHaveCount(0)
  await button(page, 'Look at the first run').press('Enter')
  await expect(openCase(page).getByRole('heading', { level: 2 })).toBeFocused()
  await expect(openCase(page).getByRole('heading', { level: 2 })).toHaveText(/^Run 1 of 6: .*INV-1/)
  await button(second, 'Look at the first run').click()
  await expect(openCase(second).getByRole('heading', { level: 2 })).toHaveText(/^Run 2 of 6: .*INV-2/)
  expect([await caseNow(page), await caseNow(second)]).toEqual(runs.slice(0, 2))
  await expect(row(second, runs[0]!)).toContainText('Olga Operator is at it')

  // what the run began with, what was done in it and what came out stand there, without another page
  await expect(openCase(page)).toContainText(/INV-1/)
  await expect(openCase(page).getByRole('heading', { level: 3, name: 'What happened' })).toBeVisible()
  await expect(openCase(page).getByText(/Receipt: /).first()).toBeVisible()
  await expectAccessible(page)
  await fits(page)

  // one press says it, and the next one comes: the second is with the colleague
  await button(page, 'Nothing to do').press('Enter')
  await expect(openCase(page).getByRole('heading', { level: 2 })).toHaveText(/^Run 3 of 6: .*INV-3/)
  await expect(openCase(page).getByRole('heading', { level: 2 })).toBeFocused()
  await expect(main(page).locator('[data-then]')).toHaveText(/^Said: Nothing to do\. .*INV-1/)
  await expect(number(page, 'fine')).toHaveText('1')

  // the action is taken back on its own page, and "back" leads to the same case
  await openCase(page).getByRole('link', { name: 'Can this be taken back?' }).click()
  await settled(page)
  await button(page, /^Take it back: /).click()
  await expect(main(page).getByText(/Olga Operator took it back on /)).toBeVisible()
  await page.goBack()
  await expect(openCase(page).getByRole('heading', { level: 2 })).toHaveText(/^Run 3 of 6: .*INV-3/)
  await expect(openCase(page)).toContainText(/Olga Operator took back /)
  await openCase(page).getByLabel('What was done').fill('Taken back, and 36.00 booked by hand')
  await button(page, /^Put right/).click()
  await expect(openCase(page).getByRole('heading', { level: 2 })).toHaveText(/^Run 4 of 6: .*INV-4/)
  await expect(openCase(page).getByLabel('What was done')).toHaveValue('')

  // what cannot be put right needs a word
  await button(second, 'Cannot be put right').click()
  await expect(openCase(second).getByLabel('What was done')).toBeFocused()
  await expect(openCase(second).getByRole('alert')).toHaveText('Say why it cannot be put right.')
  await second.keyboard.type('The customer has closed the account')
  await button(second, 'Cannot be put right').click()
  await expect(openCase(second).getByRole('heading', { level: 2 })).toHaveText(/^Run 5 of 6: .*INV-5/)
  // later, and after the last one it comes again
  await button(second, 'Later, show me the next one').click()
  await expect(openCase(second).getByRole('heading', { level: 2 })).toHaveText(/^Run 6 of 6: .*INV-6/)
  await button(second, 'Later, show me the next one').click()
  await expect(openCase(second).getByRole('heading', { level: 2 })).toHaveText(/^Run 5 of 6: .*INV-5/)
  await link(second, 'Close').click()
  await expect(openCase(second)).toHaveCount(0)

  // the agent goes on with its mistake meanwhile: the filter finds one more, and somebody takes it in
  const [late] = [((await bench.tell('repair', { area, invoiceId: 'INV-7', amount: '70.00' })) as { runId: string }).runId]
  await page.reload()
  await button(page, 'Take in 1 run').click()
  await expect(row(page, late)).toBeVisible()
  await hears(page, 'They are taken in.')
  await expect(main(page).getByRole('region', { name: '7 runs' })).toBeVisible()

  // what holds of several is said once
  await link(page, 'Close').click()
  await main(page).getByLabel('What came of it').selectOption({ label: 'Open (4)' })
  await main(page).getByRole('button', { name: 'Find' }).click()
  await expect(main(page).locator('[data-cases] [data-run]')).toHaveCount(4)
  await main(page).getByLabel('All 4 runs on this page').check()
  await main(page).getByLabel(/^Choose .*INV-7/).uncheck()
  await button(page, 'Say what came of them').click()
  await expectAccessible(page)
  await dialog(page).getByRole('button', { name: 'Say it' }).click()
  await expect(dialog(page).getByRole('alert').first()).toHaveText('Choose what came of them.')
  await dialog(page).getByLabel('Put right', { exact: true }).check()
  await dialog(page).getByLabel('What was done').fill('The difference is paid with the next bill')
  await dialog(page).getByRole('button', { name: 'Say it' }).click()
  await expect(dialog(page)).toHaveCount(0)
  await expect(main(page).getByText('Said of 3 runs: Put right.')).toBeVisible()
  await expect(number(page, 'repaired')).toHaveText('4')
  await expect(main(page).locator('[data-cases] [data-run]')).toHaveCount(1)

  // it ends with one run open, which needs a reason, and can be opened again
  await page.getByRole('button', { name: 'End', exact: true }).click()
  await expect(dialog(page)).toContainText('1 run is still open.')
  await dialog(page).getByRole('button', { name: 'End it' }).click()
  await expect(dialog(page).getByLabel('Why are runs left open?')).toBeFocused()
  await page.keyboard.type('INV-7 is with the legal department')
  await dialog(page).getByRole('button', { name: 'End it' }).click()
  await expect(main(page).getByText(/^Olga Operator ended this recheck, /)).toBeVisible()
  await expect(main(page)).toContainText('Why runs were left open: INV-7 is with the legal department')
  await expect(button(page, /Look at the/)).toHaveCount(0)
  await button(page, 'Open again').click()
  await hears(page, 'The recheck is open again.')
  await expect(button(page, 'Look at the next run')).toBeVisible()

  // the proof: a line for each run, with who said what
  const [file] = await Promise.all([page.waitForEvent('download'), link(page, 'Save as a file').click()])
  const lines = (await readFile((await file.path())!, 'utf8')).trim().split('\n')
  expect(lines).toHaveLength(8)
  expect(lines[2]).toMatch(/Cannot be put right.*The customer has closed the account.*Abel Approver/)
  expect(lines[3]).toMatch(/Put right.*Taken back, and 36\.00 booked by hand.*Olga Operator/)

  // somebody who only reads sees it all and has no button, and the page of a run says what came of it
  const readers = await browser.newContext()
  const { page: third } = await open(bench, readers, area, `runs/${runs[2]}`, 'Ada Auditor', ['auditor'])
  const told = main(third).locator('[data-rechecks-of-run]')
  await expect(told).toContainText(/Olga Operator said, .*: Put right\./)
  await told.getByRole('link', { name: 'Net in place of gross' }).click()
  await expect(openCase(third).getByRole('heading', { level: 2 })).toHaveText(/^Run 3 of 7: .*INV-3/)
  await expect(openCase(third).getByRole('button', { name: /Say|Put right|Later/ })).toHaveCount(0)
  await expect(button(third, /^(Change|End|Look|Take in)/)).toHaveCount(0)
  await link(third, 'All rechecks').click()
  await expect(title(third, 'Rechecks')).toBeFocused()
  await expect(main(third).getByRole('row').filter({ hasText: 'Net in place of gross' })).toContainText('6 of 7 looked at')
  await expectAccessible(third)
  await link(third, 'To the runs').click()
  await expect(main(third).locator('[data-open-rechecks]')).toContainText('Net in place of gross')
  await expect(link(third, 'Recheck these runs')).toHaveCount(0)
  await Promise.all([others.close(), readers.close()])
})

/** A recheck that is there already, of whoever is signed in to this browser. */
async function begun(bench: Bench, context: BrowserContext, area: string, { runs, name, why = WHY, said = [] }: { runs: string[]; name: string; why?: string; said?: Array<{ run: string; outcome: string; note?: string }> }): Promise<string> {
  const id = crypto.randomUUID()
  const send = async (path: string, data: object): Promise<void> => {
    const answer = await context.request.post(`${bench.address}/api/v1/areas/${area}/rechecks${path}`, { headers: { origin: new URL(bench.address).origin }, data })
    if (!answer.ok()) throw new Error(`${path}: ${answer.status()} ${await answer.text()}`)
  }
  await send('', { id, name, why, runs })
  for (const { run, ...what } of said) await send(`/${id}/decide`, { runs: [run], ...what })
  return id
}

test('two people open the same run from the list: each reads who is at it, and the second one what the first has said', async ({ bench, context, browser }) => {
  const area = 'drawknife'
  const runs = await runsIn(bench, area, 1)
  const { page } = await open(bench, context, area, 'runs', 'Olga Operator')
  const id = await begun(bench, context, area, { runs, name: 'One for two' })
  await page.goto(`${bench.address}/areas/${area}/runs/rechecks/${id}?run=${runs[0]}`)
  await expect(openCase(page).getByLabel('What was done')).toBeVisible()
  const others = await browser.newContext()
  const { page: second } = await open(bench, others, area, page.url(), 'Otto Operator')
  await expect(openCase(second)).toContainText('Olga Operator is looking at this run now.')
  await openCase(second).getByLabel('What was done').fill('Looked at it on the telephone')

  await settled(page)
  await button(page, 'Nothing to do').click()
  await expect(main(page).locator('[data-then]')).toContainText('Every run is looked at.')
  // the page of the second one may know it already, or hears it with the press
  await settled(second)
  const late = openCase(second).getByRole('button', { name: 'Put right', exact: false }).first()
  await late.click()
  await expect(openCase(second).getByRole('alert')).toHaveText('Olga Operator has said something else meanwhile, and that stays: Nothing to do.')
  await expect(number(second, 'fine')).toHaveText('1')
  await expect(number(second, 'repaired')).toHaveText('0')
  // who still means it says so, with what they wrote
  await button(second, 'Say something else').click()
  await expect(openCase(second).getByLabel('What was done')).toBeFocused()
  await openCase(second).getByLabel('What was done').fill('Looked at it on the telephone')
  await button(second, /^Put right/).click()
  await expect(number(second, 'repaired')).toHaveText('1')
  // another test has an operator of the same name, and then the address stands behind it
  await expect(openCase(second)).toContainText(/Otto Operator( \(\S.*?\))? said, .*: Put right\./)
  await expect(openCase(second)).toContainText('Looked at it on the telephone')
  await others.close()
})

test('in German, on a phone and at 200 %: long words, another script and code stand there as they are', async ({ bench, context }) => {
  const area = 'drawknife'
  const runs = await runsIn(bench, area, 3)
  const { page } = await open(bench, context, area, 'runs', 'Olga Operator')
  const long = `Nettobetrag ${'statt Bruttobetrag '.repeat(9)}`.trim()
  const id = await begun(bench, context, area, { runs, name: long, why: `${WHY}\nقارن المبلغ <b>دائما</b> 🙂\n${'Erstattungsbetragsprüfung'.repeat(6)}`, said: [{ run: runs[0]!, outcome: 'stays', note: `المبلغ <i>خطأ</i>\n${'x'.repeat(300)}` }] })
  await page.getByRole('combobox', { name: 'Language' }).selectOption('Deutsch')
  const pages: ReadonlyArray<readonly [name: string, path: string, there: () => Promise<void>]> = [
    ['begin', `runs/recheck?runs=${runs.join()}`, () => expect(button(page, 'Mit 3 Läufen beginnen')).toBeVisible()],
    ['list', 'runs/rechecks', () => expect(link(page, long)).toBeVisible()],
    ['page', `runs/rechecks/${id}`, () => expect(main(page).getByText('<b>دائما</b>')).toBeVisible()],
    ['case', `runs/rechecks/${id}?run=${runs[1]}`, () => expect(button(page, 'Nichts zu tun')).toBeVisible()],
    ['said', `runs/rechecks/${id}?run=${runs[0]}`, () => expect(openCase(page).getByText('<i>خطأ</i>')).toBeVisible()],
    ['run', `runs/${runs[0]}`, () => expect(main(page).locator('[data-rechecks-of-run]')).toBeVisible()],
  ]
  for (const [name, path, there] of pages) {
    await page.goto(`${bench.address}/areas/${area}/${path}`)
    await there()
    await page.waitForTimeout(500)
    for (const width of [1280, 640, 390, 320]) {
      await page.setViewportSize({ width, height: 800 })
      await fits(page)
    }
    await page.emulateMedia({ colorScheme: 'dark' })
    await expectAccessible(page)
    await page.emulateMedia({ colorScheme: 'light' })
  }
})
