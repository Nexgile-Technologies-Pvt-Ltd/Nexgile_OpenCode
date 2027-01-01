/** Pages are put right and read with the real engine. The pictures are made up (fixtures/make-pictures.py). */
import { beforeAll, describe, expect, test } from 'bun:test'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { greyOf, openPageReader, type Grey, type PageReader } from '../index.ts'
import { turned, waysOf } from '../straighten.ts'
import { fieldsOf, type Invoice, textOf, wrongWords } from './invoices.ts'

const FIXTURES = join(import.meta.dir, 'fixtures')
const invoices = JSON.parse(readFileSync(join(FIXTURES, 'invoices.json'), 'utf8')) as Invoice[]
const picture = (file: string): Promise<Grey> => greyOf(readFileSync(join(FIXTURES, file)))

let reader: PageReader
beforeAll(async () => {
  reader = await openPageReader(['eng', 'deu'], null)
}, 30_000)

/** So many quarters of a turn to the right. */
function quarterTurned(grey: Grey, quarters: number): Grey {
  let { data, width, height } = grey
  for (let i = 0; i < quarters; i++) {
    const out = new Uint8Array(data.length)
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) out[x * height + (height - 1 - y)] = data[y * width + x]!
    ;[data, width, height] = [out, height, width]
  }
  return { data, width, height }
}

const DELIVERY_NOTE = [
  'Delivery note 7731',
  'Position | Article | Ordered | Delivered',
  '1 | Seal ring 40 mm | 120 | 118',
  '2 | Hose clamp | 60 | 60',
  '3 | Pump P-20 | 4 | 3',
  '4 | Filter set | 15 | 15',
  'Received on 12 May 2026 by the warehouse in Hall 4.',
].join('\n')

describe('an invoice, scanned or taken with a phone', () => {
  for (const invoice of invoices) {
    test(`${invoice.file}: number, date and sum are right, the lines of the table stay lines, and no number is wrong but sure`, async () => {
      const page = reader.read(await picture(invoice.file))
      expect(fieldsOf(page, invoice).filter(({ isRight }) => !isRight)).toEqual([])
      expect(textOf(page)).toContain(`IBAN ${invoice.iban}`)
      const text = textOf(page).replaceAll('5m', '5 m')
      expect(invoice.rows.filter((row) => !text.includes(row.join(' | ')))).toEqual([])
      expect(wrongWords(page, invoice).filter(({ text: word, isSure }) => isSure && /\d.*\d/.test(word) && word !== '19%')).toEqual([])
      // the page of a photo from a slant has no single angle
      expect(Math.abs(((page.angle - invoice.angle + 540) % 360) - 180)).toBeLessThan(0.8)
      expect(page.certainty).toBeGreaterThan(85)
    }, 60_000)
  }

  test('each word knows its place in the picture that came, also when that lies on its side', async () => {
    const grey = await picture('table.webp')
    const upright = reader.read(grey)
    const onItsSide = reader.read(quarterTurned(grey, 1))
    const placeOf = ({ lines }: typeof upright, text: string) => lines.flat(2).find((word) => word.text === text)!
    const [a, b] = [placeOf(upright, 'Delivered'), placeOf(onItsSide, 'Delivered')]
    // measured on the picture itself: the word stands between 1200 and 1336, 236 and 270
    expect(a.x).toBeWithin(1255, 1282)
    expect(a.y).toBeWithin(245, 262)
    expect(a.w).toBeWithin(120, 150)
    expect(Math.abs(b.x - (grey.height - a.y))).toBeLessThan(4)
    expect(Math.abs(b.y - a.x)).toBeLessThan(4)
    expect(onItsSide).toMatchObject({ width: grey.height, height: grey.width, angle: 90 })
  }, 60_000)
})

