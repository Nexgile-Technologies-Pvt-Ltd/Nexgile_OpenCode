/**
 * One reading of a place in a document system (KBS-8): what is there, who may read it, and then the text of what is new.
 *
 * - The listing comes first, page by page. Where the system says what has changed, only that is listed; the place where the next listing begins is kept with what this one has found.
 * - A file is read again when its version is another one. One that was only moved or shared with others keeps its text, and gets its new folder, address and readers.
 * - The rights of a document stand beside it before its text is here. So there is no moment in which somebody finds one that is not for them.
 * - Whoever goes on after a program was killed goes on with the next page, and with the next file.
 */
import { createHash, type Hash } from 'node:crypto'
import { type KindWord, wordOfType } from '@nexgile/agent-spec/file-kinds'
import { ConnectorError, type ShortQuestion, type SourceReader } from '@nexgile/document-systems/connector'
import { BusyProblem, ConnectionProblem } from '@nexgile/document-systems/problems'
import type { OpensSystems, OpenSystem } from './document-system.ts'
import type { Clock, JsonObject } from '../contracts/index.ts'
import type { Sealer } from '../content-checks/seal.ts'
import { type Files, nameOfPage } from '../files/index.ts'
import {
  type AreaTx, beginListing, closedFiles, dropNodes, dropOldFolders, type FileGiver, type FileToAsk, filesThere, filesToAskRights, filesOfOldGroups, filesToRead, type FileToRead, foldersOfSource, getBase, getListing, getSource, holdReading, markShared, keepReadFiles, type ListingRow, markerOfSource, openToAll, pagesBesideBase, type ReadOfFile,
  saveFileRead, saveListed, type SealedMarker, setMark, type SourceRow, type Store, storeNodes, takePagesAgain, type WantedFile, wantFiles,
} from '../store/index.ts'
import { PASSING } from './choosing.ts'
import { eachAtOnce, GivenUp, endingOf, type Ended, LONGEST_READING_MS, Rest, Taken, type Work } from './ending.ts'
import { keepFile, keepLarge } from './keep-file.ts'
import { nodesOfSource } from './nodes.ts'
import type { PageReader } from './page-reader.ts'
import type { SourceRights } from './rights.ts'
import { aboutMarker, folderWords, isSystem, itemOf, linesOf, markOfDigest, markOfVersion, namesOf, placedFiles, systemOf, type SystemSource } from './there.ts'

/** Files of a source, at the most. */
export const MOST_FILES = 50_000
const FILES_AT_ONCE = 4
/** What they list has the folders in it. */
const HAS_FOLDERS: ReadonlySet<string> = new Set(['sharepoint', 'google_drive'])
const TAKEN_AT_ONCE = 40
/** A base reads no text in them, so nobody loads a film of a gigabyte to find that out. Of all others the content says what they are. */
const NO_TEXT: ReadonlySet<KindWord> = new Set(['picture', 'sound', 'film', 'program'])
const RIGHTS_AT_ONCE = 100
/** With so many files at the most, a person who wants a reading gets the rights of all of them anew. */
const MOST_ASKED_ANEW = 500
/** Of the groups that are read again with each reading. */
const MOST_ROUNDS = 20
/** After so many files in a row for which the system had no answer, it is asked whether it is there. */
const MOST_ERRORS = 5
/** And after so many it is left alone, whatever it says. */
const MOST_BROKEN = 50
/** A listing of one page: the system can take its time with a large drive. */
const LIST_WITHIN_MS = 120_000
const READ_WITHIN_MS = 300_000
const MOST_BEGINNINGS = 3
const KEEP_FILES_EVERY_MS = 600_000
const KEEP_FILES_MS = 86_400_000

export interface SystemParts {
  store: Store
  clock: Pick<Clock, 'now'>
  files: Pick<Files, 'begin' | 'receive' | 'drop' | 'mostOf'>
  /** Makes Markdown of a page, in a process of its own. */
  reader: PageReader
  systems: OpensSystems
  rights: SourceRights
  sealer: Pick<Sealer, 'seal' | 'open'>
  /** Tests: fewer files than usual. */
  mostFiles?: number
}

