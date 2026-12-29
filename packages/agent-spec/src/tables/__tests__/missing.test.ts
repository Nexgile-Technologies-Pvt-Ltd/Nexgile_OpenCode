/**
 * Decision tables over fields that may be empty and over groups of fields: what the check names, against the evaluation of the table for every
 * case. To try other tables than the usual ones: `MISSING=1000-3000 bun test src/tables/__tests__/missing.test.ts`.
 */
import { describe, expect, test } from 'bun:test'
import type { DataSchema, ObjectData } from '../../schema/data.ts'
import type { Cell, Row, Rule } from '../../schema/rules.ts'
import { checkData } from '../../schema/data-check.ts'
import type { Json } from '../../expr/index.ts'
import { pick, randomFrom } from '../../files/__tests__/random.ts'
import { type CheckedRule, checkRule, checkTable, evaluateRule, type TableCheck } from '../index.ts'

const run = { id: 'run-1', caseId: 'case-1', startedAt: '2027-01-15T12:00:00Z', timeZone: 'Europe/Berlin' }
type Upto = ReturnType<typeof randomFrom>
type Made = Pick<Rule, 'id' | 'input' | 'output' | 'table'>

const ruleOf = (input: ObjectData, rows: Row[], fits: 'one' | 'first' = 'one'): Made => ({ id: 'made', input, output: { type: 'object', properties: { out: { type: 'integer' } }, required: ['out'] }, table: { fits, rows } })
const rowsOf = (...all: Record<string, Cell>[]): Row[] => all.map((when, index) => ({ id: `row-${index}`, when, then: { out: index } }))
const checkedOf = (rule: Made): CheckedRule => {
  const { checked, errors } = checkRule(rule)
  expect(errors).toEqual([])
  return checked!
}
/** What the table says about a case: the row, or the rows, or that it fails. */
const said = (rule: CheckedRule, input: Json): string => {
  const result = evaluateRule(rule, input, run)
  return result.ok ? result.row! : result.code === 'several_rows' ? `several: ${result.rows!.join(' ')}` : result.code
}
const withGaps = (rule: Made, { gaps }: TableCheck): Made => ({ ...rule, table: { ...rule.table!, rows: [...rule.table!.rows, ...gaps.map(({ when }, index): Row => ({ id: `gap-${index}`, when, then: { out: 100 + index } }))] } })

// --- Made-up tables -----------------------------------------------------------------------------------------------------------------------

interface Field {
  path: string[]
  schema: DataSchema
  /** The values that a row compares with, and beside them those on both sides of each, so that no case is left out. */
  edges: Json[]
  tries: Json[]
  /** It or a group around it can be missing. */
  canBeMissing: boolean
}

const KINDS: Pick<Field, 'schema' | 'edges' | 'tries'>[] = [
  { schema: { type: 'integer', minimum: 0, maximum: 20 }, edges: [5, 10], tries: [0, 4, 5, 6, 9, 10, 11, 20] },
  { schema: { type: 'string', format: 'decimal' }, edges: ['99.50'], tries: ['-1', '99.499999', '99.5', '99.500001'] },
  { schema: { type: 'string', format: 'date' }, edges: ['2027-01-01', '2027-06-30'], tries: ['2026-12-31', '2027-01-01', '2027-01-02', '2027-06-29', '2027-06-30', '2027-07-01'] },
  { schema: { type: 'string', enum: ['new', 'known', 'large'] }, edges: ['new', 'known', 'large'], tries: ['new', 'known', 'large'] },
  { schema: { type: 'string' }, edges: ['DE', 'AT'], tries: ['DE', 'AT', 'PL'] },
  { schema: { type: 'boolean' }, edges: [true, false], tries: [true, false] },
]

