/**
 * Settings that need another index (KBS-4): every document of the newest version is read once more and cut in the new way, beside the one that answers.
 * When all of them are there, with their vectors, one step makes the next version of them. Until then everybody finds what they found before.
 *
 * In the same way somebody has those documents read again that an older reading of the program has read (`READING`). One whose file gives the same text in
 * the same parts stays as it is: no vector is made for it, and the next version does not name it. When that is so for all of them, there is none.
 * Nobody has to ask for it where more was found on the pages of a scan than when it was read: those documents are read again by themselves (BLD-4).
 *
 * - Changes go on meanwhile, and go first. A document that comes in the meantime is read again too, and the one of a document that went goes.
 * - Restart: what was read stays read. A document that was being read is read again from its beginning.
 * - Several Runtimes share the work, document by document.
 */
import type { Clock } from '../contracts/index.ts'
import { type Cutting, isInPart, type NoteCode, type Part } from '../documents/index.ts'
import type { OwnDays } from '../documents/whole/own-days.ts'
import { digestOf, EARLIER_SETTINGS, putDocument } from '../search/index.ts'
import {
  classOfDocument,
  type AboutBaseDocument, type AreaTx, type BaseRow, basesToReadAgain, countPiecesSeen, cutName, cutOf, getBase, getRebuild, hasMorePages, holdReread, keepBase, letGoRereads, listRebuilds, type MadeBy, openRebuilt, planRereads, readDocumentParts, rebuildProgress, rereadDone, rereadIsSame, type RereadRow, type SearchSettings,
  setRebuild, type SourceAbout, type Store, takeReread,
} from '../store/index.ts'
import { settingsAnswer } from './settings-version.ts'

/** So many documents are planned at a time: a base can have a hundred thousand. */
const PLANNED = 1_000
/** So many programs have ended while they read it, and it stays as it is cut now. */
const MOST_TRIES = 5
const NOT_AGAIN = 'It could not be read again when the length of its parts was changed, so its parts are as long as before.'
const NOT_BETTER = 'It could not be read again, so its parts are as an older version of the program has made them.'
/** Who makes the version with what was found on pages later. */
export const BY_PAGES: MadeBy = { kind: 'system', id: 'pages' }
const isNotAgain = (note: string): boolean => note === NOT_AGAIN || note === NOT_BETTER

export const cuttingOf = (settings: SearchSettings | null): Cutting => (settings ? { length: settings.length, shared: settings.shared } : { length: 1_600, shared: 0 })

/** What an agent does not get of a file, as it stands beside the document. */
export type LeftOut = Pick<AboutBaseDocument, 'notes' | 'noticed' | 'isInPart' | 'recognised'>
/**
 * The days that count for how old a document is: what somebody has said, else what its file says of itself. Else, for the day of its last change, when the file was
 * changed on the computer that it comes from, which is only the day of a copy for a file that was sent around, and for the day on which it was made, what it was.
 */
export const daysOf = (said: { changedOn: Date | null; madeOn: Date | null; fileChangedOn?: Date | null }, own: OwnDays | undefined, before: Date | null): Pick<AboutBaseDocument, 'changedAt' | 'madeAt'> => {
  const made = said.madeOn?.toISOString() ?? own?.made ?? before?.toISOString()
  return { changedAt: said.changedOn?.toISOString() ?? own?.changed ?? said.fileChangedOn?.toISOString() ?? null, ...(made !== undefined && { madeAt: made }) }
}
/** With what of a page of a site did not come into its file. */
export const withPage = (left: LeftOut, page: SourceAbout | null | undefined): LeftOut =>
  page ? { ...left, notes: [...page.notes, ...left.notes], noticed: [...page.noticed, ...(left.noticed ?? [])], isInPart: left.isInPart || isInPart(page as { notes: string[]; noticed: Array<{ code: NoteCode; count: number }> }) } : left