export const readSystem = (parts: SystemParts, work: Work): Promise<Ended> => endingOf(parts, work, () => new SystemReading(parts, work).run())

class SystemReading {
  private source!: SourceRow
  private settings!: SystemSource
  private system!: OpenSystem
  private keptAt = 0
  /** So many files the source knows. */
  private known = 0
  private lost = 0
  /** How many of them there were when the system was asked last whether it is there. */
  private lostBefore = 0
  /** Files that got no answer since the system has given its last one. When it turns out to be away, nothing is wrong with them, and they are read after the rest. */
  private unanswered: string[] = []
  private readonly giver: FileGiver

  constructor(private readonly parts: SystemParts, private readonly work: Work) {
    this.giver = { kind: 'connection', id: `source:${work.reading.source}` }
  }

  private inArea<T>(name: string, run: (tx: AreaTx) => Promise<T>): Promise<T> {
    return this.parts.store.inArea(this.work.areaId, run, `sources.${name}`)
  }

  async run(): Promise<void> {
    const { reading, signal, areaId } = this.work
    const source = await this.inArea('get', (tx) => getSource(tx, reading.source))
    if (!source) throw new Taken()
    this.source = source
    this.settings = systemOf(source.settings)
    this.system = await this.asked(() => this.parts.systems.open(areaId, this.settings.connection, { signal, isByItself: true }))
    // somebody has made the connection one to another system
    if (this.system.system !== source.kind) throw new GivenUp('connection', null)
    await this.list()
    await this.want()
    await this.askRights()
    await this.readFiles()
  }

  /** A new one for each part of the work: it keeps what it was told, such as a file that somebody has locked meanwhile. */
  private readerNow(): SourceReader {
    try {
      return this.system.reader(this.settings.settings, nodesOfSource(this.parts.store, this.work.areaId, this.source.id))
    } catch (error) {
      throw this.problemOf(error)
    }
  }

  /** Before each step: the reading is still ours, and nobody has said stop. */
  private async goesOn(): Promise<void> {
    const { signal, reading } = this.work
    signal.throwIfAborted()
    if (this.parts.clock.now().getTime() - reading.begunAt.getTime() > LONGEST_READING_MS) throw new GivenUp('too_long', null)
    if (await this.work.isStopped()) throw new Taken()
  }

  /** What went wrong at the system, as this reading ends with it. What is no problem of the system goes on as it is. */
  private problemOf(error: unknown): unknown {
    const said = this.system?.problem()?.code ?? null
    if (error instanceof ConnectorError) {
      switch (error.code) {
        case 'throttled': return new Rest('busy', null, waitOf(error.retryAfter, this.parts.clock.now()), this.unanswered)
        case 'unavailable': return new Rest('no_answer', said, null, this.unanswered)
        case 'unauthorized': return new GivenUp('refused', said)
        case 'place_gone': case 'not_found': return new GivenUp('place_gone', null)
        case 'marker_expired': return error
        default: return new GivenUp('refused', error.code)
      }
    }
    if (error instanceof BusyProblem) return new Rest('busy', null, waitOf(error.retryAfter, this.parts.clock.now()), this.unanswered)
    if (error instanceof ConnectionProblem) return PASSING.has(error.code) ? new Rest('no_answer', error.code, null, this.unanswered) : new GivenUp(error.code === 'places_closed' ? 'connection' : 'refused', error.code)
    return error
  }

  private async asked<T>(work: () => Promise<T>): Promise<T> {
    try {
      return await work()
    } catch (error) {
      this.work.signal.throwIfAborted()
      throw this.problemOf(error)
    }
  }

