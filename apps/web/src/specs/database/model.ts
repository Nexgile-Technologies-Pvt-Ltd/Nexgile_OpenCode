/**
 * The words and rules of imported databases (DBR-1.2), with no React so the tests read them directly: which files may be
 * picked, the sentence of a file that did not become a version, how a routine is named, and the sentence of a refused
 * call. The kind of an object ("package body") and why its text is not readable ("wrapped") are the database's own
 * words, written by the export script, and are shown as they are.
 */
import {
  CODE_IMPORT_LIMITS,
  type CodeComparison,
  type CodeImport,
  type CodeImportDatabase,
  type CodeImportFailure,
  type CodeImportUploadBody,
  type CodeImportVersion,
  type ComparedRepository,
  type SpecProjectRepository,
} from '@nexgile/platform-client'
import { diffLines, type DiffLine } from '@nexgile/shared/artifacts/version-diff'
import { codeOf, reasonOf } from '../../shell/errors'
import { specsProblem, type SpecsProblem } from '../specs-errors'

/** The guide with the scripts, for the person who runs one. */
export const DATABASE_EXPORT_GUIDE_URL = 'https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/blob/main/docs/cloud/database-export.md'

/** Names of products, the same in every language. */
export const DATABASE_NAMES: Readonly<Record<CodeImportDatabase, string>> = {
  oracle: 'Oracle Database',
  sqlserver: 'SQL Server',
  postgresql: 'PostgreSQL',
  db2: 'Db2',
  mysql: 'MySQL',
  mariadb: 'MariaDB',
}

/** The database with its version, which most scripts write as a bare number. */
export const databaseWithVersion = (database: CodeImportDatabase, server: string): string => {
  const name = DATABASE_NAMES[database]
  return server.toLowerCase().includes(name.toLowerCase()) ? server : `${name} ${server}`.trim()
}

/** Of a project's imports, without the uploaded code (RPO-17, `uploads/`). */
export const databasesOf = (items: readonly CodeImport[]): CodeImport[] => items.filter((i) => i.kind === 'database')

/** Without the imports: the repositories of a Git host, which can be exported to, watched and disconnected. */
export type HostedRepository<T extends Pick<SpecProjectRepository, 'provider'>> = T & { provider?: Exclude<T['provider'], 'import'> }
export const hostedRepositories = <T extends Pick<SpecProjectRepository, 'provider'>>(items: readonly T[]): Array<HostedRepository<T>> => items.filter((r): r is HostedRepository<T> => r.provider !== 'import')

// ── the picked file ─────────────────────────────────────────────────────────

export const IMPORT_ACCEPT = '.txt,.zip,.gz'

const CONTENT_TYPES: Readonly<Record<string, CodeImportUploadBody['contentType']>> = { txt: 'text/plain', zip: 'application/zip', gz: 'application/gzip' }

/** The end of the name decides: browsers call a `.gz` file many things, and some give none. */
export const importContentType = (name: string): CodeImportUploadBody['contentType'] | null => CONTENT_TYPES[/\.([^.]+)$/.exec(name)?.[1]?.toLowerCase() ?? ''] ?? null

export type ImportPickReason = 'type' | 'empty' | 'size' | 'name'

/** Why a picked file is refused before anything is sent; null for one that may go. */
export function importPickProblem(file: { name: string; size: number }): ImportPickReason | null {
  const name = file.name.trim()
  if (!importContentType(name)) return 'type'
  if (file.size === 0) return 'empty'
  if (file.size > CODE_IMPORT_LIMITS.fileBytes) return 'size'
  return name.length > 255 || /[\p{Cc}/\\]/u.test(name) ? 'name' : null
}

export const IMPORT_PICK_KEYS: Readonly<Record<ImportPickReason, string>> = {
  type: 'specs.database.pick.type',
  empty: 'specs.database.pick.empty',
  size: 'specs.database.pick.size',
  name: 'specs.database.pick.name',
}

// ── what became of it ───────────────────────────────────────────────────────

