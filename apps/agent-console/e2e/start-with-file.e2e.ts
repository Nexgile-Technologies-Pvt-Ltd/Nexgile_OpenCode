/** A person starts a run with files (#2022): drops or chooses them, sees how far each is and what a look into it has found, and the run begins with all of them. */
import type { Browser, BrowserContext, BrowserContextOptions, Locator, Page, Request, Route } from '@playwright/test'
import { mkdir, readFile, truncate, writeFile } from 'node:fs/promises'
import { expectAccessible } from './support/axe.ts'
import { type Bench, expect, test, TOO_LARGE_FOR_NGINX } from './support/bench.ts'
import { fits, THUMB } from './support/fits.ts'
import { heardOn, listen } from './support/heard.ts'
import { settled } from './support/settled.ts'
import { signInEnds } from './support/sign-in-ends.ts'
import { walkTo } from './support/walk.ts'

const MB = 1024 * 1024
const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
const FIELDS = `    invoice: { type: string, format: file, title: Invoice, types: [application/pdf, "image/*", ${XLSX}] }
    papers: { type: array, title: Papers, maxItems: 30, items: { type: string, format: file } }
    small: { type: string, format: file, title: Small one, types: [text/plain], max_bytes: 1000 }
`
const ROWS = `    parts: { type: array, title: Parts, items: { type: object, title: Part, properties: { name: { type: string, title: Name }, photo: { type: string, format: file, title: Photo, types: ["image/*"] } }, required: [name] } }
`
const FORM = { triggers: '- { id: desk, kind: manual, title: At the desk }', more: FIELDS, needs: 'order, invoice', testInput: { order: 'A-1', invoice: 'file-1' }, about: 'Reads the invoice and compares it with the order.' }

type Chosen = { name: string; mimeType: string; buffer: Buffer }
const pdf = (name = 'invoice-88213.pdf', size = 1200): Chosen => ({ name, mimeType: 'application/pdf', buffer: Buffer.concat([Buffer.from('%PDF-1.7\n1 0 obj\n<< /Type /Catalog >>\nendobj\n'), Buffer.alloc(Math.max(0, size - 46), 0x20)]) })
const jpeg = (name = 'photo of the delivery note.jpg'): Chosen => ({ name, mimeType: 'image/jpeg', buffer: Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from('\0\x10JFIF\0'), Buffer.alloc(4000)]) })
const text = (name: string, words = 'Dear all'): Chosen => ({ name, mimeType: 'text/plain', buffer: Buffer.from(words) })
/** In parts: with the whole of it in here, a program for viruses would take this file away from whoever has the repository. */
const VIRUS = ['X5O!P%@AP[4\\PZX54(P^)7CC)7}$', 'EICAR-STANDARD-ANTIVIRUS-TEST-FILE', '!$H+H*'].join('')

async function open(bench: Bench, context: BrowserContext, area: string, form: object = FORM, roles = ['operator'], name = 'Mia'): Promise<Page> {
  await bench.tell('starts', { area, ...form })
  await bench.signInAs(context, name, { [area]: roles })
  const page = await context.newPage()
  await page.goto(`${bench.address}/areas/${area}/starts/orders.returns.desk`)
  await settled(page)
  return page
}
const startButton = (page: Page) => page.getByRole('button', { name: 'Start the run' })
const field = (page: Page, name: string): Locator => page.getByRole('group', { name: new RegExp(`^${name}`) })
const row = (page: Page, name: string): Locator => page.getByRole('listitem').filter({ hasText: name })
const choose = (page: Page, name: string, files: Chosen | Chosen[]) => field(page, name).locator('[data-chooser]').setInputFiles(files)
const clean = (page: Page, name: string) => expect(row(page, name)).toContainText('No virus found')
const LENGTH = 'x-length-of-piece'
const isPiece = (request: Request): boolean => request.method() === 'PATCH' && /\/files\/file-/.test(request.url())

/** Files that a person drags from another program over this part of the page. */
async function drop(place: Locator, files: Array<{ name: string; type: string; text: string }>): Promise<void> {
  const data = await place.page().evaluateHandle((all) => {
    const transfer = new DataTransfer()
    for (const { name, type, text } of all) transfer.items.add(new File([text], name, { type }))
    return transfer
  }, files)
  await place.dispatchEvent('dragover', { dataTransfer: data })
  await place.dispatchEvent('drop', { dataTransfer: data })
}

async function begun(page: Page, bench: Bench, area: string): Promise<{ input: any; given: any[] }> {
  await expect(page).toHaveURL(/\/runs\/[0-9a-f-]{36}$/)
  const run = page.url().split('/').at(-1)!
  const eventsOf = async (): Promise<any[]> => (await (await page.request.get(`${bench.address}/api/v1/areas/${area}/runs/${run}/events`)).json()).events
  // a worker takes it in a moment
  await expect.poll(async () => (await eventsOf()).some(({ event }) => event.type === 'run.finished')).toBe(true)
  const events = await eventsOf()
  return { input: events[0].event.input, given: events.map(({ event }: any) => event).filter(({ type }: any) => type === 'file.given') }
}

