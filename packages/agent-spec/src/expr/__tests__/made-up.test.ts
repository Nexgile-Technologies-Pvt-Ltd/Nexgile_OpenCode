/**
 * What the check says about values is true: when it finds nothing, and every value fits its schema, then nothing that is missing, empty or of
 * another kind stops the evaluation. Thousands of made-up expressions and groups of fields, each with values at the edges of their schemas.
 */
import { describe, expect, test } from 'bun:test'
import { checkData } from '../../schema/data-check.ts'
import type { DataSchema } from '../../schema/data.ts'
import { checkExpression, checkValue, evaluate, evaluateValue, fieldOfData, typeOfData, writeInto } from '../index.ts'
import type { ExprTypes, ExprValues, Json } from '../index.ts'
import { groupOf, isValid, near, randomFrom, referencesTo, schemaOf, valueOf, whyOther, Writer, type Random } from '../../testing/index.ts'

const run = { id: 'run-1', caseId: 'case-1', startedAt: '2027-03-27T23:30:00Z', timeZone: 'Europe/Berlin' }

/** What a place in a workflow knows, and the values that it can have there. */
function placeOf(random: Random) {
  const [input, look, item] = [groupOf(random, 2), schemaOf(random, 2), schemaOf(random, 1)]
  const maybe = random.below(3) === 0
  const types: ExprTypes = { input: typeOfData(input), steps: { look: fieldOfData(look, !maybe) }, item: typeOfData(item), ...(item.nullable && { optional: { item: true } }) }
  const values = (): ExprValues => ({
    input: valueOf(input, random),
    steps: { look: maybe && random.below(3) === 0 ? random.pick([{ skipped: true }, { failed: true }] as const) : { output: valueOf(look, random) } },
    item: valueOf(item, random),
    index: random.below(3),
    run,
  })
  return { schemas: { input, 'steps.look.output': look, item }, types, values }
}

/** What depends on the value itself: a sum that is too long, a text that is no number, two amounts whose currency only the run knows. */
const OF_THE_VALUE = ['too_large', 'wrong_currency', 'endless_number']

describe('10,000 made-up expressions', () => {
  test.each([0, 1, 2, 3])('the part %i: what the check lets pass without a word has a value of the type that it said', (part) => {
    const count = { passed: 0, warned: 0, stopped: 0 }
    for (let seed = part * 2_500; seed < (part + 1) * 2_500; seed++) {
      const random = randomFrom(seed)
      const { types, values } = placeOf(random)
      const writer = new Writer(random, [...referencesTo('input', types.input!), ...referencesTo('steps.look.output', types.steps!.look!.type), ...referencesTo('item', types.item!)])
      const text = random.below(4) === 0 ? random.pick([() => writer.any(), () => writer.number(2)])() : writer.condition(2)
      const { expression, warnings } = checkExpression(text, types)
      if (!expression) continue
      count[warnings.length === 0 ? 'passed' : 'warned']++
      for (let time = 0; time < 5; time++) {
        const given = values()
        const result = evaluate(expression, given)
        const what = { seed, text, given, warnings: warnings.length }
        if (result.ok) expect({ ...what, why: whyOther(result.value, result.type) }).toEqual({ ...what, why: null })
        else if (warnings.length > 0) count.stopped++
        else expect({ ...what, code: OF_THE_VALUE.includes(result.problem.code) ? 'of the value' : result.problem.code }).toEqual({ ...what, code: 'of the value' })
      }
    }
    // they were no toys, and the warnings are no noise
    expect(count.passed).toBeGreaterThan(1_000)
    expect(count.warned).toBeGreaterThan(400)
    expect(count.stopped).toBeGreaterThan(count.warned / 2)
  })
})

describe('10,000 made-up groups of fields that are handed on', () => {
  test.each([0, 1, 2, 3])('the part %i: what the check lets pass without a word fits the one who gets it', (part) => {
    const count = { passed: 0, warned: 0, stopped: 0 }
    for (let seed = part * 2_500; seed < (part + 1) * 2_500; seed++) {
      const random = randomFrom(500_000 + seed)
      const { schemas, types, values } = placeOf(random)
      const all = Object.entries(schemas).flatMap(([name, schema]) => partsOf(name, schema))
      const properties: Record<string, DataSchema> = {}
      const value: Record<string, Json> = {}
      for (const name of ['p', 'q'].slice(random.below(2))) {
        const from = random.pick(all)
        const taken = withoutCurrencyField(near(from.schema, random))
        const isList = random.below(5) === 0
        value[name] = isList ? [from.text] : from.text
        properties[name] = isList ? { type: 'array', items: taken } : taken
      }
      const into: DataSchema = { type: 'object', properties, required: Object.keys(properties).filter(() => random.below(3) > 0) }
      const { value: checked, warnings, type } = checkValue(value, types, into)
      if (!checked) continue
      count[warnings.length === 0 ? 'passed' : 'warned']++
      for (let time = 0; time < 5; time++) {
        const given = values()
        const result = evaluateValue(checked, given)
        const what = { seed, value, into, given, warnings: warnings.length }
        const why = result.ok ? checkData(into, writeInto(result.value, into)).map(({ path, message }) => `${path.join('.')}: ${message}`) : [result.problem.message]
        if (warnings.length === 0) expect({ ...what, why }).toEqual({ ...what, why: [] })
        else if (why.length > 0) count.stopped++
        if (result.ok) expect({ ...what, why: whyOther(result.value, type) }).toEqual({ ...what, why: null })
      }
    }
    expect(count.passed).toBeGreaterThan(1_000)
    expect(count.warned).toBeGreaterThan(400)
    expect(count.stopped).toBeGreaterThan(count.warned / 2)
  })
})

/** Every value that can be handed on, with its schema. */
const partsOf = (name: string, schema: DataSchema): Array<{ text: string; schema: DataSchema }> => [
  { text: `\${${name}}`, schema },
  ...(schema.type === 'object' ? Object.entries(schema.properties).flatMap(([field, inner]) => partsOf(`${name}.${field}`, inner)) : []),
]

/** Alone it has no field beside it that could name its currency. */
const withoutCurrencyField = (schema: DataSchema): DataSchema => (schema.type === 'string' && schema.currency_field !== undefined ? { type: 'string', format: 'decimal' } : schema)

test('the made-up values fit their schemas', () => {
  for (let seed = 0; seed < 2_000; seed++) {
    const random = randomFrom(900_000 + seed)
    const schema = schemaOf(random, 3)
    expect({ seed, fits: isValid(schema, valueOf(schema, random)) }).toEqual({ seed, fits: true })
  }
})
