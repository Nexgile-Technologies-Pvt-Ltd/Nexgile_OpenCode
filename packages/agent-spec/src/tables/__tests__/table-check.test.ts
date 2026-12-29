/** What `checkTable` says, against a slow way that tries every case: the two have to agree on every table. */
import { describe, expect, test } from 'bun:test'
import type { ObjectData } from '../../schema/data.ts'
import type { Cell, Row, Rule } from '../../schema/rules.ts'
import { pick, randomFrom } from '../../files/__tests__/random.ts'
import { checkCell, checkRule, checkTable, evaluateRule } from '../index.ts'
import { evaluateCondition, type Json, typeOfData } from '../../expr/index.ts'

const run = { id: 'run-1', caseId: 'case-1', startedAt: '2027-01-15T12:00:00Z', timeZone: 'Europe/Berlin' }

// --- Random tables --------------------------------------------------------------------------------------------------------------------

/** The same tables in every run and on every machine. */
function numbersFrom(seed: number) {
  const upTo = randomFrom(seed)
  return { chance: (of: number) => upTo(1_000) < of * 1_000, upTo, one: <T>(all: readonly T[]): T => pick(upTo, all) }
}
type Random = ReturnType<typeof numbersFrom>

/** One kind of input: its cells with the values that they allow, told without the code that is tested. */
interface Kind {
  schema: ObjectData['properties'][string]
  /** Values on both sides of every edge that a cell can have, and one for everything that no cell names. */
  tries: Json[]
  cell(random: Random): { cell: Cell; fits: (value: Json) => boolean }
}

/** For values with an order: every cell is made of `edges`, and `at` gives the value some steps away from one of them. */
function ordered(schema: Kind['schema'], edges: readonly (string | number)[], at: (edge: string | number, step: number) => Json): Kind {
  const tries = edges.flatMap((edge) => [-1, 0, 1].map((step) => at(edge, step)))
  const place = (value: Json) => tries.findIndex((one) => one === value)
  const exactly = (edge: number) => edge * 3 + 1
  return {
    schema,
    tries,
    cell(random) {
      const kind = random.upTo(8)
      const [a, b] = [random.upTo(edges.length), random.upTo(edges.length)].sort((x, y) => x - y) as [number, number]
      if (kind === 0) return { cell: edges[a]!, fits: (value) => place(value) === exactly(a) }
      if (kind === 1) return { cell: [edges[a]!, edges[b]!], fits: (value) => [exactly(a), exactly(b)].includes(place(value)) }
      const [low, high] = [random.one(['more', 'at_least', null] as const), random.one(['less', 'at_most', null] as const)]
      if (low === null && high === null) return { cell: { at_least: edges[a]! }, fits: (value) => place(value) >= exactly(a) }
      return {
        cell: { ...(low && { [low]: edges[a]! }), ...(high && { [high]: edges[b]! }) },
        fits: (value) => (low === null || (low === 'more' ? place(value) > exactly(a) : place(value) >= exactly(a))) && (high === null || (high === 'less' ? place(value) < exactly(b) : place(value) <= exactly(b))),
      }
    },
  }
}

const amount = (edge: string | number, step: number): string => {
  const units = BigInt(Math.round(Number(edge) * 100)) * 10_000n + BigInt(step)
  const digits = (units < 0n ? -units : units).toString().padStart(7, '0')
  return `${units < 0n ? '-' : ''}${digits.slice(0, -6)}.${digits.slice(-6)}`
}
const day = (edge: string | number, step: number): string => new Date(Date.parse(`${edge}T00:00:00Z`) + step * 86_400_000).toISOString().slice(0, 10)
const moment = (edge: string | number, step: number): string => (step === 0 ? String(edge) : `${new Date(Date.parse(String(edge)) + (step < 0 ? -1000 : 0)).toISOString().slice(0, 19)}.${step < 0 ? '999999999' : '000000001'}Z`)

/** Texts that are all there are, or some of many. */
function named(schema: Kind['schema'], texts: readonly string[], others: readonly string[]): Kind {
  return {
    schema,
    tries: [...texts, ...others],
    cell(random) {
      const some = texts.filter(() => random.chance(0.4))
      const all = some.length === 0 ? [random.one(texts)] : some
      const list = all.map((text) => `"${text}"`).join(', ')
      switch (random.upTo(4)) {
        case 0: return { cell: { expr: `\${input.NAME} != "${all[0]}"` }, fits: (value) => value !== all[0] }
        case 1: return { cell: { expr: `not one_of(\${input.NAME}, ${list})` }, fits: (value) => !all.includes(value as string) }
        case 2: return { cell: all[0]!, fits: (value) => value === all[0] }
        default: return { cell: all, fits: (value) => all.includes(value as string) }
      }
    },
  }
}

