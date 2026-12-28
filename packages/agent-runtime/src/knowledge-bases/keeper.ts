/**
 * Reads the documents that people and programs bring to the knowledge bases, and makes the next version when all of a change are read.
 *
 * - Several Runtimes with one database share the work, document by document. What one of them holds is given to nobody else until it says
 *   nothing any more.
 * - Restart: a document that was being read is read again from its beginning, and stands nowhere before that. The documents of a change come
 *   into the next version all at once.
 * - Repeat: the same change makes one version. The same text under the same name makes none.
 */
import { TYPES } from '@nexgile/agent-spec/file-kinds'
import { Ones, pause } from '../clock/index.ts'
import type { Clock } from '../contracts/index.ts'
import { cannotRead, createDocumentReader, type DocumentReader, FORM_BY_TYPE, formOf, readAny, readerTypeOf, WHY_UNREADABLE } from '../documents/index.ts'
import { type Files, whyRefused } from '../files/index.ts'
import { addAreaEvent } from '../record/index.ts'
import { putDocument } from '../search/index.ts'
import {
  type AreaActor, type BaseRow, type EndedChange, type FileRow, finishChange, forgetOldVersions, getBase, getFile, holdItem, type ItemRow, itemRead, itemUnreadable, lastOf, letAnswer, letGoItems, listBases, listBasesToFinish, type MadeBy, startOfOldestRun, type Store, takeItem,
} from '../store/index.ts'
import { splitHead } from './head.ts'
import { tellBaseOwners } from './owners.ts'

/** Without a bell, so often somebody looks for what another Runtime has taken in, or has left behind. */
const LOOK_EVERY_MS = 5_000
const HELD_MS = 60_000
/** Documents of one area at the same time. The process that reads takes no more than three. */
const AT_ONCE = 3
/** A look for viruses takes seconds. */
const LOOKED_WITHIN_MS = 30_000
/** Nobody could look into the file: so long somebody waits before the next one tries. */
const LOOK_AGAIN_MS = 30_000
/** So many programs have ended while they read it. The next one would, too. */
const MOST_TRIES = 5
const CLEAN_EVERY_MS = 3_600_000
const DAY_MS = 86_400_000
const LAST_WORDS_MS = 5_000

const FILE_WHY = ['virus', 'two_kinds', 'changed', 'not_looked_at', 'not_taken', 'lost'] as const
type FileWhy = (typeof FILE_WHY)[number]
/** Why a document of a base could not be read, for whoever brought it. */
export const whyNotRead = (why: string): string =>
  Object.hasOwn(WHY_UNREADABLE, why) ? WHY_UNREADABLE[why as keyof typeof WHY_UNREADABLE] : (FILE_WHY as readonly string[]).includes(why) ? whyRefused({ why: why as FileWhy, finding: why === 'virus' ? 'a virus' : null }) : 'It could not be read.'

/** The title of a document that nobody has given one: the name of its file, without what says the kind of it. */
export const titleOf = (fileName: string): string => (formOf(fileName) === null && readerTypeOf({ name: fileName, type: TYPES.unknown }) === null ? fileName : fileName.replace(/\.[A-Za-z0-9]+$/, '')).trim() || fileName

export interface BaseKeeperParts {
  store: Store
  clock: Clock
  files: Pick<Files, 'whenLookedAt' | 'whole'>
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
  /** Tests: so long nobody else takes what a program holds that says nothing any more. */
  heldMs?: number
}

export class BaseKeeper {
  /** Names this program among those that share the database. */
  private readonly holder = Bun.randomUUIDv7()
  private readonly reader: DocumentReader
  private bell = Promise.withResolvers<void>()
  private readonly cleaned = new Map<string, number>()
  private readonly heldMs: number

