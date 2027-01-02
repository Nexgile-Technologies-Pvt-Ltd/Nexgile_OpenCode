/**
 * The table of the runs (SEE-2, #2195): the filters with several values and "all but", rows by conversation that open in their place, the columns that a person
 * chooses, one run beside the list, and the list as a file. The runs of these tests are made up by `runsToFind` of the bench: conversations of 40 and of three
 * runs, and some runs that did not tell their tokens.
 */
import type { BrowserContext, Locator, Page } from '@playwright/test'
import { lostInHighContrast } from '@nexgile/ui/high-contrast'
import { readFile } from 'node:fs/promises'
import { expectAccessible } from './support/axe.ts'
import { expect, test, type Bench } from './support/bench.ts'
import { fits } from './support/fits.ts'

const main = (page: Page): Locator => page.getByRole('main')
const list = (page: Page): Locator => main(page).getByRole('region', { name: /^(List of runs|Liste der Läufe)$/ })
const rows = (page: Page): Locator => list(page).locator('[data-row]')
const chip = (page: Page, name: string): Locator => main(page).getByRole('combobox', { name, exact: true })
const heads = (page: Page): Locator => list(page).getByRole('columnheader')
/** The names of the columns, without the sign of the order. */
const columns = async (page: Page): Promise<string[]> => (await heads(page).allTextContents()).map((name) => name.replace(/ [▲▼]$/, ''))
const asked = (page: Page): Record<string, string> => Object.fromEntries(new URL(page.url()).searchParams)
const plain = (text: string): string => text.replaceAll('\u00A0', ' ')
/** What stands in one column, from the top to the bottom. */
async function column(page: Page, name: string): Promise<string[]> {
  const at = (await columns(page)).indexOf(name)
  expect(at).toBeGreaterThan(-1)
  return (await rows(page).evaluateAll((all, index) => all.map((row) => row.children[index]!.textContent ?? ''), at)).map(plain)
}
const beside = (page: Page): Locator => page.locator('[data-run-beside]')
const count = (page: Page): Locator => main(page).getByText(/^[\d,]+ (of [\d,]+ )?runs?$/)
/** A view is kept in a dialog, and a file is made on the page itself. */
const saveAs = async (page: Page, name: RegExp): Promise<Locator> => {
  await main(page).locator('summary', { hasText: 'Save as' }).click()
  await main(page).getByRole('button', { name }).click()
  return name.source.startsWith('^File') ? main(page).getByRole('region', { name: /^Save the list for/ }) : page.getByRole('dialog')
}

async function filled(bench: Bench, area: string, count: number, more: object = {}): Promise<void> {
  const { releaseId } = await bench.tell('bookings', { area, looks: true, pays: true })
  await bench.tell('runsToFind', { area, count, release: releaseId, isRich: true, ...more })
}
async function open(bench: Bench, context: BrowserContext, area: string, words = '', { roles = ['operator'], name = 'Olga' }: { roles?: string[]; name?: string } = {}): Promise<Page> {
  await bench.signInAs(context, name, { [area]: roles })
  const page = await context.newPage()
  await page.goto(`${bench.address}/areas/${area}/runs${words}`)
  await expect(rows(page).first()).toBeVisible()
  return page
}
const origin = (page: Page): { origin: string } => ({ origin: new URL(page.url()).origin })

