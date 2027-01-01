import { describe, expect, test } from 'bun:test'
import { AgentSchema, DecimalSchema, DurationSchema, FieldNameSchema, IdSchema, MomentSchema, ObjectDataSchema, OwnerSchema, PACKAGE_LIMITS as L, TitleSchema, characterCount, compareDecimals, durationMs, isTimeZone, readPart } from '../index.ts'
import { long, smallestAgent } from './examples.ts'
import { onlyProblem, places, valid } from './helpers.ts'

describe('ids and names', () => {
  test('small letters, digits and hyphens', () => {
    for (const id of ['a', '0', 'book-refund', 'a--b', 'a-', '2027', long(L.id, 'z')]) valid(IdSchema, id)
    for (const id of ['', '-a', 'Book', 'book_refund', 'bücher', 'a b', 'a/b', '../a', 'a.b', long(L.id + 1)]) expect(places(IdSchema, id)).toEqual([' wrong_value'])
    expect(onlyProblem(IdSchema, 'BookRefund', '')).toContain('"book-refund"')
  })

  test('ids that differ only in case cannot be two ids, because only small letters are possible', () => {
    valid(IdSchema, 'refund')
    expect(onlyProblem(IdSchema, 'Refund', '')).toContain('small letters')
  })

  test('words that JavaScript uses, and names that Windows cannot save', () => {
    for (const word of ['constructor', 'prototype']) expect(onlyProblem(IdSchema, word, '')).toContain('programs use this word')
    expect(places(IdSchema, '__proto__')).toEqual([' wrong_value'])
    for (const word of ['con', 'nul', 'aux', 'prn', 'com1', 'lpt9']) expect(onlyProblem(IdSchema, word, '')).toContain('Windows')
    for (const word of ['constructor', '__proto__', 'prototype', 'toString', 'hasOwnProperty', 'valueOf']) expect(onlyProblem(FieldNameSchema, word, '')).toContain('programs use this word')
  })

  test('the same words as the name of a field in a file', () => {
    // Zod's maps drop "__proto__" without a word, so this is the test that readPart sees it first.
    for (const [name, code] of [['__proto__', 'unknown_field'], ['constructor', 'wrong_value']]) {
      const shape = JSON.parse(`{"type":"object","properties":{"${name}":{"type":"string"}}}`)
      expect(places(ObjectDataSchema, shape)).toEqual([`properties.${name} ${code}`])
      expect(places(AgentSchema, JSON.parse(JSON.stringify(smallestAgent).replace('{', `{"${name}":1,`)))).toEqual([`${name} unknown_field`])
    }
    expect(({} as Record<string, unknown>).polluted).toBeUndefined()
  })

  test('names of fields keep their case', () => {
    for (const name of ['invoiceId', 'sys_id', 'KUNNR', '_x', long(L.fieldName)]) valid(FieldNameSchema, name)
    for (const name of ['', '1a', 'a-b', 'a.b', 'größe', long(L.fieldName + 1)]) expect(places(FieldNameSchema, name)).toEqual([' wrong_value'])
  })

  test('who is responsible', () => {
    for (const owner of ['role:finance-lead', 'person:mia@acme.test', 'person:m.berg']) valid(OwnerSchema, owner)
    for (const owner of ['', 'mia', 'role:', 'role:Finance', 'role:*', 'person:', 'person: mia', 'group:a']) expect(places(OwnerSchema, owner)).toEqual([' wrong_value'])
  })
})

describe('texts', () => {
  test('titles in every script, counted as a person counts them', () => {
    for (const title of ['استرداد أموال العميل', '退款给客户', 'Refund 💶', '👨‍👩‍👧 Family', 'नमस्ते']) valid(TitleSchema, title)
    expect(characterCount('a💶b')).toBe(3)
    valid(TitleSchema, '💶'.repeat(L.title))
    expect(onlyProblem(TitleSchema, '💶'.repeat(L.title + 1), '')).toContain('has 201 characters')
  })

  test('a title is one line, and shows what it is', () => {
    for (const title of ['a\nb', 'a\tb', 'a\u2028b']) expect(onlyProblem(TitleSchema, title, '')).toContain('one line')
    expect(onlyProblem(TitleSchema, 'Pay \u202e00.05\u202c euros', '')).toContain('direction')
    expect(onlyProblem(TitleSchema, '   ', '')).toContain('empty')
    expect(onlyProblem(TitleSchema, 'a\ud83d', '')).toContain('half of a character')
  })

  test('instructions with a null byte are refused, lines and tabs are not', () => {
    const instructions = (value: string) => ({ ...smallestAgent, instructions: value })
    expect(onlyProblem(AgentSchema, instructions('Read it.\u0000Pay.'), 'instructions')).toContain('U+0000 (a null byte) at place 9')
    valid(AgentSchema, instructions('One.\r\n\tTwo.\n\nتعليمات 指示 💶'))
  })
})

