/**
 * Questions that read whole tables (LST-4). PostgreSQL counts for each table how often all of it was read, and it writes the plan of each question that
 * takes its time into its log (`auto_explain`). A table that grows with use and is read as a whole again and again needs an index.
 */
import type { SQL } from 'bun'

export interface FullTable {
  table: string
  /** Times that all of it was read in this while, and rows that were read so. */
  times: number
  rows: number
  /** Rows that it has. */
  size: number
  /** The question that read most of it, where its plan was written; without its values. */
  question: string | null
}
type Reads = Map<string, { times: number; rows: number }>

/** Settings of the PostgreSQL whose log is read here. */
export const PLAN_SETTINGS = ['shared_preload_libraries=pg_stat_statements,auto_explain', 'auto_explain.log_min_duration=10', 'auto_explain.sample_rate=0.25', 'auto_explain.log_format=json', 'auto_explain.log_parameter_max_length=0']

export async function tableReads(sql: SQL): Promise<Reads> {
  const rows = await sql<Array<{ table: string; times: number; rows: number }>>`select relname as table, seq_scan::float as times, seq_tup_read::float as rows from pg_stat_user_tables`
  return new Map(rows.map(({ table, ...one }) => [table, one]))
}

/** Fewer rows than this are read fastest as a whole. */
const SMALL = 500

interface Plan { 'Node Type': string; 'Relation Name'?: string; 'Plan Rows': number; Plans?: Plan[] }

/** Of a log with plans: by table, the questions that read all of it, and how often each. */
export function questionsOf(log: string): Map<string, Map<string, number>> {
  const out = new Map<string, Map<string, number>>()
  // a plan stands on the lines after its first one, each with a tab before it
  for (const [, text] of log.matchAll(/duration: [\d.]+ ms {2}plan:\n((?:\t.*\n?)+)/g)) {
    let one: { 'Query Text': string; Plan: Plan }
    try {
      one = JSON.parse(text!)
    } catch {
      continue
    }
    const look = (plan: Plan): void => {
      const table = plan['Relation Name']
      if (plan['Node Type'] === 'Seq Scan' && table) {
        const questions = out.get(table) ?? new Map<string, number>()
        const question = one['Query Text'].replace(/\s+/g, ' ').trim().slice(0, 600)
        questions.set(question, (questions.get(question) ?? 0) + 1)
        out.set(table, questions)
      }
      plan.Plans?.forEach(look)
    }
    look(one.Plan)
  }
  return out
}

export async function fullTables(sql: SQL, since: Reads, log: string): Promise<FullTable[]> {
  const questions = questionsOf(log)
  const now = await sql<Array<{ table: string; times: number; rows: number; size: number }>>`
    select relname as table, seq_scan::float as times, seq_tup_read::float as rows, n_live_tup::float as size from pg_stat_user_tables where n_live_tup > ${SMALL}`
  return now
    .map(({ table, times, rows, size }) => ({
      table, times: times - (since.get(table)?.times ?? 0), rows: rows - (since.get(table)?.rows ?? 0), size,
      question: [...(questions.get(table) ?? [])].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null,
    }))
    .filter(({ times, rows, size }) => times > 5 && rows / times > size / 2)
    .sort((a, b) => b.rows - a.rows)
    .slice(0, 20)
}
