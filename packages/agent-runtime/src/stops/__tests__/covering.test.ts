import { describe, expect, test } from 'bun:test'
import type { Stop, StopQuestion } from '../../contracts/index.ts'
import { coveringStop } from '../index.ts'

const stop = (covers: Stop['covers'], id: string | null, more: Partial<Stop> = {}): Stop => ({ stopId: `${covers}-${id}`, covers, id, form: 'pause', allowsReserve: false, reason: 'Odd amounts.', by: 'otto', at: '2026-12-05T09:00:00.000Z', ...more })
const everything: StopQuestion = { areaId: 'finance', runId: 'r', agentId: 'a', workflowId: 'w', toolId: 't', connection: 'c', model: 'm' }

describe('what a stop covers', () => {
  test.each([['run', 'r'], ['agent', 'a'], ['workflow', 'w'], ['tool', 't'], ['connection', 'c'], ['model', 'm']] as const)('a stop of one %s covers this one and no other, and nothing that does not say which one it is', (covers, id) => {
    expect(coveringStop([stop(covers, id)], everything)?.covers).toBe(covers)
    expect(coveringStop([stop(covers, `${id}2`)], everything)).toBeNull()
    expect(coveringStop([stop(covers, id)], { areaId: 'finance' })).toBeNull()
    // The same id in another field means something else
    const elsewhere = Object.fromEntries(Object.keys(everything).filter(name => everything[name as keyof StopQuestion] !== id).map(name => [name, id]))
    expect(coveringStop([stop(covers, id)], elsewhere as unknown as StopQuestion)).toBeNull()
  })

  test.each(['area', 'runtime'] as const)('one of the %s covers everything', covers => {
    expect(coveringStop([stop(covers, null)], { areaId: 'finance' })?.covers).toBe(covers)
    expect(coveringStop([stop(covers, null)], everything)?.covers).toBe(covers)
  })
})

test('of several, the one that ends runs comes first, then the oldest', () => {
  const [old, newer, end, laterEnd] = [stop('area', null), stop('run', 'r'), stop('tool', 't', { form: 'end' }), stop('agent', 'a', { form: 'end' })]
  expect(coveringStop([old, newer], everything)).toBe(old)
  expect(coveringStop([old, newer, end, laterEnd], everything)).toBe(end)
  expect(coveringStop([old, newer, laterEnd], { areaId: 'finance', runId: 'r' })).toBe(old)
  expect(coveringStop([], everything)).toBeNull()
})
