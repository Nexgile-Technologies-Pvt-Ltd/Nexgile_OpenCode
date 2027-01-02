/** The files of a case (#2023): what came in, how sure the words of a scan or a photo are, where the values of an agent stand on it, and a person who says what a word is. */
import type { Browser, BrowserContext, BrowserContextOptions, Locator, Page } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { expectAccessible } from './support/axe.ts'
import { type Bench, expect, test } from './support/bench.ts'
import { fits, THUMB } from './support/fits.ts'
import { heardOn, listen } from './support/heard.ts'
import { settled } from './support/settled.ts'
import { signInEnds } from './support/sign-in-ends.ts'

const picture = (name: string): string => readFileSync(resolve(import.meta.dirname, '../../../packages/text-recognition/src/__tests__/fixtures', name)).toString('base64')
/** Turned by 15 degrees, and with a drop of water on one number. */
const NOTE = { name: 'photo of the delivery note.jpg', base64: picture('delivery-note.jpg'), pages: { real: [1] } }
const NOTE_VALUES = { noteNumber: '4711', orderNumber: 'PO-88213', date: '2026-12-21', supplier: 'Nordwerk GmbH', parts: [{ part: 'Pump P-20', ordered: 12, delivered: 3 }, { part: 'Seal ring 40 mm', ordered: 40, delivered: 40 }], weight: '212.50' }
const LONG = `Lieferschein der Donaudampfschifffahrtsgesellschaft über <b>zwölf Pumpen 😀 ${'ä'.repeat(60)} شركة المثال للتجارة ${'x'.repeat(40)}.png`

interface Given { area: string; caseKey?: string; files: object[]; gives?: object; many?: number }
async function open(bench: Bench, context: BrowserContext, { area, ...given }: Given, { roles = ['operator'], name = 'Olga', at = '' } = {}) {
  const made: { run: string; files: string[] } = await bench.tell('files', { area, ...given })
  const { id } = await bench.signInAs(context, name, { [area]: roles })
  const page = await context.newPage()
  await page.goto(addressOf(bench, area, made, at))
  return { page, person: id, ...made }
}
const addressOf = (bench: Bench, area: string, { run, files }: { run: string; files: string[] }, at = ''): string => `${bench.address}/areas/${area}/runs/${run}/files${at === '' ? '' : `/${files[Number(at.split('/')[0])]}${at.includes('/') ? `/${at.split('/')[1]}` : ''}`}`
const cameIn = (page: Page, name = 'What came in'): Locator => page.getByRole('region', { name })
const row = (page: Page, name: string): Locator => cameIn(page).getByRole('listitem').filter({ hasText: name })
const shown = (page: Page, name: string | RegExp): Locator => page.getByRole('region', { name, exact: typeof name === 'string' })
const form = (page: Page): Locator => page.getByRole('region', { name: 'The word that you look at' })
const paper = (page: Page, name: string | RegExp = /^Page 1 of/): Locator => page.getByRole('img', { name })
const drawn = (page: Page) => expect(paper(page)).toBeVisible()
/** The person has looked at the word before they press: a second press on Enter does nothing (`src/ui/too-soon.ts`). */
const lookedAt = (page: Page) => page.waitForTimeout(800)
const correctedIn = async (bench: Bench, page: Page, area: string, run: string): Promise<any[]> => {
  const { events } = await (await page.request.get(`${bench.address}/api/v1/areas/${area}/runs/${run}/events?limit=200`)).json()
  return events.map(({ event }: any) => event).filter(({ type }: any) => type === 'file.corrected')
}
const phone = (browser: Browser, options: BrowserContextOptions): Promise<BrowserContext> => browser.newContext({ hasTouch: true, isMobile: true, locale: 'de-DE', ...options })
/** The parts of the page of a run. The menu of the area has a page "Files" too. */
const tabs = (page: Page): Locator => page.getByRole('navigation', { name: 'How much of it' })