  constructor(private readonly parts: BaseKeeperParts) {
    this.reader = parts.reader ?? createDocumentReader()
    this.heldMs = parts.heldMs ?? HELD_MS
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
      for (const areaId of areas()) void works.run(areaId, () => this.round(areaId, signal).catch((err: unknown) => this.said(areaId, err, signal)))
      const over = new AbortController()
      await Promise.race([this.bell.promise, pause(clock, Math.min(LOOK_EVERY_MS, this.heldMs), AbortSignal.any([signal, over.signal])).catch(() => {})])
      over.abort()
    }
    await works.all()
    for (const areaId of areas()) await store.inArea(areaId, (tx) => letGoItems(tx, this.holder), 'bases.let_go').catch(() => {})
  }

  private said(areaId: string, err: unknown, signal: AbortSignal): void {
    if (!signal.aborted) this.parts.log.warn('knowledge_base_failed', { area: areaId, problem: err instanceof Error ? err.name : 'unknown', code: String((err as { code?: unknown } | null)?.code ?? '') })
  }

  /** All the work that is there for an area now. */
  async round(areaId: string, signal: AbortSignal): Promise<void> {
    const { store, clock, isStopped } = this.parts
    if (await isStopped(areaId)) return
    await this.finish(areaId)
    const over = new AbortController()
    const both = AbortSignal.any([signal, over.signal])
    const next = async (): Promise<void> => {
      while (!both.aborted && !(await isStopped(areaId))) {
        const now = clock.now()
        const item = await store.inArea(areaId, (tx) => takeItem(tx, this.holder, now, new Date(now.getTime() + this.heldMs)), 'bases.take')
        if (!item) return
        await this.read(areaId, item, both)
        await this.finish(areaId)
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
    await this.clean(areaId)
  }

  // --- One document -------------------------------------------------------------------------------------------------------------------------

  private async read(areaId: string, item: ItemRow, outer: AbortSignal): Promise<void> {
    const { store, clock, log, onRead } = this.parts
    const over = new AbortController()
    const signal = AbortSignal.any([outer, over.signal])
    const lease = () => new Date(clock.now().getTime() + this.heldMs)
    let isOurs = true
    const holding = (async () => {
      for (;;) {
        await pause(clock, this.heldMs / 4, signal)
        isOurs = await store.inArea(areaId, (tx) => holdItem(tx, item.id, this.holder, lease()), 'bases.hold')
        if (!isOurs) over.abort()
      }
    })().catch(() => {})
    const begun = performance.now()
    try {
      const found = item.tries > MOST_TRIES ? ({ kind: 'unreadable', why: 'too_much' } as const) : await this.textOf(areaId, item, signal)
      signal.throwIfAborted()
      if (found.kind === 'later') {
        await store.inArea(areaId, (tx) => letGoItems(tx, this.holder, item.id, new Date(clock.now().getTime() + LOOK_AGAIN_MS)), 'bases.later')
        return
      }
      const parts = found.kind === 'text' ? found.parts.length : 0
      const isIn = await store.inArea(areaId, async (tx) => {
        // it can have been taken out, or another program has it by now
        if (!(await holdItem(tx, item.id, this.holder, lease()))) return false
        if (found.kind === 'unreadable') await itemUnreadable(tx, item, found.why)
        else {
          const { file, notes, parts } = found
          const about = { address: item.address, changedAt: item.changedOn?.toISOString() ?? null, version: '', notes, file: file.id, type: file.type, bytes: file.size, source: item.source }
          const base = await getBase(tx, item.base)
          const title = item.title ?? found.title ?? (await lastOf(tx, base!, [item.name], item.change)).get(item.name)?.title ?? titleOf(file.name)
          await itemRead(tx, item.id, await putDocument(tx, base!.shelf, { name: item.name, title, about, parts }, clock.now(), { fromEdition: null }))
        }
        return true
      }, 'bases.read')
      if (!isIn) return
      if (found.kind === 'text') onRead?.(areaId)
      log.info('base_document_read', { area: areaId, base: item.base, change: item.change, item: item.id, parts, ...(found.kind === 'unreadable' && { why: found.why }), ms: Math.round(performance.now() - begun) })
    } catch (err) {
      // another one goes on with it at once, unless somebody else has it already
      if (isOurs) await letGoInTime(store.inArea(areaId, (tx) => letGoItems(tx, this.holder, item.id), 'bases.let_go'))
      if (isOurs || outer.aborted) throw err
    } finally {
      over.abort()
      await holding
    }
  }

  private async textOf(areaId: string, item: ItemRow, signal: AbortSignal): Promise<{ kind: 'text'; file: FileRow; title: string | null; parts: Array<{ place: string; text: string }>; notes: string[] } | { kind: 'unreadable'; why: string } | { kind: 'later' }> {
    const { store, files } = this.parts
    const given = await store.inArea(areaId, (tx) => getFile(tx, item.file), 'bases.file')
    if (!given) return { kind: 'unreadable', why: 'lost' }
    const file = await files.whenLookedAt(areaId, given, LOOKED_WITHIN_MS)
    if (file.state === 'refused') return { kind: 'unreadable', why: file.why! }
    if (file.state !== 'ready') return { kind: 'later' }
    const everyKind = this.parts.readsEveryKind?.(areaId) === true
    // one locked file in an archive says nothing about the others
    if (file.hasPassword && !(everyKind && readerTypeOf(file) === TYPES.zip)) return { kind: 'unreadable', why: 'password' }
    const why = cannotRead(file, everyKind)
    if (why !== null) return { kind: 'unreadable', why }
    const bytes = await files.whole(areaId, file)
    if (bytes === null) return { kind: 'unreadable', why: 'lost' }
    const { title, body } = (FORM_BY_TYPE[file.type] ?? formOf(file.name)) === 'markdown' ? splitHead(bytes) : { title: null, body: bytes }
    const read = await readAny(this.reader, { name: file.name, type: file.type, bytes: body }, everyKind, signal)
    if (read.kind === 'unreadable') return { kind: 'unreadable', why: read.why }
    return read.parts.length === 0 ? { kind: 'unreadable', why: 'empty' } : { kind: 'text', file, title, parts: read.parts, notes: read.notes }
  }

  // --- The next version -----------------------------------------------------------------------------------------------------------------------

  private async finish(areaId: string): Promise<void> {
    const { store, log } = this.parts
    for (const id of await store.inArea(areaId, (tx) => listBasesToFinish(tx), 'bases.to_finish')) {
      for (;;) {
        const ended = await finishNext({ store, clock: this.parts.clock }, areaId, id)
        if (!ended) break
        const { change, version, answers } = ended
        log.info('base_change_ended', { area: areaId, base: id, change: change.number, version: version?.number ?? 0, answers: answers ? 'yes' : 'no', put: change.put, removed: change.removed, same: change.same, unreadable: change.unreadable })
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
export async function finishNext({ store, clock }: { store: Store; clock: Pick<Clock, 'now'> }, areaId: string, id: string): Promise<(EndedChange & { answers: boolean }) | null> {
  return store.inArea(areaId, async (tx) => {
    const base = await getBase(tx, id, { holds: true })
    const at = clock.now()
    const ended = base && (await finishChange(tx, base, at))
    if (!ended) return null
    const { change, version } = ended
    if (!version) return { ...ended, answers: false }
    if (!base.needsApproval) await letAnswer(tx, id, version.number, at)
    else await tellBaseOwners(tx, at)
    await addAreaEvent(tx, clock, { type: 'base.version', v: 1, actor: actorOf(change.madeBy), details: { ...ofVersion(base, version), change: change.number, answers: !base.needsApproval } })
    return { ...ended, answers: !base.needsApproval }
  }, 'bases.finish')
}

export const actorOf = ({ kind, id }: MadeBy): AreaActor => (kind === 'system' ? { kind } : { kind, id })
/** The titles stay out of the record, which nobody can delete: they can say something about a person. */
export const ofVersion = ({ id }: Pick<BaseRow, 'id'>, { number, what, backTo, added, changed, removed, documents }: NonNullable<EndedChange['version']>) => ({ base: id, version: number, what, ...(backTo !== null && { backTo }), added, changed, removed, documents })

/** The program ends soon, and a database that does not answer must not hold it up. */
const letGoInTime = (work: Promise<unknown>): Promise<unknown> => Promise.race([work.catch(() => {}), Bun.sleep(LAST_WORDS_MS)])
/** Whether this is only the word that others have stopped, too. */
const isEnd = (err: unknown, signal: AbortSignal): boolean => signal.aborted && (err === signal.reason || (err instanceof Error && err.name === 'AbortError'))
