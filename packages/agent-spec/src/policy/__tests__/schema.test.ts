/** The schema of a package for Cedar, and its values. That Cedar takes both is tested where the engine is: packages/agent-runtime/src/policy. */
import { describe, expect, test } from 'bun:test'
import type { DataSchema, Json } from '../../schema/index.ts'
import { cedarMoment, cedarSchemaOf, cedarValue, NotForCedar, resourceTypeOf } from '../index.ts'

const decimal = (arg: string) => ({ __extn: { fn: 'decimal', arg } })
const datetime = (arg: string) => ({ __extn: { fn: 'datetime', arg } })
const problem = (work: () => unknown): string => {
  try {
    return `no problem: ${JSON.stringify(work())}`
  } catch (error) {
    if (error instanceof NotForCedar) return error.message
    throw error
  }
}

test('the type of an object is its id, and no two ids have the same type', () => {
  expect(['invoice', 'customer-record', '2024-invoice', 'in', 'in-', 'agent', 'a-b'].map(resourceTypeOf)).toEqual(['invoice', 'customer_record', '_2024_invoice', '_in', 'in_', 'agent', 'a_b'])
})

describe('the schema', () => {
  const input: DataSchema = {
    type: 'object',
    properties: {
      amount: { type: 'string', format: 'decimal' },
      day: { type: 'string', format: 'date', nullable: true },
      moment: { type: 'string', format: 'date-time' },
      count: { type: 'integer' },
      urgent: { type: 'boolean' },
      lines: { type: 'array', items: { type: 'object', properties: { sku: { type: 'string' } }, required: ['sku'] } },
      __entity: { type: 'string' },
    },
    required: ['amount', 'day', 'count'],
  }
  const { '': schema } = cedarSchemaOf({ objects: { 'customer-record': {} }, reads: { 'find-text': { input } }, actions: { 'mark-customer': { object: 'customer-record', input }, 'lost-object': { object: 'gone', input } } } as never)

  test('has who may ask, each object, and each read and action', () => {
    expect(schema.entityTypes).toEqual({ Agent: {}, Workflow: {}, Role: {}, Person: { memberOfTypes: ['Role'] }, Area: {}, customer_record: {}, gone: {} })
    expect(Object.fromEntries(Object.entries(schema.actions).map(([id, { appliesTo }]) => [id, appliesTo.resourceTypes]))).toEqual({ 'find-text': ['Area'], 'mark-customer': ['customer_record'], 'lost-object': ['gone'] })
    expect(schema.actions['find-text']!.appliesTo.principalTypes).toEqual(['Agent', 'Workflow', 'Person'])
  })

  test('has each field with its type; what may be null may be missing, and names of Cedar are not there', () => {
    const { attributes } = schema.actions['mark-customer']!.appliesTo.context
    expect(Object.keys(attributes)).toEqual(['input', 'area', 'mode', 'time', 'person'])
    expect(attributes.person).toEqual({ type: 'Entity', name: 'Person', required: false })
    expect(attributes.input).toEqual({
      type: 'Record',
      required: true,
      attributes: {
        amount: { type: 'Extension', name: 'decimal', required: true },
        day: { type: 'Extension', name: 'datetime', required: false },
        moment: { type: 'Extension', name: 'datetime', required: false },
        count: { type: 'Long', required: true },
        urgent: { type: 'Boolean', required: false },
        lines: { type: 'Set', element: { type: 'Record', attributes: { sku: { type: 'String', required: true } } }, required: false },
      },
    })
  })
})

describe('a value', () => {
  const money: DataSchema = { type: 'string', format: 'decimal' }

  test.each([
    ['120.00', '120.0'], ['120', '120.0'], ['0.0001', '0.0001'], ['1.250000', '1.25'], ['-3.10', '-3.1'], ['-0', '-0.0'], ['922337203685477.5807', '922337203685477.5807'], ['-922337203685477.5808', '-922337203685477.5808'],
  ])('the amount %s is exact', (written, arg) => expect(cedarValue(money, written)).toEqual(decimal(arg)))

  test.each([
    ['1.00001', /at most four digits/], ['0.000001', /at most four digits/], ['922337203685477.5808', /too large/], ['-922337203685477.5809', /too large/], ['999999999999999999', /too large/],
  ])('the amount %s does not fit, and the message does not quote it', (written, says) => {
    const message = problem(() => cedarValue({ type: 'object', properties: { amount: money } }, { amount: written }))
    expect(message).toMatch(says)
    expect(message).toStartWith('amount: ')
    expect(message).not.toContain(written)
  })

  test('a day, and a moment in UTC to the millisecond', () => {
    expect(cedarValue({ type: 'string', format: 'date' }, '2028-02-29')).toEqual(datetime('2028-02-29'))
    expect(cedarValue({ type: 'string', format: 'date-time' }, '2027-01-31T14:30:00.123987+01:00')).toEqual(datetime('2027-01-31T13:30:00.123Z'))
    expect(cedarMoment('2027-01-31T14:30Z')).toEqual(datetime('2027-01-31T14:30:00.000Z'))
    // one hour later it is the year 10000, which Cedar does not write
    expect(problem(() => cedarMoment('9999-12-31T23:30:00-01:00'))).toContain('cannot compare this moment')
  })

  test('texts, numbers, lists and groups; null is left out', () => {
    const schema: DataSchema = {
      type: 'object',
      properties: {
        name: { type: 'string', nullable: true }, at: { type: 'string', format: 'time' }, count: { type: 'integer' }, urgent: { type: 'boolean' },
        lines: { type: 'array', items: { type: 'object', nullable: true, properties: { price: money, note: { type: 'string', nullable: true } } } },
      },
    }
    expect(cedarValue(schema, { name: null, at: '14:30', count: -3, urgent: false, lines: [{ price: '1.5', note: null }, null, {}] })).toEqual({ at: '14:30', count: -3, urgent: false, lines: [{ price: decimal('1.5') }, {}] })
    expect(cedarValue(schema, { name: 'Zoë 日本 🙂' })).toEqual({ name: 'Zoë 日本 🙂' })
  })

  test('of another type, or a field that nobody named, is no value for a policy', () => {
    const wrong: Array<[DataSchema, Json]> = [
      [money, 1.5], [{ type: 'integer' }, 1.5], [{ type: 'integer' }, 2 ** 53], [{ type: 'integer' }, '1'], [{ type: 'boolean' }, 'true'], [{ type: 'array', items: money }, {}], [{ type: 'object', properties: {} }, []], [{ type: 'string' }, null],
      [{ type: 'object', properties: {} }, { more: 1 }], [{ type: 'object', properties: {} }, JSON.parse('{"__proto__":1}') as Json], [{ type: 'object', properties: { __extn: { type: 'object', properties: {} } } }, { __extn: {} }],
    ]
    for (const [schema, value] of wrong) expect([JSON.stringify(value), problem(() => cedarValue(schema, value))]).toEqual([JSON.stringify(value), expect.not.stringContaining('no problem')])
  })
})
