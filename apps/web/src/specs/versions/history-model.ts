/**
 * What the History panel and the project timeline show (SPC-06 step 6), without React; ported from the desktop app's
 * `artifact-history-model.ts` (ART-38): the rows newest first under "Current", grouped by the day in the person's time
 * zone, the "Named only" filter, the pair Compare starts with, the kind and source badges, what a person may do, and
 * the notice editors see after a restore.
 */
import { dateTimeFormat, formatList } from '../../format'
import type { DocumentVersionKind, DocumentVersionSummary, SuggestionSource } from '@nexgile/platform-client'
import { SOURCE_BADGE_KEYS } from '../suggestions/panel-model'
import { wordsForInitials } from '../../initials'

type Translate = (key: string, values?: Record<string, unknown>) => string

/** The badge of each kind of version. */
export const KIND_KEYS: Readonly<Record<DocumentVersionKind, string>> = {
  auto: 'specs.versions.kind.auto',
  named: 'specs.versions.kind.named',
  approval: 'specs.versions.kind.approval',
  import: 'specs.versions.kind.import',
  export: 'specs.versions.kind.export',
  restore: 'specs.versions.kind.restore',
  baseline: 'specs.versions.kind.baseline',
}

/** The source badges of a version: SPC-04's words for the programs, and the server changes only versions have. */
const VERSION_SOURCE_KEYS: Readonly<Record<string, string>> = {
  import: 'specs.versions.source.import',
  restore: 'specs.versions.source.restore',
  suggestions: 'specs.versions.source.suggestions',
}

export interface VersionSourceBadge {
  source: string
  label: string
}

export function versionSourceBadges(sources: readonly string[], t: Translate): VersionSourceBadge[] {
  return sources.map((source) => {
    const key = Object.hasOwn(SOURCE_BADGE_KEYS, source) ? SOURCE_BADGE_KEYS[source as SuggestionSource] : (VERSION_SOURCE_KEYS[source] ?? 'specs.versions.source.other')
    return { source, label: t(key) }
  })
}

export interface HistoryRow {
  version: DocumentVersionSummary
  /** The newest version, when it holds the current text (no change since). */
  isLatest: boolean
}

export interface HistoryGroup {
  /** `YYYY-MM-DD` in the time zone. */
  day: string
  rows: HistoryRow[]
}

/** The day of an instant in a time zone, as `YYYY-MM-DD`. */
export function dayOf(at: string | Date, timeZone?: string): string {
  const parts = dateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(typeof at === 'string' ? new Date(at) : at)
  const part = (type: string) => parts.find((p) => p.type === type)?.value ?? ''
  return `${part('year')}-${part('month')}-${part('day')}`
}

/**
 * The versions newest first (by time, then id), one group per day; with `namedOnly`, only versions that have a name.
 * A version id seen twice (pages read while versions were added) is shown once.
 */
export function historyGroups(versions: readonly DocumentVersionSummary[], options: { namedOnly?: boolean; timeZone?: string; currentRevision?: number | null } = {}): HistoryGroup[] {
  const seen = new Set<string>()
  const sorted = [...versions]
    .filter((v) => (seen.has(v.id) ? false : (seen.add(v.id), true)))
    .sort((a, b) => (a.createdAt === b.createdAt ? (a.id < b.id ? 1 : -1) : a.createdAt < b.createdAt ? 1 : -1))
  const newest = sorted[0]
  const groups: HistoryGroup[] = []
  for (const version of sorted) {
    if (options.namedOnly && version.name === null) continue
    const day = dayOf(version.createdAt, options.timeZone)
    let group = groups[groups.length - 1]
    if (!group || group.day !== day) groups.push((group = { day, rows: [] }))
    group.rows.push({ version, isLatest: version === newest && options.currentRevision !== undefined && options.currentRevision !== null && version.revision === options.currentRevision })
  }
  return groups
}

/**
 * The pair Compare starts with from a version: that version against the current text, or, for the newest version
 * when it holds the current text, the version before it against it. Null when there is nothing to compare.
 */
