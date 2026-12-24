/**
 * What a person leaves out of a library or a folder of SharePoint (SRC-3.2, #899), with no React so the tests read it
 * directly: the types of files in groups, the form, and the request it makes. The server looks every folder up once more.
 */
import {
  KNOWLEDGE_CONTENT_TYPES,
  KNOWLEDGE_IMAGE_CONTENT_TYPES,
  KNOWLEDGE_MESSAGE_CONTENT_TYPES,
  KNOWLEDGE_PLACE_LIMITS,
  KNOWLEDGE_TRANSCRIPT_CONTENT_TYPES,
  type KnowledgeContentType,
  type KnowledgeSourceFilters,
  type KnowledgeStoredFilters,
} from '@nexgile/platform-client'
import { startOfLocalDay, type FieldProblem } from '../../settings/pages/secret-rules'

export type TypeGroup = 'pdf' | 'documents' | 'sheets' | 'slides' | 'text' | 'transcripts' | 'emails' | 'drawings' | 'pictures'
/** Every type that Knowledge reads, in the groups a person knows; each type is in one. */
export const TYPE_GROUPS: ReadonlyArray<{ id: TypeGroup; types: readonly KnowledgeContentType[] }> = [
  { id: 'pdf', types: ['application/pdf'] },
  { id: 'documents', types: ['application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'application/msword', 'application/rtf', 'application/vnd.oasis.opendocument.text'] },
  { id: 'sheets', types: ['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'application/vnd.ms-excel', 'application/vnd.oasis.opendocument.spreadsheet', 'text/csv'] },
  { id: 'slides', types: ['application/vnd.openxmlformats-officedocument.presentationml.presentation', 'application/vnd.ms-powerpoint', 'application/vnd.oasis.opendocument.presentation'] },
  { id: 'text', types: ['text/plain', 'text/markdown', 'text/html'] },
  { id: 'transcripts', types: KNOWLEDGE_TRANSCRIPT_CONTENT_TYPES },
  { id: 'emails', types: KNOWLEDGE_MESSAGE_CONTENT_TYPES },
  { id: 'drawings', types: ['application/vnd.ms-visio.drawing.main+xml', 'application/vnd.jgraph.mxfile'] },
  { id: 'pictures', types: KNOWLEDGE_IMAGE_CONTENT_TYPES },
]
export const groupKey = (id: TypeGroup): string => `specs.knowledge.places.types.${id}`
export const groupOf = (type: string): TypeGroup => TYPE_GROUPS.find((g) => (g.types as readonly string[]).includes(type))?.id ?? 'text'

const MB = 1024 * 1024
/** The choices of the largest file, in bytes. */
export const SIZE_CHOICES: readonly number[] = [1, 5, 10, 25, 50, 100].map((mb) => mb * MB)
export const sizeChoices = (now: number | null): number[] => [...new Set([...SIZE_CHOICES, ...(now === null ? [] : [now])])].sort((a, b) => a - b)

/** What the person wants copied, as the form holds it. */
export interface FiltersForm {
  types: ReadonlySet<KnowledgeContentType>
  maxBytes: number | null
  /** `yyyy-mm-dd`, or empty. */
  since: string
  /** The time the day was made of, kept while the day stays: a script may have set another one. */
  sinceAt: string | null
  /** Folders left out, by the ids of their places; null: its name is not known (any more). */
  leaveOut: ReadonlyMap<string, string | null>
}

export const EVERYTHING: FiltersForm = { types: new Set(KNOWLEDGE_CONTENT_TYPES), maxBytes: null, since: '', sinceAt: null, leaveOut: new Map() }

const two = (n: number) => String(n).padStart(2, '0')
/** The day of a time where the person is. */
export function dayOf(iso: string | null): string {
  if (!iso) return ''
  const at = new Date(iso)
  return Number.isNaN(at.getTime()) ? '' : `${String(at.getFullYear()).padStart(4, '0')}-${two(at.getMonth() + 1)}-${two(at.getDate())}`
}

export function formOf(filters: KnowledgeStoredFilters): FiltersForm {
  return {
    types: new Set(filters.types ?? KNOWLEDGE_CONTENT_TYPES),
    maxBytes: filters.maxBytes,
    since: dayOf(filters.changedSince),
    sinceAt: filters.changedSince,
    leaveOut: new Map(filters.leaveOut.map((f) => [f.id, f.name])),
  }
}

/** Whether all, some or none of a group's types are copied. */
export function groupState(form: Pick<FiltersForm, 'types'>, types: readonly KnowledgeContentType[]): 'all' | 'some' | 'none' {
  const n = types.filter((t) => form.types.has(t)).length
  return n === 0 ? 'none' : n === types.length ? 'all' : 'some'
}
export function toggleGroup(form: FiltersForm, types: readonly KnowledgeContentType[], on: boolean): FiltersForm {
  const next = new Set(form.types)
  for (const type of types) {
    if (on) next.add(type)
    else next.delete(type)
  }
  return { ...form, types: next }
}

/** A folder is left out, or not any more. Nothing changes at the limit. */
export function toggleFolder(form: FiltersForm, folder: { id: string; name: string }, out: boolean): FiltersForm {
  const next = new Map(form.leaveOut)
  if (!out) next.delete(folder.id)
  else if (next.size < KNOWLEDGE_PLACE_LIMITS.leaveOut) next.set(folder.id, folder.name)
  return { ...form, leaveOut: next }
}

export type FormProblems = Partial<Record<'types' | 'since', FieldProblem>>

/** What must be put right before anything is asked. */
export function formProblems(form: FiltersForm, now: number): FormProblems {
  const problems: FormProblems = {}
  if (form.types.size === 0) problems.types = { key: 'specs.knowledge.places.form.typesMissing' }
  if (form.since !== '') {
    const at = startOfLocalDay(form.since)
    if (!at || at.getFullYear() < 1970) problems.since = { key: 'specs.knowledge.places.form.sinceInvalid' }
    else if (at.getTime() > now) problems.since = { key: 'specs.knowledge.places.form.sinceFuture' }
  }
  return problems
}

/** The request's filters: only what leaves something out. */
export function filtersOf(form: FiltersForm): KnowledgeSourceFilters {
  const types = KNOWLEDGE_CONTENT_TYPES.filter((t) => form.types.has(t))
  const since = form.since === '' ? null : form.since === dayOf(form.sinceAt) ? form.sinceAt : startOfLocalDay(form.since)?.toISOString()
  return {
    ...(types.length < KNOWLEDGE_CONTENT_TYPES.length ? { types } : {}),
    ...(form.maxBytes === null ? {} : { maxBytes: form.maxBytes }),
    ...(since ? { changedSince: since } : {}),
    ...(form.leaveOut.size > 0 ? { leaveOut: [...form.leaveOut.keys()] } : {}),
  }
}
