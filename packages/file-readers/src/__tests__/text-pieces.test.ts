/** The text of a large file that comes in pieces is the same as that of one that is read as a whole. */
import { describe, expect, test } from 'bun:test'
import type { FileBytes } from '../bytes.ts'
import { convertCsv, csvTable } from '../csv.ts'
import { decodeText } from '../encoding.ts'
import { eachRowOfText, type SheetRow } from '../table-rows.ts'
import { beginningOf, linesIn, openText, WHOLE_BYTES } from '../text-pieces.ts'

const utf8 = (text: string) => new TextEncoder().encode(text)
const cut = (text: string, size: number) => Array.from({ length: Math.ceil(text.length / size) }, (_, n) => text.slice(n * size, (n + 1) * size))
const all = (file: Uint8Array, options?: Parameters<typeof openText>[1]) => {
  const { guessed, pieces } = openText(file, options)
  return { guessed, text: [...pieces()].join('') }
}
/** The same choice each time. */
const choices = (seed: number) => {
  let state = seed
  return <T>(of: readonly T[]): T => of[(state = (state * 48_271) % 2_147_483_647) % of.length]!
}

describe('lines and rows of a text in pieces', () => {
  const SIGNS = ['a', 'b c', '"', '""', ';', ',', '\t', '\n', '\r\n', '\r', ' ', '1,5', 'ü', '"x;y\n"', ''] as const

  test('are the same wherever it is cut', () => {
    for (let seed = 1; seed <= 400; seed++) {
      const pick = choices(seed)
      const text = Array.from({ length: 60 }, () => pick(SIGNS)).join('')
      const whole = csvTable(text)
      const rows = whole && [...whole.rows]
      for (const size of [1, 2, 3, 7, 50, 1_000]) {
        const pieces = cut(text, size)
        expect([...linesIn(pieces)]).toEqual(text.split(/\r\n|\r|\n/))
        const read = csvTable(pieces)
        expect([read?.separator, read && [...read.rows]]).toEqual([whole?.separator, rows])
      }
    }
  })

  test('a table with thousands of rows, some of them over several pieces, and the line that names its sign', () => {
    const row = (n: number) => `${n};"a ""long"" text\r\nover ${n} lines ${'x'.repeat(n % 97 === 0 ? 40_000 : 5)}";${n % 5 === 0 ? '' : 'end'}\r\n`
    const text = `sep=;\r\n${Array.from({ length: 3_000 }, (_, n) => row(n)).join('')}`
    expect(csvTable(text)?.separator).toBe(';')
    const read = csvTable(cut(text, 10_007))!
    expect(read.separator).toBe(';')
    expect([...read.rows]).toEqual([...csvTable(text)!.rows])
    expect(convertCsv(cut(text, 10_007), { maxChars: 50_000 })).toEqual(convertCsv(text, { maxChars: 50_000 }))
  })

  test('a quote that nothing closes is a sign like others, and takes no more time for that', () => {
    const text = `a;b\n"open;1\n${'more;2\n'.repeat(400_000)}`
    const began = performance.now()
    const rows = [...csvTable(cut(text, 65_536))!.rows]
    expect(performance.now() - began).toBeLessThan(5_000)
    expect(rows).toHaveLength(400_002)
    expect(rows[1]).toEqual(['"open', '1'])
  }, 20_000)

  test('a line of many megabytes', () => {
    const lines = [...linesIn(cut(`short\n${'y'.repeat(8_000_000)}\nend`, 65_536))]
    expect(lines.map((line) => line.length)).toEqual([5, 8_000_000, 3])
  })

  test('of a text that is no table, only as much is taken as somebody reads', () => {
    let taken = 0
    const pieces = { *[Symbol.iterator]() { for (let n = 0; n < 100; n++) { taken = n; yield 'one word '.repeat(100_000) } } }
    expect(convertCsv(pieces, { maxChars: 1_000_000 }).markdown.length).toBeLessThan(2_000_000)
    expect(taken).toBeLessThan(10)
    expect(beginningOf(['ab', 'cd', 'ef'], 3)).toBe('abcd')
  })
})

