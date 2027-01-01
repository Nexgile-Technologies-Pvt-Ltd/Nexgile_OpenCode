/** IMP-8: a file of measured values: its columns, units, numbers and periods, and what it is refused for, by column and row. */
import { describe, expect, test } from 'bun:test'
import { MEASURED_DIMENSIONS, MEASUREMENT_COLUMNS, MEASUREMENT_LIMITS } from '@nexgile/platform-client'
import { MARGIN_LIMITS, MEASUREMENT_COLUMNS as MODEL_COLUMNS, measurementTemplate } from '@nexgile/spec-model/measured-targets'
import { MEASURED_DIMENSIONS as MODEL_DIMENSIONS } from '@nexgile/spec-model/measurement-values'
import { QUALITY_SYSTEMS } from '@nexgile/spec-model/quality-catalogue'
import { formatted, excelFile } from '@nexgile/file-readers/testing/excel-file'
import { NO_TABLES, PICTURE, savedTables } from '@nexgile/file-readers/testing/saved-tables'
import { MeasurementFileFault, readMeasurementFile } from '../read-file.ts'

const today = '2026-12-23'
const read = (text: string | Uint8Array, decimal: 'point' | 'comma' = 'point') => readMeasurementFile(typeof text === 'string' ? new TextEncoder().encode(text) : text, { decimal, today })
const fault = async (text: string | Uint8Array, decimal: 'point' | 'comma' = 'point') => {
  try {
    await read(text, decimal)
  } catch (err) {
    if (err instanceof MeasurementFileFault) return [err.fault, err.details]
    throw err
  }
  return null
}
const HEAD = 'name,value,unit,period,source'

describe('a file as Excel makes it', () => {
  const TABLE = [HEAD.split(','), ['Kasse öffnen', '1.5', 's', '2026-11-30', 'Büro'], ['Nightly run: end', '05:25', 'time', '2026-11', ''], ['Köln: Fehler', '7.5', '%', '2026-11-29', '']]
  test('the same values, however Excel, a Mac or an old system saved them', async () => {
    const digests = new Map<string, string[]>()
    // 5:25, November and 7.5 % typed into Excel are a part of a day, the first of November and 0.075, shown in their formats
    const typed = [[...TABLE[0]!], ['Kasse öffnen', 1.5, 's', formatted(46_356, 0), 'Büro'], ['Nightly run: end', formatted(0.225694444444444, 1), 'time', formatted(46_327, 2), null], ['Köln: Fehler', formatted(0.075, 3), '%', formatted(46_355, 0), null]]
    for (const [form, file] of Object.entries(savedTables(TABLE, typed, ['dd.mm.yyyy', 'h:mm', 'mmm yy', '0%']))) {
      const { rows, digest, series } = await read(file)
      expect([form, rows, series.map((s) => s.name)]).toEqual([form, 3, ['Kasse öffnen', 'Nightly run: end', 'Köln: Fehler'].sort((a, b) => series.findIndex((s) => s.name === a) - series.findIndex((s) => s.name === b))])
      digests.set(digest, [...(digests.get(digest) ?? []), form])
    }
    expect([...digests.values()]).toHaveLength(1)
  })
  test('a workbook has the same values whatever was said of the decimal mark', async () => {
    const file = excelFile({ sheets: [{ name: 'S', rows: [HEAD.split(','), ['Search', 1234.5, 'ms', '2026-11-30', null]] }] })
    expect((await read(file, 'comma')).digest).toBe((await read(file, 'point')).digest)
    expect((await read(file, 'comma')).series[0]!.average).toBe(1234.5)
  })
  test('a day with slashes is read when another day of the file says which number is the month', async () => {
    const days = async (...of: string[]) => {
      const { from, to } = await read([HEAD, ...of.map((day, i) => `Search ${i},1,ms,${day},`)].join('\n'))
      return [from, to]
    }
    expect(await days('11/5/2026', '11/30/2026')).toEqual(['2026-11-05', '2026-11-30'])
    expect(await days('5/11/2026', '30/11/2026 22:00')).toEqual(['2026-11-05', '2026-11-30'])
    expect(await days('11/11/2026')).toEqual(['2026-11-11', '2026-11-11'])
    // both, or neither: no day is guessed
    expect(await fault(`${HEAD}\nA,1,ms,11/30/2026,\nB,1,ms,30/11/2026,`)).toEqual(['period_not_read', { column: 'period', row: 2 }])
    expect(await fault(`${HEAD}\nA,1,ms,2026-11-30,\nB,1,ms,11/5/2026,`)).toEqual(['period_not_read', { column: 'period', row: 3 }])
    expect(await fault(`${HEAD}\nA,1,ms,Nov 26,`)).toEqual(['period_not_read', { column: 'period', row: 2 }])
  })
  test('a file that is no table is refused with its reason', async () => {
    for (const [reason, files] of Object.entries(NO_TABLES)) for (const file of files) expect(JSON.stringify(await fault(file))).toBe(JSON.stringify([reason, {}]))
  })
})

