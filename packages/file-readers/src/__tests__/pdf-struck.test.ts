/**
 * The words of a PDF that have a line through them (#2498). `printed/struck-browser.pdf` was printed by Chromium from a made-up page, and
 * `printed/struck-office.pdf` by LibreOffice 24.2 from a made-up Word file, with its open changes shown.
 */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { renderMarks } from '../marks.ts'
import { openPdf } from '../pdf.ts'
import { linesOf, type PdfWords } from '../pdf-lines.ts'
import { linesDrawn, struckThrough, type PdfLine } from '../pdf-struck.ts'
import { FIXTURES } from '../testing/fixtures.ts'

/** Words of `size` that begin at `x` and stand at `y`; a letter is as wide as in a font for code. */
const at = (str: string, x: number, y = 700, size = 10): PdfWords => ({ str, width: str.length * size * 0.6, transform: [size, 0, 0, size, x, y] })
const line = (from: number, to: number, y = 703, thickness = 0.8): PdfLine => ({ ends: [[from, y], [to, y]], thickness })
const read = (words: PdfWords[], lines: PdfLine[]) => renderMarks(linesOf(struckThrough(words, lines)))

describe('a line through words', () => {
  const RULE = 'We pay in ten days' // 6 points a letter

  test('strikes those that it goes through, whole words where its ends are near their edges', () => {
    expect(read([at(RULE, 0)], [line(0, 108)])).toBe('~~We pay in ten days~~ (removed)')
    expect(read([at(RULE, 0)], [line(60, 78)])).toBe('We pay in ~~ten~~ (removed) days')
    expect(read([at(RULE, 0)], [line(61.2, 76.9)])).toBe('We pay in ~~ten~~ (removed) days')
    expect(read([at(RULE, 0)], [line(0, 36), line(84, 108)])).toBe('~~We pay~~ (removed) in ten ~~days~~ (removed)')
    // a part of a word
    expect(read([at('500 EUR', 0)], [line(0, 6)])).toBe('~~5~~ (removed)00 EUR')
  })

  test('strikes pieces that stand side by side as one passage, and a cell alone', () => {
    expect(read([at('We pay in ', 0), at('ten', 60), at(' days', 78)], [line(60, 108)])).toBe('We pay in ~~ten days~~ (removed)')
    expect(read([at('Card', 0), at('1 EUR', 90), at('must', 200)], [line(90, 120)])).toBe('Card   ~~1 EUR~~ (removed)   must')
  })

  test('is none below or above the words, as thick as a mark of a pen, upright, or longer than the words', () => {
    for (const other of [line(0, 108, 698.5), line(0, 108, 709), line(0, 108, 703, 3), { ends: [[50, 690], [50, 720]], thickness: 0.5 } as PdfLine, line(-40, 150), line(-40, 108), line(0, 150)]) expect(read([at(RULE, 0)], [other])).toBe(RULE)
    expect(read([at(RULE, 0)], [])).toBe(RULE)
  })

  test('strikes words on a page that lies on its side', () => {
    const turned: PdfWords = { ...at(RULE, 0), transform: [0, 10, -10, 0, 100, 50] }
    expect(read([turned], [{ ends: [[97, 110], [97, 128]], thickness: 0.8 }])).toBe('We pay in ~~ten~~ (removed) days')
  })
})

