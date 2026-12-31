/**
 * The table of all functions that were walked in the running product (WLK-6, docs/test-scenarios/depth/walks/all-functions.md):
 * reads its rows, counts them, and says what is wrong with them. A row without a state, a picture or a day of its own is an
 * empty promise, so the test beside it (`scripts/__tests__/depth-functions.test.ts`) refuses it.
 */
import { join } from 'node:path'

export const FUNCTIONS_FILE = join(import.meta.dir, '../../docs/test-scenarios/depth/walks/all-functions.md')
/** So many functions the list of 30 December had. */
export const FUNCTIONS = 159
/** The day before the walk could begin: a row with an older day says nothing about the product of today. */
export const FIRST_DAY = '2026-12-31'

const BEFORE = ['there', 'in part', 'missing'] as const
export type Before = (typeof BEFORE)[number]
export interface FunctionRow {
  number: number
  what: string
  before: Before
  day: string
  /** `yes`, or what stands in its way: an open issue, or a decision that the owner has not taken. */
  state: 'yes' | 'issue' | 'waits'
  picture: string
  seen: string
}

const STATE = /^(?:(yes)|(no), \[#\d+\]\([^)]+\/issues\/\d+\)|(waits) for the owner, \[#\d+\]\([^)]+\/issues\/\d+\))$/
const PICTURE = /^\[picture\]\((https:\/\/raw\.githubusercontent\.com\/[^)\s]+\/pictures\/WLK-6\/(\d{3})\.(?:png|webp))\)$/

/** The rows of the table, and each line of it that is not one. */
export function readFunctions(text: string): { rows: FunctionRow[]; problems: string[] } {
  const rows: FunctionRow[] = []
  const problems: string[] = []
  for (const line of text.split('\n').filter((l) => /^\|\s*\d+\s*\|/.test(l))) {
    const [number, what, before, day, state, picture, seen, ...rest] = line.split(/(?<!\\)\|/).slice(1, -1).map((cell) => cell.trim())
    const at = `line ${number}`
    const [, yes, no, waits] = STATE.exec(state ?? '') ?? []
    const [, address, name] = PICTURE.exec(picture ?? '') ?? []
    if (rest.length > 0 || seen === undefined) problems.push(`${at}: seven cells are expected`)
    if (!what) problems.push(`${at}: no function`)
    if (!BEFORE.includes(before as Before)) problems.push(`${at}: "${before}" is no state of 30 December`)
    if (!yes && !no && !waits) problems.push(`${at}: "${state}" is neither yes nor an issue`)
    if (!address) problems.push(`${at}: no picture`)
    else if (Number(name) !== Number(number)) problems.push(`${at}: shows the picture of ${Number(name)}`)
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day ?? '') || Number.isNaN(Date.parse(day!))) problems.push(`${at}: "${day}" is no day`)
    else if (day! < FIRST_DAY) problems.push(`${at}: was walked on ${day}, before the product was finished`)
    if (!seen) problems.push(`${at}: does not say what was seen`)
    rows.push({ number: Number(number), what: what ?? '', before: before as Before, day: day ?? '', state: yes ? 'yes' : waits ? 'waits' : 'issue', picture: address ?? '', seen: seen ?? '' })
  }
  const numbers = rows.map((r) => r.number)
  for (let n = 1; n <= FUNCTIONS; n++) {
    const times = numbers.filter((one) => one === n).length
    if (times !== 1) problems.push(`function ${n} stands ${times} times in the table`)
  }
  for (const n of numbers) if (n < 1 || n > FUNCTIONS) problems.push(`function ${n} is not one of the ${FUNCTIONS}`)
  const seen = new Map<string, number>()
  for (const row of rows) {
    const other = seen.get(row.what.toLowerCase())
    if (other) problems.push(`functions ${other} and ${row.number} have the same name`)
    seen.set(row.what.toLowerCase(), row.number)
  }
  return { rows, problems }
}

/** The numbers above the table: those of 30 December and those of the walk. */
export function countFunctions(rows: FunctionRow[]): { before: Record<Before, number>; now: Record<FunctionRow['state'], number> } {
  const before = { there: 0, 'in part': 0, missing: 0 }
  const now = { yes: 0, issue: 0, waits: 0 }
  for (const row of rows) {
    before[row.before]++
    now[row.state]++
  }
  return { before, now }
}
