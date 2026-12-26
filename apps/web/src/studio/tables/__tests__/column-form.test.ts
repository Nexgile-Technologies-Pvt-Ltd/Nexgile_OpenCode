/** What somebody writes about a column, and what becomes of it in the file (#1475). */
import { describe, expect, test } from 'bun:test'
import { DataSchemaSchema, PACKAGE_LIMITS, type DataSchema } from '@nexgile/agent-spec/schema'
import { columnsOf, type TableColumn } from '@nexgile/agent-spec/tables'
import { amountsWith, COLUMN_TYPES, formOf, hasRoom, newForm, readForm, typeOf } from '../column-form'
import { fieldNameFrom } from '@nexgile/agent-spec/edit'
import { madeUp } from './made-up'

const columns = columnsOf(madeUp().rule)
const column = (schema: DataSchema, name = 'field'): TableColumn => ({ kind: 'input', name, title: schema.title ?? name, schema, isRequired: true })

describe('the name of a column', () => {
  test('follows from what people call it', () => {
    const none = new Set<string>()
    expect(['Invoice amount', 'amount', 'Größe des Kunden', '  2nd reason ', 'customerId', 'VAT-ID', '金额', '🙂', 'constructor'].map((title) => fieldNameFrom(title, none)))
      .toEqual(['invoiceAmount', 'amount', 'grosseDesKunden', 'field', 'customerId', 'vatId', 'field', 'field', 'field'])
    expect(fieldNameFrom('Country', new Set(['country', 'country2']))).toBe('country3')
  })

  test('is taken by another column of the same kind only, and has to be one that an expression can use', () => {
    const read = (name: string | null, kind: 'input' | 'output' = 'input', title = 'Another') => readForm({ ...newForm(kind), title, name }, columns, null)
    expect(read('amount').wrong).toEqual({ name: 'taken' })
    expect(read('amount', 'output').wrong).toEqual({})
    expect(read(null, 'input', 'Amount').column.name).toBe('amount2')
    expect(read('').wrong).toEqual({ name: 'empty' })
    expect(read('my name').wrong.name).toHaveProperty('message')
    expect(read(null, 'input', ' ').wrong).toEqual({ title: 'empty' })
    // a column does not stand in its own way
    expect(readForm(formOf(columns[1]!), columns, columns[1]!).wrong).toEqual({})
  })
})

