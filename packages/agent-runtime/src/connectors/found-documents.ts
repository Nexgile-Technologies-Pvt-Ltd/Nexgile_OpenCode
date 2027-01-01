/** From the documents that were read to the answer of a call: the parts that fit the question, each with what is needed to name it later. */
import type { DataSchema } from '@nexgile/agent-spec/schema'
import type { DocumentPart, FoundDocument, Json, LeftOut } from '../contracts/index.ts'
import { type AboutPart, lineOfAbout, rowsOfAbout } from '../document-records/in-search.ts'
import { chooseParts, type Part } from '../documents/index.ts'

/** What a decision has to be able to name later. */
export interface About {
  /** `FoundDocument.page`: its own number in its system, which it keeps with another name, another place and a new version. */
  page: string
  title: string
  /** Where a person opens it. */
  address: string
  /** As its system counts, such as "3.0", or "unknown". */
  version: string
  changedAt: string | null
  /** Where a person reads one of its parts in the original, when that has an address of its own. */
  addressAt?(place: string): string
  /** The title of its knowledge base, where several are searched as one. */
  base?: string
  /** This person sees a draft, and its system does not say which version everybody sees. */
  isDraft?: true
}
/** With `withText: false`, `parts` is empty. */
export type Document = About & ({ parts: Part[]; notes: string[] } | { /** Why there is no text of it, as a sentence. */ unread: string })

/** `found`: the answer in which its texts stand. */
export function foundOf(document: Document, why: LeftOut | null, parts: FoundDocument['parts'] = [], found?: Pick<Found, 'places'>): FoundDocument {
  const { page, title, address, version, changedAt } = document
  const places = found?.places.get(document) ?? []
  return { page, title, address, version, changedAt, why, parts, ...(places.length > 0 && { places }) }
}

export interface Found {
  output: Json
  /** Those of which a text stands in the output. */
  shown: ReadonlySet<Document>
  /** Where these texts stand in each of them, the best one first. A copy of a document has the same places. */
  places: ReadonlyMap<Document, readonly string[]>
  more: boolean
  /** An agent takes them for our own words, so no title of a document stands here: anybody can give a file any name. */
  notes: string[]
}

export type ReadDocument = Extract<Document, { parts: unknown }>
interface Entry {
  of: Document
  alsoAt: string[]
  place: string
  text: string
  isRead: boolean
  /** The records of the business map that it names, for whoever may see them. Not there: nobody asked for any. */
  about?: AboutPart
}

/** For a decision, each document gives this many parts, whatever the others say about the question. */
const PARTS_FOR_A_DECISION = 6
export async function bestParts(question: string, { title, parts }: ReadDocument, signal: AbortSignal): Promise<DocumentPart[]> {
  const { chosen } = await chooseParts(question, [{ of: { title }, parts }], PARTS_FOR_A_DECISION, { signal })
  return chosen.map(({ place, text }) => ({ place, text }))
}

/**
 * `documents` in the order of the search. `most`: the most parts in the answer. `isForDecision`: each document gets a part before one gets a
 * second one, so that none hides another that says something else.
 */
export async function answerOf(question: string, documents: readonly Document[], most: number, schema: DataSchema | null, { isForDecision = false, weighs, about, signal }: { isForDecision?: boolean; /** What stands beside each part about the records that it names. */ about?: AboutPart; /** How much each document counts, from 0 to 1. */ weighs?: (document: Document) => number; signal: AbortSignal }): Promise<Found> {
  const read: Array<ReadDocument & { alsoAt: string[] }> = []
  for (const document of documents) {
    if (!('parts' in document)) continue
    // the same file in two sites is one source, and not two that agree
    const first = read.find(({ parts }) => isSameText(parts, document.parts))
    if (first) first.alsoAt.push(document.address)
    else read.push({ ...document, alsoAt: [] })
  }
  const unread = documents.flatMap((document) => ('unread' in document ? [document] : []))
  // an agent has to see that something was not read, and it still needs the texts
  const shown = read.length === 0 ? unread.slice(0, most) : unread.slice(0, most === 1 ? 0 : Math.max(1, Math.floor(most / 3)))
  const room = most - shown.length
  const { chosen, more } = await chooseParts(question, read.map((document) => ({ of: document, parts: document.parts })), room, { isFromEach: isForDecision, ...(weighs && { weighs }), signal })

  const entries = entriesOf(chosen.map(({ of, place, text }) => ({ of, alsoAt: of.alsoAt, place, text, ...(about && { about }) })))
  const left = unread.slice(shown.length)
  entries.push(...shown.map((of, i): Entry => {
    // the last one names those for which there is no room
    const others = i === shown.length - 1 && left.length > 0 ? ` The same holds for: ${left.map(({ title, address, unread }) => `"${title}" (${address}): ${unread}`).join(' ')}` : ''
    return { of, alsoAt: [], place: '', text: `This document was found, and its text could not be read. ${of.unread} Do not guess what it says: name it, so that a person can open it.${others}`, isRead: false, ...(about && { about }) }
  }))

  return {
    output: writtenAs(schema, entries),
    // the copy of a document stands in "also_at"
    shown: new Set(documents.filter((one) => entries.some(({ of, alsoAt }) => of.address === one.address || alsoAt.includes(one.address)))),
    places: new Map(documents.map((one) => [one, placesIn(entries.filter(({ of, alsoAt }) => of.address === one.address || alsoAt.includes(one.address)))])),
    more: more || left.length > 0,
    notes: [
      ...(unread.length > 0 ? [`${unread.length === 1 ? 'One document was' : `${unread.length} documents were`} found whose text could not be read.`] : []),
      ...(left.length > 0 && shown.length === 0 ? ['The answer does not name them, because it has room for one part only.'] : []),
    ],
  }
}

