/** What the columns of an uploaded table are taken for, and what is proposed for each (OLD-8). */
import { describe, expect, test } from 'bun:test'
import { factsOf, headingsOf, isHeadings, type TableRows } from '../columns.ts'
import { dateFormatOf, readDate, writeDate } from '../dates.ts'
import { numberFormatOf, roundNumber } from '../numbers.ts'

const times = <T>(n: number, make: (i: number) => T): T[] => Array.from({ length: n }, (_, i) => make(i))
const column = (name: string, values: string[]): TableRows => ({ name: 't', columns: [name, 'x'], rows: values.map((v) => [v, '']) })
const kindOf = (name: string, values: string[]) => {
  const { kind, proposal } = factsOf([column(name, values)])[0]!.columns[0]!
  return `${kind} ${proposal}`
}
const FIRST = ['Anna', 'Bernd', 'Clara', 'Dieter', 'Eva', 'Frank', 'Gisela', 'Heinz', 'Ida', 'Jens']
const LAST = ['Schmidt', 'Maier', 'Vogel', 'Krause', 'Lehmann', 'Huber', 'Wolf']
const people = times(40, (i) => `${FIRST[i % 10]} ${LAST[i % 7]}`)

describe('what a column holds', () => {
  test.each([
    ['names under their heading', 'Customer name', people, 'person_name replace'],
    ['names under a heading that says nothing', 'agent', people, 'person_name replace'],
    ['three names again and again: a list of them is no list to keep', 'agent', times(40, (i) => people[i % 3]!), 'text remove'],
    ['mail addresses', 'contact', times(20, (i) => `p${i}@mail.example`), 'email replace'],
    ['a date of birth', 'date of birth', times(20, (i) => `${1930 + i}-02-28`), 'birth_date shift'],
    ['another date', 'paid on', times(20, (i) => `${i + 1}.3.2026`), 'date shift'],
    ['whole numbers', 'pieces', times(20, (i) => String(i * 3)), 'number keep'],
    ['amounts', 'premium', times(20, (i) => `1.${100 + i},50`), 'number keep'],
    ['a customer number', 'customer no', times(20, (i) => String(4000 + i)), 'code replace'],
    ['numbers with zeros in front', 'contract', times(20, (i) => `000${1000 + i}`), 'code replace'],
    ['codes with letters', 'policy', times(60, (i) => `P-${1000 + i}`), 'code replace'],
    ['a list of few values', 'state', times(40, (i) => ['open', 'paid', 'in progress'][i % 3]!), 'list keep'],
    ['one value in every row', 'currency', times(40, () => 'EUR'), 'list keep'],
    ['a free text', 'remark', times(40, (i) => `Mrs Vogel called about her contract, number ${i}`), 'text remove'],
    ['nothing at all', 'fax', times(5, () => ' '), 'empty remove'],
  ])('%s', (_, name, values, said) => expect(kindOf(name, values)).toBe(said))

  test('what others can know about somebody counts for small groups', () => {
    const table: TableRows = { name: 'people', columns: ['id', 'gender', 'age', 'postcode', 'premium', 'date of birth'], rows: times(40, (i) => [`K-${i + 100}`, i % 2 ? 'f' : 'm', String(20 + i), String(10_000 + i * 7), `${i * 13}.50`, `19${40 + i}-05-01`]) }
    const [facts] = factsOf([table])
    expect(facts!.columns.filter((c) => c.known).map((c) => c.name)).toEqual(['gender', 'age', 'postcode', 'date of birth'])
    expect(facts!.person).toBe(0)
  })

  test('columns with the ids of another table, and whose rows they are, over two tables', () => {
    const customers: TableRows = { name: 'customers', columns: ['id', 'name'], rows: times(30, (i) => [String(i + 1), people[i]!]) }
    const policies: TableRows = { name: 'policies', columns: ['policy', 'customer_id', 'pieces'], rows: times(90, (i) => [`P-${i + 1}`, String((i % 30) + 1), String((i % 5) + 1)]) }
    // two payments of a policy that was deleted
    const payments: TableRows = { name: 'payments', columns: ['nr', 'policy', 'paid on'], rows: times(180, (i) => [String(i + 1), `P-${i < 178 ? (i % 90) + 1 : 900 + i}`, '2026-05-01']) }
    const facts = factsOf([payments, policies, customers])
    expect(facts.map((t) => t.columns.map((c) => c.link))).toEqual([
      [null, { table: 1, column: 0 }, null],
      [null, { table: 2, column: 0 }, null],
      [null, null],
    ])
    expect(facts.map((t) => t.person)).toEqual([1, 1, 0])
    // numbers that are ids are replaced with their table's; `pieces` are found among the ids too, and are none
    expect(facts[1]!.columns.map((c) => c.proposal)).toEqual(['replace', 'replace', 'keep'])
    expect(facts[2]!.columns[0]).toMatchObject({ kind: 'code', proposal: 'replace' })
  })

  test('another row of the same table', () => {
    const staff: TableRows = { name: 'staff', columns: ['id', 'boss_id', 'office'], rows: times(20, (i) => [String(i + 1), i === 0 ? '' : String((i % 3) + 1), String((i % 4) + 1)]) }
    expect(factsOf([staff])[0]!.columns.map((c) => [c.link, c.proposal])).toEqual([[null, 'replace'], [{ table: 0, column: 0 }, 'replace'], [null, 'keep']])
  })

  test('says no value of the file', () => {
    const facts = JSON.stringify(factsOf([{ name: 'people', columns: ['id', 'name', 'mail', 'remark'], rows: times(40, (i) => [`K-${7000 + i}`, people[i]!, `p${i}@mail.example`, `remark number ${i}`]) }]))
    expect(facts).not.toMatch(/Anna|Schmidt|K-70|@|remark number/)
  })
})