  /**
   * After files without a good answer: whether they are broken, or the system is away. Some in a row may be broken while it answers a question about the place. Those that were broken yesterday
   * come together today, because the others have not changed, and they must not keep the source from being read.
   */
  private async isOfTheFiles(): Promise<boolean> {
    if (this.lost < this.lostBefore) this.lostBefore = 0
    if (this.lost - this.lostBefore < MOST_ERRORS) return true
    if (this.lost >= MOST_BROKEN) return false
    this.lostBefore = this.lost
    try {
      await this.system.places.choose(this.settings.place, { signal: AbortSignal.any([this.work.signal, AbortSignal.timeout(READ_WITHIN_MS)]) })
      this.unanswered = []
      return true
    } catch {
      this.work.signal.throwIfAborted()
      return false
    }
  }

  // --- What is there ----------------------------------------------------------------------------------------------------------------------------

  private about(): readonly string[] {
    return aboutMarker(this.work.areaId, this.source.id)
  }
  /** Null: its key is gone, or it was never written. Then everything is listed. */
  private markerIn(sealed: SealedMarker | null): string | null {
    try {
      return sealed && this.parts.sealer.open(sealed, this.about())
    } catch {
      return null
    }
  }

  private async list(): Promise<void> {
    const { reading, held, signal } = this.work
    let row = await this.inArea('listing', (tx) => getListing(tx, this.source.id, reading.number))
    if (row?.isListed) return
    const reader = this.readerNow()
    if (!row && reader.short) await this.keepMark(reader.short)
    row ??= await this.beginning(reading.fromNew ? null : await this.inArea('marker', (tx) => markerOfSource(tx, this.source.id)))
    for (let beginnings = 1; ; ) {
      await this.goesOn()
      let marker = this.markerIn(row.marker)
      // the key with which its place was written down is gone
      if (row.marker !== null && marker === null) [row, marker] = [await this.beginning(null), null]
      const now: ListingRow = row
      let page: Awaited<ReturnType<SourceReader['changes']>>
      try {
        page = await this.asked(() => reader.changes(marker, { runId: now.listing, signal: AbortSignal.any([signal, AbortSignal.timeout(LIST_WITHIN_MS)]) }))
      } catch (error) {
        if (!(error instanceof ConnectorError)) throw error
        // the system has forgotten where the last listing was, or something has changed that says nothing about what is below it: once more, everything
        if (beginnings++ >= MOST_BEGINNINGS) throw new Rest('no_answer', error.code, null, [])
        row = await this.beginning(null)
        continue
      }
      const { files, folders, shared, gone } = linesOf(page.items)
      const nameOf = this.nameOf()
      const next = page.marker === null ? null : this.sealed(page.marker)
      const isOurs = await this.inArea('listed', async (tx) => {
        if (!(await saveListed(tx, held, { listing: now.listing, files: files.map((there) => ({ address: nameOf(there.id), there })), gone: gone.map(nameOf), marker: next, isLast: !page.more }, this.work.until()))) return false
        await dropNodes(tx, this.source.id, { ids: gone.filter((id) => !folders.some((folder) => folder.id === id)) })
        await storeNodes(tx, this.source.id, now.listing, folders.map((folder) => ({ ...folder, kind: 'folder' as const })))
        // a listing of everything says it of everything
        if (!now.isFull) await markShared(tx, this.source.id, now.listing, shared)
        // the others of a system with a tree of pages go when it is chosen from
        if (now.isFull && !page.more && HAS_FOLDERS.has(this.source.kind)) await dropOldFolders(tx, this.source.id, now.listing)
        return true
      })
      if (!isOurs) throw new Taken()
      if (!page.more) return
      if (next === null) throw new TypeError('A listing that goes on says where.')
      row = { ...row, marker: next }
    }
  }

