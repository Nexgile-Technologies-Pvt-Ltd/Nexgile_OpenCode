/** The file of an answer: the numbers as they are, and with them everything without which they are read wrongly. */
import { describe, expect, it } from 'bun:test'
import { strFromU8, unzipSync } from 'fflate'
import { xlsxToSheetContent } from '@nexgile/shared/artifact-types/sheet'
import type { AnswerCard } from '@nexgile/shared/databases/answer'
import { APP_LANGUAGES } from '@nexgile/shared/i18n/app-languages'
import { tableToCsv, tableXlsxBytes } from '../../markdown/table-export'
import { rowsForFile, toReadWith, wordsForFile } from '../answer-file'

const LANGUAGES = [...new Set(['en', ...Object.keys(APP_LANGUAGES)])]
const TEXTS = Object.fromEntries(await Promise.all(LANGUAGES.map(async (language) => [language, (await import(`@nexgile/shared/i18n/locales/${language}.json`)).default as Record<string, string>] as const)))
const sayIn = (language: string) => {
  const texts = TEXTS[language]!
  const plural = (values: Record<string, unknown>) => (typeof values.count === 'number' ? `_${new Intl.PluralRules(language).select(values.count)}` : '')
  return (key: string, values: Record<string, unknown> = {}): string => (texts[key + plural(values)] ?? texts[`${key}_other`] ?? texts[key] ?? key).replace(/\{\{(\w+)\}\}/g, (_, name: string) => String(values[name]))
}
const CREDITS = '"Net amount" of "Invoice" is added up without a minus, whatever "Kind" of "Invoice" says: "invoice" 1200 and "credit_note" 54.'
const card = (more: Partial<AnswerCard> = {}): AnswerCard => ({
  version: 1, kind: 'number', question: 'What was our on-time rate in 2026?', connection: 'ERP', value: '0.9312', unit: null, period: '2026-01-01 to 2026-12-31', dataUntil: null, askedAt: '2027-01-02T08:00:00.000Z', change: null, points: null, why: null,
  statement: 'select 1', tables: [], bytes: null, usd: null, check: { state: 'none', statement: null, value: null, how: null, because: null }, notes: [], asked: 'aaaaaaaaaaaa', checked: null, look: null, ...more,
})
const rows = (labels: string[], values: Array<string | null>, isCut = false): Partial<AnswerCard> => ({ kind: 'rows', value: null, points: { labels, series: [{ name: '', values }], isCut } })
const fileOf = (one: AnswerCard, language = 'en') => {
  const { columns, rows: all } = rowsForFile(one)
  return xlsxToSheetContent(tableXlsxBytes(columns, all, wordsForFile(one, language, sayIn(language)))).content.sheets
}
const linesOf = (one: AnswerCard, language = 'en'): string[] => Object.entries(fileOf(one, language)[1]!.cells).filter(([at]) => at.startsWith('B')).map(([, { v }]) => String(v))

