/**
 * One look at an index of the company before it is kept (KBS-7): does the store answer, which field is which, did the model of the area make its
 * vectors, and does a search find something. It reads ten parts and shows nothing of what stands in them. Three of those that the person may see
 * themself are named by their titles, so that they know whether it is the right index.
 */
import type { JsonObject } from '../contracts/index.ts'
import { likelyFields, likelyRights, matched, type MatchedField } from './matching.ts'
import { type AboutReaders, addressFor, type OutsideIndex, type OutsideSearch, type OutsideSearchParts, type RightsIn, titleOf, valuesFor, whoIsAsked } from './outside.ts'
import { type Can, type FieldKind, fieldNamed, type Filter, IndexAway, type IndexFields, type IndexHit, type IndexLook, type IndexNote, type IndexOf, type IndexPlace, readBy, stillFits } from './stores/index.ts'
import { searchWords, tellingWords, valuesOf } from '@nexgile/agent-spec/documents'
import type { NoVector } from './question.ts'
import type { VectorModel } from './vectors.ts'

const READ = 10
const EXAMPLES = 3
const QUESTIONS = 3
/** So many of the parts have to be among the nearest ones to their own text. An index that finds only about right misses one now and then. */
const FITS_FROM = 0.8
const AT_ONCE = 4
const LETTERS_COMPARED = 1_500
const LETTERS_ASKED = 200

export interface TriedModel {
  /** Null: the area has none, or not the one that the settings name. */
  name: string | null
  /** How many numbers its vectors have. Null: it gave none. */
  size: number | null
  /** Why nothing was compared. */
  problem: 'no_model' | NoVector | null
  /** So many parts were looked for by their own text, and so many of them were found. */
  tried: number
  found: number
  /** Null: nobody can say. */
  fits: boolean | null
}

export interface TriedIndex {
  /** Null: the store does not say it. */
  parts: number | null
  documents: number | null
  /** What its parts come from. Null: the store does not say it. */
  of: IndexOf | null
  /** The store shows each person only what they may see there. */
  isPersonal: boolean
  /** What works otherwise than in our own database. */
  notes: IndexNote[]
  /** By their titles, and never with a word of what stands in them. */
  examples: Array<{ title: string; place: string | null }>
  /** What is in the index, for whoever matches the fields. */
  fields: Array<{ name: string; kind: FieldKind; size: number | null }>
  read: number
  matched: MatchedField[]
  /** What most likely stands in the field of the rights. Null: there is none. */
  rights: RightsIn | null
  /** Of the different groups, addresses or roles that stand in the parts, how many somebody in this area has. Null: there is no such field. */
  readers: { read: number; known: number } | null
  can: Pick<Can, 'words' | 'meaning'> & { /** It takes the whole question, and has an order of its own. */ question: boolean }
  /** Null: the index has no vectors, or nobody wants them compared. */
  model: TriedModel | null
  questions: { asked: number; found: number; /** How long the one in the middle took. */ ms: number | null }
}

export interface TryParts extends Pick<OutsideSearchParts, 'models' | 'questions'> {
  search: Pick<OutsideSearch, 'ask'>
  readers: AboutReaders
}

