/**
 * JSY-5 (docs/specs/past-versions.md): what the History panel says about the versions and approvals a document had
 * before Nexgile, and the form that takes them over. Pure.
 */
import { PAST_VERSION_FACTS, type PastVersion, type PastVersionFacts, type PastVersionList } from '@nexgile/platform-client'
import { isActive, jobErrorKey } from '../agent/model'
import { codeOf, detailString } from '../../shell/errors'
import { specsProblem, type SpecsProblem } from '../specs-errors'

export const PAST_VERSIONS_FLAG = 'specs.past_versions'
export const PAST_VERSIONS_EVENT = 'document.past_versions_changed'

/** A catalogue key with its values. */
export interface Words {
  key: string
  values?: Record<string, string | number>
}

/** What an entry is called: its version, or that it is an approval. */
export const titleOf = (entry: Pick<PastVersion, 'version'>): Words => (entry.version === null ? { key: 'specs.pastVersions.entry.approval' } : { key: 'specs.pastVersions.entry.version', values: { version: entry.version } })

const FROM = { file: 'specs.pastVersions.entry.fromFile', source: 'specs.pastVersions.entry.fromSource', table: 'specs.pastVersions.entry.fromTable' } as const

/** "Taken over from SharePoint on 4 May 2026." `date` writes a moment, as the person's day. */
/** Where an entry that waits was read: two files can each have a "Version 1". Null where the reader may not know the file. */
export function waitingWords({ origin, proof, sourceName }: Pick<PastVersion, 'origin' | 'proof' | 'sourceName'>): Words | null {
  if (origin === 'source') return sourceName === null ? null : { key: 'specs.pastVersions.entry.waitsSource', values: { name: sourceName } }
  return proof.fileName === null ? null : { key: 'specs.pastVersions.entry.waitsFile', values: { name: proof.fileName, version: proof.fileVersion ?? 1 } }
}

export function originWords(entry: Pick<PastVersion, 'origin' | 'sourceName' | 'proof' | 'takenOverAt'>, date: (iso: string) => string): Words | null {
  if (!entry.takenOverAt) return null
  const day = date(entry.takenOverAt)
  // SRC-19: the file is gone with its name, because its original had to go
  if (entry.origin !== 'person' && entry.origin !== 'source' && entry.proof.removedAt) return { key: 'specs.pastVersions.entry.fromRemoved', values: { day } }
  const name = entry.origin === 'source' ? entry.sourceName : entry.proof.fileName
  return entry.origin === 'person' || !name ? { key: 'specs.pastVersions.entry.byHand', values: { day } } : { key: FROM[entry.origin], values: { name, day } }
}

/** Whose word an approval is: the original's, the table's, or that of the person who wrote the entry down. */
const APPROVED = {
  document: { by: 'specs.pastVersions.entry.approvedBy', on: 'specs.pastVersions.entry.approvedOn', byOn: 'specs.pastVersions.entry.approvedByOn' },
  table: { by: 'specs.pastVersions.entry.approvedByTable', on: 'specs.pastVersions.entry.approvedOnTable', byOn: 'specs.pastVersions.entry.approvedByOnTable' },
  person: { by: 'specs.pastVersions.entry.approvedByHand', on: 'specs.pastVersions.entry.approvedOnHand', byOn: 'specs.pastVersions.entry.approvedByOnHand' },
} as const

/**
 * What the original says, a sentence each: who wrote it and when, who approved it and when (and that this is what the
 * original, the table or a person says, not what Nexgile knows), and what the approval stands for. An approval that the
 * person who took the entry over corrected is that person's word. `day` writes a `YYYY-MM-DD`.
 */
