/** Everything on a page of a scan (BLD-4), on the page of its file: frames in the picture, what was found, a person who puts it right, and how much is read. */
import type { Browser, BrowserContext, BrowserContextOptions, Locator, Page } from '@playwright/test'
import { expectAccessible } from './support/axe.ts'
import { ALL_ON, type Bench, expect, test } from './support/bench.ts'
import { fits, THUMB } from './support/fits.ts'
import { heardOn, listen } from './support/heard.ts'
import { seen } from './support/opens-in.ts'
import { settled } from './support/settled.ts'
import { signInEnds } from './support/sign-in-ends.ts'
import { holdAnswers } from './support/slow.ts'

const SURE = { table: 99, handwriting: 61, formula: 97, chart: 74, stamp: 98, signature: 95, tick: 92 }
const FOUND = { pieces: 'drawn', sure: SURE, costUsd: '0.003', by: 'main', model: 'made-up eye-1' }
/** Three pages, of which the second is the picture of a delivery note with one thing of every kind on it. */
const note = (everything: object | null = FOUND, more: object = {}) => ({ name: 'delivery-note.pdf', isDrawn: true, pages: { real: [2] }, ...(everything && { everything: { 2: everything } }), ...more })

interface Opened { page: Page; run: string; file: string; address: string }
async function open(bench: Bench, context: BrowserContext, area: string, files: object[] = [note()], { roles = ['operator'], name = 'Olga', at = '2' } = {}): Promise<Opened> {
  const made: { run: string; files: string[] } = await bench.tell('files', { area, caseKey: 'letter-321', files })
  await bench.signInAs(context, name, { [area]: roles })
  const page = await context.newPage()
  const address = `${bench.address}/areas/${area}/file/${made.files[0]}/${at}`
  await page.goto(address)
  return { page, run: made.run, file: made.files[0]!, address }
}
const card = (page: Page): Locator => page.getByRole('region', { name: 'What was found' })
const row = (page: Page, part: string | RegExp): Locator => card(page).getByRole('row').filter({ has: page.getByRole('button', { name: part, exact: typeof part === 'string' }) })
const frames = (page: Page): Locator => page.locator('.paper-piece')
const drawn = (page: Page) => expect(page.getByRole('img', { name: /^Page 2 of/ })).toBeVisible()
const phone = (browser: Browser, options: BrowserContextOptions): Promise<BrowserContext> => browser.newContext({ hasTouch: true, isMobile: true, ...options })

const form = (page: Page): Locator => card(page).getByRole('form', { name: 'What stands there' })
/** A person has looked at what stands there before they press: a second press on Enter does nothing (`PieceForm.tsx`). */
const lookedAt = (page: Page) => page.waitForTimeout(800)
const begin = async (page: Page, part: string): Promise<Locator> => {
  await row(page, part).getByRole('button', { name: /^Put right/ }).click()
  await expect(form(page)).toBeVisible()
  await lookedAt(page)
  return form(page)
}
const eventsOf = async (bench: Bench, page: Page, area: string, run: string, type: string): Promise<any[]> =>
  (await (await page.request.get(`${bench.address}/api/v1/areas/${area}/runs/${run}/events?limit=300`)).json()).events.map(({ event }: any) => event).filter((event: any) => event.type === type)
const pager = (page: Page): Locator => page.getByRole('navigation', { name: 'Pages of the file' })
const levels = (page: Page): Locator => page.getByRole('group', { name: 'How much is read of this file' })

