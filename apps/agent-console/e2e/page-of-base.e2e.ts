/** Scans in the documents of a knowledge base (BLD-4): the page beside a source of an answer, below the text of the document and after a search, who puts it right, and how much is read. */
import type { BrowserContext, Locator, Page } from '@playwright/test'
import { expectAccessible } from './support/axe.ts'
import { BASE_AREA, madeBase } from './support/bases.ts'
import { type Bench, expect, test } from './support/bench.ts'
import { fits } from './support/fits.ts'
import { heardOn, listen } from './support/heard.ts'
import { holdAnswers } from './support/slow.ts'
import { answerOf, talking } from './support/talk.ts'

/** What the made-up reader finds on the second page of the delivery note (`testPageWithEverything`). */
const DRAWN = { pieces: 'drawn', sure: { table: 99, handwriting: 61, formula: 97, chart: 74, stamp: 98, signature: 95, tick: 92 } }
const NOTE = 'delivery-note.pdf'
const HAND = '3 boxes wet, please look'
const main = (page: Page): Locator => page.getByRole('main')

/** Somebody hands the delivery note in, as a program would. */
async function noteIn(bench: Bench, by: BrowserContext, area: string, base: string): Promise<void> {
  const { base64 } = await bench.tell('deliveryNote')
  const sent = await by.request.put(`${bench.address}/api/v1/areas/${area}/knowledge-bases/${base}/documents?${new URLSearchParams({ name: NOTE, file: NOTE, wait: '30' })}`, {
    headers: { origin: new URL(bench.address).origin, 'content-type': 'application/octet-stream' }, data: Buffer.from(base64, 'base64'),
  })
  if (!sent.ok()) throw new Error(`${sent.status()} ${await sent.text()}`)
}
/** What an agent gets of the second page, once it has these words. */
async function pageSays(by: BrowserContext, bench: Bench, area: string, base: string, words: string, has = true): Promise<void> {
  await expect(async () => {
    const { texts } = await (await by.request.get(`${bench.address}/api/v1/areas/${area}/knowledge-bases/${base}/document?name=${NOTE}`)).json()
    expect(texts[1].text.includes(words)).toBe(has)
  }).toPass({ timeout: 60_000 })
}
interface Ready { base: string; eddie: BrowserContext; address: string }
/** A base with the delivery note, of which everything was read. Eddie may change its documents. */
async function noteRead(bench: Bench, eddie: BrowserContext, area: string, reading: 'text' | 'everything' = 'everything'): Promise<Ready> {
  await bench.tell('pageReader', { area, says: DRAWN })
  const base = await madeBase(bench, { area, title: 'Delivery notes', editors: ['editors'], searchers: ['support', 'editors'] })
  await bench.tell('baseReads', { area, base, reading })
  await bench.signInAs(eddie, 'Eddie Editor', { [area]: ['editors'] })
  await noteIn(bench, eddie, area, base)
  await pageSays(eddie, bench, area, base, reading === 'everything' ? '[written by hand]' : 'Delivery note')
  return { base, eddie, address: `${bench.address}/areas/${area}/knowledge-bases/${base}` }
}
async function looksRight(page: Page): Promise<void> {
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectAccessible(page)
  }
  const size = page.viewportSize()!
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 800 })
    await fits(page)
    await expectAccessible(page)
  }
  await page.setViewportSize(size)
}
const picture = (page: Page | Locator): Locator => page.getByRole('img', { name: /^Page 2 of “delivery-note”/ })
const frames = (page: Page | Locator): Locator => page.locator('[data-mark]')
const scans = (page: Page): Locator => page.getByRole('region', { name: 'Scans and photos' })

