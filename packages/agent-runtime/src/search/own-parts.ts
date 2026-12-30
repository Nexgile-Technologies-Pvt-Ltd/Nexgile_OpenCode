/** An index of our own that a store keeps part by part (KBS-7): a vector for each part, with the versions in which it is found and who may read it beside it. */
import { createHash } from 'node:crypto'
import { pause } from '../clock/index.ts'
import { type PartKey, readVectors, type ToRemove, type ToWrite } from '../store/index.ts'
import { longAs, readerDigest } from './own-index.ts'
import { type OwnAt, type OwnTools, type OwnWay, REQUEST_MS } from './own-way.ts'
import { EVERYBODY, type OwnPart } from './stores/index.ts'

/** A new index can take a while in the cloud of a vendor. */
const MADE_WITHIN_MS = 45_000
/** Numbers of vectors in one request, about 1.2 MB as text. */
const NUMBERS_AT_ONCE = 120_000
const REMOVED_AT_ONCE = 200
/** Parts that are read from our database at once. */
export const READ_AT_ONCE = 500

export class OwnParts implements OwnWay {
  constructor(private readonly tools: OwnTools) {}

  async make({ place, row }: OwnAt, signal: AbortSignal): Promise<null> {
    // nobody but this Runtime can have made one with this name, so one that is there already is the one that was begun before a stop
    await place.run({ timeoutMs: MADE_WITHIN_MS, signal, mayWrite: true }, (own, line, ends) => own.make(line, row.name, row.size, ends, true, row.texts))
    return null
  }

  async drop({ place, row }: OwnAt, signal: AbortSignal): Promise<void> {
    await place.run({ timeoutMs: REQUEST_MS, signal, mayWrite: true }, (own, line, ends) => own.drop(line, row.name, ends))
  }

  async remove(at: OwnAt, gone: readonly ToRemove[], signal: AbortSignal): Promise<boolean> {
    const ids = gone.flatMap(({ document, numbers }) => numbers.map((number) => partId(at.row.id, document, number)))
    for (let from = 0; from < ids.length; from += REMOVED_AT_ONCE) {
      if (!(await this.tools.mayGoOn(at, signal))) return false
      await at.place.run({ timeoutMs: REQUEST_MS, signal, mayWrite: true }, (own, line, ends) => own.remove(line, at.row.name, ids.slice(from, from + REMOVED_AT_ONCE), ends))
    }
    await this.tools.areRemoved(at, gone)
    return true
  }

  /** These documents with all their parts, and then the word that they are there. */
  async write(at: OwnAt, documents: readonly ToWrite[], signal: AbortSignal): Promise<boolean> {
    const { place, row } = at
    if (!(await this.tools.mayGoOn(at, signal))) return false
    const about = new Map(documents.map((one) => [one.document, one]))
    const numbers = new Map<string, number[]>(documents.map(({ document }) => [document, []]))
    let after: PartKey | null = null
    for (;;) {
      signal.throwIfAborted()
      const rows: Array<PartKey & { embedding: Float32Array }> = await this.tools.store.inArea(at.areaId, (tx) => readVectors(tx, [...about.keys()], row.model, after, READ_AT_ONCE), 'own_index.vectors')
      const texts = row.texts ? await this.tools.textsOf(at.areaId, rows) : null
      const parts = rows.map(({ document, number, embedding }): OwnPart => {
        const { since, until, readers } = about.get(document)!
        return { id: partId(row.id, document, number), document, number, vector: longAs(embedding, row.size), since, until, readers: readers === null ? [EVERYBODY] : readers.map((one) => readerDigest(row.id, one)), ...texts?.get(`${document}#${number}`) }
      })
      if (parts.length > 0) {
        let from = 0
        let later = 0
        while (from < parts.length) {
          if (later > 0) await pause(this.tools.clock, later, signal)
          // one request for each run where they have to be counted, so that the time of waiting is not the time of the store
          later = await place.run({ timeoutMs: REQUEST_MS, signal, mayWrite: true }, async (own, line, ends) => {
            const most = Math.max(1, Math.min(own.atOnce, Math.floor(NUMBERS_AT_ONCE / row.size)))
            const wait = this.tools.waitFor(place, own.perMinute)
            if (wait > 0) return wait
            do {
              // a part whose text may not leave, and whose vector is too long there, stays here. The searches compare its document themselves
              const its = parts.slice(from, from + most)
              const here = row.texts && row.size > (own.longest ?? Infinity) ? its.filter(({ text }) => text === undefined) : []
              const there = its.filter((one) => !here.includes(one))
              if (there.length > 0) await own.put(line, row.name, there, ends)
              // it can have gone there under other rules
              if (here.length > 0) await own.remove(line, row.name, here.map(({ id }) => id), ends)
              for (const { document, number } of there) numbers.get(document)!.push(number)
              from += most
            } while (from < parts.length && own.perMinute === undefined)
            return 0
          })
        }
      }
      if (rows.length < READ_AT_ONCE) break
      after = rows.at(-1)!
    }
    await this.tools.areWritten(at, documents.map((one) => ({ ...one, numbers: numbers.get(one.document)! })))
    return true
  }

  async finds({ place, row }: OwnAt, { vector, version, words }: { vector: Float32Array; version: number; words: string }, signal: AbortSignal): Promise<{ is: boolean; takesLong: boolean }> {
    return place.run({ timeoutMs: REQUEST_MS, signal }, async (own, line, ends) => {
      const near = await own.near(line, row.name, { vector: longAs(vector, row.size), ...(words !== '' && { question: words }), most: 5, version, readers: null, documents: null, signal: ends })
      return { is: near.length > 0, takesLong: own.takesLong === true }
    })
  }
}

/** A UUID that is always the same for the same part, and never the one of another index. */
export function partId(index: string, document: string, number: number): string {
  const hex = createHash('sha256').update(`${index}/${document}/${number}`).digest('hex')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-8${hex.slice(13, 16)}-${((parseInt(hex[16]!, 16) & 3) | 8).toString(16)}${hex.slice(17, 20)}-${hex.slice(20, 32)}`
}