test('a photo that was taken askew: one word to check, a person says what stands there, and the values of the agent are found on it', async ({ context, bench }) => {
  await listen(context)
  const { page, run, files } = await open(bench, context, { area: 'album', caseKey: 'delivery-4711', files: [{ name: 'receipt.png', pages: [['Coffee | 4,20 EUR']] }, NOTE], gives: NOTE_VALUES })
  await expect(tabs(page).getByRole('link', { name: 'Files' })).toHaveAttribute('aria-current', 'page')
  // of what is sure it says no share
  await expect(row(page, 'receipt.png')).toContainText('Text recognised')
  await expect(row(page, 'receipt.png')).not.toContainText('%')
  await expect(row(page, 'receipt.png')).toContainText('Read')
  await expect(row(page, NOTE.name)).toContainText('Text recognised, 98% sure · 1 word to check')
  await expect(row(page, NOTE.name)).toContainText('Look')
  // the one with something to do is open, although it came second
  const note = shown(page, NOTE.name)
  await expect(note).toContainText(/Picture · \d+ kB · given by .* · 28 Dec 2026|Picture · \d+ kB · given by/)
  await expect(note.getByRole('heading', { name: '1 word to check' })).toBeVisible()
  await drawn(page)
  await expectAccessible(page)

  // the values that stand on it, each with the part of the page
  const values = note.getByRole('list').filter({ hasText: 'orderNumber' })
  await expect(values).toContainText('Read the letter › noteNumber4711')
  await expect(values.getByRole('button', { name: /weight/ })).toContainText('212.50')
  await expect(values).not.toContainText('delivered3')
  await values.getByRole('button', { name: /date 2026-12-21/ }).click()
  await expect(values.getByRole('button', { name: /date/ })).toHaveAttribute('aria-pressed', 'true')
  await expect(values).toContainText('Line 4: Date 21 December 2026')
  await expect(values.getByRole('img', { name: 'The word in the picture, large' })).toBeVisible()
  await expect(paper(page).locator('.paper-chosen')).toHaveCount(3)
  await expectAccessible(page)
  await values.getByRole('button', { name: /orderNumber/ }).click()
  await expect(paper(page).locator('.paper-chosen')).toHaveCount(1)
  await expect(values).not.toContainText('Line 4')
  await values.getByRole('button', { name: /orderNumber/ }).click()
  await expect(paper(page).locator('.paper-chosen')).toHaveCount(0)

  // the word: large, with the field in which what was read is chosen already
  await expect(paper(page).locator('.paper-unsure')).toHaveCount(1)
  await note.getByRole('button', { name: '3', exact: true }).click()
  const field = form(page).getByLabel('What stands there?')
  await expect(field).toBeFocused()
  await expect(field).toHaveValue('3')
  await expect(form(page).getByRole('button', { name: 'It is right' })).toBeEnabled()
  await expectAccessible(page)
  await lookedAt(page)
  await field.pressSequentially('10')
  await form(page).getByRole('button', { name: 'Save' }).click()
  await expect(form(page)).toHaveCount(0)
  await expect(note).toContainText('Every word of this page is sure or was checked.')
  await expect(row(page, NOTE.name)).toContainText('Text recognised')
  await expect(row(page, NOTE.name)).not.toContainText('to check')
  await expect(row(page, NOTE.name)).toContainText('Read')
  await expect(paper(page).locator('.paper-unsure')).toHaveCount(0)
  await expect.poll(async () => (await heardOn(page)).filter(({ by }) => by === 'voice').map(({ text }) => text)).toContain('Saved: 10. Every word of this page is sure or was checked.')
  expect(await correctedIn(bench, page, 'album', run)).toEqual([expect.objectContaining({ file: files[1], page: 1, was: '3', now: '10' })])

  // it stays so, and whoever looks at the word later sees who it was
  await page.reload()
  await drawn(page)
  await note.getByText('The text of this page').click()
  await expect(note).toContainText('Pump P-20 12 10')
  await note.getByLabel('Find a word, to look at it or to correct it').fill('10')
  await expect(note).toContainText('1 word found')
  await note.getByRole('button', { name: '10', exact: true }).click()
  await expect(form(page)).toContainText(/Olga checked it on .*\. The program had read “3”\./)
  // and the story of the run says it in a sentence
  await page.getByRole('link', { name: 'What happened' }).click()
  await expect(page.getByRole('main')).toContainText('Olga')
})

test('with the keyboard alone: from the tab to the word, Escape goes back to where the person was', async ({ context, bench }) => {
  const { page } = await open(bench, context, { area: 'album', files: [{ name: 'note.png', pages: [['Pumps | l2?', 'Hoses | 3O?', 'Seals | 4']] }] })
  await drawn(page)
  const first = page.getByRole('button', { name: 'l2', exact: true })
  await tabs(page).getByRole('link', { name: 'Files' }).focus()
  for (let i = 0; i < 20 && !(await first.evaluate((one) => one === document.activeElement)); i++) await page.keyboard.press('Tab')
  await expect(first).toBeFocused()
  await page.keyboard.press('Enter')
  const field = form(page).getByLabel('What stands there?')
  await expect(field).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(form(page)).toHaveCount(0)
  await expect(first).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(field).toBeFocused()
  // Enter twice in one go is one word, and never the next one too. Whoever writes what stands there needs not wait before they press
  await page.keyboard.type('12')
  await page.keyboard.press('Enter')
  await expect(field).toHaveValue('3O')
  await page.keyboard.press('Enter')
  await expect(page.getByRole('heading', { name: '1 word to check' })).toBeVisible()
  await page.keyboard.type('30')
  await page.keyboard.press('Enter')
  await expect(form(page)).toHaveCount(0)
  await expect(page.locator(':focus')).toBeVisible()
  await expect(page.getByText('Every word of this page is sure or was checked.', { exact: true })).toBeVisible()
  // nothing written is no word, and has a button of its own
  await page.getByText('The text of this page').focus()
  await page.keyboard.press('Enter')
  await page.getByLabel('Find a word, to look at it or to correct it').fill('seals')
  await page.getByRole('button', { name: 'Seals' }).press('Enter')
  await field.fill(' ')
  await expect(form(page).getByRole('button', { name: 'Save' })).toBeDisabled()
  await lookedAt(page)
  await form(page).getByRole('button', { name: 'No word stands there' }).press('Enter')
  await expect(form(page)).toHaveCount(0)
  await expect(page.getByText('Pumps 12')).toBeVisible()
  await expect(page.getByText(/^Seals/)).toHaveCount(0)
})

