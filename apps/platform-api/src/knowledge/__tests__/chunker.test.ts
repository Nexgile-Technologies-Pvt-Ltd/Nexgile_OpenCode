/**
 * The chunker of SAG-02 step 5: sections by headings (ATX and setext, not inside fenced code), heading paths and
 * `headingText`, pieces of at most 1,500 characters with 150 of overlap, a single long paragraph cut, empty input.
 * DRD-2: a table over several pieces keeps its heading row, no row is cut in two, and the pieces put together again
 * have it once.
 */
import { describe, expect, test } from 'bun:test'
import { CHUNK_MAX_CHARS, CHUNK_OVERLAP_CHARS, chunkMarkdown, joinLongParagraphs, joinPieces, overlapOf, sectionsOf, splitSection } from '../chunker.ts'

const words = (n: number, word = 'lorem') => Array.from({ length: n }, (_, i) => `${word}${i}`).join(' ')

describe('heading paths', () => {
  test('each section keeps the path of headings above it; heading_text joins it with " > "', () => {
    const md = ['Before any heading.', '', '# Guide', 'Intro text.', '## Install', 'Run the installer.', '### Linux', 'Use the package.', '## Use', 'Open the app.', '# Appendix', 'Notes.'].join('\n')
    const chunks = chunkMarkdown(md)
    expect(chunks.map((c) => [c.headingPath, c.text])).toEqual([
      [[], 'Before any heading.'],
      [['Guide'], 'Intro text.'],
      [['Guide', 'Install'], 'Run the installer.'],
      [['Guide', 'Install', 'Linux'], 'Use the package.'],
      [['Guide', 'Use'], 'Open the app.'],
      [['Appendix'], 'Notes.'],
    ])
    expect(chunks[3]!.headingText).toBe('Guide > Install > Linux')
    expect(chunks[0]!.headingText).toBe('')
    expect(chunks.map((c) => c.ordinal)).toEqual([0, 1, 2, 3, 4, 5])
  })

  test('setext headings count, closing hashes are dropped, a heading with nothing under it is a line of the text above', () => {
    const md = ['Title', '=====', '', 'Body one.', '', 'Part', '----', '', 'Body two.', '', '## Empty ##', '## Last ##', 'End.'].join('\n')
    expect(chunkMarkdown(md).map((c) => [c.headingText, c.text])).toEqual([
      ['Title', 'Body one.'],
      ['Title > Part', 'Body two.'],
      ['Title', '## Empty'],
      ['Title > Last', 'End.'],
    ])
  })

  test('demands that are headings of their own are kept in order; a document of headings alone stays empty', () => {
    const md = ['# 3 Demands', '', '## 3.1 Sign-in', '', '### 3.1.1 The supplier shall offer single sign-on.', '', '### 3.1.2 The supplier shall lock an account.', '', '## 3.2 Reports', '', 'As printed today.', '', '### 3.2.1 The system shall print.'].join('\n')
    const chunks = chunkMarkdown(md)
    expect(chunks.map((c) => [c.headingText, c.text])).toEqual([
      ['3 Demands > 3.1 Sign-in', '### 3.1.1 The supplier shall offer single sign-on.\n\n### 3.1.2 The supplier shall lock an account.'],
      ['3 Demands > 3.2 Reports', 'As printed today.\n\n### 3.2.1 The system shall print.'],
    ])
    expect(chunkMarkdown('# Title\n\n## Part')).toEqual([])
  })

  test('a # line inside fenced code is text, not a heading; a table separator is not a setext underline', () => {
    const md = ['# Shell', '```bash', '# not a heading', 'echo hi', '```', '', '|a|b', '---|---', '|1|2'].join('\n')
    const [only, ...rest] = chunkMarkdown(md)
    expect(rest).toEqual([])
    expect(only!.headingPath).toEqual(['Shell'])
    expect(only!.text).toContain('# not a heading')
    expect(only!.text).toContain('---|---')
    expect(sectionsOf(md).map((s) => s.path)).toEqual([[], ['Shell']])
  })

  test('a table without a line between its bars, as an older reading of a spreadsheet has it', () => {
    const md = '## Pricing\n|Plan|Monthly price|Seats\n----|-------------|-----\n|Team | 4711 | 50|'
    expect(chunkMarkdown(md)).toEqual([{ ordinal: 0, headingPath: ['Pricing'], headingText: 'Pricing', text: '|Plan|Monthly price|Seats\n----|-------------|-----\n|Team | 4711 | 50|' }])
  })
})