test('with an invoice and a photo: each says how far it is and what was found, and the run begins with both', async ({ context, bench }) => {
  await listen(context)
  const page = await open(bench, context, 'silo')
  await expect(field(page, 'Invoice')).toContainText('A PDF, a picture, or an Excel file · up to 25 MB')
  await expect(page.getByRole('button', { name: /^Take a photo/ })).toHaveCount(0)
  await expect(field(page, 'Papers')).toContainText('Any file that is no program · up to 25 MB · 30 files at most')
  await expect(field(page, 'Invoice')).toHaveAccessibleDescription('ClamAV looks for viruses in each file.')
  await expectAccessible(page)
  await page.getByLabel('order').fill('B-1')

  // half of it is there: the run cannot begin yet
  let letOn = (): void => {}
  const half = new Promise<void>((done) => (letOn = done))
  let pieces = 0
  await page.route(/\/files\/file-[^/]+\?from=/, async (route) => {
    if (++pieces === 2) await half
    await route.continue()
  })
  await choose(page, 'Invoice', pdf('invoice-88213.pdf', 500 * 1024))
  await expect(row(page, 'invoice-88213.pdf')).toContainText('51%')
  await expect(startButton(page)).toBeDisabled()
  await expect(startButton(page)).toHaveAccessibleDescription('Can be pressed when all files are there.')
  // Enter in another field does not begin it either
  await page.getByLabel('pieces').fill('2')
  await page.getByLabel('pieces').press('Enter')
  await expectAccessible(page)
  letOn()
  await clean(page, 'invoice-88213.pdf')
  await expect(row(page, 'invoice-88213.pdf')).toContainText('512 kB · PDF')
  await expect(page.getByText('Can be pressed when all files are there.')).toHaveCount(0)
  // only one fits, so there is no place for another one
  await expect(field(page, 'Invoice').getByRole('button', { name: 'Choose a file' })).toHaveCount(0)
  await choose(page, 'Papers', [jpeg(), text('note.txt')])
  await clean(page, 'photo of the delivery note.jpg')
  await clean(page, 'note.txt')
  await expect.poll(async () => (await heardOn(page)).filter(({ by }) => by === 'voice').map(({ text: words }) => words)).toEqual(['invoice-88213.pdf is here. No virus found.', '2 files are here. No virus found.'])
  await expectAccessible(page)
  await page.emulateMedia({ colorScheme: 'dark' })
  await expectAccessible(page)
  await page.emulateMedia({ colorScheme: 'light' })

  await startButton(page).dblclick()
  const { input, given } = await begun(page, bench, 'silo')
  expect(given.map(({ field: place, name, mediaType, lookedBy }) => [place, name, mediaType, lookedBy])).toEqual([
    ['invoice', 'invoice-88213.pdf', 'application/pdf', 'ClamAV'], ['papers.1', 'photo of the delivery note.jpg', 'image/jpeg', 'ClamAV'], ['papers.2', 'note.txt', 'text/plain', 'ClamAV'],
  ])
  expect(input).toEqual({ order: 'B-1', pieces: 2, invoice: given[0].file, papers: [given[1].file, given[2].file] })
  const content = await page.request.get(`${bench.address}/api/v1/areas/silo/files/${given[2].file}/content`)
  expect([content.headers()['content-type'], await content.text()]).toEqual(['application/octet-stream', 'Dear all'])
  // the page has let go of them and has deleted none
  expect((await page.request.get(`${bench.address}/api/v1/areas/silo/files/${given[0].file}`)).status()).toBe(200)
})

test('whoever decides about an action of the run opens the invoice and the photo from the approval, on a phone too, and nobody else does', async ({ context, browser, bench }) => {
  await bench.asWritten('granary')
  const page = await open(bench, context, 'granary')
  await page.getByLabel('order').fill('B-2')
  await choose(page, 'Invoice', pdf())
  await choose(page, 'Papers', { ...text('note.txt'), name: 'n\u00e4chste <b>Notiz mit einem sehr langen Namen ohne Ende und ohne Punkt.txt' })
  await clean(page, 'invoice-88213.pdf')
  await clean(page, 'Notiz')
  await startButton(page).click()
  const { given } = await begun(page, bench, 'granary')
  const run = page.url().split('/').at(-1)!
  // the run is over, so what still waits stands in two that it has started
  const small = { area: 'granary', inside: { run, input: { invoice: given[0].file, papers: [given[1].file] } }, role: 'granary-lead', together: 'They are all small.' }
  const { id } = await bench.tell('ask', small)
  await bench.tell('ask', { ...small, title: 'Book the second refund' })
  const { id: plain } = await bench.tell('ask', { area: 'granary', role: 'granary-lead' })

  const other = await browser.newContext({ locale: 'en-GB', viewport: { width: 320, height: 800 } })
  await bench.signInAs(other, 'Ada', { granary: ['granary-lead'] })
  const theirs = await other.newPage()
  await theirs.goto(`${bench.address}/areas/granary/inbox/${id}`)
  await settled(theirs)
  const files = theirs.getByRole('region', { name: 'The files it began with' })
  await expect(files.getByRole('listitem')).toHaveCount(2)
  await expect(files.getByRole('listitem').first()).toHaveText('invoice-88213.pdfPDF · 1 kB · given by Mia · ClamAV found no virus in itLook at the pages')
  await fits(theirs)
  await expectAccessible(theirs)
  const [download] = await Promise.all([other.waitForEvent('download'), files.getByRole('link', { name: /Notiz/ }).click()])
  expect(await readFile(await download.path(), 'utf8')).toBe('Dear all')
  expect(theirs.url()).toBe(`${bench.address}/areas/granary/inbox/${id}`)
  // the same with the keyboard, and in German
  await theirs.getByRole('combobox', { name: 'Language' }).selectOption('Deutsch')
  const german = theirs.getByRole('region', { name: 'Die Dateien, mit denen es begann' })
  await expect(german.getByRole('listitem').first()).toContainText('von Mia · ClamAV hat keinen Virus darin gefunden')
  await german.getByRole('link').first().focus()
  const [again] = await Promise.all([other.waitForEvent('download'), theirs.keyboard.press('Enter')])
  expect(again.suggestedFilename()).toBe('invoice-88213.pdf')
  await fits(theirs)
  // the same stands where several are decided at once
  const others = theirs.getByRole('listitem').filter({ hasText: 'Book the second refund' })
  await others.locator('summary').click()
  await expect(others.getByRole('link', { name: 'invoice-88213.pdf' })).toBeVisible()
  await fits(theirs)
  await expectAccessible(theirs)
  // a run without a file says nothing about files
  await theirs.goto(`${bench.address}/areas/granary/inbox/${plain}`)
  await expect(theirs.getByRole('region', { name: 'Womit es geschieht' })).toBeVisible()
  await expect(theirs.getByRole('region', { name: /Dateien/ })).toHaveCount(0)
  await other.close()

  // somebody with another role gets neither the approval nor the file
  const third = await browser.newContext()
  await bench.signInAs(third, 'Nora', { granary: ['granary-desk'] })
  for (const what of [`approvals/${id}`, `files/${given[0].file}`, `files/${given[0].file}/content`]) expect((await third.request.get(`${bench.address}/api/v1/areas/granary/${what}`)).status()).toBe(404)
  await third.close()
})