const leftOut = ({ notes, noticed, isInPart, recognised }: LeftOut): LeftOut => ({ notes, noticed, isInPart, ...(recognised && { recognised }) })
/** What a document is after its file was read once more. */
export type ReadAgain = { kind: 'text'; fields: Record<string, string[]>; parts: Part[]; left: LeftOut; days?: OwnDays; /** As of `noteSeen`. */ seen: number } | { kind: 'unreadable' } | { kind: 'later' | 'pictures' | 'behind' }

/** `seen`: how much was found on the pages of its file when the text of the document was made. When somebody has found more meanwhile, the document is read again. */
export async function noteSeen(tx: AreaTx, document: string, file: string, seen: number): Promise<void> {
  if ((await countPiecesSeen(tx, file)) !== seen) await hasMorePages(tx, document)
}

export interface RebuildsParts {
  store: Store
  clock: Clock
  /** Names this program among those that share the database. */
  holder: string
  heldMs: number
  /** The text of a file of the base, cut in this way. */
  read(areaId: string, file: string, cutting: Cutting, signal: AbortSignal): Promise<ReadAgain>
  /** The model that makes the vectors of an area. Null: there is none. */
  modelOf(areaId: string): string | null
}

export interface OpenedRebuild {
  base: string
  /** Null: every file gave what it gave before, so nothing is different. */
  version: number | null
  documents: number
  answers: boolean
}

export class Rebuilds {
  constructor(private readonly parts: RebuildsParts) {}

  /** Says which documents have to be read again. How many are new. */
  async plan(areaId: string): Promise<number> {
    const { store, clock } = this.parts
    for (const { base: id, documents } of await store.inArea(areaId, (tx) => basesToReadAgain(tx, clock.now()), 'rebuild.pages')) await store.inArea(areaId, async (tx) => {
      const base = await getBase(tx, id, { holds: true })
      if (base && !(await getRebuild(tx, id))) await setRebuild(tx, base, { what: 'read_again', pages: true, settings: base.settings ?? EARLIER_SETTINGS, documents, madeBy: BY_PAGES, answers: false }, clock.now())
    }, 'rebuild.pages')
    let planned = 0
    for (const { base: id } of await store.inArea(areaId, (tx) => listRebuilds(tx), 'rebuild.list')) {
      planned += await store.inArea(areaId, async (tx) => {
        const base = await getBase(tx, id, { holds: true })
        const rebuild = base && (await getRebuild(tx, id))
        return rebuild ? planRereads(tx, base, rebuild, clock.now(), PLANNED) : 0
      }, 'rebuild.plan')
    }
    return planned
  }

  /** `not`: none of these. */
  take(areaId: string, not: readonly string[] = []): Promise<RereadRow | null> {
    const { store, clock, holder, heldMs } = this.parts
    const now = clock.now()
    return store.inArea(areaId, (tx) => takeReread(tx, holder, now, new Date(now.getTime() + heldMs), not), 'rebuild.take')
  }

  hold = (areaId: string, of: string, until: Date): Promise<boolean> => this.parts.store.inArea(areaId, (tx) => holdReread(tx, of, this.parts.holder, until), 'rebuild.hold')
  letGo = (areaId: string, of: string | null = null, until: Date | null = null): Promise<void> => this.parts.store.inArea(areaId, (tx) => letGoRereads(tx, this.parts.holder, of, until), 'rebuild.let_go')

