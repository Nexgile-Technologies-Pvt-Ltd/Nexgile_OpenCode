/**
 * An index of our own in a store that keeps whole files (KNW-1, docs/agents/company-index.md): one file for each document. The store cuts it and makes
 * the vectors itself, so what it finds is a piece of a text and no part of ours. That is why marks stand between our parts, and in a long one, too:
 * each piece has one of them, and it says which part that is. The store knows neither versions nor readers: `own-index.ts` holds both.
 *
 * A file has no id of ours, and one that is sent twice is there twice. So before anything is sent, the store says how many files it has, and when that
 * is another number than here, all of them are compared. After a stop in the middle of a request, that puts it right.
 */
import { pause } from '../clock/index.ts'
import { type AreaTx, countOwnFiles, listOwnFiles, type ToRemove, type ToWrite } from '../store/index.ts'
import type { FilesWork } from './own-index.ts'
import { filesOf, partsIn } from './own-marks.ts'
import { type OwnAt, type OwnTools, type OwnWay, REQUEST_MS } from './own-way.ts'
import { IndexAway } from './stores/index.ts'

/** The first one that a project makes can take minutes. The next try finds it by its name. */
const MADE_WITHIN_MS = 45_000
/** When the number was another one and yet all was right, it is not looked at again for so long. */
const NOT_AGAIN_MS = 600_000
/** Parts whose texts are read, and looked at by the rules of the area, at once. */
const READ_AT_ONCE = 200
/** So often the store may say that it could not take a file. Then this document stays here, and the others go on. */
const TRIES = 3

export class OwnFilesWay implements OwnWay {
  private readonly wasRightAt = new Map<string, number>()
  /** How often in a row the store could not take a document. */
  private readonly notTaken = new Map<string, number>()

  constructor(private readonly tools: OwnTools & { stays(at: OwnAt, document: string): void }) {}

  /** One request, when it is its turn. */
  private async one<T>({ place }: OwnAt, signal: AbortSignal, work: FilesWork<T>, { timeoutMs = REQUEST_MS, mayWrite }: { timeoutMs?: number; mayWrite?: true } = {}): Promise<T> {
    const perMinute = await place.files!({ timeoutMs, signal }, (own) => Promise.resolve(own.perMinute))
    for (let wait = this.tools.waitFor(place, perMinute); wait > 0; wait = this.tools.waitFor(place, perMinute)) await pause(this.tools.clock, wait, signal)
    return place.files!({ timeoutMs, signal, ...(mayWrite && { mayWrite }) }, work)
  }

  make(at: OwnAt, signal: AbortSignal): Promise<string> {
    return this.one(at, signal, (own, line, ends) => own.make(line, at.row.name, at.row.model, ends, true), { timeoutMs: MADE_WITHIN_MS, mayWrite: true })
  }

  async drop(at: OwnAt, signal: AbortSignal): Promise<void> {
    await this.one(at, signal, (own, line, ends) => own.drop(line, at.row.name, ends), { mayWrite: true })
    this.wasRightAt.delete(at.row.id)
  }

  async compare(at: OwnAt, signal: AbortSignal): Promise<void> {
    const { clock, store } = this.tools
    const there = at.row.there!
    const known = await store.inArea(at.areaId, (tx) => countOwnFiles(tx, at.row.id), 'own_index.files')
    if ((await this.one(at, signal, (own, line, ends) => own.count(line, there, ends))) === known) return
    if (clock.now().getTime() - (this.wasRightAt.get(at.row.id) ?? 0) < NOT_AGAIN_MS) return
    if (await this.putRight(at, there, signal)) this.wasRightAt.set(at.row.id, clock.now().getTime())
  }

  /** True: there was nothing to do. */
  private async putRight(at: OwnAt, there: string, signal: AbortSignal): Promise<boolean> {
    const all = new Set<string>()
    let after: string | null = null
    do {
      const page: { files: string[]; after: string | null } = await this.one(at, signal, (own, line, ends) => own.some(line, there, after, ends))
      for (const file of page.files) all.add(file)
      after = page.after
    } while (after !== null)
    const ours = await this.tools.store.inArea(at.areaId, (tx: AreaTx) => listOwnFiles(tx, at.row.id), 'own_index.files')
    const lost = ours.filter(({ files }) => files.some((file) => !all.has(file)))
    const known = new Set(ours.filter((one) => !lost.includes(one)).flatMap(({ files }) => files))
    const others = [...all].filter((file) => !known.has(file))
    for (const file of others) await this.one(at, signal, (own, line, ends) => own.remove(line, there, file, ends), { mayWrite: true })
    // they are written once more
    await this.tools.areRemoved(at, lost)
    return others.length === 0 && lost.length === 0
  }

