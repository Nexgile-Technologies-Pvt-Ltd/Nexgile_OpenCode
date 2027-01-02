/** What a place of a draft gives, and when a number gives the same (#2519). No database: the rows are said here. */
import { describe, expect, test } from 'bun:test'
import type { PlaceNumber } from '@nexgile/agent-ontology/drafting/numbers'
import { askPlace, isTheSame, valuesIn } from '../numbers/tries.ts'

describe('a view that rounds each of its groups', () => {
  test('is as many halves of its last digit off as it can be, and is the same number', () => {
    expect(isTheSame('51912055.6141', '51912055.54', { lines: 216, digits: 2 })).toBe(true)
    expect(isTheSame('51912055.6141', '51912055.54')).toBe(false)
    expect([isTheSame('1203', '1202.98', { lines: 30, digits: 2 }), isTheSame('1202.9', '1203.00', { lines: 30, digits: 2 })]).toEqual([true, false])
    // two lines are at most one cent off together
    expect([isTheSame('100.0099', '100.00', { lines: 2, digits: 2 }), isTheSame('100.0101', '100.00', { lines: 2, digits: 2 })]).toEqual([true, false])
    // of many lines the halves cancel out: a thousand are never five euros off
    expect([isTheSame('100.4001', '100.00', { lines: 1_000, digits: 2 }), isTheSame('100.4801', '100.00', { lines: 1_000, digits: 2 })]).toEqual([true, false])
    expect(isTheSame('-51912055.6141', '-51912055.54', { lines: 216, digits: 2 })).toBe(true)
    // whole euros for each month and region
    expect(isTheSame('51912055.61', '51912049', { lines: 216, digits: 0 })).toBe(true)
  })
  test('and what is counted in whole numbers was never rounded', () => {
    for (const [value, there] of [['1203', '1200'], ['1203', '1202'], ['1203.000000', '1200']] as const) expect([value, isTheSame(value, there, { lines: 400, digits: there.split('.')[1]?.length ?? 0 })]).toEqual([value, false])
    // an amount is shown with two digits, whatever it has behind them
    expect(isTheSame('51912055.61', '51912055.54', { lines: 216, digits: 2 })).toBe(true)
  })
})

const sum = (more: Partial<PlaceNumber> = {}): PlaceNumber => ({ place: { id: 'v', kind: 'view', name: 'dbo.V_UMSATZ' }, column: 'UMSATZ', isSum: true, by: [], day: { shown: { in: 'MONAT', as: 'YYYYMM' }, unit: 'month' }, period: null, ...more } as unknown as PlaceNumber)
describe('a place says out of how many lines its value is', () => {
  const asked: string[] = []
  const ask = async (one: PlaceNumber, rows: Record<string, string | number | null>[], statement: string | null = null) => {
    asked.length = 0
    return (await askPlace({ counts: { system: 'sqlserver', query: async (sql: string) => { asked.push(sql); return rows } } as never }, [one], { today: '2027-01-01', statement })).get('UMSATZ')
  }
  const november = { days: { from: '2026-11-01', to: '2026-11-30' } }
  test('a view counts them beside the sum', async () => {
    expect(await ask(sum(), [{ MONAT: 202701, c0: '5.00', l0: 6 }, { MONAT: 202611, c0: '1911316.08', l0: '6' }])).toEqual({ ...november, value: '1911316.08', of: { lines: 6, digits: 2 } })
    expect(asked).toEqual(['select top (100) [MONAT], sum([UMSATZ]) as [c0], count([UMSATZ]) as [l0] from [dbo].[V_UMSATZ] where [MONAT] is not null group by [MONAT] order by [MONAT] desc'])
  })
  test('a kept answer has them as its lines', async () => {
    expect(await ask(sum(), [{ MONAT: 202611, UMSATZ: '10.5' }, { MONAT: 202611, UMSATZ: '1.25' }, { MONAT: 202610, UMSATZ: '7' }], 'select 1')).toEqual({ ...november, value: '11.75', of: { lines: 2, digits: 2 } })
    expect(await ask(sum({ day: null } as never), [{ UMSATZ: '1.5' }, { UMSATZ: '2.5' }], 'select 1')).toEqual({ days: null, value: '4', of: { lines: 2, digits: 1 } })
    expect(await ask(sum({ day: null, period: november.days } as never), [{ UMSATZ: '1.5' }, { UMSATZ: '2.5' }], 'select 1')).toEqual({ ...november, value: '4', of: { lines: 2, digits: 1 } })
  })
  test('one line has been added up of nothing, and neither has an average', async () => {
    expect(await ask(sum(), [{ MONAT: 202611, c0: '1911316.08', l0: 1 }])).toEqual({ ...november, value: '1911316.08' })
    expect(await ask(sum({ isSum: false }), [{ MONAT: 202611, c0: '12.5' }])).toEqual({ ...november, value: '12.5' })
    expect(asked[0]).not.toContain('count(')
  })
})

test('the different values of a column are asked for in the words of each system, and never more than a few', () => {
  const of = (system: string) => valuesIn({ system } as never, ['dbo', 'VBAK'], 'ST"ATE', 61)
  expect(of('sqlserver')).toBe('select distinct top (61) [ST"ATE] as [v] from [dbo].[VBAK]')
  expect(of('postgresql')).toBe('select distinct "ST""ATE" as "v" from "dbo"."VBAK" limit 61')
  expect(of('bigquery')).toBe('select distinct `ST"ATE` as `v` from `dbo`.`VBAK` limit 61')
})
