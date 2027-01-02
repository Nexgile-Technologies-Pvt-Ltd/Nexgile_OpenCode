/**
 * The knowledge bases of an area, for people and for programs with a key (KBS-2, docs/agents/knowledge-bases.md): who may do what stands in
 * `rights.ts`, the reading of what they bring in `keeper.ts`, how a base is searched in `searching.ts`, and how agents search in `connector.ts`.
 *
 * For whoever may not see a base it is not there, and the answer is the same as for a name that nobody has given.
 */
import { createHash } from 'node:crypto'
import { wordsOf } from '@nexgile/agent-spec/documents'
import type { ReadingLevel } from '@nexgile/agent-spec/schema'
import type { Clock } from '../contracts/index.ts'
import { formOf } from '../documents/index.ts'
import { type FileProblem, type Files, whyRefused } from '../files/index.ts'
import { dayAfter, dayOf } from '../ledger/index.ts'
import { addAreaEvent } from '../record/index.ts'
import { type OutsideIndex, type OutsideOfBases, USUAL_SETTINGS } from '../search/index.ts'
import {
  deleteSource, erasePage, leaveRemovedOut, listSources, sourcesOfDocuments,
  addBase, addChange, addRemovalOf, lockBases, type AreaTx, baseOfFile, countReadBefore, countScans, type BaseDocumentRow, type BaseNow, type BaseRow, type BaseSettings, type ChangeRow, compareEditions, countBaseDocuments, countRoles, deleteBase, type Differences, type DocumentFilter, documentOfFile, documentIds, eraseDocument, type FileGiver, type FileRow, getArea, getBase, getBaseDocument,
  forgetUnreadable, getChange, getFile, getVersion, hasBaseFor, lastOf, letAnswer, listBaseDocuments, listBases, listReadsOf, type ReadsOfVersion, listChanges, listUnreadable, listVersions, listWorse, sizeOfReadable, forgetMarksOf, hiddenThere, type MadeBy, makeVersionLike, type NewBaseSettings, type NewItem, pageOf, readDocumentParts, readersOf, refuseWaiting, setBase, setReaders, type Store, type UnreadableRow, type VersionRow, wantPagesAgain, withdrawApproval, type Worse,
} from '../store/index.ts'
import { splitHead } from './head.ts'
import { baseFor, BaseRefused, editionFor, fromOutside, standsOutside, versionFor } from './allowed.ts'
import { fieldWithoutDays, saidOfDays } from './days.ts'
import { numberOfDocument } from './number-of-document.ts'
import { actorOf, madeByOf, ofVersion } from './of-version.ts'
import { tellBaseOwners } from './owners.ts'
import { type Asker, type BaseRights, isFromThere, mayMake, mayRead, NO_RIGHTS, readerOf, rightsOf, seesAll } from './rights.ts'
import { slowBases, type SlowSearch } from './slow.ts'
import { ONLY_HERE, readAsThere, type RightsThere } from './there.ts'
import type { BaseUser } from './users.ts'

/** So many documents come or go with one change. */
export const MOST_IN_A_CHANGE = 200
export const MOST_BASES = 500
/** A base is in few groups, and a few questions say what it is asked. */
export const MOST_LABELS = 10
export const MOST_EXAMPLES = 10
export const LONGEST_EXAMPLE = 300
/** So long an approval holds when nobody says a last day. */
const USUAL_DAYS = 365
const LOOK_AGAIN_MS = 100
/** Files of which the name of their document is known here. */
const MOST_NAMES = 5_000
/** A name that a person gives becomes an id with these signs. */
export const BASE_ID = /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/

/**
 * - `empty`: no version is there yet, and nothing is being read
 * - `reads`: documents are being read. What was there before answers meanwhile
 * - `waits`: a new version waits for the owner
 * - `unreadable`: some documents could not be read, and all the others answer
 * - `ready`: all of it answers
 */
export type BaseState = 'empty' | 'reads' | 'waits' | 'unreadable' | 'ready'

/** A version, as somebody hears of it. Without its numbers for those who only search: they would tell of documents that are not for them. */
export type VersionSeen = Omit<VersionRow, keyof typeof NO_NUMBERS> & { [Name in keyof typeof NO_NUMBERS]: number | null }

/** `documents`, `parts`: for whoever only searches, those that they may read. */
export interface BaseView extends BaseNow {
  state: BaseState
  may: BaseRights
  /** The agents and workflows that search in it: of the releases for new runs, and of those with open runs. */
  users: BaseUser[]
  /** Where its parts are searched when not in the database of the Runtime. Null: there. */
  index: IndexOfBase | null
  /** The last change has made the search worse: fewer known questions find the right part than before it. Null: it did not, or this one does not change the base. */
  worse: Worse | null
  /** Its meaning is compared slowly, because the database has no index for so many parts. Null: it is not. */
  slow: SlowSearch | null
  /** So many documents were read by an older version of the program, and can be read again (`BaseSearching.readAgain`). Null: this one does not change the base. */
  readBefore: number | null
  /** Names what somebody can say with `set`. Whoever sends it along changes nothing that they have not seen. */
  seen: string
}

/** `read`: the documents stand in an index that the company has already. `write`: our own documents, with their vectors in an index that the Runtime has made. */
export interface IndexOfBase {
  use: 'read' | 'write'
  /** Which store it is, and what people call it. */
  store: string
  title: string
  /** Null: the Runtime has not made it yet. */
  index: string | null
  /** The Runtime writes the texts of the documents there, and not their vectors alone. */
  texts: boolean
}

export interface GivenDocument {
  /** It names the document: the next text under it is a new version of the same one. */
  key: string
  /** Left out: what the head of a Markdown file says. Else as it is now, and for a new document the name of its file. */
  title?: string
  /** Where a person finds the original. Left out: as it is now. Null: there is none. */
  address?: string | null
  /** When it was changed where it comes from. */
  changedOn?: Date
  /** When it was made there. Left out: what its file says of itself, else as it is now. */
  madeOn?: Date
  /** When the file was last changed on the computer that it comes from. It counts only when neither `changedOn` nor the file itself says when the document was changed. */
  fileChangedOn?: Date
  /** `all`: whoever may search in the base. Left out: as they are now. */
  readers?: readonly string[] | 'all'
  /** What stands in it, in Markdown. */
  text?: string
  /** The number of a file that the same one has handed in. Without a text and without a file, the document keeps its own: only what is said about it is new. */
  file?: string
  /** What is known about it beside its text, such as `country: [DE, AT]`, for a search that takes only some documents. Left out: as it is now. What its own head says comes to that. */
  fields?: Readonly<Record<string, readonly string[]>>
}

export interface BasesParts {
  store: Store
  clock: Pick<Clock, 'now'>
  files: Pick<Files, 'begin' | 'receive' | 'get' | 'drop'>
  /** Which agents and workflows of the area search in which base. */
  usersOf(areaId: string): Promise<ReadonlyMap<string, BaseUser[]>>
  /** Null: a base is searched in the database of the Runtime. */
  indexOf?(areaId: string, base: string): IndexOfBase | null
  /** Its facts lie in a Neo4j of the customer, too, or are asked together with one. */
  hasGraph?(areaId: string, base: string): boolean
  /** Reads parts there, for whoever opens one. */
  outside?: OutsideOfBases
  /** Who may read the documents that come from another system with their rights. Left out: there are none. */
  there?: RightsThere
  /** There is something to read, or to end. */
  ring(): void
}