export function factWords(entry: PastVersionFacts & Pick<PastVersion, 'origin' | 'namesLeftOut' | 'corrected'>, day: (ymd: string) => string): Words[] {
  const { author, datedOn, approvedBy, approvedOn, meaning, namesLeftOut, corrected = [] } = entry
  const out: Words[] = []
  if (author && datedOn) out.push({ key: 'specs.pastVersions.entry.writtenByOn', values: { name: author, day: day(datedOn) } })
  else if (author) out.push({ key: 'specs.pastVersions.entry.writtenBy', values: { name: author } })
  else if (datedOn) out.push({ key: 'specs.pastVersions.entry.writtenOn', values: { day: day(datedOn) } })
  const byPerson = corrected.includes('approvedBy') || corrected.includes('approvedOn')
  const words = APPROVED[byPerson ? 'person' : entry.origin === 'table' || entry.origin === 'person' ? entry.origin : 'document']
  if (approvedBy && approvedOn) out.push({ key: words.byOn, values: { name: approvedBy, day: day(approvedOn) } })
  else if (approvedBy) out.push({ key: words.by, values: { name: approvedBy } })
  else if (approvedOn) out.push({ key: words.on, values: { day: day(approvedOn) } })
  if (meaning) out.push({ key: 'specs.pastVersions.entry.meaning', values: { meaning } })
  if (namesLeftOut) out.push({ key: 'specs.pastVersions.entry.namesLeftOut' })
  return out
}

// ── the form ────────────────────────────────────────────────────────────────

export const FACT_FIELDS = PAST_VERSION_FACTS
export type FactField = (typeof FACT_FIELDS)[number]
export const FIELD_KEYS: Record<FactField, string> = {
  version: 'specs.pastVersions.field.version',
  datedOn: 'specs.pastVersions.field.datedOn',
  author: 'specs.pastVersions.field.author',
  approvedBy: 'specs.pastVersions.field.approvedBy',
  approvedOn: 'specs.pastVersions.field.approvedOn',
  meaning: 'specs.pastVersions.field.meaning',
}
/** What differs from the entry as it was read. */
export const correctedFields = (entry: PastVersionFacts, given: PastVersionFacts): FactField[] => FACT_FIELDS.filter((f) => entry[f] !== given[f])
export type Draft = Record<FactField, string>

export const EMPTY_DRAFT: Draft = { version: '', datedOn: '', author: '', approvedBy: '', approvedOn: '', meaning: '' }
export const draftOf = (entry: PastVersionFacts): Draft => Object.fromEntries(FACT_FIELDS.map((f) => [f, entry[f] ?? ''])) as Draft
export const factsOf = (draft: Draft): PastVersionFacts => Object.fromEntries(FACT_FIELDS.map((f) => [f, draft[f].trim() || null])) as PastVersionFacts

export interface DraftFault extends Words {
  /** The field it is about, which gets the focus. */
  field: FactField
}

/** What keeps the entry from being taken over, as the server decides it too; `day` writes a `YYYY-MM-DD`. */
export function draftFault(draft: Draft, madeOn: string, day: (ymd: string) => string): DraftFault | null {
  const facts = factsOf(draft)
  if (!facts.datedOn && !facts.approvedOn) return { field: facts.approvedBy ? 'approvedOn' : 'datedOn', key: 'specs.pastVersions.errors.dayMissing' }
  for (const field of ['datedOn', 'approvedOn'] as const) {
    const value = facts[field]
    if (value && value > madeOn) return { field, key: 'specs.pastVersions.errors.dayTooNew', values: { day: day(madeOn) } }
  }
  if (!facts.version && !facts.author && !facts.approvedBy && !facts.approvedOn) return { field: 'version', key: 'specs.pastVersions.errors.nothingSaid' }
  return null
}

/** Whether the text is an address the server takes as a proof. */
export function isProofUrl(text: string): boolean {
  try {
    const url = new URL(text.trim())
    return url.protocol === 'https:' && url.username === '' && url.password === ''
  } catch {
    return false
  }
}

// ── the agent's last reading ────────────────────────────────────────────────

