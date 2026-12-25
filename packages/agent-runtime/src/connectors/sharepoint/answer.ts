/** From the documents that were read to the answer of a call: the parts that fit the question, each with what is needed to name it later. */
import type { DataSchema } from '@nexgile/agent-spec/schema'
import { chooseParts } from '../../documents/index.ts'
import type { Json } from '../../contracts/index.ts'
import type { Document } from './read.ts'

export interface Found {
  output: Json
  more: boolean
  /** An agent takes them for our own words, so no title of a document stands here: anybody can give a file any name. */
  notes: string[]
}

type ReadDocument = Extract<Document, { parts: unknown }>
interface Entry {
  of: Document
  alsoAt: string[]
  place: string
  text: string
  isRead: boolean
}

/** `documents` in the order of the search. `most`: the most parts in the answer. */
export function answerOf(question: string, documents: readonly Document[], most: number, schema: DataSchema | null): Found {
  const copies = new Map<string, ReadDocument & { alsoAt: string[] }>()
  for (const document of documents) {
    if (!('parts' in document)) continue
    const text = JSON.stringify(document.parts)
    const first = copies.get(text)
    // the same file in two sites is one source, and not two that agree
    if (first) first.alsoAt.push(document.address)
    else copies.set(text, { ...document, alsoAt: [] })
  }
  const unread = documents.flatMap((document) => ('unread' in document ? [document] : []))
  const read = [...copies.values()]
  // an agent has to see that something was not read, and it still needs the texts
  const shown = read.length === 0 ? unread.slice(0, most) : unread.slice(0, most === 1 ? 0 : Math.max(1, Math.floor(most / 3)))
  const { chosen, more } = chooseParts(question, read.map((document) => ({ of: document, parts: document.parts })), most - shown.length)

  const told = new Set<Document>()
  const entries: Entry[] = chosen.map(({ of, place, text }) => {
    const isFirst = !told.has(of)
    told.add(of)
    // what is missing in a document has to be read together with its text
    const notes = isFirst ? of.notes.map((note) => `[Note: ${note}]\n`).join('') : ''
    return { of, alsoAt: of.alsoAt, place, text: notes + text, isRead: true }
  })
  const left = unread.slice(shown.length)
  entries.push(...shown.map((of, i): Entry => {
    // the last one names those for which there is no room
    const others = i === shown.length - 1 && left.length > 0 ? ` The same holds for: ${left.map(({ title, address, unread }) => `"${title}" (${address}): ${unread}`).join(' ')}` : ''
    return { of, alsoAt: [], place: '', text: `This document was found, and its text could not be read. ${of.unread} Do not guess what it says: name it, so that a person can open it.${others}`, isRead: false }
  }))

  return {
    output: entries.map(wantsText(schema) ? textOf : fieldsOf),
    more: more || left.length > 0,
    notes: [
      ...(unread.length > 0 ? [`${unread.length === 1 ? 'One document was' : `${unread.length} documents were`} found whose text could not be read.`] : []),
      ...(left.length > 0 && shown.length === 0 ? ['The answer does not name them, because it has room for one part only.'] : []),
    ],
  }
}

/** Whether the package takes the parts as a list of texts. */
const wantsText = (schema: DataSchema | null): boolean => schema?.type === 'array' && schema.items.type === 'string'

function fieldsOf({ of: { title, address, version, changedAt }, alsoAt, place, text, isRead }: Entry): Json {
  return { title, address, version, changed_at: changedAt, place, text, is_read: isRead, also_at: alsoAt }
}

function textOf({ of: { title, address, version, changedAt }, alsoAt, place, text }: Entry): string {
  const facts = [address, `version ${version}`, ...(changedAt === null ? [] : [`changed ${changedAt}`]), ...alsoAt.map((other) => `the same text is at ${other}`)]
  return `${title}${place === '' ? '' : `, ${place}`}\n${facts.join(', ')}\n\n${text}`
}