interface Change {
  put?: readonly GivenDocument[]
  remove?: readonly string[]
  /** Every document that this finds in the newest version goes, however many there are. */
  removeAll?: Looked
  /** The version that somebody has looked at. When one of the documents is another one by now, nothing is changed: they would take away what they have not read. */
  seen?: number
}
/** What somebody looks for among the documents of a version. */
export type Looked = Pick<DocumentFilter, 'words' | 'types' | 'only'>
interface Page<T> {
  limit?: number
  after?: T | null
}

export class KnowledgeBases {
  private readonly there: RightsThere
  /** The name of the document that is made of a file, which never changes. */
  private readonly namesOfFiles = new Map<string, string>()

  constructor(private readonly parts: BasesParts) {
    this.there = parts.there ?? ONLY_HERE
  }

  // --- The bases ----------------------------------------------------------------------------------------------------------------------------

  /** Those that this one may see, by their names. */
  async list(areaId: string, asker: Asker): Promise<BaseView[]> {
    const users = await this.parts.usersOf(areaId)
    return this.parts.store.inArea(areaId, async (tx) => {
      const rows = (await listBases(tx)).map((row) => ({ row, may: rightsOf(row, asker) })).filter(({ may }) => may.see)
      const worse = await listWorse(tx, rows.map(({ row }) => row.id))
      const slow = await slowBases(tx, this.inDatabase(areaId, rows.map(({ row }) => row)))
      const before = await countReadBefore(tx, rows.flatMap(({ row, may }) => (may.change ? [row] : [])))
      const views: BaseView[] = []
      for (const { row, may } of rows) views.push(viewOf(await this.asSeen(tx, row, may, asker), may, users, worse, slow, before, this.indexOf(areaId, row.id)))
      return views
    }, 'bases.list')
  }

  /** In which of these bases this one can test a search, with their titles. */
  async testedBy(areaId: string, asker: Asker, ids: readonly string[]): Promise<Map<string, string>> {
    const rows = await this.parts.store.inArea(areaId, (tx) => listBases(tx, [...new Set(ids)]), 'bases.tested')
    return new Map(rows.flatMap((row) => (((may) => may.search || may.change)(rightsOf(row, asker)) ? [[row.id, row.title] as const] : [])))
  }

  /** Whether there is a base for somebody with these roles, or one can be for them: whoever sees all of them sees that there is none yet. */
  async hasFor(areaId: string, roles: readonly string[]): Promise<boolean> {
    return seesAll(new Set(roles)) || this.parts.store.inArea(areaId, (tx) => hasBaseFor(tx, roles), 'bases.has')
  }

  /** Whoever only searches in a base hears of no document that is not for them, also not as a number: what is there is what they may read (#2087). */
  private async asSeen(tx: AreaTx, row: BaseNow, may: BaseRights, asker: Asker): Promise<BaseNow> {
    if (hearsNumbers(may, asker)) return row
    const names = await this.there.namesOf(tx, row, readerOf(asker))
    const size = row.inUse === 0 ? { documents: 0, parts: 0 } : await sizeOfReadable(tx, row.shelf, { edition: row.inUse, reader: names, readerThere: names })
    return { ...row, ...size, waiting: 0, unreadable: 0 }
  }

  private indexOf(areaId: string, id: string): IndexOfBase | null {
    return this.parts.indexOf?.(areaId, id) ?? null
  }

  /** Those whose parts are compared in the database of the Runtime, and not in an index of the company. */
  private inDatabase(areaId: string, rows: readonly BaseNow[]): BaseNow[] {
    return rows.filter(({ id }) => !this.indexOf(areaId, id)?.index)
  }

  /** `withoutDays`: the field by whose day the documents should count, when none of them has one in the newest version. For whoever changes the base. */
  async get(areaId: string, asker: Asker, id: string): Promise<BaseView & { withoutDays: string | null }> {
    return this.withUsers(areaId, asker, id, await this.parts.usersOf(areaId))
  }

  private withUsers(areaId: string, asker: Asker, id: string, users: ReadonlyMap<string, BaseUser[]>): Promise<BaseView & { withoutDays: string | null }> {
    return this.parts.store.inArea(areaId, async (tx) => {
      const { may } = await baseFor(tx, asker, id, 'see')
      const rows = await listBases(tx, [id])
      const newest = may.change ? await getVersion(tx, id, rows[0]!.latest) : null
      const view = viewOf(await this.asSeen(tx, rows[0]!, may, asker), may, users, await listWorse(tx, [id]), await slowBases(tx, this.inDatabase(areaId, rows)), await countReadBefore(tx, may.change ? rows : []), this.indexOf(areaId, id))
      return { ...view, withoutDays: newest && (await fieldWithoutDays(tx, rows[0]!, newest)) }
    }, 'bases.get')
  }

  /** How much is read of the pages that are pictures in its documents, and how many of them there are. For whoever searches in it. */
  scans(areaId: string, asker: Asker, id: string): Promise<{ reading: ReadingLevel | null; mayChange: boolean; seen: string; documents: number; pages: number; next: number }> {
    return this.parts.store.inArea(areaId, async (tx) => {
      const { base, may } = await baseFor(tx, asker, id, 'search')
      return { reading: base.reading, mayChange: may.set, seen: tokenOf(base), ...(await countScans(tx, base)) }
    }, 'bases.scans')
  }

  /** Of whom a base can be, and who can search in it: the roles of the area with the number of their people. For whoever makes bases, or has one. */
  choices(areaId: string, asker: Asker): Promise<Array<{ role: string; people: number }>> {
    return this.parts.store.inArea(areaId, async (tx) => {
      const bases = await listBases(tx)
      if (!mayMake(asker) && !bases.some((base) => rightsOf(base, asker).set)) throw new BaseRefused('not_allowed', 'This is for whoever makes knowledge bases or looks after one.')
      const known = new Map((await countRoles(tx)).map(({ role, people }) => [role, people]))
      // a role that a base names can be one that nobody has now
      for (const { owner, editors, searchers } of bases) for (const role of [owner, ...editors, ...searchers]) known.set(role, known.get(role) ?? 0)
      return [...known].map(([role, people]) => ({ role, people })).toSorted((a, b) => (a.role < b.role ? -1 : 1))
    }, 'bases.choices')
  }

