/**
 * Which field of a company's index is which of ours (KBS-7): what the names and the kinds suggest, and what ten parts say about it. Nothing of what
 * stands in the parts comes back from here, only what kind it has and how many of them have it: whoever connects an index need not be somebody who
 * may read it.
 */
import { valuesOf } from '@nexgile/agent-spec/documents'
import type { Json } from '../contracts/index.ts'
import type { RightsIn } from './outside.ts'
import { timeIn } from './outside.ts'
import { fieldNamed, type FieldKind, type IndexField, type IndexFields, type IndexLook, kindOf } from './stores/index.ts'

export const OUR_FIELDS = ['text', 'vector', 'title', 'address', 'rights', 'date'] as const
export type OurField = (typeof OUR_FIELDS)[number]

type Sample = { values: Readonly<Record<string, Json>> }

/** The names that such a field usually has, the likeliest first, in small letters and without anything between their words. */
const NAMES: Record<Exclude<OurField, 'vector'>, readonly string[]> = {
  text: ['content', 'text', 'pagecontent', 'chunk', 'chunktext', 'chunkcontent', 'body', 'passage', 'paragraph', 'documenttext', 'contents', 'document', 'description', 'answer', 'inhalt', 'row'],
  title: ['title', 'documenttitle', 'doctitle', 'headline', 'heading', 'subject', 'name', 'documentname', 'filename', 'titel', 'sourcefile'],
  address: ['url', 'uri', 'link', 'sourceurl', 'documenturl', 'weburl', 'sourceuri', 'href', 'address', 'permalink', 'source', 'sourcepage', 'filepath', 'path', 'metadatastoragepath'],
  rights: ['groups', 'allowedgroups', 'groupids', 'readers', 'readgroups', 'acl', 'accessgroups', 'permissions', 'allowedusers', 'users', 'userids', 'emails', 'roles', 'allowedroles', 'visibleto', 'principals', 'gruppen'],
  date: ['changed', 'changedat', 'lastmodified', 'modified', 'modifiedat', 'updated', 'updatedat', 'lastchanged', 'lastupdated', 'date', 'documentdate', 'publishedat', 'published', 'createdat', 'created', 'timestamp', 'datum'],
}
const FITTING: Record<OurField, readonly FieldKind[]> = {
  text: ['text', 'texts', 'unknown'], vector: ['vector'], title: ['text', 'texts', 'unknown'], address: ['text', 'texts', 'unknown'], rights: ['text', 'texts', 'unknown'], date: ['day', 'text', 'number', 'unknown'],
}

/** `documentMeta.last_modified` is `lastmodified`. */
const plain = (name: string): string => (name.split('.').at(-1) ?? '').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')
const textsIn = (field: string, samples: readonly Sample[]): string[] => samples.flatMap(({ values }) => valuesOf(values[field]) ?? [])
const lettersIn = (field: string, samples: readonly Sample[]): number => textsIn(field, samples).reduce((sum, one) => sum + one.length, 0) / Math.max(1, samples.length)

/** What a field has, where the store does not say it, by what stands in it. */
const kindIn = ({ name, kind }: IndexField, samples: readonly Sample[]): FieldKind => (kind === 'unknown' ? (samples.map(({ values }) => kindOf(values[name])).find((one) => one !== 'unknown') ?? 'unknown') : kind)

/** The fields that are most likely meant. Only a guess: a person looks at it, and the test says what is in them. Without a field for the text, nothing can be guessed. */
export function likelyFields(look: IndexLook, samples: readonly Sample[]): Partial<IndexFields> {
  const taken = new Set<string>()
  const take = (field: IndexField | undefined): string | undefined => {
    if (field) taken.add(field.name)
    return field?.name
  }
  const free = (what: OurField): IndexField[] => look.fields.filter((field) => !taken.has(field.name) && FITTING[what].includes(kindIn(field, samples)))
  const byName = (what: Exclude<OurField, 'vector'>): IndexField | undefined => {
    const place = ({ name }: IndexField): number => NAMES[what].indexOf(plain(name))
    return free(what).filter((field) => place(field) >= 0).sort((a, b) => place(a) - place(b))[0]
  }
  const vectors = look.fields.filter(({ kind }) => kind === 'vector')
  const text = take(byName('text') ?? free('text').filter(({ name }) => lettersIn(name, samples) >= 40).sort((a, b) => lettersIn(b.name, samples) - lettersIn(a.name, samples))[0])
  // of several, the one that is called after the text
  const vector = take(vectors.find(({ name }) => text !== undefined && plain(name) !== plain(text) && plain(name).includes(plain(text))) ?? vectors[0])
  const [title, address, rights, date] = [take(byName('title')), take(byName('address')), take(byName('rights')), take(byName('date'))]
  return { ...(text !== undefined && { text }), ...(vector !== undefined && { vector }), ...(title !== undefined && { title }), ...(address !== undefined && { address }), ...(rights !== undefined && { rights }), ...(date !== undefined && { date }) }
}