function madeInput(upTo: Upto, fields: Field[], path: string[] = [], isInside = false): ObjectData {
  const properties: Record<string, DataSchema> = {}
  const required: string[] = []
  for (let index = 0, count = 1 + upTo(path.length === 0 ? 3 : 2); index < count; index++) {
    const name = `f${path.length}${index}`
    const [isRequired, isNullable] = [upTo(5) < 3, upTo(10) < 2]
    if (isRequired) required.push(name)
    const canBeMissing = isInside || !isRequired || isNullable
    if (path.length < 2 && upTo(5) < 2) properties[name] = madeInput(upTo, fields, [...path, name], canBeMissing)
    else {
      const kind = pick(upTo, KINDS)
      properties[name] = kind.schema
      fields.push({ ...kind, path: [...path, name], canBeMissing })
    }
    if (isNullable) properties[name] = { ...properties[name]!, nullable: true } as DataSchema
  }
  return { type: 'object', properties, required }
}

function madeCondition(upTo: Upto, { path, schema, edges, canBeMissing }: Field): string {
  const reference = `\${input.${path.join('.')}}`
  const one = (): string => {
    const edge = pick(upTo, edges)
    return typeof edge === 'string' && !('format' in schema) ? `'${edge}'` : String(edge)
  }
  const compared = schema.type === 'boolean' ? pick(upTo, [reference, `not ${reference}`])
    : schema.type === 'integer' || 'format' in schema ? pick(upTo, [`${reference} >= ${one()}`, `${reference} < ${one()}`, `${reference} == ${one()}`, `${reference} != ${one()}`, `(${reference} > ${one()} or ${reference} <= ${one()})`])
    : pick(upTo, [`${reference} == ${one()}`, `${reference} != ${one()}`, `one_of(${reference}, ${one()}, ${one()})`, `not one_of(${reference}, ${one()}, ${one()})`])
  if (!canBeMissing) return compared
  return pick(upTo, [`is_missing(${reference})`, `not is_missing(${reference})`, `is_missing(${reference}) or ${compared}`, `not is_missing(${reference}) and ${compared}`])
}

function madeRule(seed: number): { rule: Made; fields: Field[] } {
  const upTo = randomFrom(seed)
  const fields: Field[] = []
  const input = madeInput(upTo, fields)
  const rows = Array.from({ length: 1 + upTo(6) }, () => {
    const when: Record<string, { expr: string }> = {}
    for (const field of fields) {
      if (upTo(2) === 0) continue
      const [name, condition] = [field.path[0]!, madeCondition(upTo, field)]
      when[name] = { expr: when[name] ? `(${when[name].expr}) and (${condition})` : condition }
    }
    return when
  })
  return { rule: ruleOf(input, rowsOf(...rows), pick(upTo, ['one', 'one', 'first'] as const)), fields }
}

/** Every input that the shape allows, with the values that the rows can tell apart. */
function* everyInput(schema: ObjectData, fields: readonly Field[], path: readonly string[] = [], names = Object.keys(schema.properties)): Generator<Record<string, Json>> {
  const [name, ...rest] = names
  if (name === undefined) return yield {}
  const own = schema.properties[name]!
  const at = [...path, name]
  const values: Json[] = own.type === 'object' ? [...everyInput(own, fields, at)] : fields.find((field) => field.path.join('.') === at.join('.'))!.tries
  for (const others of everyInput(schema, fields, path, rest)) {
    for (const value of values) yield { [name]: value, ...others }
    if (own.nullable) yield { [name]: null, ...others }
    if (!schema.required!.includes(name)) yield others
  }
}

const [FIRST = 1, LAST = FIRST === 1 ? 400 : FIRST] = (process.env.MISSING ?? '').split('-').filter(Boolean).map(Number)
/** So that no list ends before its end. */
const MANY = { most: 500 }
/** A table with more cases than this is left out: every case is tried, and several times. */
const MOST_CASES = 2_000

