import { describe, expect, test } from 'bun:test'
import type { PieceContent } from '@nexgile/agent-runtime/recognition'
import { askAgainIn, pieceAt, piecesShown, type PieceView, saysDay, sureIn } from '../found.ts'
import { contentOfDraft, draftOf, isSameContent, numberIn } from '../piece-draft.ts'
import { boxOfPiece, isUnsure, type PageView, placesOf } from '../recognised.ts'

let count = 0
const piece = (content: PieceContent, more: Partial<PieceView> = {}): PieceView => ({ number: ++count, content, x: 500, y: 500, w: 200, h: 40, certainty: 97, isSure: true, isUsed: true, inWords: null, corrected: null, ...more })
const word = (number: number, text: string, more: Partial<PageView['lines'][number][number][number]> = {}) => ({ number, text, x: 500, y: 500, w: 80, h: 20, isSure: true, isReplaced: false, corrected: null, ...more })
function page(pieces: PieceView[], words: PageView['lines'][number][number] = [], angle = 0): PageView {
  const everything = { state: 'read' as const, why: null, dueAt: null, readAt: null, isWanted: false, askedAt: null, readBy: null, costUsd: '0', lacks: [], pieces }
  return { page: 1, state: 'read', words: 0, unsure: 0, width: 1000, height: 1400, angle, mayCorrect: true, found: null, everything, text: [], lines: [[words]] }
}
const NOTE: PieceContent = { kind: 'handwriting', text: '3 boxes wet, please look' }
const TABLE: PieceContent = { kind: 'table', rows: [['Lamp R7', '200'], ['Bulb E27', '600']] }
const CHART: PieceContent = { kind: 'chart', chart: { form: 'bars', title: 'Lamps', series: [''], scale: 'axis', rows: [{ name: 'Mon', values: [40] }, { name: 'Tue', values: [62.5] }, { name: 'Wed', values: [null] }] } }
const gone = { was: NOTE, by: 'Otto', at: '2027-01-11T09:00:00Z', isGone: true }

describe('what is shown', () => {
  test('in the order of the page, what is not there at the end, and print only where it says something new', () => {
    const all = [piece(NOTE, { corrected: gone }), piece({ kind: 'print', text: 'Delivery note' }, { isUsed: false }), piece(TABLE, { isUsed: false }), piece({ kind: 'print', text: '8817' })]
    expect(piecesShown(page(all)).map(({ number }) => number)).toEqual([all[2]!, all[3]!, all[0]!].map(({ number }) => number))
    expect(piecesShown({ everything: null })).toEqual([])
  })
  test('a click finds the smallest thing in its place, also on a page that lies askew, and none that is not there', () => {
    const table = piece(TABLE, { w: 600, h: 400 })
    const note = piece(NOTE)
    expect([pieceAt(page([table, note]), 510, 505), pieceAt(page([table, note]), 510, 600), pieceAt(page([table, note]), 10, 10)]).toEqual([note, table, null])
    // turned by 90 degrees, a wide note stands upright on the picture
    expect([pieceAt(page([note], [], 90), 500, 590), pieceAt(page([note], [], 90), 590, 500)]).toEqual([note, null])
    expect(pieceAt(page([piece(NOTE, { corrected: gone })]), 500, 500)).toBeNull()
  })
  test('the part of the page around it is as large as the thing, with a little room', () => {
    expect(boxOfPiece(page([]), { x: 500, y: 500, w: 200, h: 40 })).toEqual({ x: 384, y: 464, width: 232, height: 72 })
  })
  test('the page asks often only while something is read', () => {
    expect([askAgainIn('open'), askAgainIn('reading'), askAgainIn('waiting'), askAgainIn('read'), askAgainIn(undefined)]).toEqual([3_000, 3_000, 30_000, 30_000, 30_000])
    expect(sureIn('en', 86)).toBe('86%')
  })
})

test('a day that stands in the words of a stamp already is not said a second time', () => {
  expect(['RECEIVED 11 Jan 2027', 'EINGEGANGEN\n11.01.2027', 'Received 11-JAN-2027 Gate 2'].map((text) => saysDay(text, '2027-01-11'))).toEqual([true, true, true])
  expect(['PAID 01/11/2027', 'PAID 111 Jan 2027', 'PAID 12 Jan 2027', ''].map((text) => saysDay(text, '2027-01-11'))).toEqual([false, false, false, false])
})

