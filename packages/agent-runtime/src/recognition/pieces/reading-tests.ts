/**
 * How well the pages of an area are read (BLD-4): made-up pages with known answers go the same way as real ones, to the same reader and for the same money.
 *
 * - Who: an administrator begins one, and anybody of them ends it. An area has one at a time.
 * - Restart: what is read stays, and whoever goes on reads the rest. What was set aside for a page of a program that was killed counts as spent.
 * - Two copies of the program: one of them is at it. When it says nothing any more, the other one goes on.
 * - Away: whoever reads the pages is asked again a few times, and then the test ends. What it has measured until then stays.
 */
import { noScore, type Score, scoreOf, together } from '@nexgile/text-recognition/pieces/test-pages/score'
import { pause } from '../../clock/index.ts'
import type { Clock, Decimal, JsonObject } from '../../contracts/index.ts'
import { dayOf } from '../../ledger/index.ts'
import { addAreaEvent } from '../../record/index.ts'
import {
  addReadingTest, type AreaTx, endReadingTest, forgetReadingTests, getArea, getReadingTest, holdTestMoney, keepReadingTest, listReadingTests, putReadingTest, type ReadingTestRow, settlePageMoney, type Store,
  takeReadingTest, type WhyNoTest,
} from '../../store/index.ts'
import type { PageReader } from '../page-reader.ts'
import type { Languages } from '../read-pages.ts'
import { LEASE_MS, whileOurs } from '../share.ts'
import { type DrawPage, drawTestPages } from './drawn-page.ts'
import type { OwnerOfBaseFile } from '../owner.ts'
import type { PiecesPlan } from './page-pieces.ts'
import type { PiecesAnswer } from './reader.ts'

/** So many made-up pages there are. A test reads all of them, or so many that lie evenly between them. */
export const PAGES_OF_TEST = 200
export const LEAST_PAGES = 10
/** Beside each other in the numbers are pages of one kind, so the next one is always taken from somewhere else. 73 and 200 have no divisor in common: each page comes once. */
const STEP = 73
export const pageOfTest = (at: number): number => ((at * STEP) % PAGES_OF_TEST) + 1

/** Of each area. */
const KEPT = 20
const AGAIN_AFTER_MS = [2_000, 10_000, 30_000]
/** Somebody has stopped the area, or this machine has no memory left now: the test waits, and somebody goes on with it later. */
class Waits extends Error {
  override readonly name = 'Waits'
}

export type ReadingPlan = Pick<PiecesPlan, 'name' | 'model' | 'reader' | 'atOnce' | 'money'>
export interface ReadingTestsParts {
  store: Store
  clock: Clock
  /** Who reads the pages of the area now. Made-up pages have nothing on them that an area would hide. Null: nobody is there. */
  planOf(areaId: string): Promise<ReadingPlan | null>
  /** Who reads the words before, as on every page. */
  words: Pick<PageReader, 'read'>
  languagesOf(areaId: string): Languages
  /** Nothing is read in the area now. */
  isStopped(areaId: string): Promise<boolean>
  draw?: DrawPage
  /** For a test. */
  leaseMs?: number
  againAfterMs?: readonly number[]
}

export interface ReadingTest extends Omit<ReadingTestRow, 'score'> {
  score: Score
}
const opened = ({ score, ...row }: ReadingTestRow): ReadingTest => ({ ...row, score: 'right' in score ? (score as unknown as Score) : noScore() })

/** A made-up page belongs to no file, and nothing of it is kept. */
const OF_NOBODY = (areaId: string): OwnerOfBaseFile => ({ areaId, file: { id: 'made-up', dataKey: null } })

export type ReaderTried =
  | { ok: true; score: Score; ms: number; costUsd: Decimal }
  /** `message` says it in words, and never has a key in it. */
  | { ok: false; why: Extract<PiecesAnswer, { kind: 'failed' }>['why'] | 'no_money' | 'no_room'; message: string; costUsd: Decimal }

type Read = { ms: number; costUsd: number } & ({ score: Score } | { ended: WhyNoTest })

export class ReadingTests {
  private readonly leaseMs: number
  private readonly draw: DrawPage
  /** Those that this program is at. */
  private readonly going = new Map<string, AbortController>()

  constructor(private readonly parts: ReadingTestsParts) {
    this.leaseMs = parts.leaseMs ?? LEASE_MS
    this.draw = parts.draw ?? drawTestPages()
  }

  /** The newest first. */
  async list(areaId: string, limit = KEPT): Promise<ReadingTest[]> {
    return (await this.parts.store.inArea(areaId, (tx) => listReadingTests(tx, limit), 'reading_tests.list')).map(opened)
  }