test('two people at the same word: the second one is told, and nothing is overwritten in silence', async ({ context, browser, bench }) => {
  const { page, run, files } = await open(bench, context, { area: 'easel', files: [{ name: 'note.png', pages: [['Pumps | l2?']] }] })
  await page.getByRole('button', { name: 'l2', exact: true }).click()
  await form(page).getByLabel('What stands there?').fill('12')
  const other = await browser.newContext({ locale: 'en-GB' })
  await bench.signInAs(other, 'Adam', { easel: ['operator'] })
  const theirs = await other.newPage()
  await theirs.goto(addressOf(bench, 'easel', { run, files }))
  await theirs.getByRole('button', { name: 'l2', exact: true }).click()
  await form(theirs).getByLabel('What stands there?').fill('72')
  await lookedAt(theirs)
  await form(theirs).getByRole('button', { name: 'Save' }).click()
  await expect(form(theirs)).toHaveCount(0)
  await form(page).getByRole('button', { name: 'Save' }).click()
  await expect(form(page).getByRole('alert')).toContainText('Adam has said meanwhile that “72” stands there. Look again before you save.')
  await expect(form(page).getByLabel('What stands there?')).toHaveValue('12')
  await expectAccessible(page)
  expect(await correctedIn(bench, page, 'easel', run)).toHaveLength(1)
  await form(page).getByRole('button', { name: 'Save' }).click()
  await expect(form(page)).toHaveCount(0)
  expect((await correctedIn(bench, page, 'easel', run)).map(({ was, now }) => [was, now])).toEqual([['l2', '72'], ['72', '12']])
  await other.close()
})

test('who may look and who may correct: an auditor looks only, and a person of another area finds nothing', async ({ browser, bench }) => {
  const made = await bench.tell('files', { area: 'frieze', files: [{ name: 'note.png', pages: [['Pumps | l2?']] }] })
  const auditor = await browser.newContext({ locale: 'en-GB' })
  await bench.signInAs(auditor, 'Anna', { frieze: ['auditor'] })
  const page = await auditor.newPage()
  await page.goto(addressOf(bench, 'frieze', made))
  await page.getByRole('button', { name: 'l2', exact: true }).click()
  await expect(form(page)).toContainText('An operator, or whoever is asked about this case, says what stands there.')
  await expect(form(page).getByRole('textbox')).toHaveCount(0)
  await expectAccessible(page)
  const base = `${bench.address}/api/v1/areas/frieze`
  const word = `files/${made.files[0]}/pages/1/words/2`
  const say = (context: BrowserContext) => context.request.post(`${base}/${word}`, { headers: { origin: new URL(bench.address).origin }, data: { was: 'l2', since: null, now: '12' } })
  expect((await say(auditor)).status()).toBe(403)
  await auditor.close()
  // a role that reads no values of a case hears that there is a file, and gets nothing of it
  for (const role of ['administrator', 'approver', 'builder']) {
    const context = await browser.newContext({ locale: 'en-GB' })
    await bench.signInAs(context, 'Ben', { frieze: [role] })
    for (const path of [`files/${made.files[0]}`, `files/${made.files[0]}/content`, `files/${made.files[0]}/pages`, `files/${made.files[0]}/pages/1`, `files/${made.files[0]}/pages/1/picture`]) expect((await context.request.get(`${base}/${path}`)).status(), `${role}: ${path}`).toBe(404)
    expect((await say(context)).status()).toBe(404)
    const theirs = await context.newPage()
    await theirs.goto(addressOf(bench, 'frieze', made))
    await expect(theirs.getByRole('main')).toContainText('1 file belongs to this case, and your role does not open it.')
    await expect(theirs.locator('body')).not.toContainText('note.png')
    await expectAccessible(theirs)
    await context.close()
  }
  // somebody without a role for runs does not even hear that there is this one
  for (const role of ['employee', 'frieze-lead']) {
    const context = await browser.newContext({ locale: 'en-GB' })
    await bench.signInAs(context, 'Eve', { frieze: [role] })
    for (const path of [`runs/${made.run}/files`, `files/${made.files[0]}/pages/1`]) expect((await context.request.get(`${base}/${path}`)).status(), `${role}: ${path}`).toBe(404)
    await context.close()
  }
  const stranger = await browser.newContext({ locale: 'en-GB' })
  await bench.signInAs(stranger, 'Grace', { easel: ['operator', 'administrator'] })
  for (const path of [`runs/${made.run}/files`, `files/${made.files[0]}/pages`, `files/${made.files[0]}/pages/1`, `files/${made.files[0]}/pages/1/picture`]) expect((await stranger.request.get(`${base}/${path}`)).status(), path).toBe(404)
  expect((await say(stranger)).status()).toBe(404)
  const theirs = await stranger.newPage()
  await theirs.goto(addressOf(bench, 'frieze', made))
  await expect(theirs.getByRole('heading', { name: 'There is no such area, or you have no role in it' })).toBeVisible()
  await expect(theirs.locator('body')).not.toContainText('note.png')
  await stranger.close()
})