describe('the numbers in the file of an answer', () => {
  it('keep what stands behind their point, in every row of the column, and whole ones stay whole', () => {
    const formatsIn = (more: Partial<AnswerCard>): Array<string | undefined> => {
      const { columns, rows: all } = rowsForFile(card(more))
      const files = unzipSync(tableXlsxBytes(columns, all))
      const styles = [...strFromU8(files['xl/styles.xml']!).split('<cellXfs')[1]!.matchAll(/<xf numFmtId="(\d+)"/g)].map(([, id]) => id)
      const codes = new Map([...strFromU8(files['xl/styles.xml']!).matchAll(/numFmtId="(\d+)" formatCode="([^"]+)"/g)].map(([, id, code]) => [id, code]))
      return [...strFromU8(files['xl/worksheets/sheet1.xml']!).matchAll(/<c r="B[2-9]" s="(\d+)" t="n">/g)].map(([, style]) => codes.get(styles[Number(style)]))
    }
    expect(formatsIn(rows(['North', 'South', 'West'], ['0.9312', '1', null]))).toEqual(['#,##0.00####', '#,##0.00####'])
    expect(formatsIn(rows(['North', 'South'], ['1204', '-3']))).toEqual(['#,##0', '#,##0'])
    expect(fileOf(card(rows(['North', 'South', 'West'], ['0.9312', '1', null])))[0]!.cells).toMatchObject({ B2: { v: 0.9312 }, B3: { v: 1 } })
  })
  it('have the name of the approved number above them, with what they are counted in', () => {
    const turnover: Partial<AnswerCard> = { checkedNumber: 'turnover', counted: [{ kind: 'number', id: 'turnover', title: 'Turnover' }] }
    const nameIn = (more: Partial<AnswerCard>) => rowsForFile(card({ ...rows(['North'], ['5']), ...more })).columns[1]!.label
    expect([nameIn({ ...turnover, unit: 'EUR' }), nameIn(turnover), nameIn({ unit: 'EUR' })]).toEqual(['Turnover (EUR)', 'Turnover', 'EUR'])
  })
  it('a customer number with zeros in front, or with more digits than a spreadsheet keeps, is the same one in both files', () => {
    const one = card(rows(['007', '4711000000000000123', '12E5', '4711', '2026-01'], ['1', '2', '3', '4', '5']))
    const { columns, rows: all } = rowsForFile(one, { isForCsv: true })
    expect(tableToCsv(columns, all, 'semicolon').split('\r\n').slice(1)).toEqual(["'007;1", "'4711000000000000123;2", "'12E5;3", '4711;4', '2026-01;5'])
    expect(Object.entries(fileOf(one)[0]!.cells).filter(([at]) => /^A[2-9]$/.test(at)).map(([, { v }]) => v)).toEqual(['007', '4711000000000000123', '12E5', '4711', '2026-01'])
  })
})

describe('the words in the file of an answer', () => {
  it('say what was asked, for which time, how it was counted and where it comes from', () => {
    const [numbers, words] = fileOf(card({ checkedNumber: 'rate', counted: [{ kind: 'number', id: 'rate', title: 'On-time rate' }], from: [{ source: 'ERP', about: 'Orders', rows: 1204, at: '2027-01-02T08:00:00.000Z' }] }))
    expect([numbers!.name, words!.name]).toEqual(['Answer', 'About this answer'])
    const all = Object.values(words!.cells).map(({ v }) => String(v))
    for (const part of ['What was our on-time rate in 2026?', '0.931', '2026', 'Checked number', 'Where it comes from']) expect(all).toContain(part)
    expect(all.join('\n')).toMatch(/ERP, .*2027.*: 1,204 rows of “Orders”/)
    expect(all.join('\n')).not.toContain('Counted in one way')
    expect(all.join('\n')).not.toContain('select 1')
  })
  it('have every sentence that stands beside the number, and the file opens on them', () => {
    const one = card({ ...rows(['C1', 'C2'], ['5', '4'], true), says: [CREDITS], ownRows: true, check: { state: 'differs', statement: 'select 2', value: '8', how: null, because: 'Two orders are of a test.' } })
    const mind = toReadWith(one, 'en', sayIn('en'))
    expect(mind).toEqual([
      'There are more rows than the 2 of this answer. So do not add these up.', '“Net amount” of “Invoice” was added up without a minus, whatever “Kind” of “Invoice” says. The rows counted here: invoice (1,200) and credit_note (54).', 'Only what you may see: there can be rows that are not counted here.', 'The second way gives 8. Two orders are of a test.',
    ])
    expect(linesOf(one)).toEqual(expect.arrayContaining(mind))
    expect([wordsForFile(one, 'en', sayIn('en')).isFirst, wordsForFile(card(), 'en', sayIn('en')).isFirst]).toEqual([true, false])
  })
  it('are written in every language of the app, and the names of the sheets are ones that Excel takes', () => {
    const english = linesOf(card({ ...rows(['C1'], ['5'], true), says: [CREDITS] }))
    for (const language of LANGUAGES) {
      const one = card({ ...rows(['C1'], ['5'], true), says: [CREDITS] })
      const sheets = fileOf(one, language)
      for (const { name } of sheets) expect(name).toMatch(/^[^[\]:*?/\\]{1,31}$/)
      expect(Object.values(sheets[1]!.cells).map(({ v }) => String(v)).join('\n')).not.toMatch(/dataAnswer\.|\{\{|undefined/)
      if (language !== 'en') expect(linesOf(one, language).filter((line) => line !== '2026' && english.includes(line))).toEqual([one.question, 'ERP'])
    }
  })
})
