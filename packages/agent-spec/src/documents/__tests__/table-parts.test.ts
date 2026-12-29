/** Whoever reads one part of a long or a wide table knows which column each of its values stands in. */
import { describe, expect, test } from 'bun:test'
import { Blocks } from '../blocks.ts'
import { type Cutting, type Part, partsOf } from '../parts.ts'
import { convertText } from '../plain.ts'
import { struck } from '../struck.ts'

const lineOf = (cells: readonly string[]) => `| ${cells.join(' | ')} |`
const tableOf = ([names, ...rows]: string[][]) => [lineOf(names!), lineOf(names!.map(() => '---')), ...rows.map(lineOf)].join('\n')
const partsIn = (text: string, cutting?: Cutting): Part[] => {
  const read = convertText(text, 'markdown')
  if (read.kind !== 'text') throw new Error(read.why)
  return partsOf(read, undefined, cutting)
}
const cellsOf = (line: string) => line.slice(1, -1).split('|').map((cell) => cell.trim())
/** Every value of a part, with the name above it. */
function namedIn({ text }: Part): Array<[name: string, value: string]> {
  const [names, ...rows] = text.split('\n').filter((line) => !/^\|(?: --- \|)+$/.test(line))
  return rows.flatMap((row) => {
    const [above, cells] = [cellsOf(names!), cellsOf(row)]
    expect(cells.length).toBe(above.length)
    return cells.map((value, at): [string, string] => [above[at]!, value])
  })
}
const numbered = (count: number, name: (n: number) => string) => Array.from({ length: count }, (_, i) => name(i + 1))

describe('a long table', () => {
  const NAMES = ['Row', 'Code', 'Area', ...numbered(12, (n) => `Number of households with ${n} or more rooms in the year 2026, in thousands`)]
  const ROWS = numbered(80, String).map((row) => [row, `E${row.padStart(4, '0')}`, `Town ${row}`, ...numbered(12, (n) => `${Number(row) * 1_000 + n}`)])

  test('has its names before the rows of each part, shortened when they are longer than a head may be', () => {
    const parts = partsIn(tableOf([NAMES, ...ROWS]))
    expect(parts.length).toBeGreaterThan(4)
    for (const part of parts.slice(1)) {
      const [names] = part.text.split('\n')
      expect(names!.length).toBeLessThanOrEqual(1_000)
      expect(names).toStartWith('| Row | Code | Area | Number of households with 1 or more')
      expect(cellsOf(names!)).toHaveLength(NAMES.length)
      // the names come on top: they leave the rows the room that they had
      expect(part.text.length - names!.length).toBeGreaterThan(part === parts.at(-1) ? 0 : 1_000)
      expect(part.text.length).toBeLessThanOrEqual(1_600 + 600)
    }
    // no row is lost, and none stands there twice
    expect(parts.flatMap(({ text }) => [...text.matchAll(/\| (E\d{4}) \|/g)].map(([, code]) => code))).toEqual(ROWS.map(([, code]) => code!))
  })

  test('with short names is cut as it always was: up to 400 letters of the names count as letters of the part', () => {
    const names = ['Row', 'Code', 'Area', ...numbered(12, (n) => `With ${n} rooms`)]
    const parts = partsIn(tableOf([names, ...ROWS]))
    expect(parts.length).toBeGreaterThan(4)
    for (const { text } of parts.slice(1)) {
      expect(text).toStartWith(`${lineOf(names)}\n| `)
      expect(text.length).toBeLessThanOrEqual(1_600)
    }
  })

  test('with parts of 200 letters the names have no more than 400', () => {
    for (const { text } of partsIn(tableOf([NAMES, ...ROWS]), { length: 200, shared: 0 }).slice(8)) expect(text.split('\n')[0]!.length).toBeLessThanOrEqual(400)
  })
})

