/**
 * The text of scans and photos, page by page (FIL-2). A page takes seconds, so it is recognised once and kept: encrypted with the key of its case, and
 * deleted with it. docs/agents/files.md is the page.
 *
 * - Repeat: a page that is read is not read again.
 * - Restart: the pages that were done stay. A page of a program that was killed is read again a minute later, and after five times it counts as not read.
 * - Two copies of the program: one of them reads a page, and the other one waits for it.
 */
import { pause } from '../clock/index.ts'
import type { Clock } from '../contracts/index.ts'
import { keyOf } from '../files/parts.ts'
import { openCaseKey, readCaseKey, type RuntimeKeys, unwrapCaseKey } from '../record/index.ts'
import { type FileRow, getReadPage, keepPage, letGoOfPage, listReadPages, type PageFound, putPage, type Store, takePage } from '../store/index.ts'
import { type Paper, paperOf } from '../documents/whole/papers.ts'
import type { PageOrder } from './child.ts'
import type { PageForm } from './draw.ts'
import { openPage, sealPage } from './kept.ts'
import { createPageReader, type PageReader } from './page-reader.ts'
import type { PageOfFile } from './text.ts'
import { countOf, type KeptPage } from './words.ts'

const LEASE_MS = 60_000
const LOOK_MS = 500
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

/** To whom a file belongs. */
export interface OwnerOfFile {
  areaId: string
  caseId: string
  runId: string
}

/** A file of a knowledge base belongs to no case. What is read on its pages is encrypted with the key of the file, and goes with it. */
export interface OwnerOfBaseFile {
  areaId: string
  file: Pick<FileRow, 'id' | 'dataKey'>
}

/** A file with pages to read. */
export type GivenPages = { id: string; bytes: Uint8Array } & ({ form: PageForm } | { /** Those in an archive or on an email. The numbers of the pages are those of all papers together. */ papers: readonly Paper[] })

function whereIn(file: GivenPages, page: number): Pick<PageOrder, 'form' | 'page' | 'inside'> {
  if ('form' in file) return { form: file.form, page }
  const found = paperOf(file.papers, page)
  if (!found) throw new Error(`No paper of this file has a page ${page}.`)
  return { form: found.paper.form, page: found.page, inside: found.paper.inside }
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
  /** For a test: so long a page belongs to the program that reads it, unless it says that it still does. */
  leaseMs?: number
}

const fileKey = (keys: RuntimeKeys, { areaId, file }: OwnerOfBaseFile): Uint8Array | null => file.dataKey && keyOf(keys, areaId, file.id, file.dataKey)

export class ReadPages {
  private readonly reader: PageReader
  private readonly leaseMs: number

  constructor(private readonly options: ReadPagesOptions) {
    this.reader = options.reader ?? createPageReader()
    this.leaseMs = options.leaseMs ?? LEASE_MS
  }

  /** These pages of a file, in their order. Those that nobody has read are read now. Rejects when `signal` ends it, and with `NoRoomToRead`. `onKept`: after each page that is done here. */
  async read(owner: OwnerOfFile | OwnerOfBaseFile, file: GivenPages, pages: readonly number[], signal?: AbortSignal, onKept?: () => Promise<void>): Promise<PageOfFile[]> {
    const known = await this.kept(owner, file.id)
    const missing = pages.filter((page) => !known.has(page))
    // the first failure ends the others too, and all of them are over before it is told
    const failed = new AbortController()
    const all = signal ? AbortSignal.any([signal, failed.signal]) : failed.signal
    const next = missing.values()
    const ofOthers: number[] = []
    const lanes = await Promise.allSettled(Array.from({ length: Math.min(AT_ONCE, missing.length) }, async () => {
      try {
        for (const page of next) if (!(await this.readOnce(owner, file, page, all, onKept))) ofOthers.push(page)
        // somebody else reads these, and gives them back when it ends too early
        for (let page = ofOthers.shift(); page !== undefined; page = ofOthers.shift()) while (!(await this.readOnce(owner, file, page, all, onKept))) await pause(this.options.clock, LOOK_MS, all)
      } catch (error) {
        failed.abort(error)
        throw error
      }
    }))
    const broken = lanes.find((lane) => lane.status === 'rejected')
    signal?.throwIfAborted()
    if (broken) throw failed.signal.reason
    const now = missing.length === 0 ? known : await this.kept(owner, file.id)
    return pages.flatMap((page) => now.get(page) ?? [])
  }

