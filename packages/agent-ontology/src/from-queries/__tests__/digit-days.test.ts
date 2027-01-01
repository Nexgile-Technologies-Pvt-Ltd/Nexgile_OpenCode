/** Days that an ERP keeps as `20261104`, and the ways in which its views speak of them (#2519). */
import { describe, expect, test } from 'bun:test'
import { inWords, parsed, tablesOf, type Dialect } from './shop.ts'
import { numbersIn, type QueryTable } from '../index.ts'

const INVOICES: QueryTable = {
  id: 'rech_k', keys: [['renr']],
  columns: new Map([
    ['renr', { kind: 'text', canBeMissing: false }], ['netto', { kind: 'decimal', canBeMissing: false }], ['redat', { kind: 'integer', canBeMissing: false, written: 'yyyymmdd' }], ['bezdat', { kind: 'integer', canBeMissing: false, written: 'yyyymmdd' }],
    ['budat', { kind: 'text', canBeMissing: false, written: 'yyyymmdd' }], ['fkdat', { kind: 'text', canBeMissing: true, written: 'yyyy-mm-dd' }], ['menge', { kind: 'integer', canBeMissing: false }],
  ]),
}
const said = (sql: string, dialect: Dialect = 'mssql'): string => {
  const { columns, refused } = numbersIn(parsed(sql, dialect), tablesOf({}, dialect, [INVOICES]))
  const one = columns.find(({ name }) => name === 'n')
  return one?.is === 'number' ? inWords(one.number) : JSON.stringify(refused ?? one)
}
const by = (group: string, dialect?: Dialect): string => said(`select ${group} as m, sum(netto) as n from rech_k group by ${group}`, dialect)
const where = (condition: string, dialect?: Dialect): string => said(`select sum(netto) as n from rech_k where ${condition}`, dialect).replace('sum(rech_k.netto) | ', '')

