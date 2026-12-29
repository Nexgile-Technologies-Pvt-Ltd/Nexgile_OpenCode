/** Documents on their way into a knowledge base (KBS-3, #1996): a whole folder at once, what nobody can read, and everything that can go wrong between the browser and the Runtime. */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import type { BrowserContext, Locator, Page, Route } from '@playwright/test'
import { expectAccessible } from './support/axe.ts'
import { BASE_AREA, madeBase, rule } from './support/bases.ts'
import { type Bench, expect, test } from './support/bench.ts'
import { settled } from './support/settled.ts'

const main = (page: Page): Locator => page.getByRole('main')
const card = (page: Page): Locator => page.getByRole('region', { name: 'Files that you are adding' })
const file = (page: Page, name: string): Locator => card(page).locator(`[data-file="${name}"]`)
const choose = (page: Page, chooser: 'files' | 'folder', what: Parameters<Locator['setInputFiles']>[0]): Promise<void> => page.locator(`[data-chooser="${chooser}"]`).setInputFiles(what)
const text = (name: string, words = `The rule of ${name}.`) => ({ name, mimeType: 'text/markdown', buffer: Buffer.from(`# ${name}\n\n${words}`) })
const isOver = (page: Page): Promise<void> => expect(card(page)).toHaveAttribute('data-adding', 'over', { timeout: 30_000 })

/** The files of a folder on the computer of the person. */
function folderOf(files: Record<string, string>): { path: string; [Symbol.dispose](): void } {
  const around = mkdtempSync(join(tmpdir(), 'kb-'))
  for (const [name, content] of Object.entries(files)) {
    mkdirSync(dirname(join(around, 'Travel rules', name)), { recursive: true })
    writeFileSync(join(around, 'Travel rules', name), content)
  }
  return { path: join(around, 'Travel rules'), [Symbol.dispose]: () => rmSync(around, { recursive: true, force: true }) }
}

/** The page of an empty base, for somebody who adds documents to it. */
async function emptyBase(bench: Bench, context: BrowserContext, page: Page, more: Parameters<typeof madeBase>[1] = {}, roles = ['administrator', 'support']) {
  const id = await madeBase(bench, more)
  await bench.signInAs(context, 'Ada Admin', { [BASE_AREA]: roles })
  await page.goto(`${bench.address}/areas/${BASE_AREA}/knowledge-bases/${id}`)
  await expect(page.locator('[data-drop]')).toBeVisible()
  const api = async (path = ''): Promise<any> => (await page.request.get(`${bench.address}/api/v1/areas/${BASE_AREA}/knowledge-bases/${id}${path}`)).json()
  const names = async (): Promise<string[]> => (await api('/documents?limit=200')).documents.map(({ name }: { name: string }) => name)
  return { id, api, names }
}

const THIRTY: Record<string, string> = Object.fromEntries([
  ...Array.from({ length: 24 }, (_, i) => [`rules/${String(i + 1).padStart(2, '0')}.md`, `# Rule ${i + 1}\n\nThe limit is ${i + 1} euros.`]),
  ['hotels/overview.md', '# Hotels\n\nA night costs at most 120 euros.'],
  ['trains/overview.md', '# Trains\n\nSecond class.'],
  ['ships/overview.md', '# Ships\n\nNo cabin with a window.'],
  ['cars/overview.md', '# Cars\n\nA small one.'],
  ['broken.pdf', '%PDF-1.7 nothing'],
  ['nothing.md', ''],
])