test('a sentence of an answer that rests on a note by hand opens the page of the scan, with a frame around the note', async ({ bench, context, browser }) => {
  const [area, base] = ['cited-scan', 'notes']
  await bench.tell('citedAnswers', { area })
  await bench.tell('pageReader', { area, says: DRAWN })
  await bench.tell('baseReads', { area, base, reading: 'everything' })
  const eddie = await browser.newContext()
  await bench.signInAs(eddie, 'Eddie Editor', { [area]: ['editors'] })
  await noteIn(bench, eddie, area, base)
  const mia = await browser.newContext()
  await bench.signInAs(mia, 'Mia Reads', { [area]: ['employee'] })
  await pageSays(mia, bench, area, base, `[written by hand] ${HAND}`)

  const talk = await talking(bench, context, 'What did the driver write?', { area })
  const { page } = talk
  await answerOf(talk, 1)
  const sign = main(page).getByRole('button', { name: /^Source 1 delivery-note/ })
  await sign.click()
  const source = page.getByRole('complementary', { name: 'Source 1 delivery-note' })
  // the words are marked in the text, and what stands on the paper is seen without another press
  await expect(source.locator('mark')).toHaveText(`[written by hand] ${HAND} [not sure]`)
  await expect(picture(source)).toHaveAccessibleName('Page 2 of “delivery-note”, with the place marked')
  await expect(frames(source)).toHaveCount(1)
  // the note stands in the third tenth of the page, and only the frame around it is there
  const { places, view } = await talk.get(`knowledge-bases/${base}/document/place?name=${NOTE}&part=2&at=${await source.locator('mark').evaluate((mark) => {
    const all = mark.closest('p')!
    const before = document.createRange()
    before.setStart(all, 0)
    before.setEndBefore(mark)
    return `${before.toString().length}-${before.toString().length + mark.textContent.length}`
  })}`)
  expect(places).toHaveLength(1)
  expect(places[0].y / view.height).toBeGreaterThan(0.2)
  expect(places[0].y / view.height).toBeLessThan(0.4)
  expect(places[0].h / view.height).toBeLessThan(0.08)
  await expect(source).toContainText('Page 2, with the place marked. A program has read the text in this picture, so look at both.')
  await source.getByRole('button', { name: 'Whole page' }).click()
  await expect(source.getByRole('button', { name: 'Whole page' })).toHaveAttribute('aria-pressed', 'true')
  await expect(frames(source)).toHaveCount(1)
  await expectAccessible(page)
  await page.emulateMedia({ colorScheme: 'dark' })
  await expectAccessible(page)
  // somebody who only talks with agents has no page of the file, so no way leads there
  await expect(source.getByRole('link', { name: /this page|Put right/ })).toHaveCount(0)
  await source.getByRole('button', { name: 'Hide the page' }).click()
  await expect(picture(source)).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(sign).toBeFocused()

  // on a phone it lies over the conversation
  await page.setViewportSize({ width: 390, height: 800 })
  await sign.click()
  const over = page.getByRole('dialog', { name: 'Source 1 delivery-note' })
  await expect(picture(over)).toBeVisible()
  await fits(page)
  await expectAccessible(page)
})

test('an editor puts right below the text of a document what was read, and the document answers with it', async ({ bench, context, page }) => {
  const area = 'quire'
  const { base, address } = await noteRead(bench, context, area)
  await page.goto(`${address}/document?name=${NOTE}`)
  // only the page that is a picture can be shown
  const show = main(page).getByRole('button', { name: 'Show it on the page' })
  await expect(show).toHaveCount(1)
  // the values of a chart are a table without a head, and what a box and a chart say is not said again
  await expect(main(page).getByRole('row', { name: 'W1 about 40 [read from a picture]' })).toBeVisible()
  await expect(main(page).getByRole('columnheader')).toHaveText(['Article', 'Pieces'])
  await expect(main(page).getByText('Is a box broken?')).toHaveCount(1)
  await show.click()
  // the text is all of the page, so there is nothing to put a frame around
  await expect(picture(page)).toHaveAccessibleName('Page 2 of “delivery-note”')
  await expect(frames(page)).toHaveCount(0)
  await expect(main(page)).toContainText('Page 2. A program has read the text in this picture')
  await expect(main(page).getByRole('button', { name: 'Whole page' })).toHaveCount(0)
  await looksRight(page)

  await main(page).getByRole('link', { name: 'Put right what was read' }).click()
  await expect(page).toHaveURL(/\/file\/file-[0-9a-f-]+\/2$/)
  // the base says how much is read, not this one file
  await expect(main(page).getByText('Everything on the page', { exact: true })).toBeVisible()
  await expect(main(page).getByRole('link', { name: '“Delivery notes” says how much is read' })).toHaveAttribute('href', new RegExp(`/knowledge-bases/${base}/how$`))
  const found = page.getByRole('region', { name: 'What was found' })
  await found.getByRole('row').filter({ hasText: HAND }).getByRole('button', { name: /^Put right/ }).click()
  const form = found.getByRole('form', { name: 'What stands there' })
  await page.waitForTimeout(800)
  await form.getByRole('textbox').first().fill('8 boxes wet, please look')
  await form.getByRole('button', { name: 'Save' }).click()
  await expect(found).toContainText('8 boxes wet')
  await looksRight(page)
  await pageSays(context, bench, area, base, '[written by hand] 8 boxes wet, please look')
  await main(page).getByRole('link', { name: /delivery-note · Delivery notes$/ }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'delivery-note' })).toBeVisible()
  await expect(main(page)).toContainText('[written by hand] 8 boxes wet, please look')
  await expect(main(page)).toContainText('Version 2 of')
})

