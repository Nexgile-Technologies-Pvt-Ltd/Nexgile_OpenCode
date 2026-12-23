/** SRC-14 (#917): what a SharePoint list becomes, column type by column type. No network, no database. */
import { describe, expect, test } from 'bun:test'
import { chunkMarkdown } from '../chunker.ts'
import type { Json } from '../connectors/connection-reader.ts'
import { CELL_MAX_CHARS, COLUMNS_MAX, fieldsQuery, initialsOf, listColumnsOf, listMarkdown, LOOKUP_COLUMNS_MAX } from '../connectors/sharepoint-list-text.ts'
import { partsOf, ROWS_PER_FILE } from '../connectors/sharepoint-lists.ts'

const column = (name: string, facet: Json, more: Json = {}): Json => ({ name, displayName: name, hidden: false, readOnly: false, columnGroup: 'Custom Columns', ...facet, ...more })
/** The one cell of a list with one column and one row. */
function cell(given: Json, fields: Json): string {
  const columns = listColumnsOf([given])
  expect(columns.shown).toHaveLength(1)
  const text = listMarkdown({ name: 'L', description: null, ids: null, columns, rows: [{ id: 1, fields }] })
  return /^\| 1 \| (.*) \|$/m.exec(text)![1]!
}

describe('the types of columns', () => {
  test('a text stays what it is, on one line, and does not break the table', () => {
    const text = column('Rule', { text: {} })
    expect(cell(text, { Rule: 'At most 500 €' })).toBe('At most 500 €')
    expect(cell(text, { Rule: ' first\r\n\n  second | third\tfourth ' })).toBe('first / second \\| third fourth')
    expect(cell(text, { Rule: 'x'.repeat(CELL_MAX_CHARS + 5) })).toBe(`${'x'.repeat(CELL_MAX_CHARS)} [cut after ${CELL_MAX_CHARS} characters]`)
    expect(cell(text, {})).toBe('')
  })

  test('formatted text loses its tags, and nothing else', () => {
    const rich = column('Rule', { text: { textType: 'richText' } })
    expect(cell(rich, { Rule: '<div class="ExternalClass"><style>p{color:red}</style><p>Up to 5&nbsp;days &amp; more</p><ul><li>DE</li><li>AT</li></ul></div>' })).toBe('Up to 5 days & more / DE / AT')
    // in a plain column the same is what somebody wrote
    expect(cell(column('Rule', { text: {} }), { Rule: 'a <b> c' })).toBe('a <b> c')
  })

  test('a choice, one or several', () => {
    expect(cell(column('State', { choice: { choices: ['Open'] } }), { State: 'Open' })).toBe('Open')
    expect(cell(column('State', { choice: {} }), { State: ['Open', 'Closed'] })).toBe('Open, Closed')
  })

  test('an entry of another list, also when SharePoint names only its number', () => {
    const lookup = column('Country', { lookup: { listId: 'x', columnName: 'Title' } })
    expect(cell(lookup, { Country: 'Germany', CountryLookupId: '4' })).toBe('Germany')
    expect(cell(lookup, { Country: [{ LookupId: 4, LookupValue: 'Germany' }, { LookupId: 5, LookupValue: 'Austria' }] })).toBe('Germany, Austria')
    expect(cell(lookup, { CountryLookupId: '4' })).toBe('?')
  })

  test('people are initials, and their name is nowhere in the text', () => {
    const owner = column('Owner', { personOrGroup: { allowMultipleSelection: true } })
    expect(cell(owner, { Owner: 'Mia Member', OwnerLookupId: '9' })).toBe('MM')
    expect(cell(owner, { Owner: [{ LookupId: 9, LookupValue: 'Mia Member', Email: 'mia@fabrikam.test' }, { LookupId: 10, LookupValue: '', Email: 'eddie.editor@fabrikam.test' }] })).toBe('MM, EE')
    expect(cell(owner, { OwnerLookupId: '9' })).toBe('?')
    expect(['Mia Member', 'Member, Mia (Extern)', 'mia.member@contoso.com', 'Jan van der Berg', 'élodie Öz', '李 雷', '  ', '- -'].map(initialsOf)).toEqual(['MM', 'MM', 'MM', 'JVDB', 'ÉÖ', '李雷', '?', '?'])
  })

  test('a day is the day people see, wherever the site is; a moment is in UTC', () => {
    const day = column('From', { dateTime: { format: 'dateOnly' } })
    // 1 April at midnight in Berlin, Honolulu, Los Angeles, London in winter, Tokyo, and in Auckland in summer
    for (const at of ['2026-03-31T22:00:00Z', '2026-04-01T10:00:00Z', '2026-04-01T07:00:00Z', '2026-04-01T00:00:00Z', '2026-03-31T15:00:00Z', '2026-03-31T11:00:00Z']) expect(cell(day, { From: at })).toBe('2026-04-01')
    expect(cell(column('From', { dateTime: { format: 'dateTime' } }), { From: '2026-03-31T22:05:59Z' })).toBe('2026-03-31 22:05 UTC')
    expect(cell(day, { From: 'soon' })).toBe('soon')
  })

  test('numbers, percentages and money', () => {
    expect(cell(column('Limit', { number: {} }), { Limit: 1200.5 })).toBe('1200.5')
    expect(cell(column('Limit', { number: {} }), { Limit: 0 })).toBe('0')
    expect(cell(column('Tax', { number: { displayAs: 'percentage' } }), { Tax: 0.07 })).toBe('7 %')
    const price = column('Price', { currency: { locale: 'de-DE' } })
    expect(cell(price, { Price: 19.9 })).toBe('19.9')
    expect(listColumnsOf([price]).shown[0]!.heading).toBe('Price (currency of de-DE)')
  })

  test('yes and no, links, terms, places, and what is calculated', () => {
    expect([true, false].map((v) => cell(column('Open', { boolean: {} }), { Open: v }))).toEqual(['Yes', 'No'])
    const link = column('Page', { hyperlinkOrPicture: { isPicture: false } })
    expect(cell(link, { Page: { Url: 'https://fabrikam.test/a', Description: 'The rule' } })).toBe('The rule (https://fabrikam.test/a)')
    expect(cell(link, { Page: { Url: 'https://fabrikam.test/a', Description: 'https://fabrikam.test/a' } })).toBe('https://fabrikam.test/a')
    expect(cell(column('Topic', { term: {} }), { Topic: [{ Label: 'Pay', TermGuid: 'x', WssId: 1 }, { Label: 'Tax', TermGuid: 'y', WssId: 2 }] })).toBe('Pay, Tax')
    expect(cell(column('Where', { geolocation: {} }), { Where: { latitude: 52.5, longitude: 13.4 } })).toBe('52.5, 13.4')
    const calculated = (outputType: string, format?: string) => column('Sum', { calculated: { outputType, format, formula: '=1' } }, { readOnly: true })
    expect(cell(calculated('number'), { Sum: '3.00000000000000' })).toBe('3')
    expect(cell(calculated('boolean'), { Sum: '1' })).toBe('Yes')
    expect(cell(calculated('dateTime', 'dateOnly'), { Sum: '2026-03-31T22:00:00Z' })).toBe('2026-04-01')
    expect(cell(calculated('text'), { Sum: 'DE-500' })).toBe('DE-500')
    // a type that Microsoft adds one day
    expect(cell(column('New', { rating: {} }), { New: { displayName: 'four stars' } })).toBe('four stars')
  })
})