describe('a table with very many columns', () => {
  const NAMES = ['Row', 'Code', 'Area', ...numbered(300, (n) => `relief_${n}_total`)]
  const ROWS = numbered(9, String).map((row) => [row, `E0${row}`, `Town ${row}`, ...numbered(300, (n) => `${row}${String(n).padStart(3, '0')}`)])
  const parts = partsIn(tableOf([NAMES, ...ROWS]))
  const named = parts.filter(({ text }) => text.includes('\n'))

  test('is cut between its columns: each value stands below its own name, once', () => {
    const seen = new Map<string, string>()
    for (const part of named) for (const [name, value] of namedIn(part)) {
      if (['Row', 'Code', 'Area'].includes(name)) continue
      expect(seen.has(value)).toBe(false)
      seen.set(value, name)
    }
    expect(seen.size).toBe(2_700)
    for (const [value, name] of seen) expect(name).toBe(`relief_${Number(value.slice(1))}_total`)
  })

  test('each part says which rows it is about, has as many of them as it has room for, and none is too long', () => {
    for (const { text } of named) {
      expect(text).toStartWith('| Row | Code | Area | relief_')
      expect(text).toMatch(/\n\| \d \| E0\d \| Town \d \| /)
      expect(text.length).toBeLessThanOrEqual(1_600 + 1_000)
    }
    expect(named[0]!.text.split('\n').length).toBeGreaterThan(3)
  })

  test('columns that are empty in these rows are left out, and a row with other columns than the names is told as it stands', () => {
    const empty = ROWS.map((row) => row.map((cell, at) => (at > 100 && at < 290 ? '' : cell)))
    const all = partsIn(tableOf([NAMES, ...empty])).filter(({ text }) => text.includes('\n')).map(({ text }) => text).join('\n')
    expect(all).toContain('relief_300_total')
    expect(all).not.toContain('relief_150_total')

    const odd = partsIn(tableOf([NAMES, ROWS[0]!, ['Sum', 'of', 'all'], ROWS[1]!])).map(({ text }) => text)
    expect(odd).toContain('| Sum | of | all |')
    expect(odd.filter((text) => text.includes('\n| 2 | E02 |')).length).toBeGreaterThan(2)
  })

  test('its place is that of its first row, and what comes after the table stands in a part of its own', () => {
    const all = partsIn(`# Reliefs\n\n${tableOf([NAMES, ...ROWS])}\n\nThe end.\n`)
    expect(new Set(all.map(({ place }) => place))).toEqual(new Set(['Reliefs']))
    expect(all.at(-1)!.text).toBe('The end.')
    expect([named[0]!.place, named.at(-1)!.place]).toEqual(['Line 3', 'Line 11'])
    expect(named.at(-1)!.text).toContain('\n| 9 | E09 |')
  })

  test('no more parts than somebody asks for', () => {
    const read = convertText(tableOf([NAMES, ...ROWS]), 'markdown')
    if (read.kind !== 'text') throw new Error(read.why)
    expect(partsOf(read, 7).length).toBeLessThanOrEqual(8)
  })
})