const KINDS: Kind[] = [
  ordered({ type: 'string', format: 'decimal', currency: 'EUR' }, ['-10.00', '0', '500.00', '1000.00', '5000'], amount),
  ordered({ type: 'integer' }, [-3, 0, 10, 20, 100], (edge, step) => Number(edge) + step),
  ordered({ type: 'string', format: 'date' }, ['2027-01-01', '2027-02-28', '2027-12-31', '2028-02-29'], day),
  ordered({ type: 'string', format: 'date-time' }, ['2027-01-01T00:00:00Z', '2027-06-30T22:00:00Z'], moment),
  named({ type: 'string' }, ['DE', 'AT', 'CH', 'FR'], ['PL']),
  named({ type: 'string', enum: ['new', 'known', 'large'] }, ['new', 'known', 'large'], []),
  { schema: { type: 'boolean' }, tries: [true, false], cell: (random) => { const is = random.chance(0.5); return { cell: is, fits: (value) => value === is } } },
]

interface Made {
  rule: Pick<Rule, 'id' | 'input' | 'output' | 'table'>
  names: string[]
  tries: Json[][]
  /** For each row whether it fits a case, given as the values of the inputs in their order. */
  fits: ((values: readonly Json[]) => boolean)[]
}

function randomTable(random: Random, way: 'one' | 'first'): Made {
  const kinds = Array.from({ length: 1 + random.upTo(4) }, () => random.one(KINDS))
  const names = kinds.map((_, index) => `in${index}`)
  const width = random.one([0.3, 0.6, 0.9])
  const fits: Made['fits'] = []
  const rows = Array.from({ length: 1 + random.upTo(14) }, (_, index): Row => {
    const cells = kinds.map((kind) => (random.chance(width) ? kind.cell(random) : null))
    fits.push((values) => cells.every((one, column) => one === null || one.fits(values[column]!)))
    const when = Object.fromEntries(cells.flatMap((one, column) => (one ? [[names[column]!, typeof one.cell === 'object' && 'expr' in one.cell ? { expr: one.cell.expr.replaceAll('NAME', names[column]!) } : one.cell]] : [])))
    return { id: `row-${index}`, when, then: { out: random.upTo(2) } }
  })
  return {
    rule: {
      id: 'made',
      input: { type: 'object', properties: Object.fromEntries(kinds.map(({ schema }, index) => [names[index]!, schema])), required: names },
      output: { type: 'object', properties: { out: { type: 'integer' } }, required: ['out'] },
      table: { fits: way, rows },
    },
    names,
    tries: kinds.map(({ tries }) => tries),
    fits,
  }
}

function* everyCase(tries: readonly Json[][]): Generator<Json[]> {
  const [first, ...rest] = tries
  if (!first) return yield []
  for (const others of everyCase(rest)) for (const value of first) yield [value, ...others]
}

/** Whether a case is one of those that the check describes, by the evaluation of its conditions. */
function describes(rule: Made['rule'], when: Record<string, Cell>) {
  const types = { input: typeOfData(rule.input) }
  const conditions = Object.entries(when).map(([name, cell]) => {
    const { condition, errors } = checkCell(name, cell, rule.input.properties[name]!, types)
    expect(errors).toEqual([])
    const known = new Map<Json, boolean>()
    return (input: Record<string, Json>) => {
      const value = input[name]!
      if (!known.has(value)) {
        const result = evaluateCondition(condition!, { input })
        known.set(value, result.ok && result.value)
      }
      return known.get(value)!
    }
  })
  return (input: Record<string, Json>) => conditions.every((condition) => condition(input))
}

