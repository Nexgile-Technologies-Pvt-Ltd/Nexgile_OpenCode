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

test('the reserve model answers only when every stop allows it, and one that ends runs comes before both', () => {
  const [allows, forbids, end] = [stop('model', 'm', { allowsReserve: true }), stop('connection', 'c'), stop('area', null, { form: 'end' })]
  expect(coveringStop([allows], everything)).toBe(allows)
  expect(coveringStop([allows, forbids], everything)).toBe(forbids)
  expect(coveringStop([allows, forbids, end], everything)).toBe(end)
})

test('a stop of a run or a workflow covers what its steps have started, at any depth, and no neighbour', () => {
  const inner: StopQuestion = { areaId: 'finance', runId: 'inner', workflowId: 'one-invoice' }
  const releaseId = 'release-7'
  const around = [{ runId: 'inner', workflow: 'one-invoice', releaseId }, { runId: 'middle', workflow: 'collect', releaseId }, { runId: 'outer', workflow: 'month-end', releaseId }]
  for (const id of ['inner', 'middle', 'outer']) expect(coveringStop([stop('run', id)], inner, around)).not.toBeNull()
  for (const id of ['one-invoice', 'collect', 'month-end']) expect(coveringStop([stop('workflow', id)], inner, around)).not.toBeNull()
  for (const one of [stop('run', 'another'), stop('workflow', 'another'), stop('agent', 'middle'), stop('workflow', 'middle'), stop('run', 'collect')]) expect(coveringStop([one], inner, around)).toBeNull()
  // Which release a run has, its row says
  expect(coveringStop([stop('release', releaseId)], inner, around)).not.toBeNull()
  expect(coveringStop([stop('release', releaseId)], { areaId: 'finance' })).toBeNull()
  for (const id of ['release-8', 'inner', 'collect']) expect(coveringStop([stop('release', id)], inner, around)).toBeNull()
  // Whoever knows only the run
  expect(coveringStop([stop('workflow', 'one-invoice')], { areaId: 'finance', runId: 'inner' }, around)).not.toBeNull()
})