describe('a file of values with very many columns', () => {
  const cellIn = (value: string, separator: string) => (new RegExp(`["\n${separator}]`).test(value) ? `"${value.replaceAll('"', '""')}"` : value)
  const fileOf = (rows: string[][], separator: string) => rows.map((row) => row.map((cell) => cellIn(cell, separator)).join(separator)).join('\r\n')
  const NAMES = ['code', 'area', ...numbered(250, (n) => `relief_${n}_total`)]
  const ROWS = numbered(5, String).map((row) => [`E0${row}`, `Town ${row}, "old" | new`, ...numbered(250, (n) => `${row}${String(n).padStart(3, '0')}`)])
  const partsOfFile = (text: string) => {
    const read = convertText(text, 'table')
    if (read.kind !== 'text') throw new Error(read.why)
    return { notes: read.notes, parts: partsOf(read) }
  }

  test.each([[','], [';'], ['\t']])('has each value below its name, separated by %j', (separator) => {
    const { parts, notes } = partsOfFile(fileOf([NAMES, ...ROWS], separator))
    expect(notes).toEqual([])
    const all = parts.filter(({ text }) => text.includes('\n')).flatMap(({ text }) => namedIn({ place: '', text: text.replaceAll('\\|', '/') }))
    // the first columns stand in every part
    const values = new Set(all.filter(([name]) => name.startsWith('relief_')).map((one) => one.join(' ')))
    expect(values.size).toBe(1_250)
    for (const [name, value] of [...values].map((one) => one.split(' ') as [string, string])) expect(name).toBe(`relief_${Number(value.slice(1))}_total`)
    expect(all).toContainEqual(['area', 'Town 3, "old" / new'])
  })

  test('a row with fewer cells has nothing in the last ones, and a text that only looks like a table stays what it was', () => {
    const cutRow = [...ROWS.flatMap((row) => [row, row]), ...ROWS.slice(0, 1).map((row) => row.slice(0, 40))]
    expect(partsOfFile(fileOf([NAMES, ...cutRow], ',')).notes).toEqual([])
    for (const text of [fileOf([NAMES, ['a'], ['b'], ROWS[0]!], ','), `${fileOf([NAMES, ROWS[0]!], ',')}\r\n"without an end`, `${'one word after the other '.repeat(100)}\nand another line`]) {
      expect(partsOfFile(text).notes).toEqual([expect.stringMatching(/^The first line of the table is very long/)])
    }
  })
})

describe('a row that is longer than a part', () => {
  const words = (name: string, count: number) => numbered(count, (n) => `${name} sentence ${n} of it.`).join(' ')
  const ROW = ['7', 'REQ-7', words('Text', 130), 'must', words('Remark', 40), words('Answer', 40)]
  const NAMES = ['Row', 'Id', 'Requirement', 'Priority', 'Remark', 'Answer']

  test('is cut between its cells, and each piece says whose it is', () => {
    const parts = partsIn(tableOf([NAMES, ['6', 'REQ-6', 'Short.', 'may', '', 'Yes.'], ROW, ['8', 'REQ-8', 'Short too.', 'may', '', 'No.']]))
    const pieces = parts.filter(({ text }) => text.includes('| 7 | REQ-7 |'))
    expect(pieces.map(({ text }) => text.split('\n')[0])).toEqual(['| Row | Id | Requirement |', '| Row | Id | Requirement |', '| Row | Id | Priority | Remark |', '| Row | Id | Answer |'])
    const said = pieces.flatMap(namedIn)
    const textBelow = (name: string) => said.filter(([one]) => one === name).map(([, value]) => value).join(' ')
    expect([textBelow('Requirement'), textBelow('Priority'), textBelow('Remark'), textBelow('Answer')]).toEqual([ROW[2]!, 'must', ROW[4]!, ROW[5]!])
    for (const { text } of pieces) expect(text.length).toBeLessThanOrEqual(1_600 + 100)
    // the rows around it stand in parts of their own, with all names
    expect(parts.find(({ text }) => text.includes('REQ-8'))!.text).toBe(`${lineOf(NAMES)}\n| 8 | REQ-8 | Short too. | may | | No. |`)
  })

  test('words with a line through them say so in each piece', () => {
    const blocks = new Blocks()
    const table = blocks.addTable()
    blocks.setHead(table, 'Id | Rule | Since')
    blocks.add({ text: 'Id | Rule | Since', table, isHead: true })
    blocks.add({ text: `R1 | ${struck(words('Old', 150))} | 2026`, table })
    const read = blocks.result()
    if (read.kind !== 'text') throw new Error(read.why)
    const pieces = partsOf(read).slice(1)
    expect(pieces.map(({ text }) => text.split('\n')[0])).toEqual(['Id | Rule', 'Id | Rule', 'Id | Rule', 'Id | Since'])
    for (const { text } of pieces.slice(0, 3)) expect(text).toMatch(/\nR1 \| \[struck out: Old sentence [^\]]+\]$/)
    expect(pieces[3]!.text).toBe('Id | Since\nR1 | 2026')
  })
})