test('dropped on the field; what falls beside it or is a folder harms nothing', async ({ context, bench }) => {
  const page = await open(bench, context, 'vault')
  const place = field(page, 'Papers').locator('[data-drop]')
  await drop(place, [{ name: 'one.txt', type: 'text/plain', text: 'One' }, { name: 'two.txt', type: 'text/plain', text: 'Two' }])
  await clean(page, 'one.txt')
  await clean(page, 'two.txt')
  // two for a field that takes one
  await drop(field(page, 'Invoice').locator('[data-drop]'), [{ name: 'a.pdf', type: 'application/pdf', text: '%PDF-1.7\n' }, { name: 'b.pdf', type: 'application/pdf', text: '%PDF-1.7\n' }])
  await clean(page, 'a.pdf')
  await expect(field(page, 'Invoice')).toContainText('Only one file fits here. The others were left out.')
  await expect(row(page, 'b.pdf')).toHaveCount(0)
  // a browser would open it in the place of this page
  const prevented = await page.getByRole('heading', { level: 1 }).evaluate((heading) => ['dragover', 'drop'].map((type) => {
    const dataTransfer = new DataTransfer()
    dataTransfer.items.add(new File(['x'], 'beside.html', { type: 'text/html' }))
    return !heading.dispatchEvent(new DragEvent(type, { dataTransfer, bubbles: true, cancelable: true }))
  }))
  expect(prevented).toEqual([true, true])
  // Playwright cannot drag a folder: what the browser says of one is made up here
  await place.evaluate((zone) => {
    const event = new Event('drop', { bubbles: true, cancelable: true })
    Object.assign(event, { dataTransfer: { types: ['Files'], items: [{ kind: 'file', webkitGetAsEntry: () => ({ isDirectory: true }) }], files: [new File([], 'papers')] } })
    zone.dispatchEvent(event)
  })
  await expect(field(page, 'Papers')).toContainText('A folder cannot be taken. Open it, and take the files that are in it.')
  await expect(field(page, 'Papers').getByRole('listitem')).toHaveCount(2)
  await expectAccessible(page)
  // on the narrowest phone, what became of a file stands below its name, and leaves it its place
  await page.setViewportSize({ width: 320, height: 800 })
  await fits(page)
})

test('what is not taken says why in words, is not sent, and holds nothing up', async ({ context, bench }) => {
  await listen(context)
  const page = await open(bench, context, 'cellarage')
  const sent: string[] = []
  page.on('request', (request) => request.method() !== 'GET' && request.url().includes('/files') && sent.push(request.url()))
  const says = async (where: string, file: Chosen, words: string): Promise<void> => {
    await choose(page, where, file)
    await expect(row(page, file.name)).toContainText(words)
    await expect(startButton(page)).toBeEnabled()
  }
  await says('Invoice', { name: 'prices.exe', mimeType: 'application/pdf', buffer: Buffer.concat([Buffer.from('MZ\x90\0'), Buffer.alloc(200)]) }, 'This kind of file is not taken. Take a PDF, a picture, or an Excel file.')
  // the next choice takes its place
  await says('Invoice', { ...text('letter.pdf'), mimeType: 'application/pdf' }, 'This kind of file is not taken.')
  await expect(row(page, 'prices.exe')).toHaveCount(0)
  await says('Papers', { name: 'invoice.pdf', mimeType: 'application/pdf', buffer: Buffer.concat([Buffer.from('MZ\x90\0'), Buffer.alloc(200)]) }, 'This file holds a program, and none is taken here.')
  await says('Papers', { name: 'nothing.txt', mimeType: 'text/plain', buffer: Buffer.alloc(0) }, 'This file is empty.')
  await says('Papers', { name: 'both.pdf', mimeType: 'application/pdf', buffer: Buffer.concat([Buffer.from('%PDF-1.7\n'), Buffer.from('PK\x05\x06'), Buffer.alloc(18)]) }, 'This file is two kinds of file at once')
  await says('Small one', text('large.txt', 'x'.repeat(1001)), 'This file has 1 kB. At most 1 kB are taken here.')
  expect(sent).toEqual([])
  // exactly the limit
  await choose(page, 'Small one', text('limit.txt', 'x'.repeat(1000)))
  await clean(page, 'limit.txt')
  await expect(row(page, 'large.txt')).toHaveCount(0)

  // only the Runtime can find this
  await says('Papers', text('hello.txt', VIRUS), 'A virus was found in this file. Nobody gets it.')
  await expectAccessible(page)
  await expect.poll(async () => (await heardOn(page)).filter(({ by, text: words }) => by === 'voice' && words.startsWith('hello.txt: A virus was found')).length).toBe(1)
  await page.getByLabel('order').fill('C-1')
  await startButton(page).click()
  await expect(field(page, 'Invoice')).toHaveAccessibleDescription(/This has to be filled in\.$/)
  await expect(field(page, 'Invoice').getByRole('button', { name: 'Choose a file' })).toBeFocused()
  await choose(page, 'Invoice', pdf())
  await clean(page, 'invoice-88213.pdf')
  await startButton(page).click()
  const { input, given } = await begun(page, bench, 'cellarage')
  expect(Object.keys(input).toSorted()).toEqual(['invoice', 'order', 'small'])
  expect(given.map(({ name }) => name)).toEqual(['invoice-88213.pdf', 'limit.txt'])
})

