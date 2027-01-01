/**
 * The words and rules of **Connected sources** on the Knowledge pages (SRC-5 step 8), with no React so the tests read
 * them directly: what a source is doing now, why its last sync failed, why an original has no copy here, what the last
 * sync did, the times, and the sentence of a failed call.
 *
 * Who may do what mirrors the server, which decides every request: people who may change files sync, set how often and
 * try again (`canManageKnowledge`); whether many files may be marked as gone is for Owners and Admins (`canDecideKnowledge`).
 */
import { KNOWLEDGE_SYNC_MINUTES, memberAllows, type KnowledgeSource, type KnowledgeSync, type KnowledgeSyncRun, type MemberStanding, type SpecsRole } from '@nexgile/platform-client'
import { dateTimeFormat } from '../../format'
import { formatShortDateTime } from '../../settings/format'
import { codeOf, detailString, retryAfterOf } from '../../shell/errors'
import type { SpecsProblem } from '../specs-errors'
import { knowledgeProblem, type StatusTone } from './model'

/** The section's place on its page: the notifications and emails about a source lead to it. */
export const SOURCES_ANCHOR = 'sources'
/** How often the section reads the sources again: while one is syncing, and otherwise. */
export const SOURCES_WORKING_MS = 5_000
export const SOURCES_REFRESH_MS = 30_000
/** A sync that is due starts within a minute; one that did not is not waited for (it may be switched off). */
const SOURCES_DUE_MS = 120_000
/** Originals that were not copied, on one page of the list. */
export const NOT_COPIED_PAGE = 50
/** The choices of how often a source is synced, in minutes. */
export const SYNC_EVERY_CHOICES: readonly number[] = [KNOWLEDGE_SYNC_MINUTES.min, 30, 60, 120, 240, 480, 720, KNOWLEDGE_SYNC_MINUTES.max]

/** A source a connection keeps, as this section shows it. */
export type ConnectedSource = KnowledgeSource & { sync: KnowledgeSync }

export function connectedSources(sources: readonly KnowledgeSource[]): ConnectedSource[] {
  return sources.filter((s): s is ConnectedSource => s.sync !== null)
}

const DECIDERS: readonly string[] = ['owner', 'admin']

/** Whether the person may say that many files are gone at their source (`knowledge.decide`). */
export function canDecideKnowledge(scope: { projectRole: SpecsRole | null } | { org: MemberStanding }): boolean {
  if ('org' in scope) return memberAllows(scope.org, 'knowledge.connect')
  return scope.projectRole !== null && DECIDERS.includes(scope.projectRole)
}

/** SRC-4.2: a source whose files were counted, or are being counted, and nothing more. */
export const isPreview = (source: Pick<KnowledgeSource, 'state'>): boolean => source.state === 'preview'

/** The run that is open and at work, or null: one that counted waits for a person. */
export const openRun = (source: ConnectedSource): KnowledgeSyncRun | null => (source.sync.run && source.sync.run.finishedAt === null && source.sync.run.state !== 'counted' ? source.sync.run : null)

/** Until when the source asked for no request, or null when that is over. */
export function waitingUntil(source: ConnectedSource, now: number): string | null {
  const until = source.sync.waitUntil
  return until !== null && Date.parse(until) > now ? until : null
}

export type SourcePhase = 'first' | 'listing' | 'copying' | 'waiting' | 'question' | 'failed' | 'paused' | 'synced' | 'disconnected' | 'removing' | 'counting' | 'counted' | 'countFailed' | 'changeCounted'

/** SRC-3.2: the files of a source are counted, or their numbers wait for a person: nothing is synced meanwhile. */
export const isCounting = (source: ConnectedSource): boolean => source.sync.run !== null && source.sync.run.finishedAt === null && ['counting', 'counted'].includes(source.sync.run.state)

/** SRC-2: the connection of the source was removed, and its copies stay (`disconnected`) or are being deleted (`removing`). */
const LET_GO: readonly string[] = ['disconnected', 'removing'] satisfies SourcePhase[]
export const isLetGo = (source: Pick<KnowledgeSource, 'state'>): boolean => LET_GO.includes(source.state)

/** What a source is doing now, the most pressing thing first. */
export function phaseOf(source: ConnectedSource, now: number): SourcePhase {
  if (isLetGo(source)) return source.state as SourcePhase
  if (isPreview(source)) return openRun(source) ? 'counting' : source.sync.run?.state === 'counted' ? 'counted' : 'countFailed'
  // paused by itself, or with its connection (SRC-2)
  if (source.state !== 'active') return 'paused'
  if (isCounting(source)) return source.sync.run!.state === 'counted' ? 'changeCounted' : 'counting'
  const open = openRun(source)
  if (open) return waitingUntil(source, now) ? 'waiting' : open.state === 'listing' ? 'listing' : 'copying'
  if (source.sync.withdrawal) return 'question'
  if (source.sync.run === null) return 'first'
  return source.sync.run.state === 'failed' ? 'failed' : 'synced'
}