describe('what can stand in a column', () => {
  test('every type of the form is one that the format takes, and is read as the same type again', () => {
    for (const type of COLUMN_TYPES) {
      const { column: said, wrong } = readForm({ ...newForm('input'), title: 'It', type, values: 'DE\n AT \n\nDE', currency: 'eur' }, columns, null)
      expect(wrong).toEqual({})
      expect(DataSchemaSchema.safeParse(said.schema).success).toBe(true)
      expect(typeOf(said.schema)).toBe(type)
    }
    expect(readForm({ ...newForm('input'), title: 'Land', type: 'choice', values: 'DE\n AT \n\nDE' }, columns, null).column.schema).toEqual({ type: 'string', enum: ['DE', 'AT'], title: 'Land' })
    expect(readForm({ ...newForm('input'), title: 'Sum', type: 'amount', currency: ' eur' }, columns, null).column.schema).toEqual({ type: 'string', format: 'decimal', currency: 'EUR', title: 'Sum' })
  })

  test('a mistake stands at its field', () => {
    const wrong = (form: Partial<ReturnType<typeof newForm>>) => readForm({ ...newForm('input'), title: 'It', ...form }, columns, null).wrong
    expect(wrong({ type: 'choice', values: ' \n ' })).toEqual({ values: 'empty' })
    expect(wrong({ type: 'choice', values: 'x'.repeat(PACKAGE_LIMITS.value + 1) })).toHaveProperty('values.message')
    expect(wrong({ type: 'choice', values: Array.from({ length: PACKAGE_LIMITS.choices + 1 }, (_, index) => `v${index}`).join('\n') })).toHaveProperty('values.message')
    expect(wrong({ type: 'amount', currency: 'EU' })).toHaveProperty('currency.message')
    expect(wrong({ title: 'x'.repeat(PACKAGE_LIMITS.title + 1), name: 'x' })).toHaveProperty('title.message')
    // what stood in a field of another type is no mistake
    expect(wrong({ type: 'text', currency: 'EU', values: '' })).toEqual({})
  })

  test('nothing changed is the same column, letter for letter, also of a type that the form does not know', () => {
    const schemas: DataSchema[] = [
      { type: 'string', maxLength: 5, description: 'x' }, { type: 'string', enum: ['a', 'b'], title: 'Letter' }, { type: 'string', format: 'decimal', minimum: '0.01', currency: 'EUR', sent_as: 'number' },
      { type: 'string', format: 'decimal', currency_field: 'unit' }, { type: 'array', items: { type: 'string' }, maxItems: 3 }, { type: 'object', properties: { a: { type: 'integer' } } }, { type: 'integer', enum: [1, 2] },
      { type: 'integer', minimum: 1, nullable: true }, { type: 'string', format: 'time' }, { type: 'string', format: 'email', title: 'Mail' }, { type: 'boolean' }, { type: 'string', format: 'date-time' },
    ]
    for (const schema of schemas) {
      const one = column(schema)
      const { column: said, wrong } = readForm(formOf(one), [one, column({ type: 'string' }, 'unit')], one)
      expect([wrong, said]).toEqual([{}, { kind: 'input', name: 'field', schema, isRequired: true }])
    }
    expect(schemas.map(typeOf)).toEqual(['text', 'choice', 'amount', 'other', 'other', 'other', 'other', 'whole', 'other', 'other', 'yesNo', 'moment'])
  })

  test('a column without a title is called by its name, also by a new one', () => {
    const by = column({ type: 'string' }, 'by')
    const read = (of: TableColumn, form: Partial<ReturnType<typeof newForm>>) => readForm({ ...formOf(of), ...form }, [of], of).column.schema
    expect(read(by, { name: 'approver' })).toEqual({ type: 'string' })
    expect(read(by, { name: 'approver', title: 'Who' })).toEqual({ type: 'string', title: 'Who' })
    expect(read(column({ type: 'string', title: 'Who' }, 'by'), { name: 'approver' })).toEqual({ type: 'string', title: 'Who' })
  })

  test('another type leaves the limits of the old one behind, and another title or currency keeps them', () => {
    const amount = column({ type: 'string', format: 'decimal', minimum: '0.01', currency: 'EUR', description: 'Gross.' })
    const read = (form: Partial<ReturnType<typeof newForm>>) => readForm({ ...formOf(amount), ...form }, [amount], amount).column.schema
    expect(read({ currency: 'USD', title: 'Sum' })).toEqual({ type: 'string', format: 'decimal', minimum: '0.01', currency: 'USD', description: 'Gross.', title: 'Sum' })
    expect(read({ currency: '' })).toEqual({ type: 'string', format: 'decimal', minimum: '0.01', description: 'Gross.' })
    expect(read({ type: 'whole' })).toEqual({ type: 'integer' })
  })
})

test('the most columns of one kind, and an amount that needs another column', () => {
  const many = Array.from({ length: PACKAGE_LIMITS.fields }, (_, index) => column({ type: 'string' }, `f${index}`))
  expect([hasRoom(many, 'input'), hasRoom(many.slice(1), 'input'), hasRoom(many, 'output')]).toEqual([false, true, true])
  const [unit, fee] = [column({ type: 'string' }, 'unit'), column({ type: 'string', format: 'decimal', currency_field: 'unit' }, 'fee')]
  expect([amountsWith([unit, fee], unit), amountsWith([unit, fee], fee), amountsWith([unit, { ...fee, kind: 'output' }], unit)]).toEqual([[fee], [], []])
})