test('the dearest conversations of the week: opened in their place, with columns of one’s own, as a view for a colleague and as a file for a German spreadsheet', async ({ bench, context, browser }) => {
  await filled(bench, 'scullery', 400, { talks: 12 })
  const page = await open(bench, context, 'scullery', '?show=list')
  await main(page).getByRole('link', { name: 'By conversation' }).click()
  await expect(rows(page)).toHaveCount(12)
  await expect(list(page).getByText(/^\d+ runs that were found belong to no conversation/)).toBeVisible()
  await heads(page).getByRole('button', { name: 'Cost' }).click()
  await expect(heads(page).filter({ hasText: 'Cost' })).toHaveAttribute('aria-sort', 'descending')
  expect(asked(page)).toMatchObject({ rows: 'conversation', sort: 'cost' })
  // the rows of before stay there until those in the new order come
  await expect(list(page).locator('[aria-busy]')).toHaveCount(0)
  await expect(rows(page).first()).toContainText('40')
  const costs = (await column(page, 'Cost')).map((cost) => Number(cost.replace('USD ', '')))
  expect(costs).toEqual(costs.toSorted((a, b) => b - a))
  // what a run did not tell is no nothing
  expect((await column(page, 'Tokens'))[0]).toMatch(/^at least [\d,]+$/)
  await rows(page).first().getByRole('button', { name: /^Show 40 runs of / }).press('Enter')
  await expect(rows(page)).toHaveCount(52)
  // the sum is that of its runs
  const own = (await column(page, 'Cost')).slice(1, 41).map((cost) => Number(cost.replace('USD ', '')))
  expect(own.reduce((sum, one) => sum + one, 0)).toBeCloseTo(costs[0]!, 1)
  await expectAccessible(page)

  await main(page).getByRole('button', { name: /^Columns \d+ of 3\d$/ }).click()
  const dialog = page.getByRole('dialog', { name: 'Columns of the table' })
  // it calls them what the table calls them
  await expect(dialog.getByRole('checkbox', { name: 'Last message' })).toBeChecked()
  await expect(dialog.getByRole('checkbox', { name: 'Newest run' })).toHaveCount(0)
  await dialog.getByRole('checkbox', { name: 'Score' }).uncheck()
  await dialog.getByRole('checkbox', { name: 'Marks of people' }).check()
  await dialog.getByRole('button', { name: 'Move Cost to the left' }).click()
  await expectAccessible(page)
  await dialog.getByRole('button', { name: 'Use these' }).click()
  await expect(dialog).toBeHidden()
  await expect.poll(() => columns(page)).toEqual(['Name', 'Last message', 'Runs', 'Tokens', 'Cost', 'First word', 'Marks of people'])

  // the row stands for 40 runs, and the panel for one of them
  await rows(page).first().locator('[data-look]').click()
  await expect(beside(page)).toContainText('This is the newest run of the row. The row adds up 40 runs.')
  await beside(page).getByRole('button', { name: 'Close' }).click()
  await expect(beside(page)).toBeHidden()

  const view = await saveAs(page, /^This view/)
  await view.getByLabel('Name').fill('My view: slow refunds')
  await view.getByRole('checkbox', { name: /^Share it/ }).check()
  await view.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(view).toBeHidden()
  await expect(main(page).getByRole('combobox', { name: 'View' }).locator('option:checked')).toHaveText('My view: slow refunds')

  // a colleague with a German browser
  const other = await browser.newContext({ locale: 'de-DE' })
  const german = await open(bench, other, 'scullery', '?show=list', { roles: ['auditor'], name: 'Rita' })
  await main(german).getByRole('combobox', { name: 'Ansicht' }).selectOption({ label: 'My view: slow refunds (Olga)' })
  await expect.poll(() => columns(german)).toEqual(['Name', 'Letzte Nachricht', 'Läufe', 'Tokens', 'Kosten', 'Erstes Wort', 'Bewertungen'])
  await expect(rows(german)).toHaveCount(12)
  await main(german).locator('summary', { hasText: 'Speichern als' }).click()
  const saved = german.waitForEvent('download')
  await main(german).getByRole('button', { name: /^Datei für eine Tabelle/ }).click()
  await german.getByRole('button', { name: 'Datei speichern' }).click()
  const file = await saved
  expect(file.suggestedFilename()).toMatch(/^conversations-[\w-]+-\d{4}-\d\d-\d\d-\d{4}\.csv$/)
  const text = await readFile(await file.path(), 'utf8')
  expect(text.charCodeAt(0)).toBe(0xfe_ff)
  const lines = text.slice(1).trimEnd().split('\r\n')
  expect(lines).toHaveLength(13)
  expect(lines[0]!.split(';').length).toBeGreaterThanOrEqual(7)
  // a German spreadsheet reads 1,8 as a number
  expect(lines[1]).toMatch(/;\d+,\d+/)
  await expect(german.getByRole('region', { name: 'Liste für eine Tabelle speichern' })).toContainText(/12 Zeilen, .*, bis /)
  await expectAccessible(german)
  await other.close()
})