test('the line breaks at 60 %, a proxy takes no large piece, the Runtime makes a mistake: the file goes on behind what is there, and arrives whole', async ({ context, bench }) => {
  const file = pdf('large.pdf', 2 * MB)
  for (let at = 100; at < file.buffer.length; at += 1000) file.buffer.writeUInt32BE(at, at)
  // what stands between the page and the Runtime here sees no body of a piece in WebKit, so the page says how long it is
  await context.addInitScript((name) => {
    const send = window.fetch.bind(window)
    window.fetch = ((at: string | URL, how?: RequestInit) => {
      if (!(how?.body instanceof Blob)) return send(at, how)
      const headers = new Headers(how.headers)
      headers.set(name, String(how.body.size))
      return send(at, { ...how, headers })
    }) as typeof fetch
  }, LENGTH)
  const page = await open(bench, context, 'hangar')
  await page.getByLabel('order').fill('D-1')
  let isGone = false
  let mistakes = 0
  const froms: number[] = []
  await context.route(/\/api\//, async (route: Route) => {
    const request = route.request()
    if (isGone) return route.abort()
    if (!isPiece(request)) return route.continue()
    const from = Number(new URL(request.url()).searchParams.get('from'))
    froms.push(from)
    const length = Number(request.headers()[LENGTH])
    if (length > 300_000) return route.fulfill(TOO_LARGE_FOR_NGINX)
    if (from > 0 && mistakes < 2) return ++mistakes && route.fulfill({ status: 500, json: { error: { code: 'internal', message: 'No.', requestId: 'r-1' } } })
    if (from > 1.2 * MB) {
      // it is there, and nobody hears of it
      await route.fetch({ postData: file.buffer.subarray(from, from + length) })
      isGone = true
      return route.abort()
    }
    return route.continue()
  })
  await choose(page, 'Invoice', file)
  await expect.poll(() => isGone, { timeout: 20_000 }).toBe(true)
  await expect(row(page, 'large.pdf')).toContainText('The line is gone. The file goes on by itself as soon as it is back.')
  await expect(startButton(page)).toBeDisabled()
  await expectAccessible(page)
  // what the person writes meanwhile stays
  await page.getByLabel('note').fill('Two parts are missing.')
  isGone = false
  await context.unrouteAll()
  await clean(page, 'large.pdf')
  expect(new Set(froms).size).toBeGreaterThan(3)
  await startButton(page).click()
  const { input, given } = await begun(page, bench, 'hangar')
  expect(input.note).toBe('Two parts are missing.')
  const content = await page.request.get(`${bench.address}/api/v1/areas/hangar/files/${given[0].file}/content`)
  expect(Buffer.compare(await content.body(), file.buffer)).toBe(0)
})

/** An administrator lets the area take files up to 100 MB. The form of the start is open again afterwards. */
async function takes100(page: Page, bench: Bench, area: string): Promise<void> {
  await page.goto(`${bench.address}/areas/${area}/files`)
  const card = page.getByRole('region', { name: 'How much this area takes' })
  await card.getByRole('combobox', { name: 'One file' }).selectOption('100 MB')
  await card.getByRole('button', { name: 'Save' }).click()
  await page.getByLabel('Why? It stands in the record.').fill('Our plans are large.')
  await page.getByRole('dialog').getByRole('button', { name: 'Save' }).click()
  await expect(card).toContainText('Saved.')
  await page.goto(`${bench.address}/areas/${area}/starts/orders.returns.desk`)
  await settled(page)
  await expect(field(page, 'Invoice')).toContainText('up to 100 MB')
}

