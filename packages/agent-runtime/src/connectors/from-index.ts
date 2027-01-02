/** From what the index of the search has found to the answer of a call: for the documents of a package, and for those of a knowledge base. */
import type { SearchWay } from '@nexgile/agent-spec/schema'
import type { FoundPart, SearchAnswer, WithoutMeaning } from '../search/index.ts'
import { type FoundDocumentRow, readParts, type Store } from '../store/index.ts'
import type { AboutPart } from '../document-records/in-search.ts'
import { answerWith, type Found, isHeldOn, type ReadDocument } from './found-documents.ts'

/** What an answer names of a document, as it lies beside its parts in the index. */
export type AboutRow = Pick<ReadDocument, 'page' | 'base' | 'address' | 'addressAt' | 'version' | 'changedAt' | 'notes' | 'opening'>

const TRY_OTHER_WORDS = 'Search once more with other words for the same thing, and once with the words translated (try English), because the documents can be in another language than the question. When that finds nothing either, say that you do not know.'

const WHY_ONLY_WORDS: Record<Exclude<WithoutMeaning, 'only_codes'>, string> = {
  no_model: 'no model is set up for that',
  not_ready: 'the documents are still being read for that',
  away: 'the model that does it did not answer',
  stopped: 'somebody has stopped the model that does it',
  late: 'the model that does it did not answer in time',
  kept: 'the rules of this area keep this question from the model that does it',
  no_vector: 'the model that does it gave nothing for this question',
  no_vectors: 'the index has no vectors that fit the model of this area',
  too_slow: 'the database did not compare so many parts in its time',
}
/**
 * For a read that asks for the meaning, and got the words alone. Null: it got what it asked for. A number of a part means nothing but itself, so
 * nothing is missing there. Without an answer, the index has nothing of this release yet, or the search by meaning is not switched on here.
 */
export function whyOnlyWords(answer: SearchAnswer | null): string | null {
  if (answer && (answer.without === null || answer.without === 'only_codes')) return null
  return `Only words were compared this time, not meanings, because ${answer?.without ? WHY_ONLY_WORDS[answer.without as keyof typeof WHY_ONLY_WORDS] : 'these documents are not read for that here'}.`
}

/** What whoever reads the answer has to know. `nothing`: that nothing was found, and where. */
export function notesOf(nothing: string, by: SearchWay, answer: SearchAnswer | null, found: Found): string[] {
  const why = by === 'words' ? null : whyOnlyWords(answer)
  if (found.shown.size > 0) return why === null ? found.notes : [...found.notes, `${why} What says the same in other words can be missing.`]
  if (by === 'words') return [`${nothing} The search compares words, not meanings. ${TRY_OTHER_WORDS}`]
  return [why === null ? `${nothing} Neither its words nor what it means are in there. Ask once more in a whole sentence and in other words. When that finds nothing either, say that you do not know.` : `${nothing} ${why} ${TRY_OTHER_WORDS}`]
}

/** How each of these documents begins: there many say from when they hold, and the part that was found stands further below. By the number of its row. */
export async function openingsOf(store: Store, areaId: string, parts: ReadonlyArray<Pick<FoundPart, 'of' | 'alsoIn'>>): Promise<ReadonlyMap<string, string>> {
  const ids = [...new Set(parts.flatMap(({ of, alsoIn }) => [of.id, ...alsoIn.map(({ id }) => id)]))]
  if (ids.length === 0) return new Map()
  const first = await store.inArea(areaId, (tx) => readParts(tx, ids.map((document) => ({ document, number: 1 }))), 'search.openings')
  return new Map(first.map(({ document, text }) => [document, text]))
}

/** So many parts are looked at when some of them are left out because of their day. */
export const LOOKED_AT_FOR_A_DAY = 50
/** So many documents that were left out because of their day are named. */
export const MOST_LEFT = 20
/**
 * For a search for one day: what remains without the documents that say that they do not hold on it, and these. A copy of a text in a document that holds stays there.
 * `openings`: how each of them begins.
 */
export function heldParts<Part extends Pick<FoundPart, 'of' | 'alsoIn' | 'text'>>(parts: readonly Part[], day: string, openings: ReadonlyMap<string, string>): { parts: Part[]; left: FoundDocumentRow[] } {
  const rows = new Map<string, { row: FoundDocumentRow; texts: string[] }>()
  for (const { of, alsoIn, text } of parts) {
    for (const row of [of, ...alsoIn]) {
      const one = rows.get(row.id)
      if (one) one.texts.push(text)
      else rows.set(row.id, { row, texts: [text] })
    }
  }
  const held = new Set([...rows].flatMap(([id, { row, texts }]) => (isHeldOn({ page: id, title: row.title, address: '', version: '', changedAt: null, parts: [], notes: [], opening: openings.get(id) ?? '', ...(row.fields && { fields: row.fields }) }, day, texts) ? [id] : [])))
  return {
    parts: parts.flatMap((part): Part[] => {
      const [of, ...alsoIn] = [part.of, ...part.alsoIn].filter(({ id }) => held.has(id))
      return of ? [{ ...part, of, alsoIn, ...('document' in part && { document: of.id }) }] : []
    }),
    left: [...rows].flatMap(([id, { row }]) => (held.has(id) ? [] : [row])),
  }
}

/** The best part first. `aboutOf`: what the answer says of a document, when that does not lie beside its parts as it is. */
export function fromIndex<Part extends Pick<FoundPart, 'of' | 'alsoIn' | 'place' | 'text'>>(parts: readonly Part[], more: boolean, schema: Parameters<typeof answerWith>[2], aboutOf = ({ about }: FoundDocumentRow): AboutRow => about as unknown as AboutRow, names?: (part: Part) => AboutPart): Found {
  const known = new Map<string, ReadDocument>()
  const documentOf = (row: FoundDocumentRow): ReadDocument => {
    let one = known.get(row.id)
    if (!one) known.set(row.id, (one = { ...aboutOf(row), title: row.title, parts: [], ...(row.fields && { fields: row.fields }) }))
    return one
  }
  return answerWith(parts.map((part) => ({ of: documentOf(part.of), alsoIn: part.alsoIn.map(documentOf), place: part.place, text: part.text, ...(names && { about: names(part) }) })), more, schema)
}
