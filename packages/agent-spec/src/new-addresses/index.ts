/**
 * A list with which everybody in a company gets another email address: the one of before and the one of now, as a table in a file (docs/agents/change-sign-in.md,
 * docs/cloud/single-customer.md, #2215). The Runtime and an installation of Studio take the same one.
 */
import { csvRows, type CsvRow, SEPARATORS } from '../expr/csv-text.ts'

export interface NewAddress {
  /** In the list, from 1. */
  line: number
  before: string
  now: string
}
export type ReadList = { ok: true; lines: NewAddress[] } | { ok: false; why: string }

const EMAIL = /^[^\s@]+@[^\s@]+$/

/** The list, or what is wrong with it. One line that cannot be read makes the whole list one that nobody should use: what else is wrong in it, nobody knows. */
export function readNewAddresses(text: string): ReadList {
  const no = (why: string): ReadList => ({ ok: false, why })
  const firstLine = text.slice(0, text.search(/[\r\n]/) >>> 0)
  const separator = SEPARATORS.find((one) => firstLine.includes(one)) ?? ','
  const rows: CsvRow[] = []
  for (const work = csvRows(text, separator); ; ) {
    const { done, value } = work.next()
    if (!done) rows.push(value)
    else if (value !== null) return no(value)
    else break
  }
  // the titles of the columns
  if (rows[0] && !rows[0].cells.some((cell) => cell.includes('@'))) rows.shift()
  if (rows.length === 0) return no('there is no address in it')
  const lines: NewAddress[] = []
  const seen = { before: new Map<string, number>(), now: new Map<string, number>() }
  for (const { line, cells } of rows) {
    const [before, now, ...more] = cells.map((cell) => cell.trim())
    if (!before || !now || more.some((cell) => cell !== '')) return no(`line ${line} does not have two cells: the address of before and the one of now`)
    const wrong = [before, now].find((one) => one.length > 320 || !EMAIL.test(one))
    if (wrong !== undefined) return no(`${JSON.stringify(wrong.slice(0, 320))} in line ${line} is not an email address`)
    for (const [side, address] of Object.entries({ before, now }) as Array<['before' | 'now', string]>) {
      const first = seen[side].get(address.toLowerCase())
      if (first !== undefined) return no(side === 'now' ? `line ${first} and line ${line} give two people the same address, ${address}` : `line ${first} and line ${line} both say what becomes of ${address}`)
      seen[side].set(address.toLowerCase(), line)
    }
    lines.push({ line, before, now })
  }
  return { ok: true, lines }
}