describe('a view that groups by days that are digits', () => {
  test('counts by the month or the year of that day', () => {
    const [month, year] = ['sum(rech_k.netto) | by rech_k.redat each month in m as YYYYMM', 'sum(rech_k.netto) | by rech_k.redat each year in m']
    for (const group of ['redat/100', 'floor(redat/100)', 'left(redat, 6)', 'left(cast(redat as varchar(8)), 6)', 'substring(cast(redat as char(8)), 1, 6)', 'convert(varchar(6), redat)', 'convert(varchar(6), redat, 112)', 'cast(redat/100 as int)']) expect([group, by(group)]).toEqual([group, month])
    for (const group of ['redat/10000', 'redat/100/100', 'left(redat, 4)', 'floor(redat/10000)']) expect([group, by(group)]).toEqual([group, year])
    expect(by('trunc(redat/100)', 'oracle')).toBe(month)
    expect(by('redat div 100', 'mysql')).toBe(month)
    expect(by("date_trunc('month', to_date(budat, 'YYYYMMDD'))", 'postgresql')).toBe('sum(rech_k.netto) | by rech_k.budat each month in m as first')
    expect(by('left(budat, 6)')).toBe('sum(rech_k.netto) | by rech_k.budat each month in m as YYYYMM')
    expect([by('trunc(redat/100, 0)', 'oracle'), by('trunc(redat/100, 1)', 'oracle').includes('each month')]).toEqual([month, false])
    expect(by('cast(fkdat as char(7))')).toBe('sum(rech_k.netto) | by rech_k.fkdat each month in m as YYYY-MM')
    expect(by("parse_date('%Y%m%d', budat)", 'bigquery')).toBe('sum(rech_k.netto) | by rech_k.budat each day in m as first')
    expect(by('left(fkdat, 7)')).toBe('sum(rech_k.netto) | by rech_k.fkdat each month in m as YYYY-MM')
    expect(by('redat')).toBe('sum(rech_k.netto) | by rech_k.redat each day in m as first')
    expect(by('month(cast(budat as date))')).not.toContain('each month')
  })
  test('counts by the month when the year and the month stand in two columns, or are put together again', () => {
    const two = (year: string, month: string, dialect?: Dialect) => said(`select ${year} as y, ${month} as m, sum(netto) as n from rech_k group by ${year}, ${month}`, dialect)
    for (const month of ['redat/100%100', 'redat%10000/100', 'mod(redat/100, 100)', 'floor(mod(redat, 10000)/100)', 'substring(cast(redat as char(8)), 5, 2)', 'right(redat/100, 2)', 'substring(convert(varchar(6), redat), 5, 2)', 'cast(substring(cast(redat as varchar(8)), 5, 2) as int)']) expect([month, two('redat/10000', month)]).toEqual([month, 'sum(rech_k.netto) | by rech_k.redat each month in y and m'])
    expect(two('left(budat, 4)', 'substring(budat, 5, 2)')).toBe('sum(rech_k.netto) | by rech_k.budat each month in y and m')
    expect(two('left(fkdat, 4)', 'substring(fkdat, 6, 2)')).toBe('sum(rech_k.netto) | by rech_k.fkdat each month in y and m')
    expect(two('redat div 10000', 'mod(redat, 10000) div 100', 'mysql')).toBe('sum(rech_k.netto) | by rech_k.redat each month in y and m')
    expect(by('datefromparts(redat/10000, redat/100%100, 1)')).toBe('sum(rech_k.netto) | by rech_k.redat each month in m as first')
    // the day of the month, its quarter and the last two digits of the year are no month
    for (const other of ['redat%100', 'redat%1000/100', 'redat%10000/10', 'redat/10000%100', 'menge/100%100', 'right(redat, 2)', 'right(redat/100, 1)', 'left(redat%10000, 2)']) expect([other, two('redat/10000', other).includes('each month')]).toEqual([other, false])
    for (const [year, other] of [['left(budat, 4)', 'substring(budat, 7, 2)'], ['left(budat, 4)', 'substring(budat, 5, 1)'], ['left(budat, 4)', 'substring(budat, 5, 4)'], ['left(fkdat, 4)', 'substring(fkdat, 5, 2)']] as const) expect([other, two(year, other).includes('each month')]).toEqual([other, false])
  })
  test('and not by something else that is divided, or cut at another place', () => {
    for (const group of ['menge/100', 'redat/1000', 'redat/100.0', 'left(redat, 5)', 'left(fkdat, 6)', 'substring(budat, 5, 2)', 'substring(budat, 3, 4)', 'redat*100', 'left(redat/10000, 6)', 'fkdat/100', 'cast(fkdat as varchar(8))', 'ceiling(redat/100)', 'round(redat/100, 2)']) expect([group, / each (?:day|month|year)/.test(by(group))]).toEqual([group, false])
  })
})

