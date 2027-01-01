/**
 * EAS-6: a table that went out with twelve rules, and what came back after people and programs did what they do with tables. No verdict is
 * lost, none is there twice, and none stands at another rule; what is not certain names its row.
 *
 * `files/` was saved by LibreOffice 24.2 and by openpyxl from the table of `written()`, filled in as `SAID` says.
 */
import { describe, expect, test } from 'bun:test'
import { join } from 'node:path'
import type { VerdictFileFault } from '@nexgile/platform-client'
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate'
import { placeRows, type PlacedRow, type RuleOfFile } from '../place.ts'
import { keyOf, readVerdictFile, VerdictFileRefused } from '../read-file.ts'
import { columnOf, fillIn, open, saveCsv, saveExcel, type Opened, type Said } from './fill.ts'
import { RULES, written } from './rules.ts'

type Bytes = Uint8Array<ArrayBuffer>
const zipped = (parts: Record<string, Uint8Array>): Bytes => new Uint8Array(zipSync(parts))
const file = async (name: string): Promise<Bytes> => new Uint8Array(await Bun.file(join(import.meta.dir, 'files', name)).arrayBuffer())

/** What the expert says of each rule; the fifth stays empty. */
const SAID: Readonly<Record<number, Said>> = {
  1: { verdict: 'Right', sure: 'Sure' },
  2: { verdict: 'Wrong' },
  3: { verdict: 'Partly right', right: '=2+2 is how it begins.' },
  4: { verdict: 'richtig' },
  6: { verdict: 'OK' },
  7: { verdict: 'I do not know' },
  8: { verdict: 'Right' },
  9: { verdict: 'Wrong' },
  10: { verdict: 'Right' },
  11: { verdict: 'Right', remark: 'See https://garden.test/pack' },
  12: { verdict: 'RIGHT' },
}
const ANSWERS: Readonly<Record<number, string>> = { 1: 'right', 2: 'wrong', 3: 'nearly', 4: 'right', 6: 'right', 7: 'unknown', 8: 'right', 9: 'wrong', 10: 'right', 11: 'right', 12: 'right' }
const filled = (o = open(written())): Opened => fillIn(o, ({ number }) => SAID[number] ?? null)

const back = (bytes: Bytes, rules: readonly RuleOfFile[] = RULES, others: readonly string[] = []) => {
  const read = readVerdictFile(bytes)
  return { ...placeRows(read.rows, rules, { expert: read.expert, ofOthers: new Set(others) }), expert: read.expert }
}
const placeOf = (r: PlacedRow) => RULES.find((x) => x.id === r.sampleRuleId)?.place ?? 0
/** The verdicts at their rules; each rule once, and nothing that is asked. */
function answersOf(rows: readonly PlacedRow[]): Record<number, string> {
  const said = rows.filter((r) => r.answer !== null)
  expect(said.filter((r) => r.problem !== null)).toEqual([])
  expect(new Set(said.map(placeOf)).size).toBe(said.length)
  return Object.fromEntries(said.map((r) => [placeOf(r), r.answer!]))
}
const asked = (rows: readonly PlacedRow[]) => rows.filter((r) => r.problem !== null).map((r) => [r.row, placeOf(r), r.problem, r.said])
const without = (...places: number[]) => Object.fromEntries(Object.entries(ANSWERS).filter(([n]) => !places.includes(Number(n))))
function faultOf(bytes: Bytes): VerdictFileFault | null {
  try {
    readVerdictFile(bytes)
    return null
  } catch (err) {
    if (err instanceof VerdictFileRefused) return err.fault
    throw err
  }
}
/** Changes the parts of an Excel file as text. */
const edited = (bytes: Bytes, change: (xml: string, name: string) => string): Bytes =>
  zipped(Object.fromEntries(Object.entries(unzipSync(bytes)).map(([name, part]) => [name, name.endsWith('.xml') ? strToU8(change(strFromU8(part), name)) : part])))
const move = <T>(row: readonly T[], order: readonly number[]) => order.map((i) => row[i]!)
const ordered = (o: Opened, order: readonly number[]): Opened => ({ ...o, head: move(o.head, order), rows: o.rows.map((r) => move(r, order)) })

