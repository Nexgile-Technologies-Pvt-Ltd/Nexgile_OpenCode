/** SCP-1: what the formulas of a customer's file said before the answers were in it. */
import { describe, expect, test } from 'bun:test'
import type { NamedRange } from '@nexgile/file-readers/xlsx-workbook'
import { MOST_FORMULAS, withoutOldResults } from '../old-results.ts'

/** A cell with its formula and what it came to. */
const f = (ref: string, formula: string, result = '0', about = '', own = '') => `<c r="${ref}"${about}><f${own}>${formula}</f><v>${result}</v></c>`
const sheet = (rows: Record<number, string>, p = '') =>
  `<${p}worksheet><${p}sheetData>${Object.entries(rows).map(([n, cells]) => `<${p}row r="${n}">${cells}</${p}row>`).join('')}</${p}sheetData></${p}worksheet>`
const name = (called: string, formula: string, over: Partial<NamedRange> = {}): NamedRange => ({ name: called, formula, sheet: null, isTable: false, comment: '', ...over })

/** The cells whose result is gone, after C3 of the sheet Demands was written. */
function gone(sheets: Record<string, string>, names: NamedRange[] = [], written = [{ row: 3, column: 3 }]): string[] {
  const out = withoutOldResults(Object.entries(sheets).map(([called, xml]) => ({ name: called, read: () => xml, written: called === 'Demands' ? written : [] })), names)
  return Object.entries(sheets).flatMap(([called, xml]) => {
    const now = out.get(called) ?? xml
    return [...xml.matchAll(/<(?:x:)?c r="(\w+)"/g)].map((m) => m[1]!).filter((ref) => {
      const inside = (text: string) => new RegExp(`<(?:x:)?c r="${ref}"[^>]*>([^]*?)</(?:x:)?c>`).exec(text)![1]!
      expect(inside(now).includes('<f')).toBe(inside(xml).includes('<f'))
      return !/<(?:x:)?v>/.test(inside(now))
    }).map((ref) => `${called}!${ref}`)
  })
}

describe('results that are out of date', () => {
  test('go where a formula works with a written cell, over any number of steps and sheets; every other one stays', () => {
    expect(gone({
      Summary: sheet({ 1: f('A1', 'A2/120'), 2: f('A2', 'COUNTA(Demands!C2:C90)'), 3: f('A3', "SUM('Demands'!B2:B90)", '41'), 4: f('A4', 'A3*2', '82'), 5: f('A5', 'SUM(Demands!C:C)'), 6: f('A6', 'SUM(Demands!4:9)') }),
      Demands: sheet({ 2: f('D2', 'LEN(C2)'), 3: `${f('D3', 'LEN($C$3)')}${f('E3', 'D3+D2')}`, 4: f('D4', 'LEN(C4)'), 5: f('D5', 'B3&amp;"C3"') }),
    })).toEqual(['Summary!A1', 'Summary!A2', 'Summary!A5', 'Demands!D3', 'Demands!E3'])
  })

  test('the type of a result goes with it, and the format of the cell stays', () => {
    const xml = sheet({ 3: f('D3', 'IF(C3="","no answer","answered")', 'no answer', ' s="7" t="str"') })
    expect(withoutOldResults([{ name: 'Demands', read: () => xml, written: [{ row: 3, column: 3 }] }], []).get('Demands')).toContain('<c r="D3" s="7"><f>IF(C3="","no answer","answered")</f></c>')
  })

  test('a formula that was filled down, one that fills several cells, and one without an end to its search', () => {
    expect(gone({ Demands: sheet({
      2: f('D2', 'LEN(C2)', '0', '', ' t="shared" ref="D2:D4" si="0"'),
      3: '<c r="D3"><f t="shared" si="0"/><v>0</v></c>',
      4: '<c r="D4"><f t="shared" si="0"/><v>0</v></c>',
      6: f('D6', 'C2:C4', '0', '', ' t="array" ref="D6:D8"'),
      7: '<c r="D7"><v>0</v></c>',
      8: '<c r="D8"><v>0</v></c>',
      9: f('D9', 'INDIRECT("C"&amp;3)'),
      10: f('D10', 'SUM(B2:B4)', '6'),
    }) })).toEqual(['Demands!D3', 'Demands!D6', 'Demands!D7', 'Demands!D8', 'Demands!D9'])
  })

  test('a name, a name for a name, a table, and a name that only one sheet knows', () => {
    const names = [name('Answers', 'Demands!$C$2:$C$90'), name('Given', 'COUNTA(Answers)'), name('Plan', "Demands!A1:C90", { isTable: true }), name('Rate', 'Demands!$C$3', { sheet: 'Other' }), name('Loop', 'Loop+1')]
    expect(gone({
      Summary: sheet({ 1: f('A1', 'Given/2'), 2: f('A2', 'COUNTA(Plan[Answer])'), 3: f('A3', 'Rate*2'), 4: f('A4', '"Answers"&amp;Loop'), 5: f('A5', 'ANSWERS(1)') }),
      Other: sheet({ 1: f('A1', 'rate*2') }),
      Demands: sheet({ 2: '<c r="A2"><v>1</v></c>' }),
    }, names)).toEqual(['Summary!A1', 'Summary!A2', 'Other!A1'])
  })

  test('several sheets at once may be meant; another file is not', () => {
    expect(gone({ Demands: sheet({ 1: f('A1', 'SUM(First:Last!B2)'), 2: f('A2', '[1]Demands!C3'), 3: f('A3', 'Gone!C3') }) })).toEqual(['Demands!A1'])
  })

  test('elements with a prefix, and cells without an address', () => {
    const xml = '<x:worksheet><x:sheetData><x:row><x:c><x:v>1</x:v></x:c></x:row><x:row/><x:row><x:c/><x:c><x:f>C3</x:f><x:v>0</x:v></x:c><x:c/></x:row></x:sheetData></x:worksheet>'
    const out = withoutOldResults([{ name: 'Demands', read: () => xml, written: [{ row: 3, column: 3 }] }], [])
    expect(out.get('Demands')).toBe(xml.replace('<x:v>0</x:v>', ''))
  })

  test('nothing is touched when no formula works with what was written', () => {
    const xml = sheet({ 2: f('D2', 'LEN(C2)') })
    expect(withoutOldResults([{ name: 'Demands', read: () => xml, written: [{ row: 3, column: 3 }] }], []).size).toBe(0)
  })

  test('20,000 sums that grow, in the wrong order, take seconds at most; with too many formulas every result goes', () => {
    const rows = (count: number, of: (n: number) => string) => sheet(Object.fromEntries(Array.from({ length: count }, (_, i) => [i + 1, f(`D${i + 1}`, of(i + 1))])))
    const started = performance.now()
    const down = withoutOldResults([{ name: 'Demands', read: () => rows(20_000, (n) => `SUM(C$1:C${n})`), written: Array.from({ length: 20_000 }, (_, i) => ({ row: i + 1, column: 3 })) }], []).get('Demands')!
    expect(down).not.toContain('<v>')
    // each needs the one below it, and the last one what was written
    expect(withoutOldResults([{ name: 'Demands', read: () => rows(5_000, (n) => (n === 5_000 ? 'C3' : `D${n + 1}`)), written: [{ row: 3, column: 3 }] }], []).get('Demands')).not.toContain('<v>')
    expect(withoutOldResults([{ name: 'Demands', read: () => rows(MOST_FORMULAS + 1, () => '1+1'), written: [{ row: 3, column: 3 }] }], []).get('Demands')).not.toContain('<v>')
    expect(performance.now() - started).toBeLessThan(20_000)
  }, 30_000)
})