/** What the last job that read a file left to say; null while it runs and when there is none. */
export function readingWords({ proposed, manage }: Pick<PastVersionList, 'proposed' | 'manage'>): Words | null {
  const job = manage?.agent.job
  if (!job || isActive(job)) return null
  if (job.status !== 'succeeded') return { key: job.errorCode === 'no_verdict' ? 'specs.pastVersions.agent.noAnswer' : (jobErrorKey(job) ?? 'specs.agent.errors.unexpected') }
  if (job.suggestionCount === 0) return { key: 'specs.pastVersions.agent.nothing' }
  return proposed.length > 0 ? { key: 'specs.pastVersions.agent.found', values: { count: job.suggestionCount ?? 0 } } : null
}

/** How many versions of the file are later than the document: the person looks for them, and only the server knew of them. */
export function tooNewWords(list: Pick<PastVersionList, 'proposed' | 'manage'>): Words | null {
  const job = list.manage?.agent.job
  const report = job?.status === 'succeeded' ? job.result : null
  const count = report && 'kind' in report && report.kind === 'read_past_versions' ? (report.counts.too_new ?? 0) : 0
  return count > 0 && readingWords(list) ? { key: 'specs.pastVersions.agent.tooNew', values: { count } } : null
}

// ── errors ──────────────────────────────────────────────────────────────────

const PROBLEM_KEYS: Readonly<Record<string, string>> = {
  day_missing: 'specs.pastVersions.errors.dayMissing',
  day_too_new: 'specs.pastVersions.errors.tooNew',
  nothing_said: 'specs.pastVersions.errors.nothingSaid',
  already: 'specs.pastVersions.errors.already',
  decided: 'specs.pastVersions.errors.decided',
  secret: 'specs.pastVersions.errors.secret',
  file_not_usable: 'specs.pastVersions.errors.fileNotUsable',
  no_versions_there: 'specs.pastVersions.errors.noVersionsThere',
  not_at_source: 'specs.pastVersions.errors.notAtSource',
  source_refused: 'specs.pastVersions.errors.sourceRefused',
  table_unreadable: 'specs.pastVersions.errors.tableUnreadable',
  table_changed: 'specs.pastVersions.errors.tableChanged',
}
const LIMIT_KEYS: Readonly<Record<string, string>> = {
  past_versions_per_document: 'specs.pastVersions.errors.tooMany',
  past_versions_table_rows: 'specs.pastVersions.errors.tableTooLong',
  past_versions_table_bytes: 'specs.pastVersions.errors.tableTooLarge',
}

/** The places of the dialog a refusal can stand at, besides an entry of the list. */
const PLACES = ['list', 'agent', 'source', 'hand'] as const

/** Where a refusal stands: at its entry, or above the list when somebody else took that entry over or discarded it meanwhile. */
export const problemPlace = (at: string, proposed: ReadonlyArray<{ id: string }>): string => ((PLACES as readonly string[]).includes(at) || proposed.some((e) => e.id === at) ? at : 'list')

export function pastVersionProblem(error: unknown): SpecsProblem {
  const code = codeOf(error)
  if (code === 'past_version_refused') {
    const problem = detailString(error, 'problem') ?? ''
    return { key: Object.hasOwn(PROBLEM_KEYS, problem) ? PROBLEM_KEYS[problem]! : 'specs.pastVersions.errors.refused' }
  }
  if (code === 'limit_reached') {
    const limit = detailString(error, 'limit') ?? ''
    if (Object.hasOwn(LIMIT_KEYS, limit)) return { key: LIMIT_KEYS[limit]! }
  }
  // SRC-11: a table that stays in its document system
  const reason = detailString(error, 'reason')
  if (reason === 'source_changed') return { key: 'specs.pastVersions.errors.originalChanged' }
  if (reason === 'source_unavailable') return { key: 'specs.pastVersions.errors.originalAway' }
  return specsProblem(error)
}