  /** `running`: the area has one already. `no_reader`: nobody is there who could read more than the words. */
  async begin(areaId: string, { pages, by }: { pages: number; by: string }): Promise<ReadingTest | 'running' | 'no_reader'> {
    const { store, clock } = this.parts
    const plan = await this.parts.planOf(areaId)
    if (plan === null) return 'no_reader'
    return store.inArea(areaId, async (tx) => {
      const { name: reader, model, money } = plan
      const mostUsd = money && usd(Number(money.ofPage) * pages)
      const test = await addReadingTest(tx, { id: Bun.randomUUIDv7(), reader, model, pages, mostUsd, begunBy: by, at: clock.now() })
      if (test === null) return 'running'
      await forgetReadingTests(tx, KEPT)
      await addAreaEvent(tx, clock, { type: 'page_reading.test_begun', v: 1, actor: { kind: 'person', id: by }, details: { test: test.id, pages, reader, model, mostUsd } })
      return opened(test)
    }, 'reading_tests.begin')
  }

  /** Null: there is none with this name. One that is over stays as it is. */
  async stop(areaId: string, id: string, by: string): Promise<ReadingTest | null> {
    const { store, clock } = this.parts
    const test = await store.inArea(areaId, async (tx) => {
      const ended = await endReadingTest(tx, id, { state: 'stopped', at: clock.now() })
      if (ended) await this.tell(tx, ended, { kind: 'person', id: by })
      return ended ?? getReadingTest(tx, id)
    }, 'reading_tests.stop')
    this.going.get(id)?.abort(new Error('Somebody has ended the test.'))
    return test && opened(test)
  }

  /** Goes on with the test of the area until it is over. False: there is none, somebody else is at it, or it waits. */
  async goOn(areaId: string, signal: AbortSignal): Promise<boolean> {
    const { store, clock } = this.parts
    const now = clock.now()
    const until = new Date(now.getTime() + this.leaseMs)
    const test = await store.inArea(areaId, (tx) => takeReadingTest(tx, { now, until }), 'reading_tests.take')
    if (test === null) return false
    const { id } = test
    const own = new AbortController()
    this.going.set(id, own)
    try {
      return await whileOurs({
        clock, leaseMs: this.leaseMs, until,
        keep: (was, next) => store.inArea(areaId, (tx) => keepReadingTest(tx, { id, was, until: next }), 'reading_tests.keep'),
        letGo: async (was) => void (await store.inArea(areaId, (tx) => keepReadingTest(tx, { id, was, until: null }), 'reading_tests.release')),
      }, AbortSignal.any([signal, own.signal]), (all) => this.readAll(areaId, opened(test), all))
    } catch (error) {
      if (own.signal.aborted && !signal.aborted) return true
      if (error instanceof Waits) return false
      throw error
    } finally {
      this.going.delete(id)
    }
  }

  private async readAll(areaId: string, { id, pages, reader, model, ...test }: ReadingTest, signal: AbortSignal): Promise<void> {
    const { store, clock, planOf, isStopped } = this.parts
    let { done, score } = test
    const end = (state: 'done' | 'failed', why: WhyNoTest | null = null) => store.inArea(areaId, async (tx) => {
      const ended = await endReadingTest(tx, id, { state, why, at: clock.now() })
      if (ended) await this.tell(tx, ended, { kind: 'system' })
    }, 'reading_tests.end')

    while (done < pages) {
      signal.throwIfAborted()
      if (await isStopped(areaId)) throw new Waits()
      const plan = await planOf(areaId)
      if (plan === null || plan.name !== reader || plan.model !== model) return end('failed', 'reader')
      const next = Array.from({ length: Math.min(plan.atOnce, pages - done) }, (_, i) => pageOfTest(done + i))
      const read = await allOver(next.map((page) => this.readPage(areaId, plan, page, signal)))
      const why = read.flatMap((one) => ('ended' in one ? [one.ended] : []))[0]
      const [ms, costUsd] = [sum(read.map((one) => one.ms)), usd(sum(read.map((one) => one.costUsd)))]
      // one of them could not be read: the others beside it are not in the numbers either, but what they cost is
      const from = done
      if (why === undefined) {
        score = together([score, ...read.flatMap((one) => ('score' in one ? [one.score] : []))])
        done += next.length
      }
      const isOurs = await store.inArea(areaId, (tx) => putReadingTest(tx, { id, from }, { done, score: score as unknown as JsonObject, ms: why === undefined ? ms : 0, costUsd }), 'reading_tests.put')
      if (!isOurs) return
      if (why !== undefined) return end('failed', why)
    }
    await end('done')
  }