export function comparePairFor(versionId: string, versions: readonly DocumentVersionSummary[], currentRevision: number | null): { from: string; to: string } | null {
  const sorted = [...versions].sort((a, b) => (a.createdAt === b.createdAt ? (a.id < b.id ? -1 : 1) : a.createdAt < b.createdAt ? -1 : 1))
  const at = sorted.findIndex((v) => v.id === versionId)
  if (at < 0) return null
  const version = sorted[at]!
  const isNewest = at === sorted.length - 1
  if (!isNewest || currentRevision === null || version.revision !== currentRevision) return { from: versionId, to: 'current' }
  const before = sorted[at - 1]
  return before ? { from: before.id, to: versionId } : null
}

/**
 * The version a `restore` version copied, for its row: the id to open, and its title when the list holds it (a version
 * further back than the rows loaded so far, or one that was cleared, is opened by its id and named by no title).
 * Null for every other kind, and for a restore whose source is not known.
 */
export function restoredFromOf(
  version: Pick<DocumentVersionSummary, 'kind' | 'restoredFromVersionId'>,
  versions: readonly DocumentVersionSummary[],
  title: (v: DocumentVersionSummary) => string,
): { id: string; title: string | null } | null {
  if (version.kind !== 'restore' || !version.restoredFromVersionId) return null
  const from = versions.find((v) => v.id === version.restoredFromVersionId)
  return { id: version.restoredFromVersionId, title: from ? title(from) : null }
}

/** What the person may do in the History panel (the project's `allowed`; the server decides again). */
export function historyRights(allowed: readonly string[], locked: boolean): { name: boolean; restore: boolean; restoreBlocked: 'locked' | null } {
  const restore = allowed.includes('version.restore')
  return { name: allowed.includes('version.name'), restore, restoreBlocked: restore && locked ? 'locked' : null }
}

/** The people of a version, as names (a person whose account is gone is "Someone"). */
export function authorNames(version: Pick<DocumentVersionSummary, 'authors'>, t: Translate): string[] {
  return version.authors.map((a) => a.name ?? t('specs.versions.someone'))
}

/**
 * BIG-2: who took a page over that the agent wrote; null for every other version. Only the version that a page began with has no revision,
 * and only a page that arrived with the agent's text names the agent in it.
 */
export function takenOverBy(version: Pick<DocumentVersionSummary, 'revision' | 'createdBy' | 'createdByName' | 'sources'>, t: Translate): string | null {
  if (version.revision !== null || version.createdBy === null || !version.sources.includes('agent')) return null
  return version.createdByName ?? t('specs.versions.someone')
}

/** The sentence of such a version, with the pages that the same press took over (BIG-3); null for every other. */
export function takenOverWords(version: Pick<DocumentVersionSummary, 'revision' | 'createdBy' | 'createdByName' | 'sources' | 'takenWith'>, t: Translate, locale: string): string | null {
  const name = takenOverBy(version, t)
  const others = version.takenWith
  if (name === null || !others) return name === null ? null : t('specs.versions.takenOver', { name })
  const more = others.others - others.names.length
  if (more > 0) return t('specs.versions.takenOverWithMore', { name, names: others.names.join(', '), count: more })
  return t('specs.versions.takenOverWith', { name, names: formatList(others.names, { locale }) })
}

/** Two letters for an avatar ("Ana Lima" → "AL"). */
export function initialsOf(name: string): string {
  const words = wordsForInitials(name)
  if (words.length === 0) return '?'
  const letters = words.length === 1 ? [...words[0]!].slice(0, 2) : [[...words[0]!][0]!, [...words[words.length - 1]!][0]!]
  return letters.join('').toUpperCase()
}

/** A version's title: its name, else its kind and time ("Automatic version, 14:05"). */
export function versionTitle(version: Pick<DocumentVersionSummary, 'name' | 'kind' | 'createdAt'>, t: Translate, format: (at: string) => string): string {
  return version.name ?? t('specs.versions.untitled', { kind: t(KIND_KEYS[version.kind]), time: format(version.createdAt) })
}

/** "Ana Lima restored the version of 2 Dec, 14:05" (a restorer whose account is gone is "Someone"). */
export function restoreNotice(restorer: string | null, restoredAt: string, t: Translate, format: (at: string) => string): string {
  return t('specs.versions.restoredNotice', { name: restorer ?? t('specs.versions.someone'), time: format(restoredAt) })
}
