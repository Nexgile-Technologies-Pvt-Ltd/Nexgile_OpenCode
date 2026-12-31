/**
 * Everything on the pages of a file that are pictures (BLD-4): who reads it, on which pages, for how much money, and what is kept. The words of the first
 * reading stay what they are, and `join.ts` makes one text of both. docs/agents/files.md is the page.
 *
 * - Repeat: a page that is read is not read again, unless a person wants it. What they have put right stays then.
 * - Restart: a page of a program that was killed is read again a minute later. What was set aside for it counts as spent, for nobody knows.
 * - Two copies of the program: one of them reads a page, and the other one waits for it.
 * - Away: whoever reads it does not answer. The others are there, and this page comes later (`later.ts`).
 */
import type { ReadingLevel } from '@nexgile/agent-spec/schema'
import type { Clock, Decimal } from '../../contracts/index.ts'
import { dayOf, endOfDay } from '../../ledger/index.ts'
import type { RuntimeKeys, StoredRunRecord } from '../../record/index.ts'
import {
  type AreaTx, countPiecesOfFile, getArea, getPagePieces, getRelease, getRun, holdBaseOfFile, holdPageMoney, keepPieces, letGoOfPieces, listDuePieces, type PagePiecesRow, type PiecesFound, postponePieces, putPieces, settlePageMoney, type Store, takePieces, wantPagesAgain, type WhyNoPieces,
} from '../../store/index.ts'
import { type GivenPages, whereIn } from '../given.ts'
import { keyToKeep, type Owner } from '../owner.ts'
import { type BetweenPages, LEASE_MS, shared, whileOurs } from '../share.ts'
import type { PageOfFile } from '../text.ts'
import { isUnclear, type KeptPage } from '../words.ts'
import { UNSURE_FROM } from './clear.ts'
import { countOfJoined, joined, shownOn } from './join.ts'
import { isSurePiece, keepingRight, type KeptPieces, openPieces, sealPieces } from './kept.ts'
import type { PiecesAnswer, PiecesReader } from './reader.ts'

/** How a page is read in an area now, or for one of its fields or bases. */
export interface PiecesPlan {
  /** `text`: only on the pages for which a person has asked. */
  level: ReadingLevel
  /** `here`, or the role of the model in the settings of the area. */
  name: string
  /** The connection and the model. Null: the small models on this machine. */
  model: string | null
  reader: PiecesReader
  atOnce: number
  /** So many pages of one file are read with everything on them. */
  mostPages: number
  /** What one page can cost at the most, and what a day and a file may. Null: it costs nothing. */
  money: { ofPage: Decimal; aDay: Decimal; aFile: Decimal } | null
}

/** What was found on a page beside its words. */
export interface PiecesOfPage {
  /** `open`: somebody wants it, and nobody has read it yet. */
  state: 'open' | 'reading' | 'waiting' | 'read' | 'failed'
  /** Somebody reads it at this moment. */
  isBusy?: boolean
  why: WhyNoPieces | null
  /** When it is asked for again. */
  dueAt: Date | null
  reader: string
  model: string | null
  costUsd: Decimal
  version: number
  readAt: Date | null
  /** A person has asked for it, whatever the field, the base or the area says. */
  isWanted: boolean
  /** When somebody did so last. */
  askedAt: Date | null
  /** Something was found, whether or not anybody can open it any more. */
  isKept: boolean
  /** Null: nothing was, or nobody can open it any more. */
  found: KeptPieces | null
  /** How many things people see there, and how many of them are not sure: counted when the page was read or put right, for a list of many pages. */
  counts?: { pieces: number; unsure: number }
}

export interface PagePiecesOptions {
  store: Store
  clock: Clock
  keys: RuntimeKeys
  record: Pick<StoredRunRecord, 'appendIn'>
  /** Null: only the words are read, because nobody wants more, or because nobody is there who could. */
  planOf(areaId: string, wished: ReadingLevel | null): Promise<PiecesPlan | null>
  /** Somebody has stopped the area: no page is begun, whoever wants it, and those that are left wait until the area goes on. */
  isStopped(areaId: string): Promise<boolean>
  /** For a test. */
  leaseMs?: number
}