describe('what stands before the rows', () => {
  const headOf = (head: string) => {
    const blocks = new Blocks()
    blocks.setHead(blocks.addTable(), head)
    blocks.add({ text: 'x', table: 0 })
    const read = blocks.result()
    return read.kind === 'text' ? read.tables : null
  }
  test('names of columns, and not the text of a page that somebody wrote into a table', () => {
    const names = numbered(30, (n) => `The number of the column ${n}`).join(' | ')
    expect(headOf(names)).toEqual([names])
    expect(headOf(`${'A long text. '.repeat(200)} | ${'Another one. '.repeat(200)}`)).toBeUndefined()
    expect(headOf('One text without columns. '.repeat(40))).toBeUndefined()
    expect(headOf(numbered(20_000, (n) => `Column ${n}`).join(' | '))).toBeUndefined()
  })
  test('no row that says something: a list of definitions has no head, and a title over a table can be a sentence', () => {
    expect(headOf('"1998 Act" | means the Data Protection Act 1998;')).toBeUndefined()
    expect(headOf('退货 | 顾客在三十天之内可以把商品退回来。')).toBeUndefined()
    for (const head of ['Term | Meaning', 'No. | Name of the person who asks. | Day | Remark', 'Numbers in thousands of a year.\nArea | 2025 | 2026']) expect(headOf(head)).toEqual([head])
    const rows = numbered(60, (n) => `| "Term ${n}" | means what number ${n} of the list of all definitions says, and nothing else; |`)
    const parts = partsIn(`${rows[0]}\n| --- | --- |\n${rows.slice(1).join('\n')}`)
    expect(parts.length).toBeGreaterThan(2)
    expect(parts.filter(({ text }) => text.includes('"Term 1"'))).toHaveLength(1)
  })
  test.each([[9, 9], [30, 9]])('the lines of a head with groups belong together, and its title is one line above them: %i columns, about %i in a part', (count, about) => {
    const blocks = new Blocks()
    const table = blocks.addTable()
    const groups = numbered(count, (n) => `Group ${Math.ceil(n / 2)}, with a long explanation of what everything in it is about`)
    const names = numbered(count, (n) => `Column ${n}, with a long explanation of what everything in it is about`)
    blocks.setHead(table, ['A title of the whole table', groups.join(' | '), names.join(' | ')].join('\n'))
    for (let row = 0; row < 60; row++) blocks.add({ text: numbered(count, (n) => `${row}.${n}`).join(' | '), table })
    const read = blocks.result()
    if (read.kind !== 'text') throw new Error(read.why)
    const parts = partsOf(read)
    expect(parts.length).toBeGreaterThan(1)
    for (const { text } of parts) {
      const [title, ...lines] = text.split('\n')
      expect(title).toBe('A title of the whole table')
      const [over, below, ...rows] = lines.map((line) => line.split(' | '))
      expect(Math.abs(over!.length - about)).toBeLessThan(4)
      for (const [at, group] of over!.entries()) {
        const column = Number(rows[0]![at]!.split('.')[1])
        expect([group, below![at]]).toEqual([expect.stringMatching(new RegExp(`^Group ${Math.ceil(column / 2)}, with .*(?:…|about)$`)), expect.stringMatching(new RegExp(`^Column ${column}, with .*(?:…|about)$`))])
      }
      expect(lines[0]!.length + lines[1]!.length).toBeLessThanOrEqual(1_000)
    }
    expect(new Set(parts.flatMap(({ text }) => text.match(/\b\d+\.\d+\b/g) ?? [])).size).toBe(60 * count)
  })
})

test('a table of 1,000 columns and 2,000 rows is cut in a second or two', () => {
  const names = numbered(1_000, (n) => `A name of column ${n}`)
  const text = tableOf([names, ...numbered(2_000, String).map((row) => names.map((_, at) => (at % 3 === 0 ? row : '')))])
  const began = performance.now()
  expect(partsIn(text).length).toBeGreaterThan(1_000)
  expect(performance.now() - began).toBeLessThan(10_000)
}, 30_000)
