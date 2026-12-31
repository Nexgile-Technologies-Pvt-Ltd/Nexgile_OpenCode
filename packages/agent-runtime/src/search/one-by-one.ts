/**
 * The nearest vectors without pgvector: this program reads the vectors of a shelf once, keeps them, and compares the question with each of them. It
 * is exact, and good for up to 50,000 parts (docs/agents/search.md). A document never changes, so what is kept is never old.
 */
import { Turns } from '../clock/index.ts'
import { documentsWithVectors, type AreaTx, type FieldsWhere, nearestFirst, type NearPart, type NewerToo, type PartKey, type Reader, readVectors } from '../store/index.ts'

/** All that is kept, over all areas: 50,000 vectors of 1,536 numbers. The shelf that was asked for the longest time ago goes first. */
const MOST_KEPT_BYTES = 320_000_000
const READ_AT_ONCE = 1_000

interface KeptDocument {
  numbers: Int32Array
  /** One vector behind the other. */
  all: Float32Array
}
interface KeptShelf {
  documents: Map<string, KeptDocument>
  bytes: number
}

/** Of two that are equally near, the same one always comes first, as with pgvector: PostgreSQL names the documents in one order now and in another one later. */
const isNearer = (a: NearPart, b: NearPart): boolean => a.likeness > b.likeness || (a.likeness === b.likeness && (a.document < b.document || (a.document === b.document && a.number < b.number)))

function keepNearest(best: NearPart[], part: NearPart, most: number): void {
  if (best.length === most && (most === 0 || !isNearer(part, best.at(-1)!))) return
  best.splice(best.findLastIndex((one) => !isNearer(part, one)) + 1, 0, part)
  if (best.length > most) best.pop()
}

export class OneByOne {
  private readonly shelves = new Map<string, KeptShelf>()

  /** `vector` and the kept ones have the length 1, so the product is their likeness. */
  async nearest(tx: AreaTx, { shelf, edition, model, vector, most, reader = null, where = [], newer = null, signal }: { shelf: string; edition: number; model: string; vector: Float32Array; most: number; reader?: Reader; where?: FieldsWhere; newer?: NewerToo | null; signal?: AbortSignal }): Promise<NearPart[]> {
    // all of the edition is kept, whoever asks: what this one may read is another part of it than for the next one
    const wanted = await documentsWithVectors(tx, { shelf, edition, model, reader, where, newer: newer?.where ?? null })
    const kept = await this.keep(tx, `${tx.area}/${shelf}/${model}`, wanted.map(({ id }) => id), model)
    const turns = new Turns(signal)
    const [best, ofNewer]: [NearPart[], NearPart[]] = [[], []]
    for (const { id, mayRead, isNewer } of wanted) {
      const document = kept.get(id)
      if (!document || !mayRead) continue
      const { numbers, all } = document
      const length = numbers.length === 0 ? 0 : all.length / numbers.length
      const shared = Math.min(length, vector.length)
      for (let i = 0; i < numbers.length; i++) {
        let likeness = 0
        for (let at = 0, from = i * length; at < shared; at++) likeness += vector[at]! * all[from + at]!
        const part = { document: id, number: numbers[i]!, likeness }
        keepNearest(best, part, most)
        if (newer && isNewer) keepNearest(ofNewer, part, newer.most)
      }
      if (turns.isOver) await turns.rest()
    }
    const isThere = new Set(best)
    return [...best, ...ofNewer.filter((one) => !isThere.has(one))].sort(nearestFirst)
  }

  private async keep(tx: AreaTx, name: string, wanted: readonly string[], model: string): Promise<ReadonlyMap<string, KeptDocument>> {
    const shelf = this.shelves.get(name) ?? { documents: new Map<string, KeptDocument>(), bytes: 0 }
    // the one that was asked last stands last
    this.shelves.delete(name)
    this.shelves.set(name, shelf)
    const missing = wanted.filter((id) => !shelf.documents.has(id))
    const read = await vectorsOf(tx, missing, model)
    // what stands in no edition that anybody asks for is not kept beside what does
    const isWanted = new Set(wanted)
    if (missing.length > 0) for (const id of shelf.documents.keys()) if (!isWanted.has(id)) shelf.documents.delete(id)
    for (const [id, document] of read) shelf.documents.set(id, document)
    shelf.bytes = [...shelf.documents.values()].reduce((sum, { all, numbers }) => sum + all.byteLength + numbers.byteLength, 0)
    // this one may be larger than all that may be kept: it answers, and is read again for the next question
    const documents = shelf.documents
    let bytes = [...this.shelves.values()].reduce((sum, one) => sum + one.bytes, 0)
    for (const [other, { bytes: its }] of this.shelves) {
      if (bytes <= MOST_KEPT_BYTES) break
      this.shelves.delete(other)
      bytes -= its
    }
    return documents
  }
}

async function vectorsOf(tx: AreaTx, documents: readonly string[], model: string): Promise<Map<string, KeptDocument>> {
  const found = new Map<string, Array<{ number: number; embedding: Float32Array }>>()
  // PostgreSQL looks for each of the documents again with every page, so it hears of a few of them at a time
  for (let from = 0; from < documents.length; from += READ_AT_ONCE) {
    const some = documents.slice(from, from + READ_AT_ONCE)
    let after: PartKey | null = null
    for (;;) {
      const rows: Array<PartKey & { embedding: Float32Array }> = await readVectors(tx, some, model, after, READ_AT_ONCE)
      for (const { document, number, embedding } of rows) {
        const its = found.get(document)
        if (its) its.push({ number, embedding })
        else found.set(document, [{ number, embedding }])
      }
      if (rows.length < READ_AT_ONCE) break
      after = rows.at(-1)!
    }
  }
  return new Map(
    [...found].map(([id, rows]) => {
      const length = rows[0]!.embedding.length
      const all = new Float32Array(rows.length * length)
      for (const [i, { embedding }] of rows.entries()) all.set(embedding, i * length)
      return [id, { numbers: Int32Array.from(rows, ({ number }) => number), all }]
    }),
  )
}