/** `fields` null: nobody has matched them yet, and the likeliest ones are tried. Rejects with an `IndexAway` or a `StoreProblem`. */
export async function tryIndex(parts: TryParts, areaId: string, index: Omit<OutsideIndex, 'fields'>, given: { fields: IndexFields | null; rights: RightsIn | null; /** Who tries it. */ reader?: readonly string[] | null }, { withinMs, signal }: { withinMs: number; signal?: AbortSignal }): Promise<TriedIndex> {
  const reader = given.reader ?? null
  const as = index.asPerson ? await addressFor(parts.readers, areaId, reader) : null
  if (index.asPerson && as === null) throw new IndexAway('no_person', `${index.title} is asked in the name of a person here, and the Runtime knows no address of yours.`, false)
  const around = { timeoutMs: withinMs, ...(signal && { signal }), ...(as !== null && { as }) }
  const look = await index.run(around, (store, line, within) => store.look(line, index.index, within)).catch((error: unknown) => {
    // an account that may only ask is the usual one for a search, and it is not enough here
    throw error instanceof IndexAway && error.code === 'not_allowed' ? new IndexAway(error.code, `${error.message} It has to read the definition of the index, too: which fields it has.`, error.mayPass) : error
  })
  const wrong = whoIsAsked(index, look)
  if (wrong !== null) throw wrong
  const samples = await index.run(around, (store, line, within) => store.some(line, allOf(index.index, look, given.fields), READ, within))
  const fields = given.fields ?? likelyFields(look, samples)
  const place: IndexPlace = { index: index.index, look, fields: { ...fields, text: fields.text ?? '' }, also: [] }
  const rights = fields.rights === undefined ? null : (given.rights ?? likelyRights(fields.rights, samples))
  const everybody = index.rights?.everybody ?? null
  const said = { parts: look.parts, documents: look.documents ?? null, of: look.of ?? null, isPersonal: look.isPersonal ?? false, notes: [...(look.notes ?? [])], fields: look.fields.map(({ name, kind, size }) => ({ name, kind, size: size ?? null })), read: samples.length }
  const readers = fields.rights === undefined || rights === null ? null : await strangers(parts.readers, areaId, rights, everybody, samples, fields.rights)
  const may = fields.rights === undefined || rights === null ? null : { field: fields.rights, values: await valuesFor(parts.readers, areaId, { in: rights, everybody }, reader) }
  const texts = fields.text === undefined ? [] : samples.flatMap(({ id, values }) => (textIn(values, fields.text!) === '' ? [] : [{ id, text: textIn(values, fields.text!) }]))
  const can = await index.run(around, (store) => Promise.resolve(store.can(place)))
  const examples = examplesOf(await seenBy(may, samples, { look, title: fields.title }, (words, filter) => (can.question || can.words !== null
    ? index.run(around, (store, line, signal) => (can.question ? store.byQuestion!(line, place, { question: words, most: READ, filter, signal }) : store.byWords(line, place, { words: tellingWords(searchWords(words)), most: READ, filter, signal })))
    : Promise.resolve([]))), fields.title)
  const hasOwnOrder = can.question === true
  if (fields.text === undefined || !matched(fields, look, samples, null).every(({ isUsable }) => isUsable)) {
    return { ...said, examples, matched: matched(fields, look, samples, null), rights, readers, can: { words: null, meaning: false, question: hasOwnOrder }, model: null, questions: { asked: 0, found: 0, ms: null } }
  }
  const model = fields.vector === undefined || !can.meaning ? null : await compared(parts, areaId, index, place, texts, around)
  const all = matched(fields, look, samples, model && model.size !== null ? { size: model.size } : null)
  const asked = all.every(({ isUsable }) => isUsable) ? texts.slice(0, QUESTIONS) : []
  const whole: OutsideIndex = { ...index, fields: fields as IndexFields, rights: null }
  const answers = await Promise.all(asked.map(({ text }, at) => parts.search.ask(whole, { areaId, question: questionIn(samples[at]!, fields as IndexFields, text), by: 'both', limit: 5, ...(reader && { reader }), withinMs, ...(signal && { signal }) })))
  const times = answers.map(({ ms }) => ms).sort((a, b) => a - b)
  return {
    ...said, examples, matched: all, rights, readers, can: { words: can.words, meaning: can.meaning, question: hasOwnOrder }, model,
    questions: { asked: asked.length, found: answers.filter((one) => one.parts.length > 0).length, ms: times.length === 0 ? null : Math.round(times[Math.floor(times.length / 2)]!) },
  }
}

/** Everything that the index gives back, so that somebody can match its fields. */
function allOf(index: string, look: IndexLook, fields: IndexFields | null): IndexPlace {
  const shown = look.fields.filter(({ kind, shows }) => shows && kind !== 'vector')
  const text = fields?.text ?? shown.find(({ kind }) => kind === 'text')?.name ?? shown[0]?.name ?? 'text'
  return { index, look, fields: { ...fields, text }, also: shown.slice(0, 100).map(({ name }) => name) }
}

/** Those of the parts that this person may see. A store that does not give back who may see one is asked for some of theirs. */
async function seenBy(may: { field: string; values: string[] } | null, samples: readonly IndexHit[], { look, title }: { look: IndexLook; title: string | undefined }, find: (words: string, filter: Filter) => Promise<IndexHit[]>): Promise<readonly IndexHit[]> {
  const field = may && fieldNamed(look, may.field)
  if (!field || field.shows) return samples.filter(({ values }) => stillFits(values, { rights: may, conditions: [], look }))
  const [words] = title === undefined ? [] : samples.map(({ values }) => textIn(values, title)).filter((one) => one !== '')
  return words === undefined || may.values.length === 0 || !field.filters ? [] : find(words, readBy(field.name, may.values, look))
}

const textIn = (values: IndexHit['values'], field: string): string => (valuesOf(values[field]) ?? []).join('\n').trim()

/** Each title once. Without a title there is nothing to show: the rest is what stands in the part. */
function examplesOf(samples: readonly IndexHit[], title: string | undefined): TriedIndex['examples'] {
  const all = new Map<string, TriedIndex['examples'][number]>()
  for (const { values, place = null } of samples) {
    const name = title === undefined ? '' : titleOf(textIn(values, title))
    if (name !== '' && !all.has(name)) all.set(name, { title: name, place })
  }
  return [...all.values()].slice(0, EXAMPLES)
}

/** The title says best what a part is about, when it has some words. Otherwise its first sentence. */
function questionIn({ values }: IndexHit, { title }: IndexFields, text: string): string {
  const name = title === undefined ? '' : textIn(values, title)
  const first = text.split(/(?<=[.!?。])\s|\n/).find((one) => one.trim().split(/\s+/).length >= 3) ?? text
  return (name.split(/\s+/).length >= 2 ? name : first).slice(0, LETTERS_ASKED).toWellFormed()
}