  async make(areaId: string, asker: Asker, { id, ...settings }: NewBaseSettings & { id: string }): Promise<BaseView> {
    if (!mayMake(asker)) throw new BaseRefused('not_allowed', 'This needs the role administrator or builder in this area.')
    const { store, clock } = this.parts
    // what the answer needs of the object store comes first: where that is away, nobody hears "not done" about a base that is there, and "the name is taken" when they ask again
    const users = await this.parts.usersOf(areaId)
    await store.inArea(areaId, async (tx) => {
      await lockBases(tx)
      if ((await listBases(tx)).length >= MOST_BASES) throw new BaseRefused('too_many', `This area has ${MOST_BASES} knowledge bases, and there can be no more.`)
      if (!(await addBase(tx, { ...settings, id, madeBy: madeByOf(asker), settings: USUAL_SETTINGS }, clock.now()))) throw new BaseRefused('exists', `There is a knowledge base with the name "${id}" already. Choose another one.`)
      await addAreaEvent(tx, clock, { type: 'base.made', v: 1, actor: actorOf(madeByOf(asker)), details: { base: id, ...saidOf({ ...settings, writers: settings.writers ?? [], labels: settings.labels ?? [], examples: settings.examples ?? [], reading: settings.reading ?? null }) } })
    }, 'bases.make')
    return this.withUsers(areaId, asker, id, users)
  }

  /**
   * Changes what is named, and nothing else of the settings. `seen`: what this one has looked at. When somebody else has changed it meanwhile, nothing
   * is changed. Where all of it is so already nobody is refused: a request whose answer got lost is sent again.
   */
  async set(areaId: string, asker: Asker, id: string, changed: Partial<BaseSettings>, { seen }: { seen?: string } = {}): Promise<BaseView> {
    const { store, clock } = this.parts
    await store.inArea(areaId, async (tx) => {
      const { base, may } = await baseFor(tx, asker, id, 'set', { holds: true })
      const next: BaseSettings = { ...settingsIn(base), ...changed }
      if (next.owner !== base.owner && !may.give) throw new BaseRefused('not_allowed', 'Only an administrator gives a knowledge base another owner.')
      const [before, after] = [saidOf(settingsIn(base)), saidOf(next)]
      const isSame = JSON.stringify([base.title, base.about, base.examples, before]) === JSON.stringify([next.title, next.about, next.examples, after])
      if (isSame) return
      if (seen !== undefined && seen !== tokenOf(base)) throw new BaseRefused('changed', 'Somebody else has changed this knowledge base since you have opened it. Look at it once more, and then change it.')
      const at = clock.now()
      await setBase(tx, id, next, at)
      // the text of the documents is what the base wants to be read of their pages: more of it from now on, or less
      if (next.reading !== base.reading) await wantPagesAgain(tx, base, null)
      // nobody has to approve anything any more, so nothing waits
      const answers = !next.needsApproval && base.latest > base.inUse
      if (answers) await letAnswer(tx, id, base.latest, at)
      await tellBaseOwners(tx, at)
      await addAreaEvent(tx, clock, { type: 'base.changed', v: 1, actor: actorOf(madeByOf(asker)), details: { base: id, before, after, ...(answers && { version: base.latest }) } })
    }, 'bases.set')
    // a run can wait for what answers now
    this.parts.ring()
    return this.get(areaId, asker, id)
  }

  /** With all of its documents and versions. */
  async remove(areaId: string, asker: Asker, id: string): Promise<void> {
    const { store, clock, usersOf } = this.parts
    // first whether it is there for them: the agents of a base are a hint, too
    await store.inArea(areaId, (tx) => baseFor(tx, asker, id, 'set'), 'bases.may_remove')
    const index = this.indexOf(areaId, id)
    if (index) throw new BaseRefused('has_index', `This knowledge base ${index.use === 'read' ? 'is searched in an index' : 'keeps its vectors in an index'} of ${index.title}. An administrator takes that away first, and then it can be deleted.`)
    if (this.parts.hasGraph?.(areaId, id)) throw new BaseRefused('has_graph', 'The facts of this knowledge base are connected with a Neo4j. An administrator brings them back first, and then it can be deleted.')
    const users = (await usersOf(areaId)).get(id) ?? []
    const [byName, byLabel] = [users.filter(({ label }) => label === undefined), users.filter(({ label }) => label !== undefined)]
    if (byName.length > 0) throw new BaseRefused('in_use', `${namesOf(byName)} ${useOf(byName)} this knowledge base. Install releases that do not name it, and wait for the end of their open runs. Then it can be deleted.`)
    if (byLabel.length > 0) throw new BaseRefused('in_use', `${namesOf(byLabel)} ${useOf(byLabel)} this knowledge base by its ${labelsOf(byLabel)}. Take that away from it first, and then it can be deleted.`)
    await store.inArea(areaId, async (tx) => {
      const { base } = await baseFor(tx, asker, id, 'set', { holds: true })
      // the texts of a reading that goes on belong to no document yet
      for (const source of await listSources(tx, id)) await deleteSource(tx, source.id)
      await deleteBase(tx, base, clock.now())
      await tellBaseOwners(tx, clock.now())
      await addAreaEvent(tx, clock, { type: 'base.deleted', v: 1, actor: actorOf(madeByOf(asker)), details: { base: id, version: base.latest } })
    }, 'bases.remove')
    this.parts.ring()
  }

  // --- Documents ----------------------------------------------------------------------------------------------------------------------------

