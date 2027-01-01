/** CMP-4: two people change one entry at the same time, and nothing of either is lost without a word. */
import { describe, expect, test } from 'bun:test'
import { bothOf } from '../write/both'

const WAS = { id: 'turnover', title: 'Turnover', description: 'The totals of all orders.', formula: 'sum(total)', where: { state: 'paid' } }

describe('what two people wrote at the same time', () => {
  test('what only the other one changed comes into the form, and what this person wrote stays', () => {
    expect(bothOf(WAS, { ...WAS, title: 'Takings', unit: 'EUR' }, { ...WAS, description: 'Without what was paid back.' })).toEqual({
      content: { ...WAS, title: 'Takings', unit: 'EUR', description: 'Without what was paid back.' }, theirs: ['title', 'unit'], both: [],
    })
  })
  test('what both changed stays as this person wrote it, and says what the other one wrote', () => {
    expect(bothOf(WAS, { ...WAS, title: 'Takings', where: { state: 'sent' } }, { ...WAS, title: 'Sales', where: { state: 'paid', land: 'AT' } })).toEqual({
      content: { ...WAS, title: 'Sales', where: { state: 'paid', land: 'AT' } }, theirs: [], both: [{ name: 'title', wrote: 'Takings' }, { name: 'where', wrote: null }],
    })
  })
  test('the same change of both is nothing to say', () => {
    expect(bothOf(WAS, { ...WAS, title: 'Takings' }, { ...WAS, title: 'Takings' })).toEqual({ content: { ...WAS, title: 'Takings' }, theirs: [], both: [] })
    expect(bothOf(WAS, WAS, { ...WAS, title: 'Takings' })).toEqual({ content: { ...WAS, title: 'Takings' }, theirs: [], both: [] })
  })
  test('what one of them took out is out, unless the other one changed it', () => {
    const { where: _, ...without } = WAS
    expect(bothOf(WAS, WAS, without)).toEqual({ content: without, theirs: [], both: [] })
    expect(bothOf(WAS, without, { ...WAS, title: 'Takings' })).toEqual({ content: { ...without, title: 'Takings' }, theirs: ['where'], both: [] })
    expect(bothOf(WAS, { ...WAS, where: { state: 'sent' } }, without)).toEqual({ content: without, theirs: [], both: [{ name: 'where', wrote: null }] })
  })
  test('the columns of a table are brought together one by one', () => {
    const was = { table: 'shop.orders', fields: { id: { type: 'string' }, total: { type: 'string', title: 'Total' }, state: { type: 'string', title: 'State' } } }
    const now = { ...was, fields: { ...was.fields, total: { type: 'string', title: 'Amount' } } }
    const mine = { ...was, fields: { id: was.fields.id, total: was.fields.total, state: { type: 'string', title: 'How far it is' } } }
    expect(bothOf(was, now, mine)).toEqual({ content: { ...was, fields: { ...now.fields, state: mine.fields.state } }, theirs: ['fields'], both: [] })
    expect(bothOf(was, now, { ...was, fields: { ...was.fields, total: { type: 'string', title: 'Sum' } } })).toEqual({
      content: { ...was, fields: { ...was.fields, total: { type: 'string', title: 'Sum' } } }, theirs: [], both: [{ name: 'fields', wrote: null }],
    })
  })
})
