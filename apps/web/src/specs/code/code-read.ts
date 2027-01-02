/**
 * HLP-4: how much of a repository the agent reads, in words, the same in every place that says it: Get started, the
 * chat, the project's repositories and the page of a new change. Without React; `CodeReadState.tsx` draws it.
 */
import type { CodeRepositoryView } from '@nexgile/platform-client'
import { LFS_LABEL } from '@nexgile/shared/codebase-index/repository-rules'
import { formatList, formatNumber, formatPercent } from '../../format'
import { someOf } from '../some-of'

export type CodeReadKind = 'waiting' | 'reading' | 'ready' | 'partly' | 'failed' | 'when_needed' | 'not_read'
/** In the order a sentence counts them. */
export const CODE_READ_KINDS = ['ready', 'partly', 'reading', 'waiting', 'when_needed', 'failed', 'not_read'] as const satisfies readonly CodeReadKind[]

export type Words = (key: string, values?: Record<string, unknown>) => string

/** Whether the code from before is read while the agent brings it to a newer commit. */
export const isUpdating = (r: Pick<CodeRepositoryView, 'state' | 'commit'>): boolean => r.state === 'indexing' && r.commit !== null

export function codeReadKind(r: CodeRepositoryView): CodeReadKind {
  switch (r.state) {
    case 'not_indexed':
      return 'waiting'
    case 'indexing':
      return isUpdating(r) ? wholeOrPartly(r) : 'reading'
    case 'opening':
      return 'reading'
    case 'ready':
    case 'open':
      return wholeOrPartly(r)
    case 'failed':
      return 'failed'
    case 'on_demand':
    case 'kept':
      return 'when_needed'
    case 'not_read':
      return 'not_read'
  }
}

const wholeOrPartly = (r: Pick<CodeRepositoryView, 'partly'>): 'ready' | 'partly' => (r.partly ? 'partly' : 'ready')

/** Whether a list opens by itself because of it: one that every answer needs is being read, or could not be. */
export const wantsALook = (r: CodeRepositoryView): boolean => {
  const kind = codeReadKind(r)
  return r.place === 'main' && (kind === 'reading' || kind === 'failed')
}

/** "542 files", "214 of 542 files"; null while there is no number that says something. */
export function codeReadNumbers(r: CodeRepositoryView, t: Words, locale: string): string | null {
  const kind = codeReadKind(r)
  if (kind === 'reading' && r.step === 'cloning' && r.percent !== null) return t('specs.codeRead.copied', { percent: formatPercent(r.percent, { locale }) })
  if (r.files === null || (kind !== 'reading' && kind !== 'ready' && kind !== 'partly')) return null
  const n = formatNumber(r.files, { locale })
  if (r.total !== null && (r.total > r.files || (kind === 'reading' && r.total > 0))) return t('specs.codeRead.filesOf', { count: r.total, n, total: formatNumber(r.total, { locale }) })
  // while the files are still being counted, none of them says nothing
  if (kind === 'reading' && r.files === 0) return null
  return t('specs.codeRead.files', { count: r.files, n })
}

const NAME_KEYS = {
  waiting: 'specs.codeRead.kind.waiting',
  reading: 'specs.codeRead.kind.reading',
  ready: 'specs.codeRead.kind.ready',
  partly: 'specs.codeRead.kind.partly',
  failed: 'specs.codeRead.kind.failed',
  when_needed: 'specs.codeRead.kind.whenNeeded',
  not_read: 'specs.codeRead.kind.notRead',
} as const satisfies Record<CodeReadKind, string>
/** "Partly read" */
export const codeReadNameKey = (kind: CodeReadKind): string => NAME_KEYS[kind]

const COUNT_KEYS = {
  waiting: 'specs.codeRead.count.waiting',
  reading: 'specs.codeRead.count.reading',
  ready: 'specs.codeRead.count.ready',
  partly: 'specs.codeRead.count.partly',
  failed: 'specs.codeRead.count.failed',
  when_needed: 'specs.codeRead.count.whenNeeded',
  not_read: 'specs.codeRead.count.notRead',
} as const satisfies Record<CodeReadKind, string>

