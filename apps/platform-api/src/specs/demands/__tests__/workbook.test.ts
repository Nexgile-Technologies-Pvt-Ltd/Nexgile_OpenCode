/** SCP-1: the customer's own Excel file with the answers in its columns, and the CSV of a list. */
import { describe, expect, test } from 'bun:test'
import { strFromU8, unzipSync } from 'fflate'
import type { Demand, DemandState } from '@nexgile/platform-client'
import { convertXlsx } from '@nexgile/file-readers/xlsx'
import { replaceParts } from '@nexgile/file-readers/replace-parts'
import { excelFile, formula, type ExcelParts } from '@nexgile/file-readers/testing/excel-file'
import { harmfulWorkbook } from '@nexgile/file-readers/testing/harmful-zip'
import { demandsCsv } from '../export.ts'
import { fillSheet } from '../fill-sheet.ts'
import { describeWorkbook, fillWorkbook, type FilledDemand } from '../workbook.ts'
import { DemandsRefused } from '../source.ts'
import { FIRST_ROW, tenderExcel } from './tender-file.ts'

const WORDS: Record<DemandState, string> = { open: '', met: 'Met', partly_met: 'Partly met', refused: 'Refused', not_a_demand: '' }
const part = (file: Uint8Array, path: string) => strFromU8(unzipSync(file)[path]!)
const filled = (row: number | null, over: Partial<FilledDemand> = {}, sheet = 'Demands'): FilledDemand => ({ headingPath: [sheet], row, state: 'met', answer: '', requirement: '', reason: '', ...over })
const allIn = (columns: Partial<Record<'state' | 'answer' | 'requirement' | 'reason', number>>, name = 'Demands') => ({ name, columns: { state: null, answer: null, requirement: null, reason: null, ...columns } })
const fill = (file: Uint8Array, demands: FilledDemand[], sheets: Array<ReturnType<typeof allIn>>, words = WORDS) => fillWorkbook(file, demands, { sheets, words })
const refusal = (run: () => unknown): string | null => {
  try {
    run()
    return null
  } catch (error) {
    if (error instanceof DemandsRefused) return error.problem
    throw error
  }
}
/** A cell as Excel would read it: its attributes and its inside. */
const cell = (xml: string, ref: string) => new RegExp(`<(?:\\w+:)?c r="${ref}"([^>]*?)(?:/>|>([\\s\\S]*?)</(?:\\w+:)?c>)`).exec(xml)

describe('the parts of an Office file', () => {
  const file = excelFile({ sheets: [{ name: 'Demands', rows: [['No.'], ['1']] }], names: { Fee: 'Demands!$A$1' } })

  test('one part is replaced and every other one is copied as it is packed', () => {
    const copy = replaceParts(file, new Map([['XL/worksheets/sheet1.xml', '<worksheet>é 漢 🎉</worksheet>']]))
    const [before, after] = [unzipSync(file), unzipSync(copy)]
    expect(Object.keys(after)).toEqual(Object.keys(before))
    expect(strFromU8(after['xl/worksheets/sheet1.xml']!)).toBe('<worksheet>é 漢 🎉</worksheet>')
    for (const path of Object.keys(before)) if (path !== 'xl/worksheets/sheet1.xml') expect(after[path]).toEqual(before[path]!)
    // a second time around too: the copy's own directory can be read
    expect(unzipSync(replaceParts(copy, new Map()))).toEqual(after)
  })

  test('a file that is no zip is refused', () => {
    expect(() => replaceParts(new Uint8Array([1, 2, 3]), new Map())).toThrow()
  })
})