describe('50 random tables of each kind agree with a try of every case', () => {
  test('exactly one row fits: the same gaps and the same overlaps', () => {
    const random = numbersFrom(1410)
    const seen = { gaps: 0, overlaps: 0, whole: 0, none: 0 }
    for (let table = 0; table < 50; table++) {
      const { rule, names, tries, fits } = randomTable(random, 'one')
      const check = checkRule(rule)
      expect(check.errors).toEqual([])
      const found = checkTable(rule, { most: 5_000 })
      expect([found.isFinished, found.isMore, found.unknown]).toEqual([true, { overlaps: 0, gaps: false }, []])
      const isGap = found.gaps.map(({ when }) => describes(rule, when))
      const pairs = new Set<string>()
      const alive = new Set<string>()
      for (const values of everyCase(tries)) {
        const input = Object.fromEntries(names.map((name, index) => [name, values[index]!]))
        const fitting = fits.flatMap((fit, row) => (fit(values) ? [`row-${row}`] : []))
        fitting.forEach((row, index) => {
          alive.add(row)
          for (const other of fitting.slice(index + 1)) pairs.add(`${row} ${other}`)
        })
        // every case without a row stands in exactly one gap, and no other case in any
        const gaps = isGap.filter((is) => is(input)).length
        if (gaps !== (fitting.length === 0 ? 1 : 0)) throw new Error(`Table ${table}: ${JSON.stringify(input)} fits ${fitting.join() || 'no row'} and stands in ${gaps} gaps.\n${JSON.stringify(rule.table)}\n${JSON.stringify(found.gaps)}`)
      }
      expect(found.overlaps.map(({ rows }) => rows.join(' ')).sort()).toEqual([...pairs].sort())
      expect(found.never.map(({ row }) => row).sort()).toEqual(rule.table!.rows.map(({ id }) => id).filter((id) => !alive.has(id)).sort())
      // the example of each finding does what the finding says, asked of the evaluation that a run uses
      for (const gap of found.gaps) expect(evaluateRule(check.checked!, gap.example, run)).toMatchObject({ ok: false, code: 'no_row' })
      for (const { rows, when, example } of found.overlaps) {
        const result = evaluateRule(check.checked!, example, run)
        expect(result).toMatchObject({ ok: false, code: 'several_rows' })
        for (const row of rows) expect((result as { rows: string[] }).rows).toContain(row)
        expect(describes(rule, when)(example)).toBe(true)
      }
      seen.gaps += found.gaps.length
      seen.overlaps += found.overlaps.length
      if (found.gaps.length === 0) seen.whole++
      if (found.overlaps.length === 0) seen.none++
    }
    // the tables are worth the test: some with gaps, some without, and the same for overlaps
    expect(seen.gaps).toBeGreaterThan(200)
    expect(seen.overlaps).toBeGreaterThan(200)
    expect(seen.whole).toBeGreaterThan(3)
    expect(seen.none).toBeGreaterThan(3)
  })

  test('the first row that fits: the same gaps and the same rows that are never reached', () => {
    const random = numbersFrom(1411)
    let never = 0
    let together = 0
    for (let table = 0; table < 50; table++) {
      const { rule, names, tries, fits } = randomTable(random, 'first')
      const check = checkRule(rule)
      const found = checkTable(rule, { most: 5_000 })
      expect([found.isFinished, found.overlaps]).toEqual([true, []])
      const isGap = found.gaps.map(({ when }) => describes(rule, when))
      const deciding = new Set<number>()
      const cases = [...everyCase(tries)]
      for (const values of cases) {
        const input = Object.fromEntries(names.map((name, index) => [name, values[index]!]))
        const row = fits.findIndex((fit) => fit(values))
        if (row >= 0) deciding.add(row)
        expect(isGap.filter((is) => is(input)).length).toBe(row < 0 ? 1 : 0)
      }
      expect(found.never.map(({ row }) => row)).toEqual(rule.table!.rows.map(({ id }) => id).filter((_, row) => !deciding.has(row)))
      for (const { row, why } of found.never) {
        const at = Number(row.slice(4))
        const fitting = cases.filter((values) => fits[at]!(values))
        expect(fitting.length === 0).toBe(why.kind === 'impossible')
        if (why.kind !== 'above') continue
        // the rows that are named take all its cases, and none of them could be left out
        const by = why.by.map((id) => Number(id.slice(4)))
        expect(by.every((one) => one < at)).toBe(true)
        expect(fitting.every((values) => by.some((one) => fits[one]!(values)))).toBe(true)
        for (const one of by) expect(fitting.every((values) => by.some((other) => other !== one && fits[other]!(values)))).toBe(false)
        if (by.length > 1) together++
      }
      for (const gap of found.gaps) expect(evaluateRule(check.checked!, gap.example, run)).toMatchObject({ ok: false, code: 'no_row' })
      never += found.never.length
    }
    expect(never).toBeGreaterThan(50)
    expect(together).toBeGreaterThan(5)
  })
})