describe('the lines that a page draws', () => {
  const OPS = { save: 10, restore: 11, transform: 12, moveTo: 13, lineTo: 14, curveTo: 15, closePath: 18, rectangle: 19, stroke: 20, fill: 22, endPath: 28, setLineWidth: 2, setGState: 9, constructPath: 91, paintFormXObjectBegin: 74, paintFormXObjectEnd: 75 }
  const drawn = (...steps: [keyof typeof OPS, ...unknown[]][]) => linesDrawn({ fnArray: steps.map(([name]) => OPS[name]), argsArray: steps.map(([, ...args]) => args) }, OPS)

  test('are strokes and narrow bars, where the page has moved and sized them', () => {
    expect(drawn(['save'], ['transform', 2, 0, 0, 2, 10, 20], ['setLineWidth', 0.5], ['constructPath', [13, 14], [0, 5, 30, 5]], ['stroke'], ['restore'], ['constructPath', [19], [0, 5, 30, 1]], ['fill'])).toEqual([
      { ends: [[10, 30], [70, 30]], thickness: 1 },
      { ends: [[0, 5.5], [30, 5.5]], thickness: 1 },
    ])
    expect(drawn(['setGState', [['LW', 0.25]]], ['paintFormXObjectBegin', [1, 0, 0, 1, 0, 100], null], ['constructPath', [13, 14], [0, 5, 30, 5]], ['stroke'], ['paintFormXObjectEnd'])).toEqual([{ ends: [[0, 105], [30, 105]], thickness: 0.25 }])
  })

  test('are no boxes, curves, points, and nothing that is not painted', () => {
    expect(drawn(['constructPath', [19], [0, 5, 30, 12]], ['fill'], ['constructPath', [13, 15], [0, 5, 10, 6, 20, 4, 30, 5]], ['stroke'], ['constructPath', [13, 14], [0, 5, 1, 5]], ['stroke'], ['constructPath', [13, 14], [0, 5, 30, 5]], ['endPath'])).toEqual([])
    // a drawing of thousands of lines
    expect(drawn(...Array.from({ length: 5002 }, () => [['constructPath', [13, 14], [0, 5, 30, 5]], ['stroke']] as [keyof typeof OPS, ...unknown[]][]).flat())).toEqual([])
  })
})

describe('whole files', () => {
  const textOf = async (name: string) => {
    for await (const part of (await openPdf(new Uint8Array(readFileSync(join(FIXTURES, 'printed', name))))).parts(1)) return part!
    throw new Error('no page')
  }

  test('a page printed by a browser: words, letters, a paragraph of two lines, cells, other scripts, a turned line; no underline, border or arrow', async () => {
    const { markdown, notes } = await textOf('struck-browser.pdf')
    expect(markdown.trim().split('\n')).toEqual([
      'Rules of the shop',
      'We answer within ~~2 days~~ (removed) 5 days. Underlined words and a link hold.',
      '~~Refunds are paid within 14 days after the parcel came back, and the customer pays~~ (removed)',
      '~~for the way. This whole paragraph goes over more than one line and is gone.~~ (removed)',
      'The fee is ~~12 EUR~~ (removed), the limit ~~5~~ (removed)00 EUR, ill~~i~~ (removed)mited.',
      'Card ~~1 EUR~~ (removed) must',
      'Invoice 20 EUR ~~must~~ (removed)',
      'const ~~LAST_HOUR~~ (removed) = 14',
      '投标文件 ~~必须提交~~ (removed) 完整',
      'הכלל ~~הישן הזה~~ (removed) בוטל',
      'yes it is',
      '~~A large old title~~ (removed)',
      'On its ~~side~~ (removed) here',
    ])
    expect(notes).toEqual([{ code: 'struck_text', count: 12, places: [] }])
  })

  test('a Word file printed with its open changes: what would go is struck through', async () => {
    const { markdown, notes } = await textOf('struck-office.pdf')
    expect(markdown.trim().split('\n')).toEqual([
      'We answer within ~~2 days~~ (removed) 5 days. Underlined and ~~double struck words~~ (removed) end.',
      'Open change: pay in ~~ten~~ (removed)seven days.',
      '~~A long paragraph that is struck as a whole goes over more than one line of the page, so~~ (removed)',
      '~~that each of its lines has a line through it, and no word of it holds any more today.~~ (removed)',
      'Card   ~~1 EUR~~ (removed)   must',
      'Two lines of a cell that is narrow   20 EUR   ~~must~~ (removed)',
    ])
    expect(notes).toEqual([{ code: 'struck_text', count: 6, places: [] }])
  })
})