describe('cells of a sheet', () => {
  const sheet = (rows: string, more = '') => `<worksheet xmlns="x"><dimension ref="A1:B3"/><cols><col min="4" max="5" style="7"/></cols><sheetData>${rows}</sheetData>${more}</worksheet>`

  test('a text is written as a text with the format of its place, and nothing else changes', () => {
    const xml = sheet('<row r="2" spans="1:2" ht="30"><c r="A2" t="s"><v>0</v></c><c r="B2" s="3"/></row><row r="3" s="9" customFormat="1"><c r="A3"><v>1</v></c></row>')
    const out = fillSheet(xml, [
      { row: 2, column: 2, text: '=1+1 & <b>\r\nsecond line' },
      { row: 2, column: 4, text: 'new' },
      { row: 3, column: 2, text: 'in a row with a format' },
    ])
    expect(out.kept).toEqual([])
    expect(out.xml).toBe(
      '<worksheet xmlns="x"><dimension ref="A1:D3"/><cols><col min="4" max="5" style="7"/></cols><sheetData>' +
        '<row r="2" ht="30"><c r="A2" t="s"><v>0</v></c><c r="B2" s="3" t="inlineStr"><is><t xml:space="preserve">=1+1 &amp; &lt;b&gt;\nsecond line</t></is></c><c r="D2" s="7" t="inlineStr"><is><t xml:space="preserve">new</t></is></c></row>' +
        '<row r="3" s="9" customFormat="1"><c r="A3"><v>1</v></c><c r="B3" s="9" t="inlineStr"><is><t xml:space="preserve">in a row with a format</t></is></c></row>' +
        '</sheetData></worksheet>',
    )
  })

  test('formulas, cells of an array formula and cells under a merged one stay as they are', () => {
    const xml = sheet(
      '<row r="1"><c r="A1"><f>SUM(B1:B9)</f><v>3</v></c><c r="B1"><f t="array" ref="B1:B2">A1:A2*2</f><v>1</v></c></row><row r="2"><c r="B2"><v>4</v></c><c r="C2"/><c r="D2"/></row>',
      '<mergeCells count="1"><mergeCell ref="C2:D3"/></mergeCells>',
    )
    const cells = [
      { row: 1, column: 1, text: 'over a formula' },
      { row: 2, column: 2, text: 'in an array' },
      { row: 2, column: 4, text: 'under a merged cell' },
      { row: 9, column: 1, text: 'no such row' },
    ]
    const out = fillSheet(xml, [...cells, { row: 2, column: 3, text: 'the merged cell itself' }])
    expect(out.kept.map((c) => c.text).sort()).toEqual(cells.map((c) => c.text).sort())
    expect(cell(out.xml, 'A1')?.[2]).toBe('<f>SUM(B1:B9)</f><v>3</v>')
    expect(cell(out.xml, 'B2')?.[2]).toBe('<v>4</v>')
    expect(cell(out.xml, 'C2')?.[2]).toContain('the merged cell itself')
    expect(out.xml).not.toContain('no such row')
  })

  test('cells and rows without an address, and a prefix before every name', () => {
    const xml = '<x:worksheet xmlns:x="x"><x:sheetData><x:row><x:c t="s"><x:v>0</x:v></x:c><x:c/></x:row><x:row/></x:sheetData></x:worksheet>'
    const out = fillSheet(xml, [
      { row: 1, column: 2, text: 'b' },
      { row: 2, column: 1, text: 'a' },
    ]).xml
    expect(out).toContain('<x:c t="s"><x:v>0</x:v></x:c><x:c r="B1" t="inlineStr"><x:is><x:t xml:space="preserve">b</x:t></x:is></x:c></x:row>')
    expect(out).toContain('<x:row><x:c r="A2" t="inlineStr"><x:is><x:t xml:space="preserve">a</x:t></x:is></x:c></x:row>')
  })

  test('characters XML has no place for, a code of Excel, and a text longer than a cell', () => {
    const out = fillSheet(sheet('<row r="1"/>'), [
      { row: 1, column: 1, text: 'a\u0000b\ud800c _x0041_ 🎉' },
      { row: 1, column: 2, text: '🎉'.repeat(40_000) },
    ]).xml
    expect(cell(out, 'A1')?.[2]).toContain('ab\ufffdc _x005F_x0041_ 🎉')
    expect([...cell(out, 'B1')![2]!.matchAll(/🎉/gu)]).toHaveLength(32_767)
  })

  test('a number is a number only where it stands for a word of the file', () => {
    const out = fillSheet(sheet('<row r="1"/>'), [
      { row: 1, column: 1, text: '2', isCode: true },
      { row: 1, column: 2, text: '2' },
      { row: 1, column: 3, text: '007', isCode: true },
    ]).xml
    expect(out).toContain('<c r="A1"><v>2</v></c><c r="B1" t="inlineStr"')
    expect(cell(out, 'C1')?.[1]).toContain('inlineStr')
  })
})

