/**
 * The text of scans and photos, page by page (FIL-2). A page takes seconds, so it is recognised once and kept: encrypted with the key of its case, and
 * deleted with it. docs/agents/files.md is the page.
 *
 * - Repeat: a page that is read is not read again.
 * - Restart: the pages that were done stay. A page of a program that was killed is read again a minute later, and after five times it counts as not read.
 * - Two copies of the program: one of them reads a page, and the other one waits for it.
 */
import type { Clock } from '../contracts/index.ts'
import { isLinked } from '../files/linked.ts'
import type { RuntimeKeys } from '../record/index.ts'
import { getReadPage, keepPage, letGoOfPage, listPagePieces, listReadPages, type PageFound, putPage, type Store, takePage } from '../store/index.ts'
import { type GivenPages, whereIn } from './given.ts'
import { openPage, sealPage } from './kept.ts'
import { keyToKeep, keyToRead, type Owner, type OwnerOfBaseFile, type OwnerOfFile } from './owner.ts'
import { createPageReader, type PageReader } from './page-reader.ts'
import { type PagePieces, withPieces } from './pieces/page-pieces.ts'
import { type BetweenPages, LEASE_MS, shared, whileOurs } from './share.ts'
import type { PageOfFile } from './text.ts'
import { countOf, type KeptPage } from './words.ts'

/** A page that ended a whole program so often does not get another one. */
const MOST_TRIES = 5
/** Pages of one file at the same time. The others stay free for another copy of the program that reads the same file. */
const AT_ONCE = 2

export interface Languages {
  /** Of the pages: the codes of the recognition program, such as `eng`. */
  codes: readonly string[]
  /** Where the files of those lie that do not come with the program. */
  folder: string | null
}

/** The machine has no memory for it now. That says nothing about the page, so the step tries it again. */
export class NoRoomToRead extends Error {
  override readonly name = 'NoRoomToRead'
  constructor() {
    super('This machine has no memory left to read a picture. The next try reads the rest.')
  }
}

export interface ReadPagesOptions {
  store: Store
  keys: RuntimeKeys
  clock: Clock
  languagesOf(areaId: string): Languages
  reader?: PageReader
  /** Who looks for everything else on a page (BLD-4). Left out: nobody does. */
  pieces?: PagePieces
  /** For a test: so long a page belongs to the program that reads it, unless it says that it still does. */
  leaseMs?: number
}

export class ReadPages {
  private readonly reader: PageReader
  private readonly leaseMs: number

  constructor(private readonly options: ReadPagesOptions) {
    this.reader = options.reader ?? createPageReader()
    this.leaseMs = options.leaseMs ?? LEASE_MS
  }

  /**
   * These pages of a file, in their order. Those that nobody has read are read now, first their words, and then everything else on those for which
   * somebody wants it. Rejects when `signal` ends it, and with `NoRoomToRead`.
   */
  async read(owner: Owner, file: GivenPages, pages: readonly number[], signal?: AbortSignal, between: BetweenPages = {}): Promise<PageOfFile[]> {
    const { clock, pieces } = this.options
    let known = await this.kept(owner, file.id)
    const missing = pages.filter((page) => !known.has(page))
    if (missing.length > 0) {
      await shared(missing, AT_ONCE, clock, signal, (page, all) => this.readOnce(owner, file, page, all, between))
      known = await this.kept(owner, file.id)
    }
    const open = pages.flatMap((page) => known.get(page) ?? []).filter((page) => page.pieces?.state === 'open')
    if (pieces && open.length > 0) {
      await pieces.read(owner, file, open, signal, between)
      known = await this.kept(owner, file.id)
    }
    return pages.flatMap((page) => known.get(page) ?? [])
  }

  /** What was read of a file up to now, by the number of the page. Of one whose `pieces` are `open`, only the words were. */
  async kept(owner: Omit<OwnerOfFile, 'runId'> | OwnerOfBaseFile, fileId: string): Promise<Map<number, PageOfFile>> {
    const { store, keys, clock, pieces } = this.options
    const { areaId } = owner
    const { rows, found, key } = await store.inArea(areaId, async (tx) => ({ rows: await listReadPages(tx, fileId), found: await listPagePieces(tx, fileId), key: await keyToRead(keys, tx, owner) }), 'pages.kept')
    const read = rows.filter(({ state }) => state !== 'reading')
    const plan = read.length === 0 ? null : ((await pieces?.planOf(owner, { wanted: found.some(({ isWanted }) => isWanted) })) ?? null)
    const byPage = new Map(found.map((row) => [row.page, row]))
    return new Map(read.map((row) => [row.page, withPieces(openPage(areaId, row, key), { areaId, fileId, key, row: byPage.get(row.page) ?? null, reading: owner.reading, plan, now: clock.now() })]))
  }

  /** Reads the page, unless it is read already. False: somebody else reads it now. */
  private async readOnce(owner: Owner, file: GivenPages, page: number, signal: AbortSignal, { onKept, mayBegin }: BetweenPages): Promise<boolean> {
    const { store, clock, languagesOf } = this.options
    const { areaId } = owner
    const runId = 'file' in owner ? null : owner.runId
    const { id: fileId, bytes } = file
    signal.throwIfAborted()
    if (mayBegin && !(await mayBegin())) return true
    const now = clock.now()
    const until = new Date(now.getTime() + this.leaseMs)
    const tries = await store.inArea(areaId, (tx) => takePage(tx, { fileId, page, runId, now, busyUntil: until }), 'pages.take')
    if (tries === null) {
      const row = await store.inArea(areaId, (tx) => getReadPage(tx, fileId, page), 'pages.look')
      return row !== null && row.state !== 'reading'
    }
    if (tries > MOST_TRIES) {
      await this.put(owner, fileId, page, { state: 'failed', why: 'too_much', at: now })
      await onKept?.()
      return true
    }
    return whileOurs({
      clock, leaseMs: this.leaseMs, until,
      keep: (was, busyUntil) => store.inArea(areaId, (tx) => keepPage(tx, { fileId, page, was, busyUntil }), 'pages.keep'),
      letGo: (was) => store.inArea(areaId, (tx) => letGoOfPage(tx, { fileId, page, was }), 'pages.release'),
    }, signal, async (all) => {
      const { codes, folder } = languagesOf(areaId)
      const answer = await this.reader.read(bytes, { ...whereIn(file, page), languages: codes, languageFolder: folder }, all)
      if (!answer.ok && answer.why === 'no_room') throw new NoRoomToRead()
      if (isLinked(bytes)) await bytes.settled()
      const at = clock.now()
      await this.put(owner, fileId, page, answer.ok ? { ...answer.read, state: 'found', at } : { state: 'failed', why: answer.why, at })
      await onKept?.()
    })
  }

  private async put(owner: Owner, fileId: string, page: number, found: (KeptPage & { state: 'found'; isBlank: boolean; at: Date }) | Extract<PageFound, { state: 'failed' }>): Promise<void> {
    const { store, keys } = this.options
    const { areaId } = owner
    await store.inArea(areaId, async (tx) => {
      if (found.state === 'failed') return putPage(tx, { fileId, page }, found)
      const { at, isBlank, width, height, angle, certainty, lines, marks } = found
      if (isBlank) return putPage(tx, { fileId, page }, { state: 'blank', at })
      const key = await keyToKeep(keys, tx, owner)
      return putPage(tx, { fileId, page }, { state: 'read', at, certainty, ...countOf({ lines }), content: sealPage(key, { areaId, fileId, page }, { width, height, angle, certainty, lines, ...(marks !== undefined && { marks }) }) })
    }, 'pages.put')
  }
}