  async remove(at: OwnAt, gone: readonly ToRemove[], signal: AbortSignal): Promise<boolean> {
    for (const one of gone) {
      if (!(await this.tools.mayGoOn(at, signal))) return false
      for (const file of one.files) await this.one(at, signal, (own, line, ends) => own.remove(line, at.row.there!, file, ends), { mayWrite: true })
      await this.tools.areRemoved(at, [one])
    }
    return true
  }

  async write(at: OwnAt, documents: readonly ToWrite[], signal: AbortSignal): Promise<boolean> {
    // of one that is there already, only the versions or the readers are others, and those the store does not know
    const there = documents.filter(({ files }) => files.length > 0)
    if (there.length > 0) await this.tools.areWritten(at, there)
    for (const one of documents) {
      if (one.files.length > 0) continue
      if (!(await this.tools.mayGoOn(at, signal))) return false
      await this.tools.areWritten(at, [{ ...one, ...(await this.send(at, one, signal)) }])
    }
    return true
  }

  /** What of it is over there now. A part whose text may not leave stays here, and the searches compare its document themselves. */
  private async send(at: OwnAt, { document, parts }: ToWrite, signal: AbortSignal): Promise<{ numbers: number[]; files: string[] }> {
    const may: Array<{ number: number; text: string }> = []
    let title = ''
    for (let from = 1; from <= parts; from += READ_AT_ONCE) {
      signal.throwIfAborted()
      const texts = await this.tools.textsOf(at.areaId, Array.from({ length: Math.min(READ_AT_ONCE, parts - from + 1) }, (_, i) => ({ document, number: from + i })))
      for (const [key, one] of texts) {
        may.push({ number: Number(key.slice(key.indexOf('#') + 1)), text: one.text })
        title = one.title
      }
    }
    const longest = await at.place.files!({ timeoutMs: REQUEST_MS, signal }, (own) => Promise.resolve(own.longest))
    const files: string[] = []
    for (const [n, text] of filesOf(title, may.sort((a, b) => a.number - b.number), longest).entries()) {
      const file = await this.put(at, document, { name: n === 0 ? document : `${document}.${n + 1}`, text }, signal)
      if (file === null) {
        for (const other of files) await this.one(at, signal, (own, line, ends) => own.remove(line, at.row.there!, other, ends), { mayWrite: true })
        this.tools.stays(at, document)
        return { numbers: [], files: [] }
      }
      files.push(file)
    }
    return { numbers: may.map(({ number }) => number), files }
  }

  /** Null: the store does not take it, and the next try would be the same. */
  private async put(at: OwnAt, document: string, file: { name: string; text: string }, signal: AbortSignal): Promise<string | null> {
    const key = `${at.row.id} ${document}`
    try {
      const id = await this.one(at, signal, (own, line, ends) => own.put(line, at.row.there!, file, ends), { mayWrite: true })
      this.notTaken.delete(key)
      return id
    } catch (error) {
      if (!(error instanceof IndexAway) || error.code !== 'not_taken') throw error
      const times = (this.notTaken.get(key) ?? 0) + 1
      if (times < TRIES) {
        this.notTaken.set(key, times)
        throw error
      }
      this.notTaken.delete(key)
      return null
    }
  }

  /** Any piece that it finds will do: which one is nearest depends on its own model. */
  async finds({ place, row }: OwnAt, { words }: { words: string }, signal: AbortSignal): Promise<{ is: boolean; takesLong: boolean }> {
    if (words === '') return { is: true, takesLong: false }
    return { is: partsIn(await place.files!({ timeoutMs: REQUEST_MS, signal }, (own, line, ends) => own.near(line, row.there!, { question: words, most: 5, signal: ends }))).length > 0, takesLong: false }
  }
}