test('columns are moved and made wider with the mouse and with the keys, and are there in another browser', async ({ bench, context, browser }) => {
  await filled(bench, 'larder', 60, { talks: 3 })
  const page = await open(bench, context, 'larder', '?show=list&time=all', { roles: ['administrator'], name: 'Adam' })
  const before = await columns(page)
  const wide = async (name: string): Promise<number> => (await heads(page).filter({ hasText: name }).boundingBox())!.width
  const edge = main(page).getByRole('separator', { name: 'Width of the column “Agent”' })
  // a screen reader says the head of a column and of a row with each cell: only its own words, without the edge and the buttons beside it
  await expect(heads(page).first()).toHaveAccessibleName('Name')
  await expect(heads(page).nth(1)).toHaveAccessibleName('Agent')
  const firstHead = rows(page).first().getByRole('rowheader')
  await expect(firstHead).toHaveAccessibleName(plain((await firstHead.getByRole('link').textContent())!))
  const first = await wide('Agent')
  await edge.focus()
  await page.keyboard.press('ArrowRight')
  await page.keyboard.press('ArrowRight')
  await expect.poll(() => wide('Agent')).toBeCloseTo(first + 32, -1)
  const box = (await edge.boundingBox())!
  await page.mouse.move(box.x + box.width / 2, box.y + 10)
  await page.mouse.down()
  await page.mouse.move(box.x + box.width / 2 + 60, box.y + 10, { steps: 4 })
  await page.mouse.up()
  await expect.poll(() => wide('Agent')).toBeCloseTo(first + 92, -1)
  // a press on the edge is no press on the name beside it
  expect(asked(page).sort).toBeUndefined()
  // whoever lets go in the moment after the last move loses nothing of it
  const now = (await edge.boundingBox())!
  const x = now.x + now.width / 2
  await page.mouse.move(x, now.y + 10)
  await page.mouse.down()
  await edge.evaluate((one, clientX) => ['pointermove', 'pointerup'].forEach((kind) => one.dispatchEvent(new PointerEvent(kind, { bubbles: true, clientX }))), x - 40)
  await page.mouse.up()
  await expect.poll(() => wide('Agent')).toBeCloseTo(first + 52, -1)

  await main(page).getByRole('button', { name: /^Columns / }).click()
  const dialog = page.getByRole('dialog', { name: 'Columns of the table' })
  const handle = (name: string): Locator => dialog.locator('[data-handle]').filter({ visible: true }).and(dialog.getByRole('button', { name: new RegExp(`^${name}, place `) }))
  await handle('State').focus()
  await page.keyboard.press('Home')
  await expect(handle('State')).toBeFocused()
  await expect(handle('State')).toHaveAccessibleName(`State, place 1 of ${before.length}`)
  await page.keyboard.press('ArrowDown')
  // with the mouse to the end
  const from = (await handle('Version').boundingBox())!
  const to = (await handle(before.includes('Tools') ? 'Tools' : 'Cost').boundingBox())!
  await page.mouse.move(from.x + 5, from.y + from.height / 2)
  await page.mouse.down()
  await page.mouse.move(to.x + 5, to.y + to.height, { steps: 6 })
  await page.mouse.up()
  await dialog.getByRole('button', { name: 'Use these' }).click()
  await expect(dialog).toBeHidden()
  const after = await columns(page)
  expect(after[1]).toBe('State')
  expect(after.toSorted()).toEqual(before.toSorted())
  expect(after.indexOf('Version')).toBeGreaterThan(before.indexOf('Version'))

  // and for whoever can press, and not pull (WCAG 2.5.7): the width is chosen from a list too
  await main(page).getByRole('button', { name: /^Columns / }).click()
  const widths = dialog.getByRole('combobox', { name: 'Width of the column “Agent”' })
  await expect(widths.locator('option:checked')).toHaveText('As pulled')
  await expect(dialog.getByRole('combobox', { name: 'Width of the column “State”' }).locator('option:checked')).toHaveText('Usual width')
  await widths.selectOption({ label: 'Very wide' })
  await expectAccessible(page)
  await dialog.getByRole('button', { name: 'Use these' }).click()
  await expect(dialog).toBeHidden()
  await expect.poll(() => wide('Agent')).toBeCloseTo(520, -1)
  expect(await columns(page)).toEqual(after)
  await main(page).getByRole('button', { name: /^Columns / }).click()
  await expect(widths.locator('option')).toHaveText(['Usual width', 'Narrow', 'Medium', 'Wide', 'Very wide'])
  await widths.selectOption({ label: 'Narrow' })
  await dialog.getByRole('button', { name: 'Use these' }).click()
  await expect.poll(() => wide('Agent')).toBeCloseTo(96, -1)

  // the same person in another browser, whose table by conversation is as usual
  const second = await browser.newContext({ storageState: await context.storageState() })
  const there = await second.newPage()
  await there.goto(`${bench.address}/areas/larder/runs?show=list&time=all`)
  await expect.poll(() => columns(there)).toEqual(after)
  await main(there).getByRole('button', { name: /^Columns / }).click()
  await there.getByRole('button', { name: 'Take the usual ones again' }).click()
  await there.getByRole('button', { name: 'Use these' }).click()
  await expect.poll(() => columns(there)).toEqual(before)
  await second.close()
  // here they come with the next look at them, and with the page
  await page.reload()
  await expect.poll(() => columns(page)).toEqual(before)
})