test('the line is gone, the Runtime makes a mistake, and the sign-in ends: what was written stays', async ({ context, bench }) => {
  const { page, run } = await open(bench, context, { area: 'mosaic', files: [{ name: 'note.png', pages: [['Pumps | l2?', 'Hoses | 3O?']] }] })
  await drawn(page)
  await page.getByRole('button', { name: 'l2', exact: true }).click()
  const field = form(page).getByLabel('What stands there?')
  await field.fill('12')
  await lookedAt(page)
  const WORDS = /\/words\/\d+$/
  // no answer, and nothing was done
  await page.route(WORDS, (route) => route.abort())
  await form(page).getByRole('button', { name: 'Save' }).click()
  await expect(form(page).getByRole('alert')).toContainText('No answer came')
  await expect(field).toHaveValue('12')
  await expectAccessible(page)
  // a mistake of the Runtime
  await page.unrouteAll()
  await page.route(WORDS, (route) => route.fulfill({ status: 500, json: { error: { code: 'internal', message: 'No.', requestId: 'r-7' } } }))
  await form(page).getByRole('button', { name: 'Save' }).click()
  await expect(form(page)).toContainText('r-7')
  await expect(field).toHaveValue('12')
  // signed out in the middle
  await page.unrouteAll()
  const signIn = await signInEnds(page)
  await form(page).getByRole('button', { name: 'Save' }).click()
  await expect(page.getByRole('dialog', { name: 'You are signed out' })).toBeVisible()
  await signIn()
  await expect(page.getByRole('dialog')).toBeHidden()
  // it is done with the first press after that, or by the page itself, and once
  await expect(async () => {
    const save = form(page).getByRole('button', { name: 'Save' })
    // the next word has no such button, as long as nobody has written anything else there
    if ((await save.isVisible()) && (await save.isEnabled({ timeout: 200 }))) await save.click({ timeout: 300 })
    await expect(field).toHaveValue('3O', { timeout: 500 })
  }).toPass({ timeout: 15_000 })
  expect(await correctedIn(bench, page, 'mosaic', run)).toHaveLength(1)
  // the answer gets lost after it was done: the page finds out by itself
  await page.unrouteAll()
  await page.route(WORDS, async (route) => {
    await route.fetch()
    await route.abort()
  })
  await field.fill('30')
  await lookedAt(page)
  await form(page).getByRole('button', { name: 'Save' }).click()
  await expect(form(page)).toHaveCount(0)
  await expect(page.getByText('Every word of this page is sure or was checked.', { exact: true })).toBeVisible()
  expect((await correctedIn(bench, page, 'mosaic', run)).map(({ now }) => now)).toEqual(['12', '30'])
})

test('each answer takes long: the page says that it waits, and a page that cannot be drawn has a button to try again', async ({ context, bench }) => {
  const made = await bench.tell('files', { area: 'mosaic', files: [{ name: 'note.png', pages: [['Pumps | l2?']] }] })
  await bench.signInAs(context, 'Olga', { mosaic: ['operator'] })
  const page = await context.newPage()
  let isSlow = true
  await page.route(/\/files(\/|$)/, async (route) => {
    if (route.request().resourceType() !== 'document' && isSlow) await new Promise((done) => setTimeout(done, 1500))
    await route.continue().catch(() => {})
  })
  await page.goto(addressOf(bench, 'mosaic', made))
  await expect(page.getByText('The page is being drawn …')).toBeVisible({ timeout: 10_000 })
  await expect(paper(page)).toBeVisible({ timeout: 10_000 })
  isSlow = false
  await page.unrouteAll()
  await page.route(/\/picture/, (route) => route.fulfill({ status: 503, json: { error: { code: 'busy', message: 'Later.', requestId: 'r-3' } } }))
  await page.reload()
  await expect(page.getByText('This page cannot be shown here.')).toBeVisible()
  // the words are there without it
  await expect(page.getByRole('button', { name: 'l2', exact: true })).toBeVisible()
  await expectAccessible(page)
  await page.unrouteAll()
  await page.getByRole('button', { name: 'Try again' }).click()
  await drawn(page)
  // the list of the files does not come
  await page.route(/\/runs\/[^/]+\/files/, (route) => (route.request().resourceType() === 'document' ? route.continue() : route.fulfill({ status: 500, json: { error: { code: 'internal', message: 'No.', requestId: 'r-4' } } })))
  await page.reload()
  await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible()
  await page.unrouteAll()
  await page.getByRole('button', { name: 'Try again' }).click()
  await drawn(page)
})