describe('how a large file is written', () => {
  const words = 'Größe und Gewicht der Lieferung für Zürich, geprüft am 3. März; schöne Grüße aus Köln über die Brücke\n'
  /** Plain letters first, so that nothing at the beginning says how the rest is written. */
  const large = (rest: Uint8Array): Uint8Array => {
    const plain = utf8('only plain words here, line after line\n'.repeat(Math.ceil((WHOLE_BYTES + 3_000_000) / 39)))
    const file = new Uint8Array(plain.length + rest.length)
    file.set(plain)
    file.set(rest, plain.length)
    return file
  }
  const latin = (text: string) => Uint8Array.from(text, (sign) => sign.charCodeAt(0))

  test('is found although only its end has letters that say it, and it is read as a file that is read as a whole', () => {
    for (const [rest, guessed] of [[utf8(words.repeat(50)), null], [latin(words.repeat(200)), 'Windows-1252']] as const) {
      const file = large(rest)
      const read = all(file)
      expect(read.guessed).toBe(guessed)
      const whole = decodeText(file)
      expect([read.guessed, read.text === whole.text]).toEqual([whole.guessed, true])
      expect(read.text.endsWith(words)).toBe(true)
    }
  }, 30_000)

  test('UTF-8 that a program has broken in one place stays UTF-8', () => {
    const rest = utf8(words.repeat(5_000))
    rest[rest.indexOf(0xc3) + 1] = 0x20
    const { guessed, text } = all(large(rest))
    expect(guessed).toBe('UTF-8')
    expect(text.match(/\ufffd/g)).toHaveLength(1)
  }, 30_000)

  test('UTF-16, with a mark and without one', () => {
    const text = words.repeat(60_000)
    const two = new Uint8Array(new Uint16Array(Array.from(text, (sign) => sign.charCodeAt(0))).buffer)
    expect(two.length).toBeGreaterThan(WHOLE_BYTES)
    expect(all(two)).toEqual({ guessed: 'UTF-16LE', text })
    const marked = new Uint8Array(two.length + 2)
    marked.set([0xff, 0xfe])
    marked.set(two, 2)
    expect(all(marked).text === text).toBe(true)
  }, 30_000)

  test('a character that a piece cuts, whatever its place', () => {
    const file = utf8('€'.repeat(4_000_000))
    expect(all(file).text === '€'.repeat(4_000_000)).toBe(true)
  })

  test('the line ends of an old Mac', () => {
    const { text } = all(utf8('one line of it\r'.repeat(800_000)))
    expect(text.includes('\r')).toBe(false)
    expect(text.length).toBe(15 * 800_000)
  })

  test('a file that is no text is refused', () => {
    const noise = new Uint8Array(WHOLE_BYTES + 5).map((_, at) => (at * 2_654_435_761) >>> 24)
    expect(() => openText(noise)).toThrow('not text')
  })
})

test('the rows of a large table that never lies in the memory as a whole', () => {
  const file = utf8(`number;name;amount\n${Array.from({ length: 400_000 }, (_, n) => `${n};Müller ${n % 100};${n},50\n`).join('')}`)
  expect(file.length).toBeGreaterThan(WHOLE_BYTES)
  let most = 0
  const asked: FileBytes = { length: file.length, subarray: (from, to = file.length) => { most = Math.max(most, to - from); return file.slice(from, to) } }
  let [count, last]: [number, SheetRow | null] = [0, null]
  expect(eachRowOfText(asked, (row) => { count++; last = row })).toBe(';')
  expect([count, last!.number, last!.width, last!.cells.get(1)]).toEqual([400_001, 400_001, 3, { kind: 'text', text: 'Müller 99' }])
  expect(most).toBeLessThanOrEqual(4 * 1024 * 1024)
}, 20_000)