  /** Where things are before anybody lists them: what is changed while this goes on is newer than that. */
  private async keepMark(short: ShortQuestion): Promise<void> {
    if (!this.source.atOnce) return
    let mark: string | null = null
    try {
      mark = await short.mark({ signal: AbortSignal.any([this.work.signal, AbortSignal.timeout(READ_WITHIN_MS)]) })
    } catch {
      // the listing says better what is wrong
      this.work.signal.throwIfAborted()
    }
    await this.inArea('mark', (tx) => setMark(tx, this.source.id, mark === null ? null : this.sealed(mark)))
  }

  private sealed(marker: string): SealedMarker {
    return this.parts.sealer.seal(marker, this.about())
  }
  private async beginning(marker: SealedMarker | null): Promise<ListingRow> {
    const isFull = marker === null || this.markerIn(marker) === null
    const row = { listing: Bun.randomUUIDv7(), marker: isFull ? null : marker, isFull }
    if (!(await this.inArea('begin_listing', (tx) => beginListing(tx, this.work.held, row, this.work.until())))) throw new Taken()
    return { ...row, isListed: false }
  }
  private nameOf(): (id: string) => string {
    if (!isSystem(this.source.kind)) throw new TypeError(`${this.source.kind} is no document system.`)
    return namesOf(this.source.kind, this.settings)
  }

  // --- What of it belongs to the source ---------------------------------------------------------------------------------------------------------

  private async want(): Promise<void> {
    const { reading, held } = this.work
    await this.goesOn()
    await this.inArea('want', async (tx) => {
      const base = await getBase(tx, this.source.base, { holds: true })
      if (!base || !(await holdReading(tx, held, this.work.until()))) throw new Taken()
      const known = await pagesBesideBase(tx, base, this.source)
      this.known = known.length
      // another program had it already
      if (known.some((page) => page.reading === reading.number)) return
      // somebody has gone back to a version with it, or its owner has refused that it goes
      await takePagesAgain(tx, this.source.id, known.filter(({ hasDocument, isLeftOut }) => hasDocument && isLeftOut).map(({ address }) => address))
      const byName = new Map(known.map((page) => [page.address, page]))
      const nameOf = this.nameOf()
      const mostOfAFile = this.parts.files.mostOf(this.work.areaId)
      const listing = (await getListing(tx, this.source.id, reading.number))?.listing
      const folders = (await foldersOfSource(tx, this.source.id)).map(({ sharedIn, ...folder }) => ({ ...folder, isSharedAnew: sharedIn !== null && sharedIn === listing }))
      const { files, hasPlace } = placedFiles((await filesThere(tx, this.source.id)).map(({ there }) => there), folders, this.settings.topFolder)
      if (!hasPlace) throw new GivenUp('place_gone', null)
      const wanted = files.flatMap((file): Array<WantedFile & { hasDocument: boolean }> => {
        const address = nameOf(file.id)
        const page = byName.get(address)
        const hasDocument = page?.hasDocument ?? false
        // a person has taken it out
        if (page?.isLeftOut && !hasDocument) return []
        const mark = markOfVersion(file)
        const why = file.leftOut ?? (NO_TEXT.has(wordOfType(file.type)) ? 'unsupported_type' : null) ?? (file.size !== null && file.size > mostOfAFile ? 'too_large' : file.size === 0 ? 'empty_file' : null)
        const said = why !== null ? 'other' : mark !== null && page !== undefined && page.stands === mark ? 'same' : null
        return [{ address, title: file.title, url: file.url, folder: folderWords(file.folder), said, why, mark: mark ?? '', isSharedAnew: file.isSharedAnew, hasDocument }]
      })
      // those that are here already stay, when there is more than a source may have
      const most = this.parts.mostFiles ?? MOST_FILES
      const chosen = wanted.length <= most ? wanted : [...wanted.filter((one) => one.hasDocument), ...wanted.filter((one) => !one.hasDocument)].slice(0, most)
      if (!(await wantFiles(tx, held, chosen, { isCut: chosen.length < wanted.length }, this.work.until()))) throw new Taken()
    })
  }

  // --- Who may read it --------------------------------------------------------------------------------------------------------------------------

