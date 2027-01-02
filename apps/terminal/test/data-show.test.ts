/** An answer of `nexgile data` in its three forms (src/data/show.ts). The names and numbers are made up. */
import { describe, expect, it } from 'bun:test'
import type { MapAnswer } from '@nexgile/platform-client'
import { amount, csvText, json, jsonOf, ofCard, ofNumber, textOf, type Shown } from '../src/data/show'
import { lineWidth, plain } from '../src/screen/text'
import { ASKED_AT, madeUpAnswer, madeUpCard, madeUpNumber } from './support/company-map'

type Card = NonNullable<MapAnswer['card']>
const AT = { organisation: 'acme-dev', as: 'Mia Member' }
const NOW = Date.parse(ASKED_AT) + 4_000
const shownOf = (more: Partial<Card> = {}): Shown => ofCard(madeUpAnswer({ card: madeUpCard(more) }), AT)
const text = (shown: Shown, more: Partial<Parameters<typeof textOf>[1]> = {}): string => textOf(shown, { cells: 80, now: NOW, ...more }).map(plain).join('\n')
/** Whatever a terminal obeys, and a spreadsheet runs */
const LINK = '\x1b]8;;https://bad.test\x07click\x1b]8;;\x07'
const WIPE = '\x1b[2J\x9b31m'