test('made-up tables: the check says what every case says', () => {
  const seen = { tables: 0, gaps: 0, overlaps: 0, impossible: 0, above: 0 }
  for (let seed = FIRST; seed <= LAST; seed++) {
    const { rule, fields } = madeRule(seed)
    const cases: Record<string, Json>[] = []
    for (const one of everyInput(rule.input, fields)) if (cases.push(one) > MOST_CASES) break
    if (cases.length > MOST_CASES) continue
    const [check, checked, isFirst] = [checkTable(rule, MANY), checkedOf(rule), rule.table!.fits === 'first']
    const about = (what: string) => `${what} in table ${seed}`
    expect([about('unknown'), check.unknown, check.isFinished, check.isMore]).toEqual([about('unknown'), [], true, { overlaps: 0, gaps: false }])
    const before = cases.map((one) => said(checked, one))

    // each gap: its example is one, and a row for it decides exactly what nobody decided before
    for (const { example } of check.gaps) expect([about('gap'), checkData(rule.input, example), said(checked, example)]).toEqual([about('gap'), [], 'no_row'])
    const closed = withGaps(rule, check)
    const after = checkedOf(closed)
    cases.forEach((one, index) => {
      const now = said(after, one)
      if (before[index] === 'no_row' ? !/^gap-\d+$/.test(now) : now !== before[index]) throw new Error(about(`${JSON.stringify(one)} was ${before[index]} and is ${now} with the rows ${JSON.stringify(check.gaps.map(({ when }) => when))}`))
    })
    expect([about('closed'), checkTable(closed, MANY).gaps]).toEqual([about('closed'), []])

    // each overlap: its example is one, its condition says exactly the cases in which both rows fit, and there are no others
    const pairs = new Set(before.flatMap((one) => { const rows = one.startsWith('several') ? one.split(' ').slice(1) : []; return rows.flatMap((a, index) => rows.slice(index + 1).map((b) => `${a} ${b}`)) }))
    if (!isFirst) expect([about('overlaps'), check.overlaps.map(({ rows }) => rows.join(' ')).sort()]).toEqual([about('overlaps'), [...pairs].sort()])
    for (const { rows, example } of check.overlaps) expect([about('overlap'), checkData(rule.input, example), rows.every((row) => said(checked, example).split(' ').includes(row))]).toEqual([about('overlap'), [], true])

    const alone = rule.table!.rows.map((row) => checkedOf({ ...rule, table: { rows: [row] } }))
    for (const { rows, when } of check.overlaps) {
      const [both, whole] = [rows.map((id) => alone[rule.table!.rows.findIndex((row) => row.id === id)]!), checkedOf({ ...rule, table: { rows: rowsOf(when) } })]
      for (const one of cases) if ((said(whole, one) === 'row-0') !== both.every((row) => said(row, one) !== 'no_row')) throw new Error(about(`${JSON.stringify(one)} is not what ${JSON.stringify(when)} says about ${rows.join(' and ')}`))
    }

    // each row that never decides, and no other one
    const deciding = isFirst ? new Set(before) : new Set(rule.table!.rows.filter((_, index) => cases.some((one) => said(alone[index]!, one) !== 'no_row')).map(({ id }) => id))
    expect([about('never'), check.never.map(({ row }) => row)]).toEqual([about('never'), rule.table!.rows.map(({ id }) => id).filter((id) => !deciding.has(id))])
    for (const { row, why } of check.never) {
      const hidden = rule.table!.rows.findIndex(({ id }) => id === row)
      const itsCases = cases.filter((one) => said(alone[hidden]!, one) !== 'no_row')
      expect([about('impossible'), row, why.kind]).toEqual([about('impossible'), row, itsCases.length === 0 ? 'impossible' : 'above'])
      if (why.kind === 'above' && why.by.length > 0) {
        const by = checkedOf({ ...rule, table: { fits: 'first', rows: rule.table!.rows.filter(({ id }) => why.by.includes(id)) } })
        expect([about('above'), itsCases.filter((one) => said(by, one) === 'no_row')]).toEqual([about('above'), []])
      }
      seen[why.kind]++
    }
    seen.tables++
    seen.gaps += check.gaps.length
    seen.overlaps += check.overlaps.length
  }
  if (process.env.MISSING) return console.log(seen)
  expect(Object.entries(seen).filter(([, count]) => count < 10)).toEqual([])
}, 120_000)

