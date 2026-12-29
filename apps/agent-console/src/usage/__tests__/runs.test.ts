import { expect, test } from 'bun:test'
import { filterOf } from '../../runs/filter.ts'
import type { By, Line } from '../report.ts'
import { daysOfMonth, filterOfLine, runsPath } from '../runs.ts'

const line = (more: object): Line => ({ payer: null, package: null, workflow: null, agent: null, model: null, costCentres: [], ...more }) as unknown as Line

test('a month has all of its days', () => {
  expect(['2026-12', '2026-02', '2028-02', '2026-11'].map(daysOfMonth)).toEqual([{ from: '2026-12-01', to: '2026-12-31' }, { from: '2026-02-01', to: '2026-02-28' }, { from: '2028-02-01', to: '2028-02-29' }, { from: '2026-11-01', to: '2026-11-30' }])
})

test('the runs of a line are asked for by what the line is about', () => {
  const pkg = { package: 'refund' }
  const lines: Array<[By, object, object | null]> = [
    ['package', pkg, { model: '*', package: 'refund' }],
    ['agent', { ...pkg, agent: { id: 'clerk', title: 'Clerk' } }, { package: 'refund', agent: 'clerk' }],
    ['workflow', { ...pkg, workflow: { id: 'chat:clerk', title: null } }, { model: '*', package: 'refund', workflow: 'chat:clerk' }],
    ['model', { model: { connection: 'main', model: 'large/1' } }, { model: 'main/large/1' }],
    ['person', { payer: { kind: 'person', id: 'p1' } }, { model: '*', who: 'person:p1' }],
    ['person', { payer: { kind: 'key', id: 'k1' } }, { model: '*', who: 'api:k1' }],
    ['cost_centre', { costCentres: [{ id: '4711', title: 'Service' }] }, { model: '*', costCentre: '4711' }],
    ['cost_centre', { costCentres: [{ id: '', title: null }] }, { model: '*', costCentre: '-' }],
    // nobody may see who it was, or no filter can ask for it
    ...['gone', 'people', 'nobody'].map((kind): [By, object, null] => ['person', { payer: { kind, id: '41' } }, null]),
    ['agent', { ...pkg, agent: { id: '', title: null } }, null],
  ]
  for (const [by, more, filter] of lines) expect([by, more, filterOfLine(by, line(more))]).toEqual([by, more, filter])
})

test('the address is that of the page of the runs, in an area that has it', () => {
  const days = daysOfMonth('2026-11')
  const area = { id: 'finance', features: ['usage', 'runs'] } as Parameters<typeof runsPath>[0]
  const path = runsPath(area, days, { package: 'refund', agent: 'clerk' })!
  expect(path).toStartWith('areas/finance/runs?')
  expect(filterOf(new URLSearchParams(path.slice(path.indexOf('?'))))).toEqual({ ...days, package: 'refund', agent: 'clerk' })
  expect(filterOf(new URLSearchParams(runsPath(area, days)!.split('?')[1]))).toEqual({ ...days, model: '*' })
  expect([runsPath(area, days, null), runsPath({ ...area, features: ['usage'] }, days)]).toEqual([null, null])
})