test('one run stands beside the list, the arrow keys go through the others, and Escape goes back into its row', async ({ bench, context }) => {
  await filled(bench, 'turnstile', 30, { talks: 1 })
  const { id } = await bench.tell('run', { area: 'turnstile', caseKey: 'QUOTE-1', events: [
    { type: 'run.started', v: 1, workflow: 'look', startedBy: { kind: 'event', id: 'mail' }, input: { message: 'I was charged <b>twice</b> for May. 🧾', invoice: 'INV-1' } },
    { type: 'run.finished', v: 1, result: 'done', output: { refund: 48.9 }, problem: null, costUsd: '0.01' },
  ] })
  const page = await open(bench, context, 'turnstile', '?show=list')
  await page.setViewportSize({ width: 1440, height: 900 })
  const look = rows(page).first().getByRole('button', { name: 'Show QUOTE-1 beside the list' })
  await look.press('Enter')
  await expect(beside(page).getByRole('heading', { level: 2 })).toHaveText('One run: QUOTE-1')
  await expect(beside(page)).toContainText('I was charged <b>twice</b> for May. 🧾')
  await expect(beside(page)).toContainText('48.9')
  await expect(beside(page)).not.toContainText('The row adds up')
  await expect(look).toBeFocused()
  await expect(look).toHaveAttribute('aria-expanded', 'true')
  expect(asked(page).open).toBe(id)
  await expectAccessible(page)
  await page.keyboard.press('ArrowDown')
  await expect(beside(page).getByRole('heading', { level: 2 })).toHaveText(/^One run: LETTER-/)
  await expect(rows(page).nth(1).locator('[data-look]')).toBeFocused()
  await beside(page).getByRole('button', { name: 'The run below' }).click()
  await expect(rows(page).nth(2)).toHaveClass(/accent-tint/)
  await page.keyboard.press('ArrowUp')
  await page.keyboard.press('ArrowUp')
  await expect(beside(page).getByRole('heading', { level: 2 })).toHaveText('One run: QUOTE-1')
  await expect(beside(page).getByRole('button', { name: 'The run above' })).toHaveAttribute('aria-disabled', 'true')
  // "back" leaves the panel, and does not go through each run that was looked at
  await page.goBack()
  await expect(beside(page)).toBeHidden()
  await page.goForward()
  await expect(beside(page).getByRole('heading', { level: 2 })).toHaveText('One run: QUOTE-1')
  await page.keyboard.press('Escape')
  await expect(beside(page)).toBeHidden()
  await expect(look).toBeFocused()

  // a link with it opens it, and on a phone it lies over the page
  await page.setViewportSize({ width: 390, height: 800 })
  await page.goto(`${bench.address}/areas/turnstile/runs?show=list&open=${id}`)
  await expect(page.getByRole('dialog', { name: 'One run: QUOTE-1' })).toBeVisible()
  await fits(page)
  await expectAccessible(page)
  await beside(page).getByRole('button', { name: 'The run below' }).click()
  await expect(beside(page).getByRole('heading', { level: 2 })).toHaveText(/^One run: LETTER-/)
  await page.keyboard.press('Escape')
  await expect(beside(page)).toBeHidden()
  await expect(rows(page).nth(1).locator('[data-look]')).toBeFocused()
  await look.click()
  await beside(page).getByRole('link', { name: 'Open it' }).click()
  await expect(page).toHaveURL(`${bench.address}/areas/turnstile/runs/${id}`)
})