/** The answer out of parts that an index has chosen, the best one first. Each document is one and the same object in all of them. `alsoIn`: others with the same text. */
export function answerWith(chosen: ReadonlyArray<{ of: ReadDocument; alsoIn: readonly ReadDocument[]; place: string; text: string; about?: AboutPart }>, more: boolean, schema: DataSchema | null): Found {
  const entries = entriesOf(chosen.map(({ of, alsoIn, place, text, about }) => ({ of, alsoAt: alsoIn.map(({ address }) => address), place, text, ...(about && { about }) })))
  const shown = new Set(chosen.flatMap(({ of, alsoIn }) => [of, ...alsoIn]))
  return { output: writtenAs(schema, entries), shown, places: new Map([...shown].map((one) => [one, placesIn(chosen.filter(({ of, alsoIn }) => of === one || alsoIn.includes(one as ReadDocument)))])), more, notes: [] }
}

/** What is missing in a document has to be read together with its text, and once is enough. */
function entriesOf(chosen: ReadonlyArray<{ of: ReadDocument; alsoAt: string[]; place: string; text: string; about?: AboutPart }>): Entry[] {
  const told = new Set<ReadDocument>()
  return chosen.map(({ of, alsoAt, place, text, about }) => {
    const notes = told.has(of) ? '' : of.notes.map((note) => `[Note: ${note}]\n`).join('')
    told.add(of)
    return { of, alsoAt, place, text: notes + text, isRead: true, ...(about && { about }) }
  })
}

const placesIn = (texts: ReadonlyArray<{ place: string }>): string[] => [...new Set(texts.flatMap(({ place }) => (place === '' ? [] : [place])))]

const writtenAs = (schema: DataSchema | null, entries: readonly Entry[]): Json => entries.map(wantsText(schema) ? textOf : wantsAbout(schema) ? fieldsOf : (entry) => fieldsOf(besideText(entry)))

/** Two texts can have millions of signs, so nothing is made of them only to compare them. */
const isSameText = (a: readonly Part[], b: readonly Part[]): boolean => a.length === b.length && a.every(({ place, text }, i) => text === b[i]!.text && place === b[i]!.place)

/** Whether the package takes the parts as a list of texts. */
const wantsText = (schema: DataSchema | null): boolean => schema?.type === 'array' && schema.items.type === 'string'

/** Whether the package has a field for the records that a part names. */
const wantsAbout = (schema: DataSchema | null): boolean => schema?.type !== 'array' || schema.items.type !== 'object' || Object.hasOwn(schema.items.properties, 'about')
/** Without one they stand in front of the text, so that whoever reads it hears of them. */
function besideText({ about, ...entry }: Entry): Entry {
  const line = about ? lineOfAbout(about) : null
  return line === null ? entry : { ...entry, text: `[This is ${line}.]\n${entry.text}` }
}

const addressIn = (of: Document, place: string): string => of.addressAt?.(place) ?? of.address

function fieldsOf({ of, alsoAt, place, text, isRead, about }: Entry): Json {
  const { base, title, version, changedAt } = of
  return { ...(base !== undefined && { base }), title, address: addressIn(of, place), version, changed_at: changedAt, place, text, is_read: isRead, also_at: alsoAt, ...(about && { about: rowsOfAbout(about) }) }
}

function textOf({ of, alsoAt, place, text, about }: Entry): string {
  const { base, title, version, changedAt } = of
  const facts = [...(base === undefined ? [] : [`in "${base}"`]), addressIn(of, place), `version ${version}`, ...(changedAt === null ? [] : [`changed ${changedAt}`]), ...alsoAt.map((other) => `the same text is at ${other}`), ...(about ? [lineOfAbout(about) ?? []].flat() : [])]
  return `${title}${place === '' ? '' : `, ${place}`}\n${facts.join(', ')}\n\n${text}`
}