describe('which columns an answer can go in', () => {
  const CHOICE = '<dataValidation type="list" sqref="C3:C9"><formula1>Lists!$A$1:$A$4</formula1></dataValidation>'
  const parts: ExcelParts = {
    sheets: [
      { name: 'Demands', rows: [['Town of Exampleville'], ['No.', 'Requirement', 'Compliance', 'Comment by the bidder', 'Reason for a deviation', 'Sum'], ['1', 'Show orders', null, null, null, formula('LEN(D3)', 0)], ['2', 'Print orders', null, null, null, formula('LEN(D4)', 0)]], entryRules: [CHOICE], hiddenColumns: [[7, 7]] },
      { name: 'Lists', state: 'hidden', rows: [['Fully compliant'], ['Partially compliant'], ['Not compliant'], ['Not applicable']] },
      { name: 'Notes', rows: [['Nothing is asked here']] },
    ],
  }

  test('headings, choices, formulas and hidden columns are named, and the empty columns are suggested', () => {
    const seen = describeWorkbook(excelFile(parts), [filled(3), filled(4), filled(null), filled(3, {}, 'Gone')], WORDS)
    expect(seen.sheets).toHaveLength(1)
    const [demands] = seen.sheets
    expect(demands).toMatchObject({ name: 'Demands', isHidden: false, demands: 2, suggested: { state: 3, answer: 4, reason: 5, requirement: null } })
    expect(demands!.columns.map((c) => [c.column, c.heading, c.filled, c.formulas, c.isHidden]).slice(0, 7)).toEqual([
      [1, 'No.', 2, 0, false],
      [2, 'Requirement', 2, 0, false],
      [3, 'Compliance', 0, 0, false],
      [4, 'Comment by the bidder', 0, 0, false],
      [5, 'Reason for a deviation', 0, 0, false],
      [6, 'Sum', 2, 2, false],
      [7, '', 0, 0, true],
    ])
    expect(demands!.columns[2]!.choices).toEqual(['Fully compliant', 'Partially compliant', 'Not compliant', 'Not applicable'])
    expect(seen.words).toEqual({ open: '', met: 'Fully compliant', partly_met: 'Partially compliant', refused: 'Not compliant', not_a_demand: '' })
    // the one without a row, and the one of a sheet that is not there
    expect(seen.withoutRow).toBe(2)
  })

  test.each([
    ['Full,Partial,None', { met: 'Full', partly_met: 'Partial', refused: 'None' }],
    ['C,PC,NC,N/A', { met: 'C', partly_met: 'PC', refused: 'NC' }],
    ['Voll,Teilweise,Nicht', { met: 'Voll', partly_met: 'Teilweise', refused: 'Nicht' }],
    // #1117: the file of a customer who writes Chinese
    ['满足,部分满足,不满足', { met: '满足', partly_met: '部分满足', refused: '不满足' }],
    ['完全响应,部分响应,不响应,无', { met: '完全响应', partly_met: '部分响应', refused: '不响应' }],
    ['无偏离,负偏离', { met: '无偏离', refused: '负偏离' }],
    ['是,否', { met: '是', refused: '否' }],
    ['vollständig erfüllt,teilweise erfüllt,nicht erfüllt', { met: 'vollständig erfüllt', partly_met: 'teilweise erfüllt', refused: 'nicht erfüllt' }],
    ['Anforderung erfüllt,Bedingt erfüllt,Anforderung nicht erfüllt', { met: 'Anforderung erfüllt', partly_met: 'Bedingt erfüllt', refused: 'Anforderung nicht erfüllt' }],
    ['vorhanden,nicht vorhanden', { met: 'vorhanden', refused: 'nicht vorhanden' }],
    ['E,TE,NE', { met: 'E', partly_met: 'TE', refused: 'NE' }],
    ['J,T,N', { met: 'J', partly_met: 'T', refused: 'N' }],
    ['Conforme,Conforme avec réserve,Non conforme', { met: 'Conforme', partly_met: 'Conforme avec réserve', refused: 'Non conforme' }],
    ['Totalement,En partie,Pas du tout', { met: 'Totalement', partly_met: 'En partie', refused: 'Pas du tout' }],
    ['Respecté,Non respecté', { met: 'Respecté', refused: 'Non respecté' }],
    ['Cumple,Cumple parcialmente,No cumple', { met: 'Cumple', partly_met: 'Cumple parcialmente', refused: 'No cumple' }],
    ['Atendido,Parcialmente atendido,Não atendido', { met: 'Atendido', partly_met: 'Parcialmente atendido', refused: 'Não atendido' }],
    ['可以满足,有条件满足,无法满足', { met: '可以满足', partly_met: '有条件满足', refused: '无法满足' }],
    ['Supported,Compliant with exceptions,Not supported', { met: 'Supported', partly_met: 'Compliant with exceptions', refused: 'Not supported' }],
    ['Meets,Does not meet', { met: 'Meets', refused: 'Does not meet' }],
    ['Yes,No,Comment', { met: 'Yes', refused: 'No' }],
    // letters that stand for anything are not taken for a state, nor are words of something else
    ['A,B,C', null],
    ['N,E,S,W', null],
    ['Teil 1,Teil 2', null],
    ['Sales Department,IT Department', null],
    ['Confidential,Non-confidential', null],
    ['Not applicable,Not relevant', null],
  ])('a short scale to choose from, "%s", gives the states its words', (list, words) => {
    const rule = `<dataValidation type="list" sqref="C2:C9"><formula1>"${list}"</formula1></dataValidation>`
    const file = excelFile({ sheets: [{ name: 'Demands', rows: [['No.', 'Requirement', 'Lot'], ['1', 'Show orders', null], ['2', 'Print orders', null]], entryRules: [rule] }] })
    const seen = describeWorkbook(file, [filled(2), filled(3)], WORDS)
    expect(seen.sheets[0]!.suggested.state).toBe(words ? 3 : null)
    expect(seen.words).toEqual({ ...WORDS, ...words })
  })

  test('the headings of a Chinese tender are known too (#1117)', () => {
    const file = excelFile({ sheets: [{ name: '需求', rows: [['编号', '需求描述', '满足情况', '证明材料', '偏离说明', '备注'], ['1', '显示订单', null, null, null, null], ['2', '打印订单', null, null, null, null]] }] })
    expect(describeWorkbook(file, [filled(2, {}, '需求'), filled(3, {}, '需求')], WORDS).sheets[0]!.suggested).toEqual({ state: 3, requirement: 4, reason: 5, answer: 6 })
  })

  test.each([
    ['German', ['Erfüllt (ja/nein)', 'Erläuterung', 'Nachweis', 'Seite im Angebot', 'Begründung bei Abweichung'], { state: 3, answer: 4, requirement: 5, reason: 7 }],
    ['German, of a town', ['Zusage', 'Angaben des Auftragnehmers', 'Preis des Bieters'], { state: 3, answer: 4 }],
    ['French', ['Conformité (O/N)', 'Précisions du candidat', 'Référence', 'Écarts'], { state: 3, answer: 4, requirement: 5, reason: 6 }],
    ['French, short', ['Respecté ?', 'Observations'], { state: 3, answer: 4 }],
    ['Spanish', ['Cumple', 'Observaciones', 'Página de la oferta', 'Desviaciones'], { state: 3, answer: 4, reason: 6 }],
    ['Portuguese', ['Atendimento (S/N)', 'Observações', 'Evidência', 'Desvios'], { state: 3, answer: 4, requirement: 5, reason: 6 }],
    ['Portuguese, other words', ['Cumpre?', 'Esclarecimentos'], { state: 3, answer: 4 }],
    ['English, the better word is not the first', ['Details', 'Vendor response', 'Page in the offer'], { answer: 4 }],
    ['nothing of an answer', ['Price offered', 'Menge', 'Fecha', 'Points'], {}],
  ])('the headings of a tender, %s', (_, headings, suggested) => {
    const file = excelFile({ sheets: [{ name: 'Demands', rows: [['No.', 'Requirement', ...headings], ['1', 'Show orders', ...headings.map(() => null)], ['2', 'Print orders', ...headings.map(() => null)]] }] })
    expect(describeWorkbook(file, [filled(2), filled(3)], WORDS).sheets[0]!.suggested).toEqual({ state: null, answer: null, requirement: null, reason: null, ...suggested })
  })

  test('the tender of the tests: its columns Answer and Comment are free', () => {
    const seen = describeWorkbook(tenderExcel(), [filled(FIRST_ROW + 1)], WORDS)
    expect(seen.sheets[0]!.suggested).toEqual({ state: null, answer: 5, requirement: null, reason: null })
    expect(seen.words).toEqual(WORDS)
  })

  test('a file that is no Excel file is refused, and a damaged one', () => {
    expect(refusal(() => describeWorkbook(new TextEncoder().encode('No.,Requirement'), [], WORDS))).toBe('not_excel')
    expect(refusal(() => fill(tenderExcel().subarray(0, 900), [filled(4)], [allIn({ answer: 5 })]))).toBe('not_excel')
  })

  test('the answers are written into those columns, a hidden sheet too, and the formulas are worked out again', () => {
    const file = excelFile({ ...parts, sheets: [...parts.sheets, { name: 'More', state: 'hidden', rows: [['No.', 'Requirement', 'Answer'], ['9', 'Hidden demand', null]] }] })
    const demands = [
      filled(3, { answer: '=HYPERLINK("http://example.test")', reason: '' }),
      filled(4, { state: 'refused', answer: '', reason: 'Not planned' }),
      filled(4, { state: 'partly_met', answer: 'Second demand of the row', reason: 'Not planned' }),
      filled(2, { answer: 'secret sheet' }, 'Hidden sheet: More'),
      filled(null, { answer: 'without a row' }),
    ]
    const out = fill(file, demands, [allIn({ state: 3, answer: 4, reason: 5 }), allIn({ answer: 3 }, 'More'), allIn({ answer: 1 }, 'Notes')], { ...WORDS, met: 'Fully compliant' })
    expect(out).toMatchObject({ filled: 4, kept: 0, withoutRow: 1 })
    const read = convertXlsx(out.bytes, { maxChars: 100_000 }).markdown
    expect(read).toContain('| 1 | Show orders | Fully compliant | =HYPERLINK("http://example.test") |')
    expect(read).toContain('secret sheet')
    const xml = part(out.bytes, 'xl/worksheets/sheet1.xml')
    expect(cell(xml, 'D3')?.[1]).toBe(' t="inlineStr"')
    expect(cell(xml, 'C4')?.[2]).toContain('Refused\nPartly met')
    // the same reason of two demands stands there once
    expect([...cell(xml, 'E4')![2]!.matchAll(/Not planned/g)]).toHaveLength(1)
    // what it came to before the answer is gone, for the programs that show what is stored (`old-results.test.ts`)
    expect(cell(xml, 'F3')?.[2]).toBe('<f>LEN(D3)</f>')
    expect(part(out.bytes, 'xl/workbook.xml')).toContain('</sheets><calcPr fullCalcOnLoad="1"/></workbook>')
    // what is not chosen is copied: the hidden list, the sheet without demands, the formats
    for (const path of ['xl/worksheets/sheet2.xml', 'xl/worksheets/sheet3.xml', 'xl/styles.xml', 'xl/sharedStrings.xml', '[Content_Types].xml']) expect(part(out.bytes, path)).toBe(part(file, path))
  })

  test("the customer's own count of the answers does not say what it said without them, on a sheet of its own too", () => {
    const file = excelFile({ sheets: [
      { name: 'Summary', rows: [['Answered', formula('COUNTA(Demands!C2:C3)', 0)], ['Weight', formula('SUM(Demands!B2:B3)', 3)], ['Share', formula('B1/2', 0)]] },
      { name: 'Demands', rows: [['Requirement', 'Weight', 'Answer'], ['Show orders', 1, null], ['Print orders', 2, null]] },
    ] })
    const summary = part(fill(file, [filled(2, { answer: 'Yes' })], [allIn({ answer: 3 })]).bytes, 'xl/worksheets/sheet1.xml')
    expect(['B1', 'B2', 'B3'].map((ref) => cell(summary, ref)?.[2])).toEqual(['<f>COUNTA(Demands!C2:C3)</f>', '<f>SUM(Demands!B2:B3)</f><v>3</v>', '<f>B1/2</f>'])
    // a cell of a formula is left as it is, so nothing of it changes
    const taken = excelFile({ sheets: [{ name: 'Demands', rows: [['Requirement', 'Answer', 'Length'], ['Show orders', formula('1+1', 2), formula('LEN(B2)', 1)]] }] })
    expect(part(fill(taken, [filled(2, { answer: 'Yes' })], [allIn({ answer: 2 })]).bytes, 'xl/worksheets/sheet1.xml')).toContain('<f>LEN(B2)</f><v>1</v>')
  })

  test('nobody asked for a column, or no demand has an answer: the file comes back as it was', () => {
    const file = tenderExcel()
    expect(fill(file, [filled(4, { answer: 'x' })], [allIn({})]).bytes).toEqual(file)
    expect(fill(file, [filled(4, { state: 'open' })], [allIn({ state: 5, answer: 6 })])).toMatchObject({ filled: 0, bytes: file })
  })

  test('a cell in the column of a formula is never written over', () => {
    const out = fill(excelFile(parts), [filled(3, { answer: 'x' })], [allIn({ answer: 6 })])
    expect(out.kept).toBe(1)
    expect(cell(part(out.bytes, 'xl/worksheets/sheet1.xml'), 'F3')?.[2]).toBe('<f>LEN(D3)</f><v>0</v>')
  })
})