describe('for a person', () => {
  it('shows lines with bars, where the number comes from, and in whose name it was asked', () => {
    expect(text(shownOf(), { cells: 100, hasHint: true })).toBe([
      '',
      '  DE   168,200.10   ████████████████████',
      '  FR   104,900.00   ████████████',
      '  NL    81,400.00   ██████████',
      '',
      '  Turnover in EUR (checked number) · December 2026 · ERP, just now · as Mia Member',
      '  --json, --csv, --statement',
      '',
    ].join('\n'))
  })

  it('shows one number with its unit, and what belongs beside it', () => {
    const shown = shownOf({
      kind: 'number', value: '354500.10', points: null, checkedNumber: undefined, outsideMap: true, ownRows: true, counted: [{ kind: 'term', id: 'order', title: 'Order' }], dataUntil: '31 December',
      change: { percent: 4, value: '340000', label: 'November 2026' }, check: { state: 'differs', statement: 'SELECT 2', value: '354000', how: 'from the invoices', because: 'Two invoices are missing.' },
      notes: [{ about: 'orders', note: 'without tests', by: 'Eddie Editor' }],
    })
    const seen = text(shown, { cells: 100 })
    expect(seen).toContain('  €354,500.10\n  December 2026\n')
    for (const words of ['Not out of the company map', 'Two invoices are missing.', '€354,000', 'November 2026', 'Order', 'without tests', 'Eddie Editor']) expect(seen).toContain(words)
    expect(seen).not.toContain('checked number')
  })

  it('a unit that is no currency stands beside its number', () => {
    expect(text(shownOf({ kind: 'number', value: '12', unit: 'days', points: null }))).toContain('  12 days\n')
    expect(text(shownOf({ kind: 'number', value: '12.5', unit: '%', points: null }))).toContain('  12.5%\n')
    expect([amount('168200.10', 'EUR'), amount('-3', 'JPY'), amount('1234567', null), amount(null, 'EUR'), amount('a word', 'EUR')]).toEqual(['168,200.10', '-3', '1,234,567', '–', 'a word'])
    // More digits than a number of this program keeps: none is lost
    expect(amount('12345678901234567890.12', 'EUR')).toBe('12,345,678,901,234,567,890.12')
  })

  it('fits into 60 cells, and into 30: the names give way and never the numbers', () => {
    const labels = ['The northern regions of Germany and Denmark together', '日本と韓国のすべての店舗とオンラインの売り上げ', 'NL']
    for (const cells of [60, 40, 30]) {
      const lines = textOf(shownOf({ points: { labels, series: [{ name: 'revenue', values: ['168200.10', '104900', '81400'] }], isCut: true }, why: 'A sentence that is much longer than the sixty cells of a small window.' }), { cells, now: NOW, hasStatement: false, hasHint: true })
      expect(Math.max(...lines.map(lineWidth))).toBeLessThanOrEqual(cells)
      const seen = lines.map(plain).join('\n')
      for (const number of ['168,200.10', '104,900.00', '81,400.00']) expect(seen).toContain(number)
      expect(seen).toContain('…')
    }
  })

  it('draws no bar where there is nothing to compare', () => {
    const bars = (values: Array<string | null>) => text(shownOf({ points: { labels: values.map((_, at) => `L${at}`), series: [{ name: 'x', values }], isCut: false } }))
    expect(bars(['5'])).not.toMatch(/[█░]/)
    expect(bars(['0', '0'])).not.toMatch(/[█░]/)
    expect(bars(['a', 'b'])).not.toMatch(/[█░]/)
    // Below zero it is drawn in another way, the smallest still has one, and nothing has none
    const mixed = bars(['100', '-50', '0.001', '0', null]).split('\n')
    expect(mixed.find((line) => line.includes('L0'))).toEndWith('█'.repeat(20))
    expect(mixed.find((line) => line.includes('L1'))).toEndWith('░'.repeat(10))
    expect(mixed.find((line) => line.includes('L2'))).toEndWith(' █')
    expect(mixed.find((line) => line.includes('L3'))).toEndWith('0.00')
    expect(mixed.find((line) => line.includes('L4'))).toEndWith('–')
  })

  it('a line whose value is empty in the source has a name, and none in --json', () => {
    const shown = shownOf({ points: { labels: ['East', ''], series: [{ name: '', values: ['10', '14'] }], isCut: false } })
    expect(text(shown)).toMatch(/\(empty\)\s+14/)
    expect(jsonOf(shown).lines).toEqual([{ of: ['East'], value: '10' }, { of: [''], value: '14' }] as never)
  })

  it('several values in a line have a head, and a line of their own each in a small window', () => {
    const shown = shownOf({ points: { labels: ['DE', 'FR'], series: [{ name: 'this year', values: ['168200.1', '104900'] }, { name: 'last year', values: ['150000', null] }], isCut: false } })
    const wide = text(shown).split('\n')
    expect(wide[1]).toMatch(/this year\s+last year$/)
    expect(wide[2]).toMatch(/^ {2}DE\s+168,200\.10\s+150,000\.00$/)
    const small = text(shown, { cells: 30 })
    expect(small).toContain('DE · this year')
    expect(small).toContain('FR · last year')
  })

  it('a long list ends with how many more there are', () => {
    const labels = Array.from({ length: 200 }, (_, at) => `Shop ${at}`)
    const shown = shownOf({ points: { labels, series: [{ name: 'x', values: labels.map(() => '1') }], isCut: false } })
    expect(text(shown)).toContain('… and 140 more lines. --csv has all of them.')
    expect(text(shown, { mostLines: Number.MAX_SAFE_INTEGER })).toContain('Shop 199')
  })

  it('--statement shows both ways of counting, and says it where there is none', () => {
    const both = text(shownOf({ check: { state: 'same', statement: 'SELECT b\nFROM c', value: '1', how: 'from the invoices', because: null }, bytes: 12_000_000, usd: 0.02 }), { hasStatement: true })
    for (const words of ['SELECT country, SUM(total)', '  SELECT b\n  FROM c', 'from the invoices', 'orders', '12 MB']) expect(both).toContain(words)
    expect(text(ofNumber('x', { number: { id: 'revenue', title: 'Turnover', unit: 'EUR' }, from: null, to: null, by: [], value: '1', lines: null, sources: ['ERP'], notes: [], version: null, askedAt: ASKED_AT, cameFrom: [], missing: [], notCounted: [] }, madeUpNumber(), AT), { hasStatement: true })).toContain('no statement of its own')
  })

  it('rows that found no partner in another source stand beside the number, and where it comes from with --statement', () => {
    const sides = { of: 'Order', in: 'ERP', partner: 'Customer', partnerIn: 'CRM' }
    const shown = shownOf({
      connection: 'ERP and CRM', from: [{ source: 'ERP', about: 'Orders', rows: 1_204, at: ASKED_AT }, { source: 'CRM', about: 'Customers', rows: 40, at: ASKED_AT, behind: 32_400 }],
      missing: [{ ...sides, kind: 'lost', rows: 1_204, without: 40, keys: 3, level: 'beside' }], notCounted: [{ ...sides, partner: 'Region', why: 'rights' }],
    })
    const seen = text(shown, { cells: 200 })
    expect(seen).toContain('40 of 1,204 rows of “Order” in ERP (3.3%) have no “Customer” in CRM and are not in this answer. They name 3 different ones.')
    expect(seen).toContain('Not counted, because you may see only some rows there: “Order” (ERP) without a “Region” (CRM).')
    expect(seen).not.toContain('1,204 rows of “Orders”')
    expect(text(shown, { cells: 200, hasStatement: true })).toContain('CRM: 40 rows of “Customers” (a copy that is up to 9 hours behind)')
    expect(jsonOf(shown).notes).toHaveLength(2)
  })

  it('an answer out of a copy says how old it is, also without --statement', () => {
    const from = (source: string, about: string, behind?: number | 'unknown') => ({ source, about, rows: 3, at: ASKED_AT, ...(behind !== undefined && { behind }) })
    const shown = shownOf({ connection: 'ERP, CRM, Support', from: [from('ERP', 'Orders'), from('CRM', 'Customers', 60), from('CRM', 'Contacts', 32_400), from('Support', 'Tickets', 'unknown')] })
    expect(text(shown, { cells: 200 })).toContain('ERP, CRM (a copy that is up to 9 hours behind), Support (a copy that is a little behind), just now')
    // each source by itself, and not one name with commas in it
    expect(jsonOf(shown)).toMatchObject({ sources: ['ERP', 'CRM', 'Support'], copies: [{ source: 'CRM', behind_seconds: 32_400 }, { source: 'Support', behind_seconds: null }] })
    const ofToken = ofNumber('x', { number: { id: 'revenue', title: 'Turnover', unit: 'EUR' }, from: null, to: null, by: [], value: '1', lines: null, sources: ['CRM'], notes: [], version: null, askedAt: ASKED_AT, cameFrom: [from('CRM', 'Customers', 90)], missing: [], notCounted: [] }, madeUpNumber(), AT)
    expect(text(ofToken)).toContain('CRM (a copy that is up to 2 minutes behind)')
    expect(jsonOf(ofToken).copies).toEqual([{ source: 'CRM', behind_seconds: 90 }])
  })

  it('calls the days of the week by their names', () => {
    const shown = shownOf({ kind: 'rows', value: null, points: { of: 'weekday', labels: ['1', '7'], series: [{ name: '', values: ['10', '14'] }], isCut: false } })
    expect(shown.table!.rows.map(({ of }) => of)).toEqual([['Monday'], ['Sunday']])
  })
  it('obeys nothing that stands in a name', () => {
    const bad = `${LINK}${WIPE}\r\n\u202eevil`
    const shown = ofCard(madeUpAnswer({ card: madeUpCard({
      connection: bad, period: bad, unit: null, why: bad, statement: `SELECT '${bad}'`, points: { labels: [bad, 'x'], series: [{ name: bad, values: ['1', bad] }, { name: 'y', values: [null, '2'] }], isCut: false }, counted: [{ kind: 'number', id: 'revenue', title: bad }],
      notes: [{ about: bad, note: bad, by: bad }], check: { state: 'differs', statement: bad, value: '3', how: bad, because: bad }, outsideMap: true, differs: [bad], tables: [bad],
    }) }), { organisation: 'acme-dev', as: bad })
    for (const cells of [100, 24]) {
      const seen = text(shown, { cells, hasStatement: true, hasHint: true })
       
      expect(seen).not.toMatch(/[\x00-\x09\x0b-\x1f\x7f-\x9f\u202a-\u202e]/)
      expect(seen).not.toContain('bad.test')
    }
  })
})