test('each thing on the page has its frame, its words and how sure it is, and the page says who has read it', async ({ context, bench }) => {
  const { page, run, file } = await open(bench, context, 'loupe')
  await drawn(page)
  await expect(frames(page)).toHaveCount(7)
  for (const [part, says, sure] of [
    ['table', 'Article: Pieces · Lamp R7: 200 · Bulb E27: 600', '99%'], ['handwriting', '“3 boxes wet, please look”', '61%'], ['formula', 'P = U \\cdot I', '97%'], ['chart', 'W1 40, W2 62, W3 80, W4 55', '74%'],
    ['stamp', 'RECEIVED 11 Jan 2027', '98%'], ['signature', 'not there', '95%'], ['box to tick', 'Ticked: Is a box broken?', '92%'],
  ] as const) {
    await expect(row(page, part)).toContainText(says)
    await expect(row(page, part)).toContainText(sure)
  }
  await expect(row(page, 'formula')).toContainText('P equals U times I.')
  // the values of a chart are never exact, and what is not sure says so
  await expect(row(page, 'chart')).toContainText('read from a picture')
  await expect(card(page).getByText('not sure')).toHaveCount(2)
  await expect(card(page)).toContainText('Read by “main”, a model that sees (made-up eye-1).')
  await expect(card(page)).toContainText('1 page of this file was read so. It cost USD 0.003.')
  await expectAccessible(page)

  // the list shows where it stands, and the picture what it is
  await row(page, 'stamp').getByRole('button', { name: 'stamp', exact: true }).click()
  await expect(page.locator('.paper-piece[data-chosen]')).toHaveAttribute('class', /piece-stamp/)
  const picture = page.getByRole('img', { name: /^Page 2 of/ })
  const [paper, chart] = [(await picture.boundingBox())!, (await page.locator('.paper-piece.piece-chart').boundingBox())!]
  await picture.click({ position: { x: chart.x - paper.x + chart.width / 2, y: chart.y - paper.y + chart.height / 2 } })
  await expect(row(page, 'chart').getByRole('button', { name: 'chart', exact: true })).toHaveAttribute('aria-pressed', 'true')
  await expect(page.locator('.paper-piece[data-chosen]')).toHaveCount(1)

  // to the other pages and back, and to the run
  await expect(pager(page)).toContainText('Page 2 of 3')
  await page.getByRole('button', { name: 'Page before' }).click()
  await expect(page).toHaveURL(new RegExp(`/file/${file}/1$`))
  await expect(pager(page)).toContainText('Page 1 of 3')
  await expect(card(page)).toHaveCount(0)
  await page.goBack()
  await expect(frames(page)).toHaveCount(7)
  await page.getByRole('link', { name: 'letter-321 · Files' }).click()
  await expect(page).toHaveURL(new RegExp(`/runs/${run}/files/${file}/2$`))
  await expect(frames(page)).toHaveCount(7)
  await page.getByRole('link', { name: 'What was found, beside the picture' }).click()
  await expect(card(page)).toBeVisible()
})