test('a file of 70 MB in an area that takes 100: the bar says how much is there and how long it takes, and where it went on after a break', async ({ context, bench }, info) => {
  const [large, larger] = [info.outputPath('plans-hall-2.pdf'), info.outputPath('film-of-the-hall.pdf')]
  const bytes = Buffer.alloc(70 * MB)
  for (let at = 0; at < bytes.length; at += 1000) bytes.writeUInt32BE(at, at)
  pdf().buffer.copy(bytes)
  await mkdir(info.outputDir, { recursive: true })
  await Promise.all([writeFile(large, bytes), writeFile(larger, pdf().buffer).then(() => truncate(larger, 101 * MB))])
  const page = await open(bench, context, 'planroom', FORM, ['operator', 'administrator'])
  await expect(field(page, 'Papers')).toContainText('up to 25 MB')
  await takes100(page, bench, 'planroom')
  await page.getByLabel('order').fill('D-7')

  let isGone = false
  const froms: number[] = []
  await context.route(/\/api\//, async (route: Route) => {
    if (isGone) return route.abort()
    if (!isPiece(route.request())) return route.continue()
    froms.push(Number(new URL(route.request().url()).searchParams.get('from')))
    if (froms.at(-1)! >= 0.7 * bytes.length && froms.filter((from) => from === froms.at(-1)).length === 1) isGone = true
    return isGone ? route.abort() : route.continue()
  })
  await field(page, 'Invoice').locator('[data-chooser]').setInputFiles(large)
  await expect(row(page, 'plans-hall-2.pdf')).toContainText(/\d+ of 73 MB · \d+ s more/)
  await expect.poll(() => isGone, { timeout: 60_000 }).toBe(true)
  await expect(row(page, 'plans-hall-2.pdf')).toContainText('The line is gone.')
  await expect(row(page, 'plans-hall-2.pdf')).toContainText(/5\d of 73 MB/)
  const broke = froms.at(-1)!
  // slowly from here on, so that somebody can read it
  let letOn = (): void => {}
  const read = new Promise<void>((resolve) => (letOn = resolve))
  let after = 0
  await context.unrouteAll()
  await context.route(/\/files\/file-[^/]+\?from=/, async (route: Route) => {
    froms.push(Number(new URL(route.request().url()).searchParams.get('from')))
    if (++after === 3) await read
    return route.continue()
  })
  await expect(row(page, 'plans-hall-2.pdf')).toContainText(`The line was away for a moment. It went on at ${Math.floor(broke / 1e6)} MB.`)
  await expectAccessible(page)
  letOn()
  await clean(page, 'plans-hall-2.pdf')
  // not one part that was there came a second time
  expect(froms[froms.lastIndexOf(broke)]).toBe(broke)
  expect(froms.filter((from) => from < broke)).toHaveLength(new Set(froms.filter((from) => from < broke)).size)
  await field(page, 'Papers').locator('[data-chooser]').setInputFiles(larger)
  await expect(row(page, 'film-of-the-hall.pdf')).toContainText('This file has 105.9 MB. This area takes up to 100 MB for a file.')
  await expectAccessible(page)
  await startButton(page).click()
  await expect(page).toHaveURL(/\/runs\//, { timeout: 30_000 })
  const { given } = await begun(page, bench, 'planroom')
  const content = await page.request.get(`${bench.address}/api/v1/areas/planroom/files/${given[0].file}/content`)
  expect(Buffer.compare(await content.body(), bytes)).toBe(0)
})

test('100 MB over a line of 50 Mbit/s are there in under 25 seconds, and the bar and the time that is left are true all the way @speed', async ({ context, bench, browserName }, info) => {
  test.skip(browserName !== 'chromium', 'only Chromium can be slowed down')
  const large = info.outputPath('plans-hall-3.pdf')
  await mkdir(info.outputDir, { recursive: true })
  await writeFile(large, pdf().buffer).then(() => truncate(large, 100 * MB))
  const page = await open(bench, context, 'speedroom', FORM, ['operator', 'administrator'])
  await takes100(page, bench, 'speedroom')
  await page.getByLabel('order').fill('D-8')
  let [arrived, twice] = [0, 0]
  page.on('response', (response) => {
    if (!isPiece(response.request()) || !response.ok()) return
    const from = Number(new URL(response.url()).searchParams.get('from'))
    if (from < arrived) twice++
    void response.json().then(({ received }: { received: number }) => (arrived = Math.max(arrived, received)))
  })
  const line = await context.newCDPSession(page)
  await line.send('Network.enable')
  await line.send('Network.emulateNetworkConditions', { offline: false, latency: 20, uploadThroughput: 50e6 / 8, downloadThroughput: 50e6 / 8 })
  const bar = row(page, 'plans-hall-3.pdf').getByRole('progressbar')
  const began = performance.now()
  const seen: Array<{ after: number; shown: number; there: number; left: number | null }> = []
  await field(page, 'Invoice').locator('[data-chooser]').setInputFiles(large)
  while (arrived < 100 * MB) {
    expect(performance.now() - began).toBeLessThan(60_000)
    const there = arrived
    const words = await row(page, 'plans-hall-3.pdf').innerText()
    const shown = /([\d.]+) of 10[45](?:\.\d)? MB/.exec(words)
    if (shown) seen.push({ after: performance.now() - began, shown: Number(shown[1]), there: there / 1e6, left: Number(/· (\d+) s more/.exec(words)?.[1] ?? Number.NaN) })
    await page.waitForTimeout(250)
  }
  const took = performance.now() - began
  expect(took).toBeLessThan(25_000)
  expect(twice).toBe(0)
  await expect(bar).toHaveCount(0, { timeout: 30_000 })
  expect(seen.length).toBeGreaterThan(20)
  for (const { after, shown, there, left } of seen) {
    // never more than is there, and at most two parts and one step of the page behind
    expect(shown).toBeGreaterThanOrEqual(there - 5)
    expect(shown).toBeLessThanOrEqual(there + 5)
    // from the first fifth on, the time that is left is right to a quarter of the whole
    if (left !== null && !Number.isNaN(left) && shown > 21) expect(Math.abs(after + left * 1000 - took)).toBeLessThan(0.25 * took)
  }
  await clean(page, 'plans-hall-3.pdf')
})