describe('the first row', () => {
  test('headings, or already values', () => {
    expect(isHeadings(['id', 'name', 'date of birth', '', 'e-mail'])).toBe(true)
    for (const row of [['1', 'Anna', 'Berlin'], ['id', 'a@mail.example'], ['born', '1950-01-01'], ['id', 'id'], ['', '', 'x'], ['', ''], ['a'.repeat(61), 'b']]) expect(isHeadings(row)).toBe(false)
  })
  test('every column gets a name of its own', () => {
    expect(headingsOf([' id ', '', 'ID', 'a\nb', 'Column 2'], 6)).toEqual(['id', 'Column 2', 'Column 3', 'a b', 'Column 5', 'Column 6'])
    expect(headingsOf(['Column 2', ''], 2)).toEqual(['Column 2', 'Column 2_'])
  })
})

describe('dates as a column writes them', () => {
  test.each([
    [['2020-02-29', '1899-12-31', '2101-01-01'], 'YYYY-MM-DD'],
    [['2020-02-29T10:11:12Z', '2020-03-01 08:00'], 'YYYY-MM-DD'],
    [['20200229', '18991231', '21010101'], 'YYYYMMDD'],
    [['3.4.2020', '25.4.2020'], 'DD.MM.YYYY'],
    [['03/04/2020', '25/04/2020'], 'DD/MM/YYYY'],
    [['03/04/2020', '04/25/2020'], 'MM/DD/YYYY'],
    [['03/04/2020'], 'MM/DD/YYYY'],
    [['03.04.2020'], 'DD.MM.YYYY'],
    [['31.12.99', '01.01.00'], 'DD.MM.YY'],
    [['2020-01-01', '9999-12-31', '0001-01-01', ''], 'YYYY-MM-DD'],
    [['25/04/2020', '04/25/2020'], null],
    [['2023-02-29'], null],
    [['9999-12-31'], null],
    [['20200229', '12345678', '20210101'], null],
    [['20200229'], null],
    [['open', '2020-01-01'], null],
    [[], null],
  ] as Array<[string[], string | null]>)('%j is %s', (values, format) => expect(dateFormatOf(values)).toBe(format as never))

  test('is written back as it was, with its time and without zeros', () => {
    const again = (value: string, format: Parameters<typeof readDate>[1], days = 0) => {
      const read = readDate(value, format)!
      return read.day === null ? null : writeDate(read.day + days, format, read)
    }
    expect(again('3.4.2020', 'DD.MM.YYYY')).toBe('3.4.2020')
    expect(again('28.02.2024', 'DD.MM.YYYY', 1)).toBe('29.02.2024')
    expect(again('2023-02-28T23:59:59+01:00', 'YYYY-MM-DD', 1)).toBe('2023-03-01T23:59:59+01:00')
    expect(again('12/31/99', 'MM/DD/YY', 1)).toBe('01/01/00')
    expect(again('18991231', 'YYYYMMDD', 1)).toBe('19000101')
    // days that mean "none" are no days
    expect(['9999-12-31', '0001-01-01', '0000-00-00', '1900-01-01', '1970-01-01'].map((v) => again(v, 'YYYY-MM-DD'))).toEqual(Array(5).fill(null))
  })
})

describe('numbers as a column writes them', () => {
  const rounded = (values: string[], step: number) => values.map((v) => roundNumber(v, numberFormatOf(values), step))
  test.each([
    [['1234', '1235', '4', '5', '0'], 10, ['1230', '1240', '0', '10', '0']],
    [['1.234,56', '99,99', '-15,00'], 10, ['1.230,00', '100,00', '-20,00']],
    [['1,234.56', '999.99'], 100, ['1,200.00', '1,000.00']],
    [['1,234', '12,500'], 1000, ['1,000', '13,000']],
    [['0.125', '0.500'], 1, ['0.000', '1.000']],
    [['-4', '4'], 10, ['0', '0']],
    [["1'234", '7'], 5, ["1'235", '5']],
    [['999999999999999', 'n/a', ''], 100_000, ['1000000000000000', 'n/a', '']],
  ] as Array<[string[], number, string[]]>)('%j to %s', (values, step, out) => expect(rounded(values, step)).toEqual(out))
})
