/**
 * Runs, found by everything that is known of them (OBS-1, #2047): the filter in the address, three charts, the views that people keep, tags, and
 * two runs to compare. An area without the part `runs` has the list of before: `runs.e2e.ts`.
 */
import type { BrowserContext, Locator, Page } from '@playwright/test'
import { inItsPlace } from '@nexgile/ui/from-right'
import { lostInHighContrast } from '@nexgile/ui/high-contrast'
import { expectAccessible } from './support/axe.ts'
import { expect, test, type Bench } from './support/bench.ts'
import { fits } from './support/fits.ts'
import { settled } from './support/settled.ts'

const main = (page: Page): Locator => page.getByRole('main')
const chip = (page: Page, name: string): Locator => main(page).getByRole('combobox', { name, exact: true })
const rows = (page: Page): Locator => main(page).getByRole('region', { name: 'List of runs' }).getByRole('row').filter({ has: page.getByRole('checkbox') })
const chart = (page: Page, name: RegExp): Locator => main(page).getByRole('img', { name })
const asked = (page: Page): Record<string, string> => Object.fromEntries(new URL(page.url()).searchParams)
/** Opens the dialog that keeps the filter and the table as a view. */
const saveView = async (page: Page): Promise<void> => {
  await main(page).locator('summary', { hasText: 'Save as' }).click()
  await main(page).getByRole('button', { name: 'This view …' }).click()
}
const noSideways = async (page: Page): Promise<void> => {
  await fits(page)
}
/** So many runs in the last seven days, the newest one has the case `LETTER-1`. The reads got slow two days ago. */
async function filled(bench: Bench, area: string, count: number, more: object = {}): Promise<void> {
  const { releaseId } = await bench.tell('bookings', { area, looks: true, pays: true })
  await bench.tell('runsToFind', { area, count, release: releaseId, ...more })
}
async function open(bench: Bench, context: BrowserContext, area: string, roles: string[], words = '', name = 'Olga'): Promise<Page> {
  await bench.signInAs(context, name, { [area]: roles })
  const page = await context.newPage()
  await page.goto(`${bench.address}/areas/${area}/runs${words}`)
  await expect(main(page).getByRole('heading', { level: 1, name: 'Runs' })).toBeVisible()
  return page
}

test('from “slower than 5 s” over the high bar to a view that somebody else opens', async ({ bench, context, browser }) => {
  await filled(bench, 'vista', 2000)
  const page = await open(bench, context, 'vista', ['operator'])
  await expect(chip(page, 'Time')).toHaveValue('7d')
  await expect(main(page).getByText(/^1,\d{3} runs$/)).toBeVisible()
  await expectAccessible(page)
  await chip(page, 'Slower than').selectOption({ label: '5 s' })
  await expect(main(page).getByText(/^\d+ of 1,\d{3} runs$/)).toBeVisible()
  expect(asked(page)).toEqual({ last: '7d', longerThanMs: '5000' })
  // the high bar: of a day since the reads got slow
  const bars = chart(page, /^Runs with an error, /).locator('[data-bar]')
  await expect(bars).toHaveCount(7)
  await bars.nth(5).click()
  await expect(chip(page, 'State')).toHaveValue('failed,overdue')
  const { from, to } = asked(page)
  expect(from).toMatch(/^\d{4}-\d\d-\d\d$/)
  expect(to).toBe(from!)
  const link = page.url()
  await page.goBack()
  expect(asked(page)).toEqual({ last: '7d', longerThanMs: '5000' })
  await page.goForward()
  await expect(chip(page, 'State')).toHaveValue('failed,overdue')

  await saveView(page)
  const dialog = page.getByRole('dialog', { name: 'Save this view' })
  await expect(dialog.getByLabel('Name')).toBeFocused()
  await expect(dialog).toContainText('Failed or overdue · Slower than 5 s')
  await page.keyboard.press('Enter')
  await expect(dialog.getByText('Give it a name by which you find it again.')).toBeVisible()
  const name = 'slow refunds <b>Ä 🧾</b> مرحبا'
  await dialog.getByLabel('Name').fill(name)
  await expect(dialog.getByText('Give it a name by which you find it again.')).toBeHidden()
  await dialog.getByRole('checkbox', { name: /^Share it/ }).check()
  await expectAccessible(page)
  await page.keyboard.press('Enter')
  await expect(dialog).toBeHidden()
  const view = main(page).getByRole('combobox', { name: 'View' })
  await expect(view.locator('option:checked')).toHaveText(inItsPlace(name))
  const count = await rows(page).count()

  // the link, in the browser of somebody else, on another day of their work
  const other = await browser.newContext()
  const second = await open(bench, other, 'vista', ['auditor'], '', 'Rita')
  await second.goto(link)
  await expect(rows(second)).toHaveCount(count)
  await second.goto(`${bench.address}/areas/vista/runs`)
  await main(second).getByRole('combobox', { name: 'View' }).selectOption({ label: `${inItsPlace(name)} (Olga)` })
  await expect(rows(second)).toHaveCount(count)
  await expect(chip(second, 'Slower than')).toHaveValue('5000')
  // only the owner and an administrator change it
  await expect(main(second).getByRole('button', { name: 'Rename or share' })).toHaveCount(0)
  // a link with nothing but the view in it
  await second.goto(`${bench.address}/areas/vista/runs?view=${asked(second).view}`)
  await expect(chip(second, 'State')).toHaveValue('failed,overdue')
  await other.close()
})

