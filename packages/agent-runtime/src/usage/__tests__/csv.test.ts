/** The file of a report (OBS-3, #2049), without a database: what a spreadsheet and a finance program make of it. */
import { describe, expect, test } from 'bun:test'
import { USAGE_BY, type UsageLine } from '../../store/index.ts'
import { type CsvLanguage, usageColumns, usageCsv, type UsageTitles } from '../csv.ts'

const TITLES: UsageTitles = { agent: (_, id) => (id === 'reader' ? 'Reads "letters"; and mails' : null), workflow: () => null, package: (name) => (name === 'credit-check' ? 'Credit check' : null), centre: (id) => (id === '4711' ? 'Service' : null) }
const NUMBERS = { runs: 2, calls: 3, callsWithoutPrice: 1, tokensIn: 1_200_000, tokensCached: 7, tokensOut: 3, tools: 4, costUsd: '1234.000000000000000001' }
const line = (more: object): UsageLine => ({ payer: null, package: null, workflow: null, release: null, agent: null, connection: null, model: null, day: null, centres: [], before: null, ...NUMBERS, ...more }) as unknown as UsageLine
const file = (by: (typeof USAGE_BY)[number], lines: UsageLine[], language: CsvLanguage | null = null): string => [...usageCsv({ month: '2026-12', by, lines }, TITLES, language)].join('')
const person = (name: string | null, more: object = {}) => line({ payer: { kind: 'person', id: 'p1', name, email: null, ...more }, centres: ['4711'] })

/** Reads the file again as RFC 4180 says. */
function read(text: string, comma = ','): string[][] {
  const rows: string[][] = [[]]
  let cell = ''
  let quoted = false
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!
    if (quoted) {
      if (c !== '"') cell += c
      else if (text[i + 1] === '"') cell += text[++i]
      else quoted = false
    } else if (c === '"') quoted = true
    else if (c === comma) (rows.at(-1)!.push(cell), (cell = ''))
    else if (c === '\r' && text[i + 1] === '\n') (rows.at(-1)!.push(cell), (cell = ''), rows.push([]), i++)
    else cell += c
  }
  expect(rows.pop()).toEqual([])
  return rows
}