const MINUTE = 60_000
/** Who reads it is away: so long each time until it is asked again. */
const LATER = [1, 5, 25, 120, 360].map((minutes) => minutes * MINUTE)
/** So often a page is begun before nobody tries it any more. */
const MOST_TRIES = 10
/** So many pages that wait are taken up in one round. */
const MOST_DUE = 50

/** Whether a page is one of those on which everything is looked for. With `itself`: the first reading is not sure of its words, or has seen what is no word. */
export function wantsPieces(level: ReadingLevel, page: Pick<PageOfFile, 'state' | 'why' | 'words' | 'unsure' | 'certainty' | 'content'>): boolean {
  if (level === 'text' || page.state === 'blank' || page.why === 'broken') return false
  if (level === 'everything' || page.state === 'failed') return true
  // it was read before somebody counted the marks: nobody knows
  return isUnclear(page) || page.unsure / page.words >= UNSURE_FROM || page.content?.marks !== 0
}

/**
 * A page with what was found on it. Its numbers are those of both readings together, for that is what an agent gets. `reading`: what somebody has said for
 * this file. With `text`, what was found before stays with the page, and nobody gets it.
 */
export function withPieces(
  page: PageOfFile, { areaId, fileId, key, row, reading, plan, now }: { areaId: string; fileId: string; key: Uint8Array | null; row: PagePiecesRow | null; reading: ReadingLevel | null | undefined; plan: PiecesPlan | null; now: Date },
): PageOfFile {
  if (row && reading === 'text' && !row.isWanted) return { ...page, unused: unusedOf(row) }
  const isOpen = plan !== null && (row === null || row.state === 'reading' || (row.state === 'waiting' && row.dueAt! <= now)) && (row?.isWanted === true || wantsPieces(plan.level, page))
  if (row === null) return isOpen ? { ...page, pieces: { state: 'open', why: null, dueAt: null, reader: plan.name, model: plan.model, costUsd: '0', version: 1, readAt: null, isWanted: false, askedAt: null, isKept: false, found: null } } : page
  // nobody wants it any more, or nobody is there who could find it
  if (plan === null && row.state === 'waiting') return { ...page, unused: unusedOf(row) }
  const { state, why, dueAt, reader, model, costUsd, version, readAt, isWanted, askedAt, content, words, unsure, certainty } = row
  const found = content === null || key === null ? null : openPieces(key, { areaId, fileId, page: page.page }, content)
  const isBusy = state === 'reading' && row.busyUntil! > now
  const pieces: PiecesOfPage = { state: isOpen ? 'open' : state, ...(isBusy && { isBusy }), why, dueAt, reader: reader === '' ? (plan?.name ?? '') : reader, model: reader === '' ? (plan?.model ?? null) : model, costUsd, version, readAt, isWanted, askedAt, isKept: content !== null, found, ...(found && { counts: { pieces: row.pieces, unsure: row.unsurePieces } }) }
  return { ...page, ...(content !== null && { state: 'read', why: null, words, unsure, certainty }), pieces }
}

const unusedOf = ({ state, why, costUsd, content, version }: PagePiecesRow): PageOfFile['unused'] => ({ state, why, costUsd, isKept: content !== null, version })

/** How much stands on a page, after both readings. */
export function countsOf(content: KeptPage | null, found: KeptPieces): Pick<PagePiecesRow, 'pieces' | 'unsurePieces' | 'words' | 'unsure' | 'certainty'> {
  const there = shownOn(content, found)
  return { pieces: there.length, unsurePieces: there.filter((piece) => !isSurePiece(piece)).length, ...countOfJoined(joined(content, found)) }
}

export class PagePieces {
  private readonly leaseMs: number

  constructor(private readonly options: PagePiecesOptions) {
    this.leaseMs = options.leaseMs ?? LEASE_MS
  }