test('made-up tables: what a row gives may use what its own question asked about, and "otherwise" what every row asked about', () => {
  const seen = { quiet: 0, 'quiet and there': 0, 'quiet otherwise': 0, warned: 0, 'warned and stopped': 0 }
  for (let seed = FIRST; seed <= LAST; seed++) {
    const { rule, fields } = madeRule(seed)
    const cases: Record<string, Json>[] = []
    for (const one of everyInput(rule.input, fields)) if (cases.push(one) > MOST_CASES) break
    if (cases.length > MOST_CASES) continue
    for (const field of fields.filter(({ canBeMissing }) => canBeMissing)) {
      const then = { out: `It is \${input.${field.path.join('.')}}` }
      const using: Made = { ...rule, output: { type: 'object', properties: { out: { type: 'string' } }, required: ['out'] }, table: { fits: rule.table!.fits, rows: rule.table!.rows.map((row) => ({ ...row, then })), otherwise: then } }
      const warned = new Set(checkRule(using).warnings.map(({ path }) => (path[1] === 'otherwise' ? 'otherwise' : `row-${path[2]}`)))
      const checked = checkedOf(using)
      for (const one of cases) {
        const result = evaluateRule(checked, one, run)
        const place = said(checkedOf({ ...rule, table: { ...rule.table!, otherwise: { out: 0 } } }), one)
        if (place.startsWith('several')) continue
        if (warned.has(place)) {
          seen.warned++
          if (!result.ok) seen['warned and stopped']++
        } else {
          if (!result.ok) throw new Error(`Table ${seed}: nothing was said about ${place} with ${then.out}, and it stopped for ${JSON.stringify(one)}: ${result.message}`)
          seen[place === 'otherwise' ? 'quiet otherwise' : 'quiet']++
          if (rule.table!.rows.some(({ id, when }) => id === place && Object.keys(when).length > 0)) seen['quiet and there']++
        }
      }
    }
  }
  if (process.env.MISSING) return console.log(seen)
  expect(Object.entries(seen).filter(([, count]) => count < 10)).toEqual([])
}, 120_000)

const AMOUNT = '${input.amount}'
const [GROUP, SINCE] = ['${input.customer.group}', '${input.customer.since}']
const customer = { type: 'object', properties: { group: { type: 'string', enum: ['A', 'B'] }, since: { type: 'string', format: 'date' }, note: { type: 'string', enum: ['x', 'y'] } }, required: ['group', 'since'] } as const satisfies ObjectData
const inputOf = (properties: ObjectData['properties'], ...required: string[]): ObjectData => ({ type: 'object', properties, required })
const found = (rule: Made) => { const { gaps, overlaps, never } = checkTable(rule); return { gaps: gaps.map(({ when }) => when), overlaps: overlaps.map(({ rows }) => rows.join(' ')), never: never.map(({ row, why }) => [row, why.kind]) } }