test('a search finds the note, leads to its page, and whoever only searches looks at it and changes nothing', async ({ bench, context, browser, page: _ }) => {
  const area = 'flyleaf'
  const { address, base } = await noteRead(bench, context, area)
  const sven = await browser.newContext({ locale: 'en-GB' })
  await bench.signInAs(sven, 'Sven Searches', { [area]: ['support'] })
  const page = await sven.newPage()
  await page.goto(`${address}/test`)
  await main(page).getByRole('searchbox').or(main(page).getByRole('textbox')).first().fill('boxes wet')
  await main(page).getByRole('button', { name: 'Search', exact: true }).click()
  await main(page).getByRole('link', { name: 'delivery-note' }).first().click()
  await expect(page).toHaveURL(/part=2/)
  // it opens where it was found, with its page
  await expect(main(page).locator('[data-marked]')).toContainText(HAND)
  await expect(picture(page)).toBeVisible()
  await expect(main(page).getByRole('link', { name: 'Put right what was read' })).toHaveCount(0)
  await main(page).getByRole('link', { name: 'Open this page' }).click()
  await expect(page.getByRole('region', { name: 'What was found' })).toContainText(HAND)
  await expect(main(page).getByRole('button', { name: /^(Put right|Read this page)/ })).toHaveCount(0)
  await main(page).getByRole('link', { name: /delivery-note · Delivery notes$/ }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'delivery-note' })).toBeVisible()

  // a place that somebody has written into the address: only these words, and nonsense counts as nothing
  const { texts } = await (await sven.request.get(`${bench.address}/api/v1/areas/${area}/knowledge-bases/${base}/document?name=${NOTE}`)).json()
  const from = texts[1].text.indexOf(HAND)
  await page.goto(`${address}/document?name=${NOTE}&part=2&at=${from}-${from + HAND.length}`)
  await expect(frames(page)).toHaveCount(1)
  await page.goto(`${address}/document?name=${NOTE}&part=2&at=<b>`)
  await expect(picture(page)).toBeVisible()
  await expect(frames(page)).toHaveCount(0)
  // the picture does not come, and comes with another press
  await sven.route(/\/pages\/2\/picture/, (route) => route.abort())
  await page.goto(`${address}/document?name=${NOTE}&part=2`)
  await expect(main(page)).toContainText('This page cannot be shown here.')
  await sven.unrouteAll()
  await main(page).getByRole('button', { name: 'Try again' }).click()
  await expect(picture(page)).toBeVisible()

  // how much is read of the base is told, and only its owner chooses it
  await page.goto(`${address}/how`)
  await expect(scans(page)).toContainText('Everything on the page')
  await expect(scans(page).getByRole('radio')).toHaveCount(0)
})

