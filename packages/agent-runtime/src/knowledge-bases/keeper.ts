/**
 * Reads the documents that people and programs bring to the knowledge bases, and makes the next version when all of a change are read.
 *
 * - Several Runtimes with one database share the work, document by document. What one of them holds is given to nobody else until it says
 *   nothing any more.
 * - Restart: a document that was being read is read again from its beginning, and stands nowhere before that. The documents of a change come
 *   into the next version all at once.
 * - Repeat: the same change makes one version. The same text under the same name makes none.
 * - Settings that need another index (KBS-4, `rebuild.ts`) have every document read once more. That is done when nothing else waits.
 * - Scans and photos (KBS-10): a page takes seconds to recognise, so these documents wait in a line of their own, and one after another is read
 *   beside the others. Each page is kept when it is read, so a long scan goes on after a stop.
 */
import { highestClass } from '@nexgile/agent-spec/classes'
import { plainType, TYPES } from '@nexgile/agent-spec/file-kinds'
import { PICTURE_TYPES } from '@nexgile/text-recognition/picture'
import { Ones, pause } from '../clock/index.ts'
import { type Clock, NotNow } from '../contracts/index.ts'
import { cannotRead, createDocumentReader, type Cutting, type DocumentReader, FORM_BY_TYPE, formOf, isInPart, readAny, readerTypeOf, type WholeFile, withoutPictures } from '../documents/index.ts'
import type { OwnDays } from '../documents/whole/own-days.ts'
import { FileLost, type Files } from '../files/index.ts'
import { allOf, type GivenBytes } from '../own-process/index.ts'
import { NoRoomToRead, type PageOfFile, papersOfPicture, papersWithPictures, picturesOn, type ReadPages, recognise, seenOn } from '../recognition/index.ts'
import { addAreaEvent } from '../record/index.ts'
import { putDocument } from '../search/index.ts'
import {
  asOpened, classesOfCases, classesOfFiles,
  type EndedChange, type FileRow, finishChange, forgetOldVersions, getBase, getFile, getVersion, holdItem, type ItemRow, cutOf, itemHasPictures, itemWaitsBehind, itemRead, itemUnreadable, itemWentOn, keepBase, lastOf, letAnswer, letGoItems, listBases, listBasesToFinish, type RereadRow, startOfOldestRun, type Store, takeItem,
} from '../store/index.ts'
import { HeldIn, type WhereWaits, whereWaits } from '../waiting/index.ts'
import { writable } from './fields.ts'
import { splitHead } from './head.ts'
import { whileHeld } from './held.ts'
import { saidOfDays } from './days.ts'
import { actorOf, ofVersion } from './of-version.ts'
import { tellSteps, type TellsRuns } from './from-runs.ts'
import { tellBaseOwners } from './owners.ts'
import { cuttingOf, daysOf, type LeftOut, noteSeen, Rebuilds, withPage } from './rebuild.ts'
import { titleOf } from './words.ts'

/** Without a bell, so often somebody looks for what another Runtime has taken in, or has left behind. */
const LOOK_EVERY_MS = 5_000
const HELD_MS = 60_000
/** Documents of one area at the same time. The process that reads takes no more than three. */
const AT_ONCE = 3
/** A look for viruses takes seconds. */
const LOOKED_WITHIN_MS = 30_000
/** Nobody could look into the file: so long somebody waits before the next one tries. */
const LOOK_AGAIN_MS = 30_000
/** So many programs have ended while they read it, and none has kept a page of it. The next one would, too. */
const MOST_TRIES = 5
/** Of a document with pages to recognise. Each page counts its own attempts, and is left out after five: that has to come before the whole document is given up. */
const MOST_TRIES_WITH_PICTURES = 2 * MOST_TRIES
/** So many pages of one document are recognised, which takes an hour. */
export const MOST_PICTURES = 1_000
/** After so many the reader looks whether it may still go on. */
const PICTURES_AT_ONCE = 20
const CLEAN_EVERY_MS = 3_600_000
const DAY_MS = 86_400_000

