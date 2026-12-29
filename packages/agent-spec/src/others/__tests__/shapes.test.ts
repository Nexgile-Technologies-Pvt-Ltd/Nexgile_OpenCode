import { describe, expect, test } from 'bun:test'
import { randomFrom } from '../../files/__tests__/random.ts'
import { checkData, type DataSchema, DataSchemaSchema, fitData, type Json, type ObjectData } from '../../schema/index.ts'
import { whyNotTaken } from '../index.ts'

const text = (more: object = {}) => ({ type: 'string', ...more }) as DataSchema
const whole = (more: object = {}) => ({ type: 'integer', ...more }) as DataSchema
const money = (more: object = {}) => text({ format: 'decimal', currency: 'EUR', ...more })
const list = (items: DataSchema, more: object = {}) => ({ type: 'array', items, ...more }) as DataSchema
const group = (properties: Record<string, DataSchema>, required = Object.keys(properties)): ObjectData => ({ type: 'object', properties, required })
const yes: DataSchema = { type: 'boolean' }
/** Both ways: what a flow is given, and what comes back. */
const both = (given: DataSchema, taken: DataSchema) => {
  const [asInput, asOutput] = [whyNotTaken(given, taken, 'refused'), whyNotTaken(given, taken, 'left_out')]
  expect(asOutput).toBe(asInput)
  return asInput
}

describe('what is taken', () => {
  test.each<[string, DataSchema, DataSchema]>([
    ['the same', text({ maxLength: 20 }), text({ maxLength: 20 })],
    ['a shorter text', text({ maxLength: 20 }), text({ maxLength: 40 })],
    ['a day as a text', text({ format: 'date' }), text()],
    ['some of the values', text({ enum: ['a', 'b'] }), text({ enum: ['b', 'c', 'a'] })],
    ['values as a text that is long enough', text({ enum: ['yes', 'no'] }), text({ minLength: 2, maxLength: 3 })],
    ['a smaller amount', money({ minimum: '10', maximum: '99.99' }), money({ minimum: '9.99', maximum: '100' })],
    ['an amount that a system takes as a number', money(), money({ sent_as: 'number' })],
    ['a small whole number', whole({ minimum: 1, maximum: 5 }), whole({ minimum: 0, maximum: 5 })],
    ['one of some whole numbers', whole({ enum: [1, 3] }), whole({ minimum: 1, maximum: 3 })],
    ['whole numbers of a list', whole({ enum: [1, 3] }), whole({ enum: [3, 2, 1] })],
    ['what is never null', yes, { ...yes, nullable: true }],
    ['a shorter list', list(whole(), { minItems: 1, maxItems: 3 }), list(whole(), { maxItems: 3 })],
    ['a PDF', text({ format: 'file', types: ['application/pdf', 'image/png'], max_bytes: 100 }), text({ format: 'file', types: ['image/*', 'application/pdf'], max_bytes: 200 })],
    ['any picture', text({ format: 'file', types: ['image/*'] }), text({ format: 'file', types: ['image/*'] })],
    ['a field that is always there', group({ a: text() }), group({ a: text() }, [])],
    ['SQL', text({ format: 'sql', database: 'postgres' }), text({ format: 'sql', database: 'postgres' })],
  ])('%s', (_, given, taken) => {
    expect(both(given, taken)).toBeNull()
  })
})

