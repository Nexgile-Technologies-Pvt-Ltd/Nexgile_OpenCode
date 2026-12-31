/**
 * A long scan is read behind the run that needs it (STP-7): the step says which pages it needs and waits, and holds no program and no worker meanwhile. Each
 * page that is done stays done, so whoever looks at the run sees how far it is.
 *
 * - Repeat: a step that asks once more waits under the same number.
 * - Restart: what is read is kept page by page (`read-pages.ts`). Whoever looks next goes on with the first page that nobody has.
 * - Two copies of the program: both read pages of the file, and each page is read once. One of them tells the run.
 * - Cancel: a run that has ended waits for nothing, and its pages are left.
 * - Stop: while one holds for the run, no page is begun for it. What is read stays, and the others go on when the stop is over.
 */
import { randomUUID } from 'node:crypto'
import { FileLost } from '../files/parts.ts'
import { type Clock, type DurableEngine, pagesSignal } from '../contracts/index.ts'
import { stoppedRunsIn } from '../stops/index.ts'
import { endPageWaits, listPageWaits, type PageWait, putPageWait, takePageWaits, type Store } from '../store/index.ts'
import type { GivenPages } from './given.ts'
import type { Owner } from './owner.ts'
import { fileToRead, type LaterPagesParts } from './pieces/later.ts'
import type { ReadPages } from './read-pages.ts'

/** With fewer pages the step reads them itself: it is done before somebody else has begun. */
export const WAITS_FROM = 5
/** So many pages of a file are read before the next file has its turn, so that a long one does not hold up a short one. */
const PAGES_IN_A_TURN = 8
/** So many files at the same time in one program. */
const FILES_AT_ONCE = 2
/** So many runs are looked at in a round. */
const MOST_WAITS = 200
/** A program that ended while it told a run has told nobody. */
const TELL_AGAIN_MS = 60_000

export interface PageWaitsParts extends Pick<LaterPagesParts, 'opened' | 'papers' | 'onError'> {
  store: Store
  clock: Clock
  engine: Pick<DurableEngine, 'signal'>
  pages: Pick<ReadPages, 'read' | 'kept'>
}

export class PageWaits {
  private ring: (areaId: string) => void = () => {}

  constructor(private readonly parts: PageWaitsParts) {}

  /** Whoever reads the pages looks at once when somebody asks. */
  onAsk(ring: (areaId: string) => void): void {
    this.ring = ring
  }

  /** The number under which the step waits for `pagesSignal`. Null: so few are missing that it reads them itself. */
  async ask({ owner, runId, stepKey, fileId, pages }: { owner: Owner; runId: string; stepKey: string; fileId: string; pages: readonly number[] }): Promise<string | null> {
    if ((await this.missing(owner, fileId, pages)).length < WAITS_FROM) return null
    const { store, clock } = this.parts
    const { areaId } = owner
    const id = await store.inArea(areaId, (tx) => putPageWait(tx, { id: randomUUID(), fileId, runId, pages: [...pages], askedAt: clock.now() }, stepKey), 'page_waits.ask')
    this.ring(areaId)
    return id
  }

  /** One turn for each file for which a run waits, and the runs hear of those that are done. False: nobody waits, or nothing could be read now. */
  async round(areaId: string, signal: AbortSignal): Promise<boolean> {
    const { onError } = this.parts
    const waits = await this.goingOn(areaId)
    const files = [...Map.groupBy(waits, ({ fileId }) => fileId)].values()
    let hasMoved = false
    await Promise.all(Array.from({ length: FILES_AT_ONCE }, async () => {
      for (const [fileId, of] of files) {
        signal.throwIfAborted()
        try {
          hasMoved = (await this.turn(areaId, fileId, of, signal)) || hasMoved
        } catch (error) {
          signal.throwIfAborted()
          onError(areaId, fileId, error)
        }
      }
    }))
    return hasMoved
  }