test('a person puts right what was found: a note, a table, a chart, a stamp, a formula, a signature and a box, and the record says who', async ({ context, bench }) => {
  await listen(context)
  const { page, run } = await open(bench, context, 'prism')
  const save = async (what = 'Save') => {
    await form(page).getByRole('button', { name: what, exact: true }).click()
    await expect(form(page)).toHaveCount(0)
  }
  const note = await begin(page, 'handwriting')
  await expect(note.getByRole('img', { name: 'The part of the page, large' })).toBeVisible()
  await expect(note.getByLabel('What stands there?')).toBeFocused()
  await expect(note.getByRole('button', { name: 'It is right' })).toBeVisible()
  await expectAccessible(page)
  await note.getByLabel('What stands there?').fill('')
  await note.getByRole('button', { name: 'Save' }).click()
  await expect(note).toContainText('Write what stands there, or press “Nothing stands there”.')
  await note.getByLabel('What stands there?').fill('3 boxes are wet, please look')
  await save()
  // the keyboard goes on where it was
  await expect(row(page, 'handwriting').getByRole('button', { name: /^Put right/ })).toBeFocused()
  await expect(row(page, 'handwriting')).toContainText('“3 boxes are wet, please look”')
  await expect(row(page, 'handwriting')).toContainText(/Olga said on .* that this stands there\./)
  await expect(row(page, 'handwriting')).toContainText('checked')
  await row(page, 'handwriting').getByText('What was read before').click()
  await expect(row(page, 'handwriting')).toContainText('“3 boxes wet, please look”')

  const table = await begin(page, 'table')
  await table.getByLabel('Row 3, column 2').fill('800')
  await table.getByRole('button', { name: 'Add a row' }).click()
  await table.getByLabel('Row 4, column 1').fill('Socket <b>E14</b>')
  await table.getByLabel('Row 4, column 2').fill('12')
  await save()
  await expect(row(page, 'table')).toContainText('Bulb E27: 800 · Socket <b>E14</b>: 12')

  const chart = await begin(page, 'chart')
  await chart.getByLabel('Row 2, column 2').fill('sixty')
  await chart.getByRole('button', { name: 'Save' }).click()
  await expect(chart).toContainText('The value in row 2, column 2 is not a number.')
  await expect(chart.getByLabel('Row 2, column 2')).toBeFocused()
  await expectAccessible(page)
  await chart.getByLabel('Row 2, column 2').fill('63.5')
  await save()
  await expect(row(page, 'chart')).toContainText('W1 40, W2 63.5, W3 80, W4 55')

  const stamp = await begin(page, 'stamp')
  await expect(stamp.getByLabel('Day on the stamp')).toHaveValue('2027-01-11')
  await stamp.getByLabel('Day on the stamp').fill('2027-01-12')
  await save()
  await expect(row(page, 'stamp')).toContainText('RECEIVED 11 Jan 2027, 12 Jan 2027')

  await (await begin(page, 'formula')).getByLabel('What is the formula?').fill('P = \\frac{U^2}{R}')
  await save()
  await expect(row(page, 'formula')).toContainText('P = \\frac{U^2}{R}')
  await (await begin(page, 'signature')).getByRole('radio', { name: 'there', exact: true }).check()
  await save()
  await expect(row(page, 'signature')).toContainText(/^signatureWhat it says: there/)
  await (await begin(page, 'box to tick')).getByRole('checkbox', { name: 'The box is ticked' }).uncheck()
  await save()
  await expect(row(page, 'box to tick')).toContainText('Not ticked: Is a box broken?')

  // there is nothing: it is struck out, and its frame is gone
  await begin(page, 'stamp')
  await save('Nothing stands there')
  await expect(row(page, 'stamp')).toContainText(/Olga said on .* that nothing stands there\./)
  await expect(frames(page)).toHaveCount(6)
  await expectAccessible(page)
  const corrected = await eventsOf(bench, page, 'prism', run, 'file.piece_corrected')
  expect(corrected).toHaveLength(8)
  expect(corrected[0]).toMatchObject({ page: 2, kind: 'handwriting', was: { text: '3 boxes wet, please look' }, now: { text: '3 boxes are wet, please look' } })
  expect(corrected.at(-1)).toMatchObject({ kind: 'stamp', now: null })
  await expect.poll(async () => (await heardOn(page)).map(({ text }) => text)).toEqual(expect.arrayContaining([expect.stringMatching(/^Saved\.$/), 'Saved: nothing stands there.']))
  // it is the same after the page is opened again
  await page.reload()
  await expect(row(page, 'handwriting')).toContainText('“3 boxes are wet, please look”')
  await expect(frames(page)).toHaveCount(6)
})

test('two people at the same thing: the second one hears it, sees what the first has written, and is asked to look again', async ({ context, browser, bench }) => {
  const { page, address, run } = await open(bench, context, 'monocle')
  const second = await browser.newContext()
  await bench.signInAs(second, 'Paul', { monocle: ['operator'] })
  const theirs = await second.newPage()
  await theirs.goto(address)
  await (await begin(theirs, 'handwriting')).getByLabel('What stands there?').fill('8 boxes wet')
  await (await begin(page, 'handwriting')).getByLabel('What stands there?').fill('3 boxes wet, look')
  // a double press is one correction
  await form(page).getByRole('button', { name: 'Save' }).dblclick()
  await expect(row(page, 'handwriting')).toContainText('“3 boxes wet, look”')
  await form(theirs).getByRole('button', { name: 'Save' }).click()
  await expect(form(theirs).getByRole('alert')).toContainText('Olga has put it right meanwhile. Look again before you save.')
  await expect(row(theirs, 'handwriting')).toContainText('“3 boxes wet, look”')
  // what they wrote is not lost
  await expect(form(theirs).getByLabel('What stands there?')).toHaveValue('8 boxes wet')
  await expectAccessible(theirs)
  expect(await eventsOf(bench, page, 'monocle', run, 'file.piece_corrected')).toHaveLength(1)
  await form(theirs).getByRole('button', { name: 'Save' }).click()
  await expect(row(theirs, 'handwriting')).toContainText('“8 boxes wet”')
  await expect(row(theirs, 'handwriting')).toContainText(/Paul said on/)
  await second.close()
})