describe('a row that is made of a gap', () => {
  const closes = (field: DataSchema, first: string, when: Cell[], reference: string) => {
    const rule = ruleOf(inputOf({ amount: field }), rowsOf({ amount: { expr: `is_missing(${reference})` } }, { amount: { expr: `not is_missing(${reference}) and ${first}` } }))
    const check = checkTable(rule)
    expect(check.gaps.map((gap) => gap.when)).toEqual(when.map((amount) => ({ amount })))
    const closed = checkedOf(withGaps(rule, check))
    expect([{}, ...check.gaps.map(({ example }) => example)].map((input) => said(closed, input))).toEqual(['row-0', ...when.map((_, index) => `gap-${index}`)])
  }
  test('asks first whether the field is missing, so that the table does not fail when it is', () => {
    closes({ type: 'string', format: 'decimal' }, `${AMOUNT} < 100`, [{ expr: `not is_missing(${AMOUNT}) and ${AMOUNT} >= 100.00` }], AMOUNT)
    closes({ type: 'string', enum: ['a', 'b'] }, `${AMOUNT} == 'a'`, [{ expr: `not is_missing(${AMOUNT}) and ${AMOUNT} == 'b'` }], AMOUNT)
    closes({ type: 'string', enum: ['a', 'b', 'c'] }, `${AMOUNT} == 'a'`, [{ expr: `not is_missing(${AMOUNT}) and one_of(${AMOUNT}, 'b', 'c')` }], AMOUNT)
    closes({ type: 'boolean' }, AMOUNT, [{ expr: `not is_missing(${AMOUNT}) and not ${AMOUNT}` }], AMOUNT)
    closes({ type: 'integer' }, `${AMOUNT} == 5`, [{ expr: `not is_missing(${AMOUNT}) and ${AMOUNT} <= 4` }, { expr: `not is_missing(${AMOUNT}) and ${AMOUNT} >= 6` }], AMOUNT)
  })
  test('"missing or one of these" when both belong to one case', () => {
    const says = (last: string) => `is_missing(${AMOUNT}) or (${last})`
    const either = { amount: { expr: says(`one_of(${AMOUNT}, 'b', 'c')`) } }
    const overlapOf = (choices: string[], ...rows: Record<string, Cell>[]) => checkTable(ruleOf(inputOf({ amount: { type: 'string', enum: choices } }), rowsOf(...rows))).overlaps.map(({ when }) => when)
    expect(overlapOf(['a', 'b', 'c'], {}, either)).toEqual([either])
    expect(overlapOf(['a', 'b', 'c'], { amount: { expr: says(`${AMOUNT} == 'b'`) } }, either)).toEqual([{ amount: { expr: says(`${AMOUNT} == 'b'`) } }])
    expect(overlapOf(['b', 'c'], { amount: { expr: says(`${AMOUNT} == 'b'`) } }, {})).toEqual([{ amount: { expr: says(`${AMOUNT} == 'b'`) } }])
  })
  test('and both ends of a line stand together behind the question', () => {
    const ends = { amount: { expr: `not is_missing(${AMOUNT}) and (${AMOUNT} < 1 or ${AMOUNT} > 5)` } }
    const { overlaps } = checkTable(ruleOf(inputOf({ amount: { type: 'integer' } }), rowsOf(ends, ends)))
    expect(overlaps.map(({ when }) => when)).toEqual([{ amount: { expr: `not is_missing(${AMOUNT}) and ((${AMOUNT} <= 0) or (${AMOUNT} >= 6))` } }])
  })
  test('names one value when the condition would be too long, and one that no expression can hold stands there as it is', () => {
    const long = Array.from({ length: 60 }, (_, index) => `${index}`.padEnd(40, '.'))
    const first = { amount: { expr: `not is_missing(${AMOUNT}) and one_of(${AMOUNT}, 'x', 'y')` } }
    const missing = { amount: { expr: `is_missing(${AMOUNT})` } }
    const [gap] = checkTable(ruleOf(inputOf({ amount: { type: 'string', enum: ['x', 'y', ...long] } }), rowsOf(missing, first))).gaps
    expect(gap).toEqual({ when: { amount: { expr: `not is_missing(${AMOUNT}) and ${AMOUNT} == '${long[0]}'` } }, example: { amount: long[0]! } })
    // a field that is always there needs no question
    const always = checkTable(ruleOf(inputOf({ amount: { type: 'string', enum: ['x', 'y', ...Array.from({ length: 501 }, (_, index) => `z${index}`)] } }, 'amount'), rowsOf({ amount: ['x', 'y'] }))).gaps
    expect(always[0]!.when).toEqual({ amount: 'z0' })
    const both = 'costs ${amount}'
    const unsaid = checkTable(ruleOf(inputOf({ amount: { type: 'string', enum: ['x', 'y', both, `${both}.`] } }), rowsOf(missing, first))).gaps
    expect(unsaid[0]!.when).toEqual({ amount: both })
  })
  test('finds each value, whatever number of them there is', () => {
    for (const count of [1, 2, 31, 32, 33, 63, 64, 65]) {
      const choices = Array.from({ length: count }, (_, index) => `c${index}`)
      const rows = rowsOf({ customer: { expr: `is_missing(${SINCE})` } }, ...choices.map((one) => ({ customer: { expr: `not is_missing(${GROUP}) and ${GROUP} == '${one}'` } })))
      const input = inputOf({ customer: { type: 'object', properties: { group: { type: 'string', enum: choices }, since: customer.properties.since }, required: ['group', 'since'] } })
      expect([count, found(ruleOf(input, rows))]).toEqual([count, { gaps: [], overlaps: [], never: [] }])
      expect([count, found(ruleOf(input, [...rows, { id: 'again', when: rows.at(-1)!.when, then: { out: 0 } }])).overlaps]).toEqual([count, [`row-${count} again`]])
    }
  })
  test('is a simple cell when the field is always there, and when no row asks whether it is missing', () => {
    const amount = { type: 'string', format: 'decimal' } as const
    expect(found(ruleOf(inputOf({ amount }, 'amount'), rowsOf({ amount: { less: '100' } }))).gaps).toEqual([{ amount: { at_least: '100.00' } }])
    expect(found(ruleOf(inputOf({ amount }), rowsOf({ amount: { less: '100' } }))).gaps).toEqual([{ amount: { at_least: '100.00' } }])
  })
  test('has an example with every field that a row looks at', () => {
    const input = inputOf({ amount: { type: 'string', format: 'decimal' }, country: { type: 'string', enum: ['DE', 'AT'] } })
    expect(checkTable(ruleOf(input, rowsOf({ amount: { less: '100' }, country: 'DE' }, { amount: { less: '100' }, country: 'AT' }))).gaps).toEqual([{ when: { amount: { at_least: '100.00' } }, example: { amount: '100.00', country: 'DE' } }])
  })
  test('a field that is always there is never missing, and one is not needed when the shape does not say so', () => {
    const rows = rowsOf({}, { amount: { expr: `is_missing(${AMOUNT})` } })
    const amount = { type: 'integer' } as const
    expect(found(ruleOf(inputOf({ amount }, 'amount'), rows))).toEqual({ gaps: [], overlaps: [], never: [['row-1', 'impossible']] })
    expect(found(ruleOf({ type: 'object', properties: { amount } }, rows))).toEqual({ gaps: [], overlaps: ['row-0 row-1'], never: [] })
  })
})

