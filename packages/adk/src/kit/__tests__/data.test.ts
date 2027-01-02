/** The shapes of the kit give the schemas of the format, and the format takes each of them. */
import { describe, expect, test } from 'bun:test'
import { DataSchemaSchema, ObjectDataSchema, readPart } from '@nexgile/agent-spec/schema'
import { boolean, dataOf, date, dateTime, decimal, email, fields, file, fromPerson, integer, list, objectOf, oneOf, optional, text, time, uri, type FieldSpec } from '../data.ts'
import { DescriptionError } from '../entry.ts'

describe('one field', () => {
  const cases: [string, FieldSpec, object][] = [
    ['the word text', 'text', { type: 'string' }],
    ['the word integer', 'integer', { type: 'integer' }],
    ['the word decimal', 'decimal', { type: 'string', format: 'decimal' }],
    ['the word boolean', 'boolean', { type: 'boolean' }],
    ['the word date', 'date', { type: 'string', format: 'date' }],
    ['the word date-time', 'date-time', { type: 'string', format: 'date-time' }],
    ['the word time', 'time', { type: 'string', format: 'time' }],
    ['the word email', 'email', { type: 'string', format: 'email' }],
    ['the word uri', 'uri', { type: 'string', format: 'uri' }],
    ['the word file', 'file', { type: 'string', format: 'file' }],
    ['a text with everything', text({ title: 'Id', description: 'Of the invoice', nullable: true, oneOf: ['a', 'b'], minLength: 1, maxLength: 80 }), { type: 'string', title: 'Id', description: 'Of the invoice', nullable: true, enum: ['a', 'b'], minLength: 1, maxLength: 80 }],
    ['one of some texts', oneOf('open', 'paid'), { type: 'string', enum: ['open', 'paid'] }],
    ['an amount with everything', decimal({ title: 'Total', minimum: '0.01', maximum: '5000.00', currency: 'EUR', sentAs: 'number' }), { type: 'string', title: 'Total', format: 'decimal', minimum: '0.01', maximum: '5000.00', currency: 'EUR', sent_as: 'number' }],
    ['a whole number with everything', integer({ description: 'How many', oneOf: [1, 2, 3], minimum: 1, maximum: 3 }), { type: 'integer', description: 'How many', enum: [1, 2, 3], minimum: 1, maximum: 3 }],
    ['true or false', boolean({ title: 'Allowed' }), { type: 'boolean', title: 'Allowed' }],
    ['a day', date({ nullable: true }), { type: 'string', nullable: true, format: 'date' }],
    ['a moment', dateTime({ title: 'Paid at' }), { type: 'string', title: 'Paid at', format: 'date-time' }],
    ['a time of day', time({ title: 'Opens' }), { type: 'string', title: 'Opens', format: 'time' }],
    ['an address for email', email({ maxLength: 200 }), { type: 'string', format: 'email', maxLength: 200 }],
    ['an address of the web', uri(), { type: 'string', format: 'uri' }],
    ['a file', file({ title: 'Receipt' }), { type: 'string', title: 'Receipt', format: 'file' }],
    ['a file of some kinds', file({ types: ['application/pdf', 'image/*'], maxBytes: 5_000_000 }), { type: 'string', format: 'file', types: ['application/pdf', 'image/*'], max_bytes: 5_000_000 }],
    ['a list of words', list('text', { minItems: 1, maxItems: 5, title: 'Tags' }), { type: 'array', title: 'Tags', items: { type: 'string' }, minItems: 1, maxItems: 5 }],
    ['a list of objects', list({ id: 'text', total: optional('decimal') }), { type: 'array', items: { type: 'object', properties: { id: { type: 'string' }, total: { type: 'string', format: 'decimal' } }, required: ['id'] } }],
    ['fields inside', { id: 'text', when: 'date' }, { type: 'object', properties: { id: { type: 'string' }, when: { type: 'string', format: 'date' } }, required: ['id', 'when'] }],
    ['fields inside with a title', fields({ id: 'text' }, { title: 'Customer', description: 'Who pays', nullable: true }), { type: 'object', properties: { id: { type: 'string' } }, required: ['id'], title: 'Customer', description: 'Who pays', nullable: true }],
    ['a list in a list', list(list('integer')), { type: 'array', items: { type: 'array', items: { type: 'integer' } } }],
  ]
  for (const [name, spec, schema] of cases) {
    test(name, () => {
      expect(dataOf(spec)).toEqual(schema as never)
      expect(readPart(DataSchemaSchema, dataOf(spec))).toMatchObject({ ok: true })
    })
  }

  test('the amount with a field for its currency fits beside that field', () => {
    const shape = objectOf({ total: decimal({ currencyField: 'currency' }), currency: oneOf('EUR', 'USD') })
    expect(shape.properties.total).toEqual({ type: 'string', format: 'decimal', currency_field: 'currency' })
    expect(readPart(ObjectDataSchema, shape)).toMatchObject({ ok: true })
  })
})