test('each count and each number is of the runs that the person may see, also behind a shared view', async ({ bench, context, browser }) => {
  await bench.asWritten('ridge')
  const { id: lea } = await bench.signInAs(context, 'Lea', { ridge: ['finance-lead'] })
  await filled(bench, 'ridge', 40, { person: lea })
  const page = await context.newPage()
  await page.goto(`${bench.address}/areas/ridge/runs?time=all`)
  await expect(main(page).getByText('8 runs', { exact: true })).toBeVisible()
  await expect(rows(page)).toHaveCount(8)
  await expect(chart(page, /^Runs with an error, .*: 0 runs/)).toBeVisible()

  const boss = await browser.newContext()
  const all = await open(bench, boss, 'ridge', ['operator'], '?time=all')
  await expect(main(all).getByText('40 runs', { exact: true })).toBeVisible()
  await expect(chart(all, /^Runs with an error, .*: 1 run, /)).toBeVisible()
  await saveView(all)
  await all.getByRole('dialog').getByLabel('Name').fill('Everything')
  await all.getByRole('dialog').getByRole('checkbox', { name: /^Share it/ }).check()
  await all.keyboard.press('Enter')
  await expect(all.getByRole('dialog')).toBeHidden()
  const link = all.url()
  await boss.close()

  await page.goto(link)
  await expect(main(page).getByRole('combobox', { name: 'View' }).locator('option:checked')).toHaveText('Everything (Olga)')
  await expect(main(page).getByText('8 runs', { exact: true })).toBeVisible()
  // somebody who has started none of them
  const third = await browser.newContext()
  const none = await open(bench, third, 'ridge', ['finance-lead'], '?time=all', 'Ben')
  await expect(main(none).getByText('No run works in your name yet.')).toBeVisible()
  await none.goto(link)
  await expect(rows(none)).toHaveCount(0)
  await expect(main(none).getByText('LETTER-')).toHaveCount(0)
  await third.close()
})

test('by what stands in the record: Studio leads here from a proof, and an area that cannot find runs so says it', async ({ bench, context }) => {
  await bench.asWritten('finance')
  await filled(bench, 'vista', 2000)
  const caseKey = `FOUND-${Date.now()}`
  const { id } = await bench.tell('run', { area: 'vista', caseKey, events: [
    { type: 'run.started', v: 1, workflow: 'refund', startedBy: { kind: 'schedule', id: 'daily' }, input: {} },
    { type: 'content.checked', v: 2, step: null, requestKey: null, place: 'input', verdict: 'pass', found: [{ kind: 'email', rule: 'hide', count: 1, paths: ['letter'] }], marks: [], gaps: [], raisesApproval: false },
    { type: 'run.finished', v: 1, result: 'done', output: {}, problem: null, costUsd: '0' },
  ] })
  const page = await open(bench, context, 'vista', ['auditor'], '?proof=texts')
  await expect(chip(page, 'In its record')).toHaveValue('texts')
  await expect(chip(page, 'Time')).toHaveValue('')
  await expect(rows(page).filter({ hasText: caseKey })).toHaveCount(1)
  await expectAccessible(page)
  await rows(page).filter({ hasText: caseKey }).getByRole('link').first().click()
  await expect(page).toHaveURL(`${bench.address}/areas/vista/runs/${id}`)
  await expect(main(page)).toContainText('The check of the content hid 1 email address.')
  await page.goBack()
  await chip(page, 'In its record').selectOption({ label: 'A stop' })
  await expect.poll(() => asked(page)).toEqual({ proof: 'stops' })
  await expect(main(page).getByText('No run fits', { exact: true })).toBeVisible()
  await page.getByLabel('Language').selectOption('de')
  await expect(chip(page, 'Im Protokoll').locator('option:checked')).toHaveText('Ein Stopp')

  await bench.signInAs(context, 'Olga', { finance: ['auditor'] })
  await page.goto(`${bench.address}/areas/finance/runs?proof=texts`)
  await expect(main(page)).toContainText('Dieser Bereich kann das nicht, deshalb stehen hier alle Läufe.')
  await expectAccessible(page)
})

