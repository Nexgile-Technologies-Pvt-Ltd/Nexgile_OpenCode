import { checkData, type DataSchema, jsonSchemaOf, plainData, TEXT_FORMATS } from '@nexgile/agent-spec/schema'
import { isValid, randomFrom, schemaOf, valueOf } from '@nexgile/agent-spec/testing'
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

  test('a text with the character 0, where the model got the escape of a letter wrong, and with half of an emoji: the field is named', () => {
    const shape = compileSchema({ type: 'object', properties: { to: { type: 'string' }, lines: { type: 'array', items: { type: 'string' } } } })
    const said = (text: string) => {
      const reading = readAnswer(text, shape)
      return reading.ok ? 'taken' : reading.message
    }
    const wrong = (place: string) => `The answer does not fit the output schema:\n- ${place}: has the character 0 or half of a character in it, which no text can have. Write each letter as itself, and not as an escape`
    expect(said('{"to":"M\\u0000fcller"}')).toBe(wrong('to'))
    expect(said('{"to":"M\\u00fcller","lines":["a","b \\ud83d"]}')).toBe(wrong('lines.1'))
    expect(said('{"to":"M\\u00fcller \\ud83d\\ude00","lines":["\\\\u0000"]}')).toBe('taken')
    const alone = readAnswer('"a\\u0000"', compileSchema({ type: 'string' }))
    expect(alone.ok ? '' : alone.message).toContain('- the text: has the character 0')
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

describe('what fits the schema of a package', () => {
  /** Whether a text fits as an answer, and what the package says of it alone. */
  const both = (schema: DataSchema, value: string) => [readAnswer(JSON.stringify(value), compileSchema(jsonSchemaOf(schema)), schema).ok, checkData(schema, plainData(schema, value)).length === 0]

  test('is an answer, in every form that a text can have', () => {
    const texts = [
      '14:30', '14:30:05', '14:30:05.5', '24:00', '9:15', '14:30:00Z', '14:30+01:00', '2027-03-31', '2027-02-30', '0001-01-01', '2027-03-31T09:30Z', '2027-03-31T09:30:00+02:00', '2027-03-31T09:30:00.123456789Z', '2027-03-31T09:30:00',
      'select 1', 'select 1 from', '{"openapi":"3.1.0","info":{"title":"T","version":"1"},"paths":{}}', 'mia@example.com', 'mia@münchen.example', 'müller@example.com', 'mia@example', 'mia', 'https://acme.test/a', 'https://acme.test/größe', 'https://acme.test/a b', 'urn:isbn:1', '/a', '12.50', '-0.10', '1.', '1e3', 'file-1', '',
    ]
    let fitting = 0
    for (const format of TEXT_FORMATS)
      for (const text of texts) {
        const [isAnswer, fits] = both({ type: 'string', format }, text)
        expect([format, text, isAnswer]).toEqual([format, text, fits])
        if (fits) fitting++
      }
    expect(fitting).toBeGreaterThan(30)
    expect(both({ type: 'string', format: 'time' }, '14:30')).toEqual([true, true])
  })

  test('SQL and a document are wrong around a sign too, and right with one in them', () => {
    const shape: DataSchema = { type: 'object', properties: { list: { type: 'array', items: { type: 'string', format: 'sql', database: 'postgres' } }, contract: { type: 'string', format: 'openapi' }, mail: { type: 'string', format: 'email' } } }
    const read = (value: object) => { const reading = readAnswer(JSON.stringify(value), compileSchema(jsonSchemaOf(shape)), shape); return reading.ok ? null : reading.message.split('\n').slice(1) }
    expect(read({ list: ["select id from t where mail = '[email 1 kfzqt]' and iban = [iban 2 kfzqt]"], contract: 'openapi: 3.1.0\ninfo: { title: "[name 1 kfzqt]", version: "1" }\npaths: {}', mail: '[email 1 kfzqt]' })).toBeNull()
    expect(read({ list: ['select 1', "select id form t where mail = '[email 1 kfzqt]'"], contract: 'openapi: 3.1.0\ninfo: { title: "[name 1 kfzqt]" }\npaths: {}' })).toEqual([
      '- contract: info: The field "version" is missing.',
      '- list.1: Line 1, place 16: Here has to be the end of the statement, and there is a name.',
    ])
    expect(read({ list: ['select id from t limit'] })).toHaveLength(1)
  })

  test('an account number: groups of four are taken, a sign stays, and for a wrong digit the agent hears what to do', () => {
    const shape: DataSchema = { type: 'object', properties: { account: { type: 'string', format: 'iban' }, parts: { type: 'array', items: { type: 'string', format: 'gtin' } } } }
    const read = (value: object) => readAnswer(JSON.stringify(value), compileSchema(jsonSchemaOf(shape)), shape)
    expect(read({ account: 'IBAN: DE89 3704 0044 0532 0130 00', parts: ['4 006381 333931'] })).toMatchObject({ ok: true, value: { account: 'DE89370400440532013000', parts: ['4006381333931'] } })
    expect(read({ account: '[iban 1 kfzqt]' })).toMatchObject({ ok: true, value: { account: '[iban 1 kfzqt]' } })
    const wrong = read({ account: 'DE89 3704 0044 0532 0138 00', parts: ['4006381333932'] })
    expect(wrong.ok ? [] : wrong.message.split('\n').slice(1)).toEqual([
      '- account: The check digits of this IBAN do not fit, so at least one digit or letter in it is wrong. Look at it again where it comes from, or ask for it again. Nobody can work out which one it is.',
      '- parts.0: The check digit of this article number does not fit, so at least one digit or letter in it is wrong. Look at it again where it comes from, or ask for it again. Nobody can work out which one it is.',
    ])
  })

  test('is an answer, for made-up schemas and values', () => {
    let count = 0
    for (let seed = 1; seed <= 2_000; seed++) {
      const random = randomFrom(seed)
      const schema = schemaOf(random, 2)
      const value = valueOf(schema, random)
      if (!isValid(schema, value)) continue
      count++
      expect([seed, readAnswer(JSON.stringify(value), compileSchema(jsonSchemaOf(schema)), schema)]).toEqual([seed, { ok: true, value }])
    }
    expect(count).toBeGreaterThan(1_000)
  })
})