test('pages that nobody could read, an empty one, and a PDF of which only the first page has a text', async ({ context, bench }) => {
  // the pages are really read, while other tests want the same processors
  test.slow()
  const { page, run, files } = await open(bench, context, {
    area: 'mural',
    files: [
      { name: 'by hand.webp', base64: picture('hand.webp'), pages: { real: [1] } },
      { name: 'back.webp', base64: picture('empty.webp'), pages: { real: [1] } },
      { name: 'invoice.tif', base64: picture('two-pages.tif'), pages: { real: [1, 2] } },
      { name: 'plain.png' },
      { name: 'list.csv', base64: Buffer.from('a,b\n1,2\n').toString('base64') },
    ],
    gives: { total: '24782.30', number: 'RE501645', missing: 'XX-9999' },
  })
  await expect(row(page, 'by hand.webp')).toContainText('1 page could not be read')
  await expect(row(page, 'by hand.webp')).toContainText('Look')
  await expect(shown(page, 'by hand.webp')).toContainText('Most of what stands here cannot be read for sure, such as handwriting.')
  await drawn(page)
  // the lines would hide what the person has to read
  await expect(paper(page).locator('.paper-unsure')).toHaveCount(0)
  await expectAccessible(page)
  await row(page, 'back.webp').getByRole('link').click()
  await expect(shown(page, 'back.webp')).toContainText('Nothing stands on this page.')
  await expect(row(page, 'back.webp')).toContainText('No text stands on it')
  await expect(shown(page, 'back.webp')).not.toContainText('Press a word')
  // two pages, and the address says which one is shown
  await row(page, 'invoice.tif').getByRole('link').click()
  const invoice = shown(page, 'invoice.tif')
  await expect(row(page, 'invoice.tif')).toContainText('Scan, 2 pages, text recognised')
  await expect(invoice).toContainText('Page 1 of 2')
  await expect(invoice.getByRole('button', { name: 'Page before' })).toBeDisabled()
  await expect(invoice.getByRole('button', { name: /total 24782.30/ })).toBeVisible()
  await expect(invoice).not.toContainText('XX-9999')
  await invoice.getByRole('button', { name: 'Next page' }).click()
  await expect(page).toHaveURL(new RegExp(`/runs/${run}/files/${files[2]}/2$`))
  await expect(invoice).toContainText('Page 2 of 2')
  await expect(paper(page, /^Page 2 of/)).toBeVisible()
  await page.goBack()
  await expect(invoice).toContainText('Page 1 of 2')
  await page.goForward()
  await expect(invoice).toContainText('Page 2 of 2')
  await page.reload()
  await expect(invoice).toContainText('Page 2 of 2')
  // nobody has read this one yet
  await row(page, 'plain.png').getByRole('link').click()
  await expect(shown(page, 'plain.png')).toContainText('Nobody had to recognise the words of this page')
  await row(page, 'list.csv').getByRole('link').click()
  await expect(shown(page, 'list.csv')).toContainText('CSV file')
  const [download] = await Promise.all([context.waitForEvent('download'), shown(page, 'list.csv').getByRole('link', { name: 'Save the file' }).click()])
  expect(download.suggestedFilename()).toBe('list.csv')
  // an address with a page or a file that is not there
  await page.goto(`${addressOf(bench, 'mural', { run, files }, '2')}/9`)
  await expect(page.getByText('There is no picture of this page.')).toBeVisible()
  await page.goto(`${bench.address}/areas/mural/runs/${run}/files/file-00000000-0000-7000-8000-000000000000`)
  await expect(cameIn(page)).toBeVisible()
  await expect(page.getByRole('main')).toContainText('This file is not here. It was deleted, it does not belong to this case')
})

test('a thousand files are there in a second and can be searched; a run without one says so; and without the part there is no tab', { tag: '@speed' }, async ({ context, bench }) => {
  await bench.asWritten('north')
  test.slow()
  const { page, run } = await open(bench, context, { area: 'fresco', files: [{ name: 'note.png', pages: [['Pumps | l2?']] }, { name: 'receipt.png' }], many: 998 })
  await expect(cameIn(page).getByRole('listitem').first()).toBeVisible()
  await expectAccessible(page)
  const times: number[] = []
  for (let i = 0; i < 20; i++) {
    const began = Date.now()
    await page.goto(`${bench.address}/areas/fresco/runs/${run}/files`)
    await expect(cameIn(page).getByRole('listitem').first()).toBeVisible()
    times.push(Date.now() - began)
  }
  times.sort((a, b) => a - b)
  test.info().annotations.push({ type: 'p95', description: `${times[18]} ms` })
  console.log(`1,000 files: median ${times[9]} ms, p95 ${times[18]} ms`)
  expect(times[18]!).toBeLessThan(1000)
  await cameIn(page).getByRole('searchbox').fill('RECEIPT 77')
  await expect(cameIn(page)).toContainText('11 files have this in their names')
  await expect(cameIn(page).getByRole('listitem')).toHaveCount(11)
  await cameIn(page).getByRole('searchbox').fill('nothing of this kind')
  await expect(cameIn(page)).toContainText('0 files have this in their names')
  await expectAccessible(page)

  const none = await open(bench, context, { area: 'fresco', files: [] })
  await expect(none.page.getByRole('main')).toContainText('No file belongs to this case')
  await expectAccessible(none.page)
  const { id } = await bench.tell('run', { area: 'north' })
  await bench.signInAs(context, 'Nils', { north: ['operator'] })
  const without = await context.newPage()
  await without.goto(`${bench.address}/areas/north/runs/${id}`)
  await expect(without.getByRole('link', { name: 'Steps' })).toBeVisible()
  await expect(tabs(without).getByRole('link', { name: 'Files' })).toHaveCount(0)
})