test('the page is closed at 90 %: the browser asks first, and the same file chosen again goes on there', async ({ context, bench }, info) => {
  const path = info.outputPath('plans-hall-4.pdf')
  const bytes = Buffer.alloc(20 * MB)
  for (let at = 0; at < bytes.length; at += 1000) bytes.writeUInt32BE(at, at)
  pdf().buffer.copy(bytes)
  await mkdir(info.outputDir, { recursive: true })
  await writeFile(path, bytes)
  const page = await open(bench, context, 'nightroom')
  await page.getByLabel('order').fill('D-9')
  // the ninth tenth is there, and the next piece never gets an answer
  const sent: Array<{ file: string; from: number }> = []
  await context.route(/\/files\/file-[^/]+\?from=/, async (route: Route) => {
    const at = new URL(route.request().url())
    sent.push({ file: at.pathname.split('/').at(-1)!, from: Number(at.searchParams.get('from')) })
    if (sent.at(-1)!.from < 0.9 * bytes.length) return route.continue()
  })
  await field(page, 'Invoice').locator('[data-chooser]').setInputFiles(path)
  await expect.poll(() => sent.at(-1)?.from ?? 0, { timeout: 30_000 }).toBeGreaterThanOrEqual(0.9 * bytes.length)
  await expect(row(page, 'plans-hall-4.pdf')).toContainText(/1[89] of 21 MB/)
  const there = sent.at(-1)!
  const asked: string[] = []
  page.once('dialog', (dialog) => (asked.push(dialog.type()), void dialog.accept()))
  await page.reload()
  expect(asked).toEqual(['beforeunload'])
  await context.unrouteAll({ behavior: 'ignoreErrors' })

  // slowly, so that somebody can read it
  let letOn = (): void => {}
  const read = new Promise<void>((resolve) => (letOn = resolve))
  const after: typeof sent = []
  await context.route(/\/files\/file-[^/]+\?from=/, async (route: Route) => {
    const at = new URL(route.request().url())
    if (after.push({ file: at.pathname.split('/').at(-1)!, from: Number(at.searchParams.get('from')) }) === 2) await read
    return route.continue()
  })
  await settled(page)
  await page.getByLabel('order').fill('D-9')
  await field(page, 'Invoice').locator('[data-chooser]').setInputFiles(path)
  await expect(row(page, 'plans-hall-4.pdf')).toContainText(`A part of it was here already. It went on at ${Math.floor(there.from / 1e6)} MB.`)
  await expectAccessible(page)
  letOn()
  await clean(page, 'plans-hall-4.pdf')
  expect(after[0]).toEqual(there)
  await startButton(page).click()
  await expect(page).toHaveURL(/\/runs\//, { timeout: 30_000 })
  const { given } = await begun(page, bench, 'nightroom')
  expect(given[0].file).toBe(there.file)
  const content = await page.request.get(`${bench.address}/api/v1/areas/nightroom/files/${given[0].file}/content`)
  expect(Buffer.compare(await content.body(), bytes)).toBe(0)
  // a run has it, so whoever chooses it once more hands in another one; and once nothing is on its way, the page goes without a question
  await page.goto(`${bench.address}/areas/nightroom/starts/orders.returns.desk`)
  await settled(page)
  await field(page, 'Invoice').locator('[data-chooser]').setInputFiles(path)
  await clean(page, 'plans-hall-4.pdf')
  expect(after.at(-1)!.file).not.toBe(there.file)
  page.once('dialog', (dialog) => (asked.push(dialog.type()), void dialog.accept()))
  await page.reload()
  expect(asked).toHaveLength(1)
})

test('the session ends in the middle, and somebody presses "Try again"; the program for viruses is away, and the run waits for it', async ({ context, bench }) => {
  const page = await open(bench, context, 'depot')
  await page.getByLabel('order').fill('E-1')
  let isOut = true
  await page.route(/\/api\//, (route) => (isOut && isPiece(route.request()) ? route.fulfill({ status: 500, json: { error: { code: 'internal', message: 'No.', requestId: 'r-9' } } }) : route.continue()))
  await choose(page, 'Invoice', pdf())
  // it gives up after five mistakes in a row, and says under which number the log has it
  const again = page.getByRole('button', { name: 'Try again: invoice-88213.pdf' })
  await expect(again).toBeVisible()
  await expect(async () => {
    if (await again.isVisible()) await again.click({ timeout: 300 }).catch(() => {})
    await expect(row(page, 'invoice-88213.pdf')).toContainText('The Runtime does not take this file.Number for the people who run this: r-9', { timeout: 200 })
  }).toPass({ timeout: 10_000 })
  isOut = false
  await page.unrouteAll()

  // signed out: a dialog asks, and the file goes on after it
  const signIn = await signInEnds(page)
  await choose(page, 'Invoice', pdf('second.pdf'))
  await expect(page.getByRole('dialog', { name: 'You are signed out' })).toBeVisible()
  await bench.tell('scanner', { says: 'stream: Nothing goes at the moment. ERROR\0' })
  await signIn()
  await expect(page.getByRole('dialog')).toBeHidden()
  await expect(row(page, 'second.pdf')).toContainText('Is being looked at', { timeout: 20_000 })
  await expect(startButton(page)).toBeDisabled()
  await expect(page.getByLabel('order')).toHaveValue('E-1')
  await expectAccessible(page)
  await bench.tell('scanner', { says: null })
  await expect(row(page, 'second.pdf')).toContainText('No virus found', { timeout: 40_000 })
  await startButton(page).click()
  expect((await begun(page, bench, 'depot')).given).toHaveLength(1)
})

test('30 files at once, one more is left out, and all of it with the keyboard alone', async ({ context, bench }) => {
  await listen(context)
  const page = await open(bench, context, 'arcade')
  // as long as somebody listens, Playwright takes the place of the window of the system
  page.on('filechooser', () => {})
  await page.getByLabel('order').focus()
  const keyboardTo = (name: string | RegExp) => walkTo(page, page.getByRole('button', { name }).first())
  const chooseByKeyboard = async (files: Chosen[]): Promise<void> => {
    const chooser = page.waitForEvent('filechooser')
    await page.keyboard.press('Enter')
    await (await chooser).setFiles(files)
  }
  await page.keyboard.type('F-1')
  await keyboardTo('Choose a file: Invoice')
  await chooseByKeyboard([pdf()])
  // the place for it has gone, and the keyboard is where it can be taken out again
  await expect(row(page, 'invoice-88213.pdf').getByRole('button', { name: 'Take out “invoice-88213.pdf”' })).toBeFocused()
  await clean(page, 'invoice-88213.pdf')
  await page.keyboard.press('Enter')
  await expect(row(page, 'invoice-88213.pdf')).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Choose a file: Invoice' })).toBeFocused()
  await chooseByKeyboard([pdf('the right one.pdf')])
  await keyboardTo('Choose files: Papers')
  const many = Array.from({ length: 31 }, (_, at) => text(`paper ${String(at + 1).padStart(2, '0')}.txt`, `Paper ${at + 1}`))
  await chooseByKeyboard(many)
  const papers = field(page, 'Papers')
  await expect(papers).toContainText('Only 30 files fit here. The others were left out.')
  await expect(papers.getByText('No virus found')).toHaveCount(30)
  await expect(papers.getByRole('button', { name: 'Choose files' })).toHaveCount(0)
  await expect.poll(async () => (await heardOn(page)).filter(({ by }) => by === 'voice').map(({ text: said }) => said)).toContain('30 files are here. No virus found.')
  await expect(page.getByRole('button', { name: 'Take out “paper 30.txt”' })).toBeFocused()
  // one goes, and there is a place again: the same file twice is one
  await page.keyboard.press('Enter')
  await expect(page.getByRole('button', { name: 'Choose files: Papers' })).toBeFocused()
  await chooseByKeyboard([many[30]!])
  await expect(papers.getByRole('listitem')).toHaveCount(30)
  await clean(page, 'paper 31.txt')
  await keyboardTo('Start the run')
  await page.keyboard.press('Enter')
  const { input, given } = await begun(page, bench, 'arcade')
  expect(input.papers).toHaveLength(30)
  expect(given.map(({ name }) => name)).toEqual(['the right one.pdf', ...many.slice(0, 29).map(({ name }) => name), 'paper 31.txt'])
})

test('a file that another run has begun with says so in its row, and what is taken out goes from the Runtime', async ({ context, bench }) => {
  const page = await open(bench, context, 'annex', { ...FORM, key: '${run.id}' })
  await page.getByLabel('order').fill('G-1')
  let id = ''
  page.on('response', async (response) => {
    if (response.request().method() === 'POST' && response.url().includes('/files?')) id = (await response.json()).id
  })
  await choose(page, 'Invoice', pdf())
  await clean(page, 'invoice-88213.pdf')
  const there = await page.request.post(`${bench.address}/api/v1/areas/annex/workflows/returns/runs`, { headers: { origin: new URL(bench.address).origin }, data: { input: { order: 'G-0', invoice: id } } })
  expect(there.status()).toBe(201)
  await startButton(page).click()
  await expect(row(page, 'invoice-88213.pdf')).toContainText('Another run has begun with this file. Choose it again for this one.')
  await expect(page.getByRole('alert')).toContainText('Nothing was started. Something does not fit at the marked fields.')
  await expectAccessible(page)
  const first = id
  await choose(page, 'Invoice', pdf('again.pdf'))
  await clean(page, 'again.pdf')
  const dropped = page.waitForResponse((response) => response.request().method() === 'DELETE')
  await page.getByRole('button', { name: 'Take out “again.pdf”' }).click()
  expect((await dropped).status()).toBe(204)
  expect((await page.request.get(`${bench.address}/api/v1/areas/annex/files/${first}`)).status()).toBe(200)
  // the person goes away without a run: nothing of theirs lies around
  await choose(page, 'Invoice', pdf('left.pdf'))
  await clean(page, 'left.pdf')
  const last = id
  const left = page.waitForResponse((response) => response.request().method() === 'DELETE')
  await page.getByRole('link', { name: 'All starts of this area' }).click()
  expect((await left).status()).toBe(204)
  expect((await page.request.get(`${bench.address}/api/v1/areas/annex/files/${last}`)).status()).toBe(404)
})

test('files in the rows of a list go with their row, and one that waits there holds nothing up any more', async ({ context, bench }) => {
  const page = await open(bench, context, 'garage', { ...FORM, more: ROWS, needs: 'order', testInput: { order: 'A-1' } })
  await page.getByLabel('order').fill('I-1')
  const add = page.getByRole('button', { name: 'Add one to “Parts”' })
  const photo = (number: number) => page.getByRole('group', { name: `Part ${number}` }).locator('[data-chooser]')
  for (const number of [1, 2]) {
    await add.click()
    await page.getByRole('group', { name: `Part ${number}` }).getByLabel('Name').fill(number === 1 ? 'lid' : 'handle')
  }
  await page.route(/\/files\/file-[^/]+\?from=/, (route) => route.abort())
  await photo(1).setInputFiles(jpeg('lid.jpg'))
  await expect(row(page, 'lid.jpg')).toContainText('The line is gone.')
  await page.unroute(/\/files\/file-[^/]+\?from=/)
  const dropped = page.waitForRequest((request) => request.method() === 'DELETE')
  await page.getByRole('button', { name: 'Take out “Part 1”' }).click()
  await dropped
  await expect(startButton(page)).toBeEnabled()
  await photo(1).setInputFiles(jpeg('handle.jpg'))
  await clean(page, 'handle.jpg')
  await startButton(page).click()
  const { input, given } = await begun(page, bench, 'garage')
  expect(input.parts).toEqual([{ name: 'handle', photo: given[0].file }])
  expect(given.map(({ field: place, name }) => [place, name])).toEqual([['parts.1.photo', 'handle.jpg']])
})

const LONG = `Rechnung der Donaudampfschifffahrtsgesellschaft für die Ersatzteilversorgung im Dezember <b>שלום</b> 🎉 ${'x'.repeat(120)}.pdf`

async function phone(browser: Browser, more: BrowserContextOptions): Promise<BrowserContext> {
  return browser.newContext({ locale: 'de-DE', hasTouch: true, isMobile: true, ...more })
}
test('on a phone, in German: a photo can be taken, long names break, nothing moves sideways; and nobody looks for viruses here', async ({ browser, bench }) => {
  for (const [width, colorScheme] of [[390, 'light'], [320, 'dark']] as const) {
    const context = await phone(browser, { viewport: { width, height: 740 }, colorScheme })
    const page = await open(bench, context, 'loft')
    const invoice = field(page, 'Invoice')
    await expect(invoice).toContainText('In den Dateien sucht niemand nach Viren.')
    await expect(invoice.getByText('Datei hier ablegen')).toBeHidden()
    const camera = page.waitForEvent('filechooser')
    await invoice.getByRole('button', { name: 'Foto aufnehmen: Invoice' }).tap()
    const chooser = await camera
    expect(await chooser.element().getAttribute('capture')).toBe('environment')
    await chooser.setFiles([{ ...jpeg('IMG_4711.jpg') }])
    await expect(row(page, 'IMG_4711.jpg')).toContainText('Ist da')
    await expect(field(page, 'Small one').getByRole('button', { name: /Foto aufnehmen/ })).toHaveCount(0)
    await choose(page, 'Papers', [{ ...pdf(LONG) }, { name: 'app.exe', mimeType: '', buffer: Buffer.concat([Buffer.from('MZ\x90\0'), Buffer.alloc(200)]) }])
    await expect(row(page, 'Ersatzteilversorgung')).toContainText('<b>')
    await expect(row(page, 'Ersatzteilversorgung')).toContainText('Ist da')
    await expect(row(page, 'app.exe')).toContainText('Diese Datei enthält ein Programm, und Programme werden hier nicht angenommen.')
    await fits(page)
    await expectAccessible(page)
    for (const button of await field(page, 'Papers').getByRole('button').all()) expect((await button.boundingBox())!.height).toBeGreaterThan(THUMB)
    await context.close()
  }
})

test('for a program, whoever makes its key reads the same as two requests; an employee does not', async ({ context, browser, bench }) => {
  const page = await open(bench, context, 'loft', { ...FORM, triggers: '- { id: desk, kind: manual, title: At the desk, open_to: [role:employee] }' })
  const card = page.getByRole('region', { name: 'The same for a program' })
  await expect(card).toContainText('/api/v1/areas/loft/files?name=invoice.pdf')
  await expect(card).toContainText('/api/v1/areas/loft/workflows/returns/runs')
  await expect(card).toContainText('"invoice": "file-…"')
  await expect(card).toContainText('An event may carry an address instead.')
  for (const width of [1440, 1280, 640]) {
    await page.setViewportSize({ width, height: 800 })
    await fits(page)
  }
  const other = await browser.newContext()
  await bench.signInAs(other, 'Emil', { loft: ['employee'] })
  const his = await other.newPage()
  await his.goto(`${bench.address}/areas/loft/starts/orders.returns.desk`)
  await settled(his)
  await expect(field(his, 'Invoice')).toBeVisible()
  await expect(his.getByText('The same for a program')).toHaveCount(0)
  await other.close()
})

test('in an area without this part, the form is as it was: the field takes the text that stands in it', async ({ context, bench }) => {
  await bench.asWritten('cellar')
  const page = await open(bench, context, 'cellar')
  await expect(page.getByText('Choose a file')).toHaveCount(0)
  await expect(page.getByText('The same for a program')).toHaveCount(0)
  await page.getByLabel('order').fill('H-1')
  await page.getByLabel('Invoice').fill('inv-7')
  await startButton(page).click()
  await expect(page).toHaveURL(/\/runs\/[0-9a-f-]{36}$/)
  expect((await begun(page, bench, 'cellar')).input).toEqual({ order: 'H-1', invoice: 'inv-7' })
})
