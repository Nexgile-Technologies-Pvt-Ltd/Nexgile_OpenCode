/**
 * SRC-8 (#911): one source of the organisation's own files for everyone in the organisation, or for the projects an Owner or
 * Admin chooses, in words and with no React: what is sent when that is changed, the words of a source's row, the name of a
 * connection with its tenant, and the sentence of a refused change.
 */
import type { KnowledgeSource, KnowledgeSourceSharing, KnowledgeSourceSharingBody } from '@nexgile/platform-client'
import { codeOf, detailNumber, detailString } from '../../shell/errors'
import { folded } from '../../shell/find-words'
import type { SpecsProblem } from '../specs-errors'
import type { CountedWords } from './readers-model'
import { sourceProblem } from './sources-model'

export interface SharingDraft {
  /** False: the source is for everyone in the organisation. */
  only: boolean
  /** Kept when the other answer is looked at. */
  projects: readonly string[]
}

export const FOR_EVERYONE: SharingDraft = { only: false, projects: [] }

/** A project to tick: one that is there, or an archived one the source is still shared with. */
export interface ProjectChoice {
  id: string
  key: string
  name: string
  archived: boolean
}

/** Where a list of projects gets a field to find one. */
export const FIND_PROJECT_FROM = 9

/** The projects to choose from by name: those of the organisation, and the ones the source has that are not among them. */
export function projectChoices(there: ReadonlyArray<Pick<ProjectChoice, 'id' | 'key' | 'name'>>, shared: readonly ProjectChoice[], locale: string): ProjectChoice[] {
  const known = new Set(there.map((p) => p.id))
  const all = [...there.map(({ id, key, name }) => ({ id, key, name, archived: false })), ...shared.filter((p) => !known.has(p.id)).map(({ id, key, name, archived }) => ({ id, key, name, archived }))]
  return all.sort((a, b) => a.name.localeCompare(b.name, locale) || a.key.localeCompare(b.key))
}

/** Those whose name or key has these letters. */
export function foundProjects(all: readonly ProjectChoice[], query: string): ProjectChoice[] {
  const wanted = folded(query.trim())
  return wanted === '' ? [...all] : all.filter((p) => folded(p.name).includes(wanted) || folded(p.key).includes(wanted))
}

/** What changes, and nothing else: two people who share at once do not undo each other. Null: nothing does. */
export function sharingBody(now: KnowledgeSourceSharing, draft: SharingDraft): KnowledgeSourceSharingBody | null {
  if (!draft.only) return now.only ? { only: false } : null
  const had = new Set(now.only ? now.projects.map((p) => p.id) : [])
  const wanted = new Set(draft.projects)
  const add = [...wanted].filter((id) => !had.has(id))
  const remove = [...had].filter((id) => !wanted.has(id))
  if (now.only && add.length === 0 && remove.length === 0) return null
  return { ...(now.only ? {} : { only: true }), ...(add.length > 0 ? { add } : {}), ...(remove.length > 0 ? { remove } : {}) }
}

/** For whom a source of the organisation is, for its row; null for one of a project, and for a script's. */
export function sharedWords(source: Pick<KnowledgeSource, 'projectId' | 'kind' | 'shared' | 'sharedWith'>): CountedWords | null {
  if (source.projectId !== null || source.kind === 'api') return null
  if (!source.shared) return { key: 'specs.knowledge.sharing.row.everyone' }
  // the number is for who may manage connections
  if (source.sharedWith === null) return { key: 'specs.knowledge.sharing.row.some' }
  return source.sharedWith === 0 ? { key: 'specs.knowledge.sharing.row.none' } : { key: 'specs.knowledge.sharing.row.projects', count: source.sharedWith }
}

/** "Read through Policies (contoso.example)": two connections of one kind are told apart by it. Null without a connection. */
export function throughWords(source: { connectionName: string | null; connectionAt: string | null }): { key: string; values: Record<string, string> } | null {
  if (!source.connectionName) return null
  return source.connectionAt
    ? { key: 'specs.knowledge.source.throughAt', values: { connection: source.connectionName, at: source.connectionAt } }
    : { key: 'specs.knowledge.source.through', values: { connection: source.connectionName } }
}

const CONFLICTS: Readonly<Record<string, string>> = {
  source_removed: 'specs.knowledge.readers.errors.beingRemoved',
  source_of_project: 'specs.knowledge.sharing.errors.ofProject',
  source_of_script: 'specs.knowledge.sharing.errors.ofScript',
  source_not_started: 'specs.knowledge.sharing.errors.notStarted',
  open_to_everyone: 'specs.knowledge.sharing.errors.changed',
}

/** The sentence of a refused change. */
export function sharingProblem(error: unknown): SpecsProblem {
  const code = codeOf(error)
  if (code === 'limit_reached') return { key: 'specs.knowledge.sharing.errors.limit', values: { max: detailNumber(error, 'max') ?? 0 } }
  if (code === 'feature_disabled') return { key: 'specs.knowledge.sharing.errors.disabled' }
  if (code === 'validation_failed') return { key: 'specs.knowledge.sharing.errors.projectGone' }
  if (code === 'conflict') {
    const reason = detailString(error, 'reason')
    if (reason && Object.hasOwn(CONFLICTS, reason)) return { key: CONFLICTS[reason]! }
  }
  return sourceProblem(error)
}