describe('a field that has to be in its group is missing exactly when the group is', () => {
  const without = `is_missing(${GROUP}) and is_missing(${SINCE})`
  const there = `not is_missing(${GROUP}) and not is_missing(${SINCE})`
  test('so there is no gap between "both are missing" and "both are there"', () => {
    const rows = rowsOf({ customer: { expr: without } }, { customer: { expr: `${there} and ${SINCE} < 2020-01-01` } }, { customer: { expr: `${there} and ${SINCE} >= 2020-01-01` } })
    expect(found(ruleOf(inputOf({ customer }), rows))).toEqual({ gaps: [], overlaps: [], never: [] })
    // the same when the group has to be there and can be null
    expect(found(ruleOf(inputOf({ customer: { ...customer, nullable: true } }, 'customer'), rows)).gaps).toEqual([])
  })
  test('one of them alone says it too, and the example leaves out the whole group', () => {
    const rule = ruleOf(inputOf({ customer }), rowsOf({ customer: { expr: `not is_missing(${GROUP}) and ${SINCE} < 2020-01-01` } }, { customer: { expr: `not is_missing(${GROUP}) and ${SINCE} >= 2020-01-01` } }))
    expect(checkTable(rule).gaps).toEqual([{ when: { customer: { expr: `is_missing(${SINCE})` } }, example: {} }])
    const nullable = ruleOf(inputOf({ customer: { ...customer, nullable: true } }, 'customer'), rule.table!.rows)
    expect(checkTable(nullable).gaps[0]!.example).toEqual({ customer: null })
  })
  test('two rows that would only meet in a case that cannot happen do not overlap', () => {
    const rows = rowsOf({ customer: { expr: `is_missing(${GROUP})` } }, { customer: { expr: `not is_missing(${SINCE})` } })
    expect(found(ruleOf(inputOf({ customer }), rows))).toEqual({ gaps: [], overlaps: [], never: [] })
  })
  test('a row that asks for such a case never fits', () => {
    const rows = rowsOf({}, { customer: { expr: `is_missing(${GROUP}) and not is_missing(${SINCE})` } })
    for (const fits of ['one', 'first'] as const) expect(checkTable(ruleOf(inputOf({ customer }), rows, fits)).never).toEqual([{ row: 'row-1', why: { kind: 'impossible', field: 'customer' } }])
  })
  test('a question about the whole group is not judged, and its row is taken as one that may fit', () => {
    const rows = rowsOf({ customer: { expr: 'is_missing(${input.customer})' } }, { customer: { expr: `${GROUP} == 'A'` } }, { customer: { expr: `${GROUP} == 'B'` } })
    const check = checkTable(ruleOf(inputOf({ customer }), rows))
    expect([check.unknown.map(({ row }) => row), check.gaps, check.overlaps, check.never]).toEqual([['row-0'], [], [], []])
  })
  const NOTE = '${input.customer.note}'
  test('a field in the group that nobody asks about being missing is not named as a gap', () => {
    const rows = rowsOf({ customer: { expr: `is_missing(${GROUP})` } }, { customer: { expr: `not is_missing(${GROUP}) and ${NOTE} == 'x'` } }, { customer: { expr: `not is_missing(${GROUP}) and ${NOTE} == 'y'` } })
    expect(found(ruleOf(inputOf({ customer }), rows))).toEqual({ gaps: [], overlaps: [], never: [] })
  })
  test('a field that need not be in its group can be missing alone, but is never there without the group', () => {
    const rows = rowsOf({ customer: { expr: `is_missing(${GROUP}) and is_missing(${NOTE})` } }, { customer: { expr: `not is_missing(${GROUP}) and not is_missing(${NOTE})` } })
    const rule = ruleOf(inputOf({ customer }), rows)
    expect(checkTable(rule).gaps).toEqual([{ when: { customer: { expr: `not is_missing(${GROUP}) and is_missing(${NOTE})` } }, example: { customer: { group: 'A', since: '2027-01-15' } } }])
  })
})

test('500 rows that ask eight fields of a group whether they are missing are checked in less than half a second', () => {
  const names = Array.from({ length: 8 }, (_, index) => `f${index}`)
  const input = inputOf({ about: { type: 'object', properties: Object.fromEntries(names.map((name): [string, DataSchema] => [name, { type: 'integer' }])), required: names } })
  const upTo = randomFrom(3)
  const rows = rowsOf(...Array.from({ length: 500 }, () => ({ about: { expr: names.filter(() => upTo(2) === 0).concat('f0').map((name) => `not is_missing(\${input.about.${name}}) and \${input.about.${name}} >= ${upTo(100)}`).join(' and ') } })))
  for (const fits of ['one', 'first'] as const) {
    const times = [1, 2, 3].map(() => {
      const start = performance.now()
      expect(checkTable(ruleOf(input, rows, fits)).isFinished).toBe(true)
      return performance.now() - start
    })
    expect(Math.min(...times)).toBeLessThan(500)
  }
})