  /** Brings documents and takes others out. They are read in the background, and all of them answer from the next version on. */
  async change(areaId: string, asker: Asker, id: string, { put = [], remove = [], removeAll, seen }: Change): Promise<ChangeRow> {
    if (removeAll !== undefined) return this.removeAll(areaId, asker, id, removeAll, seen)
    const { store, clock, files } = this.parts
    const by = giverOf(asker)
    const names = [...put.map(({ key }) => key), ...remove]
    await this.mayChange(areaId, asker, id)
    const twice = names.find((name, at) => names.indexOf(name) !== at)
    if (twice !== undefined) throw new BaseRefused('twice', `This change names the document "${twice}" two times. Name each document once.`)
    // nothing of the change is written before all of its files are here
    const own: string[] = []
    try {
      const comes: Array<Omit<GivenDocument, 'file'> & { file: string | null }> = []
      for (const document of put) {
        const file = document.file ?? (document.text === undefined ? null : await this.keep(areaId, by, document))
        if (document.file === undefined && file !== null) own.push(file)
        comes.push({ ...document, file })
      }
      const change = await store.inArea(areaId, async (tx) => {
        const { base } = await baseFor(tx, asker, id, 'change', { holds: true })
        for (const { key, file } of put) if (file !== undefined) await this.isUsable(tx, by, key, file)
        if (seen !== undefined) await this.isAsSeen(tx, base, seen, { names })
        const [hidden] = remove.length === 0 ? [] : await hiddenThere(tx, base, remove, await this.there.namesOf(tx, base, readerOf(asker)))
        if (hidden !== undefined) throw new BaseRefused('not_there', `There is no document "${hidden}" in this knowledge base.`)
        const [owned] = await sourcesOfDocuments(tx, base, comes.filter(({ file }) => file !== null).map(({ key }) => key))
        if (owned) throw new BaseRefused('from_source', `A source of this knowledge base brings the document "${owned[0]}", and would write over your text. Change it where it comes from, or take it out here first.`)
        const last = await lastOf(tx, base, comes.map(({ key }) => key))
        const known = new Set<string>()
        const items = comes.map(({ key, text, title, changedOn, madeOn, fileChangedOn, readers = null, file: given, address, fields }): NewItem => {
          const before = last.get(key)
          const said = { address: address === undefined ? (before?.address ?? null) : address, fields: fields ?? before?.fields ?? {} }
          if (given === null) {
            // the same text once more, about which something else is known now
            if (!before?.file) throw new BaseRefused('bad_file', before ? `The file of the document "${key}" is not here any more. Send it once more.` : `There is no document "${key}" in this knowledge base yet, so say what stands in it: send a text or a file.`)
            known.add(before.file)
            return { what: 'put', name: key, title: title ?? before.title, changedOn: changedOn ?? before.changedOn, madeOn: madeOn ?? before.madeOn, fileChangedOn: before.fileChangedOn, source: before.source, about: before.about, kept: before.kept, readers, file: before.file, ...said }
          }
          // a file says itself what it is called, once it is read
          const called = title ?? (text === undefined ? null : splitHead(new TextEncoder().encode(text)).title ?? before?.title ?? key)
          // the next run of the same package still replaces what a person has put right
          return { what: 'put', name: key, title: called, changedOn: changedOn ?? null, madeOn: madeOn ?? null, fileChangedOn: fileChangedOn ?? null, source: null, kept: before?.kept ? { package: before.kept.package } : null, readers, file: given, ...said }
        })
        const number = await addChange(tx, base.id, madeByOf(asker), [...items, ...remove.map((name): NewItem => ({ what: 'remove', name }))], clock.now(), known)
        if (number === null) throw new BaseRefused('bad_file', 'One of these files belongs to something else by now, or its time is over. Send it again.')
        if (remove.length > 0) await leaveRemovedOut(tx, base.id, number, asker.id, clock.now())
        return (await getChange(tx, base.id, number))!
      }, 'bases.change')
      this.parts.ring()
      return change
    } catch (err) {
      for (const file of own) await files.drop(areaId, file, by).catch(() => {})
      throw err
    }
  }

  private async removeAll(areaId: string, asker: Asker, id: string, looked: Looked, seen: number | undefined): Promise<ChangeRow> {
    const { store, clock } = this.parts
    const change = await store.inArea(areaId, async (tx) => {
      const { base } = await baseFor(tx, asker, id, 'change', { holds: true })
      // nobody takes away what they cannot see in the list
      const which = { ...looked, readerThere: await this.there.namesOf(tx, base, readerOf(asker)) }
      if (seen !== undefined) await this.isAsSeen(tx, base, seen, which)
      const number = base.latest === base.startsAfter ? null : await addRemovalOf(tx, base, madeByOf(asker), { ...which, edition: base.latest }, clock.now())
      if (number === null) throw new BaseRefused('no_difference', 'The newest version has no such document.')
      await leaveRemovedOut(tx, base.id, number, asker.id, clock.now())
      return (await getChange(tx, base.id, number))!
    }, 'bases.remove_all')
    this.parts.ring()
    return change
  }

  /** Whether these documents are still what somebody has seen in this version. What others have brought or changed since then, nobody takes away without having read it. */
  private async isAsSeen(tx: AreaTx, base: BaseRow, seen: number, which: Looked & Pick<DocumentFilter, 'names' | 'readerThere'>): Promise<void> {
    if (seen === base.latest) return
    await versionFor(tx, base, { ...NO_RIGHTS, change: true }, seen)
    const { added, changed } = await compareEditions(tx, base.shelf, { from: seen, to: base.latest, limit: 1, among: { ...which, edition: base.latest } })
    if (added + changed > 0) throw new BaseRefused('changed', `${added + changed === 1 ? 'One of these documents is' : `${added + changed} of these documents are`} not what they were in version ${seen}: version ${base.latest} is there now. Look at it, and then send your change again.`)
  }

  /** One document whose bytes come in one after the other, such as a file that somebody sends with `curl`. */
  async put(areaId: string, asker: Asker, id: string, document: Omit<GivenDocument, 'file' | 'text'>, sent: { name: string; size: number; type?: string; digest?: string; bytes: AsyncIterable<Uint8Array> }): Promise<ChangeRow> {
    await this.mayChange(areaId, asker, id)
    const file = await this.take(areaId, asker, sent)
    try {
      return await this.change(areaId, asker, id, { put: [{ ...document, file }] })
    } catch (err) {
      await this.parts.files.drop(areaId, file, giverOf(asker)).catch(() => {})
      throw err
    }
  }

  private async take(areaId: string, asker: Asker, { name, size, type, digest, bytes }: { name: string; size: number; type?: string; digest?: string; bytes: AsyncIterable<Uint8Array> }): Promise<string> {
    const { files } = this.parts
    const by = giverOf(asker)
    const begun = await files.begin({ areaId, by, name, size, forBase: true, ...(type !== undefined && { type }), ...(digest !== undefined && { digest }) })
    if (begun.kind === 'refused') throw ofFile(begun)
    try {
      const received = await files.receive({ areaId, id: begun.file.id, by, from: 0, bytes })
      if (received.kind === 'refused') throw ofFile(received)
      if (received.file.state === 'coming') throw new BaseRefused('bad_file', `Only ${received.file.received} of the ${size} bytes of this file came. Send it again.`)
      return begun.file.id
    } catch (err) {
      await files.drop(areaId, begun.file.id, by).catch(() => {})
      throw err
    }
  }

  /** A text that stands in the request itself. */
  private async keep(areaId: string, by: FileGiver, { key, text = '' }: GivenDocument): Promise<string> {
    const { files } = this.parts
    const bytes = new TextEncoder().encode(text)
    if (bytes.length === 0) throw new BaseRefused('bad_file', `There is no text in the document "${key}".`)
    const begun = await files.begin({ areaId, by, name: formOf(key) === 'markdown' ? key : `${key}.md`, type: 'text/markdown', size: bytes.length, forBase: true })
    if (begun.kind === 'refused') throw ofFile(begun)
    const received = await files.receive({ areaId, id: begun.file.id, by, from: 0, bytes: once(bytes) })
    if (received.kind === 'refused') {
      await files.drop(areaId, begun.file.id, by).catch(() => {})
      throw ofFile(received)
    }
    return begun.file.id
  }

  private async isUsable(tx: AreaTx, by: FileGiver, key: string, id: string): Promise<void> {
    const file: FileRow | null = await getFile(tx, id)
    const say = (what: string) => new BaseRefused('bad_file', `The file of the document "${key}" ${what}`)
    if (!file || file.givenBy.kind !== by.kind || file.givenBy.id !== by.id) throw say('is not here: you gave none with this number, or its time is over. Send the file first, and then name its number.')
    if (file.state === 'coming') throw say(`is not whole: ${file.received} of its ${file.size} bytes are here. Send the rest first.`)
    if (file.state === 'refused') throw say(`cannot be used. ${whyRefused(file)}`)
  }