  /** What was read of a file up to now, by the number of the page. */
  async kept(owner: Pick<OwnerOfFile, 'areaId' | 'caseId'> | OwnerOfBaseFile, fileId: string): Promise<Map<number, PageOfFile>> {
    const { store, keys } = this.options
    const { areaId } = owner
    const { rows, key } = await store.inArea(areaId, async (tx) => ({ rows: await listReadPages(tx, fileId), key: 'file' in owner ? fileKey(keys, owner) : await readCaseKey(keys, tx, owner) }), 'pages.kept')
    return new Map(rows.filter(({ state }) => state !== 'reading').map((row) => [row.page, openPage(areaId, row, key)]))
  }

  /** Reads the page, unless it is read already. False: somebody else reads it now. */
  private async readOnce(owner: OwnerOfFile | OwnerOfBaseFile, file: GivenPages, page: number, signal: AbortSignal, onKept?: () => Promise<void>): Promise<boolean> {
    const { store, clock, languagesOf } = this.options
    const { areaId } = owner
    const runId = 'file' in owner ? null : owner.runId
    const { id: fileId, bytes } = file
    signal.throwIfAborted()
    const now = clock.now()
    let was = new Date(now.getTime() + this.leaseMs)
    const tries = await store.inArea(areaId, (tx) => takePage(tx, { fileId, page, runId, now, busyUntil: was }), 'pages.take')
    if (tries === null) {
      const row = await store.inArea(areaId, (tx) => getReadPage(tx, fileId, page), 'pages.look')
      return row !== null && row.state !== 'reading'
    }
    if (tries > MOST_TRIES) {
      await this.put(owner, fileId, page, { state: 'failed', why: 'too_much', at: now })
      await onKept?.()
      return true
    }

    const lost = new AbortController()
    let renewing: Promise<void> = Promise.resolve()
    const holding = setInterval(() => {
      renewing = renewing.then(async () => {
        const busyUntil = new Date(clock.now().getTime() + this.leaseMs)
        if (await store.inArea(areaId, (tx) => keepPage(tx, { fileId, page, was, busyUntil }), 'pages.keep')) was = busyUntil
        else lost.abort(new Error('Somebody else reads this page now.'))
      }).catch(() => {}) // the database is away: until the end of our time, the page is ours
    }, this.leaseMs / 3)
    let isKept = false
    try {
      const { codes, folder } = languagesOf(areaId)
      const answer = await this.reader.read(bytes, { ...whereIn(file, page), languages: codes, languageFolder: folder }, AbortSignal.any([signal, lost.signal]))
      if (!answer.ok && answer.why === 'no_room') throw new NoRoomToRead()
      const at = clock.now()
      await this.put(owner, fileId, page, answer.ok ? { ...answer.read, state: 'found', at } : { state: 'failed', why: answer.why, at })
      isKept = true
      await onKept?.()
      return true
    } catch (error) {
      // another program has the page now
      if (!lost.signal.aborted || signal.aborted) throw error
      return false
    } finally {
      clearInterval(holding)
      await renewing
      // when nobody hears of it, its time ends by itself
      if (!isKept) await store.inArea(areaId, (tx) => letGoOfPage(tx, { fileId, page, was }), 'pages.release').catch(() => {})
    }
  }

  private async put(owner: OwnerOfFile | OwnerOfBaseFile, fileId: string, page: number, found: (KeptPage & { state: 'found'; isBlank: boolean; at: Date }) | Extract<PageFound, { state: 'failed' }>): Promise<void> {
    const { store, keys } = this.options
    const { areaId } = owner
    await store.inArea(areaId, async (tx) => {
      if (found.state === 'failed') return putPage(tx, { fileId, page }, found)
      const { at, isBlank, width, height, angle, certainty, lines } = found
      if (isBlank) return putPage(tx, { fileId, page }, { state: 'blank', at })
      const key = 'file' in owner ? fileKey(keys, owner) : await openCaseKey(keys, tx, owner, unwrapCaseKey)
      if (key === null) throw new Error(`The ${'file' in owner ? 'file' : 'personal data of this case'} was deleted, so nothing new is kept for it.`)
      return putPage(tx, { fileId, page }, { state: 'read', at, certainty, ...countOf({ lines }), content: sealPage(key, { areaId, fileId, page }, { width, height, angle, certainty, lines }) })
    }, 'pages.put')
  }
}