// --- By hand --------------------------------------------------------------------------------------------------------------------------

const euro = { type: 'string', format: 'decimal', currency: 'EUR', minimum: '0' } as const
type Fields = ObjectData['properties']

/** A table whose rows are named a, b, c … */
function table(properties: Readonly<Record<string, unknown>>, rows: readonly Record<string, Cell>[], more: Partial<NonNullable<Rule['table']>> = {}, required = Object.keys(properties)): Made['rule'] {
  return {
    id: 'by-hand',
    input: { type: 'object', properties: properties as Fields, required },
    output: { type: 'object', properties: {} },
    table: { rows: rows.map((when, index) => ({ id: String.fromCharCode(97 + index), when, then: {} })), ...more },
  }
}
const nothing = { overlaps: [], gaps: [], emptyGives: null, never: [], spellings: [], unknown: [], isMore: { overlaps: 0, gaps: false }, isFinished: true }

describe('the edges of a range', () => {
  test('5000 between "from 1000 to less than 5000" and "from 5000" belongs to one row', () => {
    const rule = table({ amount: euro }, [{ amount: { less: '1000' } }, { amount: { at_least: '1000', less: '5000' } }, { amount: { at_least: '5000' } }])
    expect(checkTable(rule)).toEqual(nothing)
    const { checked } = checkRule(rule)
    for (const [amount, row] of [['999.999999', 'a'], ['1000', 'b'], ['4999.999999', 'b'], ['5000', 'c'], ['5000.00', 'c']]) expect(evaluateRule(checked!, { amount: amount! }, run)).toMatchObject({ ok: true, row })
  })

  test('each pair of ends: only the ones that meet without a common case are right', () => {
    const pairs = [
      [{ less: '5000' }, { at_least: '5000' }, null],
      [{ at_most: '5000' }, { more: '5000' }, null],
      [{ at_most: '5000' }, { at_least: '5000' }, 'overlap'],
      [{ less: '5000' }, { more: '5000' }, 'gap'],
    ] as const
    for (const [low, high, wrong] of pairs) {
      const { overlaps, gaps } = checkTable(table({ amount: euro }, [{ amount: low }, { amount: high }]))
      expect(overlaps.map(({ rows, when, example }) => [rows, when, example])).toEqual(wrong === 'overlap' ? [[['a', 'b'], { amount: '5000.00' }, { amount: '5000.00' }]] : [])
      expect(gaps).toEqual(wrong === 'gap' ? [{ when: { amount: '5000.00' }, example: { amount: '5000.00' } }] : [])
    }
  })

  test('the same for whole numbers, days and moments: the next value is a whole number, a day, a billionth of a second away', () => {
    const wholes = checkTable(table({ count: { type: 'integer', minimum: 0 } }, [{ count: { at_most: 4 } }, { count: { at_least: 5, at_most: 9 } }, { count: { at_least: 11 } }]))
    expect(wholes.gaps).toEqual([{ when: { count: 10 }, example: { count: 10 } }])
    const days = checkTable(table({ day: { type: 'string', format: 'date' } }, [{ day: { at_most: '2028-02-28' } }, { day: { at_least: '2028-03-01' } }]))
    expect(days.gaps).toEqual([{ when: { day: '2028-02-29' }, example: { day: '2028-02-29' } }])
    // in 2027 the day after 28 February is 1 March
    expect(checkTable(table({ day: { type: 'string', format: 'date' } }, [{ day: { at_most: '2027-02-28' } }, { day: { at_least: '2027-03-01' } }]))).toEqual(nothing)
    const at = { type: 'string', format: 'date-time' } as const
    // the same moment, once with the zone of Berlin and once with that of London
    expect(checkTable(table({ at }, [{ at: { less: '2027-07-01T00:00:00+02:00' } }, { at: { at_least: '2027-06-30T22:00:00Z' } }]))).toEqual(nothing)
    expect(checkTable(table({ at }, [{ at: { at_most: '2027-06-30T21:59:59Z' } }, { at: { at_least: '2027-06-30T22:00:00Z' } }])).gaps).toEqual([
      { when: { at: { more: '2027-06-30T21:59:59Z', less: '2027-06-30T22:00:00Z' } }, example: { at: '2027-06-30T21:59:59.001Z' } },
    ])
  })

  test('an end with cents leaves the tenths of a cent to nobody, and the finding says between what', () => {
    expect(checkTable(table({ amount: euro }, [{ amount: { at_most: '4999.99' } }, { amount: { at_least: '5000' } }])).gaps).toEqual([
      { when: { amount: { more: '4999.99', less: '5000.00' } }, example: { amount: '4999.991' } },
    ])
  })

  test('what the shape of the input does not allow is no gap, and a row for it can never fit', () => {
    const percent = { type: 'integer', minimum: 0, maximum: 100 } as const
    expect(checkTable(table({ percent }, [{ percent: { less: 50 } }, { percent: { at_least: 50 } }]))).toEqual(nothing)
    expect(checkTable(table({ percent }, [{}, { percent: { more: 100 } }])).never).toEqual([{ row: 'b', why: { kind: 'impossible', field: 'percent' } }])
    expect(checkTable(table({ amount: euro }, [{}, { amount: { less: '0' } }])).never).toHaveLength(1)
    expect(checkTable(table({ amount: euro }, [{}, { amount: { more: '10', less: '10' } }])).never).toHaveLength(1)
    expect(checkTable(table({ code: { type: 'string', maxLength: 2 } }, [{}, { code: 'DEU' }])).never).toHaveLength(1)
    // a number between two whole numbers is no edge of its own
    expect(checkTable(table({ count: { type: 'integer' } }, [{ count: { expr: '${input.count} < 2.5' } }, { count: { at_least: 3 } }]))).toEqual(nothing)
  })
})