  /** The changes, the newest first, below `after`. */
  changes(areaId: string, asker: Asker, id: string, { after = null, limit }: Page<number> = {}): Promise<ChangeRow[]> {
    return this.parts.store.inArea(areaId, async (tx) => {
      await baseFor(tx, asker, id, 'change')
      return listChanges(tx, id, { before: after, ...(limit !== undefined && { limit }) })
    }, 'bases.changes')
  }

  getChange(areaId: string, asker: Asker, id: string, number: number): Promise<ChangeRow> {
    return this.parts.store.inArea(areaId, async (tx) => {
      await baseFor(tx, asker, id, 'change')
      const change = await getChange(tx, id, number)
      if (!change) throw new BaseRefused('not_there', 'There is no change with this number.')
      return change
    }, 'bases.get_change')
  }

  /** The change once all of its documents are read, or as it is after so many milliseconds: most are read before somebody has asked again. */
  async whenRead(areaId: string, asker: Asker, id: string, change: ChangeRow, patienceMs: number, signal?: AbortSignal): Promise<ChangeRow> {
    for (const end = performance.now() + patienceMs; change.endedAt === null && !signal?.aborted; ) {
      const left = end - performance.now()
      if (left <= 0) break
      await Bun.sleep(Math.min(LOOK_AGAIN_MS, left))
      change = await this.getChange(areaId, asker, id, change.number)
    }
    return change
  }

  /** Whether this one may bring documents to the base, before they send a file for it. */
  async mayChange(areaId: string, asker: Asker, id: string): Promise<void> {
    await this.parts.store.inArea(areaId, (tx) => baseFor(tx, asker, id, 'change'), 'bases.may_change')
    const index = this.parts.outside?.of(areaId, id)
    if (index) throw standsOutside(index, 'Documents are added, changed and deleted there.')
  }

  /** What nobody could read, by its name. */
  async unreadable(areaId: string, asker: Asker, id: string, { after = null, limit }: Page<string> = {}): Promise<UnreadableRow[]> {
    const read = () => this.parts.store.inArea(areaId, async (tx) => {
      const { base } = await baseFor(tx, asker, id, 'change')
      return listUnreadable(tx, base, { after, readerThere: await this.there.namesOf(tx, base, readerOf(asker)), ...(limit !== undefined && { limit }) })
    }, 'bases.unreadable')
    const { found, closed } = await readAsThere(this.there, areaId, id, read, (rows) => rows.map(({ name }) => name))
    return found.filter(({ name }) => !closed.has(name))
  }

  /** Takes one off that list, or all of them, once somebody has seen it. No document changes by it. */
  async forgetUnreadable(areaId: string, asker: Asker, id: string, name: string | null): Promise<void> {
    await this.parts.store.inArea(areaId, async (tx) => {
      await baseFor(tx, asker, id, 'change')
      await forgetUnreadable(tx, id, name)
    }, 'bases.forget_unreadable')
  }

  /**
   * The documents of a version, by their names: for whoever changes them all of them, and for others those that they may read. One that has its rights from another system is only for
   * those who may read it there, whoever they are here. `notAsked`: the sources that could not say it now for some of them.
   */
  async documents(areaId: string, asker: Asker, id: string, { version, after = null, limit, ...looked }: Page<string> & Looked & { version?: number } = {}): Promise<{ version: number; documents: BaseDocumentRow[]; /** So many documents fit, on this page and on all others. */ count: number; /** Behind this name there are others. Null: that were all. */ next: string | null; notAsked: string[] }> {
    const most = mostOf(limit)
    const read = () => this.parts.store.inArea(areaId, async (tx) => {
      const { base, may } = await baseFor(tx, asker, id, 'search', { orElse: 'change' })
      const edition = await editionFor(tx, base, may, version)
      if (edition === 0) return { version: 0, documents: [], count: 0 }
      const names = await this.there.namesOf(tx, base, readerOf(asker))
      const filter = { ...looked, edition, reader: may.change ? null : names, readerThere: names }
      return { version: edition, documents: await listBaseDocuments(tx, base.shelf, { ...filter, after, limit: most + 1 }), count: await countBaseDocuments(tx, base.shelf, filter) }
    }, 'bases.documents')
    const { found, closed, sources } = await readAsThere(this.there, areaId, id, read, ({ documents }) => documents.map(({ name }) => name))
    const { page, last } = pageOf(found.documents, most)
    const isOpen = ({ name }: { name: string }): boolean => !closed.has(name)
    return { ...found, documents: page.filter(isOpen), count: found.count - found.documents.filter((one) => !isOpen(one)).length, next: last?.name ?? null, notAsked: sources }
  }

  /**
   * One document with its text as it stands in a version. `texts` null: this one changes documents, and may not read this one. They still see that it is there, as in the
   * list, so that they can say again who may read it, or take it out.
   */
  async document(areaId: string, asker: Asker, id: string, name: string, version?: number): Promise<BaseDocumentRow & { inVersion: number; texts: Array<{ place: string; text: string }> | null }> {
    const index = this.parts.outside?.of(areaId, id)
    if (index) return this.partOutside(index, areaId, asker, id, name)
    await this.isOpenThere(areaId, asker, id, name, 'change')
    return this.parts.store.inArea(areaId, async (tx) => {
      const { base, may } = await baseFor(tx, asker, id, 'search', { orElse: 'change' })
      const names = await this.there.namesOf(tx, base, readerOf(asker))
      const { row, edition } = await this.documentIn(tx, { base, may, name, version, reader: may.change ? null : names })
      if (isFromThere(row.readers) && !mayRead(row.readers, names)) throw notForYou()
      return { ...row, inVersion: edition, texts: may.search && mayRead(row.readers, names) ? await readDocumentParts(tx, row.id) : null }
    }, 'bases.document')
  }

  /** In which versions runs have read this document, and how many. Whoever changes documents hears the numbers, and not which runs these are. `document`: as the record of a run calls it. */
  async readsOf(areaId: string, asker: Asker, id: string, name: string): Promise<{ document: string; versions: ReadsOfVersion[] }> {
    return this.parts.store.inArea(areaId, async (tx) => {
      const document = numberOfDocument((await baseFor(tx, asker, id, 'change')).base.id, name)
      return { document, versions: await listReadsOf(tx, document) }
    }, 'bases.reads_of')
  }

  /** Before somebody gets a document of another system, that one says who may read it. Whoever does not read in the base makes nobody ask. */
  private async isOpenThere(areaId: string, asker: Asker, id: string, name: string, orElse?: keyof BaseRights): Promise<void> {
    const read = () => this.parts.store.inArea(areaId, async (tx) => void (await baseFor(tx, asker, id, 'search', { ...(orElse && { orElse }) })), 'bases.may_read')
    const { closed, gone } = await readAsThere(this.there, areaId, id, read, () => [name])
    if (closed.has(name) || gone.has(name)) throw notForYou()
  }