/** Whether the model makes the same vectors as the one that filled the index: then each part is among the nearest ones to its own text. */
async function compared({ models, questions }: TryParts, areaId: string, index: Omit<OutsideIndex, 'fields'>, place: IndexPlace, texts: ReadonlyArray<{ id: string; text: string }>, around: { timeoutMs: number; signal?: AbortSignal }): Promise<TriedModel> {
  const model: VectorModel | null = index.model === null ? (models.of(areaId)?.model ?? null) : models.by(areaId, index.model as JsonObject)
  const none = { name: model?.name ?? null, size: null, problem: null, tried: 0, found: 0, fits: null }
  if (!model) return { ...none, problem: 'no_model' }
  if (texts.length === 0) return none
  const vectors: Array<{ id: string; text: string; vector: Float32Array }> = []
  let problem: NoVector | null = null
  for (let at = 0; at < texts.length && (at === 0 || vectors.length > 0); at += AT_ONCE) {
    await Promise.all(texts.slice(at, at + AT_ONCE).map(async (one) => {
      const got = await questions.of({ areaId }, model, one.text.slice(0, LETTERS_COMPARED).toWellFormed(), around.signal)
      if ('vector' in got) vectors.push({ ...one, vector: got.vector })
      else problem ??= got.without
    }))
  }
  const size = vectors[0]?.vector.length ?? null
  if (size === null) return { ...none, problem }
  const kept = place.look.fields.find(({ name }) => name === place.fields.vector)?.size ?? null
  if (kept !== null && kept !== size) return { ...none, size, fits: false }
  // in an index with a few parts, everything is near
  const most = (place.look.parts ?? Infinity) < 30 ? 1 : 3
  let found = 0
  for (let at = 0; at < vectors.length; at += AT_ONCE) {
    await Promise.all(vectors.slice(at, at + AT_ONCE).map(async ({ id, text, vector }) => {
      const near = await index.run(around, (store, line, signal) => store.byMeaning(line, place, { vector, most, filter: null, signal }))
      if (near.some((hit) => hit.id === id || textIn(hit.values, place.fields.text) === text)) found++
    }))
  }
  const tried = vectors.length
  return { name: model.name, size, problem: null, tried, found, fits: (place.look.parts ?? tried) < 2 || tried < 2 ? null : found >= tried * FITS_FROM }
}

/** Groups of another sign-in service, or their numbers in place of their names: then nobody would find anything, and nothing else would say why. */
async function strangers(readers: Pick<AboutReaders, 'known'>, areaId: string, kind: RightsIn, everybody: string | null, samples: readonly IndexHit[], field: string): Promise<{ read: number; known: number }> {
  const read = [...new Set(samples.flatMap(({ values }) => valuesOf(values[field]) ?? []))].filter((one) => one !== everybody).slice(0, 200)
  return { read: read.length, known: read.length === 0 ? 0 : await readers.known(areaId, kind, read) }
}

export type NotUsable = 'no_text' | 'fields' | 'other_model' | 'finds_nothing' | 'nothing_to_compare'
/** Why an index is not kept like this, in a whole sentence. Null: it can be. */
export function whyNotUsable({ matched: all, model, can, questions, read }: TriedIndex, title: string): { code: NotUsable; message: string } | null {
  const text = all.find(({ ours }) => ours === 'text')!
  if (text.field === null) return { code: 'no_text', message: 'Say which field of the index holds the text. Nothing in it looks like one.' }
  const wrong = all.find(({ isUsable }) => !isUsable)
  if (wrong) return { code: 'fields', message: wordsFor(wrong, model) }
  if (model?.fits === false) {
    return { code: 'other_model', message: `The model "${model.name}" did not make the vectors of this index: of ${model.tried} parts, only ${model.found} are near their own text. Name the model that made them, or leave the field of the vector out, and only words are compared.` }
  }
  if (can.question) {
    return read > 0 && questions.asked > 0 && questions.found === 0 ? { code: 'finds_nothing', message: `A search for what stands in the index itself found nothing in it.` } : null
  }
  if (can.words === null && all.find(({ ours }) => ours === 'vector')!.field === null) return { code: 'nothing_to_compare', message: `${title} does not look for words in this index, and no field with vectors is named. So nothing could be found in it.` }
  if (can.words === null && (model?.problem ?? null) !== null) return { code: 'nothing_to_compare', message: `${title} does not look for words in this index, and there is no model that makes the vector of a question. So nothing could be found in it.` }
  if (read > 0 && questions.asked > 0 && questions.found === 0) return { code: 'finds_nothing', message: `A search for what stands in the index itself found nothing in it.` }
  return null
}

function wordsFor({ field, problem, size, kind }: MatchedField, model: TriedModel | null): string {
  switch (problem) {
    case 'not_there':
      return `The index has no field "${field}".`
    case 'other_size':
      return `The vectors in the field "${field}" have ${size} numbers, and those of the model "${model?.name}" have ${model?.size}. Name the model that made them, or leave the field out, and only words are compared.`
    case 'not_found_by':
      return `The index does not find parts by the field "${field}", so it cannot hold back what somebody may not see. Whoever looks after the index can change it.`
    case 'hidden':
      return `The index does not give back what stands in the field "${field}".`
    default:
      return `The field "${field}" holds something else (${kind}).`
  }
}
