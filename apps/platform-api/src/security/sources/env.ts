/** What the reading of other scanners works with (SCN-3): the platform's parts, or a test's. */
import type { Db, JobQueue } from '@nexgile/db'
import type { Logger } from '../../observability/logger.ts'
import type { ReadCode, ScannedRepository } from '../findings/code.ts'
import type { FindingsEnv } from '../findings/take.ts'
import type { PipelineReader } from './pipeline.ts'
import type { AskReach } from './reach.ts'
import type { ScannerReader } from './scanner.ts'
import type { SourceRow } from './store.ts'

export const SOURCE_LIMITS = {
  /** Between two readings of a scanner. */
  everyMs: 3_600_000,
  /** After it gave no answer. */
  againMs: 15 * 60_000,
  /** One job reads so long, then the next one goes on. */
  passMs: 4 * 60_000,
  /** A reading that was not finished after this begins anew: what its first pages said is too old. */
  readingMs: 6 * 3_600_000,
  /** Pages of a list of projects, and of the entries of one. */
  projectPages: 50,
  pages: 200,
  entries: 10_000,
  /** Entries that are missing and are asked for by their name: in one reading of a project, and at once. The others are asked for in the next one. */
  looks: 1_000,
  looksAtOnce: 100,
  /** Tries to write one state. */
  tries: 10,
  /** States that one job writes. */
  writes: 100,
} as const

export interface SourcesEnv {
  db: Db
  queue: JobQueue
  logger: Logger
  now: () => number
  findings: FindingsEnv
  /** A reader for a scanner; of one that reads the repositories themselves, for this repository. Throws a `SourceTrouble` when there is none. */
  readerOf: (orgId: string, source: SourceRow, repository: ScannedRepository | null) => Promise<ScannerReader>
  /** A reader with a key that is not kept yet. */
  readerWith: (source: Pick<SourceRow, 'kind' | 'address' | 'account'>, key: string) => ScannerReader
  pipelineOf: (orgId: string, source: SourceRow, repository: ScannedRepository) => Promise<PipelineReader>
  codeAt: (orgId: string, repository: ScannedRepository, place: { branch: string; commit: string | null }) => Promise<{ commit: string; read: ReadCode } | null>
  /** The code graph of a workspace that runs. */
  codeGraph: { enabled: (orgId: string) => boolean; reach: AskReach }
  limits: { [K in keyof typeof SOURCE_LIMITS]: number }
}