  /** A part in an index of the company, by the id that it has there. Whoever may not read it hears the same as when it is not there. */
  private async partOutside(index: OutsideIndex, areaId: string, asker: Asker, id: string, name: string): Promise<Awaited<ReturnType<KnowledgeBases['document']>>> {
    await this.parts.store.inArea(areaId, (tx) => baseFor(tx, asker, id, 'search'), 'bases.may_read')
    const found = await fromOutside(this.parts.outside!.search.one(index, { areaId, id: name, reader: readerOf(asker) }))
    if (!found) throw notForYou()
    const { of: { about, ...row }, text } = found
    return {
      ...row, parts: 1, words: wordsOf(text).length, readers: null, inVersion: 0, texts: [{ place: '', text }],
      about: { address: about.address as string | null, changedAt: about.changedAt as string | null, version: '0', notes: [], noticed: [], isInPart: false, file: null, type: 'text/plain', bytes: Buffer.byteLength(text), source: null, fields: {}, set: {} },
    }
  }

  /** The file of which the text was read, as somebody gave it. Null: it is not here any more, or the document never had one. */
  async file(areaId: string, asker: Asker, id: string, name: string, version?: number): Promise<FileRow | null> {
    if (this.parts.outside?.of(areaId, id)) return null
    await this.isOpenThere(areaId, asker, id, name)
    return this.parts.store.inArea(areaId, async (tx) => {
      const { base, may } = await baseFor(tx, asker, id, 'search')
      const { row } = await this.documentIn(tx, { base, may, name, version, reader: await this.there.namesOf(tx, base, readerOf(asker)) })
      return typeof row.about.file === 'string' ? getFile(tx, row.about.file) : null
    }, 'bases.file')
  }

  /**
   * The document that is made of this file, for whoever may read it there: in the version that answers, or in the newest other one that is open to them.
   * Null: the file belongs to no base, no version has it any more, or it is not for this one.
   */
  async ofFile(areaId: string, asker: Asker, fileId: string): Promise<{ file: FileRow; base: string; title: string; name: string; document: string; version: number; isNow: boolean; mayChange: boolean } | null> {
    const { store } = this.parts
    const key = `${areaId}/${fileId}`
    try {
      const found = await store.inArea(areaId, async (tx) => {
        const of = await baseOfFile(tx, fileId)
        if (of === null) return null
        const { base, may } = await baseFor(tx, asker, of, 'search')
        const document = await documentOfFile(tx, base, fileId, { name: this.namesOfFiles.get(key) ?? null, mayChange: may.change })
        return document && { base: base.id, ...document }
      }, 'bases.of_file')
      if (!found) return null
      // whoever goes through all documents for it does so once
      if (this.namesOfFiles.size >= MOST_NAMES) this.namesOfFiles.delete(this.namesOfFiles.keys().next().value!)
      this.namesOfFiles.set(key, found.name)
      const { base: id, name, edition: version } = found
      await this.isOpenThere(areaId, asker, id, name)
      return await store.inArea(areaId, async (tx) => {
        const { base, may } = await baseFor(tx, asker, id, 'search')
        const { row } = await this.documentIn(tx, { base, may, name, version, reader: await this.there.namesOf(tx, base, readerOf(asker)) })
        const file = await getFile(tx, fileId)
        return file && { file, base: id, title: base.title, name, document: row.title, version, isNow: version === base.inUse, mayChange: may.change }
      }, 'bases.file')
    } catch (error) {
      if (error instanceof BaseRefused) return null
      throw error
    }
  }

  /** `reader` null: whoever reads it. */
  private async documentIn(tx: AreaTx, { base, may, name, version, reader }: { base: BaseRow; may: BaseRights; name: string; version: number | undefined; reader: readonly string[] | null }): Promise<{ row: BaseDocumentRow; edition: number }> {
    const edition = await editionFor(tx, base, may, version)
    const row = edition === 0 ? null : await getBaseDocument(tx, base.shelf, { name, edition, reader })
    if (!row) throw notForYou()
    return { row, edition }
  }

  /** Who may read this document from now on, in every version. Null: whoever may search in the base. `was`: who could, when somebody last looked; another change since then is not overwritten. */
  async setReaders(areaId: string, asker: Asker, id: string, name: string, readers: readonly string[] | null, was?: readonly string[] | null): Promise<void> {
    const { store, clock } = this.parts
    await store.inArea(areaId, async (tx) => {
      const { base } = await baseFor(tx, asker, id, 'change', { holds: true })
      const isHidden = await this.isHidden(tx, base, asker, name)
      const now = (await readersOf(tx, base.shelf, [name])).get(name)
      if (!isHidden && now !== undefined && isFromThere(now)) throw new BaseRefused('rights_there', 'This document has the rights of the system that it comes from. Change there who may read it.')
      if (!isHidden && now !== undefined && was !== undefined && !isSameReaders(now, was) && !isSameReaders(now, readers)) throw new BaseRefused('changed', 'Somebody else has changed meanwhile who may read this document. Look at it again.')
      if (isHidden || !(await setReaders(tx, base.shelf, name, readers))) throw new BaseRefused('not_there', 'There is no such document in this knowledge base.')
      await addAreaEvent(tx, clock, { type: 'base.readers_changed', v: 1, actor: actorOf(madeByOf(asker)), details: { base: id, documents: 1, readers: readers === null ? null : [...readers] } })
    }, 'bases.readers')
  }

  /** For whoever looks after the base, one that they may not read in its own system is not there. */
  private async isHidden(tx: AreaTx, base: BaseRow, asker: Asker, name: string): Promise<boolean> {
    return (await hiddenThere(tx, base, [name], await this.there.namesOf(tx, base, readerOf(asker)))).size > 0
  }

  /** Takes a document out of every version, with its file: what must not be kept, such as the data of a person. The next version has it no more. */
  async erase(areaId: string, asker: Asker, id: string, name: string): Promise<void> {
    const { store, clock } = this.parts
    await store.inArea(areaId, async (tx) => {
      const { base } = await baseFor(tx, asker, id, 'set', { holds: true })
      if (await this.isHidden(tx, base, asker, name)) throw new BaseRefused('not_there', 'There is no such document in this knowledge base.')
      const texts = await eraseDocument(tx, base, name)
      // the marks have its text
      await forgetMarksOf(tx, id, name, clock.now())
      await erasePage(tx, id, name, asker.id, clock.now())
      if (texts === 0) throw new BaseRefused('not_there', 'There is no such document in this knowledge base.')
      await addAreaEvent(tx, clock, { type: 'base.document_erased', v: 1, actor: actorOf(madeByOf(asker)), details: { base: id, texts } })
    }, 'bases.erase')
    this.parts.ring()
  }

  /** Which of these documents this one may take out. An empty name stands for the questions of the base. The others are not named to them. */
  async erasable(areaId: string, asker: Asker, documents: ReadonlyArray<{ base: string; name: string }>): Promise<Array<{ base: string; name: string }>> {
    return this.parts.store.inArea(areaId, async (tx) => {
      const may: Array<{ base: string; name: string }> = []
      for (const [id, all] of Map.groupBy(documents, ({ base }) => base)) {
        const base = await getBase(tx, id)
        if (!base || !rightsOf(base, asker).set) continue
        const hidden = await hiddenThere(tx, base, all.flatMap(({ name }) => (name === '' ? [] : [name])), await this.there.namesOf(tx, base, readerOf(asker)))
        may.push(...all.filter(({ name }) => !hidden.has(name)))
      }
      return may
    }, 'bases.erasable')
  }