describe('saved by other programs', () => {
  test.each([
    ['libreoffice.xlsx', 'Kim Muster'],
    ['openpyxl.xlsx', 'Kim Muster'],
    ['windows-1252.csv', null],
    ['utf-16.csv', null],
  ])('%s', async (name, expert) => {
    const { rows, doubled, expert: who } = back(await file(name))
    expect(answersOf(rows)).toEqual(ANSWERS)
    expect([rows.length, doubled, who]).toEqual([12, 0, expert])
    expect(rows.map((r) => r.row)).toEqual(Array.from({ length: 12 }, (_, i) => i + 2))
    const of = (place: number) => rows.find((r) => placeOf(r) === place)!
    // a text that begins like a formula is a text
    expect([of(3).right, of(1).sure, of(11).remark]).toEqual(['=2+2 is how it begins.', 'sure', 'See https://garden.test/pack'])
    // a CSV file of Windows cannot hold an emoji: that changes no word of the rule
    expect(of(5)).toMatchObject({ answer: null, words: null, problem: null })
  })

  test('libreoffice-used.xlsx: a title above, sorted by the words, rows hidden by a filter, a column of its own, one row gone, one twice, one by hand', async () => {
    const { rows, doubled, expert } = back(await file('libreoffice-used.xlsx'))
    expect([doubled, expert]).toEqual([1, 'Kim Muster'])
    expect(asked(rows)).toEqual([[16, 0, 'no_rule', 'Right']])
    expect(rows.find((r) => r.problem)!.words).toBe('Nobody weighs a letter.')
    expect(answersOf(rows.filter((r) => r.problem === null))).toEqual(without(1))
  })

  test.each<[string, VerdictFileFault]>([
    ['libreoffice.ods', 'open_document'],
    ['libreoffice.xls', 'old_excel'],
    ['password.xlsx', 'locked'],
    // whoever saves a workbook as CSV saves the sheet that is open: the first one says only what to do
    ['first-sheet.csv', 'not_verdicts'],
  ])('%s says what it is', async (name, fault) => {
    expect(faultOf(await file(name))).toBe(fault)
  })
})