/** What is said aloud when the page reads a source again: its files are counted, its sync or its count ended, or nothing. */
export function newsOf(before: ConnectedSource | undefined, after: ConnectedSource): 'counted' | 'ended' | null {
  const run = before?.sync.run
  if (!before || !run || run.finishedAt !== null) return null
  const now = after.sync.run
  if (run.state === 'counted') return now?.id === run.id && now.finishedAt !== null ? 'ended' : null
  if (now?.id === run.id && now.state === 'counted') return 'counted'
  // a count that was given up leaves the sync from before: nothing ended
  if (isCounting(before) && now?.id !== run.id) return null
  return openRun(after) ? null : 'ended'
}

/**
 * Whether the files of a source are other ones than when the page read it last, so that the list below has to be read again: a
 * sync ended, also one that began since, SRC-11 what is kept of them changed, or, while no sync runs, there are more or fewer of
 * them: SRC-19's rule deletes copies minutes or days after a sync, and a legal deletion does so at any time.
 */
export function filesDiffer(before: ConnectedSource | undefined, after: ConnectedSource): boolean {
  if (!before) return false
  const ended = (s: ConnectedSource) => (s.sync.run?.finishedAt ? s.sync.run.id : null)
  const counts = (s: ConnectedSource) => `${s.fileCount} ${s.withdrawnCount}`
  return (ended(after) !== null && ended(after) !== ended(before)) || (!openRun(after) && counts(after) !== counts(before)) || before.originals !== after.originals || before.size?.stored !== after.size?.stored
}

/** Whether the page has to look again soon: a sync runs or became due just now, or copies are still being deleted (SRC-11, SRC-19). */
export function changesSoon(source: ConnectedSource, now: number): boolean {
  if (openRun(source)) return waitingUntil(source, now) === null
  const { nextAt } = source.sync
  return source.state === 'active' && ((source.size?.stored ?? 0) > 0 || (source.deleteAfterDays === 0 && source.withdrawnCount > 0) || (nextAt !== null && Date.parse(nextAt) <= now && now - Date.parse(nextAt) < SOURCES_DUE_MS))
}

const PHASES: Readonly<Record<SourcePhase, { key: string; tone: StatusTone }>> = {
  first: { key: 'specs.knowledge.sources.status.first', tone: 'neutral' },
  listing: { key: 'specs.knowledge.sources.status.syncing', tone: 'busy' },
  copying: { key: 'specs.knowledge.sources.status.syncing', tone: 'busy' },
  waiting: { key: 'specs.knowledge.sources.status.waiting', tone: 'busy' },
  question: { key: 'specs.knowledge.sources.status.question', tone: 'bad' },
  failed: { key: 'specs.knowledge.sources.status.failed', tone: 'bad' },
  paused: { key: 'specs.knowledge.sources.status.paused', tone: 'neutral' },
  synced: { key: 'specs.knowledge.sources.status.synced', tone: 'good' },
  disconnected: { key: 'specs.knowledge.sources.status.disconnected', tone: 'neutral' },
  removing: { key: 'specs.knowledge.sources.status.removing', tone: 'busy' },
  counting: { key: 'specs.knowledge.sources.status.counting', tone: 'busy' },
  counted: { key: 'specs.knowledge.sources.status.counted', tone: 'neutral' },
  countFailed: { key: 'specs.knowledge.sources.status.countFailed', tone: 'bad' },
  changeCounted: { key: 'specs.knowledge.sources.status.changeCounted', tone: 'neutral' },
}

export const phaseWords = (phase: SourcePhase) => PHASES[phase]

/** Why nothing is synced now, for a source whose connection is paused or gone (SRC-2); null for every other. */
export function connectionKey(source: Pick<KnowledgeSource, 'state'>): string | null {
  if (source.state === 'connection_paused') return 'specs.knowledge.sources.connection.paused'
  if (source.state === 'disconnected') return 'specs.knowledge.sources.connection.removed'
  return source.state === 'removing' ? 'specs.knowledge.sources.connection.removing' : null
}

/** Originals of the open run that are done, never more than were listed. */
export function copiedOf(c: NonNullable<KnowledgeSyncRun['counts']>): number {
  return Math.min(c.listed, c.added + c.changed + c.updated + c.unchanged + c.withdrawn + c.leftOut + c.failed)
}

/** Why the last sync failed. The list is open: a code this page does not know reads as a general sentence. */
const RUN_ERRORS: Readonly<Record<string, string>> = {
  unauthorized: 'specs.knowledge.sources.failed.unauthorized',
  unavailable: 'specs.knowledge.sources.failed.unavailable',
  throttled: 'specs.knowledge.sources.failed.throttled',
  storage_full: 'specs.knowledge.sources.failed.storageFull',
  lost: 'specs.knowledge.sources.failed.lost',
  connector_missing: 'specs.knowledge.sources.failed.kindOff',
  place_gone: 'specs.knowledge.sources.failed.placeGone',
  source_max_files: 'specs.knowledge.sources.failed.maxFiles',
  source_max_bytes: 'specs.knowledge.sources.failed.maxBytes',
}

export function runErrorKey(code: string | null): string {
  return code !== null && Object.hasOwn(RUN_ERRORS, code) ? RUN_ERRORS[code]! : 'specs.knowledge.sources.failed.other'
}