describe('what a gap says', () => {
  test('the largest group of cases, without the inputs that do not matter', () => {
    const { gaps } = checkTable(table({ country: { type: 'string' }, amount: euro, isNew: { type: 'boolean' } }, [
      { country: 'DE' },
      { country: ['AT', 'CH'], amount: { less: '100' } },
      { country: { expr: 'not one_of(${input.country}, "DE", "AT", "CH")' }, isNew: true },
    ]))
    expect(gaps).toHaveLength(2)
    expect(gaps).toContainEqual({ when: { country: { expr: "not one_of(${input.country}, 'DE', 'AT', 'CH')" }, isNew: false }, example: { country: 'something else', amount: '100.00', isNew: false } })
    expect(gaps).toContainEqual({ when: { country: ['AT', 'CH'], amount: { at_least: '100.00' } }, example: { country: 'AT', amount: '100.00', isNew: true } })
  })

  test('a row made of each gap closes the table, and nothing overlaps then', () => {
    const properties = { country: { type: 'string' }, amount: euro, group: { type: 'string', enum: ['A', 'B', 'C'] } } as const
    const rows: Record<string, Cell>[] = [{ country: 'DE', group: ['A', 'B'] }, { amount: { more: '200', at_most: '300' }, group: 'C' }, { country: 'FR', amount: { expr: '${input.amount} != 7' } }]
    const before = checkTable(table(properties, rows))
    expect(before.gaps.length).toBeGreaterThan(2)
    const after = checkTable(table(properties, [...rows, ...before.gaps.map(({ when }) => when)]))
    expect(after.gaps).toEqual([])
    expect(after.overlaps.map(({ rows: both }) => both)).toEqual(before.overlaps.map(({ rows: both }) => both))
  })

  test('nothing when the table says what happens in all other cases', () => {
    const rows = [{ country: 'DE' }]
    expect(checkTable(table({ country: { type: 'string' } }, rows)).gaps).toHaveLength(1)
    expect(checkTable(table({ country: { type: 'string' } }, rows, { otherwise: {} })).gaps).toEqual([])
  })

  test('more gaps and overlaps than the list holds are counted', () => {
    const rows = Array.from({ length: 30 }, (_, index) => ({ count: index * 2 }))
    const some = checkTable(table({ count: { type: 'integer' } }, rows))
    expect([some.gaps.length, some.isMore, some.isFinished]).toEqual([20, { overlaps: 0, gaps: true }, true])
    // below, above and the 29 between them
    expect(checkTable(table({ count: { type: 'integer' } }, rows), { most: 100 }).gaps).toHaveLength(31)
    const same = checkTable(table({ count: { type: 'integer' } }, Array.from({ length: 10 }, () => ({}))))
    expect([same.overlaps.length, same.isMore.overlaps]).toEqual([20, 25])
  })
})

