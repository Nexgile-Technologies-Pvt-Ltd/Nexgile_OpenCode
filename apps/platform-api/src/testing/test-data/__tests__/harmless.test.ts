/** Real rows made harmless (OLD-8): nothing gets through, what belongs together still fits, and the checks say what is left. */
import { beforeAll, describe, expect, test } from 'bun:test'
import type { TestDataColumnRule, TestDataTableDecisions, TestDataTableFacts } from '@nexgile/platform-client/schemas/specs-test-data'
import { dayOfIso } from '@nexgile/shared/test-data'
import { factsOf, type TableRows } from '../columns.ts'
import { decisionProblems, makeHarmless, type HarmlessResult } from '../harmless.ts'

const times = <T>(n: number, make: (i: number) => T): T[] => Array.from({ length: n }, (_, i) => make(i))
const FIRST = ['Anna', 'Bernd', 'Clara', 'Dieter', 'Eva', 'Frank', 'Gisela', 'Heinz', 'Ida', 'Jens']
const LAST = ['Schmidt', 'Maier', 'Vogel', 'Krause', 'Lehmann', 'Huber', 'Wolf']
const iso = (year: number, i: number) => `${year}-${String((i % 12) + 1).padStart(2, '0')}-${String((i % 28) + 1).padStart(2, '0')}`

const N = 200
/** Twelve columns of people, their policies and the payments of these. */
const upload = (): TableRows[] => [
  {
    name: 'customers',
    columns: ['customer_id', 'first name', 'surname', 'e-mail', 'phone', 'date of birth', 'street', 'iban', 'card number', 'tax id', 'remark', 'gender'],
    rows: times(N, (i) => [
      `C-${String(i + 1).padStart(3, '0')}`,
      FIRST[i % 10]!,
      LAST[i % 7]!,
      `${FIRST[i % 10]}.${LAST[i % 7]}${i}@web.example.org`,
      `+49 171 ${2_000_000 + i * 7919}`,
      iso(1930 + (i % 70), i),
      `Lange Straße ${i + 1}`,
      'DE89 3704 0044 0532 0130 00',
      i % 2 ? '4111 1111 1111 1111' : '5500 0000 0000 0004',
      `856-45-${String(1000 + i)}`,
      i % 3 ? `Spoke to ${FIRST[i % 10]} ${LAST[i % 7]} on the phone, call ${i}` : '',
      i % 2 ? 'f' : 'm',
    ]),
  },
  { name: 'policies', columns: ['policy', 'customer', 'signed on', 'unpaid since', 'premium'], rows: times(N * 2, (i) => [`P-${String(i + 1).padStart(4, '0')}`, `C-${String((i % N) + 1).padStart(3, '0')}`, iso(2010 + (i % 10), i), i % 4 ? iso(2026, i + 3) : '9999-12-31', `${100 + i}.50`]) },
  { name: 'payments', columns: ['payment', 'policy', 'paid on', 'amount'], rows: times(N * 4, (i) => [String(i + 1), `P-${String((i % (N * 2)) + 1).padStart(4, '0')}`, iso(2025, i), `${50 + i}.25`]) },
]
const decide = (facts: TestDataTableFacts[], over: Record<string, TestDataColumnRule | { rule: TestDataColumnRule; step: 10 | 'month' | 'year' }> = {}): TestDataTableDecisions[] =>
  facts.map((t) => ({
    person: t.person,
    columns: t.columns.map((c) => {
      const said = over[c.name]
      return { rule: typeof said === 'object' ? said.rule : (said ?? c.proposal), step: typeof said === 'object' ? said.step : null, known: c.known }
    }),
  }))
const run = (tables: TableRows[], over: Parameters<typeof decide>[1] = {}): HarmlessResult & { facts: TestDataTableFacts[] } => {
  const facts = factsOf(tables)
  const decisions = decide(facts, over)
  expect(decisionProblems(facts, decisions)).toEqual([])
  return { ...makeHarmless(tables, facts, decisions), facts }
}
const days = (a: string, b: string) => dayOfIso(b)! - dayOfIso(a)!