const FAILURE_KEYS: Readonly<Partial<Record<CodeImportFailure, string>>> = {
  not_an_export: 'specs.database.failure.notAnExport',
  newer_version: 'specs.database.failure.newerVersion',
  cut_off: 'specs.database.failure.cutOff',
  damaged: 'specs.database.failure.damaged',
  too_many_objects: 'specs.database.failure.tooManyObjects',
  too_large: 'specs.database.failure.tooLarge',
  archive_files: 'specs.database.failure.archiveFiles',
  archive_damaged: 'specs.database.failure.archiveDamaged',
  other_database: 'specs.database.failure.otherDatabase',
  too_slow: 'specs.database.failure.tooSlow',
  upload_rejected: 'specs.database.failure.uploadRejected',
  upload_stopped: 'specs.database.failure.uploadStopped',
}
/** Why the newest file is no version; the reasons of an uploaded archive (`uploads/model.ts`) are none of an export. */
export const importFailureKey = (failure: CodeImportFailure | null): string => (failure && FAILURE_KEYS[failure]) ?? 'specs.database.failure.failed'

/** The newest upload when it is not (yet) a version, or null. */
export const pendingVersion = (i: Pick<CodeImport, 'latest'>): CodeImportVersion | null => (i.latest && i.latest.state !== 'ready' ? i.latest : null)

/** Something of it is being read or compared now, so its page reads it again soon. */
export const importIsWorking = (i: Pick<CodeImport, 'latest'>): boolean => i.latest?.state === 'processing' || i.latest?.state === 'uploading'
export const comparisonIsWorking = (c: Pick<CodeComparison, 'state'>): boolean => c.state === 'waiting' || c.state === 'running'

/** How often a page reads again what is being worked on. */
export const IMPORT_POLL_MS = 3_000

/** When the script ran: an ISO time as it wrote it, or null for another text. */
export const exportTime = (exportedAt: string): string | null => (/^\d{4}-\d\d-\d\d[T ]\d\d:\d\d/.test(exportedAt) && Number.isFinite(Date.parse(exportedAt)) ? exportedAt : null)

// ── the comparison ──────────────────────────────────────────────────────────

/** `sales.close_day`, with a trigger's table or a routine's arguments in brackets. */
export const routineName = (r: { schema: string | null; name: string; detail: string | null }): string => `${r.schema === null ? '' : `${r.schema}.`}${r.name}${r.detail === null ? '' : ` (${r.detail})`}`

export const REPOSITORY_NOTE_KEYS: Readonly<Record<NonNullable<ComparedRepository['note']>, string>> = {
  not_read: 'specs.database.compare.notRead',
  too_many_files: 'specs.database.compare.tooManyFiles',
  part: 'specs.database.compare.part',
}

/** Rows of a list before **Show all**. */
export const LIST_FIRST = 20

// ── a file ──────────────────────────────────────────────────────────────────

/** The lines an address marks (`#L5`, `#L5-L9`), the smaller first; null for another fragment. */
export function linesOfHash(hash: string): { from: number; to: number } | null {
  const m = /^#L([1-9]\d{0,8})(?:-L?([1-9]\d{0,8}))?$/.exec(hash)
  if (!m) return null
  const [a, b] = [Number(m[1]), Number(m[2] ?? m[1])]
  return { from: Math.min(a, b), to: Math.max(a, b) }
}

/** Lines shown around a change. */
const CONTEXT = 3

/** The changed lines between two texts with a few around them; null stands for lines that are left out. */
export function changedLines(before: string, after: string): Array<DiffLine | null> {
  const lines = diffLines(before, after)
  const near = new Uint8Array(lines.length)
  lines.forEach((line, i) => {
    if (line.kind !== 'same') near.fill(1, Math.max(0, i - CONTEXT), i + CONTEXT + 1)
  })
  const out: Array<DiffLine | null> = []
  lines.forEach((line, i) => {
    if (near[i]) out.push(line)
    else if (i === 0 || near[i - 1]) out.push(null)
  })
  return out
}

// ── refusals ────────────────────────────────────────────────────────────────

export function importProblem(error: unknown): SpecsProblem {
  const code = codeOf(error)
  if (code === 'feature_disabled') return { key: 'specs.database.errors.off' }
  if (code === 'limit_reached') return { key: 'specs.database.errors.limit', values: { max: CODE_IMPORT_LIMITS.perProject, versions: CODE_IMPORT_LIMITS.versions } }
  if (code === 'conflict' && reasonOf(error) === 'import_running') return { key: 'specs.database.errors.running' }
  return specsProblem(error)
}
