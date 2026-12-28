/**
 * What is done with uploaded tables (OLD-8), in a process of its own (`child.ts`) that ends after each task: 50 MB of rows need more than
 * a gigabyte of memory, and a real value must stay in no memory longer than the work. The answer holds kinds, counts, headings and the
 * finished files, and for a failure its code and place: never an error's text, which could quote a file.
 */
import type { TestDataChecks, TestDataFailure, TestDataTableDecisions, TestDataTableFacts } from '@nexgile/platform-client/schemas/specs-test-data'
import { ChecksStopped, ChecksUnavailable, createThreadRunner, type RunnerWorker, type ThreadRunner } from '../../specs/checks/runner.ts'
import { OwnProcess } from '../../studio/reading/process.ts'
import { factsOf } from './columns.ts'
import { readTables, UploadFault, type UploadedFile } from './file.ts'
import { decisionProblems, makeHarmless } from './harmless.ts'
import { writeTable, type StoredTable } from './table-csv.ts'

export type UploadWork =
  /** What the columns hold, before anybody decided. */
  | { task: 'look'; files: UploadedFile[] }
  /** The rows made harmless and checked; without files when a check stops them. */
  | { task: 'harmless'; files: UploadedFile[]; decisions: TestDataTableDecisions[] }
  /** The rows as they are. */
  | { task: 'real'; files: UploadedFile[] }

export interface FinishedTable extends StoredTable {
  name: string
  columns: string[]
  rows: number
}
export interface UploadResult {
  facts: TestDataTableFacts[]
  checks: TestDataChecks | null
  tables: FinishedTable[]
}
export type WorkAnswer = { ok: true; result: UploadResult } | { ok: false; failure: TestDataFailure; table: number | null; row: number | null }

export function doWork(work: UploadWork): WorkAnswer {
  try {
    const tables = readTables(work.files)
    // the rows are read, and the files are as large again
    work.files.length = 0
    const facts = factsOf(tables)
    let checks: TestDataChecks | null = null
    let isReady = work.task === 'real'
    if (work.task === 'harmless') {
      if (decisionProblems(facts, work.decisions).length > 0) throw new UploadFault('failed')
      const made = makeHarmless(tables, facts, work.decisions)
      checks = made.checks
      isReady = made.isHarmless
    }
    return { ok: true, result: { facts, checks, tables: isReady ? tables.map(({ name, columns, rows }) => ({ name, columns, rows: rows.length, ...writeTable(columns, rows) })) : [] } }
  } catch (error) {
    if (!(error instanceof UploadFault)) throw error
    return { ok: false, failure: error.failure, table: error.table, row: error.row }
  }
}

/** The longest that one upload may take; the largest one takes about 15 seconds. */
const TIMEOUT_MS = 3 * 60_000
const MB = 1024 * 1024
/** The rows in memory, their stand-ins and the finished files: some 25 times the files. */
const mostMemory = (request: unknown) => (300 + 28 * ((request as UploadWork).files.reduce((sum, f) => sum + f.bytes.byteLength, 0) / MB)) * MB

type Request = UploadWork & { id: number }

/** Runs one upload after the other. */
export function createUploadWorker({ timeoutMs = TIMEOUT_MS, createWorker }: { timeoutMs?: number; createWorker?: () => RunnerWorker } = {}): { run(work: UploadWork): Promise<WorkAnswer>; close(): void } {
  const threads = createThreadRunner<Request, WorkAnswer>({
    timeoutMs,
    maxQueued: 20,
    workers: 1,
    // it does not stay: what it read is gone with it
    createWorker: createWorker ?? (() => new OwnProcess({ child: new URL('./child.ts', import.meta.url), mostMemory, staysWith: 0 })),
  })
  return {
    close: () => threads.close(),
    async run(work) {
      try {
        return await threads.run(work as Parameters<ThreadRunner<Request, WorkAnswer>['run']>[0])
      } catch (error) {
        if (error instanceof ChecksStopped) return { ok: false, failure: 'too_slow', table: null, row: null }
        if (error instanceof ChecksUnavailable) throw new Error(`the rows could not be worked on (${error.reason})`)
        throw error
      }
    },
  }
}