describe('as it is proposed', () => {
  const before = upload()
  const after = upload()
  let result: ReturnType<typeof run>
  beforeAll(() => {
    result = run(after)
  })

  test('what is proposed for each column', () => {
    expect(result.facts.map((t) => t.columns.map((c) => c.proposal))).toEqual([
      ['replace', 'replace', 'replace', 'replace', 'replace', 'shift', 'replace', 'replace', 'replace', 'replace', 'remove', 'keep'],
      ['replace', 'replace', 'shift', 'shift', 'keep'],
      ['replace', 'replace', 'shift', 'keep'],
    ])
    expect(result.facts.map((t) => t.person)).toEqual([0, 1, 1])
    expect(result.isHarmless).toBe(true)
  })

  test('no value of the twelve columns gets through, in no cell of no table', () => {
    const replaced = result.facts.flatMap((t, i) => t.columns.flatMap((c, j) => (['replace', 'remove'].includes(c.proposal) ? [{ i, j }] : [])))
    expect(replaced).toHaveLength(14)
    const originals = new Set(replaced.flatMap(({ i, j }) => before[i]!.rows.map((r) => r[j]!.trim().toLowerCase())).filter((v) => v !== ''))
    const through = after.flatMap((t) => t.rows.flat()).filter((cell) => originals.has(cell.trim().toLowerCase()))
    expect(through).toEqual([])
    // nor inside a longer one
    const all = after.map((t) => t.rows.map((r) => r.join('\n')).join('\n')).join('\n').toLowerCase()
    // (shorter ones are not looked for: the digits of a stand-in are drawn by chance, and four of them can be the same)
    expect([...originals].filter((value) => value.length >= 6 && all.includes(value))).toEqual([])
    for (const word of ['@web.example.org', 'schmidt', 'lange straße', '3704 0044', '4111 1111', '+49 171', 'spoke']) expect(all).not.toContain(word)
  })

  test('all rows still fit: each policy has its customer, each payment its policy, and as many as before', () => {
    const [customers, policies, payments] = after
    for (const [child, column, parent] of [[policies!, 1, customers!], [payments!, 1, policies!]] as const) {
      const ids = new Map(parent.rows.map((r, i) => [r[0]!, i]))
      expect(ids.size).toBe(parent.rows.length)
      const old = new Map((parent === customers ? before[0] : before[1])!.rows.map((r, i) => [r[0]!, i]))
      const was = child === policies ? before[1]! : before[2]!
      expect(child.rows.map((r) => ids.get(r[column]!))).toEqual(was.rows.map((r) => old.get(r[column]!)))
    }
  })

  test('the dates of one person move by the same number of days, in all three tables, and "no end" stays', () => {
    const moved = new Map<string, Set<number>>()
    const add = (who: string, from: string, to: string) => (from === '9999-12-31' ? expect(to).toBe(from) : moved.set(who, (moved.get(who) ?? new Set()).add(days(from, to))))
    before[0]!.rows.forEach((r, i) => add(r[0]!, r[5]!, after[0]!.rows[i]![5]!))
    before[1]!.rows.forEach((r, i) => [2, 3].forEach((c) => add(r[1]!, r[c]!, after[1]!.rows[i]![c]!)))
    const customerOf = new Map(before[1]!.rows.map((r) => [r[0]!, r[1]!]))
    before[2]!.rows.forEach((r, i) => add(customerOf.get(r[1]!)!, r[2]!, after[2]!.rows[i]![2]!))
    expect(moved.size).toBe(N)
    expect([...moved.values()].every((d) => d.size === 1)).toBe(true)
    const all = [...moved.values()].map((d) => [...d][0]!)
    expect(all.every((d) => Math.abs(d) >= 30 && Math.abs(d) <= 365)).toBe(true)
    expect(new Set(all).size).toBeGreaterThan(50)
  })

  test('what stays, stays; an empty field is empty', () => {
    expect(after[0]!.rows.map((r) => r[11])).toEqual(before[0]!.rows.map((r) => r[11]))
    expect(after[2]!.rows.map((r) => r[3])).toEqual(before[2]!.rows.map((r) => r[3]))
    expect(after[0]!.rows.every((r) => r[10] === '')).toBe(true)
  })

  test('done twice, it gives other stand-ins: nothing is worked out from the values', () => {
    const again = upload()
    run(again)
    expect(again[0]!.rows.map((r) => r[3])).not.toEqual(after[0]!.rows.map((r) => r[3]))
  })
})