export interface BaseKeeperParts {
  store: Store
  clock: Clock
  files: Pick<Files, 'whenLookedAt' | 'opened'>
  /** The areas in which knowledge bases are switched on. */
  areas(): readonly string[]
  /** Somebody has stopped the area, or everything: then nothing new answers in it. */
  isStopped(areaId: string): Promise<boolean>
  log: { info(event: string, details: Record<string, string | number>): void; warn(event: string, details: Record<string, string | number>): void }
  /** There are new documents, which the search by meaning has to read. */
  onRead?(areaId: string): void
  reader?: DocumentReader
  /** The area reads Excel, PowerPoint, emails and more too (FIL-3). */
  readsEveryKind?(areaId: string): boolean
  /** Who recognises the text of scans and photos, on this machine, for the areas that read every kind. Left out: nobody does, and their text is missing. */
  pictures?: Pick<ReadPages, 'read' | 'kept'>
  /** The model that makes the vectors of an area. A new index answers once it has them. Null, or left out: there is none. */
  modelOf?(areaId: string): string | null
  /** The tests of a package: there is nobody to ask, and the owner of a base says yes to every new version, as they had to the first one. */
  approves?: true
  /** Tells the runs that wait for their documents. Left out: no run brings any here. */
  engine?: TellsRuns['engine']
  /** Tests: so long nobody else takes what a program holds that says nothing any more. */
  heldMs?: number
}

export class BaseKeeper {
  /** Names this program among those that share the database. */
  private readonly holder = Bun.randomUUIDv7()
  /** Where it has to give something back at its end. */
  private readonly had = new HeldIn()
  private readonly reader: DocumentReader
  private bell = Promise.withResolvers<void>()
  private readonly where: WhereWaits
  private readonly cleaned = new Map<string, number>()
  private readonly heldMs: number
  private readonly rebuilds: Rebuilds
  /** The areas in which a document that is there is read once more. */
  private readonly rereads = new Set<string>()
  /** Those of an area that wait for that one. */
  private readonly withPages = new Map<string, Set<string>>()

  constructor(private readonly parts: BaseKeeperParts) {
    this.reader = parts.reader ?? createDocumentReader()
    this.heldMs = parts.heldMs ?? HELD_MS
    const { store, clock, modelOf = () => null } = parts
    this.where = whereWaits({ store, clock }, 'bases.where', ['items', 'changes', 'rebuilds', 'newPictures', 'fromRuns'])
    this.rebuilds = new Rebuilds({
      store, clock, modelOf, holder: this.holder, heldMs: this.heldMs,
      read: async (areaId, file, cutting, signal) => {
        // the pages of a document that is there are kept, unless the area reads pictures only since then: of these, one at a time
        const isFirst = !this.rereads.has(areaId)
        this.rereads.add(areaId)
        try {
          const found = await this.textOf(areaId, file, cutting, signal, isFirst ? async () => {} : null)
          return found.kind === 'text' ? { kind: 'text', fields: found.fields, parts: found.parts, left: found.left, ...(found.days && { days: found.days }), seen: found.seen } : { kind: found.kind }
        } finally {
          if (isFirst) this.rereads.delete(areaId)
        }
      },
    })
  }

  /** Somebody has brought something: look now. */
  ring(): void {
    this.bell.resolve()
  }

  /** Goes on until the signal ends it, and gives back what it held. */
  async run(signal: AbortSignal): Promise<void> {
    const { areas, clock, store } = this.parts
    const works = new Ones(signal)
    while (!signal.aborted) {
      this.bell = Promise.withResolvers()
      for (const areaId of await this.where.among(areas())) {
        void works.run(`${areaId} runs`, () => this.tellRuns(areaId).catch((err: unknown) => this.said(areaId, err, signal)))
        void works.run(areaId, () => this.texts(areaId, signal).catch((err: unknown) => this.said(areaId, err, signal)))
        void works.run(`${areaId} pictures`, () => this.scans(areaId, signal).catch((err: unknown) => this.said(areaId, err, signal)))
      }
      const over = new AbortController()
      await Promise.race([this.bell.promise, pause(clock, Math.min(LOOK_EVERY_MS, this.heldMs), AbortSignal.any([signal, over.signal])).catch(() => {})])
      over.abort()
    }
    await works.all()
    await this.had.letGo((areaId) => store.inArea(areaId, (tx) => letGoItems(tx, this.holder), 'bases.let_go').then(() => this.rebuilds.letGo(areaId)))
  }