describe('treated by people', () => {
  test('sorted by hand, without the hidden column: the rules move, the keys stay where they were', () => {
    const o = filled()
    const key = columnOf(o, 'key')
    const rows = o.rows.toReversed().map((r, i) => r.with(key, o.rows[i]![key]!))
    // two rules have the same words: only the number of the rule in its own row says which is which
    expect(answersOf(back(saveExcel({ ...o, rows })).rows)).toEqual(ANSWERS)
  })

  test('the hidden column is gone; then the number of the rule, too', () => {
    const o = filled()
    const noKey = ordered(o, o.head.flatMap((_, i) => (i === columnOf(o, 'key') ? [] : [i])))
    expect(answersOf(back(saveExcel(noKey)).rows)).toEqual(ANSWERS)
    const noRef = ordered(noKey, noKey.head.flatMap((_, i) => (i === columnOf(noKey, 'rule') ? [] : [i])))
    const { rows } = back(saveCsv(noRef))
    // nobody can say which of the two rules with the same words is meant
    expect(asked(rows)).toEqual([[9, 0, 'no_rule', 'Right'], [10, 0, 'no_rule', 'Wrong']])
    expect(answersOf(rows.filter((r) => r.problem === null))).toEqual(without(8, 9))
  })

  test('columns moved, and others between them', () => {
    const o = filled()
    const turned = ordered(o, o.head.map((_, i) => o.head.length - 1 - i))
    const more: Opened = { ...turned, head: turned.head.flatMap((h) => [h, 'Mine']), rows: turned.rows.map((r) => r.flatMap((c) => [c, 'x'])) }
    expect(answersOf(back(saveExcel(more)).rows)).toEqual(ANSWERS)
  })

  test('the headings written anew in German, one of them written over by nonsense', () => {
    const o = filled()
    const head = o.head.with(columnOf(o, 'verdict'), 'Kims Spalte').with(columnOf(o, 'right'), 'Korrektur').with(columnOf(o, 'words'), 'Regeltext')
    const { rows } = back(saveExcel({ ...o, head }))
    expect(answersOf(rows)).toEqual(ANSWERS)
    expect(rows.find((r) => placeOf(r) === 3)!.right).toBe('=2+2 is how it begins.')
  })

  test('verdicts in other words, in capitals, with signs around them', () => {
    const words = ['  RIGHT! ', '"wrong"', 'Teilweise', 'ja', '', '✓', 'weiß nicht', 'Stimmt.', 'nein', 'oui', 'o.k.', 'juste']
    const o = fillIn(open(written()), ({ number }) => ({ verdict: words[number - 1]! }))
    expect(answersOf(back(saveExcel(o)).rows)).toEqual(ANSWERS)
  })

  test('what is on no list is asked, and is never taken for something near it', () => {
    const words = ['hmm', 'not right?', 'right, since March', 'right/wrong', 'see mail', '1', 'maybe', 'x', '-', 'ok but', 'Wrong right', '=1+1']
    const { rows } = back(saveExcel(fillIn(open(written()), ({ number }) => ({ verdict: words[number - 1]! }))))
    expect(asked(rows).map(([row, place, problem]) => [row, place, problem])).toEqual(words.map((_, i) => [i + 2, i + 1, 'unknown_word']))
    expect(rows.map((r) => r.said)).toEqual(words)
    expect(rows.filter((r) => r.answer !== null)).toEqual([])
  })

  test('a row twice says it once; twice with another verdict is asked; a row by hand and one without anything', () => {
    const o = filled()
    const other = o.rows[1]!.with(columnOf(o, 'verdict'), 'Right')
    const byHand = o.head.map(() => '').with(columnOf(o, 'words'), 'A new rule.').with(columnOf(o, 'verdict'), 'Right')
    const { rows, doubled } = back(saveExcel({ ...o, rows: [...o.rows, o.rows[0]!, other, byHand, o.head.map(() => '')] }))
    expect(doubled).toBe(1)
    expect(asked(rows)).toEqual([[3, 2, 'two_verdicts', 'Wrong'], [15, 2, 'two_verdicts', 'Right'], [16, 0, 'no_rule', 'Right']])
    expect(answersOf(rows.filter((r) => r.problem === null))).toEqual(without(2))
  })

  test('the words of a rule were changed; the same words typed with other quotes and dashes were not', () => {
    const o = filled()
    const words = columnOf(o, 'words')
    const rows = o.rows.with(0, o.rows[0]!.with(words, 'An order below 20 euros costs 2.50 euros more.')).with(3, o.rows[3]!.with(words, ' Bäume über 3 m ("große Bäume") werden  nur montags geliefert'))
    const read = back(saveExcel({ ...o, rows })).rows
    expect(asked(read)).toEqual([[2, 1, 'words_changed', 'Right']])
    expect(read[0]!.words).toBe('An order below 20 euros costs 2.50 euros more.')
    expect(answersOf(read.filter((r) => r.problem === null))).toEqual(without(1))
    // below and above are not the same, whatever else is
    const swapped = o.rows.with(0, o.rows[0]!.with(words, o.rows[1]![words]!)).with(1, o.rows[1]!.with(words, o.rows[0]![words]!))
    expect(answersOf(back(saveExcel({ ...o, rows: swapped })).rows)).toEqual({ ...ANSWERS, 1: 'wrong', 2: 'right' })
  })

  test('"right" beside something else that is right is asked, and so is something without a verdict', () => {
    const o = fillIn(open(written()), ({ number }) => (number === 1 ? { verdict: 'Right', right: 'It costs 3 euros.' } : number === 2 ? { right: 'It costs 3 euros.' } : number === 3 ? { remark: 'ask Lou' } : number === 4 ? { sure: 'Sure' } : null))
    expect(asked(back(saveExcel(o)).rows)).toEqual([[2, 1, 'contradicts', 'Right'], [3, 2, 'no_verdict', ''], [4, 3, 'no_verdict', '']])
  })

  test('typed the German way into cells that are no longer texts: numbers, amounts, days, WAHR and 100%, as LibreOffice saves them', async () => {
    const { rows } = back(await file('libreoffice-own-cells.xlsx'))
    expect(asked(rows)).toEqual([])
    expect(rows.map((r) => r.answer)).toEqual(['wrong', 'wrong', 'wrong', 'wrong', 'right', 'wrong', 'wrong', 'wrong', 'wrong', 'wrong', 'wrong', 'right'])
    expect(rows.map((r) => r.right)).toEqual(['30', '2.50 €', '2027-01-15', '14.00 %', null, '1234567890123', '123', '14:30:00', '1234.56', '2027-02-01', '- 5 °C oder weniger', null])
    expect(rows.map((r) => r.sure)).toEqual(rows.map(() => 'sure'))
    expect(rows.map((r) => r.remark)).toEqual([...rows.slice(1).map(() => null), '2027-01-03'])
  })

  test('how sure somebody is, in words of their own, stands in the remark; nobody is asked and nothing is lost', () => {
    const said: Said[] = [{ verdict: 'Wrong', sure: '80 %' }, { verdict: 'Right', sure: 'I asked Kim', remark: 'Since March.' }, { verdict: 'Right', sure: 'ziemlich' }, { sure: '80 %' }, { verdict: 'hmm', sure: '80 %' }]
    const read = (o: Opened) => back(saveExcel(o)).rows
    const o = fillIn(open(written()), (_, i) => said[i] ?? null)
    const rows = read(o)
    expect(rows.slice(0, 5).map((r) => [r.answer, r.sure, r.remark])).toEqual([['wrong', null, 'How sure: 80 %'], ['right', null, 'Since March.\nHow sure: I asked Kim'], ['right', 'fairly', null], [null, null, null], [null, null, 'How sure: 80 %']])
    expect(asked(rows)).toEqual([[6, 5, 'unknown_word', 'hmm']])
    // under the heading that the file has
    expect(read(fillIn(open(written({ language: 'de' })), () => said[0]!))[0]!.remark).toBe('Wie sicher: 80 %')
    // and a table without that column says nothing of it
    const at = columnOf(o, 'sure')
    expect(read({ ...o, head: o.head.toSpliced(at, 1), rows: o.rows.map((r) => r.toSpliced(at, 1)) })[1]!.remark).toBe('Since March.')
  })

  test('one cell for several rows: what it says is said of each of them', () => {
    const o = open(written())
    const verdict = columnOf(o, 'verdict')
    const letter = String.fromCharCode(65 + verdict)
    const merged = edited(saveExcel(fillIn(o, ({ number }) => (number === 1 ? { verdict: 'Right' } : null))), (xml, name) =>
      name.endsWith('sheet2.xml') ? xml.replace('</sheetData>', `</sheetData><mergeCells count="1"><mergeCell ref="${letter}2:${letter}4"/></mergeCells>`) : xml,
    )
    expect(answersOf(back(merged).rows)).toEqual({ 1: 'right', 2: 'right', 3: 'right' })
  })

  test('two people, each on a sheet of their own or one table below the other with its headings', () => {
    const o = open(written())
    const [kim, lou] = [fillIn(o, ({ number }) => (number < 7 ? { verdict: 'Right', name: 'Kim' } : null)), fillIn(o, () => ({ verdict: 'Wrong', name: 'Lou' }))]
    const { rows } = back(saveCsv({ ...o, rows: [...kim.rows, [], o.head, ...lou.rows] }))
    const by = (who: string) => rows.filter((r) => r.expert === who).map((r) => [placeOf(r), r.answer])
    expect(by('Kim')).toEqual([1, 2, 3, 4, 5, 6].map((n) => [n, 'right']))
    expect(by('Lou')).toEqual(RULES.map((r) => [r.place, 'wrong']))
    expect(rows.filter((r) => r.problem)).toEqual([])
  })

  test('a row of another sample is named as one, and an empty one is not spoken of', () => {
    const o = filled()
    const key = columnOf(o, 'key')
    const other = '01a2c9a6-0000-7000-8000-00000000abcd'
    const foreign = o.rows[0]!.with(key, keyOf(other)).with(columnOf(o, 'words'), 'A rule of somebody else.')
    const { rows } = back(saveExcel({ ...o, rows: [...o.rows, foreign, foreign.with(columnOf(o, 'verdict'), '').with(columnOf(o, 'sure'), '')] }), RULES, [other])
    expect(asked(rows)).toEqual([[14, 0, 'other_sample', 'Right']])
  })
})

