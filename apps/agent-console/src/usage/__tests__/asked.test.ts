import { expect, test } from 'bun:test'
import { API_ROUTES } from '../../api/routes.ts'
import { asksForDays, type Asked, askedOf, BY, COLUMNS, columnsOf, columnsShown, columnsToAsk, daysAsked, maySeePeople, namesPeople, queryOf, TIMES } from '../asked.ts'

const asked = (query: string): Asked => askedOf(new URLSearchParams(query))
const USUAL: Asked = { time: { name: 'this_month' }, beside: 'before', by: 'agent', then: null, columns: null }

test('what the address asks for is read, and what nobody can mean is this month beside the one before, by agent', () => {
  for (const wrong of ['', 'month=2026-13&by=people', 'month=november&by=', 'time=next_week&then=agent', 'beside=other&then=nobody&columns=speed,,']) expect([wrong, asked(wrong)]).toEqual([wrong, USUAL])
  expect(asked('time=last_quarter&beside=year_ago&by=cost_centre&then=agent&columns=cost,runs,none')).toEqual({ time: { name: 'last_quarter' }, beside: 'year_ago', by: 'cost_centre', then: 'agent', columns: ['runs', 'cost'] })
  // an address from before this page
  expect(asked('month=2026-11&by=person')).toEqual({ ...USUAL, time: { month: '2026-11' }, by: 'person' })
  // two days are the first and the last one, and one that is none is still missing
  expect(asked('time=days&from=2026-12-24&to=2026-11-30').time).toEqual({ from: '2026-11-30', to: '2026-12-24' })
  expect(asked('time=days&from=2026-02-30&to=2026-11-30').time).toEqual({ from: '', to: '2026-11-30' })
})

test('what somebody chose comes back from the address, whatever it is', () => {
  const times: Asked['time'][] = [...TIMES.map((name) => ({ name })), { month: '2025-02' }, { from: '2026-01-01', to: '2026-01-01' }, { from: '', to: '' }]
  for (const time of times) {
    for (const by of BY) {
      for (const then of [null, ...BY.filter((one) => one !== by)]) {
        const all: Asked = { time, beside: 'none', by, then, columns: then ? COLUMNS : null }
        expect(asked(queryOf(all))).toEqual(all)
      }
    }
  }
  expect(queryOf({ ...USUAL, time: { month: '2026-11' }, columns: ['runs', 'cost'] })).toBe('month=2026-11&by=agent&columns=runs,cost')
})

test('a link from before leads to the days that it names, and two days of this page do not', () => {
  expect(['days=30', 'from=2026-12-01&to=2026-12-24', 'by=person', 'month=2026-12', '', 'time=days&from=2026-12-01&to=2026-12-24'].map((query) => asksForDays(new URLSearchParams(query)))).toEqual([true, true, false, false, false, false])
  expect([{ name: 'today' } as const, { month: '2026-12' }, { from: '2026-12-01', to: '2026-12-24' }, { from: '2026-12-01', to: '' }].map(daysAsked)).toEqual([{ time: 'today' }, { month: '2026-12' }, { from: '2026-12-01', to: '2026-12-24' }, null])
})

test('only administrators and auditors are offered the people', () => {
  expect(['administrator', 'auditor', 'operator', 'builder', 'approver', 'finance-lead'].filter((role) => maySeePeople({ roles: [role] }))).toEqual(['administrator', 'auditor'])
  expect([asked('by=person'), asked('then=person'), asked('by=agent&then=day')].map(namesPeople)).toEqual([true, true, false])
})

test('columns stand in the order of the table, and the time saved only where the settings say how much it is', () => {
  expect([columnsOf('cost,runs'), columnsOf(''), columnsOf(null), columnsOf('all')]).toEqual([['runs', 'cost'], null, null, null])
  expect([columnsShown(null, true).length, columnsShown(null, false).includes('time_saved'), columnsShown(['time_saved'], false)]).toEqual([9, false, ['time_saved']])
  expect(new Set(COLUMNS).size).toBe(20)
})

test('the Runtime is asked for no more than the columns need, and for the same when another one of the same kind is chosen', () => {
  expect(columnsToAsk(null, 'agent')).toBe('runs,all_runs')
  expect(columnsToAsk(['cost', 'tokens'], 'agent')).toBe('runs')
  expect(columnsToAsk(['cost'], 'package')).toBe('runs,all_runs')
  expect([columnsToAsk(['failed'], 'day'), columnsToAsk(['p95_time', 'cost'], 'day')]).toEqual(['runs,all_runs', 'runs,all_runs'])
  expect(columnsToAsk(COLUMNS, 'day')).toBe('runs,all_runs,first_word,score')
  expect(API_ROUTES['usage.report'].path).toBe('/api/v1/areas/{area}/usage/report')
})
