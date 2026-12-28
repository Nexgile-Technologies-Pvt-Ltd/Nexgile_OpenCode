/**
 * Reads what agents remember for the search (#2081): the words of an entry are written down with it, and here is what is still missing: the vectors, by
 * the model of the area, and the words of entries from before there was a search. Several programs with one database share the work, and after a
 * stop at any place the next one goes on.
 */
import { Ones, pause } from '../clock/index.ts'
import type { Clock } from '../contracts/index.ts'
import { indexWords, passageVectors, type PassageVectorsParts, type VectorModel, VectorProblem } from '../search/index.ts'
import { addMemoryVectors, addMemoryWords, letGoMemory, type MemoryToRead, type Store, takeMemoryWithoutVector, takeMemoryWithoutWords } from '../store/index.ts'

/** Without a bell, so often somebody looks for what another program has written, or has left behind. */
const LOOK_EVERY_MS = 15_000
/** A program that has ended in the middle keeps its entries from the others for so long. */
const HELD_MS = 120_000
const WORDS_AT_ONCE = 500

export interface MemoryReaderParts extends PassageVectorsParts {
  store: Store
  clock: Clock
  /** The areas that have this part switched on. */
  areas(): readonly string[]
  /** Null: only words are compared. */
  modelOf(areaId: string): VectorModel | null
  /** Somebody has stopped the area, or everything: then no text of it goes to a model. */
  isStopped(areaId: string): Promise<boolean>
  /** The model did not answer, and nobody asks it for many texts until it does. */
  isPaused(areaId: string): boolean
  /** Hears that the model does not answer. Whoever hears it rings when it does. */
  onAway(areaId: string, problem: VectorProblem): void
  /** Hears of everything else that went wrong. It is tried again at the next look. */
  onError(areaId: string, error: unknown): void
}

export class MemoryReader {
  private bell = Promise.withResolvers<void>()
  constructor(private readonly parts: MemoryReaderParts) {}

  /** Something new was written, the model answers again, or there are other settings: look now. */
  ring(): void {
    this.bell.resolve()
  }

  async run(signal: AbortSignal): Promise<void> {
    const { areas, clock, onError } = this.parts
    // a large area does not keep the others waiting
    const works = new Ones(signal)
    while (!signal.aborted) {
      this.bell = Promise.withResolvers()
      for (const areaId of areas()) void works.run(areaId, () => this.round(areaId, signal).catch((error: unknown) => void (signal.aborted || onError(areaId, error))))
      const over = new AbortController()
      await Promise.race([this.bell.promise, pause(clock, LOOK_EVERY_MS, AbortSignal.any([signal, over.signal])).catch(() => {})])
      over.abort()
    }
    await works.all()
  }

  /** All that is there to do in this area, until there is nothing left or the model does not answer. */
  async round(areaId: string, signal: AbortSignal): Promise<void> {
    await this.words(areaId, signal)
    const model = this.parts.modelOf(areaId)
    if (!model || this.parts.isPaused(areaId)) return
    const over = new AbortController()
    const either = AbortSignal.any([signal, over.signal])
    const ends = await Promise.allSettled(
      Array.from({ length: Math.max(1, model.sideBySide) }, () =>
        this.vectors(areaId, model, either).catch((err: unknown) => {
          // what ends one of them ends all
          over.abort()
          throw err
        }),
      ),
    )
    if (signal.aborted) return
    const problems = ends.flatMap((end) => (end.status === 'rejected' ? [end.reason as unknown] : []))
    const away = problems.find((one) => one instanceof VectorProblem)
    if (away) this.parts.onAway(areaId, away)
    else if (problems.length > 0) throw problems[0]
  }

  private async words(areaId: string, signal: AbortSignal): Promise<void> {
    for (let some = WORDS_AT_ONCE; some === WORDS_AT_ONCE && !signal.aborted; ) {
      some = await this.parts.store.inArea(areaId, async (tx) => {
        const entries = await takeMemoryWithoutWords(tx, WORDS_AT_ONCE)
        await addMemoryWords(tx, entries.map(({ text, ...entry }) => ({ ...entry, words: indexWords(text) })))
        return entries.length
      }, 'memory.words')
    }
  }

  private async vectors(areaId: string, model: VectorModel, signal: AbortSignal): Promise<void> {
    const { store, clock, isStopped } = this.parts
    while (!signal.aborted && !(await isStopped(areaId))) {
      const now = clock.now()
      const entries = await store.inArea(areaId, (tx) => takeMemoryWithoutVector(tx, model.name, { most: model.atOnce, now, until: new Date(now.getTime() + HELD_MS) }), 'memory.take')
      if (entries.length === 0) return
      let isDone = false
      try {
        const vectors = await this.vectorsOf(areaId, model, entries, signal)
        await store.inArea(areaId, (tx) => addMemoryVectors(tx, model.name, vectors), 'memory.vectors')
        isDone = true
      } finally {
        if (!isDone) await store.inArea(areaId, (tx) => letGoMemory(tx, entries.map(({ memory, number }) => ({ memory, number }))), 'memory.let_go').catch(() => {})
      }
    }
  }

  private async vectorsOf(areaId: string, model: VectorModel, entries: readonly MemoryToRead[], signal: AbortSignal): Promise<Parameters<typeof addMemoryVectors>[2]> {
    const { vectors } = await passageVectors(this.parts, areaId, model, entries.map(({ text }) => ({ heading: '', text })), signal)
    return entries.map(({ memory, number, version }, at) => ({ memory, number, version, vector: vectors[at] ?? null }))
  }
}