test('on a phone in German, and at twice the size: names and values break, nothing moves sideways, and a thumb hits every button', async ({ browser, bench }) => {
  const made = await bench.tell('files', { area: 'gazette', files: [{ name: LONG, pages: [['Pumpen | l2?', 'Bestellung PO-88213']] }], gives: { orderNumber: 'PO-88213', note: 'x'.repeat(280) } })
  for (const [width, height, colorScheme] of [[390, 740, 'light'], [320, 740, 'dark'], [640, 450, 'light']] as const) {
    const context = await phone(browser, { viewport: { width, height }, colorScheme })
    await bench.signInAs(context, 'Mia', { gazette: ['operator'] })
    const page = await context.newPage()
    await page.goto(addressOf(bench, 'gazette', made))
    await expect(cameIn(page, 'Was hereinkam')).toContainText(LONG)
    await expect(cameIn(page, 'Was hereinkam')).toContainText('1 Wort zu prüfen')
    await expect(paper(page, /^Seite 1 von/)).toBeVisible()
    await page.getByRole('button', { name: 'l2', exact: true }).tap()
    await expect(page.getByLabel('Was steht dort?')).toBeFocused()
    await page.getByRole('button', { name: /orderNumber/ }).tap()
    await expect(page.getByText('Zeile 2: Bestellung PO-88213')).toBeVisible()
    await page.getByRole('button', { name: 'Größer zeigen' }).tap()
    await fits(page)
    await expectAccessible(page)
    for (const button of await page.getByRole('main').getByRole('button').all()) expect((await button.boundingBox())!.height, await button.innerText()).toBeGreaterThan(THUMB)
    await context.close()
  }
})

test('whoever decides about an action looks at the letter on the same page, and sees where the amount stands', async ({ context, bench }) => {
  const made = await bench.tell('files', { area: 'almanac', files: [{ name: 'letter.png', pages: [['Invoice INV-1012', 'Please pay back 1.500,01? EUR']] }, { name: 'list.csv', base64: Buffer.from('a,b\n').toString('base64') }] })
  const { id } = await bench.tell('ask', { area: 'almanac', run: made.run, role: 'almanac-lead', input: { invoice_id: 'INV-1012', amount: '1500.01', currency: 'EUR' }, amount: { value: '1500.01', currency: 'EUR' } })
  await bench.signInAs(context, 'Ada', { almanac: ['almanac-lead'] })
  const page = await context.newPage()
  await page.goto(`${bench.address}/areas/almanac/inbox/${id}`)
  await settled(page)
  const files = page.getByRole('region', { name: 'The files it began with' })
  await expect(files.getByRole('listitem').first()).toContainText('Text recognised, 85% sure · 1 word to check')
  await expect(files.getByRole('button', { name: /Look at the pages/ })).toHaveCount(1)
  await files.getByRole('button', { name: 'Look at the pages: letter.png' }).click()
  await expect(files.getByRole('img', { name: 'Page 1 of letter.png' })).toBeVisible()
  await files.getByRole('button', { name: /amount 1500.01/ }).click()
  await expect(files).toContainText('Line 2: Please pay back 1.500,01 EUR')
  await expect(files.getByRole('button', { name: /amount 1500.01/ })).toContainText('not sure')
  await expectAccessible(page)
  // the person who is asked may say what stands there
  await files.getByRole('button', { name: '1.500,01', exact: true }).click()
  await lookedAt(page)
  await form(page).getByRole('button', { name: 'It is right' }).click()
  await expect(files).toContainText('Every word of this page is sure or was checked.')
  // the same in German: the names of the buttons begin with what stands on them
  await page.getByRole('combobox', { name: 'Language' }).selectOption('Deutsch')
  await expect(page.getByRole('button', { name: 'Seiten schließen: letter.png' })).toBeVisible()
  await expectAccessible(page)
  await page.getByRole('combobox', { name: 'Sprache' }).selectOption('English')
  await files.getByRole('button', { name: 'Close the pages: letter.png' }).click()
  await expect(files.getByRole('img')).toHaveCount(0)
  await expect(page.getByRole('button', { name: /Book the refund/ })).toBeVisible()
})