describe('the file of a report', () => {
  test('has as many cells in each row as names of columns, whatever is asked for', () => {
    const all = line({ payer: { kind: 'key', id: 'k1', name: 'SAP', email: null }, package: 'refund', workflow: 'refund', release: { id: 'r1', version: '1.0.0' }, agent: 'reader', connection: 'models', model: 'large', day: '2026-12-28', centres: [''], across: { inOthers: { costUsd: '0', runs: 0 }, others: [], forOthers: { costUsd: '0', runs: 0 }, calledBy: [] } })
    for (const by of USAGE_BY) {
      for (const [language, comma] of [[null, ','], ['en', ','], ['de', ';']] as const) {
        const [head, row, ...more] = read(file(by, [all], language), comma)
        expect([by, language, row!.length, more.length]).toEqual([by, language, head!.length, 0])
        expect(head).toHaveLength(new Set(head).size)
      }
      expect(read(file(by, []))).toEqual([usageColumns(by)])
      expect(usageColumns(by).every((name) => /^[a-z_]+$/.test(name))).toBe(true)
    }
  })

  test('gives every number to its last digit, with a point, and with a comma in German; nothing parts the thousands', () => {
    const cost = (language: CsvLanguage | null) => read(file('day', [line({ day: '2026-12-28' })], language), language === 'de' ? ';' : ',')[1]
    expect(cost(null)).toEqual(['2026-12', '2026-12-28', '2', '3', '1', '1200000', '7', '3', '4', '1234.000000000000000001'])
    expect(cost('en')!.at(-1)).toBe('1234.000000000000000001')
    expect(cost('de')!.at(-1)).toBe('1234,000000000000000001')
  })

  test('says of a package what it has used for others, and what in others, beside its cost', () => {
    const across = { inOthers: { costUsd: '0.5', runs: 1 }, others: [{ package: 'credit-check', costUsd: '0.5', runs: 1 }], forOthers: { costUsd: '3', runs: 2 }, calledBy: [{ package: 'a', costUsd: '3', runs: 2 }, { package: 'b', costUsd: '3', runs: 2 }] }
    const [head, row] = read(file('package', [line({ package: 'credit-check', across })]))
    expect(Object.fromEntries(head!.map((name, at) => [name, row![at]]))).toMatchObject({ package: 'credit-check', package_title: 'Credit check', cost_usd: '1234.000000000000000001', cost_usd_for_others: '3', cost_usd_in_others: '0.5' })
    expect(read(file('package', [line({ package: 'credit-check', across })], 'de').slice(1), ';')[1]!.slice(-3)).toEqual(['1234,000000000000000001', '3', '0,5'])
  })

  test('begins with the mark that Excel needs when a person opens it, and with none for a program', () => {
    expect(file('day', []).startsWith('month,')).toBe(true)
    expect(file('day', [], 'en').startsWith('\ufeffMonth,')).toBe(true)
    expect(file('day', [], 'de').startsWith('\ufeffMonat;')).toBe(true)
  })

  test('keeps a name as it was typed: a comma, quotation marks, line breaks, letters of every language', () => {
    for (const name of ['Müller, Jürgen', 'Anna "the boss" Weiß', 'two\nlines', 'two\r\nlines', ' space ', 'a;b', '👩‍🚀 <b>Zoë</b>', 'שלום', 'x'.repeat(200), "O'Neill"]) {
      expect(read(file('person', [person(name)]))[1]![3]).toBe(name)
      expect(read(file('person', [person(name)], 'de').slice(1), ';')[1]![3]).toBe(name)
    }
  })

  test('has no cell that a spreadsheet takes for a formula', () => {
    for (const name of ['=1+1', '+49 30 1', '-1', '@SUM(A1)', '\t=1', '\r=1', '\n=1', ' =1', '"=1', "'=1", '＝1', '  "+1']) {
      for (const by of ['person', 'all'] as const) {
        const row = read(file(by, [line({ payer: { kind: 'key', id: name, name, email: name }, centres: [name], package: name, workflow: name, release: { id: 'r', version: name }, agent: name, connection: name, model: name })]))[1]!
        const [texts, numbers] = [row.slice(0, -8), row.slice(-8)]
        expect(texts.filter((cell) => /^[\s"]*[=+\-@＝＋－＠]/.test(cell))).toEqual([])
        expect(texts.filter((cell) => cell === `'${name}`).length).toBeGreaterThan(3)
        expect(numbers.some((cell) => cell.includes("'"))).toBe(false)
      }
    }
  })

  test('says who it was, or that nobody can say it', () => {
    const lines = [person('Mia', { email: 'mia@acme.test' }), line({ payer: { kind: 'gone', id: '41', name: null, email: null }, centres: ['4711', '9'] }), line({ payer: { kind: 'people', id: '', name: null, email: null } }), line({ payer: { kind: 'nobody', id: '', name: null, email: null }, centres: [''] })]
    const cells = (language: CsvLanguage | null) => read(file('person', lines, language), language === 'de' ? ';' : ',').slice(1).map((row) => row.slice(1, 7))
    expect(cells(null)).toEqual([
      ['person', 'p1', 'Mia', 'mia@acme.test', '4711', 'Service'],
      ['gone', '41', 'Gone: person 41', '', '4711 + 9', 'Service'],
      ['people', '', 'All people', '', '', ''],
      ['nobody', '', 'Times, events and tests', '', '', ''],
    ])
    expect(cells('de').map((row) => [row[0], row[2]])).toEqual([['Person', 'Mia'], ['Nicht mehr da', 'Nicht mehr da: Person 41'], ['Personen', 'Alle Personen'], ['Niemand', 'Zeiten, Ereignisse und Tests']])
  })
})
