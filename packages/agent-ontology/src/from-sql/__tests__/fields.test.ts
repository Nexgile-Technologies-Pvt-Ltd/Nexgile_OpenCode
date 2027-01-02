/** The shape of a column in the draft. An agent reads the table with it, so each value of the column has to fit into it (#1546). */
import { describe, expect, test } from 'bun:test'
import { DataSchemaSchema } from '@nexgile/agent-spec/schema'
import { digitsOf } from '../describe.ts'
import { fieldsOf, shapeOf, type ColumnDescription } from '../index.ts'
import { kindOfType } from '../postgres.ts'

const shape = (column: Partial<ColumnDescription>) => {
  const found = shapeOf({ name: 'x', kind: 'text', type: '', nullable: false, ...column })
  // whatever a draft says is a shape that a package may have
  if (found !== null) expect(DataSchemaSchema.safeParse(found).error?.issues ?? []).toEqual([])
  return found
}

describe('the shape of a column', () => {
  test('a number with more digits than an amount can have is a text that says so', () => {
    expect(shape({ kind: 'decimal' })).toEqual({ type: 'string', format: 'decimal' })
    expect(shape({ kind: 'decimal', digits: 7, nullable: true })).toEqual({ type: 'string', description: 'A number with up to 7 digits behind the point.', nullable: true })
    expect([digitsOf('decimal', 6), digitsOf('decimal', 7), digitsOf('decimal', null), digitsOf('integer', 7)]).toEqual([{}, { digits: 7 }, {}, {}])
  })

  test('a column for texts of no length has no limit', () => {
    expect(shape({ maxLength: 12 })).toEqual({ type: 'string', maxLength: 12 })
    expect(shape({ maxLength: 0 })).toEqual({ type: 'string' })
  })

  test('a list of choices names them', () => {
    expect(shape({ kind: 'list', items: 'text', choices: ['a', 'b'] })).toEqual({ type: 'array', items: { type: 'string', enum: ['a', 'b'] } })
    expect(shape({ kind: 'list', items: 'text' })).toEqual({ type: 'array', items: { type: 'string' } })
    expect(shape({ kind: 'list', items: 'other' })).toBeNull()
  })

  test('a number without digits behind the point is a whole number, also one that is kept in hundreds', () => {
    expect([kindOfType('numeric', 2), kindOfType('numeric', 0), kindOfType('numeric', -2), kindOfType('numeric')]).toEqual(['decimal', 'integer', 'integer', 'decimal'])
  })

  test('a time with a zone is a text, because no time of a clock has one', () => {
    expect([kindOfType('time'), kindOfType('timetz')]).toEqual(['time', 'text'])
  })
})

describe('a column in letters that a name cannot have', () => {
  const titles = (...names: string[]) => Object.entries(fieldsOf({ schema: 's', name: 't', kind: 'table', columns: names.map((name) => ({ name, kind: 'text', type: 'text', nullable: false })), key: [], links: [], unique: [] } as never, new Set()).fields).map(([name, { title, column }]) => [name, title ?? null, column ?? null])
  test('is called in the map what it is called in the source', () => {
    expect(titles('受注日', '税抜金額', '주문일', 'Ημερομηνία', 'заказ')).toEqual([
      ['field', '受注日', '受注日'], ['field_2', '税抜金額', '税抜金額'], ['jumunil', '주문일', '주문일'], ['imerominia', 'Ημερομηνία', 'Ημερομηνία'], ['zakaz', 'заказ', 'заказ'],
    ])
  })
  test('a name that says the same has no title, and an order to a model is none', () => {
    expect(titles('Größe (cm)', 'net', 'order date', 'montant_ht')).toEqual([['Groesse_cm', null, 'Größe (cm)'], ['net', null, null], ['order_date', null, 'order date'], ['montant_ht', null, null]])
    expect(titles(`日${'付'.repeat(300)}`)[0]![1]!.length).toBeLessThanOrEqual(200)
  })
})