  private async askRights(): Promise<void> {
    const { areaId, reading, held, signal } = this.work
    if (this.settings.rights === 'base') return this.inArea('open', async (tx) => {
      const base = await getBase(tx, this.source.base, { holds: true })
      if (!base || !(await holdReading(tx, held, this.work.until()))) throw new Taken()
      await openToAll(tx, base, this.source.id)
    })
    // `isAgain`: they are closed already. If they stay so, that is no reason to read nothing
    const ask = async (files: readonly FileToAsk[], isAgain = false): Promise<void> => {
      for (let left = files; left.length > 0; ) {
        await this.goesOn()
        const answer = await this.asked(() => this.parts.rights.ask(areaId, this.source, left, { signal, since: reading.begunAt, held: { reading: held, until: this.work.until() } }))
        if (answer === 'taken') throw new Taken()
        const { asked, broken, stopped } = answer
        this.lost = asked.size > 0 ? 0 : this.lost + broken.size
        if (stopped && (stopped.code !== 'unavailable' || !(await this.isOfTheFiles()))) {
          if (isAgain && stopped.code === 'unavailable') break
          throw this.problemOf(stopped)
        }
        left = left.filter(({ address }) => !asked.has(address) && !broken.has(address))
      }
    }
    // whoever presses "Read now" has often changed a right a moment ago, and not every system names what has other readers now
    const isAll = reading.fromNew || (reading.askedBy.kind !== 'system' && this.known <= MOST_ASKED_ANEW)
    for (let after = 0; ; ) {
      await this.goesOn()
      const files = await this.inArea('rights_next', (tx) => filesToAskRights(tx, this.source.id, reading.number, { from: reading.begunAt, isAll, after, limit: RIGHTS_AT_ONCE }))
      if (files.length === 0) break
      await ask(files)
      after = files.at(-1)!.place
    }
    const closed = await this.inArea('rights_closed', (tx) => closedFiles(tx, this.source.id, reading.number, reading.begunAt, RIGHTS_AT_ONCE))
    if (closed.length > 0) await ask(closed, true)
    this.lost = 0
    for (let round = 0; round < MOST_ROUNDS; round++) {
      await this.goesOn()
      const files = await this.inArea('rights_groups', (tx) => filesOfOldGroups(tx, this.source.id, reading.number, reading.begunAt, RIGHTS_AT_ONCE))
      if (files.length === 0) return
      await ask(files)
    }
  }

  // --- The texts --------------------------------------------------------------------------------------------------------------------------------

  private async readFiles(): Promise<void> {
    const { reading, held, signal } = this.work
    for (;;) {
      await this.goesOn()
      const now = this.parts.clock.now().getTime()
      if (now - this.keptAt > KEEP_FILES_EVERY_MS) {
        this.keptAt = now
        await this.inArea('keep_files', async (tx) => {
          if (!(await holdReading(tx, held, this.work.until()))) throw new Taken()
          await keepReadFiles(tx, this.source.id, new Date(now + KEEP_FILES_MS))
        })
      }
      const files = await this.inArea('next', (tx) => filesToRead(tx, this.source.id, reading.number, TAKEN_AT_ONCE))
      if (files.length === 0) return
      const reader = this.readerNow()
      await eachAtOnce(files, FILES_AT_ONCE, signal, (file, within) => this.read(reader, file, within))
    }
  }

  private async read(reader: SourceReader, file: FileToRead, signal: AbortSignal): Promise<void> {
    if (await this.work.isStopped()) throw new Taken()
    const read = await this.fileOf(reader, file, signal)
    const { files } = this.parts
    const { areaId, held } = this.work
    let isIn = false
    try {
      isIn = await this.inArea('file', (tx) => saveFileRead(tx, held, file.address, read, this.work.until()))
    } finally {
      if (!isIn && read.said === 'page') await files.drop(areaId, read.file, this.giver).catch(() => {})
    }
    if (!isIn) throw new Taken()
  }