describe('the checks', () => {
  test('personal data in a column that was kept or mixed up stops it', () => {
    for (const rule of ['keep', 'mix'] as const) {
      const { checks, isHarmless } = run(upload(), { 'e-mail': rule, surname: rule })
      expect(isHarmless).toBe(false)
      expect(checks.found.map((f) => [f.table, f.column, f.kind])).toEqual([[0, 2, 'person_name'], [0, 3, 'email']])
    }
  })

  test('a mail address in a text that a person keeps', () => {
    const tables: TableRows[] = [{ name: 't', columns: ['nr', 'remark'], rows: times(30, (i) => [`K-${i + 100}`, i === 7 ? 'please write to anna@firma-schmidt.de about it' : `called us about the contract, for the ${i}th time`]) }]
    const { checks } = run(tables, { remark: 'keep' })
    expect(checks.found).toEqual([{ table: 0, column: 1, kind: 'email', count: 1 }])
  })

  test('a value of a replaced column inside a text that stays, by its place and never by its value', () => {
    const tables: TableRows[] = [
      { name: 'people', columns: ['id', 'name', 'remark', 'state'], rows: times(40, (i) => [`K-${1000 + i}`, `${FIRST[i % 10]} ${LAST[i % 7]}`, i === 3 ? 'See also (K-1017), and Anna Schmidt.' : `a remark without a name, number ${i}`, 'open']) },
    ]
    const { checks, isHarmless } = run(tables, { remark: 'keep' })
    expect(isHarmless).toBe(false)
    expect(checks.originals.map(({ column, from, count }) => [column, from.column, count])).toEqual([[2, 0, 1]])
    expect(JSON.stringify(checks)).not.toMatch(/K-1017|Anna/)
  })

  test('small groups: fewer than five people, not fewer than five rows', () => {
    const rows = [
      ...times(6, (i) => [`K-${100 + i}`, 'nurse', '80331']),
      // six rows of one doctor are one person
      ...times(6, () => ['K-200', 'doctor', '80331']),
      ...times(4, (i) => [`K-${300 + i}`, 'baker', '80331']),
    ]
    const tables = (): TableRows[] => [{ name: 'visits', columns: ['patient id', 'job', 'postcode'], rows: rows.map((r) => [...r]) }]
    const { checks, isHarmless } = run(tables(), { job: 'keep', postcode: 'keep' })
    expect(isHarmless).toBe(true)
    expect(checks.groups).toEqual([{ table: 0, columns: [1, 2], counts: 'people', groups: 2, size: 5, listed: [{ values: ['doctor', '80331'], count: 1 }, { values: ['baker', '80331'], count: 4 }] }])
    expect(run(tables(), { job: 'replace', postcode: 'keep' }).checks.groups).toEqual([])
  })
})