test('two people change a view at the same moment: the second one is told, and the view stays as the first one made it', async ({ bench, context }) => {
  const page = await open(bench, context, 'plain', ['operator'], '?state=done')
  await saveView(page)
  await page.getByRole('dialog').getByLabel('Name').fill('Mine and yours')
  await page.keyboard.press('Enter')
  await expect(page.getByRole('dialog')).toBeHidden()
  const other = await context.newPage()
  await other.goto(page.url())
  const rename = async (one: Page, name: string): Promise<void> => {
    await main(one).getByRole('button', { name: 'Rename or share' }).click()
    await one.getByRole('dialog').getByLabel('Name').fill(name)
  }
  await settled(other)
  await rename(page, 'Of the first')
  await rename(other, 'Of the second')
  await page.keyboard.press('Enter')
  await expect(page.getByRole('dialog')).toBeHidden()
  await other.keyboard.press('Enter')
  await expect(other.getByRole('dialog').getByText(/^Somebody has changed this view since you opened it\./)).toBeVisible()
  await expect(other.getByRole('dialog').getByLabel('Name')).toHaveValue('Of the second')
  await other.keyboard.press('Escape')
  await expect(main(other).getByRole('combobox', { name: 'View' }).locator('option:checked')).toHaveText('Of the first')
  // the filter is another one now, and goes into the same view
  await chip(page, 'State').selectOption({ label: 'Failed' })
  await expect(main(page).getByRole('combobox', { name: 'View' }).locator('option:checked')).toHaveText('Of the first – changed')
  await saveView(page)
  await page.getByRole('radio', { name: 'Change the view “Of the first”' }).check()
  await page.getByRole('dialog').getByRole('button', { name: 'Save' }).click()
  await expect(main(page).getByRole('combobox', { name: 'View' }).locator('option:checked')).toHaveText('Of the first')
  await main(page).getByRole('button', { name: 'Delete view' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Delete it' }).click()
  await expect(main(page).getByRole('combobox', { name: 'View' }).locator('option').filter({ hasText: 'Of the first' })).toHaveCount(0)
  // the filter stays
  await expect(chip(page, 'State')).toHaveValue('failed')
})

test('the whole way with the keyboard: a filter, another one, other days, two runs to compare', async ({ bench, context }) => {
  await filled(bench, 'vista', 2000)
  const page = await open(bench, context, 'vista', ['operator'])
  await expect(rows(page).first()).toBeVisible()
  await chip(page, 'State').focus()
  await page.keyboard.type('Fail')
  await expect(chip(page, 'State')).not.toHaveValue('')
  await main(page).getByRole('button', { name: 'Filter', exact: true }).press('Enter')
  await page.keyboard.press('Tab')
  await expect(page.locator(':focus')).toHaveText('Tokens')
  await page.keyboard.press('Escape')
  await expect(main(page).getByRole('button', { name: 'Filter', exact: true })).toBeFocused()
  // near the lower edge of a low window the list opens upwards, and every choice of it can be seen there
  const size = page.viewportSize()!
  await page.setViewportSize({ width: 1093, height: 500 })
  const filter = main(page).getByRole('button', { name: 'Filter', exact: true })
  await filter.evaluate((one) => scrollBy({ top: one.getBoundingClientRect().bottom - innerHeight + 40, behavior: 'instant' }))
  await page.keyboard.press('Enter')
  const [list, button] = await Promise.all([main(page).getByRole('group', { name: 'Which runs' }).getByRole('list').filter({ has: page.getByRole('button', { name: 'Tokens' }) }).boundingBox(), filter.boundingBox()])
  expect(list!.y).toBeGreaterThan(0)
  expect(list!.y + list!.height).toBeLessThan(button!.y)
  await page.keyboard.press('Escape')
  await page.setViewportSize(size)
  await page.keyboard.press('Enter')
  await main(page).getByRole('group', { name: 'Which runs' }).getByRole('button', { name: 'Workflow' }).press('Enter')
  await expect(chip(page, 'Workflow')).toBeFocused()
  await chip(page, 'Workflow').selectOption({ label: 'Pay once' })
  await expect.poll(() => asked(page).workflow).toBe('pay')
  await main(page).getByRole('button', { name: 'Clear the filter' }).press('Enter')
  await expect(chip(page, 'Time')).toBeFocused()
  await expect.poll(() => asked(page)).toEqual({})

  await chip(page, 'Time').selectOption({ label: 'Other days …' })
  await expect(page.getByLabel('First day')).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(chip(page, 'Time')).toBeFocused()
  await chip(page, 'Time').selectOption({ label: 'Other days …' })
  await page.getByLabel('First day').fill('2026-12-24')
  await page.getByLabel('Last day').fill('2026-12-01')
  await page.keyboard.press('Enter')
  await expect(main(page).getByText('24 Dec 2026 is after 1 Dec 2026.')).toBeVisible()
  await page.getByLabel('Last day').fill('2027-12-01')
  await page.keyboard.press('Enter')
  await expect.poll(() => asked(page)).toEqual({ from: '2026-12-24', to: '2027-12-01' })
  await chip(page, 'Slower than').selectOption({ label: 'Another time …' })
  await page.getByLabel('Slower than, in seconds').fill('abc')
  await page.keyboard.press('Enter')
  await expect(main(page).getByText(/^Write a number, such as /)).toBeVisible()
  // fifteen hundred to one person, and one and a half to another
  await page.getByLabel('Slower than, in seconds').fill('1,500')
  await page.keyboard.press('Enter')
  await expect(main(page).getByText('This can be read in two ways.')).toBeVisible()
  await expect(page.getByLabel('Slower than, in seconds')).toBeFocused()
  await page.getByLabel('Slower than, in seconds').fill('1.5')
  await page.keyboard.press('Enter')
  await expect.poll(() => asked(page).longerThanMs).toBe('1500')

  // "found by what stands in the record" above leaves a run of another workflow here, and it is the newest
  await page.goto(`${bench.address}/areas/vista/runs?workflow=pay`)
  await rows(page).nth(0).getByRole('checkbox').press('Space')
  await expect(main(page).getByText('Choose a second one to compare them.')).toBeVisible()
  await rows(page).nth(1).getByRole('checkbox').press('Space')
  await main(page).getByRole('link', { name: 'Compare the two' }).press('Enter')
  await expect(main(page).getByRole('heading', { level: 1, name: /^LETTER-\d+ beside LETTER-\d+$/ })).toBeVisible()
  await expect(main(page).getByRole('region', { name: 'What is different' }).getByRole('columnheader', { name: /^LETTER-/ })).toHaveCount(2)
  await expectAccessible(page)
})

test('a tag is found again, and nobody who has only a role of the package sees it', async ({ bench, context, browser }) => {
  await filled(bench, 'knoll', 3)
  const page = await open(bench, context, 'knoll', ['operator'])
  await rows(page).nth(1).getByRole('link', { name: 'LETTER-2' }).click()
  await settled(page)
  const tag = `Müller & Söhne 🧾 <b>${test.info().workerIndex}</b>`
  await main(page).getByRole('textbox', { name: 'New tag' }).fill(tag)
  await page.keyboard.press('Enter')
  const own = main(page).getByRole('listitem').filter({ hasText: tag })
  await expect(own).toBeVisible()
  await expect(main(page).getByRole('textbox', { name: 'New tag' })).toHaveValue('')
  await expectAccessible(page)
  // the button beside the field is no narrower than its word, on the narrowest phone too
  const { width, height } = page.viewportSize()!
  const language = page.getByRole('banner').getByRole('combobox')
  await language.selectOption('Deutsch')
  await page.setViewportSize({ width: 320, height })
  await expect(main(page).getByRole('button', { name: 'Hinzufügen' })).toBeVisible()
  await fits(page)
  await page.setViewportSize({ width, height })
  await language.selectOption('English')
  await page.goto(`${bench.address}/areas/knoll/runs?tag=${encodeURIComponent(tag)}`)
  await expect(rows(page)).toHaveCount(1)
  await expect(rows(page).first()).toContainText(tag)
  await expect(chip(page, 'Tag').locator('option:checked')).toHaveText(tag)
  const other = await browser.newContext()
  await bench.signInAs(other, 'Pia', { knoll: ['finance-lead'] })
  const answer = await other.request.get(`${bench.address}/api/v1/areas/knoll/runs/found-knoll-2`)
  expect(await answer.text()).not.toContain('Söhne')
  const put = await other.request.post(`${bench.address}/api/v1/areas/knoll/runs/found-knoll-2/tags`, { headers: { origin: new URL(bench.address).origin }, data: { add: ['x'] } })
  expect([403, 404]).toContain(put.status())
  await other.close()
  await rows(page).first().getByRole('link', { name: 'LETTER-2' }).click()
  await settled(page)
  await main(page).getByRole('button', { name: `Take the tag “${tag}” off` }).click()
  await expect(own).toHaveCount(0)
})

test('an area without a run says so, one with older runs that are not counted yet says from when the numbers are right', async ({ bench, context }) => {
  const page = await open(bench, context, 'crest', ['operator'])
  await expect(main(page).getByText('There is no run in this area yet.')).toBeVisible()
  await expect(main(page).getByRole('link', { name: 'See what starts here' })).toBeVisible()
  await expect(main(page).getByRole('img')).toHaveCount(0)
  await expectAccessible(page)
  // as after an update, while the Runtime still adds up what was there before
  await page.route('**/runs/numbers**', async (route) => {
    const answer = await route.fetch()
    await route.fulfill({ response: answer, json: { ...(await answer.json()), hasRuns: true, isComplete: false, completeFrom: '2026-12-20T03:00:00.000Z' } })
  })
  await expect(main(page).getByText('These numbers are complete for runs since 20 Dec 2026, 12:00')).toBeVisible()
  await expectAccessible(page)
  await page.unroute('**/runs/numbers**')
  await expect(main(page).getByText(/^These numbers are complete/)).toBeHidden()
})

test('the numbers fail, and the list stands there all the same. They come by themselves as soon as they can', async ({ bench, context }) => {
  await filled(bench, 'knoll', 3)
  await bench.signInAs(context, 'Olga', { knoll: ['operator'] })
  const page = await context.newPage()
  await page.route('**/runs/numbers**', (route) => route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: { code: 'internal', message: 'x', requestId: 'r-1' } }) }))
  await page.goto(`${bench.address}/areas/knoll/runs`)
  await expect(rows(page)).toHaveCount(3)
  await expect(main(page).getByRole('alert').getByText('Something went wrong in the Runtime.')).toBeVisible()
  await expectAccessible(page)
  await page.unroute('**/runs/numbers**')
  await expect(main(page).getByRole('img')).toHaveCount(3)
})