describe('sizes and overlap', () => {
  test('paragraphs fill pieces of at most 1,500 characters; each piece after the first starts with the end of the one before', () => {
    const paragraphs = Array.from({ length: 12 }, (_, i) => words(40, `p${i}w`))
    const chunks = chunkMarkdown(`# Long\n\n${paragraphs.join('\n\n')}`)
    expect(chunks.length).toBeGreaterThan(2)
    for (const c of chunks) {
      expect(c.text.length).toBeLessThanOrEqual(CHUNK_MAX_CHARS)
      expect(c.headingPath).toEqual(['Long'])
    }
    for (let i = 1; i < chunks.length; i++) {
      const before = chunks[i - 1]!.text
      const overlap = chunks[i]!.text.split('\n\n')[0]!
      expect(overlap.length).toBeGreaterThan(0)
      expect(overlap.length).toBeLessThanOrEqual(CHUNK_OVERLAP_CHARS)
      expect(before.endsWith(overlap)).toBe(true)
    }
    // every paragraph is in some chunk, whole
    for (const p of paragraphs) expect(chunks.some((c) => c.text.includes(p))).toBe(true)
  })

  test('a single paragraph longer than a piece is cut at spaces, with the overlap, and loses no word', () => {
    const text = words(900)
    const pieces = splitSection(text, CHUNK_MAX_CHARS, CHUNK_OVERLAP_CHARS)
    expect(pieces.length).toBeGreaterThan(3)
    for (const p of pieces) expect(p.length).toBeLessThanOrEqual(CHUNK_MAX_CHARS)
    const seen = new Set(pieces.flatMap((p) => p.split(/\s+/)))
    for (const w of text.split(' ')) expect(seen.has(w)).toBe(true)
    // no word is cut in two
    for (const p of pieces) for (const w of p.split(/\s+/)) expect(w).toMatch(/^lorem\d+$/)
  })

  test('a word longer than a piece is cut where it must be', () => {
    const pieces = splitSection('x'.repeat(4000), 1500, 150)
    for (const p of pieces) expect(p.length).toBeLessThanOrEqual(1500)
    expect(pieces.join('').replace(/\s/g, '').length).toBeGreaterThanOrEqual(4000)
  })

  test('neither a cut nor the overlap parts a character of two code units', () => {
    for (const lead of ['', 'a']) {
      const pieces = splitSection(lead + '😀'.repeat(3000), 1500, 150)
      expect(pieces.length).toBeGreaterThan(3)
      for (const p of pieces) expect([p.length <= 1500, p.isWellFormed()]).toEqual([true, true])
      const own = pieces.map((p, i) => (i === 0 ? p : p.split('\n\n').at(-1)!)).join('')
      expect(own).toBe(lead + '😀'.repeat(3000))
    }
  })

  test('a short section is one piece, as it is', () => {
    expect(splitSection('  Just this.  ', 1500, 150)).toEqual(['Just this.'])
  })
})

