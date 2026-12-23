/**
 * The words and rules of choosing what is copied from a connected system (SRC-3.2, #899), with no React so the tests read
 * them directly: the form of what is left out and the request it makes, the numbers of a count in words, and the sentence
 * of a refused call.
 *
 * The server decides every request. What a count found adds up there already; this file only says it.
 */
import {
  hasKnowledgePlaces,
  KNOWLEDGE_CONNECTION_PROBLEMS,
  KNOWLEDGE_CONTENT_TYPES,
  KNOWLEDGE_IMAGE_CONTENT_TYPES,
  KNOWLEDGE_MESSAGE_CONTENT_TYPES,
  KNOWLEDGE_PLACE_LIMITS,
  KNOWLEDGE_SOURCE_NAME_MAX_CHARS,
  type KnowledgeConnection,
  type KnowledgeContentType,
  type KnowledgePlace,
  type KnowledgePlaceCount,
  type KnowledgePlaceNumbers,
  type KnowledgeSourceFilters,
  type KnowledgeStoredFilters,
} from '@nexgile/platform-client'
import { formatList, formatNumber } from '../../../format'
import { problemKey } from '../../../settings/pages/connection-model'
import { startOfLocalDay, type FieldProblem } from '../../../settings/pages/secret-rules'
import { codeOf, detailNumber, detailString, invalidFields, reasonOf, retryAfterOf } from '../../../shell/errors'
import type { SpecsProblem } from '../../specs-errors'
import { knowledgeProblem, sizeWords } from '../model'

export type Words = (key: string, values?: Record<string, string | number>) => string

/** How often a count that runs is read again while it is open. */
export const COUNT_REFRESH_MS = 2_000
/** Pages of a list that are read one after the other until one has a folder in it. */
export const EMPTY_PAGES_MAX = 10

// ── places ───────────────────────────────────────────────────────────────────

/** The connections something can be chosen from here, the ones that work first. */
export function placeConnections(connections: readonly KnowledgeConnection[]): KnowledgeConnection[] {
  return connections.filter((c) => hasKnowledgePlaces(c.kind)).sort((a, b) => Number(b.state === 'ok') - Number(a.state === 'ok') || a.name.localeCompare(b.name))
}

/** What the person has opened, from the site down; empty at the list of sites. */
export type Trail = readonly KnowledgePlace[]

const PLACE_KINDS: Readonly<Record<string, string>> = {
  site: 'specs.knowledge.places.kind.site',
  library: 'specs.knowledge.places.kind.library',
  folder: 'specs.knowledge.places.kind.folder',
}
/** What a place is, in one word. The list of kinds is open. */
export const placeKindKey = (kind: string): string => (Object.hasOwn(PLACE_KINDS, kind) ? PLACE_KINDS[kind]! : 'specs.knowledge.places.kind.other')

/** The name a source gets until the person writes another: the site and what was chosen of it. */
export function suggestedName(names: readonly string[]): string {
  const first = names[0] ?? ''
  const last = names[names.length - 1] ?? ''
  const name = names.length > 1 ? `${first} – ${last}` : first
  // by characters, not by halves of one
  return name.length <= KNOWLEDGE_SOURCE_NAME_MAX_CHARS ? name : [...last].join('').slice(0, KNOWLEDGE_SOURCE_NAME_MAX_CHARS).replace(/\p{Surrogate}$/u, '').trim()
}

// ── the form ─────────────────────────────────────────────────────────────────