test('the answer to a correction gets lost: the page finds out that it was saved, and nothing is saved twice', async ({ context, bench }) => {
  const { page, run } = await open(bench, context, 'monocle')
  let sent = 0
  await page.route('**/pieces/*', async (route) => {
    sent += 1
    await route.fetch()
    await route.abort('connectionreset')
  })
  await (await begin(page, 'handwriting')).getByLabel('What stands there?').fill('4 boxes wet')
  await form(page).getByRole('button', { name: 'Save' }).click()
  await expect(row(page, 'handwriting')).toContainText('“4 boxes wet”')
  await expect(form(page)).toHaveCount(0)
  expect([sent, (await eventsOf(bench, page, 'monocle', run, 'file.piece_corrected')).length]).toEqual([1, 1])
})

test('only the words were read: a person chooses more, hears before what it means, and sees the pages come; one page is read once more', async ({ context, bench }) => {
  await listen(context)
  const { page, run } = await open(bench, context, 'spyglass', [note(null)])
  await drawn(page)
  await expect(frames(page)).toHaveCount(0)
  await expect(card(page)).toContainText('Only the words of this page are read. Notes by hand, tables, charts and stamps are not looked for.')
  await expect(card(page)).toContainText('The small models of this machine read it. Nothing leaves the network.')
  await expect(levels(page).getByRole('radio', { name: 'Text' })).toBeChecked()
  await levels(page).getByRole('radio', { name: 'Everything on the page' }).check()
  const says = page.getByRole('group', { name: 'Everything on the page' })
  await expect(says).toContainText('Notes by hand, tables, formulas, charts, stamps, signatures and boxes to tick are looked for on every page that is a picture.')
  await expect(says).toContainText('1 page is read next.')
  await expectAccessible(page)
  // nothing was sent by looking
  await says.getByRole('button', { name: 'Back' }).click()
  await expect(levels(page).getByRole('radio', { name: 'Text' })).toBeChecked()
  expect(await bench.tell('pageReader', { area: 'spyglass' })).toEqual({ asked: 0 })
  await levels(page).getByRole('radio', { name: 'Everything on the page' }).check()
  await says.getByRole('button', { name: 'Read them' }).click()
  await expect(levels(page).getByRole('radio', { name: 'Everything on the page' })).toBeChecked()
  await expect(card(page)).toContainText('This page is being read. What was found comes by itself.')
  await expect(card(page).getByRole('button', { name: 'Read everything on this page' })).toHaveCount(0)
  await expect(card(page).getByRole('button', { name: 'Read this page once more' })).toBeDisabled()
  await bench.tell('pageReader', { area: 'spyglass', says: { pieces: 'drawn', sure: SURE, lacks: ['formula'] } })
  await expect(frames(page)).toHaveCount(7)
  await expect(card(page)).toContainText('Read here, by the small models of this machine. Nothing left the network.')
  await expect(card(page)).toContainText('Whoever read the page does not find these: formula.')
  expect(await eventsOf(bench, page, 'spyglass', run, 'file.reading_asked')).toMatchObject([{ level: 'everything', page: null, pages: 1 }])

  // what a person has put right stays when the page is read once more
  await (await begin(page, 'handwriting')).getByLabel('What stands there?').fill('3 boxes damp')
  await form(page).getByRole('button', { name: 'Save' }).click()
  await expect(row(page, 'handwriting')).toContainText('“3 boxes damp”')
  await bench.tell('pageReader', { area: 'spyglass', says: { why: 'later' } })
  await card(page).getByRole('button', { name: 'Read this page once more' }).click()
  await expect(card(page)).toContainText(/Whoever reads the page gave no answer\. It is tried again on .*\./)
  await expect(frames(page)).toHaveCount(7)
  await expectAccessible(page)
  await bench.tell('pageReader', { area: 'spyglass', says: { pieces: 'drawn', sure: { ...SURE, handwriting: 88 } } })
  await card(page).getByRole('button', { name: 'Read this page once more' }).click()
  await expect(card(page)).not.toContainText('gave no answer')
  await expect(row(page, 'handwriting')).toHaveCount(1)
  await expect(row(page, 'handwriting')).toContainText('“3 boxes damp”')
  expect(await bench.tell('pageReader', { area: 'spyglass' })).toEqual({ asked: 3 })

  // the words alone again
  await levels(page).getByRole('radio', { name: 'Text' }).check()
  await expect(page.getByRole('group', { name: 'Text' })).toContainText('What was found stays, and is there again when somebody chooses more.')
  const letGo = await holdAnswers(page)
  await page.getByRole('button', { name: 'Choose it' }).click()
  // whoever goes on to the next one while the page does not know yet what became of the first keeps it
  await levels(page).getByRole('radio', { name: 'By itself' }).check()
  letGo()
  await expect(frames(page)).toHaveCount(0)
  await expect(page.getByRole('group', { name: 'By itself' })).toContainText('No page has to be read for it.')
  await page.getByRole('button', { name: 'Choose it' }).click()
  await expect(frames(page)).toHaveCount(7)
  await expect.poll(async () => (await heardOn(page)).map(({ text }) => text)).toEqual(expect.arrayContaining(['Chosen: Everything on the page.', 'Chosen: Text.', 'Chosen: By itself.']))
})