test('from the menu it takes four presses to the first document, and a folder of thirty files is there at once with the two that nobody can read', async ({ page, context, bench }) => {
  await bench.signInAs(context, 'Ada Admin', { [BASE_AREA]: ['administrator', 'support'] })
  await page.goto(`${bench.address}/areas/${BASE_AREA}/overview`)
  let presses = 0
  const press = async (button: Locator): Promise<void> => {
    await button.click()
    presses += 1
  }
  await press(page.getByRole('navigation', { name: 'Pages' }).getByRole('link', { name: 'Knowledge bases' }))
  await press(main(page).getByRole('button', { name: 'New knowledge base' }))
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('Name', { exact: true }).fill('Travel rules 🧳')
  await dialog.getByLabel('Owner', { exact: true }).selectOption('administrator')
  await press(dialog.getByRole('button', { name: 'Make it' }))
  await expect(page.getByRole('heading', { level: 1, name: 'Travel rules 🧳' })).toBeVisible()
  const chooser = page.waitForEvent('filechooser')
  await press(main(page).getByRole('button', { name: 'Add files' }))
  await (await chooser).setFiles([text('first.md')])
  await isOver(page)
  expect(presses).toBe(4)
  await expect(card(page)).toContainText('1 document was added.')
  await expect(main(page).locator('[data-document]')).toHaveCount(1)
  await card(page).getByRole('button', { name: 'Close' }).click()

  using folder = folderOf({ ...THIRTY, '.DS_Store': 'x', 'Thumbs.db': 'x' })
  const begun = Date.now()
  await choose(page, 'folder', folder.path)
  await isOver(page)
  expect(Date.now() - begun).toBeLessThan(120_000)
  await expect(card(page)).toContainText('28 documents were added.')
  await expect(card(page)).toContainText('2 files could not be added.')
  await expect(card(page)).toContainText('2 files of the computer itself were left out.')
  // only what is left to do has a line, with the reason and what helps
  await expect(card(page).locator('[data-file]')).toHaveCount(2)
  await expect(file(page, 'Travel rules/broken.pdf')).toContainText('Open it on your computer, save it anew, and add it again.')
  await expect(file(page, 'Travel rules/nothing.md')).toContainText('empty')
  await expect(main(page)).toContainText('29 documents')
  // two files with one name in two folders are two documents
  for (const name of ['Travel rules/hotels/overview.md', 'Travel rules/trains/overview.md']) await expect(main(page).locator(`[data-document="${name}"]`)).toHaveCount(1)

  // the same folder once more is no news
  await card(page).getByRole('button', { name: 'Close' }).click()
  await choose(page, 'folder', folder.path)
  await isOver(page)
  await expect(card(page)).toContainText('28 of them say the same as before')
  await expect(main(page)).toContainText('29 documents')
  await expect(main(page)).toContainText('version 2')
})

test('names from everywhere stay as they are, and what a name says is no part of the page', async ({ page, context, bench }) => {
  const { names } = await emptyBase(bench, context, page)
  const strange = ['Prüfung & Größe 🧾 <b>neu</b>.md', 'قواعد السفر.md', `${'Donaudampfschifffahrt'.repeat(9)}.md`, 'a\u202Efdp.md', "O'Neill #1 100%?.md"]
  await choose(page, 'files', strange.map((name) => text(name)))
  await isOver(page)
  await expect(card(page)).toContainText('5 documents were added.')
  expect((await names()).toSorted()).toEqual(strange.toSorted())
  await expect(main(page).locator('[data-document] b')).toHaveCount(0)
  // a sign that turns the direction round is shown, and turns nothing round
  await expect(main(page)).not.toContainText('\u202E')
  for (const width of [1280, 390, 320]) {
    await page.setViewportSize({ width, height: 700 })
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)
  }
  // each of them opens
  for (const name of strange) {
    await main(page).locator(`[data-document=${JSON.stringify(name)}]`).getByRole('link').click()
    await expect(main(page)).toContainText('The rule of')
    await page.goBack()
    await expect(main(page).locator('[data-document]')).toHaveCount(5)
  }
})

test('the line breaks at the seventeenth of thirty files: it goes on by itself, and nothing is there twice', async ({ page, context, bench }) => {
  const { api, names } = await emptyBase(bench, context, page)
  let begun = 0
  let isGone = false
  await page.route(/\/api\//, (route) => {
    if (route.request().method() === 'POST' && route.request().url().includes('/files?')) isGone ||= ++begun === 17
    return isGone ? route.abort() : route.fallback()
  })
  await choose(page, 'files', Array.from({ length: 30 }, (_, i) => text(`rule-${String(i + 1).padStart(2, '0')}.md`)))
  await expect(card(page)).toContainText('The line is gone')
  await expect(card(page)).toContainText('of 30 files are sent')
  await expect(card(page).locator('[data-state="there"]').first()).toBeAttached()
  // nothing answers before all of them are there
  isGone = false
  expect((await api()).latest).toBe(0)
  await isOver(page)
  await expect(card(page)).toContainText('30 documents were added.')
  expect(await names()).toHaveLength(30)
  expect((await api()).latest).toBe(1)
})