test('a thousand runs stand there within a second, light and dark, wide and on a phone, in both languages', { tag: '@speed' }, async ({ bench, context, browserName }) => {
  await filled(bench, 'summit', 1000)
  const page = await open(bench, context, 'summit', ['administrator', 'operator'])
  const took: number[] = []
  for (let time = 0; time < 5; time += 1) {
    await page.reload({ waitUntil: 'commit' })
    await expect(rows(page).first()).toBeVisible()
    await expect(main(page).getByRole('img')).toHaveCount(3)
    took.push(await page.evaluate(() => performance.now()))
  }
  test.info().annotations.push({ type: 'opened in ms', description: took.map(Math.round).join(', ') })
  expect(Math.min(...took)).toBeLessThan(1000)
  const numbers = main(page).getByRole('table').filter({ hasNot: page.getByRole('checkbox') })
  for (const button of ['The numbers as a table', 'Numbers by tool and by model']) {
    await main(page).getByRole('button', { name: button }).click()
    await expect(numbers).toHaveCount(1)
    for (const colorScheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme })
      await expectAccessible(page)
    }
  }
  // the numbers of a tool lead to its runs
  await numbers.getByRole('link', { name: 'Book the refund' }).or(numbers.getByRole('link', { name: /refund/i })).first().click()
  await expect.poll(() => asked(page).tool).toBe('book-refund')
  await page.getByRole('combobox', { name: 'Language' }).selectOption('Deutsch')
  await expect(main(page).getByRole('heading', { level: 1, name: 'Läufe' })).toBeVisible()
  await expect(main(page).getByText(/^\d+ von \d+ Läufen$/)).toBeVisible()
  // 640: as a window of 1280 at a zoom of 200 %
  for (const width of [1440, 1280, 640, 390, 320]) {
    await page.setViewportSize({ width, height: 800 })
    await noSideways(page)
  }
  await expectAccessible(page)
  // the three lines of the first chart are there with a contrast theme of the system too
  if (browserName !== 'webkit') {
    for (const colorScheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme })
      expect(await lostInHighContrast(page, { stops: 0 })).toEqual([])
    }
  }
})

