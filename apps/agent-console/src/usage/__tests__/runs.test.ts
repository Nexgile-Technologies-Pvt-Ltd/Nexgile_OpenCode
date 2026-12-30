import { expect, test } from 'bun:test'
import { filterOf } from '../../runs/filter.ts'
import type { Key } from '../report.ts'
import { pathOfLine, runsPath } from '../runs.ts'

const area = { id: 'finance', features: ['usage', 'runs'] } as Parameters<typeof runsPath>[0]
const days = { from: '2026-10-05', to: '2026-12-30' }
const filter = (path: string | null) => path && filterOf(new URLSearchParams(path.slice(path.indexOf('?'))))
const person = (kind: 'person' | 'key' | 'gone' | 'people' | 'nobody', id = 'p1'): Key => ({ by: 'person', kind, id, name: null, email: null })
const agent: Key = { by: 'agent', package: 'refund', agent: 'clerk', title: 'Clerk' }
const model: Key = { by: 'model', connection: 'main', model: 'large/1' }

test('the runs of a line are asked for by what the line is about', () => {
  const lines: Array<[Key, object | null]> = [
    [{ by: 'package', package: 'refund', title: null }, { ...days, model: '*', package: 'refund' }],
    [agent, { ...days, package: 'refund', agent: 'clerk' }],
    [{ by: 'workflow', package: 'refund', workflow: 'chat:clerk', title: null }, { ...days, model: '*', package: 'refund', workflow: 'chat:clerk' }],
    [{ by: 'release', package: 'refund', release: 'r1', version: '1.0.0' }, { ...days, model: '*', package: 'refund', release: 'r1' }],
    [model, { ...days, model: 'main/large/1' }],
    [person('person'), { ...days, model: '*', who: 'person:p1' }],
    [person('key', 'k1'), { ...days, model: '*', who: 'api:k1' }],
    [{ by: 'cost_centre', costCentre: '4711', title: 'Service' }, { ...days, model: '*', costCentre: '4711' }],
    [{ by: 'cost_centre', costCentre: '', title: null }, { ...days, model: '*', costCentre: '-' }],
    [{ by: 'day', at: '2026-12-24' }, { from: '2026-12-24', to: '2026-12-24', model: '*' }],
    // the first and the last week or month are there only in part
    [{ by: 'week', at: '2026-12-28' }, { from: '2026-12-28', to: '2026-12-30', model: '*' }],
    [{ by: 'week', at: '2026-11-30' }, { from: '2026-11-30', to: '2026-12-06', model: '*' }],
    [{ by: 'month', at: '2026-10' }, { from: '2026-10-05', to: '2026-10-31', model: '*' }],
    // nobody may see who it was, or no filter can ask for it
    ...(['gone', 'people', 'nobody'] as const).map((kind): [Key, null] => [person(kind), null]),
    [{ by: 'agent', package: 'refund', agent: '', title: null }, null], [{ by: 'model', connection: '', model: '' }, null],
  ]
  for (const [about, found] of lines) expect([about, filter(pathOfLine(area, days, [about]))]).toEqual([about, found as never])
})

test('of a line within a line both are asked for, and of two packages nothing', () => {
  expect(filter(pathOfLine(area, days, [{ by: 'cost_centre', costCentre: '4711', title: null }, agent]))).toEqual({ ...days, costCentre: '4711', package: 'refund', agent: 'clerk' })
  expect(filter(pathOfLine(area, days, [{ by: 'day', at: '2026-12-24' }, { by: 'week', at: '2026-12-21' }]))).toEqual({ from: '2026-12-24', to: '2026-12-24', model: '*' })
  expect(filter(pathOfLine(area, days, [{ by: 'month', at: '2026-12' }, model]))).toEqual({ from: '2026-12-01', to: '2026-12-30', model: 'main/large/1' })
  expect(pathOfLine(area, days, [{ by: 'package', package: 'offers', title: null }, agent])).toBeNull()
  expect(pathOfLine(area, days, [agent, person('gone')])).toBeNull()
})

test('the address is that of the page of the runs, in an area that has it', () => {
  expect(runsPath(area, days, { package: 'refund', agent: 'clerk' })).toStartWith('areas/finance/runs?')
  expect([filter(runsPath(area, days)), filter(pathOfLine(area, days, []))]).toEqual([{ ...days, model: '*' }, { ...days, model: '*' }])
  expect([runsPath(area, days, null), runsPath({ ...area, features: ['usage'] }, days)]).toEqual([null, null])
})