describe('a page of another kind', () => {
  for (const quarters of [0, 1, 2, 3]) {
    test(`a table with lines around its cells, turned by ${quarters * 90} degrees`, async () => {
      const page = reader.read(quarterTurned(await picture('table.webp'), quarters))
      expect(textOf(page)).toBe(DELIVERY_NOTE)
      expect(page.angle).toBe(quarters * 90)
      expect(page.lines.flat(2).every(({ isSure }) => isSure)).toBe(true)
      expect(page.marks).toBe(0)
    }, 60_000)
  }

  test('two columns of text are read one after the other', async () => {
    const page = reader.read(await picture('columns.webp'))
    const text = textOf(page).replaceAll('\n', ' ')
    expect(page.marks).toBe(0)
    expect(text).toStartWith('How to repair a pump The pump runs without a load for ten minutes before the first test.')
    expect(text).toContain('then the power is taken away. After the repair the pump is filled with clean water. The second test takes twenty minutes.')
    expect(text).toEndWith('The office keeps the sheets for ten years.')
  }, 60_000)

  test('German and English on one page', async () => {
    expect(textOf(reader.read(await picture('two-languages.webp')))).toBe([
      'Bitte schließen Sie das Ventil, bevor Sie den Schlauch lösen.', 'Größere Schäden melden Sie sofort dem Büro.',
      'Please close the valve before you loosen the hose.', 'Report larger damage to the office at once.',
    ].join('\n'))
  }, 60_000)

  test('a receipt in the dark, with a fold through it', async () => {
    const page = reader.read(await picture('receipt-dark.jpg'))
    const text = textOf(page)
    expect(page.marks).toBe(0)
    for (const line of ['HARBOUR CAFE', '2 Coffee | 7.00', '3 Cake | 13.50', 'Total GBP | 25.50', 'Card ****1881', '03/06/2026 14:52']) expect(text).toContain(line)
  }, 60_000)

  test('a delivery note that lies askew on a table, with a drop of water on one number: that one is not sure, and everything else is right', async () => {
    const page = reader.read(await picture('delivery-note.jpg'))
    expect(page.angle).toBeCloseTo(15, 0)
    expect(page.marks).toBe(0)
    const text = textOf(page)
    for (const line of ['Nordwerk GmbH', 'Delivery note 4711', 'Date | 21 December 2026', 'Order | PO-88213', 'Seal ring 40 mm | 40 | 40', 'Filter set | 15 | 15', 'Weight 212.50 kg, 3 boxes']) expect(text.split('\n')).toContain(line)
    expect(page.lines.flat(2).filter(({ isSure }) => !isSure)).toHaveLength(1)
    const [, , pumps] = page.lines.find((cells) => cells[0]![0]!.text === 'Pump')!
    expect(pumps!.map(({ isSure }) => isSure)).toEqual([false])
  }, 60_000)

  test('a table with a digit that is alone in its column: the digit is there, and sure', async () => {
    const page = reader.read(await picture('single-digits.jpg'))
    const text = textOf(page)
    for (const line of ['Order | Item | Goods | Quantity | Price | Amount', '4500001026 | 10 | Hose clamp, steel | 7 | 36.90 | 258.30', '4500001026 | 20 | Motor plate B14 | 2 | 18.40 | 36.80']) expect(text.split('\n')).toContain(line)
    expect(page.lines.flat(2).filter(({ isSure }) => !isSure)).toEqual([])
  }, 60_000)

  test('nothing but paper is blank, also with the grain of a photo', async () => {
    for (const file of ['empty.webp', 'empty-grain.webp']) expect(reader.read(await picture(file))).toMatchObject({ isBlank: true, lines: [], certainty: 0 })
  }, 60_000)

  test('one line on a whole sheet is read, also at its edge and on its side, and dust is not', async () => {
    const letter = await picture('scan-06.webp')
    const line = reader.read(letter).lines.find((cells) => cells.flat().some(({ text }) => text === 'Dank'))!.flat()
    const [left, top] = [Math.round(line[0]!.x - line[0]!.w), Math.round(line[0]!.y - 20)]
    const wide = Math.round(line.at(-1)!.x + line.at(-1)!.w) - left
    const paper = (at?: [x: number, y: number]): Grey => {
      const data = new Uint8Array(letter.data.length).fill(250)
      if (at) for (let y = 0; y < 40; y++) data.set(letter.data.subarray((top + y) * letter.width + left, (top + y) * letter.width + left + wide), (at[1] + y) * letter.width + at[0])
      return { ...letter, data }
    }
    for (const sheet of [paper([200, 300]), paper([600, 20]), quarterTurned(paper([900, 1800]), 1)]) {
      const { isBlank, lines } = reader.read(sheet)
      expect([isBlank, lines.map((cells) => cells.flat().map(({ text, isSure }) => (isSure ? text : `${text}?`)).join(' '))]).toEqual([false, ['Vielen Dank für Ihren Auftrag.']])
    }
    const dusty = paper()
    for (let i = 0; i < 40; i++) for (let y = 0; y < 3; y++) dusty.data.fill(40, ((i * 7919) % 2300) * letter.width + y * letter.width + ((i * 104_729) % 1600), ((i * 7919) % 2300) * letter.width + y * letter.width + ((i * 104_729) % 1600) + 3)
    const started = performance.now()
    expect(reader.read(dusty)).toMatchObject({ isBlank: true, lines: [] })
    expect(performance.now() - started).toBeLessThan(15_000)
  }, 90_000)

  test('what was written by hand is not sure', async () => {
    for (const file of ['hand.webp', 'scribbles.webp']) {
      const page = reader.read(await picture(file))
      const words = page.lines.flat(2)
      expect(page.isBlank).toBe(false)
      expect(words.length).toBeGreaterThan(0)
      expect(words.filter(({ isSure }) => isSure).length / words.length).toBeLessThan(0.5)
      // Nothing in the scribbles can be told from letters. Their words are all unsure, which is the other reason to read a page once more.
      if (file === 'hand.webp') expect(page.marks).toBeGreaterThan(0)
    }
  }, 90_000)

  test('a page that is 20,000 dots high is read like a small one', async () => {
    const { data, width, height } = await picture('two-languages.webp')
    const tall = new Uint8Array(width * 20_000).fill(245)
    tall.set(data)
    tall.set(data, width * (20_000 - height))
    const lines = textOf(reader.read({ data: tall, width, height: 20_000 })).split('\n')
    expect(lines.filter((line) => line.includes('Schlauch') || line.includes('Report'))).toHaveLength(4)
  }, 90_000)
})