test('whoever owns a base says how much is read on its scans, and its documents are read again', async ({ bench, browser, context }) => {
  const area = 'endpaper'
  const { base, address } = await noteRead(bench, await browser.newContext(), area, 'text')
  await listen(context)
  await bench.signInAs(context, 'Ada Admin', { [area]: ['administrator'] })
  const page = await context.newPage()
  await page.goto(`${address}/how`)
  const choice = (name: string): Locator => scans(page).getByRole('radio', { name, exact: true })
  await expect(choice('Text')).toBeChecked()
  await expect(scans(page)).toContainText('1 page of its documents is a picture.')
  await choice('Everything on the page').check()
  const panel = scans(page).getByRole('group', { name: 'Everything on the page', exact: true })
  await expect(panel).toContainText('1 document with such pages is read again. Until then it answers as before.')
  await expect(panel).toContainText('1 page is read next.')
  await expect(panel).toContainText('The small models of this machine read it. Nothing leaves the network.')
  await looksRight(page)
  // nothing is chosen before the press, and the way back is the one before
  await panel.getByRole('button', { name: 'Go back' }).click()
  await expect(choice('Text')).toBeChecked()
  await expect(choice('Text')).toBeFocused()
  await choice('Everything on the page').check()
  await page.waitForTimeout(800)
  await panel.getByRole('button', { name: 'Read them' }).click()
  await expect(panel).toHaveCount(0)
  await expect(choice('Everything on the page')).toBeChecked()
  await expect(choice('Everything on the page')).toBeFocused()
  await expect.poll(async () => (await heardOn(page)).filter(({ text }) => text === 'Chosen: Everything on the page.').length).toBe(1)
  await pageSays(context, bench, area, base, '[written by hand]')

  // back to the words: what was found stays, so nobody reads or pays again
  await choice('Text').check()
  await page.waitForTimeout(800)
  const letGo = await holdAnswers(page)
  await scans(page).getByRole('group', { name: 'Text', exact: true }).getByRole('button', { name: 'Choose it' }).click()
  await pageSays(context, bench, area, base, '[written by hand]', false)
  const { asked } = await bench.tell('pageReader', { area })
  // whoever goes on to the next one while the page does not know yet what became of the first keeps it
  await choice('By itself').check()
  letGo()
  await expect.poll(async () => (await heardOn(page)).filter(({ text }) => text === 'Chosen: Text.').length).toBe(1)
  await expect(choice('By itself')).toBeChecked()
  await expect(scans(page)).toContainText('No page has to be read for it.')

  // somebody else has chosen in the meantime: nothing is changed behind their back
  await bench.tell('baseReads', { area, base, reading: 'everything' })
  await page.waitForTimeout(800)
  await scans(page).getByRole('button', { name: 'Choose it' }).click()
  await expect(scans(page).getByRole('alert')).toBeVisible()
  await scans(page).getByRole('button', { name: 'Go back' }).click()
  await expect(choice('Everything on the page')).toBeChecked()
  await pageSays(context, bench, area, base, '[written by hand]')
  expect(await bench.tell('pageReader', { area })).toEqual({ asked })

  // and as the area has it
  await choice('As in the area (Text)').check()
  await page.waitForTimeout(800)
  const letGoLast = await holdAnswers(page)
  await scans(page).getByRole('button', { name: 'Choose it' }).click()
  // whoever types on in another field is not taken away from it
  const parts = main(page).getByLabel('Parts for the agent')
  await parts.click()
  await parts.press('End')
  await page.keyboard.type('1')
  letGoLast()
  await expect.poll(async () => (await heardOn(page)).filter(({ text }) => text === 'Chosen: As in the area (Text).').length).toBe(1)
  await expect(choice('As in the area (Text)')).toBeChecked()
  await expect(parts).toBeFocused()
  await page.keyboard.press('Backspace')
  await page.getByRole('combobox', { name: 'Language' }).selectOption('Deutsch')
  await expect(page.getByRole('region', { name: 'Scans und Fotos' }).getByRole('radio', { name: 'Wie im Bereich (Text)' })).toBeChecked()
  await fits(page)
})

test('where nothing can read more than the words, the base says so, and where files are off it says nothing', async ({ bench, page, context }) => {
  // no reader is installed in this area
  const area = 'scanhouse'
  const base = await madeBase(bench, { area })
  await bench.signInAs(context, 'Ada Admin', { [area]: ['administrator'], [BASE_AREA]: ['administrator'] })
  await page.goto(`${bench.address}/areas/${area}/knowledge-bases/${base}/how`)
  await expect(scans(page)).toContainText('No page of its documents is a picture.')
  await scans(page).getByRole('radio', { name: 'By itself' }).check()
  await expect(scans(page)).toContainText('Nobody here can read more than the words')
  await expect(scans(page).getByRole('button')).toHaveText(['Go back'])

  await bench.asWritten(BASE_AREA)
  const other = await madeBase(bench)
  await page.goto(`${bench.address}/areas/${BASE_AREA}/knowledge-bases/${other}/how`)
  await expect(page.getByRole('heading', { level: 2, name: 'How it searches' })).toBeVisible()
  await expect(scans(page)).toHaveCount(0)
})

test('whoever sees a base and may not search in it reads how it searches, and nothing there refuses them', async ({ bench, page, context }) => {
  const base = await madeBase(bench)
  await bench.signInAs(context, 'Oscar Operator', { [BASE_AREA]: ['operator'] })
  const refused: string[] = []
  page.on('response', (answer) => void (answer.status() === 403 && refused.push(new URL(answer.url()).pathname)))
  await page.goto(`${bench.address}/areas/${BASE_AREA}/knowledge-bases/${base}/how`)
  await expect(main(page)).toContainText('Parts for the agent')
  await expect(scans(page)).toHaveCount(0)
  await expect(main(page)).not.toContainText('Your role does not allow this')
  expect(refused).toEqual([])
})
