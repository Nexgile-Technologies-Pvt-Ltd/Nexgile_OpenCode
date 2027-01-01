/**
 * How long the closed process takes, and how much memory (docs/agents/questions-across.md):
 *
 *   bun packages/data-across/bench/join/speed.ts          all of it, in about a minute
 *   bun packages/data-across/bench/join/speed.ts small    one of: small, in-a-row, at-once, large
 */
import { readdirSync, readFileSync } from 'node:fs'
import { closedProcess, type ClosedTable, type Row } from '../../src/join/index.ts'

const SQL = 'select c.country, sum(o.amount), count(*) from o join c on o.customer = c.no group by 1 order by 1'
const PIECE = 10_000
/** In pieces, as a source gives them. They are made before, so that nobody measures how they are made. */
const pieces = (rows: number, make: (at: number) => Row): Row[][] => Array.from({ length: Math.ceil(rows / PIECE) }, (_, piece) => Array.from({ length: Math.min(PIECE, rows - piece * PIECE) }, (_, at) => make(piece * PIECE + at)))
const number = (at: number): string => `C-${String(at).padStart(6, '0')}`
const customers = (rows: number): ClosedTable => ({ name: 'c', columns: [{ name: 'no', type: 'varchar' }, { name: 'country', type: 'varchar' }], rows: pieces(rows, (at) => [number(at), `D${at % 7}`]) })
const orders = (rows: number, of: number, times = 1): ClosedTable => {
  const made = pieces(rows, (at) => [number((at * 7_919) % of), ((at % 99_999) / 100).toFixed(2), '2026-12-15'])
  return { name: 'o', columns: [{ name: 'customer', type: 'varchar' }, { name: 'amount', type: 'number' }, { name: 'day', type: 'date' }], rows: (function* () { for (let at = 0; at < times; at++) yield* made })() }
}
const at = (times: number[], share: number): number => Math.round(times.toSorted((a, b) => a - b)[Math.floor(times.length * share)]! * 10) / 10

const closed = closedProcess()
const ask = async (rows: [number, number], times = 1) => {
  const tables = [orders(rows[0], rows[1], times), customers(rows[1])]
  const from = performance.now()
  const answer = await closed.ask({ tables, statements: [{ sql: SQL, limit: 100 }] })
  if (!answer.ok) throw new Error(answer.why)
  return { ms: performance.now() - from, used: answer.used }
}
/** The most memory that one of our processes had, in MB. Only Linux says it. */
function mostMemory(): number {
  const sizes = readdirSync('/proc').filter((name) => /^\d+$/.test(name)).map((pid) => {
    try {
      return readFileSync(`/proc/${pid}/cmdline`, 'utf8').includes('join/child.ts') ? Number(/VmHWM:\s+(\d+)/.exec(readFileSync(`/proc/${pid}/status`, 'utf8'))?.[1] ?? 0) / 1024 : 0
    } catch {
      return 0
    }
  })
  return Math.round(Math.max(...sizes))
}

const MEASURES: Record<string, () => Promise<string>> = {
  async small() {
    const times: number[] = []
    for (let round = 0; round < 40; round++) {
      // as people ask: the next process has begun meanwhile
      await Bun.sleep(300)
      times.push((await ask([1_000, 1_000])).ms)
    }
    return `1,000 and 1,000 rows, one question now and then: p50 ${at(times, 0.5)} ms, p95 ${at(times, 0.95)} ms`
  },
  async 'in-a-row'() {
    const times: number[] = []
    for (let round = 0; round < 40; round++) times.push((await ask([1_000, 1_000])).ms)
    return `the same, one directly after the other: p50 ${at(times, 0.5)} ms, p95 ${at(times, 0.95)} ms`
  },
  async 'at-once'() {
    const from = performance.now()
    const all = await Promise.all(Array.from({ length: 50 }, () => ask([1_000, 1_000])))
    return `the same, 50 at once: all ${all.length} after ${Math.round(performance.now() - from)} ms`
  },
  async large() {
    let most = 0
    const watch = process.platform === 'linux' ? setInterval(() => (most = Math.max(most, mostMemory())), 50) : undefined
    const { ms, used } = await ask([50_000, 500_000], 100)
    clearInterval(watch)
    return `5 million and 500,000 rows (${Math.round(used.bytes / 1e6)} MB of text): ${Math.round(ms)} ms, ${Math.round(used.ms)} ms of it for the statement, the process had at most ${most} MB`
  },
}
for (const [name, measure] of Object.entries(MEASURES)) if (process.argv[2] === undefined || process.argv[2] === name) console.log(await measure())
closed.rest()
