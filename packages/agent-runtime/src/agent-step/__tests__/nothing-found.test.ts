import { expect, test } from 'bun:test'
import type { ActionResult, Json } from '../../contracts/index.ts'
import { holdsNothing, isNothing, saidOfNothing } from '../nothing-found.ts'

const done = (output: Json): ActionResult => ({ kind: 'done', output, receipt: 'r-1' }) as ActionResult

test('an empty answer is one, whatever its shape', () => {
  const empty: Json[] = [[], null, '', 0, '0', {}, { orders: [] }, { order: null }, { orders: [], total: 0, hasMore: false }, { found: false }, { isThere: false, order: null }, [{ count: 0 }], { rows: [{ orders: '0' }] }]
  for (const output of empty.filter((one) => JSON.stringify(one) !== '{}')) expect([output, holdsNothing(output)]).toEqual([output, true])
  const answers: Json[] = [{}, [1], 'K-1', 5, true, false, { isPaid: false }, { found: true, order: null }, { orders: [{ id: null }], total: 1 }, { order: null, reason: 'closed' }, [[], []], [null, null], [{ count: 0 }, { count: 0 }]]
  for (const output of answers) expect([output, holdsNothing(output)]).toEqual([output, false])
})

test('only a read finds nothing, and only these two codes say so', () => {
  expect(isNothing({ kind: 'read' }, done([]))).toBe(true)
  expect(isNothing({ kind: 'action' }, done([]))).toBe(false)
  for (const code of ['not_found', 'not_there']) {
    for (const kind of ['refused', 'failed']) expect(isNothing({ kind: 'read' }, { kind, code, message: 'None.' } as ActionResult)).toBe(true)
  }
  expect(isNothing({ kind: 'read' }, { kind: 'failed', code: 'not_reached', message: 'Away.' } as ActionResult)).toBe(false)
  expect(isNothing({ kind: 'read' }, { kind: 'refused', code: 'not_allowed', message: 'No.' } as ActionResult)).toBe(false)
})

test('the name of a field stands beside its value in many searches', () => {
  expect(saidOfNothing({ filters: [{ field: 'phone', operator: 'is', value: '0170/1234567' }], limit: '100' })).toContain('the same telephone number')
  expect(saidOfNothing({ where: { customer: { name: 'Müller GmbH' } } })).toContain('"Mueller"')
  expect(saidOfNothing({ status: 'open', limit: 50, number: 4711 })).toBeNull()
})

test('the same is said once, and whoever tries one of the ways hears nothing again', () => {
  const heard = new Set<string>()
  expect(saidOfNothing({ number: 'K 4711' }, heard)).toContain('"K-4711"')
  for (const number of ['K 4711', 'K-4711', '4711']) expect([number, saidOfNothing({ number }, heard)]).toEqual([number, null])
  expect(saidOfNothing({ number: 'K 4712' }, heard)).toContain('"K-4712"')
})

test('a search for many things is told about three of them', () => {
  const said = saidOfNothing({ numbers: Array.from({ length: 60 }, (_, at) => `K ${1000 + at}`) })!
  expect(said.match(/this system can have/g)).toHaveLength(3)
  expect(saidOfNothing(JSON.parse('{"a":'.repeat(30) + '"K 4711"' + '}'.repeat(30)))).toBeNull()
})