  /** `wanted`: a person has asked for a page. */
  async planOf({ areaId, reading = null }: Pick<Owner, 'areaId' | 'reading'>, { wanted = false } = {}): Promise<PiecesPlan | null> {
    const plan = await this.options.planOf(areaId, reading)
    if (plan !== null || !wanted) return plan
    const once = await this.options.planOf(areaId, 'everything')
    return once && { ...once, level: 'text' }
  }

  /** Reads these pages, whose words are read already. Rejects when `signal` ends it. Whoever is away or costs too much is no reason to: the page says it. */
  async read(owner: Owner, file: GivenPages, pages: readonly PageOfFile[], signal?: AbortSignal, between: BetweenPages = {}): Promise<void> {
    const plan = await this.planOf(owner, { wanted: pages.some(({ pieces }) => pieces?.isWanted) })
    if (plan === null) return
    const byNumber = new Map(pages.map((page) => [page.page, page]))
    await shared([...byNumber.keys()], plan.atOnce, this.options.clock, signal, (page, all) => this.readOnce(owner, file, byNumber.get(page)!, plan, all, between))
  }

  /** The pages of an area whose time has come, those of one file together. `file`: only of this one. */
  async due(areaId: string, file: string | null = null): Promise<Array<{ fileId: string; runId: string | null; pages: number[] }>> {
    const { store, clock } = this.options
    const rows = await store.inArea(areaId, (tx) => listDuePieces(tx, clock.now(), MOST_DUE, file), 'pieces.due')
    return [...Map.groupBy(rows, ({ fileId }) => fileId)].map(([fileId, of]) => ({ fileId, runId: of[0]!.runId, pages: of.map(({ page }) => page) }))
  }

  isStopped(areaId: string): Promise<boolean> {
    return this.options.isStopped(areaId)
  }

  /** Nobody reads these pages now, although their time has come. */
  postpone(areaId: string, fileId: string, pages: readonly number[]): Promise<void> {
    const now = this.options.clock.now()
    return this.options.store.inArea(areaId, (tx) => postponePieces(tx, { fileId, pages, now, until: new Date(now.getTime() + LATER.at(-1)!) }), 'pieces.postpone')
  }

