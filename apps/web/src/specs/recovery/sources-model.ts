/**
 * SOU-1: what the page of a long run says of what it read beside the code, in words and without React ("What I read",
 * docs/specs/recovery-runs.md#what-a-run-reads): the facts of a file, how much of it was read, and why one was not.
 */
import type { RecoveryArea, RecoveryNotRead, RecoveryRun, RecoverySourceFile, RecoverySources } from '@nexgile/platform-client'
import { formatMonth } from '../../format'
import { serverNow } from '../../server-clock'

export interface Words {
  key: string
  values?: Record<string, unknown>
}

/** Rows that a list shows before somebody asks for all of them. */
export const SOURCES_SHOWN = 8
export const PROMISES_SHOWN = 10

export const NOT_READ_KEYS = {
  left_out: 'specs.recovery.sources.why.leftOut',
  waiting: 'specs.recovery.sources.why.waiting',
  replaced: 'specs.recovery.sources.why.replaced',
  withdrawn: 'specs.recovery.sources.why.withdrawn',
  ended: 'specs.recovery.sources.why.ended',
  not_yet: 'specs.recovery.sources.why.notYet',
  unreadable: 'specs.recovery.sources.why.unreadable',
  in_work: 'specs.recovery.sources.why.inWork',
  held: 'specs.recovery.sources.why.held',
  not_theirs: 'specs.recovery.sources.why.notTheirs',
  kept: 'specs.recovery.sources.why.kept',
  not_opened: 'specs.recovery.sources.why.notOpened',
} as const satisfies Record<RecoveryNotRead, string>

/** The time a file is from: its year, or its month when that is this year ("2023", "March 2026"). The day has no time zone. */
export function fromWords(day: string, now: number = serverNow()): string {
  const year = day.slice(0, 4)
  return Number(year) < new Date(now).getUTCFullYear() ? year : formatMonth(day.slice(0, 7))
}

/** What stands beside the name of a file: from when it is, how long it is, and how much of it was read when that is not all. */
export function factsOfFile(file: RecoverySourceFile, { started, now }: { started: boolean; now?: number }): Array<Words | string> {
  const from = fromWords(file.day, now)
  return [
    ...(file.counts === 'draft' ? [{ key: 'specs.recovery.sources.draft' }] : []),
    file.dated ? from : { key: 'specs.recovery.sources.changed', values: { when: from } },
    ...(file.seconds !== null ? [{ key: 'specs.recovery.sources.minutes', values: { count: Math.max(1, Math.round(file.seconds / 60)) } }] : file.pages !== null ? [{ key: 'specs.recovery.sources.pages', values: { count: file.pages } }] : []),
    ...(file.chapters ? [{ key: 'specs.recovery.sources.chapters', values: { count: file.chapters.all, read: file.chapters.read } }] : []),
    ...(started && file.state === 'not_read' ? [{ key: 'specs.recovery.sources.notYet' }] : []),
  ]
}

/** The files that the run read or will read, and those that it did not and will not. */
export function sortedSources(files: readonly RecoverySourceFile[]): { read: RecoverySourceFile[]; notRead: RecoverySourceFile[] } {
  const isLeft = (f: RecoverySourceFile) => f.state === 'not_read' && f.why !== 'waiting'
  return { read: files.filter((f) => !isLeft(f)), notRead: files.filter(isLeft) }
}

export interface RepositoryRead {
  id: string
  name: string
  /** Files in its areas, and those of the areas that are done. */
  files: number
  read: number
}

/**
 * The code that the run reads, as its areas say: a repository that could not be listed has none. A page of the design counts no files of its own:
 * where a run writes nothing else about a repository, it read all of its code before (a second run over a product whose features are described).
 */
export function repositoriesRead(run: Pick<RecoveryRun, 'repositories'>, areas: ReadonlyArray<Pick<RecoveryArea, 'repository' | 'files' | 'state'>>): RepositoryRead[] {
  return run.repositories.flatMap((r) => {
    const own = areas.filter((a) => a.repository.id === r.id && a.state !== 'left_out')
    const sum = (of: typeof own) => of.reduce((n, a) => n + a.files, 0)
    if (own.length === 0) return []
    const name = r.fullName.split('/').at(-1)!
    const files = sum(own)
    return files === 0 ? [{ id: r.id, name, files: r.files ?? 0, read: r.files ?? 0 }] : [{ id: r.id, name, files, read: sum(own.filter((a) => a.state === 'done')) }]
  })
}

/** Another one: what was read may be more than was shown. */
export const sourcesMark = (run: Pick<RecoveryRun, 'areasMark' | 'state' | 'readsRest'>): string => `${run.areasMark} ${run.state} ${run.readsRest === true}`

export const hasNoSources = (s: RecoverySources): boolean => s.written.length + s.files.length + s.moreFiles + s.closed.files + s.tickets.length === 0