test('why a page was not read stands there: the rules of the area, a picture that is broken, too much for one page', async ({ context, bench }) => {
  for (const [why, says] of [['not_allowed', 'The rules of the area keep this page here, so nobody outside read it.'], ['broken', 'The picture of this page could not be opened.'], ['too_much', 'Only the words of this page could be read.']] as const) {
    const { page } = await open(bench, context, 'telescope', [note({ why })])
    await expect(card(page)).toContainText(says)
    await expect(frames(page)).toHaveCount(0)
    await expectAccessible(page)
    await page.close()
  }
})

test('1,000 things on one page: the page stays fast, and the last of them is put right', { tag: '@speed' }, async ({ context, bench }) => {
  const pieces = Array.from({ length: 1_000 }, (_, i) => ({ kind: 'handwriting', text: `Line ${i + 1}: ${i % 7} boxes wet`, certainty: 50 + (i % 50), place: { x: 20 + (i % 20) * 48, y: 10 + Math.floor(i / 20) * 19, w: 44, h: 15 } }))
  const { page, address } = await open(bench, context, 'loupe', [note({ ...FOUND, pieces })])
  await drawn(page)
  await expect(frames(page)).toHaveCount(1_000)
  const took: number[] = []
  for (let i = 0; i < 20; i++) {
    const begun = Date.now()
    await page.goto(address)
    await seen(row(page, 'handwriting').first().filter({ hasText: '“Line 1: 0 boxes wet”' }))
    await seen(page.getByRole('img', { name: /^Page 2 of/ }))
    took.push(Date.now() - begun)
  }
  took.sort((a, b) => a - b)
  console.log(`A page with 1,000 things on it: ${took[10]} ms, p95 ${took[18]} ms`)
  expect(took[18]).toBeLessThan(1_000)
  const last = row(page, 'handwriting').last()
  await last.getByRole('button', { name: /^Put right/ }).click()
  await lookedAt(page)
  await form(page).getByRole('textbox', { name: 'What stands there?' }).fill('Line 1,000: 6 boxes dry')
  await form(page).getByRole('button', { name: 'Save' }).click()
  await expect(last).toContainText('“Line 1,000: 6 boxes dry”')
  await expect(last).toContainText('checked')
})

test('an auditor sees all of it and changes nothing; who has no right to the files sees no such page', async ({ context, browser, bench }) => {
  const { page, address } = await open(bench, context, 'periscope', [note()], { roles: ['auditor'], name: 'Aude' })
  await expect(frames(page)).toHaveCount(7)
  await expect(card(page).getByRole('button', { name: /^Put right|once more/ })).toHaveCount(0)
  await expect(levels(page)).toHaveCount(0)
  await expectAccessible(page)
  const other = await browser.newContext()
  await bench.signInAs(other, 'Bob', { periscope: ['builder'], loupe: ['operator'] })
  const theirs = await other.newPage()
  await theirs.goto(address)
  await expect(theirs.getByRole('main')).not.toContainText('delivery-note')
  // the same file under another area
  await theirs.goto(address.replace('/periscope/', '/loupe/'))
  await expect(theirs.getByRole('main')).not.toContainText('delivery-note')
  await expect(theirs.getByRole('main')).toContainText(/not found|no such|does not exist/i)
  await other.close()
})