describe('a file that is read', () => {
  test('three runs of a night, with the source and the days', async () => {
    const file = await read(`${HEAD}\r\nNightly run: end,04:50,time,2026-11-29,Scheduler\r\nNightly run: end,05:25,time,2026-11-30,Scheduler\r\nNightly run: records,1200000,records,2026-11-30,\r\n\r\n`)
    expect(file).toMatchObject({ rows: 3, from: '2026-11-29', to: '2026-11-30' })
    expect(file.series.map((s) => [s.name, s.values, s.worst, s.worstAt.from, s.sources])).toEqual([
      ['Nightly run: end', 2, 325, '2026-11-30', ['Scheduler']],
      ['Nightly run: records', 1, 1_200_000, '2026-11-30', []],
    ])
  })
  test('other orders of columns, semicolons, a byte order mark, no source, and decimal commas when the person says so', async () => {
    const file = await read('\ufeffUnit;Name;Period;Value\nms;Suche;30.11.2026;1.200,5\ns;suche;29.11.2026;0,3\n', 'comma')
    expect(file.series).toHaveLength(1)
    expect(file.series[0]).toMatchObject({ name: 'Suche', values: 2, worst: 1200.5, best: 300 })
  })
  test('the same values are the same file, in another order and in other units', async () => {
    const [a, b, c] = await Promise.all([read(`${HEAD}\nSearch,300,ms,2026-11-30,x\nSearch,1,s,2026-11-29,x\n`), read(`${HEAD}\nsearch,1000,ms,2026-11-29,x\nSearch,0.3,s,2026-11-30,x\n`), read(`${HEAD}\nSearch,301,ms,2026-11-30,x\nSearch,1,s,2026-11-29,x\n`)])
    expect(a!.digest).toBe(b!.digest)
    expect(a!.digest).not.toBe(c!.digest)
  })
  test('the template of every kind of system', async () => {
    for (const system of QUALITY_SYSTEMS) expect((await read(measurementTemplate(system))).rows).toBeGreaterThan(0)
  })
  test('50,000 rows, and not one more', async () => {
    const line = (i: number) => `Search: answer time,${(i % 900) + 1},ms,2026-11-${String((i % 30) + 1).padStart(2, '0')},Log`
    const lines = Array.from({ length: MEASUREMENT_LIMITS.rows }, (_, i) => line(i)).join('\n')
    expect(lines.length).toBeLessThan(MEASUREMENT_LIMITS.bytes)
    expect((await read(`${HEAD}\n${lines}`)).series[0]).toMatchObject({ values: 50_000, worst: 900 })
    expect(await fault(`${HEAD}\n${lines}\n${line(1)}`)).toEqual(['too_many_rows', { most: 50_000 }])
  })
})

