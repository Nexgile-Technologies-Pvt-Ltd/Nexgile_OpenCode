/**
 * The test before a knowledge base may keep its vectors in a store of the company (KBS-7): the Runtime makes a small index there, writes three
 * vectors into it, looks for them as two different readers and in two versions, takes one away, and deletes the index. So it is known before the
 * first document whether the account may do all of that, and whether this store keeps what one reader may not see from them.
 */
import { createHash } from 'node:crypto'
import { pause } from '../clock/index.ts'
import type { Clock } from '../contracts/index.ts'
import type { OwnIndexPlace } from './own-index.ts'
import { EVERYBODY, NO_END, ownName, type OwnPart, StoreProblem } from './stores/index.ts'

export interface TriedOwn {
  /** That the small index had, which is gone again. */
  name: string
  /** For all of it. */
  ms: number
  /** Until a search found what was written. */
  foundAfterMs: number
}

/** A new index can take a while in the cloud of a vendor. */
const MADE_WITHIN_MS = 40_000
const ONE_MS = 15_000
/** What was written is found at once, or in a moment. */
const FOUND_WITHIN_MS = 30_000
const DROPPED_WITHIN_MS = 15_000

const idOf = (number: number): string => `00000000-0000-4000-8000-${String(number).padStart(12, '0')}`
const DOCUMENTS = [1, 2, 3].map(idOf) as [string, string, string]

/** Rejects with an `IndexAway` or a `StoreProblem`, whose words say what the store did not do. */
export async function tryOwnIndex({ title, names, run }: Pick<OwnIndexPlace, 'title' | 'names' | 'run'>, { area, size, clock, signal }: { area: string; size: number; clock: Clock; signal: AbortSignal }): Promise<TriedOwn> {
  const chance = createHash('sha256').update(Bun.randomUUIDv7()).digest('hex').slice(0, 10)
  const name = ownName({ names }, { area, base: 'test', chance })
  const begun = performance.now()
  const vectorTo = (at: number): Float32Array => Float32Array.from({ length: size }, (_, i) => (i === at ? 0.8 : i === 3 ? 0.6 : 0))
  // the first one is for one reader, the second for another, and the third for everybody, but only in the first version
  const parts: OwnPart[] = [
    { id: idOf(11), document: DOCUMENTS[0], number: 1, vector: vectorTo(0), since: 1, until: NO_END, readers: ['one'] },
    { id: idOf(12), document: DOCUMENTS[1], number: 1, vector: vectorTo(1), since: 1, until: NO_END, readers: ['other'] },
    { id: idOf(13), document: DOCUMENTS[2], number: 1, vector: vectorTo(2), since: 1, until: 2, readers: [EVERYBODY] },
  ]
  const [first, , third] = DOCUMENTS
  const near = async (version: number): Promise<string> =>
    (await run({ timeoutMs: ONE_MS, signal }, (own, line, ends) => own.near(line, name, { vector: vectorTo(0), most: 10, version, readers: ['one'], documents: null, signal: ends }))).map(({ document }) => document).sort().join()
  const until = async (version: number, wanted: string, otherwise: string): Promise<void> => {
    const end = performance.now() + FOUND_WITHIN_MS
    for (let wait = 100; ; wait = Math.min(2_000, wait * 2)) {
      if ((await near(version)) === wanted) return
      if (performance.now() > end) throw new StoreProblem('strange', otherwise)
      await pause(clock, wait, signal)
    }
  }
  try {
    if ((await run({ timeoutMs: MADE_WITHIN_MS, signal, mayWrite: true }, (own, line, ends) => own.make(line, name, size, ends))) === 'there') throw new StoreProblem('strange', `${title} says that an index with a name that nobody has used before is there already.`)
    await run({ timeoutMs: ONE_MS, signal, mayWrite: true }, (own, line, ends) => own.put(line, name, parts, ends))
    const written = performance.now()
    await until(1, [first, third].join(), `${title} took three vectors, and a search for them did not find those that it has to, or found one that this reader may not see.`)
    const foundAfterMs = Math.round(performance.now() - written)
    await until(2, first, `${title} finds a vector in a version in which it does not stand.`)
    await run({ timeoutMs: ONE_MS, signal, mayWrite: true }, (own, line, ends) => own.remove(line, name, [idOf(11)], ends))
    await until(1, third, `${title} still finds a vector that was taken out of the index.`)
    await run({ timeoutMs: DROPPED_WITHIN_MS, signal, mayWrite: true }, (own, line, ends) => own.drop(line, name, ends))
    return { name, ms: Math.round(performance.now() - begun), foundAfterMs }
  } catch (error) {
    // whoever closes the page, or a store that does not answer, must not leave it there when it can be helped
    await run({ timeoutMs: DROPPED_WITHIN_MS, mayWrite: true }, (own, line, ends) => own.drop(line, name, ends)).catch(() => {})
    throw error
  }
}