export type TypeGroup = 'pdf' | 'documents' | 'sheets' | 'slides' | 'text' | 'emails' | 'drawings' | 'pictures'
/** Every type that Knowledge reads, in the groups a person knows; each type is in one. */
export const TYPE_GROUPS: ReadonlyArray<{ id: TypeGroup; types: readonly KnowledgeContentType[] }> = [
  { id: 'pdf', types: ['application/pdf'] },
  { id: 'documents', types: ['application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'application/msword', 'application/rtf', 'application/vnd.oasis.opendocument.text'] },
  { id: 'sheets', types: ['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'application/vnd.ms-excel', 'application/vnd.oasis.opendocument.spreadsheet', 'text/csv'] },
  { id: 'slides', types: ['application/vnd.openxmlformats-officedocument.presentationml.presentation', 'application/vnd.ms-powerpoint', 'application/vnd.oasis.opendocument.presentation'] },
  { id: 'text', types: ['text/plain', 'text/markdown', 'text/html'] },
  { id: 'emails', types: KNOWLEDGE_MESSAGE_CONTENT_TYPES },
  { id: 'drawings', types: ['application/vnd.ms-visio.drawing.main+xml', 'application/vnd.jgraph.mxfile'] },
  { id: 'pictures', types: KNOWLEDGE_IMAGE_CONTENT_TYPES },
]
export const groupKey = (id: TypeGroup): string => `specs.knowledge.places.types.${id}`
const groupOf = (type: KnowledgeContentType): TypeGroup => TYPE_GROUPS.find((g) => g.types.includes(type))?.id ?? 'text'

const MB = 1024 * 1024
/** The choices of the largest file, in bytes. */
export const SIZE_CHOICES: readonly number[] = [1, 5, 10, 25].map((mb) => mb * MB)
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

export type FormField = 'name' | 'types' | 'since'
export type FormProblems = Partial<Record<FormField, FieldProblem>>

/** What must be put right before anything is asked. `name` only for a new source. */
export function formProblems(form: FiltersForm, name: string | null, now: number): FormProblems {
  const problems: FormProblems = {}
  if (name !== null) {
    if (name.trim() === '') problems.name = { key: 'specs.knowledge.places.form.nameMissing' }
    else if (name.trim().length > KNOWLEDGE_SOURCE_NAME_MAX_CHARS) problems.name = { key: 'specs.knowledge.places.form.nameLong', values: { max: KNOWLEDGE_SOURCE_NAME_MAX_CHARS } }
  }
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

// ── the numbers ──────────────────────────────────────────────────────────────

const LEFT_OUT: Readonly<Record<string, string>> = {
  too_large: 'specs.knowledge.places.leftOut.tooLarge',
  filter_size: 'specs.knowledge.places.leftOut.filterSize',
  filter_type: 'specs.knowledge.places.leftOut.filterType',
  filter_date: 'specs.knowledge.places.leftOut.filterDate',
  filter_folder: 'specs.knowledge.places.leftOut.filterFolder',
  empty_file: 'specs.knowledge.places.leftOut.emptyFile',
  not_published: 'specs.knowledge.places.leftOut.notPublished',
  blocked: 'specs.knowledge.places.leftOut.blocked',
}
const UNKNOWN_TYPES: Readonly<Record<string, string>> = {
  picture: 'specs.knowledge.places.leftOut.picture',
  video: 'specs.knowledge.places.leftOut.video',
  sound: 'specs.knowledge.places.leftOut.sound',
}

type LeftOut = KnowledgePlaceNumbers['leftOut'][number]

/** "90 pictures of an unknown type", "30 over 50 MB". The reasons are an open list. */
export function leftOutWords(left: LeftOut, t: Words, locale: string): string {
  const values = { count: left.files, number: formatNumber(left.files, { locale }) }
  if (left.reason === 'unsupported_type') return t(left.kind && Object.hasOwn(UNKNOWN_TYPES, left.kind) ? UNKNOWN_TYPES[left.kind]! : 'specs.knowledge.places.leftOut.unknownType', values)
  const key = Object.hasOwn(LEFT_OUT, left.reason) ? LEFT_OUT[left.reason]! : 'specs.knowledge.places.leftOut.other'
  // a size without its number would read "over ": the words without it instead
  if ((left.reason === 'too_large' || left.reason === 'filter_size') && left.maxBytes === null) return t('specs.knowledge.places.leftOut.tooLargeUnknown', values)
  return t(key, left.maxBytes === null ? values : { ...values, size: sizeWords(left.maxBytes, locale) })
}

/** "4,000 files, 3.1 GB, 120 left out", and nothing about files left out when there are none. */
export function totalWords(numbers: KnowledgePlaceNumbers, t: Words, locale: string): string {
  const left = numbers.files - numbers.copy.files
  const values = { count: numbers.files, number: formatNumber(numbers.files, { locale }), size: sizeWords(numbers.bytes, locale) }
  return left === 0 ? t('specs.knowledge.places.count.total', values) : t('specs.knowledge.places.count.totalLeftOut', { ...values, left: formatNumber(left, { locale }) })
}

/** The same with the reasons in brackets, for one line and for a screen reader. */
export function countSentence(numbers: KnowledgePlaceNumbers, t: Words, locale: string): string {
  const total = totalWords(numbers, t, locale)
  return numbers.leftOut.length === 0 ? total : t('specs.knowledge.places.count.withReasons', { total, reasons: formatList(numbers.leftOut.map((l) => leftOutWords(l, t, locale)), { locale }) })
}

/** What is copied, by group, the most files first. */
export function copiedByGroup(numbers: KnowledgePlaceNumbers): Array<{ id: TypeGroup; files: number; bytes: number }> {
  const groups = new Map<TypeGroup, { id: TypeGroup; files: number; bytes: number }>()
  for (const { contentType, files, bytes } of numbers.types) {
    const id = groupOf(contentType)
    const group = groups.get(id) ?? { id, files: 0, bytes: 0 }
    group.files += files
    group.bytes += bytes
    groups.set(id, group)
  }
  return [...groups.values()].sort((a, b) => b.files - a.files || a.id.localeCompare(b.id))
}

/** Why the place cannot be started, for each limit it is over. */
export function overWords(over: KnowledgePlaceCount['over'][number], t: Words, locale: string): string {
  return over.limit === 'files'
    ? t('specs.knowledge.places.over.files', { max: formatNumber(over.max, { locale }), found: formatNumber(over.found, { locale }) })
    : t('specs.knowledge.places.over.bytes', { max: sizeWords(over.max, locale), found: sizeWords(over.found, locale) })
}

// ── refusals ─────────────────────────────────────────────────────────────────

const REFUSALS: Readonly<Record<string, string>> = {
  place_closed: 'specs.knowledge.places.errors.closed',
  place_gone: 'specs.knowledge.places.errors.gone',
  place_taken: 'specs.knowledge.places.errors.taken',
  no_places: 'specs.knowledge.places.errors.noPlaces',
  unreachable: 'specs.knowledge.places.errors.unreachable',
  count_changed: 'specs.knowledge.places.errors.countChanged',
  sync_open: 'specs.knowledge.places.errors.syncOpen',
  connection_paused: 'specs.knowledge.places.errors.paused',
  disconnected: 'specs.knowledge.places.errors.disconnected',
  nothing_to_confirm: 'specs.knowledge.places.errors.nothing',
}
const LIMITS: Readonly<Record<string, string>> = {
  knowledge_sources: 'specs.knowledge.places.errors.maxSources',
  knowledge_connection_places: 'specs.knowledge.places.errors.maxSites',
  knowledge_source_files: 'specs.knowledge.places.errors.tooMuch',
  knowledge_source_bytes: 'specs.knowledge.places.errors.tooMuch',
}
const isConnectionProblem = (reason: string): boolean => (KNOWLEDGE_CONNECTION_PROBLEMS as readonly string[]).includes(reason)

export interface PlaceProblem extends SpecsProblem {
  /** The part of the dialog it is about, where it is shown. */
  about?: 'name' | 'address' | 'leaveOut'
}

/** The sentence of a refused call. */
export function placeProblem(error: unknown): PlaceProblem {
  const code = codeOf(error)
  if (code === 'conflict') {
    const reason = reasonOf(error)
    if (reason && Object.hasOwn(REFUSALS, reason)) return { key: REFUSALS[reason]! }
    // the connection itself does not work: its own words, as its card says them
    if (reason && isConnectionProblem(reason)) return { key: problemKey(reason) }
  }
  if (code === 'name_taken') return { key: 'specs.knowledge.places.form.nameTaken', about: 'name' }
  if (code === 'rate_limited') return { key: 'specs.knowledge.places.errors.often', values: { count: Math.max(1, Math.ceil(retryAfterOf(error) / 60)) } }
  if (code === 'feature_disabled') return { key: 'specs.knowledge.places.errors.disabled' }
  if (code === 'not_found') return { key: 'specs.knowledge.places.errors.notFound', gone: true }
  if (code === 'limit_reached') {
    const limit = detailString(error, 'limit')
    if (limit && Object.hasOwn(LIMITS, limit)) return { key: LIMITS[limit]!, values: { max: detailNumber(error, 'max') ?? 0 } }
  }
  if (code === 'quota_exceeded') return { key: 'specs.knowledge.places.errors.storage' }
  if (code === 'validation_failed') {
    const fields = invalidFields(error)
    const reason = (error as { details?: Array<{ reason?: unknown } | null> }).details?.[0]?.reason
    if (typeof reason === 'string' && isConnectionProblem(reason) && reason !== 'place_invalid' && !reason.startsWith('address_')) return { key: problemKey(reason), about: 'address' }
    if (fields.includes('address') || fields.includes('places')) return { key: 'specs.knowledge.places.form.addressInvalid', about: 'address' }
    if (fields.includes('name')) return { key: 'specs.knowledge.places.form.nameInvalid', about: 'name' }
    if (fields.includes('filters')) return { key: 'specs.knowledge.places.errors.folderGone', about: 'leaveOut' }
  }
  return knowledgeProblem(error)
}