test('files of an office: what is in each one, what an agent did not get of it, and the one to look at is open', async ({ context, browser, bench }) => {
  const readable = (name: string): string => readFileSync(resolve(import.meta.dirname, '../../../packages/file-readers/src/__tests__/fixtures', name)).toString('base64')
  const files = [
    { name: 'order lines.xlsx', base64: readable('customers.xlsx'), read: { why: null, holds: [{ what: 'sheets', count: 4 }, { what: 'rows', count: 212 }, { what: 'formulas', count: 30 }], noticed: [{ code: 'hidden_sheets', count: 1 }, { code: 'comments', count: 2 }] } },
    { name: 'quarter.pptx', base64: readable('slides-notes.pptx'), read: { why: null, holds: [{ what: 'slides', count: 18 }, { what: 'notes', count: 3 }], noticed: [] } },
    { name: 'year.xlsx', base64: readable('pricing.xlsx'), read: { why: null, holds: [{ what: 'sheets', count: 1 }, { what: 'rows', count: 200_000 }], noticed: [{ code: 'cells_left_out', count: 1 }] } },
    { name: 'prices.xlsx', base64: readable('locked/pricing.xlsx'), read: { why: 'password', holds: [], noticed: [] } },
    { name: 'later.csv', base64: Buffer.from('a,b\n1,2\n').toString('base64') },
  ]
  const { page, run, files: ids } = await open(bench, context, { area: 'ledger', files })
  await expect(row(page, 'order lines.xlsx')).toContainText('4 sheets, 212 rows, formulas read as values · 1 hidden sheet')
  await expect(row(page, 'order lines.xlsx')).toContainText('Read')
  await expect(row(page, 'quarter.pptx')).toContainText('18 slides, with notes')
  await expect(row(page, 'year.xlsx')).toContainText('1 sheet, 200,000 rows · too long, cells are missing')
  await expect(row(page, 'prices.xlsx')).toContainText(/Excel file · \d+ kB · opens only with a password/)
  for (const name of ['year.xlsx', 'prices.xlsx']) await expect(row(page, name)).toContainText('Look')
  // nobody has read this one, so it says neither
  await expect(row(page, 'later.csv')).not.toContainText(/Look|Read/)
  // the first one to look at is open, and says all that the agent hears
  await expect(shown(page, 'year.xlsx')).toContainText('In the file: 1 sheet, 200,000 rows.')
  await expect(shown(page, 'year.xlsx').getByRole('listitem')).toHaveText(['too long, cells are missing'])
  await expectAccessible(page)
  await row(page, 'order lines.xlsx').getByRole('link').click()
  const order = shown(page, 'order lines.xlsx')
  await expect(order.getByRole('heading', { name: 'What an agent reads' })).toBeVisible()
  await expect(order).toContainText('An agent gets the text of this file.')
  await expect(order.getByRole('listitem')).toHaveText(['1 hidden sheet', '2 comments'])
  await row(page, 'prices.xlsx').getByRole('link').click()
  await expect(shown(page, 'prices.xlsx')).toContainText('A password is needed to open it, so an agent cannot read it.')
  await row(page, 'later.csv').getByRole('link').click()
  await expect(page.getByRole('region', { name: 'The first rows of later.csv' }).getByRole('row')).toHaveText([/Row\s*A\s*B/, /1\s*a\s*b/, /2\s*1\s*2/])
  // the story of the run says it in sentences
  await page.getByRole('link', { name: 'What happened' }).click()
  await expect(page.getByRole('main')).toContainText('A file came with the run, and no agent gets a text of it: opens only with a password.')

  const small = await phone(browser, { viewport: { width: 320, height: 740 }, colorScheme: 'dark' })
  await bench.signInAs(small, 'Mia', { ledger: ['operator'] })
  const theirs = await small.newPage()
  await theirs.goto(addressOf(bench, 'ledger', { run, files: ids }, '0'))
  await expect(cameIn(theirs, 'Was hereinkam')).toContainText('4 Blätter, 212 Zeilen, Formeln als Werte gelesen · 1 ausgeblendetes Blatt')
  await expect(shown(theirs, 'order lines.xlsx')).toContainText('Was ein Agent liest')
  await fits(theirs)
  await expectAccessible(theirs)
  await small.close()
})

test('a PDF with files: the PDF itself comes first, and a photo that is attached to it can be looked at by its name', async ({ context, browser, bench }) => {
  const attached = [{ name: 'site <b>photo<i>.jpg', base64: picture('receipt-dark.jpg') }, { name: 'factur-x.xml', base64: Buffer.from('<Invoice/>').toString('base64') }]
  const read = { why: null, holds: [{ what: 'pages', count: 1 }, { what: 'files', count: 2 }], noticed: [] }
  await listen(context)
  const { page, run, files: ids } = await open(bench, context, { area: 'ledger', files: [{ name: 'tender.pdf', attached, read }, { name: 'plain.pdf', attached: attached.slice(1), read }] })
  await expect(row(page, 'tender.pdf')).toContainText('1 page, 2 files inside')
  const tender = shown(page, 'tender.pdf')
  const choose = tender.getByRole('combobox', { name: 'This PDF, and 1 file attached to it with pages to look at:' })
  await expect(choose).toHaveValue('1')
  await expect(choose.getByRole('option')).toHaveText(['The PDF itself', 'site <b>photo<i>.jpg'])
  await drawn(page)
  await choose.selectOption({ index: 1 })
  await expect(paper(page, /^Page 2 of/)).toBeVisible()
  const heard = async (): Promise<string[]> => (await heardOn(page)).filter(({ by }) => by === 'voice').map(({ text }) => text)
  await expect.poll(heard).toContain('site <b>photo<i>.jpg is shown.')
  await expect(tender.getByRole('button', { name: 'Next page' })).toBeDisabled()
  await choose.selectOption({ index: 0 })
  await expect(paper(page, /^Page 1 of/)).toBeVisible()
  await expect.poll(heard).toContain('The PDF itself is shown.')
  await expectAccessible(page)
  // the data of an invoice has no page, so there is nothing to choose
  await page.goto(addressOf(bench, 'ledger', { run, files: ids }, '1'))
  await drawn(page)
  await expect(shown(page, 'plain.pdf').getByRole('combobox')).toHaveCount(0)

  const small = await phone(browser, { viewport: { width: 320, height: 740 }, colorScheme: 'dark' })
  await bench.signInAs(small, 'Mia', { ledger: ['operator'] })
  const theirs = await small.newPage()
  await theirs.goto(addressOf(bench, 'ledger', { run, files: ids }, '0'))
  await expect(theirs.getByRole('combobox', { name: 'Dieses PDF und 1 angehängte Datei mit Seiten zum Ansehen:' })).toBeVisible()
  await fits(theirs)
  await expectAccessible(theirs)
  await small.close()
})