  private said(areaId: string, err: unknown, signal: AbortSignal): void {
    if (!signal.aborted) this.parts.log.warn('knowledge_base_failed', { area: areaId, problem: err instanceof Error ? err.name : 'unknown', code: String((err as { code?: unknown } | null)?.code ?? '') })
  }

  /** All the work that is there for an area now. */
  async round(areaId: string, signal: AbortSignal): Promise<void> {
    await this.texts(areaId, signal)
    await this.scans(areaId, signal)
    await this.tellRuns(areaId)
  }

  /** Also while the area is stopped: a run hears what has happened, and a stop holds it at its own next step. */
  private async tellRuns(areaId: string): Promise<void> {
    const { store, engine, log } = this.parts
    if (engine) await tellSteps({ store, engine, log }, areaId)
  }

  /** The documents whose pages have to be recognised, one after another. */
  private async scans(areaId: string, signal: AbortSignal): Promise<void> {
    const { store, clock, isStopped } = this.parts
    while (!signal.aborted && !(await isStopped(areaId))) {
      const now = clock.now()
      const item = await this.had.take(areaId, store.inArea(areaId, (tx) => takeItem(tx, this.holder, now, new Date(now.getTime() + this.heldMs), { pictures: true }), 'bases.take'))
      if (!item) return
      await this.read(areaId, item, signal)
      await this.finish(areaId)
    }
  }

  private async texts(areaId: string, signal: AbortSignal): Promise<void> {
    const { store, clock, isStopped } = this.parts
    if (await isStopped(areaId)) return
    await this.finish(areaId)
    await this.rebuilds.plan(areaId)
    this.withPages.delete(areaId)
    const over = new AbortController()
    const both = AbortSignal.any([signal, over.signal])
    const next = async (): Promise<void> => {
      while (!both.aborted && !(await isStopped(areaId))) {
        const now = clock.now()
        const item = await this.had.take(areaId, store.inArea(areaId, (tx) => takeItem(tx, this.holder, now, new Date(now.getTime() + this.heldMs)), 'bases.take'))
        if (item) {
          await this.read(areaId, item, both)
          await this.finish(areaId)
          continue
        }
        // whoever brings a document does not wait until all the others are cut in another way
        const again = await this.had.take(areaId, this.rebuilds.take(areaId, this.rereads.has(areaId) ? [...(this.withPages.get(areaId) ?? [])] : []))
        if (again) await this.readAgain(areaId, again, both)
        else if ((await this.rebuilds.plan(areaId)) === 0) return
      }
    }
    const ends = await Promise.allSettled(
      Array.from({ length: AT_ONCE }, () =>
        next().catch((err: unknown) => {
          over.abort()
          throw err
        }),
      ),
    )
    if (signal.aborted) return
    const problem = ends.find((end) => end.status === 'rejected' && !isEnd(end.reason, over.signal))
    if (problem) throw (problem as PromiseRejectedResult).reason
    if (!(await isStopped(areaId))) await this.openRebuilt(areaId)
    await this.clean(areaId)
  }

  // --- One document -------------------------------------------------------------------------------------------------------------------------