describe('an option that a word does not know', () => {
  const message = (run: () => unknown): string => {
    try {
      run()
    } catch (error) {
      if (error instanceof DescriptionError) return error.message
      throw error
    }
    return 'nothing'
  }
  const options = (given: object) => given as never

  test('is refused by every word, with the one that was probably meant', () => {
    expect(message(() => text(options({ maxLenght: 40 })))).toBe('text() has no field "maxLenght". Did you mean "maxLength"? Its fields are: oneOf, minLength, maxLength, title, description, nullable.')
    expect(message(() => decimal(options({ currency: 'EUR', currency_field: 'x' })))).toBe('decimal() has no field "currency_field". Write "currencyField".')
    expect(message(() => decimal(options({ maximun: '500.00' })))).toStartWith('decimal() has no field "maximun". Did you mean "maximum"?')
    expect(message(() => integer(options({ MINIMUM: 1 })))).toBe('integer() has no field "MINIMUM". Write "minimum".')
    expect(message(() => list('text', options({ max: 5 })))).toBe('list() has no field "max". Its fields are: minItems, maxItems, title, description, nullable.')
    expect(message(() => fields({ id: 'text' }, options({ tittle: 'x' })))).toStartWith('fields() has no field "tittle". Did you mean "title"?')
    const words: [string, (given: never) => unknown][] = [['text', text], ['decimal', decimal], ['integer', integer], ['boolean', boolean], ['date', date], ['dateTime', dateTime], ['time', time], ['email', email], ['uri', uri], ['file', file], ['list', (given) => list('text', given)], ['fields', (given) => fields({}, given)]]
    for (const [word, make] of words) expect(message(() => make(options({ strange: 1 })))).toStartWith(`${word}() has no field "strange". Its fields are: `)
    // a file has no length, and a day no values
    expect(message(() => file(options({ maxLength: 5 })))).toBe('file() has no field "maxLength". Its fields are: types, maxBytes, reading, title, description, nullable.')
    expect(message(() => date(options({ oneOf: ['2027-01-01'] })))).toBe('date() has no field "oneOf". Its fields are: title, description, nullable.')
  })

  test('what is no group of options says what to write', () => {
    // as it is written in the kit for Python
    expect(message(() => decimal('EUR' as never))).toBe('The options of decimal() are an object: decimal({ currency: \'EUR\', minimum: \'0.01\' }). This is the text "EUR".')
    expect(message(() => text(40 as never))).toBe('The options of text() are an object: text({ maxLength: 80 }). This is the number 40.')
    expect(message(() => integer(null as never))).toEndWith('This is null.')
    expect(message(() => list('text', ['a'] as never))).toEndWith('This is a list.')
    expect(message(() => list('text', undefined))).toBe('nothing')
  })

  test('oneOf() takes texts, and at least one', () => {
    expect(message(() => oneOf('open', { title: 'State' } as never))).toBe("oneOf() takes the texts that are possible: oneOf('open', 'paid'). One of these is an object. For a title, or for null as a possible value, write text({ oneOf: ['open', 'paid'], title: 'State' }).")
    expect(message(() => oneOf('open', undefined as never))).toContain('One of these is undefined.')
    expect(message(() => oneOf(...([1, 2] as never[])))).toContain('One of these is the number 1.')
    expect(message(() => oneOf())).toContain('Here is none.')
  })

  test('an option that is there and undefined is as one that is not there', () => {
    expect(dataOf(text({ maxLength: undefined }))).toEqual({ type: 'string' })
  })
})