test('an area without the part has the list of before, and none of the new addresses', async ({ bench, context }) => {
  await bench.asWritten('finance')
  await bench.signInAs(context, 'Olga', { finance: ['operator'] })
  const page = await context.newPage()
  await page.goto(`${bench.address}/areas/finance/runs?state=done&ended=168`)
  await expect(main(page).getByRole('button', { name: 'Find' })).toBeVisible()
  await expect(main(page).getByText('Save as')).toHaveCount(0)
  await expect(main(page).getByRole('img')).toHaveCount(0)
  await expect(main(page).getByRole('combobox', { name: 'State' })).toHaveValue('done')
  for (const path of ['runs/numbers', 'runs/uses', 'runs/choices', 'run-views']) expect((await context.request.get(`${bench.address}/api/v1/areas/finance/${path}`)).status()).toBe(404)
  await page.goto(`${bench.address}/areas/finance/runs/compare/a/b`)
  await expect(main(page).getByRole('region', { name: 'What is different' })).toHaveCount(0)
  await expect(main(page).getByText('Two runs side by side')).toHaveCount(0)
})

test('every answer takes longer than the time between two questions, and the page is there all the same', async ({ bench, context }) => {
  await filled(bench, 'knoll', 3)
  await bench.signInAs(context, 'Olga', { knoll: ['operator'] })
  const page = await context.newPage()
  for (const what of ['runs/rows?', 'runs/numbers?'] as const) {
    await page.route((url) => url.href.includes(`/areas/knoll/${what}`), async (route) => {
      await new Promise((done) => setTimeout(done, 5_500))
      await route.continue().catch(() => {})
    })
  }
  await page.goto(`${bench.address}/areas/knoll/runs`)
  await expect(main(page).getByText('Loading…')).toHaveCount(2)
  await expect(rows(page)).toHaveCount(3, { timeout: 9_000 })
  await expect(main(page).getByRole('img')).toHaveCount(3)
})