describe('tables (DRD-2)', () => {
  const HEAD = '| Key | Rule |\n| --- | --- |'
  const rows = (n: number, from = 0) => Array.from({ length: n }, (_, i) => `| KEY-${from + i} | ${words(12, `r${from + i}w`)} |`)
  const join = (pieces: string[]) => joinPieces(pieces, CHUNK_OVERLAP_CHARS)
  const split = (text: string) => splitSection(text, CHUNK_MAX_CHARS, CHUNK_OVERLAP_CHARS)

  test('each piece of a long table begins with its heading row, every row is whole and there once', () => {
    const table = `${HEAD}\n${rows(80).join('\n')}`
    const pieces = split(table)
    expect(pieces.length).toBeGreaterThan(5)
    for (const p of pieces) expect([p.length <= CHUNK_MAX_CHARS, p.startsWith(`${HEAD}\n| KEY-`)]).toEqual([true, true])
    expect(pieces.flatMap((p) => p.split('\n').slice(2))).toEqual(rows(80))
    expect(join(pieces)).toBe(table)
  })

  test('text around a table, and two tables with the same heading row, come back as they were', () => {
    const texts = [words(120, 'before'), `${HEAD}\n${rows(30).join('\n')}`, words(20, 'between'), `${HEAD}\n${rows(30, 100).join('\n')}`, `${HEAD}\n${rows(3, 200).join('\n')}`, words(120, 'after')]
    const pieces = split(texts.join('\n\n'))
    for (const p of pieces) expect(p.length).toBeLessThanOrEqual(CHUNK_MAX_CHARS)
    for (const row of [...rows(30), ...rows(30, 100), ...rows(3, 200)]) expect(pieces.some((p) => p.split('\n').includes(row))).toBe(true)
    expect(join(pieces)).toBe(texts.join('\n\n'))
    // the overlap after a table is whole rows
    for (const p of pieces.slice(1)) expect(p).toMatch(/^(\| (Key|KEY-\d+) \| |\w)/)
  })

  test('a table without outer bars, as a spreadsheet gives one, and one right under a line of text', () => {
    const sheet = `Plan|Price\n----|-----\n${Array.from({ length: 200 }, (_, i) => `Plan ${i} | ${i * 11}`).join('\n')}`
    for (const p of split(sheet)) expect(p).toStartWith('Plan|Price\n----|-----\nPlan ')
    expect(join(split(sheet))).toBe(sheet)
    const [first, second] = split(`The rules:\n${HEAD}\n${rows(40).join('\n')}`)
    expect(first).toStartWith(`The rules:\n\n${HEAD}\n| KEY-0 |`)
    expect(second).toStartWith(`${HEAD}\n| KEY-`)
  })

  test('a row longer than a piece is cut as text and loses no word; a heading row longer than half a piece is not repeated', () => {
    const long = `| KEY-x | ${words(500, 'long')} |`
    const pieces = split(`${HEAD}\n${rows(3).join('\n')}\n${long}\n${rows(3, 10).join('\n')}`)
    for (const p of pieces) expect(p.length).toBeLessThanOrEqual(CHUNK_MAX_CHARS)
    const seen = new Set(pieces.flatMap((p) => p.split(/\s+/)))
    for (const w of [...long.split(' '), ...rows(3, 10).join(' ').split(' ')]) expect(seen.has(w)).toBe(true)
    const wide = `| ${words(110, 'column')} | b |\n| --- | --- |`
    const parts = split(`${wide}\n${rows(40).join('\n')}`)
    expect(parts.filter((p) => p.includes('column0 '))).toHaveLength(1)
    for (const row of rows(40)) expect(parts.some((p) => p.split('\n').includes(row))).toBe(true)
  })

  test('bars inside fenced code are no table', () => {
    const code = `\`\`\`\n${HEAD}\n${rows(40).join('\n')}\n\`\`\``
    expect(split(code).filter((p) => p.includes('| Key | Rule |'))).toHaveLength(1)
  })

  test('the pieces of a file read before, whose overlap may begin inside a row, still come back without it', () => {
    const first = `${HEAD}\n${rows(8).join('\n')}`
    const tail = first.slice(first.length - 100).replace(/^\S* /, '')
    expect(tail).not.toStartWith('|')
    for (const overlap of [tail, overlapOf(first, 100)]) expect(joinPieces([first, `${overlap}\n\nThe next words.`], 100)).toBe(`${first}\n\nThe next words.`)
    expect([overlapOf(first, 100), overlapOf(first, 60)]).toEqual([rows(1, 7)[0]!, ''])
  })
})

