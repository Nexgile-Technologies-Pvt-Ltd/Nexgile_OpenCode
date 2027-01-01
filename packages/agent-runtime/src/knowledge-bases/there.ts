/**
 * Some documents of a base come from another system with the rights that they have there (KBS-8, docs/agents/document-systems.md). What a base needs to know about these rights stands here;
 * who asks the system is `knowledge-sources/fresh.ts`. Whoever may not read such a document there does not see here that it exists, also when they look after the base.
 */
import { againByAge, type FoundPart, type SearchAnswer, standsFor } from '../search/index.ts'
import type { AreaTx, BaseRow } from '../store/index.ts'

export interface LookedAt {
  /** Documents of which nobody can say now who may read them. */
  closed: ReadonlySet<string>
  /** Documents that the system does not have any more. Their texts are for nobody. */
  gone: ReadonlySet<string>
  /** The titles of the sources that could not be asked. */
  sources: string[]
  /** Somebody was asked, and has answered: what was found by the rights of before can be another one now. */
  isNew: boolean
}
export interface LookOptions {
  /** So many documents, at the most. The next question asks for the others. */
  most?: number
  withinMs?: number
  signal?: AbortSignal | undefined
}

export interface RightsThere {
  /** What somebody is for the documents of this base: here, and in the systems from which some of them come. `reader`: as `readerOf` says it. */
  namesOf(tx: AreaTx, base: Pick<BaseRow, 'id'>, reader: readonly string[]): Promise<readonly string[]>
  /** Asks once more who may read these documents there, when that is too long ago. */
  look(areaId: string, base: string, names: readonly string[], options?: LookOptions): Promise<LookedAt>
}

const NOTHING: LookedAt = { closed: new Set(), gone: new Set(), sources: [], isNew: false }
/** No document of any base comes from another system. */
export const ONLY_HERE: RightsThere = { namesOf: async (_tx, _base, reader) => reader, look: async () => NOTHING }

/** A person waits for a list a little longer than for an answer. */
export const A_LIST: LookOptions = { most: 200, withinMs: 5_000 }
const TIMES = 3

/**
 * Reads something that names documents, and reads it once more when the system was asked meanwhile: somebody can have lost their right, or have got one. What nobody can say now is in
 * `closed`, and whoever asks leaves it out.
 */
export async function readAsThere<T>(there: RightsThere, areaId: string, base: string, read: () => Promise<T>, namesIn: (found: T) => readonly string[], options: LookOptions = A_LIST): Promise<Omit<LookedAt, 'isNew'> & { found: T }> {
  const until = performance.now() + (options.withinMs ?? 0)
  for (let times = TIMES; ; times--) {
    const found = await read()
    const { isNew, ...looked } = await there.look(areaId, base, namesIn(found), { ...options, withinMs: times > 1 ? until - performance.now() : 0 })
    if (!isNew) return { found, ...looked }
  }
}

/** The names of all documents that an answer of the search names. */
export const documentsIn = ({ parts, under, alike, begins = [] }: SearchAnswer): string[] => [...new Set([...parts, ...under, ...alike, ...begins].flatMap(({ of, alsoIn }) => [of.name, ...alsoIn.map(({ name }) => name)]))]

/** Without these documents. Another one with the same parts can stand for one of them. */
export function withoutDocuments(answer: SearchAnswer, closed: ReadonlySet<string>): SearchAnswer {
  if (closed.size === 0) return answer
  const open = (parts: readonly FoundPart[]): FoundPart[] => parts.flatMap((part) => {
    const [of, ...alsoIn] = [part.of, ...part.alsoIn].filter(({ name }) => !closed.has(name))
    return of ? [{ ...standsFor(part, of), alsoIn }] : []
  })
  const [parts, under, alike] = [againByAge(open(answer.parts)), open(answer.under), open(answer.alike)]
  const counts = { words: 0, meaning: 0, both: 0 }
  for (const { by } of parts) counts[by]++
  return { ...answer, parts, under, alike, ...(answer.begins && { begins: open(answer.begins) }), counts, underCount: answer.underCount - (answer.under.length - under.length) }
}