test('an answer in a conversation is called by what its person said, which nobody else reads, and they hear that once', async ({ bench, context, browser }) => {
  await bench.tell('helpDesk', { area: 'snug' })
  await bench.signInAs(context, 'Mia', { snug: ['employee', 'builder'] })
  const words = 'Two lamps <b>flicker</b> 🧾'
  const page = await context.newPage()
  await page.goto(`${bench.address}/areas/snug/runs?show=list&rows=conversation`)
  await expect(list(page)).toBeVisible()
  const said = await context.request.post(`${bench.address}/api/v1/areas/snug/conversations`, { headers: { ...origin(page), 'idempotency-key': crypto.randomUUID() }, data: { package: 'helpdesk', agent: 'refunds', text: words } })
  expect(said.status(), await said.text()).toBe(201)
  const look = (of: Page): Locator => rows(of).first().locator('[data-look]')
  await expect(rows(page)).toHaveCount(1)
  await expect(rows(page).first()).toContainText(words)
  await look(page).click()
  await expect(beside(page).getByRole('heading', { name: 'Conversation', exact: true })).toBeVisible()
  await expect(beside(page)).toContainText(words)
  // the numbers of its messages say nothing to a person
  await expect(beside(page)).not.toContainText(/\bsaid\b|\bturn\b/)
  await expectAccessible(page)

  const other = await browser.newContext()
  const second = await open(bench, other, 'snug', '?show=list&rows=conversation')
  await expect(rows(second).first()).not.toContainText('lamps')
  await look(second).click()
  await expect(beside(second)).toContainText('State')
  await expect(beside(second).getByText(/^Hidden from you/)).toHaveCount(1)
  await expect(beside(second)).not.toContainText('lamps')
  await other.close()
})