  /** Reads one made-up page with everything on it, for somebody who has not chosen this reader yet. */
  async tryOnce(areaId: string, { reader, money }: ReadingPlan, signal: AbortSignal): Promise<ReaderTried> {
    const { store, words, languagesOf } = this.parts
    const page = await this.draw('everything', signal)
    const { codes, folder } = languagesOf(areaId)
    const place = { form: 'picture' as const, page: 1, inside: null }
    const first = page && (await words.read(page.png, { ...place, languages: codes, languageFolder: folder }, signal))
    if (!first || (!first.ok && first.why === 'no_room')) return { ok: false, why: 'no_room', message: 'This machine has no memory left for it now.', costUsd: '0' }
    const held = money && (await this.hold(areaId, money, false))
    if (held === 'day') return { ok: false, why: 'no_money', message: 'The money for the pages of this day is spent.', costUsd: '0' }
    const begun = performance.now()
    const answer = await reader.read({ owner: OF_NOBODY(areaId), bytes: page.png, ...place, first: first.ok ? first.read : null }, signal)
    const ms = performance.now() - begun
    const costUsd = answer.costUsd ?? '0'
    if (held) await store.inArea(areaId, (tx) => settlePageMoney(tx, held.day, held.usd, costUsd), 'reading_tests.settle')
    return answer.kind === 'read' ? { ok: true, score: scoreOf(page, answer.found.pieces), ms, costUsd } : { ok: false, why: answer.why, message: answer.message, costUsd }
  }

  private async readPage(areaId: string, { reader, money }: ReadingPlan, number: number, signal: AbortSignal): Promise<Read> {
    const { store, clock, words, languagesOf, againAfterMs = AGAIN_AFTER_MS } = this.parts
    const page = await this.draw(number, signal)
    if (page === null) throw new Waits()
    const { codes, folder } = languagesOf(areaId)
    const place = { form: 'picture' as const, page: 1, inside: null }
    const first = await words.read(page.png, { ...place, languages: codes, languageFolder: folder }, signal)
    if (!first.ok && first.why === 'no_room') throw new Waits()
    // nobody looks for more on a page with nothing on it
    if (first.ok && first.read.isBlank) return { score: scoreOf(page, []), ms: 0, costUsd: 0 }
    const begun = performance.now()
    let costUsd = 0
    for (let tries = 0; ; tries++) {
      const held = money && (await this.hold(areaId, money, tries > 0))
      if (held === 'day') return { ended: 'no_money', ms: 0, costUsd }
      const answer = await reader.read({ owner: OF_NOBODY(areaId), bytes: page.png, ...place, first: first.ok ? first.read : null }, signal)
      if (held) {
        const spent = answer.costUsd ?? '0'
        costUsd += Number(spent)
        await store.inArea(areaId, (tx) => settlePageMoney(tx, held.day, held.usd, spent), 'reading_tests.settle')
      }
      const read = answer.kind === 'read' ? answer.found.pieces : answer.why === 'later' ? null : []
      if (read !== null) return { score: scoreOf(page, read), ms: performance.now() - begun, costUsd }
      const wait = againAfterMs[tries]
      if (wait === undefined) return { ended: 'away', ms: 0, costUsd }
      await pause(clock, wait, signal)
    }
  }

  /** When nobody comes back to settle it, it counts as spent, for nobody knows. */
  private async hold(areaId: string, { ofPage, aDay }: NonNullable<ReadingPlan['money']>, isAgain: boolean): Promise<{ day: string; usd: Decimal } | 'day'> {
    const { store, clock } = this.parts
    return store.inArea(areaId, async (tx) => {
      const day = dayOf(clock.now(), (await getArea(tx))!.timeZone)
      return (await holdTestMoney(tx, { day, usd: ofPage, isAgain, mostADay: aDay })) ? { day, usd: ofPage } : 'day'
    }, 'reading_tests.hold')
  }

  private async tell(tx: AreaTx, test: ReadingTestRow, actor: { kind: 'system' } | { kind: 'person'; id: string }): Promise<void> {
    const { id, state, why, pages, done, reader, model, costUsd } = test
    await addAreaEvent(tx, this.parts.clock, {
      type: state === 'stopped' ? 'page_reading.test_stopped' : 'page_reading.tested', v: 1, actor,
      details: { test: id, state, why, pages, done, reader, model, costUsd, score: opened(test).score as unknown as JsonObject },
    })
  }
}

const sum = (numbers: readonly number[]): number => numbers.reduce((all, one) => all + one, 0)
/** As many places as the database keeps, and never in the form "1e-7". */
const usd = (value: number): Decimal => value.toFixed(9).replace(/\.?0+$/, '')

/** The first that fails is told once all of them are over: nobody works on a page any more when the test is given to somebody else. */
async function allOver<T>(works: ReadonlyArray<Promise<T>>): Promise<T[]> {
  const over = await Promise.allSettled(works)
  return over.map((one) => {
    if (one.status === 'rejected') throw one.reason
    return one.value
  })
}