describe('the CSV of a list', () => {
  const demand = (over: Partial<Demand>): Demand => ({
    id: 'd', listId: 'l', sectionId: null, number: '1.1', title: null, text: 'The system must work', kind: 'must', headingPath: ['1 Orders', 'Lists'], fileId: 'f', fileVersion: 1, row: 4, status: 'listed', pending: null, replaces: null, change: null,
    changeEdition: null, previousNumber: null, previousText: null, source: 'agent', state: 'open', answer: '', reason: '', ownerUserId: null, ownerName: null, dueOn: null, clause: null, note: null, noteDetail: null, stateBy: null, stateByName: null, stateAt: null, requirements: [], revision: 0, updatedAt: '2026-12-23T00:00:00.000Z', ...over,
  })
  const files = new Map([['f', { name: 'Tender, part "A".xlsx' }]])
  const linked = (over: Partial<Demand['requirements'][number]>) => ({ id: 'r', documentId: 'd', documentKind: 'requirements' as const, title: 'Checkout', specSlug: 'checkout', documentName: null, anchor: '1.2', text: 'x', status: 'accepted' as const, reason: '', source: 'person' as const, quote: null, isGone: false, ...over })

  test('one row for each demand, for a spreadsheet, in every script', () => {
    const csv = demandsCsv([demand({ state: 'met', answer: 'Ja, 是的 🎉\nsecond line', requirements: [linked({}), linked({ documentKind: 'feature', anchor: '#rules', text: 'Rules', title: 'Payments' })], ownerName: 'Eddie Editor', dueOn: '2027-01-31' })], files)
    expect(csv).toBe(
      '\uFEFFNumber,Demand,Kind,State,Answer,Reason,Requirements,Owner,Due,Section,File,Row\r\n' +
        '\'1.1,The system must work,Must,Met,"Ja, 是的 🎉\nsecond line",,"Checkout 1.2\nPayments: Rules",Eddie Editor,2027-01-31,1 Orders > Lists,"Tender, part ""A"".xlsx",4\r\n',
    )
  })

  test('the controls of a regulation have a title and the state that was worked out', () => {
    const csv = demandsCsv([demand({ title: 'Backups', state: 'open' }), demand({ number: '2', kind: 'information' })], files, { controlWords: (d) => (d.kind === 'information' ? null : 'Covered and proved') })
    expect(csv.split('\r\n').map((row) => row.split(',').slice(0, 5).join('|'))).toEqual(['\uFEFFNumber|Title|Demand|Kind|State', "'1.1|Backups|The system must work|Must|Covered and proved", '2||The system must work|For information|', ''])
  })

  test('no cell starts a formula, whatever the source or an answer begins with', () => {
    const evil = ['=1+1', '+1', '-1', '@SUM(A1)', '\t=1', '\r=1', ' =1', '＝1+1']
    const csv = demandsCsv(evil.map((text) => demand({ text, answer: text, number: text.trim(), reason: text, headingPath: [text], ownerName: text })), new Map([['f', { name: '=cmd.csv' }]]))
    for (const row of csv.slice(1).split('\r\n').slice(1, -1)) for (const value of row.split(',')) expect(value).not.toMatch(/^"?[\s]*[=+\-@]/)
  })

  test('a requirement that is only proposed, or gone, is no answer; a file nobody may open has no name', () => {
    const [, row] = demandsCsv([demand({ requirements: [linked({ status: 'proposed' }), linked({ isGone: true })] })], new Map()).split('\r\n')
    expect(row).toBe("'1.1,The system must work,Must,Open,,,,,,1 Orders > Lists,,4")
  })
})

describe('a file that is made to harm', () => {
  const described = (file: Uint8Array) => refusal(() => describeWorkbook(file, [filled(2)], WORDS))
  test('one that unpacks to gigabytes is refused, whether it says so or not', () => {
    expect(described(harmfulWorkbook({ piece: '<row></row>', times: 2_000_000 }, { sheets: 100 }))).toBe('too_large')
    expect(described(harmfulWorkbook({ piece: ' ', times: 500_000_000, says: 1_000 }))).toBe('not_excel')
  })
})