test('several values, all but these, numbers and what must not be there: the list, the number above it, the address and the file say the same', async ({ bench, context }) => {
  await filled(bench, 'scullery', 400, { talks: 12 })
  const page = await open(bench, context, 'scullery', '?show=list')
  await chip(page, 'State').selectOption({ label: 'Several, or all but some …' })
  const form = main(page).getByRole('group', { name: 'State', exact: true })
  await form.getByRole('checkbox', { name: 'Failed' }).check()
  await form.getByRole('checkbox', { name: 'Waiting' }).check()
  await form.getByRole('radio', { name: 'All but these' }).check()
  await expectAccessible(page)
  await form.getByRole('button', { name: 'Show' }).click()
  await expect(chip(page, 'State')).toBeFocused()
  expect(asked(page)).toMatchObject({ state: 'failed,waiting', not: 'state' })
  await expect(chip(page, 'State').locator('option:checked')).toHaveText('State: all but Failed and Waiting')

  const add = async (name: string): Promise<void> => {
    await main(page).getByRole('button', { name: 'Filter', exact: true }).click()
    await main(page).getByRole('group', { name: 'Which runs' }).getByRole('button', { name, exact: true }).click()
    await expect(chip(page, name)).toBeFocused()
  }
  await add('Tokens')
  await chip(page, 'Tokens').selectOption({ label: 'over 4,000' })
  await chip(page, 'Tokens').selectOption({ label: 'Another number …' })
  await main(page).getByLabel('Fewer tokens than').fill('3000')
  await page.keyboard.press('Enter')
  await expect(main(page).getByText('No run can be between these two numbers.')).toBeVisible()
  await main(page).getByLabel('Fewer tokens than').fill('7.000')
  await page.keyboard.press('Enter')
  await expect.poll(() => asked(page)).toMatchObject({ moreTokensThan: '4000', fewerTokensThan: '7000' })
  await add('Tag')
  await expect(chip(page, 'Tag').getByRole('option', { name: 'late, twice' })).toHaveCount(1)
  await chip(page, 'Tag').selectOption({ label: 'Several, or all but some …' })
  await main(page).getByRole('checkbox', { name: 'late, twice' }).check()
  await main(page).getByRole('radio', { name: 'All but these' }).check()
  await main(page).getByRole('button', { name: 'Show', exact: true }).click()
  await add('Runs with')
  await chip(page, 'Runs with').selectOption({ label: 'Several, or without something …' })
  await main(page).getByRole('group', { name: 'Without any of these' }).getByRole('checkbox', { name: 'A file' }).check()
  await main(page).getByRole('group', { name: 'With all of these' }).getByRole('checkbox', { name: 'A first word of a model' }).check()
  await main(page).getByRole('button', { name: 'Show', exact: true }).click()
  await expect.poll(() => asked(page).has?.split(',').toSorted()).toEqual(['-file', 'first_word'])
  await expect(count(page)).toBeVisible()
  const shown = Number(/^\d+/.exec((await count(page).textContent())!)![0])
  expect(shown).toBeGreaterThan(0)
  await expect(rows(page)).toHaveCount(Math.min(shown, 50))
  const place = await saveAs(page, /^File for programs/)
  await expect(place).toContainText(`${shown} run`)
  await expect(place).toContainText('Tag: all but late, twice')
  const saved = page.waitForEvent('download')
  await place.getByRole('button', { name: 'Save the file' }).click()
  const lines = (await readFile(await (await saved).path(), 'utf8')).trimEnd().split('\n').map((line) => JSON.parse(line) as object)
  expect(lines).toHaveLength(shown)
  await place.getByRole('button', { name: /^Delete runs-.*\.jsonl$/ }).click()
  await expect(place.getByText('None yet. Each file stands here for a day, and what was drawn by lot for 30 days.')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(main(page).locator('summary', { hasText: 'Save as' })).toBeFocused()
  // one press takes everything away again
  await main(page).getByRole('button', { name: 'Clear the filter' }).click()
  await expect.poll(() => asked(page)).toEqual({ show: 'list' })
})

test('whoever has only a role of the package finds, sorts and saves nothing by what they do not see', async ({ bench, context, browser }) => {
  await bench.asWritten('belvedere')
  const { id } = await bench.signInAs(context, 'Lea', { belvedere: ['finance-lead'] })
  await filled(bench, 'belvedere', 60, { person: id, talks: 2 })
  const page = await context.newPage()
  await page.goto(`${bench.address}/areas/belvedere/runs?time=all&show=list&sort=cost&columns=name,cost,tags,tokens`)
  await expect(rows(page).first()).toBeVisible()
  expect(await columns(page)).toEqual(['Name', 'Tokens'])
  await expect(main(page).getByText('customer')).toHaveCount(0)
  await main(page).getByRole('button', { name: 'Filter', exact: true }).click()
  const names = await main(page).getByRole('group', { name: 'Which runs' }).getByRole('listitem').allTextContents()
  expect(names).toContain('Tokens')
  for (const hidden of ['Tag', 'Cost centre', 'Mark of a person', 'Score of a judge']) expect(names).not.toContain(hidden)
  await page.keyboard.press('Escape')
  await main(page).getByRole('button', { name: /^Columns / }).click()
  for (const hidden of ['Cost', 'Saved', 'Tags', 'In the name of', 'Score', 'Marks of people', 'Cost centre']) await expect(page.getByRole('dialog').getByRole('checkbox', { name: hidden, exact: true })).toHaveCount(0)
  await page.keyboard.press('Escape')
  const at = `${bench.address}/api/v1/areas/belvedere`
  for (const sort of ['cost', 'saved', 'score']) expect((await context.request.get(`${at}/runs/rows?sort=${sort}`)).status()).toBe(403)
  const make = (columns: string[], sort = 'at') => context.request.post(`${at}/run-files`, { headers: origin(page), data: { columns, sort } })
  expect((await make(['name', 'tags'])).status()).toBe(403)
  expect((await make(['name'], 'cost')).status()).toBe(403)
  const made = await make(['name', 'tokens'])
  expect(made.status()).toBe(201)
  const { id: file } = (await made.json()) as { id: string }
  await expect.poll(async () => (await context.request.get(`${at}/run-files/${file}/content`)).status()).toBe(200)
  // nobody else opens it, whatever their role, and a person of another area gets the same answer as for one that never was
  const boss = await browser.newContext()
  await bench.signInAs(boss, 'Adam', { belvedere: ['administrator'] })
  expect((await boss.request.get(`${at}/run-files/${file}/content`)).status()).toBe(404)
  await boss.close()
  const outside = await browser.newContext()
  await bench.signInAs(outside, 'Gina', { finance: ['administrator'] })
  const [there, never] = await Promise.all([file, crypto.randomUUID()].map((one) => outside.request.get(`${at}/run-files/${one}`)))
  expect([there!.status(), never!.status()]).toEqual([404, 404])
  await outside.close()
})

test('new runs begin while somebody goes through the pages, and none is shown twice or left out', async ({ bench, context }) => {
  await filled(bench, 'boardwalk', 120)
  const page = await open(bench, context, 'boardwalk', '?show=list&time=all&sort=tokens')
  const ids = (): Promise<string[]> => rows(page).evaluateAll((all) => all.map((row) => row.getAttribute('data-row')!))
  const seen = await ids()
  for (let at = 0; at < 3; at++) await bench.tell('run', { area: 'boardwalk', caseKey: `NEW-${at}`, events: [{ type: 'run.started', v: 1, workflow: 'look', startedBy: { kind: 'event', id: 'mail' }, input: {} }] })
  for (let turn = 0; turn < 2; turn++) {
    const [last] = (await ids()).slice(-1)
    await main(page).getByRole('link', { name: 'Next page' }).or(main(page).getByRole('button', { name: 'Next page' })).click()
    await expect.poll(async () => (await ids()).includes(last!)).toBe(false)
    seen.push(...(await ids()))
  }
  expect(seen).toHaveLength(120)
  expect(new Set(seen).size).toBe(120)
  expect(seen.every((id) => id.startsWith('found-boardwalk-'))).toBe(true)
})

test('an answer that takes long says what makes it faster, and can be stopped; one that fails leaves a way to try again', async ({ bench, context }) => {
  await filled(bench, 'mezzanine', 3)
  await bench.signInAs(context, 'Olga', { mezzanine: ['operator'] })
  const page = await context.newPage()
  let isSlow = true
  await page.route((url) => url.pathname.endsWith('/areas/mezzanine/runs/rows'), async (route) => {
    if (isSlow) await new Promise((done) => setTimeout(done, 30_000))
    await route.continue().catch(() => {})
  })
  await page.goto(`${bench.address}/areas/mezzanine/runs?show=list`)
  await expect(list(page).getByText('This takes long')).toBeVisible({ timeout: 9_000 })
  await expect(list(page).getByText(/^A shorter time is faster/)).toBeVisible()
  await expectAccessible(page)
  await list(page).getByRole('button', { name: 'Stop it' }).click()
  await expect(list(page).getByText('You have stopped it')).toBeVisible()
  await expect(list(page).getByText('Loading…')).toHaveCount(0)
  isSlow = false
  await list(page).getByRole('button', { name: 'Try again' }).click()
  await expect(rows(page)).toHaveCount(3)

  // the file: the server says no, no answer comes, and three are on their way already
  const place = await saveAs(page, /^File for a spreadsheet/)
  const files = (url: URL): boolean => url.pathname.endsWith('/areas/mezzanine/run-files')
  await page.route(files, (route) => (route.request().method() === 'POST' ? route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: { code: 'internal', message: 'x', requestId: 'r-1' } }) }) : route.fallback()))
  await place.getByRole('button', { name: 'Save the file' }).click()
  await expect(place.getByRole('alert')).toContainText('Something went wrong in the Runtime.')
  await page.unroute(files)
  await page.route(files, (route) => (route.request().method() === 'POST' ? route.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({ error: { code: 'conflict', reason: 'too_many_files', message: 'x', requestId: 'r-2' } }) }) : route.fallback()))
  await place.getByRole('button', { name: 'Save the file' }).click()
  await expect(place.getByRole('alert')).toContainText('Three of your files are being made already.')
  await page.unroute(files)
  await page.route(files, (route) => (route.request().method() === 'POST' ? route.abort() : route.fallback()))
  await place.getByRole('button', { name: 'Save the file' }).click()
  // the page finds out by itself that it was not done, and says so in place of the first sentence
  await expect(place.getByRole('alert')).toContainText('No answer came, and it was not done.')
  await page.unroute(files)
  // pressed twice it is made once
  const saved = page.waitForEvent('download')
  await place.getByRole('button', { name: 'Save the file' }).dblclick()
  await saved
  await expect(place.getByRole('listitem')).toHaveCount(1)
})