describe('what is not', () => {
  test.each<[DataSchema, DataSchema, string]>([
    [text(), whole(), 'What is given is a text, and a whole number is taken.'],
    [money(), whole(), 'What is given is an amount, and a whole number is taken.'],
    [yes, text(), 'What is given is yes or no, and a text is taken.'],
    [{ ...yes, nullable: true }, yes, 'What is given may be null, and a value is needed.'],
    [text({ maxLength: 41 }), text({ maxLength: 40 }), 'What is given can have up to 41 characters, and at most 40 characters are taken.'],
    [text(), text({ maxLength: 40 }), 'What is given has no upper limit, and at most 40 characters are taken.'],
    [text(), text({ minLength: 1 }), 'What is given can have as few as 0 characters, and at least 1 characters are needed.'],
    [text(), text({ enum: ['a', 'b'] }), 'What is given can be any text, and only "a" or "b" is taken.'],
    [text({ enum: ['a', 'x'] }), text({ enum: ['a', 'b', 'c', 'd', 'e', 'f', 'g'] }), 'What is given can be "x", and only "a", "b", "c", "d", "e" or one of 2 more is taken.'],
    [text(), text({ format: 'date' }), 'What is given is a text, and a day is taken.'],
    [text({ format: 'file' }), text(), 'What is given is a file, and a text is taken.'],
    [text(), text({ format: 'file' }), 'What is given is a text, and a file is taken.'],
    [text({ format: 'file' }), text({ format: 'file', types: ['application/pdf'] }), 'What is given can be a file of any kind, and only "application/pdf" is taken.'],
    [text({ format: 'file', types: ['image/*'] }), text({ format: 'file', types: ['image/png'] }), 'What is given can be a file of the kind "image/*", and only "image/png" is taken.'],
    [text({ format: 'file', max_bytes: 11 }), text({ format: 'file', max_bytes: 10 }), 'What is given can have up to 11 bytes, and at most 10 bytes are taken.'],
    [money(), money({ currency: 'USD' }), 'What is given is in EUR, and USD is taken.'],
    [money(), text({ format: 'decimal' }), 'What is given is an amount in EUR, and a number without a currency is taken.'],
    [text({ format: 'decimal', currency_field: 'unit' }), money(), 'What is given is an amount with its currency in "unit", and an amount in EUR is taken.'],
    [money({ maximum: '100.01' }), money({ maximum: '100' }), 'What is given can have up to 100.01, and at most 100 are taken.'],
    [money({ minimum: '-0.01' }), money({ minimum: '0' }), 'What is given can have as few as -0.01, and at least 0 are needed.'],
    [whole({ enum: [1, 9] }), whole({ enum: [1, 2] }), 'What is given can be 9, and only "1" or "2" is taken.'],
    [whole({ maximum: 9 }), whole({ enum: [1, 2] }), 'What is given can be any whole number, and only "1" or "2" is taken.'],
    [whole({ enum: [1, 9] }), whole({ enum: [1, 9], maximum: 5 }), 'What is given can have up to 9, and at most 5 are taken.'],
    [text({ format: 'decimal', enum: ['10', '9.5'] }), text({ format: 'decimal', maximum: '9.99' }), 'What is given can have up to 10, and at most 9.99 are taken.'],
    [whole(), whole({ maximum: 9 }), 'What is given has no upper limit, and at most 9 are taken.'],
    [list(text()), list(whole()), '"items" is a text, and a whole number is taken.'],
    [list(whole(), { maxItems: 3 }), list(whole(), { maxItems: 2 }), 'What is given can have up to 3 items, and at most 2 items are taken.'],
    [group({ lines: list(group({ sum: text() })) }), group({ lines: list(group({ sum: whole() })) }), '"lines[].sum" is a text, and a whole number is taken.'],
    [group({}), group({ a: text() }), '"a" is needed, and nobody gives it.'],
    [group({ a: text() }, []), group({ a: text() }), '"a" may be missing, and it is needed.'],
    [group({ a: text() }, []), group({ a: text({ nullable: true }) }), '"a" may be missing, and it is needed.'],
    [text({ format: 'sql', database: 'mysql' }), text({ format: 'sql', database: 'postgres' }), 'What is given is SQL for mysql, and SQL for postgres is taken.'],
  ])('%j as %j', (given, taken, why) => {
    expect(both(given, taken)).toBe(why)
  })

  test('a field that nobody knows: an input refuses it, and of an output it is left out', () => {
    expect(whyNotTaken(group({ a: text(), b: text() }), group({ a: text() }), 'refused')).toBe('"b" is given, and there is no such field.')
    expect(whyNotTaken(group({ a: text(), b: text() }), group({ a: text() }), 'left_out')).toBeNull()
    // a new field that may be missing breaks nobody who gives. Who expects one that never comes should know
    expect(whyNotTaken(group({ a: text() }), group({ a: text(), b: text() }, ['a']), 'refused')).toBeNull()
    expect(whyNotTaken(group({ a: text() }), group({ a: text(), b: text() }, ['a']), 'left_out')).toBe('"b" is expected, and nobody gives it.')
  })

  test('names of the language are names like all others', () => {
    for (const name of ['constructor', 'toString', 'hasOwnProperty']) expect(whyNotTaken(group({}), group({ [name]: text() }), 'refused')).toBe(`"${name}" is needed, and nobody gives it.`)
  })
})