  private async fileOf(reader: SourceReader, { address, there, brought }: FileToRead, signal: AbortSignal): Promise<ReadOfFile> {
    const { files } = this.parts
    const { areaId } = this.work
    const most = files.mostOf(areaId)
    // of a file that goes into the store while it comes: whose fault it was when it did not get there
    const line: Line = { isBroken: false }
    let isKept = false
    let got: { bytes: Uint8Array | { kept: string; digest: string } | { why: string } | null; version: string | null; type: string; changedOn: Date | null; madeOn: Date | null }
    try {
      const { body, version, modifiedAt, createdAt, contentType } = await reader.read(itemOf(there), { signal: AbortSignal.any([signal, AbortSignal.timeout(READ_WITHIN_MS)]) })
      got = { bytes: null, version: version === undefined ? there.version : version, type: contentType ?? there.type, changedOn: modifiedAt ?? (there.at === null ? null : new Date(there.at)), madeOn: createdAt ?? null }
      const { head, rest } = await beginOf(body)
      if (rest === null) got.bytes = head
      else {
        const known = markOfVersion({ ...there, version: got.version, type: got.type })
        if (known !== null && known === brought) {
          await rest.return(undefined).catch(() => {})
          got.bytes = head
        } else if (got.type === 'text/html') got.bytes = await allOf(head, rest, Math.min(most, MOST_OF_A_PAGE))
        else {
          const digest = createHash('sha256')
          isKept = true
          const kept = await keepLarge(files, areaId, this.giver, { name: there.name, type: got.type, bytes: seen(head, rest, digest, line), most })
          got.bytes = typeof kept === 'string' ? { kept, digest: digest.digest('hex') } : kept
        }
      }
      this.lost = 0
      this.unanswered = []
    } catch (error) {
      signal.throwIfAborted()
      if (isKept && !line.isBroken) throw error
      if (error instanceof ConnectorError && isOfTheFile(error)) return { said: error.code === 'not_found' ? 'gone' : 'other', why: error.code }
      // one file can be broken there while all the others are fine
      if (error instanceof ConnectorError ? error.code === 'unavailable' : !(error instanceof ConnectionProblem)) {
        this.lost++
        this.unanswered.push(address)
        if (await this.isOfTheFiles()) return { said: 'broken', why: error instanceof ConnectorError ? 'status' : 'connection' }
      }
      throw error instanceof ConnectorError || error instanceof ConnectionProblem ? this.problemOf(error) : new Rest('no_answer', 'connection', null, this.unanswered)
    }
    const { bytes, version, type } = got
    if (bytes === null) return { said: 'other', why: 'too_large' }
    if ('why' in bytes) return { said: 'other', why: bytes.why }
    const now = { ...there, version, type }
    const made = got.madeOn && { madeAt: got.madeOn.toISOString() }
    if ('kept' in bytes) {
      const mark = markOfVersion(now) ?? markOfDigest(now, bytes.digest)
      if (brought !== mark) return { said: 'page', file: bytes.kept, mark, version, changedOn: got.changedOn, marks: [], about: { isFile: true, ...made } }
      await files.drop(areaId, bytes.kept, this.giver).catch(() => {})
      return { said: 'same', mark }
    }
    if (bytes.length === 0) return { said: 'other', why: 'empty_file' }
    const mark = markOfVersion(now) ?? markOfDigest(now, createHash('sha256').update(bytes).digest('hex'))
    if (brought === mark) return { said: 'same', mark }
    const page = await this.textOf(there, type, bytes, signal)
    if ('why' in page) return { said: 'other', why: page.why }
    const file = await keepFile(this.parts.files, this.work.areaId, this.giver, page)
    if (typeof file !== 'string') return { said: 'other', why: file.why }
    return { said: 'page', file, mark, version, changedOn: got.changedOn, marks: page.marks, about: { ...page.about, ...made } }
  }

