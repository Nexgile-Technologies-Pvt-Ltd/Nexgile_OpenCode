/** `list_measurements` (IMP-8): what the agent is told of a value, and of which days it is. */
import { describe, expect, test } from 'bun:test'
import { readMeasurementFile } from '../../specs/measurements/read-file.ts'
import { measuredEntry, measuredLine } from '../tools/list-measurements.ts'

const entries = async (rows: readonly string[]) => {
  const read = await readMeasurementFile(new TextEncoder().encode(`name,value,unit,period,source\n${rows.join('\n')}\n`), { decimal: 'point', today: '2026-12-23' })
  return read.series.map((series) => measuredEntry({ series, change: null, places: [] }))
}

describe('what list_measurements says of the worst value', () => {
  test('a value of one day has that day', async () => {
    const [search] = await entries(['Search: answer time,640,ms,2026-11-29,Web server', 'Search: answer time,910,ms,2026-11-30,Web server'])
    expect([search!.worstFrom, search!.worstOn]).toEqual(['2026-11-30', '2026-11-30'])
    expect(measuredLine(search!)).toContain('at worst 910 ms on 2026-11-30 (2 values, 2026-11-29 to 2026-11-30)')
  })

  test('a value of a whole month is of that month, and not of its last day', async () => {
    const [size] = await entries(['Storage: size,412.5,GB,2026-11,Object store'])
    expect([size!.worstFrom, size!.worstOn]).toEqual(['2026-11-01', '2026-11-30'])
    const line = measuredLine(size!)
    expect(line).toContain('at worst 413 GB in the whole of 2026-11-01 to 2026-11-30 (1 value, ')
    expect(line).not.toContain(' on 2026-11-30')
  })

  test('so is a value of several days', async () => {
    const [orders] = await entries(['Orders,5800,orders,2026-11-01 to 2026-11-07,Shop', 'Orders,7400,orders,2026-11-08 to 2026-11-14,Shop'])
    expect(measuredLine(orders!)).toContain('at worst 7400 in the whole of 2026-11-08 to 2026-11-14 (2 values, ')
  })

  test('what changed since the import before is said in a whole sentence', async () => {
    const [search] = await entries(['Search: answer time,640,ms,2026-11-29,Web server'])
    const line = (change: string) => measuredLine({ ...search!, change })
    expect(line('the same')).toContain('; the same as before')
    expect(line('at the same time')).toContain('; at the same time as before')
    expect(line('20 minutes later')).toContain('; 20 minutes later than before')
  })
})
