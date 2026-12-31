/** Puts documents on a shelf: each is cut into its parts, and the words of each part go into the index. */
import { createHash } from 'node:crypto'
import { classInDocument, highestClass, type InformationClass } from '@nexgile/agent-spec/classes'
import { comparableFields, type DocumentFields } from '@nexgile/agent-spec/documents'
import type { Clock, JsonObject } from '../contracts/index.ts'
import type { Part } from '../documents/index.ts'
import { addSearchDocument, type AreaTx, deleteShelf, type NewSearchPart, type ShelfKind, type Store, takeShelf } from '../store/index.ts'
import { Turns } from '../clock/index.ts'
import { indexedPart } from './words.ts'

/** A document as it is searched. */
export interface ShelvedDocument {
  /** It stays the same with a new text. */
  name: string
  title: string
  /** What an answer says beside the text. */
  about: JsonObject
  parts: readonly Part[]
  /** What its package says. */
  class?: InformationClass | null
}

export interface HowItComes {
  fromEdition?: number | null
  turns?: Turns
  /** What is known about it beside its text, as somebody wrote it. */
  fields?: DocumentFields
  /** How it was cut (`cutName`). Left out: into the usual parts. */
  cut?: string
  isLast?: boolean
  /** The class of the file from which it comes. What stands in the document itself can say a higher one. */
  class?: InformationClass | null
}

/** Two documents with the same one have the same parts: they are one source under two names. */
export const digestOf = ({ parts }: Pick<ShelvedDocument, 'parts'>): string => createHash('sha256').update(JSON.stringify(parts.map(({ place, text }) => [place, text]))).digest('hex')

export async function putDocument(tx: AreaTx, shelf: string, document: ShelvedDocument, at: Date, { fromEdition, turns = new Turns(), fields = {}, cut, isLast = false, class: given }: HowItComes = {}): Promise<string> {
  const id = Bun.randomUUIDv7()
  const parts: NewSearchPart[] = []
  for (const part of document.parts) {
    parts.push(indexedPart(document.title, part))
    if (turns.isOver) await turns.rest()
  }
  await addSearchDocument(tx, shelf, { id, class: highestClass([given, document.class, classInDocument({ ...document.about, ...fields }, document.parts.map(({ text }) => text))]), name: document.name, title: document.title, digest: digestOf(document), about: document.about, parts, fields: comparableFields(fields), isLast, ...(cut !== undefined && { cut }), ...(fromEdition !== undefined && { fromEdition }) }, at)
  return id
}

export class Shelves {
  constructor(private readonly parts: { store: Store; clock: Clock }) {}

  /**
   * A shelf whose documents never change, such as those of a release. All of them are there at once, or none: nobody searches in a half shelf.
   * Null: it was there already, or somebody else has just made it.
   */
  async fill(areaId: string, kind: ShelfKind, owner: string, documents: Iterable<ShelvedDocument>, signal?: AbortSignal): Promise<string | null> {
    const { store, clock } = this.parts
    return store.inArea(areaId, async (tx) => {
      const at = clock.now()
      const shelf = (await takeShelf(tx, kind, owner, { id: Bun.randomUUIDv7(), at }))!
      if (!shelf.isNew) return null
      const turns = new Turns(signal)
      for (const document of documents) await putDocument(tx, shelf.id, document, at, { turns })
      return shelf.id
    }, 'search.fill')
  }

  /** With everything on it, the vectors too. */
  async remove(areaId: string, shelf: string): Promise<boolean> {
    return this.parts.store.inArea(areaId, (tx) => deleteShelf(tx, shelf), 'search.remove')
  }
}