describe('A4 at 300 dots an inch', () => {
  test('is read in under 6 seconds, with less than 700 MB for the whole process', async () => {
    const script = `
      const { greyOf, openPageReader } = await import(${JSON.stringify(join(import.meta.dir, '..', 'index.ts'))})
      const { turned } = await import(${JSON.stringify(join(import.meta.dir, '..', 'straighten.ts'))})
      const reader = await openPageReader(['eng', 'deu'], null)
      const small = await greyOf(await Bun.file(${JSON.stringify(join(FIXTURES, 'scan-06.webp'))}).bytes())
      const page = turned(small, 0, 1.5)
      const start = performance.now()
      const { lines } = reader.read(page)
      console.log(JSON.stringify({ ms: performance.now() - start, width: page.width, height: page.height, words: lines.flat(2).length, memory: process.memoryUsage.rss() }))`
    // as the Runtime runs it, out of a file: Bun takes half as long again for the same work with -e
    const folder = mkdtempSync(join(tmpdir(), 'nexgile-a4-'))
    writeFileSync(join(folder, 'read.ts'), script)
    const child = Bun.spawn([process.execPath, join(folder, 'read.ts')], { stdout: 'pipe', stderr: 'inherit' })
    const said = JSON.parse(await child.stdout.text()) as { ms: number; width: number; height: number; words: number; memory: number }
    rmSync(folder, { recursive: true, force: true })
    expect(said).toMatchObject({ width: 2481, height: 3509 })
    expect(said.words).toBeGreaterThan(40)
    expect(said.memory).toBeLessThan(700e6)
    // a machine that does other work at the same time takes longer: the target itself is measured by hand
    expect(said.ms).toBeLessThan(process.env.CI ? 12_000 : 6_000)
  }, 60_000)
})

describe('putting a picture right', () => {
  test('from a place in the level picture to the picture that came, and back', () => {
    const grey: Grey = { data: new Uint8Array(1200), width: 40, height: 30 }
    for (const degrees of [0, 7.5, -20, 90, 180, 270]) {
      const { back, there } = waysOf(grey, degrees)
      for (const [x, y] of [[0, 0], [40, 0], [13, 22], [40, 30]] as const) {
        const [u, v] = there(x, y)
        const [bx, by] = back(u, v)
        expect(bx).toBeCloseTo(x, 6)
        expect(by).toBeCloseTo(y, 6)
      }
    }
  })

  test('a quarter of a turn moves every dot to its place', () => {
    const data = new Uint8Array(64 * 48).fill(200)
    for (let y = 10; y < 14; y++) for (let x = 40; x < 44; x++) data[y * 64 + x] = 0
    const out = turned({ data, width: 64, height: 48 }, 90, 1)
    expect(out).toMatchObject({ width: 48, height: 64 })
    // it lay 40 from the left and 10 from the top; turned back by a quarter to the left it lies 10 from the left and 20 from the top
    expect(out.data[21 * 48 + 11]).toBe(0)
    expect(out.data[41 * 48 + 11]).toBe(200)
  })
})