  private read(areaId: string, item: ItemRow, outer: AbortSignal): Promise<void> {
    const { store, clock, log, onRead } = this.parts
    const begun = performance.now()
    const hold = (until: Date) => store.inArea(areaId, (tx) => holdItem(tx, item.id, this.holder, until), 'bases.hold')
    return whileHeld({ clock, heldMs: this.heldMs }, outer, { hold, letGo: () => store.inArea(areaId, (tx) => letGoItems(tx, this.holder, item.id), 'bases.let_go') }, async (signal, until) => {
      const settings = (await store.inArea(areaId, (tx) => getBase(tx, item.base), 'bases.settings'))?.settings ?? null
      const found = item.tries > (item.pictures ? MOST_TRIES_WITH_PICTURES : MOST_TRIES) ? ({ kind: 'unreadable', why: 'too_much' } as const) : await this.textOf(areaId, item.file, cuttingOf(settings), signal, item.pictures ? async () => void (await store.inArea(areaId, (tx) => itemWentOn(tx, item.id, this.holder), 'bases.went_on')) : null)
      signal.throwIfAborted()
      if (found.kind === 'later') {
        await store.inArea(areaId, (tx) => letGoItems(tx, this.holder, item.id, new Date(clock.now().getTime() + LOOK_AGAIN_MS)), 'bases.later')
        return
      }
      if (found.kind === 'behind') {
        await store.inArea(areaId, async (tx) => {
          if ((await keepBase(tx, item.base)) && (await holdItem(tx, item.id, this.holder, until()))) await itemWaitsBehind(tx, item, this.holder, found.until, clock.now())
        }, 'bases.behind')
        this.ring()
        return
      }
      if (found.kind === 'pictures') {
        await store.inArea(areaId, (tx) => itemHasPictures(tx, item.id, this.holder), 'bases.pictures')
        this.ring()
        return
      }
      const parts = found.kind === 'text' ? found.parts.length : 0
      const isIn = await store.inArea(areaId, async (tx) => {
        // it can have been taken out, or another program has it by now
        if (!(await keepBase(tx, item.base)) || !(await holdItem(tx, item.id, this.holder, until()))) return false
        const base = (await getBase(tx, item.base))!
        if (found.kind === 'unreadable') await itemUnreadable(tx, base, item, found.why)
        else {
          const { file, left, parts } = found
          const set = writable(item.fields ?? {})
          // what somebody has said wins over what the file says about itself
          const fields = { ...found.fields, ...set }
          const before = (await lastOf(tx, base, [item.name], item.change)).get(item.name)
          const about = { address: item.address, ...daysOf(item, found.days, before?.madeOn ?? null), version: '', ...withPage(left, item.about), file: file.id, type: file.type, bytes: file.size, source: item.source, fields, set, ...(item.about && { page: item.about }), ...(item.kept && { kept: item.kept }) }
          const title = item.title ?? found.title ?? before?.title ?? titleOf(file.name)
          // with settings that came while it was read, `finishChange` has it read once more
          // what a step has written has the class of its case also when no word of a marking stands in it
          const ofCase = item.kept?.case === undefined ? undefined : (await classesOfCases(tx, [item.kept.case])).get(item.kept.case)
          const document = await putDocument(tx, base.shelf, { name: item.name, title, about, parts }, clock.now(), { fromEdition: null, fields, cut: cutOf(settings), class: highestClass([(await classesOfFiles(tx, [file.id]))[0]?.class, ofCase]) })
          await itemRead(tx, item.id, document)
          await noteSeen(tx, document, file.id, found.seen)
        }
        return true
      }, 'bases.read')
      if (!isIn) return
      if (found.kind === 'text') onRead?.(areaId)
      log.info('base_document_read', { area: areaId, base: item.base, change: item.change, item: item.id, parts, ...(found.kind === 'text' && found.left.recognised && { pictures: found.left.recognised.pages }), ...(found.kind === 'unreadable' && { why: found.why }), ms: Math.round(performance.now() - begun) })
    })
  }