describe('for a program', () => {
  it('--json has every digit, each line with its names, and how it was counted', () => {
    expect(JSON.parse(json(jsonOf(shownOf())))).toEqual({
      answered: true, question: 'turnover of December by country', organisation: 'acme-dev', as: 'Mia Member', value: null, unit: 'EUR', period: 'December 2026',
      lines: [{ of: ['DE'], value: '168200.10' }, { of: ['FR'], value: '104900' }, { of: ['NL'], value: '81400.000' }], is_cut: false, number: { id: 'revenue', title: 'Turnover' }, counted: [{ kind: 'number', id: 'revenue', title: 'Turnover' }],
      counted_in: 'one way', counted_also_in: [], sources: ['ERP'], copies: [], notes: [], statements: ['SELECT country, SUM(total) FROM orders GROUP BY country'], asked_at: ASKED_AT, map_at: '2026-12-30T09:00:00.000Z', model_cost_usd: 0.004, id: '0198a1b2-c3d4-7e5f-8a6b-1c2d3e4f5a6b',
    })
    const two = jsonOf(shownOf({ points: { labels: ['DE', null as never], series: [{ name: 'a', values: ['1', '2'] }, { name: 'b', values: ['3', null] }], isCut: true } }))
    expect(two.lines).toEqual([{ of: ['DE', 'a'], value: '1' }, { of: ['DE', 'b'], value: '3' }, { of: [null, 'a'], value: '2' }, { of: [null, 'b'], value: null }])
    expect(two.is_cut).toBe(true)
  })

  it('is one line, and a terminal that shows it obeys nothing in it', () => {
    const said = json({ name: `${LINK}${WIPE}\u202e\u2028\n` })
     
    expect(said).not.toMatch(/[\x00-\x1f\x7f-\x9f\u2028\u202e]/)
    expect(JSON.parse(said)).toEqual({ name: `${LINK}${WIPE}\u202e\u2028\n` })
  })
})