describe('which columns', () => {
  test("hidden ones, SharePoint's own and read-only ones are out; calculated and looked-up ones are in", () => {
    const { shown, missing } = listColumnsOf([
      column('Title', { text: {} }, { displayName: 'Country' }),
      column('Secret', { text: {} }, { hidden: true }),
      column('Modified', { dateTime: {} }, { readOnly: true }),
      column('ContentType', { text: {} }),
      column('Attachments', { boolean: {} }),
      column('_ColorTag', { text: {} }),
      column('Old', { text: {} }, { columnGroup: '_Hidden' }),
      column('_x00dc_bersicht', { text: {} }, { displayName: 'Übersicht' }),
      column('Sum', { calculated: { outputType: 'number' } }, { readOnly: true }),
      column('Country_x003a_Code', { lookup: { primaryLookupColumnId: 'c1' } }, { displayName: 'Country:Code', readOnly: true }),
      column('Photo', { thumbnail: {} }),
    ])
    expect(shown.map((c) => c.heading)).toEqual(['Country', 'Übersicht', 'Sum', 'Country:Code'])
    expect(missing).toEqual(['Photo'])
    expect(fieldsQuery({ shown, missing })).toBe('$expand=fields($select=id,Title,_x00dc_bersicht,Sum,Country_x003a_Code)')
  })

  test('a name that begins with _ is found under the name that SharePoint gives it as well', () => {
    expect(cell(column('_x00dc_bersicht', { text: {} }), { OData__x00dc_bersicht: 'found' })).toBe('found')
  })

  test('more columns than SharePoint answers at once are named as missing', () => {
    const people = Array.from({ length: LOOKUP_COLUMNS_MAX + 2 }, (_, i) => column(`P${i}`, { personOrGroup: {} }))
    const columns = listColumnsOf([...people, column('Title', { text: {} })])
    expect(columns.shown).toHaveLength(LOOKUP_COLUMNS_MAX + 1)
    expect(columns.missing).toEqual(['P12', 'P13'])
    expect(listMarkdown({ name: 'L', description: null, ids: null, columns, rows: [] })).toContain('Not included: the column "P12", the column "P13".')
    expect(listColumnsOf(Array.from({ length: COLUMNS_MAX + 1 }, (_, i) => column(`T${i}`, { text: {} }))).missing).toEqual([`T${COLUMNS_MAX}`])
  })
})