// Whatever the sentence says: when it says nothing, no value may come that the other side does not take.
test('of 20,000 pairs of random shapes, none that fits lets a value through that does not', () => {
  const next = randomFrom(20_661)
  const random = () => next(1_000_000) / 1_000_000
  const some = <T>(all: readonly T[]): T => all[Math.floor(random() * all.length)]!
  const maybe = <T extends object>(value: T, chance = 0.4): T | {} => (random() < chance ? value : {})
  const names = ['a', 'b', 'c']
  const shape = (depth: number): DataSchema => {
    const nullable = maybe({ nullable: true }, 0.2)
    switch (some(depth > 0 ? (['text', 'text', 'decimal', 'whole', 'yes', 'list', 'group', 'group'] as const) : (['text', 'decimal', 'whole', 'yes'] as const))) {
      case 'yes': return { ...yes, ...nullable }
      case 'text': return text({ ...nullable, ...(random() < 0.4 ? { enum: names.filter(() => random() < 0.7).concat('dd') } : { ...maybe({ minLength: some([0, 1, 2]) }), ...maybe({ maxLength: some([2, 3, 4]) }), ...maybe({ format: 'date' }, 0.1) }) })
      case 'decimal': return text({ ...nullable, format: 'decimal', ...maybe({ minimum: some(['-1', '0', '0.50']) }), ...maybe({ maximum: some(['1', '2.5', '1000']) }), ...maybe({ currency: some(['EUR', 'USD']) }, 0.2) })
      case 'whole': return whole({ ...nullable, ...(random() < 0.3 ? { enum: [1, 2, 3].filter(() => random() < 0.7).concat(7) } : { ...maybe({ minimum: some([0, 1, 2]) }), ...maybe({ maximum: some([3, 5, 9]) }) }) })
      case 'list': return list(shape(depth - 1), { ...nullable, ...maybe({ minItems: some([0, 1]) }), ...maybe({ maxItems: some([1, 2, 3]) }) })
      case 'group': {
        const has = names.filter(() => random() < 0.7)
        return { ...group(Object.fromEntries(has.map((name) => [name, shape(depth - 1)])), has.filter(() => random() < 0.6)), ...nullable } as DataSchema
      }
    }
  }
  /** A small change of a shape, so that many pairs nearly fit. */
  const near = (one: DataSchema): DataSchema => {
    if (random() < 0.15) return shape(1)
    const other = structuredClone(one)
    if (random() < 0.3) other.nullable = random() < 0.7
    if (other.type === 'array') other.items = near(other.items)
    if (other.type === 'object') {
      for (const name of Object.keys(other.properties)) if (random() < 0.4) other.properties[name] = near(other.properties[name]!)
      if (random() < 0.2) other.properties.extra = shape(0)
      if (random() < 0.3) other.required = other.required?.filter(() => random() < 0.7)
    }
    // together with an "enum" too: then both count
    if (other.type === 'integer' && random() < 0.4) other.maximum = some([3, 5, 9])
    if (other.type === 'string' && random() < 0.4) Object.assign(other, other.format === 'decimal' ? { maximum: some(['1', '2.5', '1000']) } : { maxLength: some([2, 3, 4]) })
    return other
  }
  const value = (one: DataSchema): Json => {
    if (one.nullable && random() < 0.2) return null
    switch (one.type) {
      case 'boolean': return random() < 0.5
      case 'integer': return one.enum ? some(one.enum) : some([one.minimum ?? -40, one.maximum ?? 4000, Math.max(one.minimum ?? 2, 2)])
      case 'string':
        if (one.enum) return some(one.enum)
        if (one.format === 'decimal') return some([one.minimum ?? '-99999.99', one.maximum ?? '99999.99', one.minimum ?? one.maximum ?? '0.7'])
        return one.format === 'date' ? '2026-12-28' : 'é'.repeat(some([one.minLength ?? 0, one.maxLength ?? 99]))
      case 'array': return Array.from({ length: some([one.minItems ?? 0, one.maxItems ?? 5]) }, () => value(one.items))
      case 'object': return Object.fromEntries(Object.entries(one.properties).filter(([name]) => one.required?.includes(name) || random() < 0.5).map(([name, inner]) => [name, value(inner)]))
    }
  }
  const met = { fits: 0, not: 0, values: 0 }
  for (let pair = 0; pair < 20_000; pair++) {
    const given = shape(2)
    const taken = near(given)
    for (const extra of ['refused', 'left_out'] as const) {
      const why = whyNotTaken(given, taken, extra)
      if (why !== null) {
        met.not++
        expect(why).toEndWith('.')
        continue
      }
      met.fits++
      for (let turn = 0; turn < 4; turn++) {
        const one = value(given)
        // shapes that no value can have, such as a text of at least 4 and at most 3 letters, are no matter of this test
        if (checkData(given, one).length > 0) continue
        met.values++
        const problems = extra === 'refused' ? checkData(taken, one) : (({ ok, ...more }) => (ok ? [] : more))(fitData(taken, one))
        if (JSON.stringify(problems) !== '[]') throw new Error(JSON.stringify({ given, taken, extra, one, problems }))
      }
    }
  }
  expect(met.fits).toBeGreaterThan(5_000)
  expect(met.not).toBeGreaterThan(5_000)
  expect(met.values).toBeGreaterThan(20_000)
}, 60_000)

test('a shape with nearly everything fits itself', () => {
  const read = DataSchemaSchema.parse(group({ a: list(group({ b: money({ nullable: true }) }, []), { maxItems: 9 }), c: text({ format: 'file' }) }))
  expect(both(read, read)).toBeNull()
})