/** Each kind of request that brings files, answered wrongly once. */
const REQUESTS: Record<string, (method: string, path: string) => boolean> = {
  'the first piece of a file': (method, path) => method === 'POST' && path.endsWith('/files'),
  'the next piece of a file': (method, path) => method === 'PATCH' && /\/files\/[^/]+$/.test(path),
  'the change itself': (method, path) => method === 'POST' && path.endsWith('/changes'),
  'the question whether it is read': (method, path) => method === 'GET' && /\/changes\/\d+$/.test(path),
}
const FAULTS: Record<string, (route: Route) => Promise<void>> = {
  'gets no answer': (route) => route.abort(),
  'loses its answer': async (route) => {
    await route.fetch()
    await route.abort()
  },
  'is answered with a mistake of the server': (route) => route.fulfill({ status: 500, json: { error: { code: 'internal', message: 'No.', requestId: 'r-9' } } }),
  'takes five seconds': async (route) => {
    await new Promise((done) => setTimeout(done, 5_000))
    await route.fallback()
  },
}
for (const [what, isIt] of Object.entries(REQUESTS)) {
  for (const [fault, answer] of Object.entries(FAULTS)) {
    test(`${what} ${fault}: the documents come by themselves, once`, async ({ page, context, bench }) => {
      const { api, names } = await emptyBase(bench, context, page)
      let isBroken = false
      await page.route(/\/api\//, (route) => {
        const request = route.request()
        // the Runtime waits up to 15 seconds in the change itself, so that nobody has to ask. Here it says at once that it reads
        if (what === 'the question whether it is read' && REQUESTS['the change itself']!(request.method(), new URL(request.url()).pathname)) return route.fallback({ url: request.url().replace(/wait=\d+/, 'wait=0') })
        if (isBroken || !isIt(request.method(), new URL(request.url()).pathname)) return route.fallback()
        isBroken = true
        return answer(route)
      })
      // more than one piece, and one that is there at once
      await choose(page, 'files', [text('long.md', 'A long rule that says much. '.repeat(60_000)), text('short.md')])
      await expect.poll(() => isBroken, { timeout: 20_000 }).toBe(true)
      // nobody presses anything, also where "Try again" is offered to whoever does not want to wait
      await expect(card(page)).toHaveAttribute('data-adding', 'over', { timeout: 30_000 })
      await expect(card(page)).toContainText('2 documents were added.')
      expect(await names()).toEqual(['long.md', 'short.md'])
      expect((await api()).latest).toBe(1)
    })
  }
}

test('a person goes to another page while the files are being sent, and finds them again when they come back', async ({ page, context, bench }) => {
  const { id, names } = await emptyBase(bench, context, page)
  let goOn = (): void => {}
  const wait = new Promise<void>((done) => (goOn = done))
  await page.route(/\/knowledge-bases\/[^/]+\/files\?/, async (route) => {
    if (route.request().url().includes('rule-5')) await wait
    await route.fallback()
  })
  await choose(page, 'files', Array.from({ length: 8 }, (_, i) => text(`rule-${i + 1}.md`)))
  await expect(card(page)).toContainText('of 8 files are sent')
  await page.getByRole('navigation', { name: 'Pages' }).getByRole('link', { name: 'Knowledge bases' }).click()
  // the list says it too
  await expect(main(page).locator(`[data-base="${id}"]`)).toContainText('of 8')
  goOn()
  await expect.poll(names).toHaveLength(8)
  await page.goBack()
  await isOver(page)
  await expect(card(page)).toContainText('8 documents were added.')
})