test('an archive of a claim: what is in it, which file nobody could open, and each photo in it can be looked at by its name', async ({ context, browser, bench }) => {
  const csv = Buffer.from('article,price\nlamp,3\n').toString('base64')
  const zip = [
    { name: 'photos/receipt 1.jpg', base64: picture('receipt-dark.jpg') },
    { name: 'photos/note <b>two</b>.jpg', base64: picture('photo-24.jpg') },
    { name: 'prices.csv', base64: csv },
    { name: 'secret.csv', base64: csv, hasPassword: true },
  ]
  const read = { why: null, holds: [{ what: 'files', count: 4 }], noticed: [{ code: 'files_password', count: 1 }] }
  const files = [
    { name: 'receipts.zip', zip, pages: [['Lamp | 12,00', 'Total | 12,00'], ['Pump | l2?', 'Hose | 4']], read },
    { name: 'too much.zip', zip: zip.slice(2, 3), read: { why: 'archive_size', holds: [], noticed: [] } },
  ]
  await listen(context)
  const { page, run, files: ids } = await open(bench, context, { area: 'ledger', files })
  await expect(row(page, 'receipts.zip')).toContainText('4 files inside · Text in 2 pictures recognised, 87% sure · 1 word to check · 1 file has a password')
  await expect(row(page, 'receipts.zip')).toContainText('Look')
  await expect(row(page, 'too much.zip')).toContainText('too much is in it, so nobody opens it')
  const claim = shown(page, 'receipts.zip')
  await expect(claim).toContainText('In the file: 4 files inside.')
  await expect(claim).not.toContainText('opens only with a password')
  const choose = claim.getByRole('combobox', { name: '2 files in it have pages to look at:' })
  await expect(choose).toHaveValue('1')
  await expect(choose.getByRole('option')).toHaveText(['photos/receipt 1.jpg', 'photos/note <b>two</b>.jpg'])
  await drawn(page)
  await choose.selectOption({ index: 1 })
  await expect(paper(page, /^Page 2 of/)).toBeVisible()
  await expect(claim.getByRole('button', { name: 'l2', exact: true })).toBeVisible()
  await expect.poll(async () => (await heardOn(page)).filter(({ by }) => by === 'voice').map(({ text }) => text)).toContain('photos/note <b>two</b>.jpg is shown.')
  await expect(page).toHaveURL(new RegExp(`${ids[0]}/2$`))
  await expectAccessible(page)

  const small = await phone(browser, { viewport: { width: 320, height: 740 }, colorScheme: 'dark' })
  await bench.signInAs(small, 'Mia', { ledger: ['operator'] })
  const theirs = await small.newPage()
  await theirs.goto(addressOf(bench, 'ledger', { run, files: ids }, '0'))
  await expect(cameIn(theirs, 'Was hereinkam')).toContainText('4 Dateien darin · Text in 2 Bildern erkannt')
  await expect(theirs.getByRole('combobox', { name: '2 Dateien darin haben Seiten zum Ansehen:' })).toBeVisible()
  await fits(theirs)
  await expectAccessible(theirs)
  await small.close()
})

for (const name of ['Parts are missing.eml', 'Parts are missing.msg']) test(`a saved email with a screenshot in its text, ${name.slice(-4)}: the picture is a file of the email, its words are read, and the logo of the signature is nowhere`, async ({ context, bench }) => {
  const html = `<p>The van brought this note, and two parts are missing:</p><p><img width="600" height="800" src="cid:image001.jpg"></p><p>Mia</p><p><img width="100" height="40" src="cid:image002.png"></p>`
  // the logo is 100 by 40 dots, as its first bytes say
  const logo = Buffer.from('89504e470d0a1a0a0000000d494844520000006400000028080600000000000000', 'hex').toString('base64')
  const email = { subject: 'Parts are missing', html, pictures: [{ name: 'image001.jpg', base64: picture('delivery-note.jpg') }, { name: 'image002.png', base64: logo }] }
  const read = { why: null, holds: [{ what: 'files', count: 1 }], noticed: [] }
  const { page } = await open(bench, context, { area: 'ledger', files: [{ name, email, pages: { real: [1] }, read }] })
  await expect(row(page, name)).toContainText(/1 file inside · Text in 1 picture recognised, \d\d% sure/)
  const mail = shown(page, name)
  await drawn(page)
  await expect(mail).toContainText('image001.jpg')
  await expect(mail).not.toContainText('image002.png')
  await expect(mail.getByRole('heading', { name: '1 word to check' })).toBeVisible()
  await expectAccessible(page)
})