test('all columns at 1280, on a phone, in both looks and in both languages; without a conversation and without a run', async ({ bench, context, browserName }) => {
  await filled(bench, 'promenade', 1000, { talks: 12 })
  const page = await open(bench, context, 'promenade', '?show=list', { roles: ['administrator'], name: 'Adam' })
  await page.setViewportSize({ width: 1280, height: 900 })
  const every = 'name,state,begun,last,ended,runs,errors,agent,package,version,agents,models,tools,tool_calls,worked,waited,first_word,cost,saved,tokens,tokens_in,tokens_cached,tokens_out,tokens_thinking,score,mark,error,started_by,person,tags,cost_centre,channel,language,files,case,conversation'
  await page.goto(`${bench.address}/areas/promenade/runs?show=list&rows=conversation&columns=${every}`)
  await expect(heads(page)).toHaveCount(36)
  await fits(page)
  await expectAccessible(page)
  // the name stays there when the table goes sideways
  const name = rows(page).first().getByRole('rowheader')
  const left = (await name.boundingBox())!.x
  await list(page).getByRole('table').evaluate((table) => { table.parentElement!.scrollLeft = 1500 })
  expect((await name.boundingBox())!.x).toBeCloseTo(left, 0)
  if (browserName !== 'webkit') expect(await lostInHighContrast(page, { stops: 0 })).toEqual([])
  await page.getByRole('combobox', { name: 'Language' }).selectOption('Deutsch')
  for (const [width, words] of [[1440, 'rows=conversation'], [1280, ''], [640, 'rows=case&sort=worked'], [390, 'rows=conversation'], [320, '']] as const) {
    await page.setViewportSize({ width, height: 900 })
    await page.goto(`${bench.address}/areas/promenade/runs?show=list&${words}`)
    await expect(rows(page).first()).toBeVisible()
    for (const colorScheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme })
      await fits(page)
    }
    await expectAccessible(page)
  }
  await page.goto(`${bench.address}/areas/promenade/runs?rows=conversation&has=-talk&show=list`)
  await expect(list(page).getByText('Keiner dieser Läufe gehört zu einem Gespräch')).toBeVisible()
  await expectAccessible(page)
})