describe('the other rules', () => {
  test('mixed up: the same values, in other rows; a column with one value stays as it is', () => {
    const tables: TableRows[] = [{ name: 't', columns: ['nr', 'pieces', 'currency', 'paid on'], rows: times(100, (i) => [`K-${i + 100}`, i % 9 ? String(i) : '', 'EUR', iso(2020, i)]) }]
    const before = structuredClone(tables[0]!.rows)
    run(tables, { pieces: 'mix', currency: 'mix', 'paid on': 'mix' })
    const of = (rows: string[][], c: number) => rows.map((r) => r[c]!)
    for (const c of [1, 2, 3]) expect(of(tables[0]!.rows, c).toSorted()).toEqual(of(before, c).toSorted())
    expect(of(tables[0]!.rows, 1)).not.toEqual(of(before, 1))
    expect(of(tables[0]!.rows, 1).map((v) => v === '')).toEqual(of(before, 1).map((v) => v === ''))
    expect(of(tables[0]!.rows, 2)).toEqual(of(before, 2))
  })

  test('rounded: numbers to a step, dates to a month or a year, before 1900 and after 2100 too', () => {
    const rows = [['7', '1894-05-17'], ['15', '2104-02-29'], ['', ''], ['-3', '9999-12-31'], ['1004', '2024-12-31']]
    const tables = (): TableRows[] => [{ name: 't', columns: ['pieces', 'made on'], rows: rows.map((r) => [...r]) }]
    const month = tables()
    run(month, { pieces: { rule: 'round', step: 10 }, 'made on': { rule: 'round', step: 'month' } })
    expect(month[0]!.rows).toEqual([['10', '1894-05-01'], ['20', '2104-02-01'], ['', ''], ['0', '9999-12-31'], ['1000', '2024-12-01']])
    const year = tables()
    run(year, { 'made on': { rule: 'round', step: 'year' } })
    expect(year[0]!.rows.map((r) => r[1])).toEqual(['1894-01-01', '2104-01-01', '', '9999-12-31', '2024-01-01'])
  })

  test('without a person all dates move by the same number of days, over leap days and the ends of centuries', () => {
    const dates = ['1896-02-29', '1899-12-31', '1900-03-01', '2000-02-29', '2024-02-29', '2099-12-31', '2101-01-01']
    const tables: TableRows[] = [{ name: 't', columns: ['pieces', 'made on'], rows: dates.map((d, i) => [String(i * 3), d]) }]
    const { facts } = run(tables)
    expect(facts[0]!.person).toBeNull()
    expect(new Set(tables[0]!.rows.map((r, i) => days(dates[i]!, r[1]!))).size).toBe(1)
  })
})

describe('decisions that do not fit', () => {
  const facts = factsOf(upload())
  const change = (table: number, column: number, to: Partial<TestDataTableDecisions['columns'][number]>) => {
    const decisions = decide(facts)
    Object.assign(decisions[table]!.columns[column]!, to)
    return decisionProblems(facts, decisions).map((p) => `${p.table}.${p.column} ${p.why}`)
  }
  test('are named by their place', () => {
    expect(change(0, 0, {})).toEqual([])
    // a link and its table are treated the same way
    expect(change(1, 1, { rule: 'keep' })).toEqual(['1.1 linked'])
    expect(change(0, 0, { rule: 'remove' })).toEqual(['1.1 linked'])
    expect(change(0, 0, { rule: 'mix' })).toEqual(['1.1 linked'])
    expect(change(1, 1, { rule: 'remove' })).toEqual([])
    // no dates in a column of names, no month for a number, no rounding without a step
    expect(change(0, 1, { rule: 'shift' })).toEqual(['0.1 rule'])
    expect(change(1, 4, { rule: 'round', step: 'month' })).toEqual(['1.4 step'])
    expect(change(1, 4, { rule: 'round', step: null })).toEqual(['1.4 step'])
    expect(change(1, 4, { rule: 'keep', step: 10 })).toEqual(['1.4 step'])
    expect(decisionProblems(facts, decide(facts).slice(1)).map((p) => p.why)).toEqual(['columns'])
    const nobody = decide(facts)
    nobody[0]!.person = 99
    expect(decisionProblems(facts, nobody)).toEqual([{ table: 0, column: null, why: 'person' }])
  })
})