/** What most likely stands in the field that says who may see a part. */
export function likelyRights(field: string, samples: readonly Sample[]): RightsIn {
  const found = textsIn(field, samples)
  if (found.some((one) => /^[^\s@]+@[^\s@]+$/.test(one)) || /mail/i.test(field)) return 'emails'
  return /role|rolle/i.test(field) ? 'roles' : 'groups'
}

/**
 * What is not right with a field, if anything:
 * - `not_there`: the index has none with this name
 * - `other_kind`: something else stands in it
 * - `not_found_by`: the store finds nothing by it, and it has to for the rights
 * - `hidden`: the store does not give its value back
 * - `other_size`: the model of the area makes vectors with another number of numbers
 * - `no_words`: the store does not look for words in it, so only the meaning finds something
 * - `no_address`: no browser opens what stands in it
 * - `no_time`: what stands in it cannot be read as a day or a time
 * - `empty`: none of the parts has anything in it
 */
export type FieldProblem = 'not_there' | 'other_kind' | 'not_found_by' | 'hidden' | 'other_size' | 'no_words' | 'no_address' | 'no_time' | 'empty'
/** With one of these, the index cannot be used as the settings say it. The others only take something away. */
const HOPELESS: Partial<Record<OurField, readonly FieldProblem[]>> = {
  text: ['not_there', 'other_kind', 'hidden'], vector: ['not_there', 'other_kind', 'other_size'], title: ['not_there'], address: ['not_there'], rights: ['not_there', 'other_kind', 'not_found_by'], date: ['not_there'],
}

export interface MatchedField {
  ours: OurField
  /** Null: the settings name none. */
  field: string | null
  kind: FieldKind | null
  /** Of a vector. */
  size: number | null
  /** So many of the parts that were read have something in it. */
  filled: number
  problem: FieldProblem | null
  /** The index can be used like this. */
  isUsable: boolean
}

export function matched(fields: Partial<IndexFields>, look: IndexLook, samples: readonly Sample[], model: { size: number } | null): MatchedField[] {
  return OUR_FIELDS.map((ours): MatchedField => {
    const name = fields[ours]
    if (name === undefined) return { ours, field: null, kind: null, size: null, filled: 0, problem: null, isUsable: true }
    const field = fieldNamed(look, name)
    const values = samples.map((one) => one.values[field?.name ?? name])
    // a store does not send vectors back that nobody needs
    const filled = ours === 'vector' ? samples.length : values.filter((one) => (valuesOf(one) ?? []).some((text) => text.trim() !== '')).length
    // a store that takes any field knows this one only when a part has it
    const isThere = field !== null && (look.isWhole || look.fields.some((one) => one.name === field.name) || filled > 0 || samples.length === 0)
    if (!isThere) return { ours, field: name, kind: null, size: null, filled: 0, problem: 'not_there', isUsable: false }
    const kind = kindIn(field, samples)
    const size = kind === 'vector' ? (field.size ?? null) : null
    const problem = problemOf(ours, { ...field, kind }, values, { filled, read: samples.length, size, model })
    // to some stores one text and a list of them are the same, and a person sees the difference
    const isOne = kind === 'texts' && filled > 0 && !values.some((one) => Array.isArray(one))
    return { ours, field: field.name, kind: isOne ? 'text' : kind, size, filled, problem, isUsable: problem === null || !(HOPELESS[ours] ?? []).includes(problem) }
  })
}

function problemOf(ours: OurField, field: IndexField, values: readonly (Json | undefined)[], { filled, read, size, model }: { filled: number; read: number; size: number | null; model: { size: number } | null }): FieldProblem | null {
  if (!FITTING[ours].includes(field.kind)) return 'other_kind'
  if (ours === 'vector') return size !== null && model !== null && size !== model.size ? 'other_size' : null
  if (ours === 'rights' && !field.filters) return 'not_found_by'
  if (!field.shows) return 'hidden'
  if (read > 0 && filled === 0) return 'empty'
  if (ours === 'text' && !field.words) return 'no_words'
  const some = values.filter((one) => one !== null && one !== undefined && (valuesOf(one) ?? []).length > 0)
  if (ours === 'address' && read > 0 && !some.some((one) => (valuesOf(one) ?? []).some((text) => /^https?:\/\//i.test(text)))) return 'no_address'
  if (ours === 'date' && read > 0 && !some.some((one) => timeIn(one) !== null)) return 'no_time'
  return null
}