describe('amounts, times and moments', () => {
  test('decimals', () => {
    for (const amount of ['0', '0.1', '-12.50', `${long(18, '9')}.999999`]) valid(DecimalSchema, amount)
    for (const amount of ['', '01', '1.', '.5', '1e3', '1,5', '1.1234567', long(19, '9'), 'NaN', 'Infinity', '٣', ' 1']) expect([amount, places(DecimalSchema, amount)]).toEqual([amount, [' wrong_value']])
    expect(onlyProblem(DecimalSchema, 0.1, '')).toContain('Write "0.10".')
    expect(onlyProblem(DecimalSchema, 1e21, '')).toContain('in quotes')
    expect(onlyProblem(DecimalSchema, Number.NaN, '')).toContain('in quotes')
  })

  test('comparing decimals is exact', () => {
    expect(compareDecimals('0.1', '0.10')).toBe(0)
    expect(compareDecimals('999999999999999999.999999', '999999999999999999.999998')).toBe(1)
    expect(compareDecimals('-2', '-1')).toBe(-1)
    expect(compareDecimals('-0.5', '0.5')).toBe(-1)
    expect(compareDecimals('-0', '0')).toBe(0)
  })

  test('durations', () => {
    expect(['30s', '5m', '48h', '30d'].map(durationMs)).toEqual([30_000, 300_000, 172_800_000, 2_592_000_000])
    valid(DurationSchema, `${L.days}d`)
    for (const value of ['', '5', '0h', '1.5h', '-1d', '5 h', '1w', `${L.days + 1}d`]) expect([value, places(DurationSchema, value)]).toEqual([value, [' wrong_value']])
  })

  test('a moment has a time zone', () => {
    for (const value of ['2027-01-31T14:30:00Z', '2028-02-29T00:00+05:30', '2027-01-31T14:30:00.123-08:00']) valid(MomentSchema, value)
    expect(onlyProblem(MomentSchema, '2027-01-31T14:30:00', '')).toContain('"2027-01-31T14:30:00Z"')
    for (const value of ['2027-01-31', '2027-02-30T00:00Z', '2027-01-31T24:00Z', '2027-01-31 14:30Z', '14:30']) expect([value, places(MomentSchema, value)]).toEqual([value, [' wrong_value']])
  })

  test('time zones by their place', () => {
    for (const zone of ['UTC', 'Europe/Berlin', 'America/Argentina/Buenos_Aires']) expect(isTimeZone(zone)).toBe(true)
    for (const zone of ['', 'Mars/Phobos', '+01:00', 'Europe/Berlin ', '../x']) expect([zone, isTimeZone(zone)]).toEqual([zone, false])
  })
})

