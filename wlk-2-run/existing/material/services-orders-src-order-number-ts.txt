import type { Clock } from '../../../packages/common/src/clock.ts'
import type { Table } from '../../../packages/common/src/table.ts'

export interface Counter {
  id: string
  last: number
}

/** QF-2026-000123: the year, and a number that begins again at 1 each year. No number is given twice. */
export async function nextOrderNumber(counters: Table<Counter>, clock: Clock): Promise<string> {
  const year = clock.now().getUTCFullYear()
  const id = `orders-${year}`
  await counters.add({ id, last: 0 })
  const counter = await counters.change(id, c => ({ ...c, last: c.last + 1 }))
  return `QF-${year}-${String(counter!.last).padStart(6, '0')}`
}