test('a number that another system shows: what was done under it stands above the list, and goes with the search', async ({ bench, context }) => {
  // a person said that it had not happened, and then the system showed it: whoever stands before it over there has to read that here
  const known = `RF-${Date.now()}-${test.info().workerIndex}`
  const { id } = await bench.tell('unknown', { area: 'plain', caseKey: 'LETTER-RF', loud: true, output: { refund: { id: known, amount: '800.00' } } })
  const page = await open(bench, context, 'plain', ['operator'])
  const found = main(page).getByRole('region', { name: `Done in other systems under “${known.toLowerCase()}”` })
  await expect(found).toHaveCount(0)
  await main(page).getByRole('searchbox', { name: 'Case or a number' }).fill(known.toLowerCase())
  await page.keyboard.press('Enter')
  await expect(found.getByRole('listitem')).toHaveCount(1)
  await expect(found).toContainText(/book-refund · Counted as not done, and it happened after all.*Nobody had to approve it.*Run: LETTER-RF/)
  await expect(rows(page)).toHaveCount(1)
  await expect(found.getByRole('link', { name: 'What was sent and answered' })).toHaveAttribute('href', new RegExp(`/actions/${id}$`))
  await expectAccessible(page)
  await noSideways(page)
  // the sum beside it is nothing that one order has: no run has it as its number
  await main(page).getByRole('searchbox', { name: 'Case or a number' }).fill('800.00')
  await page.keyboard.press('Enter')
  await expect(main(page).getByText('No run fits')).toBeVisible()
  await expect(main(page).getByRole('region', { name: /^Done in other systems/ })).toHaveCount(0)
})