describe('the shape of data', () => {
  const field = (shape: unknown) => ({ type: 'object', properties: { a: shape } })
  test('every kind of field', () => {
    valid(ObjectDataSchema, {
      type: 'object',
      title: 'Invoice',
      properties: {
        id: { type: 'string', minLength: 1, maxLength: 20 },
        amount: { type: 'string', format: 'decimal', minimum: '0.01', maximum: '5000.00', currency_field: 'currency', sent_as: 'number' },
        currency: { type: 'string', enum: ['EUR', 'USD'] },
        fee: { type: 'string', format: 'decimal', currency: 'EUR' },
        count: { type: 'integer', minimum: 0, maximum: 10, enum: [1, 2], nullable: true },
        paid: { type: 'boolean', description: 'Whether it is paid.' },
        scan: { type: 'string', format: 'file', types: ['application/pdf', 'image/*'], max_bytes: 10_000_000 },
        lines: { type: 'array', minItems: 0, maxItems: 50, items: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'] } },
      },
      required: ['id', 'amount'],
    })
  })

  test('words of JSON Schema that this format does not have', () => {
    expect(onlyProblem(ObjectDataSchema, field({ type: 'number' }), 'properties.a.type')).toContain('"format: decimal"')
    expect(onlyProblem(ObjectDataSchema, field({ type: 'date' }), 'properties.a.type')).toContain('"format: date"')
    expect(onlyProblem(ObjectDataSchema, field({ type: 'string', pattern: 'a+' }), 'properties.a.pattern')).toContain('"enum"')
    expect(places(ObjectDataSchema, field({ $ref: 'https://evil.test/schema.json' }))).toEqual(['properties.a.type missing'])
    expect(places(ObjectDataSchema, { type: 'object', properties: {}, additionalProperties: true })).toEqual(['additionalProperties unknown_field'])
  })

  test('fields that contradict each other', () => {
    expect(places(ObjectDataSchema, { type: 'object', properties: {}, required: ['a'] })).toEqual(['required[0] wrong_value'])
    expect(places(ObjectDataSchema, { ...field({ type: 'string' }), required: ['a', 'a'] })).toEqual(['required[1] wrong_value'])
    expect(places(ObjectDataSchema, field({ type: 'string', currency: 'EUR' }))).toEqual(['properties.a.currency wrong_value'])
    expect(places(ObjectDataSchema, field({ type: 'string', format: 'decimal', currency_field: 'b' }))).toEqual(['properties.a.currency_field wrong_value'])
    expect(places(ObjectDataSchema, field({ type: 'string', format: 'decimal', minimum: '2', maximum: '1' }))).toEqual(['properties.a.minimum wrong_value'])
    expect(places(ObjectDataSchema, field({ type: 'integer', minimum: 2, maximum: 1 }))).toEqual(['properties.a.minimum wrong_value'])
    expect(places(ObjectDataSchema, field({ type: 'string', enum: ['x', 'x'] }))).toEqual(['properties.a.enum[1] wrong_value'])
    expect(places(ObjectDataSchema, field({ type: 'array' }))).toEqual(['properties.a.items missing'])
  })

  test('SQL says for which database it is, and nothing else does', () => {
    expect(onlyProblem(ObjectDataSchema, field({ type: 'string', format: 'sql' }), 'properties.a.database')).toBe('Say which kind of database has to read this SQL: "database" is one of postgres, sqlserver, mysql, mariadb, oracle.')
    expect(onlyProblem(ObjectDataSchema, field({ type: 'string', database: 'postgres' }), 'properties.a.database')).toBe('"database" belongs to SQL. Add "format: sql", or take "database" out.')
    expect(ObjectDataSchema.safeParse(field({ type: 'string', format: 'sql', database: 'mongodb' })).success).toBe(false)
    expect(ObjectDataSchema.safeParse(field({ type: 'string', format: 'sql', database: 'oracle', maxLength: 9 })).success).toBe(true)
  })

  test('what may be said about a file stands beside "format: file" only', () => {
    expect(places(ObjectDataSchema, field({ type: 'string', types: ['image/*'], max_bytes: 5 }))).toEqual(['properties.a.types wrong_value', 'properties.a.max_bytes wrong_value'])
    expect(onlyProblem(ObjectDataSchema, field({ type: 'string', format: 'uri', max_bytes: 5 }), 'properties.a.max_bytes')).toBe('"max_bytes" belongs to a file. Add "format: file", or take "max_bytes" out.')
    const file = (more: object) => places(ObjectDataSchema, field({ type: 'string', format: 'file', ...more }))
    expect([file({ types: [] }), file({ types: ['pdf'] }), file({ max_bytes: 0 }), file({ max_bytes: 100 * 1024 * 1024 + 1 }), file({ currency: 'EUR' })].map((found) => found.length)).toEqual([1, 1, 1, 1, 1])
    expect(file({ max_bytes: 100 * 1024 * 1024 })).toEqual([])
  })
})

test('a value that is no JSON is refused with a sentence, never with an exception', () => {
  for (const value of [undefined, null, 1, 'text', [], new Date(), () => 1, Symbol('x'), 1n, new Map()]) {
    const result = readPart(AgentSchema, value)
    expect(result.ok).toBe(false)
    if (!result.ok) for (const problem of result.problems) expect(problem.message.length).toBeGreaterThan(10)
  }
})