describe('a file that is refused says where, never the value', () => {
  test('columns', async () => {
    expect(await fault('hello')).toEqual(['not_a_table', {}])
    expect(await fault(`${HEAD}\n`)).toEqual(['empty', {}])
    expect(await fault('name,value,period\nSearch,1,2026-11-30\n')).toEqual(['column_missing', { column: 'unit' }])
    expect(await fault('name,value,unit,unit,period\nSearch,1,ms,ms,2026-11-30\n')).toEqual(['column_twice', { column: 'unit' }])
    expect(await fault('name,value,unit,period,machine\nSearch,1,ms,2026-11-30,4\n')).toEqual(['column_unknown', { column: 'machine' }])
    expect(await fault(`${HEAD}\nSearch,1,ms\n`)).toEqual(['cells', { row: 2 }])
    expect(await read('name,value,unit,period,\nSearch,1,ms,2026-11-30,\n')).toMatchObject({ rows: 1 })
    // Excel ends its lines earlier where the last columns of 16 rows are empty, and another program writes more separators than headings
    expect(await read('name;value;unit;period;source\r\nSearch;1;ms;2026-11-30\r\nSearch;3;ms;2026-11-30;the log\r\nSearch;2;ms;2026-11-30;;\r\n')).toMatchObject({ rows: 3, series: [{ values: 3 }] })
    expect(await fault('name,value,unit,period\nSearch,1,ms,2026-11-30,Berlin\n')).toEqual(['cells', { row: 2 }])
  })
  test('people', async () => {
    expect(await fault('name,value,unit,period,operator\nSearch,1,ms,2026-11-30,anna@web-post.test\n')).toEqual(['personal_data', { column: 'operator', row: 2 }])
    expect(await fault(`${HEAD}\nSearch,1,ms,2026-11-29,nginx\nSearch,1,ms,2026-11-30,by anna@web-post.test\n`)).toEqual(['personal_data', { column: 'source', row: 3 }])
    expect(await fault(`${HEAD}\nanna@web-post.test,1,ms,2026-11-30,\n`)).toEqual(['personal_data', { column: 'name', row: 2 }])
    // a whole column of names has no line of its own
    const people = ['Anna Weber', 'Peter Novak', 'Maria Rossi', 'Jonas Lind', 'Clara Berg', 'Ivan Petrov']
    expect(await fault(`name,value,unit,period,employee\n${people.map((p, i) => `Search,1,ms,2026-11-0${i + 1},${p}`).join('\n')}\n`)).toEqual(['personal_data', { column: 'employee' }])
  })
  test('units, values and periods', async () => {
    const ok = 'Search,300,ms,2026-11-30,'
    expect(await fault(`${HEAD}\n${ok}\nSearch,300,mss,2026-11-30,\n`)).toEqual(['unit_unknown', { column: 'unit', row: 3 }])
    expect(await fault(`${HEAD}\n${ok}\nSearch,300,,2026-11-30,\n`)).toEqual(['unit_unknown', { column: 'unit', row: 3 }])
    expect(await fault(`${HEAD}\n${ok}\n\nSearch,"4,9",ms,2026-11-30,\n`)).toEqual(['value_not_read', { column: 'value', row: 4 }])
    expect(await fault(`${HEAD}\nSearch,300,ms,03/04/2026,\n`)).toEqual(['period_not_read', { column: 'period', row: 2 }])
    expect(await fault(`${HEAD}\nSearch,300,ms,2026-12-24,\n`)).toBeNull()
    expect(await fault(`${HEAD}\nSearch,300,ms,2026-12-25,\n`)).toEqual(['period_ahead', { column: 'period', row: 2 }])
    expect(await fault(`${HEAD}\n,300,ms,2026-11-30,\n`)).toEqual(['name_missing', { column: 'name', row: 2 }])
  })
  test('one name with a time and a size', async () => {
    expect(await fault(`${HEAD}\nSearch,300,ms,2026-11-30,\nSearch,0.3,s,2026-11-29,\nLoad,1,GB,2026-11-30,\nsearch,3,GB,2026-11-30,\n`)).toEqual(['units_mixed', { column: 'unit', row: 5 }])
  })
  test('lengths, characters and names', async () => {
    expect(await fault(`${HEAD}\n${'x'.repeat(121)},1,ms,2026-11-30,\n`)).toEqual(['too_long', { column: 'name', row: 2, most: 120 }])
    expect(await fault(`${HEAD}\nSea\u202erch,1,ms,2026-11-30,\n`)).toEqual(['characters', { column: 'name', row: 2 }])
    expect(await fault(new Uint8Array([110, 97, 109, 101, 255, 254, 44]))).toEqual(['column_missing', { column: 'name' }])
    expect(await fault(PICTURE)).toEqual(['unreadable', {}])
    const many = Array.from({ length: 201 }, (_, i) => `Job ${i},1,min,2026-11-30,`).join('\n')
    expect(await fault(`${HEAD}\n${many}`)).toEqual(['too_many_names', { most: 200 }])
  })
})

test("the client's lists are the model's", () => {
  expect([...MEASURED_DIMENSIONS]).toEqual([...MODEL_DIMENSIONS])
  expect([...MEASUREMENT_COLUMNS]).toEqual([...MODEL_COLUMNS])
  expect<number[]>([MEASUREMENT_LIMITS.marginMin, MEASUREMENT_LIMITS.marginMax]).toEqual([Math.min(MARGIN_LIMITS.percent.min, MARGIN_LIMITS.minutes.min), Math.max(MARGIN_LIMITS.percent.max, MARGIN_LIMITS.minutes.max)])
})