/** Why an original has no copy here, or an old one. An open list too. */
const REASONS: Readonly<Record<string, string>> = {
  not_found: 'specs.knowledge.sources.reasons.notFound',
  too_large: 'specs.knowledge.sources.reasons.tooLarge',
  unsupported_type: 'specs.knowledge.sources.reasons.unsupportedType',
  empty_file: 'specs.knowledge.sources.reasons.emptyFile',
  not_published: 'specs.knowledge.sources.reasons.notPublished',
  being_edited: 'specs.knowledge.sources.reasons.beingEdited',
  too_many_rows: 'specs.knowledge.sources.reasons.tooManyRows',
  blocked: 'specs.knowledge.sources.reasons.blocked',
  export_too_large: 'specs.knowledge.sources.reasons.exportTooLarge',
  filter_type: 'specs.knowledge.sources.reasons.filterType',
  filter_size: 'specs.knowledge.sources.reasons.filterSize',
  filter_date: 'specs.knowledge.sources.reasons.filterDate',
  filter_folder: 'specs.knowledge.sources.reasons.filterFolder',
  source_max_files: 'specs.knowledge.sources.reasons.maxFiles',
  source_max_bytes: 'specs.knowledge.sources.reasons.maxBytes',
  storage_full: 'specs.knowledge.sources.reasons.storageFull',
  unauthorized: 'specs.knowledge.sources.reasons.unauthorized',
  // SRC-15
  label_no_copy: 'specs.knowledge.sources.reasons.labelNoCopy',
}

export function notCopiedKey(reason: string): string {
  return Object.hasOwn(REASONS, reason) ? REASONS[reason]! : 'specs.knowledge.sources.reasons.other'
}

/** What a run did, in the order it is said: only what happened; null when nothing changed, or when it is not for this person (SRC-6). */
export function didWords(run: KnowledgeSyncRun): Array<{ key: string; count: number }> | null {
  const c = run.counts
  if (!c) return null
  const parts = [
    { key: 'specs.knowledge.sources.did.added', count: c.added },
    { key: 'specs.knowledge.sources.did.changed', count: c.changed },
    { key: 'specs.knowledge.sources.did.updated', count: c.updated },
    { key: 'specs.knowledge.sources.did.withdrawn', count: c.withdrawn },
  ].filter((p) => p.count > 0)
  return parts.length > 0 ? parts : null
}

/** "14:32" for a time of today, else "23 Dec 2026, 14:32". */
export function whenWords(iso: string, now: number, locale: string): string {
  const at = new Date(iso)
  const today = new Date(now)
  const sameDay = at.getFullYear() === today.getFullYear() && at.getMonth() === today.getMonth() && at.getDate() === today.getDate()
  return sameDay ? dateTimeFormat(locale, { timeStyle: 'short' }).format(at) : (formatShortDateTime(iso, locale) ?? '')
}

/** "Every 15 minutes", "Every 2 hours": whole hours are said as hours. */
export function everyWords(minutes: number): { key: string; count: number } {
  return minutes % 60 === 0 ? { key: 'specs.knowledge.sources.every.hours', count: minutes / 60 } : { key: 'specs.knowledge.sources.every.minutes', count: minutes }
}

/** The choices with the source's own time among them, which a script may have set to any minute. */
export function everyChoices(minutes: number): number[] {
  return [...new Set([...SYNC_EVERY_CHOICES, minutes])].sort((a, b) => a - b)
}

const CONFLICTS: Readonly<Record<string, string>> = {
  source_paused: 'specs.knowledge.sources.errors.paused',
  source_not_synced: 'specs.knowledge.sources.errors.notSynced',
  withdrawal_answered: 'specs.knowledge.sources.errors.answered',
  withdrawal_changed: 'specs.knowledge.sources.errors.questionChanged',
  files_restricted: 'specs.knowledge.sources.errors.filesRestricted',
}

/** The sentence of a failed call of this section. */
export function sourceProblem(error: unknown): SpecsProblem {
  const code = codeOf(error)
  if (code === 'rate_limited' && detailString(error, 'limit') === 'knowledge_sync_ask') return { key: 'specs.knowledge.sources.errors.tooSoon', values: { count: Math.max(1, Math.ceil(retryAfterOf(error) / 60)) } }
  if (code === 'feature_disabled') return { key: 'specs.knowledge.sources.errors.disabled' }
  if (code === 'not_found') return { key: 'specs.knowledge.sources.errors.gone', gone: true }
  // SRC-11: the copies of a source that kept the text only do not fit
  if (code === 'limit_reached' && detailString(error, 'limit') === 'knowledge_source_bytes') return { key: 'specs.knowledge.originals.errors.tooLarge' }
  if (code === 'quota_exceeded') return { key: 'specs.knowledge.originals.errors.storage' }
  if (code === 'conflict') {
    const reason = detailString(error, 'reason')
    if (reason && Object.hasOwn(CONFLICTS, reason)) return { key: CONFLICTS[reason]! }
  }
  return knowledgeProblem(error)
}