  private readAgain(areaId: string, one: RereadRow, outer: AbortSignal): Promise<void> {
    const { clock, log, onRead } = this.parts
    const begun = performance.now()
    return whileHeld({ clock, heldMs: this.heldMs }, outer, { hold: (until) => this.rebuilds.hold(areaId, one.of, until), letGo: () => this.rebuilds.letGo(areaId, one.of) }, async (signal, until) => {
      const result = await this.rebuilds.read(areaId, one, signal, until)
      if (result === 'later') await this.rebuilds.letGo(areaId, one.of, new Date(clock.now().getTime() + LOOK_AGAIN_MS))
      const waits = this.withPages.get(areaId) ?? new Set()
      this.withPages.set(areaId, waits)
      if (result === 'pictures') {
        waits.add(one.of)
        // whoever reads the pages of another one now takes it afterwards
        await this.rebuilds.letGo(areaId, one.of)
      } else waits.delete(one.of)
      if (result === 'read' || result === 'as_before') onRead?.(areaId)
      if (result !== 'gone' && result !== 'pictures') log.info('base_document_read_again', { area: areaId, base: one.base, document: one.of, result, ms: Math.round(performance.now() - begun) })
    })
  }

  /** `goesOn`: is told after each page that is recognised. Null: nobody recognises them now, and `pictures` says that there are some. */
  private async textOf(
    areaId: string, id: string, cutting: Cutting, signal: AbortSignal, goesOn: (() => Promise<void>) | null,
  ): Promise<{ kind: 'text'; file: FileRow; title: string | null; fields: Record<string, string[]>; parts: Array<{ place: string; text: string }>; left: LeftOut; days?: OwnDays; seen: number } | { kind: 'unreadable'; why: string } | { kind: 'later' } | { kind: 'behind'; until: Date } | { kind: 'pictures' }> {
    const { store, files } = this.parts
    const given = await store.inArea(areaId, (tx) => getFile(tx, id), 'bases.file')
    if (!given) return { kind: 'unreadable', why: 'lost' }
    const file = await files.whenLookedAt(areaId, given, LOOKED_WITHIN_MS)
    if (file.state === 'refused') return { kind: 'unreadable', why: file.why! }
    if (file.state === 'gone') return { kind: 'unreadable', why: 'lost' }
    if (file.state !== 'ready') return { kind: 'later' }
    const everyKind = this.parts.readsEveryKind?.(areaId) === true
    // a password that the area has written down has opened it when it came
    const open = asOpened(file)
    // one locked file in an archive says nothing about the others
    if (open.hasPassword && !(everyKind && readerTypeOf(file) === TYPES.zip)) return { kind: 'unreadable', why: 'password' }
    const pictures = everyKind ? this.parts.pictures : undefined
    const isPhoto = pictures !== undefined && PICTURE_TYPES.includes(plainType(file.type))
    const why = isPhoto ? null : cannotRead(file, everyKind)
    if (why !== null) return { kind: 'unreadable', why }
    try {
      const bytes = files.opened(areaId, open)
      const { title, fields, body } = (FORM_BY_TYPE[file.type] ?? formOf(file.name)) === 'markdown' ? splitHead(await allOf(bytes)) : { title: null, fields: {}, body: bytes }
      const whole = pictures && !isPhoto ? await this.reader.readWhole(readerTypeOf(file)!, body, signal, cutting) : null
      if (pictures && (isPhoto || (whole && papersWithPictures(whole).length > 0))) {
        const seen = await this.withPictures(pictures, areaId, file, body, whole, cutting, signal, goesOn)
        return seen.kind === 'text' ? { ...seen, file, title, fields, ...(whole?.days && { days: whole.days }) } : seen
      }
      const read = whole ? withoutPictures(whole) : await readAny(this.reader, { name: file.name, type: file.type, bytes: body }, everyKind, signal, cutting)
      if (read.kind === 'unreadable') return { kind: 'unreadable', why: read.why }
      if (read.parts.length === 0) return { kind: 'unreadable', why: 'empty' }
      const { parts, notes, noticed = null, days } = read
      return { kind: 'text', file, title, fields, parts, left: { notes, noticed, isInPart: isInPart(read) }, ...(days && { days }), seen: 0 }
    } catch (err) {
      // the operators have heard of it. The other documents are read meanwhile, and this one counts no attempt
      if (NotNow.is(err) || err instanceof NoRoomToRead) return { kind: 'later' }
      if (err instanceof FileLost) return { kind: 'unreadable', why: 'lost' }
      throw err
    }
  }