describe('inputs of every kind', () => {
  test('a choice is covered by its values, and a free text never is without "every other"', () => {
    const rows = [{ status: 'open' }, { status: ['paid', 'refunded'] }]
    expect(checkTable(table({ status: { type: 'string', enum: ['open', 'paid', 'refunded'] } }, rows))).toEqual(nothing)
    expect(checkTable(table({ status: { type: 'string', enum: ['open', 'paid', 'refunded', 'lost'] } }, rows)).gaps).toEqual([{ when: { status: 'lost' }, example: { status: 'lost' } }])
    const { gaps } = checkTable(table({ status: { type: 'string' } }, rows))
    expect(gaps).toEqual([{ when: { status: { expr: "not one_of(${input.status}, 'open', 'paid', 'refunded')" } }, example: { status: 'something else' } }])
  })

  test('a text with two letters gets an example with two letters, and an address one that is an address', () => {
    expect(checkTable(table({ country: { type: 'string', minLength: 2, maxLength: 2 } }, [{ country: ['ZZ', 'DE'] }])).gaps[0]!.example).toEqual({ country: 'ZY' })
    expect(checkTable(table({ mail: { type: 'string', format: 'email' } }, [{ mail: 'a@b.test' }])).gaps[0]!.example).toEqual({ mail: 'somebody@other.test' })
    // with one letter there are only 26, and all of them are named
    const letters = [...'ABCDEFGHIJKLMNOPQRSTUVWXYZ']
    expect(checkTable(table({ letter: { type: 'string', minLength: 1, maxLength: 1 } }, [{ letter: letters.slice(1) }])).gaps[0]!.example).toEqual({ letter: 'A' })
  })

  test('a whole number and an amount with choices: a range picks some of them', () => {
    const size = { type: 'integer', enum: [40, 10, 20] } as const
    expect(checkTable(table({ size }, [{ size: { less: 15 } }, { size: { at_least: 20 } }]))).toEqual(nothing)
    expect(checkTable(table({ size }, [{ size: { less: 15 } }, { size: { more: 20 } }])).gaps).toEqual([{ when: { size: 20 }, example: { size: 20 } }])
    const rate = { type: 'string', format: 'decimal', enum: ['0.07', '0.19'] } as const
    expect(checkTable(table({ rate }, [{ rate: { at_most: '0.07' } }, { rate: '0.19' }]))).toEqual(nothing)
  })

  test('the same letter in two ways of writing it is the same value, as in a run', () => {
    const { overlaps } = checkTable(table({ city: { type: 'string' } }, [{ city: 'Zu\u0308rich' }, { city: 'Z\u00fcrich' }, { city: { expr: '${input.city} != "Z\u00fcrich"' } }]))
    expect(overlaps.map(({ rows }) => rows)).toEqual([['a', 'b']])
  })

  test('a value that may be missing is a case of its own when a row asks about it', () => {
    const properties = { note: { type: 'string', enum: ['a', 'b'] }, isNew: { type: 'boolean' } } as const
    const rows: Record<string, Cell>[] = [{ note: { expr: 'is_missing(${input.note})' }, isNew: true }, { note: { expr: 'not is_missing(${input.note}) and ${input.note} == "a"' } }, { note: { expr: 'not is_missing(${input.note}) and ${input.note} != "a"' } }]
    expect(checkTable(table(properties, rows, {}, ['isNew'])).gaps).toEqual([{ when: { note: { expr: 'is_missing(${input.note})' }, isNew: false }, example: { isNew: false } }])
    // nobody asks whether it is there: that it may be missing is said by the check of the cell
    expect(checkTable(table(properties, [{ note: 'a' }, { note: 'b' }], {}, ['isNew']))).toEqual(nothing)
    expect(checkRule(table(properties, [{ note: 'a' }, { note: 'b' }], {}, ['isNew'])).warnings.map(({ code }) => code)).toEqual(['may_be_missing', 'may_be_missing'])
  })

  test('a field inside a group of fields', () => {
    const properties = { customer: { type: 'object', properties: { group: { type: 'string', enum: ['A', 'B'] }, limit: euro }, required: ['group', 'limit'] } } as const
    const { gaps } = checkTable(table(properties, [{ customer: { expr: '${input.customer.group} == "A"' } }, { customer: { expr: '${input.customer.group} == "B" and ${input.customer.limit} >= 100' } }]))
    expect(gaps).toEqual([{ when: { customer: { expr: "${input.customer.group} == 'B' and ${input.customer.limit} < 100.00" } }, example: { customer: { group: 'B', limit: '99.00' } } }])
  })

  test('an expression that only compares is as good as a cell, on either side of the sign and with a word before it', () => {
    const rows: Record<string, Cell>[] = [{ amount: { expr: '500 > ${input.amount}' } }, { amount: { expr: 'decimal(${input.amount}) >= 500 and (${input.amount} < 600 or ${input.amount} == 700)' } }, { amount: { expr: 'not (${input.amount} < 600) and ${input.amount} != 700.00' } }]
    expect(checkTable(table({ amount: euro }, rows))).toEqual(nothing)
    // an expression may ask about another input than the one in whose column it stands
    expect(checkTable(table({ a: { type: 'boolean' }, b: { type: 'boolean' } }, [{ a: { expr: '${input.b}' } }, { a: { expr: 'not ${input.b}' } }]))).toEqual(nothing)
  })
})