describe('a condition over days that are digits', () => {
  test('says the day', () => {
    expect(where('redat >= 20260101 and redat < 20270101')).toBe('by rech_k.redat | from 2026-01-01 to 2026-12-31')
    expect(where('redat between 20260101 and 20260331')).toBe('by rech_k.redat | from 2026-01-01 to 2026-03-31')
    expect(where("budat = '20261104'")).toBe('by rech_k.budat | from 2026-11-04 to 2026-11-04')
    expect(where('redat/100 = 202611')).toBe('by rech_k.redat | from 2026-11-01 to 2026-11-30')
    expect(where("left(budat, 6) = '202612'")).toBe('by rech_k.budat | from 2026-12-01 to 2026-12-31')
    expect(where("convert(varchar(6), redat, 112) = '202612'")).toBe('by rech_k.redat | from 2026-12-01 to 2026-12-31')
    expect(where('redat/10000 = 2026')).toBe('by rech_k.redat | from 2026-01-01 to 2026-12-31')
    expect(where("left(budat, 4) >= '2026'")).toBe('by rech_k.budat | from 2026-01-01 to …')
    expect(where("cast(budat as date) >= '2026-01-01'")).toBe('by rech_k.budat | from 2026-01-01 to …')
    expect(where("cast(budat as date) = '2026-11-04'")).toBe('by rech_k.budat | from 2026-11-04 to 2026-11-04')
    expect(where('cast(budat as date) > cast(fkdat as date)')).toBe('where rech_k.budat > rech_k.fkdat')
    // two days beside each other are a condition, and no time
    expect(where('bezdat > 20260101 or redat <= 20260131')).toBe('where rech_k.bezdat > 2026-01-01 or rech_k.redat <= 2026-01-31')
  })
  test('of what has no day yet says that it is missing', () => {
    for (const condition of ['bezdat = 0', "budat = '00000000'", "budat = ''", 'bezdat = 99999999', 'bezdat >= 99999999', 'bezdat <= 0']) expect([condition, where(condition)]).toEqual([condition, `where is_missing(rech_k.${condition.slice(0, condition.indexOf(' '))})`])
    for (const condition of ['bezdat <> 0', 'bezdat > 0', 'bezdat < 99999999', "budat <> '00000000'"]) expect([condition, where(condition)]).toEqual([condition, `where not is_missing(rech_k.${condition.slice(0, condition.indexOf(' '))})`])
  })
  test('of several values says each of them', () => {
    expect(where('bezdat in (0, 99999999)')).toBe('where is_missing(rech_k.bezdat)')
    expect(where('bezdat not in (0, 99999999)')).toBe('where not is_missing(rech_k.bezdat)')
    expect(where('bezdat in (20260101, 20260102) or redat = 20260103')).toBe('where rech_k.bezdat == 2026-01-01 or rech_k.bezdat == 2026-01-02 or rech_k.redat == 2026-01-03')
  })
  test('by its first digits is one of its month or its year', () => {
    expect(where("budat like '2026%'")).toBe('by rech_k.budat | from 2026-01-01 to 2026-12-31')
    expect(where("budat like '202611%'")).toBe('by rech_k.budat | from 2026-11-01 to 2026-11-30')
    expect(where("budat not like '2026%'")).toBe('where rech_k.budat < 2026-01-01 or rech_k.budat >= 2027-01-01')
    expect(where("fkdat like '2026-11%'")).toBe('by rech_k.fkdat | from 2026-11-01 to 2026-11-30')
    expect(where("starts_with(budat, '2026')", 'postgresql')).toBe('by rech_k.budat | from 2026-01-01 to 2026-12-31')
    for (const condition of ["budat like '%1104'", "budat like '20261%'", "budat like '202613%'", "budat like '2026'", "budat like '%2026%'"]) expect([condition, where(condition)]).toEqual([condition, '{"code":"function","name":"like"}'])
  })
  test('with digits that are no day takes the next one that is', () => {
    const time = (condition: string) => where(condition).replace('by rech_k.redat | ', '')
    expect(time('redat > 20260000')).toBe('from 2026-01-01 to …')
    expect(time('redat <= 20260231')).toBe('from … to 2026-02-28')
    expect(time('redat <= 20261231')).toBe('from … to 2026-12-31')
    expect(time('redat < 20261300')).toBe('from … to 2026-12-31')
    expect(time('redat < 20261299')).toBe('from … to 2026-12-31')
    expect(time('redat >= 20260600')).toBe('from 2026-06-01 to …')
  })
  test('that says nothing of a day is not taken for one', () => {
    for (const condition of ['redat = 20260231', 'redat <> 20260231', 'redat > 5', 'menge = 20260101', "budat > 'x'", "budat > '00000100'", "budat < '99991300'", 'redat/100 = 202613', 'redat/100 = 202600', 'bezdat >= 0']) expect([condition, /\d-\d/.test(where(condition))]).toEqual([condition, false])
    // the difference of the digits is no number of days
    expect(said('select avg(bezdat - redat) as n from rech_k')).not.toContain('days_between')
  })
})