describe('the file', () => {
  const columns = listColumnsOf([column('Title', { text: {} }, { displayName: 'Country' }), column('Limit', { number: {} })])

  test('its name, its description, and a row for each entry', () => {
    expect(listMarkdown({ name: 'Countries', description: 'Who may order what.', ids: null, columns, rows: [{ id: 7, fields: { Title: 'Germany', Limit: 500 } }, { id: 9, fields: { Title: 'Austria' } }] })).toBe(
      '# Countries\n\nWho may order what.\n\nThis is a SharePoint list. ID is the number of a row in SharePoint. People are shown by their initials, and times in UTC.\n\n| ID | Country | Limit |\n| --- | --- | --- |\n| 7 | Germany | 500 |\n| 9 | Austria |  |\n\n',
    )
  })

  test('every passage of a long list has the headings, so that a row is found with its values under them', () => {
    const rows = Array.from({ length: 300 }, (_, i) => ({ id: i + 1, fields: { Title: `Country ${i + 1}`, Limit: 100 + i } }))
    const passages = chunkMarkdown(listMarkdown({ name: 'Countries', description: null, ids: null, columns, rows }))
    expect(passages.length).toBeGreaterThan(1)
    const mine = passages.filter((p) => p.text.includes('| 211 | Country 211 | 310 |'))
    expect(mine.length).toBeGreaterThan(0)
    expect(mine[0]!.text).toContain('| ID | Country | Limit |')
  })

  test('a list is one file up to the limit, and above it a file for each two thousand IDs', () => {
    const rows = (ids: number[]) => ids.map((id) => ({ id }))
    const upTo = (n: number) => Array.from({ length: n }, (_, i) => i + 1)
    expect([...partsOf(rows([]))]).toEqual([['all', []]])
    // the IDs of deleted rows never come back, so a short list can have high ones
    expect([...partsOf(rows([90_000, 5])).keys()]).toEqual(['all'])
    expect([...partsOf(rows(upTo(ROWS_PER_FILE))).keys()]).toEqual(['all'])
    const parts = partsOf(rows([...upTo(ROWS_PER_FILE + 1), 9_000].reverse()))
    expect([...parts].map(([n, of]) => [n, of.length, of[0]!.id])).toEqual([[1, 2000, 1], [2, 1, 2001], [5, 1, 9000]])
  })
})