/** The chat's line: "Code the agent reads: acme/shop, reading, 214 of 542 files", or with more of them how many are how far. */
export function codeReadLine(repositories: readonly CodeRepositoryView[], t: Words, locale: string): string {
  const [only] = repositories
  if (only && repositories.length === 1) {
    const numbers = codeReadNumbers(only, t, locale)
    const word = t(codeReadNameKey(codeReadKind(only)))
    return numbers ? t('specs.codeRead.oneWithNumbers', { repository: only.fullName, state: word, numbers }) : t('specs.codeRead.one', { repository: only.fullName, state: word })
  }
  const parts = CODE_READ_KINDS.flatMap((kind) => {
    const count = repositories.filter((r) => codeReadKind(r) === kind).length
    return count > 0 ? [t(COUNT_KEYS[kind], { count })] : []
  })
  return t('specs.codeRead.many', { parts: formatList(parts, { locale }) })
}

/** What a failure asks of a person: each has a sentence for who may do it, one for everybody else, and one for a failed update. */
export type FailureKind = 'access' | 'wait' | 'space' | 'size' | 'gone' | 'other'

const FAILURES: Readonly<Record<string, FailureKind>> = {
  auth_failed: 'access',
  clone_timeout: 'wait',
  platform_unavailable: 'wait',
  low_disk: 'space',
  cache_full: 'space',
  too_large: 'size',
  not_connected: 'gone',
  invalid_repository: 'gone',
}

/** A code this page does not know, such as one of the index, is a failure that nobody can say more about. */
export const failureKind = (error: string | null): FailureKind => (error !== null && Object.hasOwn(FAILURES, error) ? FAILURES[error]! : 'other')

export const FAILURE_KEYS = {
  access: { mayRepair: 'specs.codeRead.failed.access', asks: 'specs.codeRead.failed.accessAsk', older: 'specs.codeRead.older.access' },
  wait: { mayRepair: 'specs.codeRead.failed.wait', asks: 'specs.codeRead.failed.waitAsk', older: 'specs.codeRead.older.wait' },
  space: { mayRepair: 'specs.codeRead.failed.space', asks: 'specs.codeRead.failed.spaceAsk', older: 'specs.codeRead.older.space' },
  size: { mayRepair: 'specs.codeRead.failed.size', asks: 'specs.codeRead.failed.sizeAsk', older: 'specs.codeRead.older.size' },
  gone: { mayRepair: 'specs.codeRead.failed.gone', asks: 'specs.codeRead.failed.goneAsk', older: 'specs.codeRead.older.gone' },
  other: { mayRepair: 'specs.codeRead.failed.other', asks: 'specs.codeRead.failed.otherAsk', older: 'specs.codeRead.older.other' },
} as const satisfies Record<FailureKind, { mayRepair: string; asks: string; older: string }>

/** Failures that somebody repairs in the organisation's Git connections. */
export const isRepairedAtGit = (error: string | null): boolean => ['access', 'gone'].includes(failureKind(error))

const NOT_READ_KEYS: Record<NonNullable<CodeRepositoryView['reason']>, string> = {
  removed: 'specs.codeRead.notRead.removed',
  suspended: 'specs.codeRead.notRead.suspended',
  refused: 'specs.codeRead.notRead.refused',
  turned_off: 'specs.codeRead.notRead.turnedOff',
  not_linked: 'specs.codeRead.notRead.notLinked',
  no_access: 'specs.codeRead.notRead.noAccess',
  not_github: 'specs.codeRead.notRead.notGithub',
  github_unavailable: 'specs.codeRead.notRead.githubUnavailable',
  account_needed: 'specs.codeRead.notRead.accountNeeded',
  account_no_access: 'specs.codeRead.notRead.accountNoAccess',
  host_unavailable: 'specs.codeRead.notRead.hostUnavailable',
  no_sign_in: 'specs.codeRead.notRead.noSignIn',
}

/** The unknown types a sentence names; the others are counted. */
const TYPES_NAMED = 3