test('whoever is asked about a run opens the page from the question, and may put right what they see', async ({ context, bench }) => {
  const made = await bench.tell('files', { area: 'magnifier', caseKey: 'letter-9', files: [note()] })
  const { id } = await bench.tell('ask', { area: 'magnifier', run: made.run, role: 'magnifier-lead', input: { invoice_id: 'INV-1', amount: '10.00', currency: 'EUR' }, amount: { value: '10.00', currency: 'EUR' } })
  await bench.signInAs(context, 'Ada', { magnifier: ['magnifier-lead'] })
  const page = await context.newPage()
  await page.goto(`${bench.address}/areas/magnifier/inbox/${id}`)
  await page.getByRole('region', { name: 'The files it began with' }).getByRole('button', { name: /^Look at the pages/ }).click()
  await page.getByRole('button', { name: 'Next page' }).click()
  await expect(frames(page)).toHaveCount(7)
  // whoever only answers questions has a workspace of their own, without the page of a file: there it is put right in the question
  const beside = page.getByRole('link', { name: 'What was found, beside the picture' })
  if (ALL_ON) await expect(beside).toHaveCount(0)
  else await beside.click()
  await (await begin(page, 'handwriting')).getByLabel('What stands there?').fill('2 boxes wet')
  await form(page).getByRole('button', { name: 'Save' }).click()
  await expect(row(page, 'handwriting')).toContainText('“2 boxes wet”')
  await expectAccessible(page)
})

test('on a phone in German, in the dark and at twice the size: nothing moves sideways, and a thumb hits every button', async ({ browser, bench }) => {
  const made = await bench.tell('files', { area: 'eyeglass', caseKey: 'letter-321', files: [note(FOUND, { name: `Lieferschein ${'ä'.repeat(70)}.pdf` })] })
  for (const [width, height, colorScheme] of [[390, 740, 'light'], [320, 740, 'dark'], [640, 450, 'light']] as const) {
    const context = await phone(browser, { viewport: { width, height }, colorScheme, locale: 'de-DE' })
    await bench.signInAs(context, 'Mia', { eyeglass: ['operator'] })
    const page = await context.newPage()
    await page.goto(`${bench.address}/areas/eyeglass/file/${made.files[0]}/2`)
    const found = page.getByRole('region', { name: 'Was gefunden wurde' })
    await expect(found).toContainText('„3 boxes wet, please look“')
    await page.getByRole('radio', { name: 'Alles auf der Seite' }).tap()
    await fits(page)
    await found.getByRole('button', { name: /^Richtigstellen: Diagramm/ }).tap()
    await expect(found.getByLabel('Zeile 1, Spalte 2')).toBeVisible()
    await fits(page)
    await expectAccessible(page)
    for (const button of await page.getByRole('main').getByRole('button').all()) expect((await button.boundingBox())!.height, await button.innerText()).toBeGreaterThan(THUMB)
    await context.close()
  }
})

test('with the keyboard alone: to a thing, into its form, out with Escape, and the sign-in ends in the middle', async ({ context, bench }) => {
  const { page, run } = await open(bench, context, 'mirror')
  await row(page, 'handwriting').getByRole('button', { name: 'handwriting', exact: true }).focus()
  await page.keyboard.press('Space')
  await expect(page.locator('.paper-piece[data-chosen]')).toHaveAttribute('class', /piece-handwriting/)
  await page.keyboard.press('Tab')
  await page.keyboard.press('Enter')
  await expect(form(page).getByLabel('What stands there?')).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(form(page)).toHaveCount(0)
  await expect(row(page, 'handwriting').getByRole('button', { name: /^Put right/ })).toBeFocused()
  await page.keyboard.press('Enter')
  await lookedAt(page)
  await page.keyboard.press('End')
  await page.keyboard.type(' now')
  const signIn = await signInEnds(page)
  await form(page).getByRole('button', { name: 'Save' }).click()
  await expect(page.getByRole('dialog', { name: 'You are signed out' })).toBeVisible()
  await signIn()
  await expect(page.getByRole('dialog')).toBeHidden()
  // it is saved with the first press after that, or by the page itself, and once
  await expect(async () => {
    if (await form(page).getByRole('button', { name: 'Save' }).isEnabled({ timeout: 200 })) await form(page).getByRole('button', { name: 'Save' }).click({ timeout: 300 })
    await expect(row(page, 'handwriting')).toContainText('“3 boxes wet, please look now”', { timeout: 500 })
  }).toPass({ timeout: 15_000 })
  expect(await eventsOf(bench, page, 'mirror', run, 'file.piece_corrected')).toHaveLength(1)
})