describe('empty and odd input', () => {
  test('an empty document, blank lines or headings alone give no chunk', () => {
    expect(chunkMarkdown('')).toEqual([])
    expect(chunkMarkdown('\n\n   \n')).toEqual([])
    expect(chunkMarkdown('# A\n## B\n### C')).toEqual([])
  })

  test('CRLF line ends and NUL characters are normalised', () => {
    expect(chunkMarkdown('# Title\r\n\r\nLine one.\u0000\r\nLine two.')).toEqual([{ ordinal: 0, headingPath: ['Title'], headingText: 'Title', text: 'Line one.\nLine two.' }])
  })
})

describe('a long text put together again', () => {
  test('a paragraph keeps the space before it, which says that it belongs to the list entry above', () => {
    const text = `1. First entry.\n\n   Its second paragraph.\n\n${'Filler sentence. '.repeat(100).trim()}\n\n2. Second entry.\n\n    Its second paragraph.`
    const pieces = splitSection(text, CHUNK_MAX_CHARS, CHUNK_OVERLAP_CHARS)
    expect(pieces.length).toBeGreaterThan(1)
    const whole = joinPieces(pieces)
    expect(whole).toContain('1. First entry.\n\n   Its second paragraph.')
    expect(whole).toContain('2. Second entry.\n\n    Its second paragraph.')
  })

  test('the parts of a list without blank lines are joined with what the reader asks for', () => {
    const list = Array.from({ length: 60 }, (_, i) => `2.${i + 1} A rule of the list. Its second sentence ${i + 1}.`)
    const cut = joinPieces(splitSection(list.join('\n'), CHUNK_MAX_CHARS, CHUNK_OVERLAP_CHARS))
    expect(cut).toContain('\n\n')
    expect(joinLongParagraphs(cut, '\n').split(/\n(?=2\.\d)/).map((entry) => entry.replaceAll('\n', ' '))).toEqual(list)
    expect(joinLongParagraphs(cut)).not.toContain('\n\n')
  })

  const entry = (n: number) => `Every service number ${n} writes what it did into the log, with the time and the name of the step, so that a person can follow it.`
  const numbersOf = (text: string) => text.split('\n').flatMap((line) => /^\s*(?:Rule )?(\d+)\\?[.)] +\S/.exec(line)?.[1] ?? [])

  test.each([
    ['1. text', (n: number) => `${n}. ${entry(n)}`],
    ['1) text', (n: number) => `${n}) ${entry(n)}`],
    ['1\\. text of a converter', (n: number) => `${n}\\. ${entry(n)}`],
    ['Rule 1. text', (n: number) => `Rule ${n}. ${entry(n)}`],
  ])('no entry of a long numbered list loses its number at a cut: %s', (_, line) => {
    const list = Array.from({ length: 80 }, (_unused, i) => line(i + 1))
    const pieces = splitSection(list.join('\n'), CHUNK_MAX_CHARS, CHUNK_OVERLAP_CHARS)
    expect(pieces.length).toBeGreaterThan(5)
    for (const piece of pieces) {
      expect(piece.length).toBeLessThanOrEqual(CHUNK_MAX_CHARS)
      expect(piece).not.toMatch(/\n(?:Rule )?\d+\\?[.)]$/)
    }
    expect(joinLongParagraphs(joinPieces(pieces), '\n').split('\n')).toEqual(list)
  })

  test('a file that was cut behind the number of an entry gets the entry back on one line', () => {
    const before = Array.from({ length: 9 }, (_, i) => `${i + 1}. ${entry(i + 1)}`).join('\n')
    const cut = `${before}\n10.\n\n${entry(10)}\n11. ${entry(11)}`
    for (const between of [undefined, '\n']) expect(numbersOf(joinLongParagraphs(cut, between))).toEqual(Array.from({ length: 11 }, (_, i) => String(i + 1)))
  })

  test('lines that a converter broke at a width go on under their entry, also where the file is cut between two of them', () => {
    const broken = (text: string) => text.replace(/(.{1,60})(?: |$)/g, '$1\n').trimEnd().split('\n').join('\n   ')
    const list = Array.from({ length: 40 }, (_, i) => broken(`${i + 1}. ${entry(i + 1)}`)).join('\n')
    const pieces = splitSection(list, CHUNK_MAX_CHARS, CHUNK_OVERLAP_CHARS)
    expect(pieces.length).toBeGreaterThan(3)
    expect(joinLongParagraphs(joinPieces(pieces), '\n')).toBe(list)
    // read before 2026-12-29, the pieces came without the spaces before their first line
    const room = CHUNK_MAX_CHARS - CHUNK_OVERLAP_CHARS - 2
    const old: string[] = []
    for (let from = 0; from < list.length; ) {
      const to = from + room >= list.length ? list.length : list.slice(from, from + room).lastIndexOf('\n') + from + 1
      old.push(list.slice(from, to).trim())
      from = to
    }
    expect(old).toHaveLength(pieces.length)
    expect(joinLongParagraphs(old.join('\n\n'), '\n').replace(/\n */g, '\n')).toBe(list.replace(/\n */g, '\n'))
  })

  const cells = (n: number, words: string) => `| R-${n} | ${words} | yes |`
  const long = Array.from({ length: 24 }, (_, i) => `The system shall do thing ${i + 1} for every order, and it says so.`).join(' ')
  const filler = 'A paragraph of the text around it.'
  test.each([
    ['one long row between others', [3], long],
    ['the first row is the long one', [1], long],
    ['the last row is the long one', [12], long],
    ['two long rows, one after the other', [5, 6], long],
    ['a row that is cut five times', [4], Array(4).fill(long).join(' ')],
    ['a row that has only no room beside the heading row', [4], long.slice(0, 1320)],
    ['a row without a space', [4], '注文を保存する'.repeat(400)],
  ] as const)('a table keeps its rows whole where one is longer than a piece: %s', (_, at, words) => {
    const table = ['| No. | Demand | Must |', '| --- | --- | --- |', ...Array.from({ length: 12 }, (_unused, i) => cells(i + 1, (at as readonly number[]).includes(i + 1) ? words : `The system shall do part ${i + 1}.`))].join('\n')
    const text = `${filler}\n\n${table}\n\n${filler}`
    const pieces = splitSection(text, CHUNK_MAX_CHARS, CHUNK_OVERLAP_CHARS)
    expect(pieces.length).toBeGreaterThan(1)
    for (const between of [undefined, '\n']) expect(joinLongParagraphs(joinPieces(pieces), between)).toBe(text)
  })

  test('a short paragraph between two long ones is there once', () => {
    const long = (word: string) => Array.from({ length: 400 }, (_, i) => `${word}${i}`).join(' ').slice(0, 1340).trim()
    const text = [long('first'), long('second'), 'A short one.', long('third'), 'N/A', 'N/A', long('fourth')].join('\n\n')
    const pieces = splitSection(text, CHUNK_MAX_CHARS, CHUNK_OVERLAP_CHARS)
    expect(joinPieces(pieces)).toBe(text)
    // a text that is known by its hash from before is read as it was
    expect(joinPieces(pieces, CHUNK_OVERLAP_CHARS, true).split('A short one.')).toHaveLength(3)
  })

  test('two tables stay two, also with the same heading row', () => {
    const table = ['| No. | Demand |', '| --- | --- |', ...Array.from({ length: 30 }, (_, i) => `| ${i + 1} | The system shall do part ${i + 1} of it. |`)].join('\n')
    const text = `${table}\n\n${table}`
    expect(joinLongParagraphs(joinPieces(splitSection(text, CHUNK_MAX_CHARS, CHUNK_OVERLAP_CHARS)))).toBe(text)
  })
})