/** Why code is missing: "10,000 files that the agent has no room for, 3 files that are too large, and 2 submodules". */
function missingParts(r: CodeRepositoryView, t: Words, locale: string): string[] {
  const groups = r.leftOut?.groups ?? []
  const sum = (of: typeof groups) => of.reduce((n, g) => n + g.files, 0)
  const part = (key: string, count: number, values: Record<string, string> = {}) => (count > 0 ? [t(key, { count, n: formatNumber(count, { locale }), ...values })] : [])
  const room = Math.max(sum(groups.filter((g) => g.reason === 'over_limit')), r.total !== null && r.files !== null ? r.total - r.files : 0)
  const unknown = groups.filter((g) => g.reason === 'unknown_type' && g.label !== '')
  const types = unknown.flatMap((g) => g.label ?? [])
  return [
    ...part('specs.codeRead.missing.noRoom', room),
    ...part('specs.codeRead.missing.tooLarge', sum(groups.filter((g) => g.reason === 'too_large' && g.label !== LFS_LABEL))),
    ...part(types.length > 0 ? 'specs.codeRead.missing.unknownTypes' : 'specs.codeRead.missing.unknown', sum(unknown), { types: someOf(types, t, TYPES_NAMED) }),
    ...part('specs.codeRead.missing.submodules', r.submodules.length),
  ]
}

export interface CodeReadSentence {
  kind: 'waits' | 'step' | 'missing' | 'nothing' | 'updating' | 'older' | 'failed' | 'not_read'
  text: string
}

/** What stands under the state, if there is something to say; `mayRead`: the person may do something about it. */
export function codeReadSentence(r: CodeRepositoryView, { mayRead }: { mayRead: boolean }, t: Words, locale: string): CodeReadSentence | null {
  const kind = codeReadKind(r)
  if (kind === 'waiting') return { kind: 'waits', text: t(r.waits === 'first_commit' ? 'specs.codeRead.waits.firstCommit' : r.waits === 'turn' ? 'specs.codeRead.waits.turn' : 'specs.codeRead.waits.question') }
  if (kind === 'failed') {
    const keys = FAILURE_KEYS[failureKind(r.error)]
    return { kind: 'failed', text: t(mayRead ? keys.mayRepair : keys.asks) }
  }
  if (kind === 'not_read') return { kind: 'not_read', text: t(NOT_READ_KEYS[r.reason ?? 'turned_off']) }
  if (kind === 'reading') return r.step === 'waiting' ? { kind: 'step', text: t('specs.codeRead.waits.turn') } : r.step === 'cloning' || (r.files ?? 0) === 0 ? { kind: 'step', text: t('specs.codeRead.gettingFiles') } : null
  if (kind === 'when_needed') return null
  // an update that failed says more than what is missing, which the list has too; the next one may run already
  if (r.error !== null && !isUpdating(r)) return { kind: 'older', text: t(FAILURE_KEYS[failureKind(r.error)].older) }
  const missing = kind === 'partly' ? missingParts(r, t, locale) : []
  if (missing.length > 0) return { kind: 'missing', text: t('specs.codeRead.missing.sentence', { parts: formatList(missing, { locale }) }) }
  if (r.files === 0) return { kind: 'nothing', text: t('specs.codeRead.nothingToRead') }
  return isUpdating(r) ? { kind: 'updating', text: t('specs.codeRead.updating') } : null
}

/** "Branch main · commit 3f2a91c", without the time, which the component writes; '' when nothing is known. */
export function codeReadVersion(r: Pick<CodeRepositoryView, 'branch' | 'commit'>, t: Words): string {
  const commit = r.commit?.slice(0, 7)
  if (r.branch && commit) return t('specs.codeRead.version', { branch: r.branch, commit })
  if (commit) return t('specs.codeRead.commit', { commit })
  return r.branch ? t('specs.codeRead.branch', { branch: r.branch }) : ''
}

/** What a list under the state would show: files that were left out, files read as plain text, and submodules nobody reads. */
export const hasLeftOut = (r: Pick<CodeRepositoryView, 'leftOut' | 'submodules'>): boolean =>
  (r.leftOut !== null && (r.leftOut.groups.length > 0 || r.leftOut.asText.length > 0)) || r.submodules.length > 0