describe('the fields of an input', () => {
  test('every field is needed unless optional stands around it, in the order in which they are written', () => {
    expect(objectOf({ b: 'text', a: optional('decimal'), c: integer() })).toEqual({ type: 'object', properties: { b: { type: 'string' }, a: { type: 'string', format: 'decimal' }, c: { type: 'integer' } }, required: ['b', 'c'] })
  })
  test('without a needed field nothing is written about needed ones, and no field at all is a shape too', () => {
    expect(objectOf({ a: optional(text({ maxLength: 3 })) })).toEqual({ type: 'object', properties: { a: { type: 'string', maxLength: 3 } } })
    expect(objectOf({})).toEqual({ type: 'object', properties: {} })
  })
  test('the same shape gives a value of its own each time, so that nobody changes the schema of another entry', () => {
    const amount = decimal({ currency: 'EUR' })
    const [one, two] = [objectOf({ amount }), objectOf({ amount })]
    ;(one.properties.amount as { currency?: string }).currency = 'USD'
    expect(two.properties.amount).toEqual({ type: 'string', format: 'decimal', currency: 'EUR' })
  })
  test('a word of another language gets the word to write', () => {
    expect(() => objectOf({ amount: 'number' as never })).toThrow("amount: 'number' is no kind of field. Write 'integer' for a whole number, or 'decimal' for an amount.")
    expect(() => objectOf({ name: 'string' as never })).toThrow("name: 'string' is no kind of field. Write 'text'.")
    expect(() => objectOf({ name: 'varchar' as never })).toThrow("The words are: 'text', 'integer', 'decimal', 'boolean', 'date', 'date-time', 'time', 'email', 'uri', 'file', 'openapi', 'iban', 'bic', 'routing-number', 'vat-id', 'gtin'.")
    expect(() => objectOf({ deep: { inner: 'bool' as never } })).toThrow("deep: inner: 'bool' is no kind of field. Write 'boolean'.")
  })
  test('a field that is the person for whom the run works says of what it is, and takes no choice and no null (FIN-7)', () => {
    expect(objectOf({ askedBy: fromPerson('email', { title: 'For', maxLength: 100 }), name: optional(fromPerson('name')) })).toEqual({
      type: 'object', properties: { askedBy: { type: 'string', title: 'For', from_person: 'email', maxLength: 100 }, name: { type: 'string', from_person: 'name' } }, required: ['askedBy'],
    })
    expect(() => fromPerson('phone' as never)).toThrow("fromPerson() takes what the field is of the person: fromPerson('email'), fromPerson('name'), fromPerson('id').")
    expect(() => fromPerson('email', { nullable: true } as never)).toThrow('nullable')
  })
  test('what is no field says what a field is', () => {
    expect(() => objectOf({ tags: ['text'] as never })).toThrow('tags: A field is a word such as \'text\', the result of text(), decimal(), list() and the like, or an object of fields. This is a list: write list(...).')
    expect(() => objectOf({ a: null as never })).toThrow('This is null.')
    expect(() => objectOf({ a: 5 as never })).toThrow('This is number.')
    expect(() => objectOf('text' as never)).toThrow('The fields of an input or an output are written as an object')
    expect(() => objectOf(text() as never)).toThrow("The fields of an input or an output are an object of fields: { invoiceId: 'text' }, or fields({ invoiceId: 'text' }, { title: 'One invoice' }). This is one field of the kind text.")
    expect(() => objectOf(list('text') as never)).toThrow('This is one field of the kind array.')
  })
  test('the fields as a whole can have a title, a description, and null as a value', () => {
    expect(objectOf(fields({ id: 'text', note: optional('text') }, { title: 'One invoice', description: 'By its number.', nullable: false }))).toEqual({
      type: 'object', title: 'One invoice', description: 'By its number.', nullable: false, properties: { id: { type: 'string' }, note: { type: 'string' } }, required: ['id'],
    })
    // without words about the whole it is the same as the fields alone
    expect(objectOf(fields({ id: 'text' }))).toEqual(objectOf({ id: 'text' }))
    // a value of its own each time
    const whole = fields({ id: 'text' }, { title: 'A' })
    objectOf(whole).title = 'B'
    expect(objectOf(whole).title).toBe('A')
  })
  test('a name that every object has is a field like any other', () => {
    const shape = objectOf({ constructor: 'text', toString: optional('integer'), __proto__: 'date' } as never)
    expect(Object.keys(shape.properties).sort()).toEqual(['constructor', 'toString'])
    expect(shape.required).toEqual(['constructor'])
  })
})