describe('formulas, links and what is not meant well', () => {
  test('a formula is never worked out: what the program showed is what it says', () => {
    const o = filled()
    const letter = String.fromCharCode(65 + columnOf(o, 'verdict'))
    const cell = new RegExp(`<c r="${letter}(2|3|4|5)"[^>]*>.*?</c>`, 'g')
    const with_ = edited(saveExcel(o), (xml, name) =>
      name.endsWith('sheet2.xml')
        ? xml.replace(cell, (_, row: string) =>
            row === '2'
              ? `<c r="${letter}2" t="str"><f>IF(1=1,"Wrong","Right")</f><v>Right</v></c>`
              : row === '3'
                ? `<c r="${letter}3"><f>HYPERLINK("https://garden.test/?x="&amp;D3,"Right")</f></c>`
                : row === '4'
                  ? `<c r="${letter}4" t="e"><f>1/0</f><v>#DIV/0!</v></c>`
                  : `<c r="${letter}5" t="b"><v>1</v></c>`,
          )
        : xml,
    )
    const { rows } = back(with_)
    const says = (place: number) => rows.filter((r) => placeOf(r) === place).map((r) => [r.said, r.answer, r.problem])
    expect(says(1)).toEqual([['Right', 'right', null]])
    // saved without what it shows: nobody knows, so it is asked
    expect(says(2)).toEqual([['(not calculated)', null, 'unknown_word']])
    expect(says(3)).toEqual([['#DIV/0!', null, 'unknown_word']])
    expect(says(4).map(([, answer]) => answer)).toEqual(['right'])
  })

  test('the file that goes out has no formula, and a text that looks like one says so to every program', () => {
    const parts = unzipSync(written({ handbook: new Map([[RULES[0]!.id, { text: '=cmd|calc', files: [] }]]), examples: new Map([[RULES[0]!.id, '@SUM(A1)']]), code: new Map([[RULES[0]!.id, '+B1*2']]) }))
    const all = Object.values(parts).map((p) => strFromU8(p)).join('\n')
    expect(all).not.toMatch(/<f[\s>]/)
    expect(all).not.toMatch(/externalLink|vbaProject|<hyperlink/)
    for (const text of ['=1+1 is how', '-5 °C or less', '+49 stands', '@home orders', '=cmd|calc', '@SUM(A1)', '+B1*2']) expect(all).toContain(`>'${text}`)
  })

  test('an empty file, only the headings, a picture, a PDF, a letter, another table, half a file, a file that is large once it is unpacked', async () => {
    const o = open(written())
    const text = (s: string): Bytes => new TextEncoder().encode(s)
    const whole = saveExcel(filled())
    const picture = new Uint8Array(500).fill(7)
    picture.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
    const huge = edited(whole, (xml, name) => (name.endsWith('sheet2.xml') ? xml.replace('</sheetData>', `<row r="900"><c r="A900" t="inlineStr"><is><t>${'a'.repeat(70 * 1024 * 1024)}</t></is></c></row></sheetData>`) : xml))
    expect(huge.length).toBeLessThan(1024 * 1024)
    const faults: Array<[string, Bytes, VerdictFileFault]> = [
      ['nothing', new Uint8Array(), 'empty'],
      ['spaces', text(' \r\n \r\n'), 'empty'],
      ['headings', saveExcel({ ...o, rows: [] }), 'empty'],
      ['a picture', picture, 'picture'],
      ['a PDF', text('%PDF-1.7\n1 0 obj'), 'picture'],
      ['a letter', text('Dear all,\nthe rules are fine.\nKim'), 'not_verdicts'],
      ['another table', text('Name;Town\nKim;Bern\nLou;Rome'), 'not_verdicts'],
      ['a page', text('<html><body><table><tr><td>Verdict</td></tr></table></body></html>'), 'unreadable'],
      ['half a file', whole.slice(0, whole.length / 2), 'unreadable'],
      ['another zip', zipped({ 'readme.txt': strToU8('hello') }), 'unreadable'],
      ['too large', huge, 'too_large'],
      ['too many rows', text(`Verdict;In our words\n${'Right;A rule.\n'.repeat(5_300)}`), 'too_many_rows'],
      ['no verdicts', saveExcel(ordered(o, o.head.flatMap((_, i) => (i === columnOf(o, 'verdict') ? [] : [i])))), 'no_verdict_column'],
    ]
    expect(faults.map(([name, bytes]) => [name, faultOf(bytes)])).toEqual(faults.map(([name, , fault]) => [name, fault]))
  })

  test('signs that no text can hold, a cell with thousands of words, a name with two hundred signs', () => {
    const o = fillIn(open(written()), ({ number }) => (number === 1 ? { verdict: 'Partly right', right: `${'long '.repeat(1_200)}end`, name: '😀'.repeat(200) } : number === 2 ? { verdict: 'Right', remark: `line\n${'x'.repeat(5_000)}` } : null))
    const { rows } = back(saveExcel(o))
    expect([rows[0]!.problem, Array.from(rows[0]!.right!).length, Array.from(rows[0]!.expert!).length]).toEqual(['too_long', 4_000, 100])
    expect([rows[1]!.problem, Array.from(rows[1]!.remark!).length]).toEqual([null, 2_000])
    for (const r of rows) for (const cell of [r.right, r.remark, r.expert, r.words]) expect(cell?.isWellFormed() ?? true).toBe(true)
  })
})