  /** The same for the program, when somebody who may do it has said so before: a person has asked to be deleted. Gives the ids that the document had, which an index outside may still know. */
  async eraseFor(areaId: string, by: MadeBy, id: string, name: string): Promise<string[]> {
    const { store, clock } = this.parts
    const ids = await store.inArea(areaId, async (tx) => {
      const base = await getBase(tx, id, { holds: true })
      if (!base) return []
      const its = await documentIds(tx, base.shelf, name)
      const texts = await eraseDocument(tx, base, name)
      await forgetMarksOf(tx, id, name, clock.now())
      await erasePage(tx, id, name, by.id, clock.now())
      if (texts > 0) await addAreaEvent(tx, clock, { type: 'base.document_erased', v: 1, actor: actorOf(by), details: { base: id, texts } })
      return its
    }, 'bases.erase')
    this.parts.ring()
    return ids
  }

  // --- Versions -----------------------------------------------------------------------------------------------------------------------------

  /** The newest first, below `after`. */
  async versions(areaId: string, asker: Asker, id: string, { after = null, limit }: Page<number> = {}): Promise<VersionSeen[]> {
    const read = () => this.parts.store.inArea(areaId, async (tx) => {
      const { base, may } = await baseFor(tx, asker, id, 'see')
      const rows = await listVersions(tx, id, { before: after, ...(limit !== undefined && { limit }) })
      // the names of documents are for those who may see every document
      if (!may.change) return { rows: rows.map((row) => ({ ...row, named: [], ...(hearsNumbers(may, asker) ? {} : NO_NUMBERS) })), hidden: new Set<string>() }
      return { rows, hidden: await hiddenThere(tx, base, namedIn(rows), await this.there.namesOf(tx, base, readerOf(asker))) }
    }, 'bases.versions')
    const { found: { rows, hidden }, closed } = await readAsThere(this.there, areaId, id, read, (found) => namedIn(found.rows))
    return rows.map((row) => ({ ...row, named: row.named.filter(({ name }) => !hidden.has(name) && !closed.has(name)) }))
  }

  /** Which documents the version `to` has other than the version `from`: for whoever may see every document. */
  async compare(areaId: string, asker: Asker, id: string, { from, to, after = null, limit }: Page<string> & { from: number; to: number }): Promise<Differences & { /** Behind this name there are others. Null: that were all. */ next: string | null }> {
    const most = mostOf(limit)
    const read = () => this.parts.store.inArea(areaId, async (tx) => {
      const { base, may } = await baseFor(tx, asker, id, 'change')
      // before the first version there was nothing
      for (const number of [from, to]) if (number !== base.startsAfter) await versionFor(tx, base, may, number)
      const readerThere = await this.there.namesOf(tx, base, readerOf(asker))
      return compareEditions(tx, base.shelf, { from, to, after, readerThere, limit: most + 1 })
    }, 'bases.compare')
    const { found, closed } = await readAsThere(this.there, areaId, id, read, ({ documents }) => documents.map(({ name }) => name))
    const { page, last } = pageOf(found.documents, most)
    return { ...found, documents: page.filter(({ name }) => !closed.has(name)), next: last?.name ?? null }
  }

  /**
   * From now on the newest version answers, and agents may decide by it until this day. `number`: the version that the owner has looked at. The
   * one that answers already can be approved for longer.
   */
  async approve(areaId: string, asker: Asker, id: string, number: number, { until: last, note }: { /** Left out: a year. */ until?: string; note: string | null }): Promise<void> {
    const { store, clock } = this.parts
    await store.inArea(areaId, async (tx) => {
      const { base } = await baseFor(tx, asker, id, 'approve', { holds: true })
      if (!base.needsApproval) throw new BaseRefused('not_waiting', 'New versions of this knowledge base answer at once, so there is nothing to approve. Its settings can ask for an approval.')
      const version = await getVersion(tx, id, number)
      if (!version) throw new BaseRefused('not_there', 'There is no version with this number.')
      if (version.refusedAt || number < base.inUse) throw new BaseRefused('not_waiting', version.refusedAt ? 'This version was refused. Bring the documents again, or go back to an older version.' : 'A newer version answers already. To use this one again, go back to it.')
      const at = clock.now()
      const today = dayOf(at, (await getArea(tx))!.timeZone)
      const until = last ?? dayAfter(today, USUAL_DAYS)
      if (until < today) throw new BaseRefused('bad_day', 'This last day is over already. Choose today or a later one.')
      await letAnswer(tx, id, number, at, { by: asker.id, at, note, until })
      await tellBaseOwners(tx, at)
      await addAreaEvent(tx, clock, { type: 'base.approved', v: 1, actor: actorOf(madeByOf(asker)), details: { base: id, version: number, until, isNew: number > base.inUse } })
    }, 'bases.approve')
    this.parts.ring()
  }

  /** Agents do not decide by the version in use any more. They still explain with it. */
  async withdraw(areaId: string, asker: Asker, id: string, note: string | null): Promise<void> {
    const { store, clock } = this.parts
    await store.inArea(areaId, async (tx) => {
      const { base } = await baseFor(tx, asker, id, 'set', { holds: true })
      const version = await getVersion(tx, id, base.inUse)
      if (!version || version.approvedUntil === null) throw new BaseRefused('not_waiting', 'Nobody has approved the version that answers, so there is nothing to withdraw.')
      const at = clock.now()
      await withdrawApproval(tx, id, base.inUse, { by: asker.id, at, note })
      await tellBaseOwners(tx, at)
      await addAreaEvent(tx, clock, { type: 'base.approval_withdrawn', v: 1, actor: actorOf(madeByOf(asker)), details: { base: id, version: base.inUse } })
    }, 'bases.withdraw')
  }

  /**
   * Nothing of what waits ever answers. The next change builds on what answers now. `seen`: the newest version that the owner has looked at. What came
   * after it, nobody refuses without having read it.
   */
  async refuse(areaId: string, asker: Asker, id: string, note: string, { seen }: { seen?: number } = {}): Promise<VersionRow> {
    const { store, clock } = this.parts
    const next = await store.inArea(areaId, async (tx) => {
      const { base } = await baseFor(tx, asker, id, 'approve', { holds: true })
      if (base.latest === base.inUse) throw new BaseRefused('not_waiting', 'No version of this knowledge base waits for you.')
      if (seen !== undefined && seen !== base.latest) throw new BaseRefused('changed', `Version ${base.latest} waits by now, and you have looked at version ${seen}. Look at it once more, and then refuse it.`)
      const at = clock.now()
      const inUse = await getVersion(tx, id, base.inUse)
      const count = await refuseWaiting(tx, base, { by: asker.id, at, note })
      const next = (await makeVersionLike(tx, base, base.inUse, { what: 'refused', madeBy: madeByOf(asker), at }))!
      // it has the same documents as the one before it, so what its owner has said about them still holds
      await letAnswer(tx, id, next.number, at, inUse?.approvedUntil ? { by: inUse.decidedBy!, at: inUse.decidedAt!, note: inUse.note, until: inUse.approvedUntil } : null)
      await tellBaseOwners(tx, at)
      await addAreaEvent(tx, clock, { type: 'base.refused', v: 1, actor: actorOf(madeByOf(asker)), details: { base: id, versions: count, version: next.number } })
      return this.versionNow(tx, base, asker, next.number)
    }, 'bases.refuse')
    this.parts.ring()
    return next
  }

