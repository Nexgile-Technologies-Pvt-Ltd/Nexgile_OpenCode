/**
 * The chunker of SAG-02 step 5: sections by headings (ATX and setext, not inside fenced code), heading paths and
 * `headingText`, pieces of at most 1,500 characters with 150 of overlap, a single long paragraph cut, empty input.
 */
import { describe, expect, test } from 'bun:test'
import { CHUNK_MAX_CHARS, CHUNK_OVERLAP_CHARS, chunkMarkdown, sectionsOf, splitSection } from '../chunker.ts'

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

  test('setext headings count, closing hashes are dropped, a heading without text gives no chunk', () => {
    const md = ['Title', '=====', '', 'Body one.', '', 'Part', '----', '', 'Body two.', '', '## Empty ##', '## Last ##', 'End.'].join('\n')
    expect(chunkMarkdown(md).map((c) => [c.headingText, c.text])).toEqual([
      ['Title', 'Body one.'],
      ['Title > Part', 'Body two.'],
      ['Title > Last', 'End.'],
    ])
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

  test('the sheet heading markitdown writes for a spreadsheet', () => {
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