describe('what the check cannot know', () => {
  test('a condition that calculates may fit: its row is named, and its cases are no gap', () => {
    const properties = { amount: euro, day: { type: 'string', format: 'date' }, country: { type: 'string', enum: ['DE', 'AT'] } } as const
    const rows: Record<string, Cell>[] = [
      { country: 'DE', day: { expr: 'days_between(${input.day}, today()) > 30' } },
      { country: 'DE', amount: { more: '100' } },
    ]
    const found = checkTable(table(properties, rows))
    expect(found).toEqual({ ...nothing, unknown: [{ row: 'a', field: 'day' }], gaps: [{ when: { country: 'AT' }, example: { country: 'AT', amount: '100.00', day: '2027-01-15' } }] })
    // it hides no row below it, and a row above can hide it
    expect(checkTable(table(properties, rows, { fits: 'first' })).never).toEqual([])
    expect(checkTable(table(properties, [{}, ...rows], { fits: 'first' })).never.map(({ row, why }) => [row, why])).toEqual([['b', { kind: 'above', by: ['a'] }], ['c', { kind: 'above', by: ['a'] }]])
  })

  test('a cell with a mistake is treated the same, so that the rest of the table can be judged while somebody types', () => {
    const { unknown, gaps } = checkTable(table({ amount: euro, isNew: { type: 'boolean' } }, [{ amount: { less: '1.000,00' }, isNew: true }]))
    expect(unknown).toEqual([{ row: 'a', field: 'amount' }])
    expect(gaps.map(({ when }) => when)).toEqual([{ isNew: false }])
  })

  test('a table that is too tangled ends with a word about it, and what it found is right', () => {
    const properties = Object.fromEntries(Array.from({ length: 40 }, (_, index) => [`c${index}`, { type: 'boolean' as const }]))
    const random = randomFrom(5)
    const rows = Array.from({ length: 1_000 }, (): Record<string, Cell> => Object.fromEntries(Array.from({ length: 5 }, () => [`c${random(40)}`, random(2) === 0])))
    const { isFinished, never } = checkTable(table(properties, rows, { fits: 'first' }), { work: 200_000 })
    expect(isFinished).toBe(false)
    expect(never.every(({ why }) => why.kind === 'above')).toBe(true)
  })
})

describe('rows that are never reached', () => {
  test('one row above that takes everything, two that do it together, and many', () => {
    const amount = euro
    const first = (rows: readonly Record<string, Cell>[]) => checkTable(table({ amount, country: { type: 'string' } }, rows, { fits: 'first', otherwise: {} })).never
    expect(first([{ amount: { less: '100' } }, { amount: { less: '50' }, country: 'DE' }])).toEqual([{ row: 'b', why: { kind: 'above', by: ['a'] } }])
    expect(first([{ amount: { less: '100' } }, { amount: { at_least: '100', less: '200' } }, { country: 'DE' }, { amount: { more: '50', less: '150' } }])).toEqual([{ row: 'd', why: { kind: 'above', by: ['a', 'b'] } }])
    const steps = Array.from({ length: 60 }, (_, index) => ({ amount: { at_least: `${index * 10}`, less: `${index * 10 + 10}` } }))
    expect(first([...steps, { amount: { at_least: '5', less: '595' } }])).toHaveLength(1)
    expect((first([...steps, { amount: { at_least: '5', less: '595' } }])[0]!.why as { by: string[] }).by).toEqual([])
  })

  test('where one row has to fit, the same row is an overlap and not one that is never reached', () => {
    const { never, overlaps } = checkTable(table({ amount: euro }, [{}, { amount: { less: '50' } }]))
    expect(never).toEqual([])
    expect(overlaps.map(({ rows, isSame, when }) => [rows, isSame, when])).toEqual([[['a', 'b'], true, { amount: { less: '50.00' } }]])
  })
})