  /** The documents of an older version once more, as the next one. Where the owner has to approve, it answers at once only when the owner goes back. */
  async back(areaId: string, asker: Asker, id: string, number: number): Promise<VersionRow> {
    const { store, clock } = this.parts
    const made = await store.inArea(areaId, async (tx) => {
      const { base, may } = await baseFor(tx, asker, id, 'change', { holds: true })
      const version = await versionFor(tx, base, may, number)
      const at = clock.now()
      const next = await makeVersionLike(tx, base, number, { what: 'back', madeBy: madeByOf(asker), at })
      if (!next) throw new BaseRefused('no_difference', number === base.latest ? 'This is the newest version already.' : `The newest version has the same documents as version ${number}.`)
      const answers = !base.needsApproval || may.approve
      if (answers) {
        const holds = base.needsApproval && version.approvedUntil !== null && version.approvedUntil >= dayOf(at, (await getArea(tx))!.timeZone)
        await letAnswer(tx, id, next.number, at, holds ? { by: asker.id, at, note: null, until: version.approvedUntil! } : null)
      }
      await tellBaseOwners(tx, at)
      await addAreaEvent(tx, clock, { type: 'base.version', v: 1, actor: actorOf(madeByOf(asker)), details: { ...ofVersion(base, next), ...(await saidOfDays(tx, base, next)), change: null, answers } })
      return this.versionNow(tx, base, asker, next.number)
    }, 'bases.back')
    this.parts.ring()
    return made
  }

  private async versionNow(tx: AreaTx, base: BaseRow, asker: Asker, number: number): Promise<VersionRow> {
    const row = (await getVersion(tx, base.id, number))!
    const hidden = await hiddenThere(tx, base, namedIn([row]), await this.there.namesOf(tx, base, readerOf(asker)))
    return { ...row, named: row.named.filter(({ name }) => !hidden.has(name)) }
  }
}

function viewOf(row: BaseNow, may: BaseRights, users: ReadonlyMap<string, BaseUser[]>, worse: ReadonlyMap<string, NonNullable<BaseView['worse']>>, slow: ReadonlyMap<string, SlowSearch>, before: ReadonlyMap<string, number>, index: IndexOfBase | null): BaseView {
  // of an index of the company nothing is read here, and nothing of it waits. What waits can only be other settings of a base that had versions before
  const state: BaseState = index?.use === 'read' ? (row.latest > row.inUse ? 'waits' : 'ready') : row.waiting > 0 || row.openChanges > 0 ? 'reads' : row.latest > row.inUse ? 'waits' : row.unreadable > 0 ? 'unreadable' : row.inUse === row.startsAfter ? 'empty' : 'ready'
  // the numbers of a base go on after those of a deleted one with the same name, and without a version of its own it has none
  const own = (number: number): number => (number === row.startsAfter ? 0 : number)
  return { ...row, inUse: own(row.inUse), latest: own(row.latest), index, state, may, users: users.get(row.id) ?? [], worse: may.change ? (worse.get(row.id) ?? null) : null, slow: slow.get(row.id) ?? null, readBefore: may.change ? (before.get(row.shelf) ?? 0) : null, seen: tokenOf(row) }
}

/** How many documents there are, and how many came and went, is for whoever changes them, and for those who see every base of the area. */
const hearsNumbers = (may: BaseRights, { roles }: Asker): boolean => may.change || seesAll(roles)
const NO_NUMBERS = { added: null, changed: null, removed: null, documents: null, parts: null, words: null }

/** As many as a list gives when nobody says how many, and at the most. */
const mostOf = (limit = 50): number => Math.min(limit, 200)
const namedIn = (rows: ReadonlyArray<Pick<VersionRow, 'named'>>): string[] => rows.flatMap(({ named }) => named.map(({ name }) => name))
const isSameReaders = (one: readonly string[] | null, other: readonly string[] | null): boolean => JSON.stringify(one?.toSorted() ?? null) === JSON.stringify(other?.toSorted() ?? null)
const notForYou = () => new BaseRefused('not_there', 'There is no such document in this version, or it is not for you.')

/** Whose the files are that this one hands in for a base. */
export const giverOf = ({ kind, id }: Asker): FileGiver => ({ kind: kind === 'person' ? 'person' : 'api', id })
const settingsIn = ({ title, about, owner, editors, searchers, agents, writers, needsApproval, forTests, keepDays, labels, examples, reading }: BaseRow): BaseSettings => ({ title, about, owner, editors, searchers, agents, writers, needsApproval, forTests, keepDays, labels, examples, reading })
const tokenOf = (base: BaseRow): string => createHash('sha256').update(JSON.stringify({ ...settingsIn(base), reading: base.reading ?? undefined })).digest('hex').slice(0, 24)
/** For the record: who may do what. What people have written about the base stays out of it. */
const saidOf = ({ owner, editors, searchers, agents, writers, needsApproval, forTests, keepDays, labels, reading }: BaseSettings) => ({ owner, editors: [...editors], searchers: [...searchers], agents: [...agents], writers: [...writers], needsApproval, forTests, keepDays, ...(labels.length > 0 && { labels: [...labels] }), ...(reading !== null && { reading }) })
const namesOf = (users: readonly BaseUser[]): string => {
  // a workflow that brings documents and searches too stands there twice
  const names = [...new Set(users.map(({ package: name, title }) => `"${title}" (${name})`))]
  return names.length <= 1 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`
}
const useOf = (users: readonly BaseUser[]): string => (new Set(users.map(({ package: of, kind, id }) => `${of} ${kind} ${id}`)).size === 1 ? 'uses' : 'use')
const labelsOf = (users: readonly BaseUser[]): string => {
  const labels = [...new Set(users.map(({ label }) => `"${label}"`))].sort()
  return `${labels.length === 1 ? 'label' : 'labels'} ${labels.join(' and ')}`
}
const TOO_LARGE: ReadonlySet<FileProblem> = new Set(['file_too_large', 'more_than_said'])
const ofFile = ({ reason, message }: { reason: FileProblem; message: string }): BaseRefused => new BaseRefused(TOO_LARGE.has(reason) ? 'file_too_large' : reason === 'too_many_files' || reason === 'area_full' || reason === 'runtime_full' ? reason : 'bad_file', message)
async function* once(bytes: Uint8Array): AsyncGenerator<Uint8Array> {
  yield bytes
}
