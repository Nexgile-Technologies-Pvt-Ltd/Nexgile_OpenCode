import { describe, expect, test } from 'bun:test'
import { checkAnswer, checkData, fitAnswer, fitData, jsonSchemaOf, plainData, sentData, withNulls, type DataSchema, type ObjectData } from '../index.ts'

const invoice: DataSchema = {
  type: 'object',
  properties: {
    id: { type: 'string', minLength: 1, maxLength: 5 },
    amount: { type: 'string', format: 'decimal', minimum: '0.01', maximum: '5000.00', currency: 'EUR', sent_as: 'number' },
    status: { type: 'string', enum: ['open', 'paid'] },
    count: { type: 'integer', minimum: 0, maximum: 10, nullable: true },
    paid: { type: 'boolean' },
    lines: { type: 'array', maxItems: 2, items: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'] } },
  },
  required: ['id'],
}
const places = (value: unknown, schema: DataSchema = invoice) => checkData(schema, value).map((problem) => `${problem.path.join('.')} ${problem.code}`)

describe('checking what goes in', () => {
  test('a value that fits', () => {
    expect(places({ id: 'a', amount: '5000.00', status: 'paid', count: null, paid: true, lines: [{ text: 'x' }] })).toEqual([])
    expect(places({ id: '💶💶💶💶💶' })).toEqual([])
  })

  test('each kind of mistake at its place', () => {
    expect(places({})).toEqual(['id missing'])
    expect(places({ id: undefined })).toEqual(['id missing'])
    expect(places({ id: null })).toEqual(['id wrong_type'])
    expect(places({ id: '', amount: '5000.01', status: 'gone', count: 11, paid: 'true', lines: [{}, { text: 1 }] })).toEqual(['id wrong_value', 'amount wrong_value', 'status wrong_value', 'count wrong_value', 'paid wrong_type', 'lines.0.text missing', 'lines.1.text wrong_type'])
    expect(places({ id: 'a', lines: [{ text: 'a' }, { text: 'b' }, { text: 'c' }] })).toEqual(['lines wrong_value'])
    expect(places({ id: 'a', count: 1.5 })).toEqual(['count wrong_type'])
    expect(places({ id: 'a', count: Number.NaN })).toEqual(['count wrong_type'])
    for (const value of [null, undefined, [], 'text', 1]) expect(places(value)).toEqual([' wrong_type'])
  })

  test('a field too many is refused, and names that every object has are not fields', () => {
    expect(places({ id: 'a', extra: 1 })).toEqual(['extra unknown_field'])
    expect(places(JSON.parse('{"id":"a","__proto__":{"paid":true}}'))).toEqual(['__proto__ unknown_field'])
    expect(places({}, { type: 'object', properties: { toString2: { type: 'string' } }, required: ['toString2'] })).toEqual(['toString2 missing'])
  })

  test('an amount as a number says what to write', () => {
    expect(checkData(invoice, { id: 'a', amount: 0.1 })[0]!.message).toContain('Write "0.10".')
    expect(places({ id: 'a', amount: '1e3' })).toEqual(['amount wrong_value'])
  })

  test('a number that has lost its last digits is never said again, as the one that was meant', () => {
    const said = (value: unknown) => checkData(invoice, { id: 'a', ...(value as object) }).map(({ message }) => message)
    // what is left of 1234567890123456.78, and of 1234567890123456789
    expect(said({ amount: JSON.parse('1234567890123456.78') })).toEqual(['An amount is a text, so that no digit is lost.'])
    expect(said({ count: JSON.parse('1234567890123456789') })).toEqual(['Here has to be a whole number of at most 15 digits, and this one has more.'])
    // with its digits it comes as a text
    expect(said({ count: '1234567890123456789' })).toEqual(['Here has to be a whole number of at most 15 digits, not 1234567890123456789.'])
    expect(said({ count: '12' })).toEqual(['Here has to be a whole number, not a text.'])
    expect(said({ amount: 123456789012.5 })[0]).toContain('Write "123456789012.50".')
  })

  test('formats', () => {
    const format = (name: string, value: string) => places(value, { type: 'string', format: name as never }).length === 0
    expect(['2028-02-29', '2027-02-29', '1.2.2027'].map((value) => format('date', value))).toEqual([true, false, false])
    expect(['2027-01-01T10:00:00Z', '2027-01-01T10:00:00'].map((value) => format('date-time', value))).toEqual([true, false])
    expect(['14:30', '24:00', '9:00'].map((value) => format('time', value))).toEqual([true, false, false])
    expect(['mia@acme.test', 'mia', 'a@b', '@acme.test', 'a b@acme.test'].map((value) => format('email', value))).toEqual([true, false, false, false, false])
    expect(['https://acme.test/a', '/a', 'acme'].map((value) => format('uri', value))).toEqual([true, false, false])
  })

  test('SQL and an OpenAPI document, with the place of the mistake', () => {
    const query: DataSchema = { type: 'object', properties: { query: { type: 'string', format: 'sql', database: 'sqlserver', maxLength: 40 }, contract: { type: 'string', format: 'openapi' } } }
    expect(checkData(query, { query: 'select top 5 id from orders', contract: 'openapi: 3.1.0\ninfo: { title: T, version: "1" }\npaths: {}' })).toEqual([])
    expect(checkData(query, { query: 'select id from orders limit 5', contract: 'openapi: 3.1.0\npaths: {}' })).toEqual([
      { path: ['query'], code: 'wrong_value', message: 'Line 1, place 29: Here has to be the end of the statement, and there is a number. This is SQL Server. Write TOP (10) after SELECT, or ORDER BY … OFFSET 0 ROWS FETCH NEXT 10 ROWS ONLY.' },
      { path: ['contract'], code: 'wrong_value', message: 'At the top: The field "info" is missing.' },
    ])
    expect(places({ query: `select ${'a, '.repeat(20)}b from t` }, query)).toEqual(['query wrong_value'])
    expect(jsonSchemaOf(query).properties).toEqual({
      query: { type: 'string', maxLength: 40, description: 'SQL that SQL Server can read, and nothing around it.' },
      contract: { type: 'string', description: 'An OpenAPI document of version 3.0, 3.1 or 3.2 as YAML or JSON, and nothing around it.' },
    })
  })

  test('a very long text with many @ ends at once', () => {
    const started = performance.now()
    expect(places('a@'.repeat(500_000), { type: 'string', format: 'email' })).toEqual([' wrong_value'])
    expect(places(`${'1,'.repeat(200_000)}x`, { type: 'string', format: 'decimal' })).toEqual([' wrong_value'])
    expect(performance.now() - started).toBeLessThan(1_000)
  })

  test('at most 50 problems', () => {
    expect(places(Array.from({ length: 1_000 }, () => 1), { type: 'array', items: { type: 'string' } })).toHaveLength(50)
  })
})

describe('fitting what comes back', () => {
  test('other fields are left out, also inside, and an amount becomes a text', () => {
    expect(fitData(invoice, { id: 'a', amount: 120.5, secret: 'x', lines: [{ text: 'x', price: 3 }] })).toEqual({ ok: true, value: { id: 'a', amount: '120.5', lines: [{ text: 'x' }] } })
  })

  test('a number only where the schema says so, and never with lost digits', () => {
    const plain: DataSchema = { type: 'string', format: 'decimal' }
    expect(fitData(plain, 1).ok).toBe(false)
    expect(fitData({ ...plain, sent_as: 'number' }, 1e21).ok).toBe(false)
    expect(fitData({ ...plain, sent_as: 'number' }, 0.1 + 0.2).ok).toBe(false)
    expect(fitData({ ...plain, sent_as: 'number', maximum: '1' }, 2).ok).toBe(false)
  })

  test('the value that was given is not changed', () => {
    const value = { id: 'a', extra: 1 }
    fitData(invoice, value)
    expect(value).toEqual({ id: 'a', extra: 1 })
  })
})

describe('what goes to a system', () => {
  const number: DataSchema = { type: 'string', format: 'decimal', sent_as: 'number' }

  test('an amount becomes a JSON number only where the schema says so, also inside a list', () => {
    const lines: DataSchema = { type: 'object', properties: { total: { type: 'string', format: 'decimal' }, note: { type: 'string' }, prices: { type: 'array', items: { ...number, nullable: true } } } }
    expect(sentData(lines, { total: '120.50', note: '7', prices: ['120.50', '-0.01', null, '0'] })).toEqual({ ok: true, value: { total: '120.50', note: '7', prices: [120.5, -0.01, null, 0] } })
    expect(sentData(invoice, { id: 'a', amount: '5000.00' })).toEqual({ ok: true, value: { id: 'a', amount: 5000 } })
  })

  test('a number that would lose a digit is never sent, and each other one comes back as it was', () => {
    for (const [amount, sent] of [['0.1', 0.1], ['999999999.999999', 999999999.999999], ['9007199254740991', 9007199254740991], ['-0.000001', -0.000001], ['100000000000000000', 1e17]] as const) {
      expect(sentData(number, amount)).toEqual({ ok: true, value: sent })
      expect(checkData(number, (fitData(number, sent) as { value: string }).value)).toEqual([])
    }
    for (const amount of ['9007199254740993', '123456789012345678', '12345678901234.123456', '999999999999999999.999999']) {
      expect(sentData(number, amount)).toMatchObject({ ok: false, problems: [{ path: [], code: 'wrong_value' }] })
    }
  })

  test('a value that does not fit is refused as everywhere', () => {
    expect(sentData(invoice, { id: 'a', amount: '5000.01' }).ok).toBe(false)
    expect(sentData(invoice, { id: 'a', extra: 1 }).ok).toBe(false)
    expect(sentData(invoice, { id: 'a', amount: 12 }).ok).toBe(false)
  })
})

test('what somebody left empty is null where it has to be there and may be null, and nowhere else', () => {
  const text = { type: 'string' } as const
  const inner: ObjectData = { type: 'object', properties: { id: text, note: { ...text, nullable: true } }, required: ['id', 'note'] }
  const schema: ObjectData = { type: 'object', properties: { id: text, manager: { ...text, nullable: true }, more: { ...text, nullable: true }, sender: inner, buyer: { ...inner, nullable: true }, list: { type: 'array', items: inner } }, required: ['id', 'manager', 'buyer'] }
  expect(withNulls(schema, {})).toEqual({ manager: null, buyer: null })
  expect(withNulls(schema, { manager: 'Ada', sender: { id: 'x' }, buyer: { note: 'y' }, list: [{ id: 'z' }], other: { a: 1 } })).toEqual({ manager: 'Ada', sender: { id: 'x', note: null }, buyer: { note: 'y' }, list: [{ id: 'z' }], other: { a: 1 } })
  expect(withNulls(schema, { buyer: null, manager: null })).toEqual({ buyer: null, manager: null })
})

test('plain JSON Schema for a model', () => {
  expect(jsonSchemaOf(invoice)).toEqual({
    type: 'object',
    properties: {
      id: { type: 'string', minLength: 1, maxLength: 5 },
      amount: { type: 'string', pattern: '^-?(0|[1-9][0-9]{0,17})(\\.[0-9]{1,6})?$', description: 'An exact amount as text, such as "120.00", in EUR, at least 0.01, at most 5000.00.' },
      status: { type: 'string', enum: ['open', 'paid'] },
      count: { type: ['integer', 'null'], minimum: 0, maximum: 10 },
      paid: { type: 'boolean' },
      lines: { type: 'array', maxItems: 2, items: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'], additionalProperties: false } },
    },
    required: ['id'],
    additionalProperties: false,
  })
  expect(jsonSchemaOf({ type: 'string', enum: ['a'], nullable: true })).toEqual({ type: ['string', 'null'], enum: ['a', null] })
  expect(jsonSchemaOf({ type: 'string', format: 'date' })).toEqual({ type: 'string', format: 'date' })
  // "time" in JSON Schema has a zone: whoever keeps to it could never fill in such a field
  const time = jsonSchemaOf({ type: 'string', format: 'time', description: 'When the shop opens.' })
  expect(time).toEqual({ type: 'string', pattern: expect.any(String), description: 'When the shop opens. A time of day such as "14:30", without a time zone.' })
  for (const value of ['14:30', '09:15:30', '09:15:30.5', '24:00', '9:15', '14:30:00Z', '']) expect([value, new RegExp(time.pattern as string).test(value)]).toEqual([value, checkData({ type: 'string', format: 'time' }, value).length === 0])
})

describe('a number with check digits', () => {
  const [RIGHT, WRONG, SPACED] = ['DE89370400440532013000', 'DE89370400440532013800', 'de89 3704 0044 0532 0130 00']
  const PAYMENT: ObjectData = {
    type: 'object',
    properties: {
      account: { type: 'string', format: 'iban' }, bank: { type: 'string', format: 'bic', nullable: true }, others: { type: 'array', items: { type: 'object', properties: { vat: { type: 'string', format: 'vat-id' } }, required: ['vat'] } },
      short: { type: 'string', format: 'iban', maxLength: 20 }, one: { type: 'string', format: 'iban', enum: [RIGHT] }, note: { type: 'string' },
    },
    required: ['account'],
  }

  test('is refused when a digit is wrong, wherever it stands, and a right one in groups is told how to write it', () => {
    expect(checkData(PAYMENT, { account: RIGHT, bank: null, others: [{ vat: 'DE123456788' }], note: WRONG })).toEqual([])
    expect(checkData(PAYMENT, { account: WRONG, bank: 'BANKDEFF', others: [{ vat: 'DE123456788' }, { vat: 'DE123456789' }] }).map(({ path, code }) => [path.join('.'), code])).toEqual([['account', 'wrong_value'], ['others.1.vat', 'wrong_value']])
    expect(checkData(PAYMENT, { account: SPACED })[0]!.message).toBe(`Write this IBAN without spaces and other signs: "${RIGHT}".`)
    expect(checkData(PAYMENT, { account: 89 })[0]!.message).toBe('Here has to be a text, not a number.')
    expect(checkData(PAYMENT, { account: null })[0]!.code).toBe('wrong_type')
  })
  test('what may be said of a hidden one names no digit, no place and no country', () => {
    const [problem] = checkData(PAYMENT, { account: 'DE89370400440532O13000' })
    expect(problem!.message).toContain('at place 17')
    expect(problem!.whenHidden).toBe('the hidden value is not a right IBAN: at least one digit or letter in it is wrong. Ask for it again, and never guess it.')
  })
  test('has one spelling in a run, in which its length and its choices are counted too', () => {
    expect(fitData(PAYMENT, { account: SPACED, others: [{ vat: 'USt-IdNr. DE 123 456 788' }], one: SPACED, extra: 1 })).toEqual({ ok: true, value: { account: RIGHT, others: [{ vat: 'DE123456788' }], one: RIGHT } })
    expect(sentData(PAYMENT, { account: SPACED })).toEqual({ ok: true, value: { account: RIGHT } })
    expect(fitData(PAYMENT, { account: WRONG }).ok).toBe(false)
    expect(fitData(PAYMENT, { account: RIGHT, short: RIGHT }).ok).toBe(false)
  })
  test('a wrong one in the record of a system stays there as it is, and its other rules still hold', () => {
    expect(fitAnswer(PAYMENT, { account: WRONG, others: [{ vat: 'none' }, { vat: 'DE 123456788' }], bank: '' })).toEqual({ ok: true, value: { account: WRONG, others: [{ vat: 'none' }, { vat: 'DE123456788' }], bank: '' } })
    expect(fitAnswer(PAYMENT, { account: WRONG, short: 'x'.repeat(21) }).ok).toBe(false)
    expect(fitAnswer(PAYMENT, { account: 7 }).ok).toBe(false)
    expect(checkAnswer(PAYMENT, { account: WRONG, others: [{ vat: 'none' }] })).toEqual([])
    expect(checkAnswer(PAYMENT, { account: WRONG, extra: 1 }).map(({ code }) => code)).toEqual(['unknown_field'])
  })
  test('the sign of a hidden value is taken, and a text that only looks a bit like one is not', () => {
    for (const sign of ['[iban 1 kfzqt]', '[bank account 12 abcde]', '[iban 3.1 kfzqt]']) expect(checkData(PAYMENT, { account: sign })).toEqual([])
    for (const text of ['[iban]', '[iban 1 kfzqt] ', '[IBAN 1 kfzqt]', '[iban 1 kfzqt][iban 2 kfzqt]', `${WRONG} [iban 1 kfzqt]`]) expect([text, checkData(PAYMENT, { account: text }).length]).toEqual([text, 1])
  })
  test('the same value with one spelling, and the value itself when there is nothing to change', () => {
    const right = { account: RIGHT, others: [{ vat: 'DE123456788' }], note: SPACED, extra: SPACED }
    expect(plainData(PAYMENT, right)).toBe(right)
    expect(plainData(PAYMENT, { ...right, account: SPACED, others: [{ vat: 'de 123456788' }] })).toEqual(right)
    const wrong = { account: `${WRONG} `, others: 'none' as unknown as [] }
    expect(plainData(PAYMENT, wrong)).toBe(wrong)
    expect(plainData({ type: 'array', items: { type: 'string', format: 'iban' } }, [RIGHT, SPACED, WRONG])).toEqual([RIGHT, RIGHT, WRONG])
  })
  test('a model reads what it is in the words of the field, because its program knows no such format', () => {
    const { properties } = jsonSchemaOf({ type: 'object', properties: { account: { type: 'string', format: 'iban', description: 'Of the supplier.' }, bank: { type: 'string', format: 'bic', nullable: true } } }) as { properties: Record<string, { format?: string; description: string }> }
    expect(properties.account!.format).toBeUndefined()
    expect(properties.account!.description).toBe('Of the supplier. An IBAN without spaces. Its check digits are checked, so copy it sign by sign and never fill in one that you cannot read.')
    expect(properties.bank!.description).toContain('A BIC with 8 or 11 letters and digits')
  })
})
