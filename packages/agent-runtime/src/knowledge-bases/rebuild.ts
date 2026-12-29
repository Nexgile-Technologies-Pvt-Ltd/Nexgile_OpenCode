/**
 * Settings that need another index (KBS-4): every document of the newest version is read once more and cut in the new way, beside the one that answers.
 * When all of them are there, with their vectors, one step makes the next version of them. Until then everybody finds what they found before.
 *
 * - Changes go on meanwhile, and go first. A document that comes in the meantime is read again too, and the one of a document that went goes.
 * - Restart: what was read stays read. A document that was being read is read again from its beginning.
 * - Several Runtimes share the work, document by document.
 */
import type { Clock } from '../contracts/index.ts'
import { type Cutting, isInPart, type NoteCode, type Part } from '../documents/index.ts'
import { putDocument } from '../search/index.ts'
import {
  type AboutBaseDocument, type BaseRow, cutName, cutOf, getBase, getRebuild, holdReread, letGoRereads, listRebuilds, openRebuilt, planRereads, readDocumentParts, rebuildProgress, rereadDone, type RereadRow, type SearchSettings, type SourceAbout, type Store, takeReread,
} from '../store/index.ts'
import { settingsAnswer } from './settings-version.ts'

/** So many documents are planned at a time: a base can have a hundred thousand. */
const PLANNED = 1_000
/** So many programs have ended while they read it, and it stays as it is cut now. */
const MOST_TRIES = 5
const NOT_AGAIN = 'It could not be read again when the length of its parts was changed, so its parts are as long as before.'

export const cuttingOf = (settings: SearchSettings | null): Cutting => (settings ? { length: settings.length, shared: settings.shared } : { length: 1_600, shared: 0 })

/** What an agent does not get of a file, as it stands beside the document. */
export type LeftOut = Pick<AboutBaseDocument, 'notes' | 'noticed' | 'isInPart' | 'recognised'>
/** With what of a page of a site did not come into its file. */
export const withPage = (left: LeftOut, page: SourceAbout | null | undefined): LeftOut =>
  page ? { ...left, notes: [...page.notes, ...left.notes], noticed: [...page.noticed, ...(left.noticed ?? [])], isInPart: left.isInPart || isInPart(page as { notes: string[]; noticed: Array<{ code: NoteCode; count: number }> }) } : left
const leftOut = ({ notes, noticed, isInPart, recognised }: LeftOut): LeftOut => ({ notes, noticed, isInPart, ...(recognised && { recognised }) })
/** What a document is after its file was read once more. */
export type ReadAgain = { kind: 'text'; fields: Record<string, string[]>; parts: Part[]; left: LeftOut } | { kind: 'unreadable' } | { kind: 'later' }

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
  version: number
  documents: number
  answers: boolean
}

export class Rebuilds {
  constructor(private readonly parts: RebuildsParts) {}

  /** Says which documents have to be read again. How many are new. */
  async plan(areaId: string): Promise<number> {
    const { store, clock } = this.parts
    let planned = 0
    for (const { base: id } of await store.inArea(areaId, (tx) => listRebuilds(tx), 'rebuild.list')) {
      planned += await store.inArea(areaId, async (tx) => {
        const base = await getBase(tx, id, { holds: true })
        const rebuild = base && (await getRebuild(tx, id))
        return rebuild ? planRereads(tx, base, rebuild.settings, clock.now(), PLANNED) : 0
      }, 'rebuild.plan')
    }
    return planned
  }

  take(areaId: string): Promise<RereadRow | null> {
    const { store, clock, holder, heldMs } = this.parts
    const now = clock.now()
    return store.inArea(areaId, (tx) => takeReread(tx, holder, now, new Date(now.getTime() + heldMs)), 'rebuild.take')
  }

  hold = (areaId: string, of: string, until: Date): Promise<boolean> => this.parts.store.inArea(areaId, (tx) => holdReread(tx, of, this.parts.holder, until), 'rebuild.hold')
  letGo = (areaId: string, of: string | null = null, until: Date | null = null): Promise<void> => this.parts.store.inArea(areaId, (tx) => letGoRereads(tx, this.parts.holder, of, until), 'rebuild.let_go')

  /** Reads one document again. `later`: nobody could look at its file now. `gone`: nobody wants it any more. */
  async read(areaId: string, one: RereadRow, signal: AbortSignal, until: () => Date): Promise<'read' | 'as_before' | 'later' | 'gone'> {
    const { store, clock, holder } = this.parts
    const rebuild = await store.inArea(areaId, (tx) => getRebuild(tx, one.base), 'rebuild.get')
    if (!rebuild) return 'gone'
    const cutting = cuttingOf(rebuild.settings)
    const { file } = one.about
    const found: ReadAgain = file === null || one.tries > MOST_TRIES ? { kind: 'unreadable' } : await this.parts.read(areaId, file, cutting, signal)
    signal.throwIfAborted()
    if (found.kind === 'later') return 'later'
    return store.inArea(areaId, async (tx) => {
      // somebody can have changed the settings again, or taken the document out
      if (!(await holdReread(tx, one.of, holder, until()))) return 'gone'
      const wanted = await getRebuild(tx, one.base)
      if (!wanted || cutOf(wanted.settings) !== cutName(cutting)) {
        await letGoRereads(tx, holder, one.of)
        return 'gone'
      }
      const base = (await getBase(tx, one.base))!
      // a document must not go because its file cannot be read any more
      const { parts, left, fields } = found.kind === 'text' ? found : { parts: await readDocumentParts(tx, one.of), left: { ...leftOut(one.about), notes: [...one.about.notes.filter((note) => note !== NOT_AGAIN), NOT_AGAIN] }, fields: one.about.fields }
      const all = found.kind === 'text' ? { ...fields, ...one.about.set } : fields
      // what was recognised before is told only when it is again
      const { recognised: _, ...about } = one.about
      const id = await putDocument(tx, base.shelf, { name: one.name, title: one.title, about: { ...about, ...(found.kind === 'text' ? withPage(left, one.about.page) : left), fields: all }, parts }, clock.now(), { fromEdition: null, fields: all, cut: cutName(cutting), isLast: true })
      await rereadDone(tx, one.of, id)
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
        if (!rebuild || (await planRereads(tx, base, rebuild.settings, clock.now(), PLANNED)) > 0) return null
        const { documents, read, waiting } = await rebuildProgress(tx, base, rebuild.settings, modelOf(areaId))
        if (read < documents || waiting > 0) return null
        const next = await openRebuilt(tx, base, rebuild, clock.now())
        return { base: id, version: next.number, documents, answers: await settingsAnswer(tx, clock, base, next, { madeBy: rebuild.madeBy, mayApprove: rebuild.answers }) }
      }, 'rebuild.open')
      if (version) opened.push(version)
    }
    return opened
  }
}