  /** A photo (`whole`: null), or a file with pages that are pictures: their text between that of the others. */
  private async withPictures(
    pictures: NonNullable<BaseKeeperParts['pictures']>, areaId: string, file: FileRow, bytes: GivenBytes, whole: WholeFile | null, cutting: Cutting, signal: AbortSignal, goesOn: (() => Promise<void>) | null,
  ): Promise<{ kind: 'text'; parts: Array<{ place: string; text: string }>; left: LeftOut; seen: number } | { kind: 'unreadable'; why: string } | { kind: 'later' } | { kind: 'behind'; until: Date } | { kind: 'pictures' }> {
    const papers = whole ? papersWithPictures(whole) : await papersOfPicture(bytes)
    if (papers.length === 0) return { kind: 'unreadable', why: 'damaged' }
    const owner = { areaId, file, reading: file.reading }
    const known = await pictures.kept(owner, file.id)
    const isOpen = (page: number) => !known.has(page) || known.get(page)!.pieces?.state === 'open'
    const missing = picturesOn(papers).slice(0, MOST_PICTURES).filter(isOpen)
    if (missing.length > 0 && goesOn === null) return { kind: 'pictures' }
    for (let at = 0; at < missing.length; at += PICTURES_AT_ONCE) {
      if (at > 0 && (await this.parts.isStopped(areaId))) return { kind: 'later' }
      for (const page of await pictures.read(owner, { id: file.id, bytes, papers }, missing.slice(at, at + PICTURES_AT_ONCE), signal, { onKept: goesOn! })) known.set(page.page, page)
    }
    const { scans: _, about, files, papers: __, days: ___, beside: ____, ...read }: WholeFile = whole ?? { kind: 'unreadable' as const, why: 'scan' as const, about: { holds: {}, noticed: [] } }
    const all: Pick<ReadPages, 'read'> = { read: async (_owner, _file, pages) => pages.flatMap((page) => known.get(page) ?? []) }
    const found = await recognise(all, owner, { id: file.id, bytes, papers }, whole && { read, ...(files && { files }) }, { most: MOST_PICTURES, cutting }, signal)
    if (found.why !== null) {
      // whoever finds more on its pages than the words comes back to them. Then somebody can read it, perhaps
      const due = [...known.values()].flatMap(({ pieces }) => (pieces?.state === 'waiting' ? [pieces.dueAt!.getTime()] : pieces?.state === 'reading' ? [this.parts.clock.now().getTime() + LOOK_AGAIN_MS] : []))
      return due.length > 0 ? { kind: 'behind', until: new Date(Math.min(...due)) } : { kind: 'unreadable', why: found.why }
    }
    const { parts, notes, recognised, clear } = found
    const { pages, words, unsure, unread } = recognised
    const noticed = [
      ...(pages > 0 ? [{ code: 'recognised' as const, count: pages }] : []), ...(unsure > 0 ? [{ code: 'unsure_words' as const, count: unsure }] : []), ...(unread > 0 ? [{ code: 'pictures' as const, count: unread }] : []),
      ...about.noticed,
    ]
    const isPart = unread > 0 || (read.kind === 'text' && isInPart({ notes: read.notes, noticed: about.noticed }))
    // the number of a page tells a person nothing in an archive, and neither for a photo
    const on = papers[0]!.name === '' && (papers[0]!.form === 'pdf' || papers[0]!.count > 1) ? clear : []
    return { kind: 'text', parts, left: { notes, noticed, isInPart: isPart, ...(pages > 0 && { recognised: { pages, on, words, unsure, certainty: certaintyOf(found.pages.filter(({ page }) => clear.includes(page))) } }) }, seen: seenOn(known.values()) }
  }

  /** The bases whose new index is complete have it from now on. */
  private async openRebuilt(areaId: string): Promise<void> {
    for (const { base, version, documents, answers } of await this.rebuilds.open(areaId)) {
      if (version === null) this.parts.log.info('base_read_again', { area: areaId, base, documents, changed: 0 })
      else this.parts.log.info('base_index_made', { area: areaId, base, version, documents, answers: answers ? 'yes' : 'no' })
    }
  }

