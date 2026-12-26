import { describe, expect, test } from 'bun:test'
import { compileSchema, readAnswer, schemaErrors } from '../answer.ts'

const refund = compileSchema({
  type: 'object',
  properties: {
    decision: { type: 'string', enum: ['refund', 'reject'] },
    amount: { type: 'string', pattern: '^[0-9]+\\.[0-9]{2}$' },
    notes: { type: 'array', items: { type: 'string' } },
  },
  required: ['decision', 'amount'],
  additionalProperties: false,
})

const good = { decision: 'refund', amount: '12.50' }

test('an answer that goes deeper than anything looks does not fit, also where the schema takes everything', () => {
  const nested = (levels: number): string => `{"a":${'['.repeat(levels - 1)}${']'.repeat(levels - 1)}}`
  expect(readAnswer(nested(200), compileSchema({})).ok).toBe(true)
  for (const levels of [201, 20_000]) {
    expect(readAnswer(nested(levels), compileSchema({}))).toEqual({ ok: false, problem: 'wrong_shape', message: 'The answer does not fit the output schema:\n- the answer: has more than 200 lists and objects in each other' })
  }
})

function problemOf(text: string) {
  const reading = readAnswer(text, refund)
  return reading.ok ? 'none' : reading.problem
}

describe('an answer that counts', () => {
  test('one JSON value, with white space around it', () => {
    expect(readAnswer(`\n  ${JSON.stringify(good)}  \n`, refund)).toEqual({ ok: true, value: good })
  })

  test.each(['json', '', 'JSON'])('one JSON value in one Markdown fence (%p)', (language) => {
    expect(readAnswer(`\`\`\`${language}\n${JSON.stringify(good, null, 2)}\n\`\`\``, refund)).toEqual({ ok: true, value: good })
  })

  test('texts with braces, quotes, Arabic, Chinese and an emoji stay as they are', () => {
    const value = { ...good, notes: ['{"decision":"reject"}', 'قال "نعم"', '退款 🧾', '``` ```'] }
    expect(readAnswer(JSON.stringify(value), refund)).toEqual({ ok: true, value })
  })

  test('a schema for plain text, a number, a list or null', () => {
    expect(readAnswer('"yes"', compileSchema({ type: 'string' }))).toEqual({ ok: true, value: 'yes' })
    expect(readAnswer('0', compileSchema({ type: 'integer' }))).toEqual({ ok: true, value: 0 })
    expect(readAnswer('[]', compileSchema({ type: 'array' }))).toEqual({ ok: true, value: [] })
    expect(readAnswer('null', compileSchema({ type: 'null' }))).toEqual({ ok: true, value: null })
  })
})

describe('an answer that does not count', () => {
  test.each(['', '   \n', '```json\n```', '```\n\n```'])('empty: %p', (text) => {
    expect(problemOf(text)).toBe('empty')
  })

  test.each([
    `${JSON.stringify(good)}\n${JSON.stringify({ ...good, amount: '99.00' })}`,
    `${JSON.stringify(good)}${JSON.stringify(good)}`,
    `\`\`\`json\n${JSON.stringify(good)}\n\`\`\`\n\`\`\`json\n${JSON.stringify(good)}\n\`\`\``,
  ])('two answers: %p', (text) => {
    expect(problemOf(text)).toBe('several_answers')
  })

  test.each([
    'I would refund it.',
    `Here is the answer: ${JSON.stringify(good)}`,
    `${JSON.stringify(good)} I hope this helps.`,
    '{"decision": "refund", "amount": "12.5',
    "{'decision': 'refund'}",
    '{"decision": "refund", "amount": "12.50",}',
    'NaN',
    'undefined',
  ])('no JSON, or text around it: %p', (text) => {
    expect(problemOf(text)).toBe('not_json')
  })

  test('the wrong shape names each field, and never the value of a converted type', () => {
    const reading = readAnswer('{"decision":"maybe","amount":12.5,"extra":true}', refund)
    expect(reading.ok).toBe(false)
    if (reading.ok) return
    expect(reading.problem).toBe('wrong_shape')
    expect(reading.message).toContain('decision')
    expect(reading.message).toContain('amount')
    expect(reading.message).toContain('extra')
  })

  test('a number for a text is refused and not converted', () => {
    expect(problemOf('{"decision":"refund","amount":12.50}')).toBe('wrong_shape')
  })

  test('null, and a list where an object has to be', () => {
    expect(problemOf('null')).toBe('wrong_shape')
    expect(problemOf(`[${JSON.stringify(good)}]`)).toBe('wrong_shape')
  })

  test('a thousand mistakes come back as ten lines', () => {
    const list = compileSchema({ type: 'array', items: { type: 'string' } })
    const lines = schemaErrors(list, Array.from({ length: 1000 }, (_, index) => index))
    expect(lines).toHaveLength(11)
    expect(lines.at(-1)).toBe('and 990 more')
  })
})

test('an output schema with a reference that names nothing is an error of the package', () => {
  expect(() => compileSchema({ $ref: '#/$defs/missing' })).toThrow()
})