describe('where a value stands', () => {
  test('in a note by hand and in a chart, and not in what the first reading took for words there', () => {
    const [note, chart] = [piece({ kind: 'handwriting', text: 'please send 1250 lamps' }, { isSure: false }), piece(CHART)]
    const view = page([note, chart], [word(1, '1250', { isReplaced: true, isSure: false }), word(2, '8817')])
    expect(placesOf(view, [{ name: 'lamps', value: 1250 }, { name: 'number', value: '8817' }, { name: 'tuesday', value: 62.5 }])).toEqual([
      { name: 'lamps', value: 1250, places: [], pieces: [note.number], isSure: false },
      { name: 'number', value: '8817', places: [[2]], pieces: [], isSure: true },
      { name: 'tuesday', value: 62.5, places: [], pieces: [chart.number], isSure: true },
    ])
    expect(view.lines.flat(2).map(isUnsure)).toEqual([false, false])
  })
  test('an agent that read it before a person put it right has given what was read then', () => {
    const right = piece({ kind: 'handwriting', text: 'lamps: 1450' }, { corrected: { ...gone, was: { kind: 'handwriting', text: 'lamps: 1250' }, isGone: false } })
    expect(placesOf(page([right]), [{ name: 'now', value: 1450 }, { name: 'before', value: 1250 }]).map(({ pieces }) => pieces)).toEqual([[right.number]])
    expect(placesOf(page([right]), [{ name: 'before', value: 1250 }])).toHaveLength(1)
  })
})

describe('what a person writes', () => {
  const again = (content: PieceContent) => contentOfDraft(draftOf(content, 'de'), content, 'de')
  test('comes back as it was when nothing is changed, for each kind of thing', () => {
    const all: PieceContent[] = [
      NOTE, { ...NOTE, isCrossedOut: true }, TABLE, CHART, { kind: 'print', text: 'a\nb' }, { kind: 'formula', latex: 'U = R \\cdot I' }, { kind: 'stamp', text: 'PAID', day: '2027-01-11' }, { kind: 'stamp', text: 'PAID', day: null },
      { kind: 'signature', isThere: false }, { kind: 'picture', text: '' }, { kind: 'tick', isOn: true, text: 'Paid' },
      { kind: 'chart', chart: { form: 'lines', title: '', series: ['2025', '2026'], scale: 'percent', rows: [{ name: 'Q1', values: [-1.5, 1250.25] }] } },
    ]
    for (const content of all) {
      const done = again(content)
      expect(done).toEqual({ is: 'content', content })
      expect(done.is === 'content' && isSameContent(done.content, content)).toBe(true)
    }
    expect(isSameContent(NOTE, { text: '3 boxes wet, please look', kind: 'handwriting' })).toBe(true)
    expect(isSameContent(NOTE, { ...NOTE, isCrossedOut: true })).toBe(false)
  })
  test('is cleaned as the Runtime cleans it, and nothing at all is nothing', () => {
    expect(contentOfDraft({ is: 'text', text: '  40  days \r\n or  more ', isCrossedOut: false }, NOTE, 'en')).toEqual({ is: 'content', content: { kind: 'handwriting', text: '40 days\nor more' } })
    expect([contentOfDraft({ is: 'text', text: ' \n ', isCrossedOut: false }, NOTE, 'en').is, contentOfDraft({ is: 'grid', title: null, head: null, rows: [['', ' ']] }, TABLE, 'en').is]).toEqual(['empty', 'empty'])
  })
  test('a row, a column and a colour in which nothing stands are taken away', () => {
    expect(contentOfDraft({ is: 'grid', title: null, head: null, rows: [['Lamp', '', '200'], ['', '', ''], ['Bulb', '', '']] }, TABLE, 'en')).toEqual({ is: 'content', content: { kind: 'table', rows: [['Lamp', '200'], ['Bulb', '']] } })
    const done = contentOfDraft({ is: 'grid', title: ' Lamps ', head: ['2026', ''], rows: [['Mon', '1,250', ''], ['', '', ''], ['Tue', '?', '']] }, CHART, 'en')
    expect(done).toMatchObject({ content: { chart: { title: 'Lamps', series: ['2026'], rows: [{ name: 'Mon', values: [1250] }, { name: 'Tue', values: [null] }] } } })
  })
  test('a value of a chart that is no number says where it stands, also behind an empty row', () => {
    expect(contentOfDraft({ is: 'grid', title: '', head: [''], rows: [['Mon', '40'], ['', ''], ['Tue', 'about 60']] }, CHART, 'en')).toEqual({ is: 'no_number', row: 2, column: 1 })
  })
  test('numbers are read as the language writes them', () => {
    const read = (language: 'en' | 'de') => ['1.250', '1,250', '12,5', '12.5', '1.250,75', '1,250.75', '1.250.000', "1'250", '−3', '+4', '85 %', '1.2.3', 'x', ''].map((text) => numberIn(text, language))
    expect(read('de')).toEqual([1250, 1.25, 12.5, 12.5, 1250.75, 1250.75, 1250000, 1250, -3, 4, 85, null, null, null])
    expect(read('en')).toEqual([1.25, 1250, 12.5, 12.5, 1250.75, 1250.75, 1250000, 1250, -3, 4, 85, null, null, null])
  })
})
