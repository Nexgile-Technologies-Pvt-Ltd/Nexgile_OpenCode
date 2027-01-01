/** The shape of a column in the draft. An agent reads the table with it, so each value of the column has to fit into it (#1546). */
import { describe, expect, test } from 'bun:test'
import { DataSchemaSchema } from '@nexgile/agent-spec/schema'
import { digitsOf } from '../describe.ts'
import { shapeOf, type ColumnDescription } from '../index.ts'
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