test('whoever loads the page anew in the middle adds what had arrived, or throws it away', async ({ page, context, bench }) => {
  const { names } = await emptyBase(bench, context, page)
  // the change is never sent, so three files lie at the Runtime
  await page.route(/\/changes\?/, (route) => route.abort())
  const bring = async (...files: string[]): Promise<void> => {
    await choose(page, 'files', files.map((name) => text(name)))
    await expect(card(page).locator('[data-state="there"], [data-state="reads"]')).toHaveCount(files.length)
    // the page writes down what is here a moment after it shows it
    await expect.poll(() => page.evaluate(() => JSON.stringify(sessionStorage).split('file-').length - 1)).toBe(files.length)
    // the browser asks before what is on its way is lost
    const asked = page.waitForEvent('dialog').then(async (dialog) => {
      await dialog.accept()
      return dialog.type()
    })
    await page.reload()
    expect(await asked).toBe('beforeunload')
  }
  await bring('a.md', 'b.md', 'c.md')
  await expect(main(page)).toContainText('3 files had arrived before this page was loaded again')
  await page.unroute(/\/changes\?/)
  await main(page).getByRole('button', { name: 'Add these 3 files' }).click()
  await isOver(page)
  expect(await names()).toEqual(['a.md', 'b.md', 'c.md'])

  await page.route(/\/changes\?/, (route) => route.abort())
  await bring('d.md')
  await expect(main(page)).toContainText('1 file had arrived before this page was loaded again')
  await main(page).getByRole('button', { name: 'Throw them away' }).click()
  await expect(main(page)).not.toContainText('had arrived before')
  await page.unroute(/\/changes\?/)
  await page.reload()
  await expect(main(page).locator('[data-document]')).toHaveCount(3)
  await expect(main(page)).not.toContainText('had arrived before')
})

test('somebody stops it, and one file is taken out: neither is in the base', async ({ page, context, bench }) => {
  const { api, names } = await emptyBase(bench, context, page)
  let isHeld = true
  await page.route(/\/knowledge-bases\/[^/]+\/files\?/, async (route) => {
    while (isHeld && !page.isClosed() && route.request().url().includes('slow')) await new Promise((done) => setTimeout(done, 100))
    await route.fallback().catch(() => {})
  })
  await choose(page, 'files', [text('a.md'), text('slow.md')])
  await expect(file(page, 'a.md')).toHaveAttribute('data-state', 'there')
  await file(page, 'slow.md').getByRole('button', { name: 'Take out “slow.md”' }).click()
  await isOver(page)
  expect(await names()).toEqual(['a.md'])
  await card(page).getByRole('button', { name: 'Close' }).click()
  await choose(page, 'files', [text('b.md'), text('slow.md')])
  await expect(file(page, 'b.md')).toHaveAttribute('data-state', 'there')
  await card(page).getByRole('button', { name: 'Stop' }).click()
  await expect(card(page)).toHaveCount(0)
  isHeld = false
  await page.waitForTimeout(500)
  expect(await names()).toEqual(['a.md'])
  expect((await api()).latest).toBe(1)
})

test('files fall anywhere on the page, and a file that is too large is not sent at all', async ({ page, context, bench }) => {
  const { names } = await emptyBase(bench, context, page)
  const drop = (files: Array<[name: string, bytes: number]>): Promise<void> =>
    page.evaluate((files) => {
      const data = new DataTransfer()
      for (const [name, bytes] of files) data.items.add(new File([new Uint8Array(bytes).fill(65)], name, { type: 'text/plain' }))
      const say = (type: string): boolean => document.querySelector('h1')!.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: data }))
      say('dragover')
      say('drop')
    }, files)
  await drop([['dropped.txt', 200], ['large.txt', 51 * 1024 * 1024]])
  await isOver(page)
  await expect(card(page)).toContainText('1 document was added.')
  await expect(file(page, 'large.txt')).toContainText('50 MB')
  expect(await names()).toEqual(['dropped.txt'])
})

test('two people add documents at the same moment, and both sorts are there', async ({ page, context, bench, browser }) => {
  const { id, names } = await emptyBase(bench, context, page)
  const other = await browser.newContext()
  await bench.signInAs(other, 'Bo Builder', { [BASE_AREA]: ['administrator'] })
  const theirs = await other.newPage()
  await theirs.goto(page.url())
  await expect(theirs.locator('[data-drop]')).toBeVisible()
  await Promise.all([choose(page, 'files', [text('a.md'), text('same.md', 'From Ada.')]), choose(theirs, 'files', [text('b.md'), text('same.md', 'From Bo.')])])
  await Promise.all([isOver(page), isOver(theirs)])
  expect(await names()).toEqual(['a.md', 'b.md', 'same.md'])
  await page.goto(`${bench.address}/areas/${BASE_AREA}/knowledge-bases/${id}/versions`)
  await expect(main(page).locator('[data-version]')).toHaveCount(2)
  await other.close()
})

