/** What of an entry the graph is told (GRF-1): nothing of an end that the person does not have, and nothing longer than a picture can show. */
import { describe, expect, test } from 'bun:test'
import { graphEntriesOf, type SeenForGraph } from '../answer.ts'

const seen = (kind: SeenForGraph['kind'], id: string, content: Partial<SeenForGraph['content']> = {}, more: Partial<SeenForGraph> = {}): SeenForGraph => ({ kind, id, title: id, content: { id, title: id, ...content }, state: 'approved', area: null, ...more })
const order = seen('object', 'order', { table: { connection: 'erp', name: 'orders' } })

describe('what the graph is told', () => {
  test('an end, a part and a subject that the person does not have are not named', () => {
    const [, link, thing, number] = graphEntriesOf([
      order, seen('link', 'placed-by', { from: { object: 'order', fields: ['customer'] }, to: { object: 'secret', fields: ['id'] } }),
      seen('thing', 'customer', { in: { erp: { source: 'erp', object: 'order' }, crm: { source: 'crm', object: 'secret' } } }), seen('number', 'turnover', { object: 'secret', formula: 'sum(a)' }),
    ])
    expect(link).toMatchObject({ from: 'object/order' })
    expect(JSON.stringify([link, thing?.parts, number])).not.toContain('secret')
    expect(thing?.parts).toEqual(['object/order'])
  })
  test('what was taken out is not there, and neither is what an entry says', () => {
    const entries = graphEntriesOf([order, seen('number', 'turnover', { object: 'order', formula: 'sum(net_value)', description: 'What we sold.' }), seen('word', 'gone', {}, { state: 'removed' })])
    expect(entries.map(({ id }) => id)).toEqual(['order', 'turnover'])
    expect(JSON.stringify(entries)).not.toMatch(/net_value|What we sold/)
  })
  test('that somebody wants an entry out is said only of one that counts', () => {
    const entries = graphEntriesOf([seen('word', 'a', {}, { leaving: true }), seen('word', 'b', {}, { leaving: false }), seen('word', 'c', {}, { leaving: true, state: 'draft' })])
    expect(entries.map(({ id, leaving }) => [id, leaving])).toEqual([['a', true], ['b', undefined], ['c', undefined]])
  })
  test('that a change waits beside an entry is said only of one that counts', () => {
    const entries = graphEntriesOf([seen('word', 'a', {}, { proposed: true }), seen('word', 'b', {}, { proposed: false }), seen('word', 'c', {}, { proposed: true, state: 'draft' })])
    expect(entries.map(({ id, proposed }) => [id, proposed])).toEqual([['a', true], ['b', undefined], ['c', undefined]])
  })
  test('the area is the one of the entry and not the one that its text names, and long texts are cut', () => {
    const [one, two] = graphEntriesOf([seen('word', 'a', { area: 'Somewhere else' }, { area: 'Sales' }), seen('word', 'b', { area: 'Somewhere else' }, { title: 'x'.repeat(2_000) })])
    expect([one?.area, two?.area, two?.title.length]).toEqual(['Sales', undefined, 300])
  })
})