  /** Nobody reads pages in this area any more: the steps look for themselves what there is. */
  async letGo(areaId: string): Promise<void> {
    const { store } = this.parts
    const waits = await store.inArea(areaId, (tx) => listPageWaits(tx, { tellAgain: this.tellAgain(), limit: MOST_WAITS }), 'page_waits.list')
    if (waits.length > 0) await this.tell(areaId, waits)
  }

  /** Those of the runs that no stop holds. */
  private goingOn(areaId: string): Promise<PageWait[]> {
    return this.parts.store.inArea(areaId, async (tx) => {
      // as many as there are may be held: they keep nobody else from the list
      for (const held = new Set<string>(); ;) {
        const waits = await listPageWaits(tx, { tellAgain: this.tellAgain(), limit: MOST_WAITS, without: [...held] })
        const stopped = await stoppedRunsIn(tx, waits.map(({ runId }) => runId))
        if (stopped.size === 0 || waits.length < MOST_WAITS) return waits.filter(({ runId }) => !stopped.has(runId))
        for (const runId of stopped) held.add(runId)
      }
    }, 'page_waits.list')
  }

  /** Whether anything has come of it. */
  private async turn(areaId: string, fileId: string, waits: readonly PageWait[], signal: AbortSignal): Promise<boolean> {
    const file = await fileToRead(this.parts, areaId, fileId, signal)
    // its bytes are gone, or a person has deleted it: the step says so
    if (file === null) {
      await this.tell(areaId, waits)
      return true
    }
    const { owner, given } = file
    const wanted = [...new Set(waits.flatMap(({ pages }) => pages))].sort((a, b) => a - b)
    const before = await this.missing(owner, fileId, wanted)
    const isLost = await this.read(owner, given, before.slice(0, PAGES_IN_A_TURN), signal, async () => (await this.goingOn(areaId)).some((wait) => wait.fileId === fileId))
    const missing = new Set(isLost ? [] : await this.missing(owner, fileId, wanted))
    const done = waits.filter(({ pages }) => !pages.some((page) => missing.has(page)))
    if (done.length > 0) await this.tell(areaId, done)
    return done.length > 0 || missing.size < before.length
  }

  private async read(owner: Owner, file: GivenPages, pages: readonly number[], signal: AbortSignal, mayBegin: () => Promise<boolean>): Promise<boolean> {
    try {
      if (pages.length > 0) await this.parts.pages.read(owner, file, pages, signal, { mayBegin })
      return false
    } catch (error) {
      if (error instanceof FileLost) return true
      throw error
    }
  }

  /** Those of which nobody has the words yet, or nobody has looked for the rest. One whose reader is away comes later, and nobody waits for it here. */
  private async missing(owner: Owner, fileId: string, pages: readonly number[]): Promise<number[]> {
    const known = await this.parts.pages.kept(owner, fileId)
    return pages.filter((page) => {
      const state = known.get(page)?.pieces?.state
      return !known.has(page) || state === 'open' || state === 'reading'
    })
  }

  private async tell(areaId: string, waits: ReadonlyArray<Pick<PageWait, 'id'>>): Promise<void> {
    const { store, clock, engine } = this.parts
    const taken = await store.inArea(areaId, (tx) => takePageWaits(tx, waits.map(({ id }) => id), { at: clock.now(), tellAgain: this.tellAgain() }), 'page_waits.take')
    if (taken.length === 0) return
    await Promise.all(taken.map(async ({ id, runId }) => {
      const name = pagesSignal(id)
      await engine.signal({ runId, name, signalId: name, value: null }).catch((error: unknown) => {
        // a run that no engine knows, such as one of a test, has nobody to tell
        if (!(error instanceof Error) || error.name !== 'UnknownRun') throw error
      })
    }))
    await store.inArea(areaId, (tx) => endPageWaits(tx, taken.map(({ id }) => id)), 'page_waits.told')
  }

  private readonly tellAgain = (): Date => new Date(this.parts.clock.now().getTime() - TELL_AGAIN_MS)
}