describe('for a spreadsheet', () => {
  const points = { labels: ['DE', '=cmd()', `a,b;c"d${WIPE}`], series: [{ name: 'revenue', values: ['168200.10', '-104900.5', null] }], isCut: false }
  it('--csv has a name and the unit in its head, and no cell that a spreadsheet runs', () => {
    expect(csvText(shownOf({ points, look: null }), false)).toBe(',Turnover (EUR)\r\nDE,168200.10\r\n\'=cmd(),-104900.5\r\n"a,b;c""d",\r\n')
  })
  it('--semicolon is what Excel opens in German', () => {
    expect(csvText(shownOf({ points }), true)).toBe('\uFEFF;Turnover (EUR)\r\nDE;"168200,10"\r\n\'=cmd();"-104900,5"\r\n"a,b;c""d";\r\n')
  })
  it('one number is a file too, and several values are columns', () => {
    expect(csvText(shownOf({ kind: 'number', value: '12.5', points: null }), false)).toBe('Turnover (EUR)\r\n12.5\r\n')
    expect(csvText(shownOf({ kind: 'number', value: '12.5', points: null, unit: null, checkedNumber: undefined }), true)).toBe('\uFEFFValue\r\n"12,5"\r\n')
    expect(csvText(shownOf({ unit: null, points: { labels: ['DE'], series: [{ name: 'this year', values: ['1'] }, { name: '=b', values: ['2'] }], isCut: false } }), false)).toBe(",this year,'=b\r\nDE,1,2\r\n")
  })
})

describe('a number that a token asked', () => {
  it('is shown like any other, with the names of its splits', () => {
    const shown = ofNumber('turnover by country and month', { number: { id: 'revenue', title: 'Turnover', unit: 'EUR' }, from: '2026-11-01', to: '2026-12-31', by: ['customer.country', 'month'], value: null, lines: [{ of: ['DE', '2026-12'], value: '168200.1' }, { of: [null, '2026-12'], value: '12' }], sources: ['ERP', 'CRM'], notes: ['Some of it belongs to no country.'], version: { at: '2026-12-30T09:00:00.000Z', isNow: true } as never, askedAt: ASKED_AT, cameFrom: [], missing: [], notCounted: [] }, madeUpNumber(), { organisation: 'acme-dev', as: 'Build' })
    const seen = text(shown, { cells: 100 })
    expect(seen).toMatch(/Country \(Customer\)\s+month\n/)
    expect(seen).toMatch(/\(empty\)\s+2026-12\s+12\.00/)
    expect(seen).toContain('Some of it belongs to no country.')
    expect(seen).toContain('Turnover in EUR (checked number) · 2026-11-01 to 2026-12-31 · ERP, CRM, just now · as Build')
    expect(csvText(shown, false)).toBe('Country (Customer),month,Turnover (EUR)\r\nDE,2026-12,168200.1\r\n,2026-12,12\r\n')
  })
})