  // --- The next version -----------------------------------------------------------------------------------------------------------------------

  private async finish(areaId: string): Promise<void> {
    const { store, log } = this.parts
    for (const id of await store.inArea(areaId, (tx) => listBasesToFinish(tx), 'bases.to_finish')) {
      for (;;) {
        const ended = await finishNext({ store, clock: this.parts.clock, ...(this.parts.approves && { approves: true }) }, areaId, id)
        if (!ended) break
        const { change, version, answers } = ended
        log.info('base_change_ended', { area: areaId, base: id, change: change.number, version: version?.number ?? 0, answers: answers ? 'yes' : 'no', put: change.put, removed: change.removed, same: change.same, unreadable: change.unreadable })
        await this.tellRuns(areaId)
      }
    }
  }

  /** Once an hour: versions that are too old, and approvals that end by themselves. */
  private async clean(areaId: string): Promise<void> {
    const { store, clock, log } = this.parts
    const now = clock.now().getTime()
    if (now - (this.cleaned.get(areaId) ?? -Infinity) < CLEAN_EVERY_MS) return
    this.cleaned.set(areaId, now)
    const { bases, oldest } = await store.inArea(areaId, async (tx) => {
      const bases = await listBases(tx)
      return { bases, oldest: bases.length === 0 ? null : await startOfOldestRun(tx) }
    }, 'bases.old')
    for (const { id, keepDays } of bases) {
      const count = await store.inArea(areaId, async (tx) => {
        const base = await getBase(tx, id, { holds: true })
        return base ? forgetOldVersions(tx, base, new Date(now - keepDays * DAY_MS), oldest) : 0
      }, 'bases.forget')
      if (count > 0) log.info('base_versions_forgotten', { area: areaId, base: id, count })
    }
    if (bases.length > 0) await store.inArea(areaId, (tx) => tellBaseOwners(tx, clock.now()), 'bases.owners')
  }
}

/** Ends the next change of a base in one step: its documents are in the next version, and unless its owner has to approve that, it answers. Null: there is none to end. */
export async function finishNext({ store, clock, approves = false }: { store: Store; clock: Pick<Clock, 'now'>; approves?: boolean }, areaId: string, id: string): Promise<(EndedChange & { answers: boolean }) | null> {
  return store.inArea(areaId, async (tx) => {
    const base = await getBase(tx, id, { holds: true })
    const at = clock.now()
    const ended = base && (await finishChange(tx, base, at))
    if (!ended) return null
    const { change, version } = ended
    if (!version) return { ...ended, answers: false }
    const before = approves && base.needsApproval ? await getVersion(tx, id, base.inUse) : null
    const isApproved = before !== null && before.approvedUntil !== null
    const answers = !base.needsApproval || isApproved
    if (answers) await letAnswer(tx, id, version.number, at, isApproved ? { by: before.decidedBy!, at, note: null, until: before.approvedUntil! } : null)
    else await tellBaseOwners(tx, at)
    await addAreaEvent(tx, clock, { type: 'base.version', v: 1, actor: actorOf(change.madeBy), details: { ...ofVersion(base, version), ...(await saidOfDays(tx, base, version)), change: change.number, answers } })
    return { ...ended, answers }
  }, 'bases.finish')
}

/** How sure the program was, from 0 to 100: a page with more words counts more. */
function certaintyOf(pages: readonly PageOfFile[]): number {
  const words = pages.reduce((sum, page) => sum + page.words, 0)
  return words === 0 ? 0 : Math.round(pages.reduce((sum, page) => sum + page.certainty * page.words, 0) / words)
}

/** Whether this is only the word that others have stopped, too. */
const isEnd = (err: unknown, signal: AbortSignal): boolean => signal.aborted && (err === signal.reason || (err instanceof Error && err.name === 'AbortError'))