  /** Reads one document again. `same`: it gave what it gave before. `as_before`: it cannot be read any more. `later`: nobody could look at its file now. `pictures`: it has pages that somebody has to recognise, and one document at a time is enough. `gone`: nobody wants it any more. */
  async read(areaId: string, one: RereadRow, signal: AbortSignal, until: () => Date): Promise<'read' | 'same' | 'as_before' | 'later' | 'pictures' | 'gone'> {
    const { store, clock, holder } = this.parts
    const rebuild = await store.inArea(areaId, (tx) => getRebuild(tx, one.base), 'rebuild.get')
    if (!rebuild) return 'gone'
    const cutting = cuttingOf(rebuild.settings)
    const { file } = one.about
    const read: ReadAgain = file === null || one.tries > MOST_TRIES ? { kind: 'unreadable' } : await this.parts.read(areaId, file, cutting, signal)
    signal.throwIfAborted()
    if (read.kind === 'later' || read.kind === 'pictures') return read.kind
    // the area recognises no pictures any more: what was read in them must not go because somebody wants the text to be better
    const found: ReadAgain = rebuild.what === 'read_again' && read.kind === 'text' && one.about.recognised && !read.left.recognised ? { kind: 'unreadable' } : read
    return store.inArea(areaId, async (tx) => {
      // somebody can have changed the settings again, or taken the document out
      if (!(await keepBase(tx, one.base)) || !(await holdReread(tx, one.of, holder, until()))) return 'gone'
      const wanted = await getRebuild(tx, one.base)
      if (!wanted || wanted.what !== rebuild.what || cutOf(wanted.settings) !== cutName(cutting)) {
        await letGoRereads(tx, holder, one.of)
        return 'gone'
      }
      const base = (await getBase(tx, one.base))!
      // a document must not go because its file cannot be read any more
      const note = wanted.what === 'read_again' ? NOT_BETTER : NOT_AGAIN
      const { parts, left, fields } = found.kind === 'text' ? found : { parts: await readDocumentParts(tx, one.of), left: { ...leftOut(one.about), notes: [...one.about.notes.filter((said) => !isNotAgain(said)), note] }, fields: one.about.fields }
      const all = found.kind === 'text' ? { ...fields, ...one.about.set } : fields
      // what was recognised before is told only when it is again
      const { recognised: _, ...before } = one.about
      const dayOf = (day: string | null | undefined) => (day ? new Date(day) : null)
      const daysNow = daysOf({ changedOn: dayOf(before.changedAt), madeOn: dayOf(before.madeAt) }, found.kind === 'text' ? found.days : undefined, null)
      const about: AboutBaseDocument = { ...before, ...(found.kind === 'text' ? { ...withPage(left, one.about.page), ...daysNow } : left), fields: all }
      if (wanted.what === 'read_again' && found.kind === 'text' && digestOf({ parts }) === one.digest && Bun.deepEquals(about, one.about)) {
        await rereadIsSame(tx, one.of)
        if (file !== null) await noteSeen(tx, one.of, file, found.seen)
        return 'same'
      }
      const id = await putDocument(tx, base.shelf, { name: one.name, title: one.title, about, parts }, clock.now(), { fromEdition: null, fields: all, cut: cutName(cutting), isLast: true, class: await classOfDocument(tx, one.of) })
      await rereadDone(tx, one.of, id)
      if (file !== null && found.kind === 'text') await noteSeen(tx, id, file, found.seen)
      return found.kind === 'text' ? 'read' : 'as_before'
    }, 'rebuild.read')
  }

  /** The bases of which every document has its new parts: from now on these are the next version. */
  async open(areaId: string): Promise<OpenedRebuild[]> {
    const { store, clock, modelOf } = this.parts
    const opened: OpenedRebuild[] = []
    for (const { base: id } of await store.inArea(areaId, (tx) => listRebuilds(tx), 'rebuild.list')) {
      const version = await store.inArea(areaId, async (tx) => {
        const base: BaseRow | null = await getBase(tx, id, { holds: true })
        const rebuild = base && (await getRebuild(tx, id))
        if (!rebuild || (await planRereads(tx, base, rebuild, clock.now(), PLANNED)) > 0) return null
        const { documents, read, waiting } = await rebuildProgress(tx, base, rebuild, modelOf(areaId))
        if (read < documents || waiting > 0) return null
        const next = await openRebuilt(tx, base, rebuild, clock.now())
        if (!next) return { base: id, version: null, documents, answers: true }
        return { base: id, version: next.number, documents, answers: await settingsAnswer(tx, clock, base, next, { madeBy: rebuild.madeBy, mayApprove: rebuild.answers }) }
      }, 'rebuild.open')
      if (version) opened.push(version)
    }
    return opened
  }
}