test('the file of one document is replaced on its page', async ({ page, context, bench }) => {
  const { id, api } = await emptyBase(bench, context, page, { changes: [[rule('late'), rule('lost')]] })
  await page.goto(`${bench.address}/areas/${BASE_AREA}/knowledge-bases/${id}/document?name=late`)
  await settled(page)
  const chooser = page.waitForEvent('filechooser')
  await main(page).getByRole('button', { name: 'Replace it' }).click()
  await (await chooser).setFiles([text('another name.md', 'Forty percent.')])
  await isOver(page)
  await expect(main(page).locator('[data-document]')).toHaveCount(2)
  expect((await api('/document?name=late')).texts.map(({ text }: { text: string }) => text).join(' ')).toContain('Forty percent.')
})

test('where the owner approves, a new document says that it waits, and nobody finds it before', async ({ page, context, bench }) => {
  const { api } = await emptyBase(bench, context, page, { needsApproval: true, owner: 'librarian' })
  await choose(page, 'files', [text('a.md')])
  await isOver(page)
  await expect(card(page)).toContainText('Agents find them as soon as the owner has approved the new version.')
  await expect(main(page)).toContainText('Version 1 waits for librarian')
  expect(await api()).toMatchObject({ latest: 1, inUse: 0, state: 'waits' })
})

test.describe('scans and photos (KBS-10)', () => {
  /** Has the part `files` too. */
  const SCAN_AREA = 'scanhouse'
  const picture = (name: string): Buffer => readFileSync(resolve(import.meta.dirname, '../../../packages/text-recognition/src/__tests__/fixtures', name))
  /** A letter with a written page, and a delivery note that somebody has scanned behind it. */
  const mixed = { name: 'may.pdf', mimeType: 'application/pdf', buffer: picture('page-and-scan.pdf') }
  const photo = { name: 'note.webp', mimeType: 'image/webp', buffer: picture('table.webp') }
  const nobodyReads = { name: 'scribbles.webp', mimeType: 'image/webp', buffer: picture('scribbles.webp') }

  test('are read by a program, and the page of the document says on which pages, and how sure it was', async ({ page, context, bench }) => {
    const id = await madeBase(bench, { area: SCAN_AREA })
    await bench.signInAs(context, 'Ada Admin', { [SCAN_AREA]: ['administrator', 'support'] })
    await page.goto(`${bench.address}/areas/${SCAN_AREA}/knowledge-bases/${id}`)
    await choose(page, 'files', [mixed, photo, nobodyReads])
    await expect(card(page)).toHaveAttribute('data-adding', 'over', { timeout: 60_000 })
    await expect(card(page)).toContainText('2 documents were added.')
    await expect(file(page, 'scribbles.webp')).toContainText('Nobody can read the text in it.')
    await main(page).locator('[data-document="may.pdf"]').getByRole('link').first().click()
    await expect(main(page)).toContainText(/Text recognised on page 2, \d\d% sure/)
    await expect(main(page)).toContainText('Delivery notes of May')
    // it stands there once, and is nothing that an agent lacks
    await expect(main(page)).not.toContainText('What an agent does not get')
    await expect(main(page)).not.toContainText('in 1 picture recognised')
    await expectAccessible(page)
    for (const width of [390, 320]) {
      await page.setViewportSize({ width, height: 700 })
      await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)
    }
    await page.goto(`${bench.address}/areas/${SCAN_AREA}/knowledge-bases/${id}/document?name=note.webp`)
    await expect(main(page)).toContainText(/Text in 1 picture recognised, \d\d% sure/)
    await expect(main(page)).toContainText('Hose clamp')
  })

  test('are not read where the area has only the bases', async ({ page, context, bench }) => {
    await emptyBase(bench, context, page)
    await choose(page, 'files', [mixed, photo])
    await isOver(page)
    await expect(card(page)).toContainText('1 document was added.')
    await expect(file(page, 'note.webp')).toContainText('No text is read from this kind of file. Save it as PDF, Word or text, and add it again. Excel, PowerPoint and more are read when')
    await expect(page.locator('[data-drop]')).toContainText('PDF, Word, web pages, tables as CSV and texts')
    await main(page).locator('[data-document="may.pdf"]').getByRole('link').first().click()
    await expect(main(page)).toContainText('Page 2 of 2 is a picture without a text.')
    await expect(main(page)).not.toContainText('recognised')
  })
})