  /** Reads the page, unless it is read already, or waits. False: somebody else reads it now. */
  private async readOnce(owner: Owner, file: GivenPages, page: PageOfFile, plan: PiecesPlan, signal: AbortSignal, { onKept, mayBegin }: BetweenPages): Promise<boolean> {
    const { store, clock, keys } = this.options
    const { areaId } = owner
    const runId = 'file' in owner ? null : owner.runId
    const place = { fileId: file.id, page: page.page }
    signal.throwIfAborted()
    if (mayBegin && !(await mayBegin())) return true
    const isStopped = await this.options.isStopped(areaId)
    const now = clock.now()
    const until = new Date(now.getTime() + this.leaseMs)
    const taken = await store.inArea(areaId, async (tx) => {
      const isNew = (await getPagePieces(tx, place.fileId, place.page)) === null
      const isOver = isNew && (await countPiecesOfFile(tx, place.fileId)) >= plan.mostPages
      const tries = await takePieces(tx, { ...place, runId, reader: plan.name, model: plan.model, now, busyUntil: until })
      if (tries === null) return null
      if (isOver) {
        await putPieces(tx, { ...place, was: until }, { state: 'failed', why: 'too_many', costUsd: '0' })
        return null
      }
      if (isStopped) {
        await putPieces(tx, { ...place, was: until }, { state: 'waiting', why: 'stopped', dueAt: now, counts: false, costUsd: '0' })
        return null
      }
      if (plan.money === null) return { tries, held: null }
      const { timeZone } = (await getArea(tx))!
      const day = dayOf(now, timeZone)
      const { ofPage: usd, aDay: mostADay, aFile: mostAFile } = plan.money
      const held = await holdPageMoney(tx, { ...place, was: until, day, usd, mostADay, mostAFile })
      if (held === 'held') return { tries, held: { day, usd } }
      await putPieces(tx, { ...place, was: until }, held === 'file' ? { state: 'failed', why: 'no_money', costUsd: '0' } : { state: 'waiting', why: 'no_money', dueAt: endOfDay(day, timeZone), counts: false, costUsd: '0' })
      return null
    }, 'pieces.take')
    if (taken === null) {
      const row = await store.inArea(areaId, (tx) => getPagePieces(tx, place.fileId, place.page), 'pieces.look')
      return row !== null && row.state !== 'reading'
    }

    const { tries, held } = taken
    return whileOurs({
      clock, leaseMs: this.leaseMs, until,
      keep: (was, busyUntil) => store.inArea(areaId, (tx) => keepPieces(tx, { ...place, was, busyUntil }), 'pieces.keep'),
      letGo: (was) => store.inArea(areaId, (tx) => letGoOfPieces(tx, { ...place, was, at: clock.now() }), 'pieces.release'),
    }, signal, async (all, end) => {
      const answer = await plan.reader.read({ owner, bytes: file.bytes, ...whereIn(file, page.page), first: page.content }, all)
      const was = await end()
      await store.inArea(areaId, async (tx) => {
        // the base before the page, as everybody who deletes one holds them
        const base = 'file' in owner ? await holdBaseOfFile(tx, place.fileId) : null
        const key = await keyToKeep(keys, tx, owner)
        const row = await getPagePieces(tx, place.fileId, place.page)
        const at = clock.now()
        const found = this.foundIn(answer, tries, at, (now) => {
          const kept = keepingRight(now, row?.content ? openPieces(key, { areaId, ...place }, row.content) : null)
          return { ...countsOf(page.content, kept), content: sealPieces(key, { areaId, ...place }, kept) }
        })
        // the run before the page, as everybody who deletes the values of a run holds them
        if (!('file' in owner) && row?.state === 'reading' && row.busyUntil?.getTime() === was.getTime()) await this.tell(tx, owner, { ...place, was }, plan, found)
        // somebody else has it: what was set aside counts as spent, for they have counted it so
        const isPut = await putPieces(tx, { ...place, was }, found)
        if (isPut && held) await settlePageMoney(tx, held.day, held.usd, found.costUsd)
        // its documents are made of what was known of the page before
        if (isPut && base && found.state === 'read') await wantPagesAgain(tx, base, place.fileId)
      }, 'pieces.put')
      await onKept?.()
    })
  }

  private foundIn(answer: PiecesAnswer, tries: number, at: Date, keep: (found: KeptPieces) => Omit<Extract<PiecesFound, { state: 'read' }>, 'state' | 'at' | 'costUsd'>): PiecesFound {
    const costUsd = answer.costUsd ?? '0'
    if (answer.kind === 'read') return { state: 'read', at, costUsd, ...keep(answer.found) }
    if (answer.why !== 'later') return { state: 'failed', why: answer.why, costUsd }
    return tries >= MOST_TRIES ? { state: 'failed', why: 'away', costUsd } : { state: 'waiting', why: 'away', dueAt: new Date(at.getTime() + LATER[Math.min(tries, LATER.length) - 1]!), counts: true, costUsd }
  }

  /** The record of the run says who has read the page, and what it has cost. That a service was away and is asked again is not worth a line, unless it was paid. */
  private async tell(tx: AreaTx, { areaId, caseId, runId }: Exclude<Owner, { file: unknown }>, { fileId, page, was }: { fileId: string; page: number; was: Date }, plan: PiecesPlan, found: PiecesFound): Promise<void> {
    if (found.state === 'waiting' && Number(found.costUsd) === 0) return
    const run = await getRun(tx, runId)
    const release = run && (await getRelease(tx, run.releaseId))
    if (!release) return
    const { pieces, unsurePieces: unsure } = found.state === 'read' ? found : { pieces: 0, unsurePieces: 0 }
    await this.options.record.appendIn(tx, {
      scope: { areaId, runId, caseId, releaseDigest: release.digest }, eventKey: `file.page_read:${fileId}:${page}:${was.getTime()}`, actor: { kind: 'system' },
      event: { type: 'file.page_read', v: 1, file: fileId, page, reader: plan.name, model: plan.model, pieces, unsure, why: found.state === 'read' ? null : found.why, costUsd: found.costUsd },
    })
  }
}