describe('texts that may mean the same', () => {
  const spellings = (cells: readonly Cell[], schema: Fields[string] = { type: 'string' }) => checkTable(table({ country: schema }, cells.map((country) => ({ country })), { otherwise: {} })).spellings
  test('a country spelled in two ways, by its letters or in another language', () => {
    expect(spellings(['Österreich', 'Oesterreich', 'DE'])).toEqual([{ field: 'country', values: ['Österreich', 'Oesterreich'], why: 'written' }])
    expect(spellings(['Osterreich', 'Österreich', 'OESTERREICH'])[0]!.values).toHaveLength(3)
    expect(spellings(['Germany', 'France', 'Deutschland'])).toEqual([{ field: 'country', values: ['Germany', 'Deutschland'], why: 'country' }])
    expect(spellings(['DE', 'AT', 'Germany'])).toEqual([{ field: 'country', values: ['DE', 'Germany'], why: 'country' }])
    expect(spellings([['USA', 'CH'], 'United States'])).toEqual([{ field: 'country', values: ['USA', 'United States'], why: 'country' }])
    // UK is no code of ISO 3166, and everybody writes it
    expect(spellings(['UK', 'FR', 'Royaume-Uni', 'France'])).toEqual([{ field: 'country', values: ['UK', 'Royaume-Uni'], why: 'country' }, { field: 'country', values: ['FR', 'France'], why: 'country' }])
  })
  test('not when a row names both, when they are choices, and not for numbers that only look alike', () => {
    expect(spellings([['DE', 'Germany'], 'AT'])).toEqual([])
    expect(spellings(['DE', 'Germany'], { type: 'string', enum: ['DE', 'Germany'] })).toEqual([])
    expect(spellings(['1.5', '15', '1-5', 'DE', 'AT', 'IT', 'IS'])).toEqual([])
    expect(spellings(['new customer', 'New  Customer'])).toEqual([{ field: 'country', values: ['new customer', 'New  Customer'], why: 'written' }])
  })
})

test('500 rows with 8 inputs are checked in less than half a second, whatever stands in them', () => {
  const money = (value: number) => `${value}.00`
  const properties: Fields = { price: euro, weight: euro, count: { type: 'integer' }, day: { type: 'string', format: 'date' }, country: { type: 'string' }, group: { type: 'string', enum: ['A', 'B', 'C', 'D', 'E'] }, isNew: { type: 'boolean' }, channel: { type: 'string' } }
  const random = randomFrom(500)
  const cells: Record<string, () => Cell> = {
    price: () => ({ at_least: money(random(10_000)), less: money(10_000 + random(10_000)) }),
    weight: () => ({ more: money(random(500)) }),
    count: () => ({ at_least: random(100), at_most: 100 + random(50) }),
    day: () => ({ at_least: `202${random(10)}-0${1 + random(9)}-1${random(9)}` }),
    country: () => ['DE', 'AT', 'CH', 'FR', 'IT'].filter((_, index) => index === random(5) || random(2) === 0).concat('PL'),
    group: () => ['A', 'B', 'C', 'D', 'E'][random(5)]!,
    isNew: () => random(2) === 0,
    channel: () => `channel ${random(20)}`,
  }
  for (const share of [10, 6, 3]) {
    const rows = Array.from({ length: 500 }, () => Object.fromEntries(Object.keys(properties).filter(() => random(10) < share).map((name) => [name, cells[name]!()])))
    for (const fits of ['one', 'first'] as const) {
      const rule = table(properties, [], { fits, rows: rows.map((when, index) => ({ id: `r-${index}`, when, then: {} })) })
      // the fastest of three, because other tests run on the same machine
      const times = [1, 2, 3].map(() => {
        const start = performance.now()
        expect(checkTable(rule).isFinished).toBe(true)
        return performance.now() - start
      })
      expect(Math.min(...times)).toBeLessThan(500)
    }
  }
})