  /** A page comes as HTML, and goes into the base as every page of a website: without what nobody sees, with its headings, and with the signs of an order to a model. */
  private async textOf(there: { name: string; url: string | null }, type: string, bytes: Uint8Array, signal: AbortSignal): Promise<{ name: string; type: string; bytes: Uint8Array; marks: string[]; about: JsonObject } | { why: string }> {
    if (type !== 'text/html') return { name: there.name, type, bytes, marks: [], about: { isFile: true } }
    const read = await this.parts.reader(bytes, { address: there.url ?? 'https://localhost/', charset: 'utf-8' }, signal)
    if (!read) return { why: 'unreadable' }
    if (!/[\p{L}\p{N}]/u.test(read.text)) return { why: read.hasPictures ? 'pictures' : 'empty_file' }
    return {
      name: nameOfPage(there.name), type: 'text/markdown', bytes: new TextEncoder().encode(read.text.startsWith('---') ? `\n${read.text}` : read.text), marks: read.marks,
      about: { notes: read.notes, noticed: read.noticed, anchors: read.anchors } as unknown as JsonObject,
    }
  }
}

const OF_THE_SOURCE: ReadonlySet<string> = new Set(['unauthorized', 'unavailable', 'throttled', 'marker_expired', 'place_gone'])
const isOfTheFile = ({ code }: ConnectorError): boolean => !OF_THE_SOURCE.has(code)

/** How long the system wants to be left alone: seconds, or a date. */
export function waitOf(retryAfter: string | null, now: Date): number | null {
  if (retryAfter === null) return null
  const seconds = /^\d{1,6}$/.test(retryAfter.trim()) ? Number(retryAfter) * 1000 : Date.parse(retryAfter) - now.getTime()
  return Number.isFinite(seconds) && seconds > 0 ? seconds : null
}

/** More of a file does not lie in the memory: it goes to the other files of the area as it comes. */
const MOST_IN_MEMORY = 4 * 1024 * 1024
/** A page that a system gives as HTML is read here, and no page of people has more. */
const MOST_OF_A_PAGE = 50 * 1024 * 1024
type Pieces = AsyncIterator<Uint8Array, unknown, undefined> & { return(value?: unknown): Promise<unknown> }

/** `rest` null: `head` is all of it. */
async function beginOf(body: ReadableStream<Uint8Array>): Promise<{ head: Uint8Array; rest: Pieces | null }> {
  const rest = (body as unknown as AsyncIterable<Uint8Array>)[Symbol.asyncIterator]() as Pieces
  const pieces: Uint8Array[] = []
  let size = 0
  while (size <= MOST_IN_MEMORY) {
    const { done, value } = await rest.next()
    if (done) return { head: Buffer.concat(pieces), rest: null }
    size += value.byteLength
    pieces.push(value)
  }
  return { head: Buffer.concat(pieces), rest }
}
/** Null: there are more than `most`. */
async function allOf(head: Uint8Array, rest: Pieces, most: number): Promise<Uint8Array | null> {
  const pieces = [head]
  let size = head.length
  for (let next = await rest.next(); !next.done; next = await rest.next()) {
    size += next.value.byteLength
    if (size > most) {
      await rest.return(undefined).catch(() => {})
      return null
    }
    pieces.push(next.value)
  }
  return Buffer.concat(pieces)
}
interface Line { isBroken: boolean }
/** Whoever takes no more of it closes the line to the system. */
async function* seen(head: Uint8Array, rest: Pieces, digest: Hash, line: Line): AsyncGenerator<Uint8Array> {
  const goOn = () => rest.next().catch((error) => {
    line.isBroken = true
    throw error
  })
  let isOver = false
  try {
    digest.update(head)
    yield head
    for (let next = await goOn(); !next.done; next = await goOn()) {
      digest.update(next.value)
      yield next.value
    }
    isOver = true
  } finally {
    if (!isOver && !line.isBroken) await rest.return(undefined).catch(() => {})
  }
}
