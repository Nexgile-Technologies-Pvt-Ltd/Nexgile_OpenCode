/**
 * The knowledge bases of an area, for people and for programs with a key (KBS-2, docs/agents/knowledge-bases.md): who may do what stands in
 * `rights.ts`, the reading of what they bring in `keeper.ts`, and how agents search in `connector.ts`.
 *
 * For whoever may not see a base it is not there, and the answer is the same as for a name that nobody has given.
 */
import type { Clock } from '../contracts/index.ts'
import { formOf } from '../documents/index.ts'
import { type FileProblem, type Files, whyRefused } from '../files/index.ts'
import { dayAfter, dayOf } from '../ledger/index.ts'
import { addAreaEvent } from '../record/index.ts'
import type { DocumentSearch, FoundPart, WithoutMeaning } from '../search/index.ts'
import type { SearchWay } from '@nexgile/agent-spec/schema'
import {
  addBase, addChange, type AreaTx, type BaseDocumentRow, type BaseNow, type BaseRow, type BaseSettings, type ChangeRow, deleteBase, eraseDocument, type FileGiver, type FileRow, getArea, getBase, getBaseDocument, getChange, getFile, getVersion, letAnswer, listBaseDocuments,
  lastOf, listBases, listChanges, listUnreadable, listVersions, type MadeBy, makeVersionLike, type NewItem, readDocumentParts, refuseWaiting, setBase, setReaders, type Store, type UnreadableRow, type VersionRow, withdrawApproval,
} from '../store/index.ts'
import { splitHead } from './head.ts'
import { actorOf, ofVersion } from './keeper.ts'
import { tellBaseOwners } from './owners.ts'
import { type Asker, type BaseRights, mayMake, readerOf, rightsOf } from './rights.ts'
import type { BaseUser } from './users.ts'

/** So many documents come or go with one change. */
export const MOST_IN_A_CHANGE = 200
export const MOST_BASES = 500
const MOST_FOUND = 50
/** So long an approval holds when nobody says a last day. */
const USUAL_DAYS = 365
const LOOK_AGAIN_MS = 100
/** A name that a person gives becomes an id with these signs. */
export const BASE_ID = /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/

/**
 * - `not_there`: there is no such base, document, version or change, or it is not for this one
 * - `not_allowed`: they see the base, and may not do this
 * - `exists`: another base has this id
 * - `too_many`: there are as many bases as there may be
 * - `too_many_files`: so many files of the same one are on their way that this one has to wait
 * - `in_use`: agents search in the base, so it cannot go
 * - `bad_file`: a file of the change is not there, or it was refused. `file_too_large` says that of its size
 * - `twice`: a change names one document two times
 * - `not_waiting`: this version cannot be approved: it is an older one, it was refused, or this base asks for no approval
 * - `is_gone`: the documents of this version were deleted, because it is too old, or because the base was deleted that had this name before
 * - `no_difference`: the newest version has exactly these documents
 * - `bad_day`: the last day of an approval is over already
 */
export type BaseRefusal = 'not_there' | 'not_allowed' | 'exists' | 'too_many' | 'too_many_files' | 'in_use' | 'bad_file' | 'file_too_large' | 'twice' | 'not_waiting' | 'is_gone' | 'no_difference' | 'bad_day'

export class BaseRefused extends Error {
  override readonly name = 'BaseRefused'
  constructor(
    readonly code: BaseRefusal,
    message: string,
  ) {
    super(message)
  }
}

/**
 * - `empty`: no version is there yet, and nothing is being read
 * - `reads`: documents are being read. What was there before answers meanwhile
 * - `waits`: a new version waits for the owner
 * - `unreadable`: some documents could not be read, and all the others answer
 * - `ready`: all of it answers
 */
export type BaseState = 'empty' | 'reads' | 'waits' | 'unreadable' | 'ready'

export interface BaseView extends BaseNow {
  state: BaseState
  may: BaseRights
  /** The agents and workflows that search in it: of the releases for new runs, and of those with open runs. */
  users: BaseUser[]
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
  /** `all`: whoever may search in the base. Left out: as they are now. */
  readers?: readonly string[] | 'all'
  /** What stands in it, in Markdown. */
  text?: string
  /** The number of a file that the same one has handed in. */
  file?: string
}

export interface FoundInBase extends Pick<FoundPart, 'place' | 'text' | 'by' | 'inWords' | 'inMeaning' | 'likeness' | 'score'> {
  document: Pick<BaseDocumentRow, 'id' | 'name' | 'title'> & { address: string | null; version: string }
  /** The names of others with the same text. */
  alsoIn: string[]
}

export interface BasesParts {
  store: Store
  clock: Pick<Clock, 'now'>
  files: Pick<Files, 'begin' | 'receive' | 'get' | 'drop'>
  search: Pick<DocumentSearch, 'ask'>
  /** Which agents and workflows of the area search in which base. */
  usersOf(areaId: string): Promise<ReadonlyMap<string, BaseUser[]>>
  /** There is something to read, or to end. */
  ring(): void
}

type Change = { put?: readonly GivenDocument[]; remove?: readonly string[] }
interface Page<T> {
  limit?: number
  after?: T | null
}

export class KnowledgeBases {
  constructor(private readonly parts: BasesParts) {}

  // --- The bases ----------------------------------------------------------------------------------------------------------------------------

  /** Those that this one may see, by their names. */
  async list(areaId: string, asker: Asker): Promise<BaseView[]> {
    const users = await this.parts.usersOf(areaId)
    const rows = await this.parts.store.inArea(areaId, (tx) => listBases(tx), 'bases.list')
    return rows.flatMap((row) => {
      const may = rightsOf(row, asker)
      return may.see ? [viewOf(row, may, users)] : []
    })
  }

  async get(areaId: string, asker: Asker, id: string): Promise<BaseView> {
    const users = await this.parts.usersOf(areaId)
    return this.parts.store.inArea(areaId, async (tx) => {
      const { may } = await this.base(tx, asker, id, 'see')
      return viewOf((await listBases(tx, [id]))[0]!, may, users)
    }, 'bases.get')
  }

  async make(areaId: string, asker: Asker, { id, ...settings }: BaseSettings & { id: string }): Promise<BaseView> {
    if (!mayMake(asker)) throw new BaseRefused('not_allowed', 'This needs the role administrator or builder in this area.')
    const { store, clock } = this.parts
    await store.inArea(areaId, async (tx) => {
      if ((await listBases(tx)).length >= MOST_BASES) throw new BaseRefused('too_many', `This area has ${MOST_BASES} knowledge bases, and there can be no more.`)
      if (!(await addBase(tx, { ...settings, id, madeBy: madeBy(asker) }, clock.now()))) throw new BaseRefused('exists', `There is a knowledge base with the name "${id}" already. Choose another one.`)
      await addAreaEvent(tx, clock, { type: 'base.made', v: 1, actor: actorOf(madeBy(asker)), details: { base: id, ...saidOf(settings) } })
    }, 'bases.make')
    return this.get(areaId, asker, id)
  }

  /** Changes what is named, and nothing else of the settings. */
  async set(areaId: string, asker: Asker, id: string, changed: Partial<BaseSettings>): Promise<BaseView> {
    const { store, clock } = this.parts
    await store.inArea(areaId, async (tx) => {
      const { base, may } = await this.base(tx, asker, id, 'set', { holds: true })
      const next: BaseSettings = { ...settingsIn(base), ...changed }
      if (next.owner !== base.owner && !may.give) throw new BaseRefused('not_allowed', 'Only an administrator gives a knowledge base another owner.')
      const [before, after] = [saidOf(settingsIn(base)), saidOf(next)]
      const isSame = JSON.stringify([base.title, base.about, before]) === JSON.stringify([next.title, next.about, after])
      if (isSame) return
      const at = clock.now()
      await setBase(tx, id, next, at)
      // nobody has to approve anything any more, so nothing waits
      const answers = !next.needsApproval && base.latest > base.inUse
      if (answers) await letAnswer(tx, id, base.latest, at)
      await tellBaseOwners(tx, at)
      await addAreaEvent(tx, clock, { type: 'base.changed', v: 1, actor: actorOf(madeBy(asker)), details: { base: id, before, after, ...(answers && { version: base.latest }) } })
    }, 'bases.set')
    return this.get(areaId, asker, id)
  }

  /** With all of its documents and versions. */
  async remove(areaId: string, asker: Asker, id: string): Promise<void> {
    const { store, clock, usersOf } = this.parts
    // first whether it is there for them: the agents of a base are a hint, too
    await store.inArea(areaId, (tx) => this.base(tx, asker, id, 'set'), 'bases.may_remove')
    const users = (await usersOf(areaId)).get(id) ?? []
    if (users.length > 0) throw new BaseRefused('in_use', `${namesOf(users)} ${users.length === 1 ? 'searches' : 'search'} in this knowledge base. Install releases that do not name it, and wait for the end of their open runs. Then it can be deleted.`)
    await store.inArea(areaId, async (tx) => {
      const { base } = await this.base(tx, asker, id, 'set', { holds: true })
      await deleteBase(tx, base)
      await tellBaseOwners(tx, clock.now())
      await addAreaEvent(tx, clock, { type: 'base.deleted', v: 1, actor: actorOf(madeBy(asker)), details: { base: id, version: base.latest } })
    }, 'bases.remove')
  }

  // --- Documents ----------------------------------------------------------------------------------------------------------------------------

  /** Brings documents and takes others out. They are read in the background, and all of them answer from the next version on. */
  async change(areaId: string, asker: Asker, id: string, { put = [], remove = [] }: Change): Promise<ChangeRow> {
    const { store, clock, files } = this.parts
    const by = giverOf(asker)
    const names = [...put.map(({ key }) => key), ...remove]
    await this.mayChange(areaId, asker, id)
    const twice = names.find((name, at) => names.indexOf(name) !== at)
    if (twice !== undefined) throw new BaseRefused('twice', `This change names the document "${twice}" two times. Name each document once.`)
    // nothing of the change is written before all of its files are here
    const own: string[] = []
    try {
      const comes: Array<GivenDocument & { file: string }> = []
      for (const document of put) {
        const file = document.file ?? (await this.keep(areaId, by, document))
        if (document.file === undefined) own.push(file)
        comes.push({ ...document, file })
      }
      const change = await store.inArea(areaId, async (tx) => {
        const { base } = await this.base(tx, asker, id, 'change', { holds: true })
        for (const { key, file } of put) if (file !== undefined) await this.isUsable(tx, by, key, file)
        const last = await lastOf(tx, base, comes.map(({ key }) => key))
        const items = comes.map(({ key, text, title, address = last.get(key)?.address ?? null, changedOn = null, readers = null, file }): NewItem => {
          // a file says itself what it is called, once it is read
          const called = title ?? (text === undefined ? null : splitHead(new TextEncoder().encode(text)).title ?? last.get(key)?.title ?? key)
          return { what: 'put', name: key, title: called, address, changedOn, source: null, readers, file }
        })
        const number = await addChange(tx, base.id, madeBy(asker), [...items, ...remove.map((name): NewItem => ({ what: 'remove', name }))], clock.now())
        if (number === null) throw new BaseRefused('bad_file', 'One of these files belongs to something else by now, or its time is over. Send it again.')
        return (await getChange(tx, base.id, number))!
      }, 'bases.change')
      this.parts.ring()
      return change
    } catch (err) {
      for (const file of own) await files.drop(areaId, file, by).catch(() => {})
      throw err
    }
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
      await this.base(tx, asker, id, 'change')
      return listChanges(tx, id, { before: after, ...(limit !== undefined && { limit }) })
    }, 'bases.changes')
  }

  getChange(areaId: string, asker: Asker, id: string, number: number): Promise<ChangeRow> {
    return this.parts.store.inArea(areaId, async (tx) => {
      await this.base(tx, asker, id, 'change')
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
    await this.parts.store.inArea(areaId, (tx) => this.base(tx, asker, id, 'change'), 'bases.may_change')
  }

  /** What nobody could read, by its name. */
  unreadable(areaId: string, asker: Asker, id: string, { after = null, limit }: Page<string> = {}): Promise<UnreadableRow[]> {
    return this.parts.store.inArea(areaId, async (tx) => {
      await this.base(tx, asker, id, 'change')
      return listUnreadable(tx, id, { after, ...(limit !== undefined && { limit }) })
    }, 'bases.unreadable')
  }

  /** The documents of a version, by their names: for whoever changes them all of them, and for others those that they may read. */
  documents(areaId: string, asker: Asker, id: string, { version, words = null, after = null, limit }: Page<string> & { version?: number; words?: string | null } = {}): Promise<{ version: number; documents: BaseDocumentRow[] }> {
    return this.parts.store.inArea(areaId, async (tx) => {
      const { base, may } = await this.base(tx, asker, id, 'search', { orElse: 'change' })
      const edition = await this.edition(tx, base, may, version)
      const documents = edition === 0 ? [] : await listBaseDocuments(tx, base.shelf, { edition, reader: may.change ? null : readerOf(asker), words, after, ...(limit !== undefined && { limit }) })
      return { version: edition, documents }
    }, 'bases.documents')
  }

  /** One document with its text as it stands in a version. */
  document(areaId: string, asker: Asker, id: string, name: string, version?: number): Promise<BaseDocumentRow & { inVersion: number; texts: Array<{ place: string; text: string }> }> {
    return this.parts.store.inArea(areaId, async (tx) => {
      const { row, edition } = await this.readable(tx, asker, id, name, version)
      return { ...row, inVersion: edition, texts: await readDocumentParts(tx, row.id) }
    }, 'bases.document')
  }

  /** The file of which the text was read, as somebody gave it. Null: it is not here any more, or the document never had one. */
  file(areaId: string, asker: Asker, id: string, name: string, version?: number): Promise<FileRow | null> {
    return this.parts.store.inArea(areaId, async (tx) => {
      const { row } = await this.readable(tx, asker, id, name, version)
      return typeof row.about.file === 'string' ? getFile(tx, row.about.file) : null
    }, 'bases.file')
  }

  private async readable(tx: AreaTx, asker: Asker, id: string, name: string, version: number | undefined): Promise<{ row: BaseDocumentRow; edition: number }> {
    const { base, may } = await this.base(tx, asker, id, 'search')
    const edition = await this.edition(tx, base, may, version)
    const row = edition === 0 ? null : await getBaseDocument(tx, base.shelf, { name, edition, reader: readerOf(asker) })
    if (!row) throw new BaseRefused('not_there', 'There is no such document in this version, or it is not for you.')
    return { row, edition }
  }

  /** Who may read this document from now on, in every version. Null: whoever may search in the base. */
  async setReaders(areaId: string, asker: Asker, id: string, name: string, readers: readonly string[] | null): Promise<void> {
    const { store, clock } = this.parts
    await store.inArea(areaId, async (tx) => {
      const { base } = await this.base(tx, asker, id, 'change', { holds: true })
      if (!(await setReaders(tx, base.shelf, name, readers))) throw new BaseRefused('not_there', 'There is no such document in this knowledge base.')
      await addAreaEvent(tx, clock, { type: 'base.readers_changed', v: 1, actor: actorOf(madeBy(asker)), details: { base: id, documents: 1, readers: readers === null ? null : [...readers] } })
    }, 'bases.readers')
  }

  /** Takes a document out of every version, with its file: what must not be kept, such as the data of a person. The next version has it no more. */
  async erase(areaId: string, asker: Asker, id: string, name: string): Promise<void> {
    const { store, clock } = this.parts
    await store.inArea(areaId, async (tx) => {
      const { base } = await this.base(tx, asker, id, 'set', { holds: true })
      const texts = await eraseDocument(tx, base, name)
      if (texts === 0) throw new BaseRefused('not_there', 'There is no such document in this knowledge base.')
      await addAreaEvent(tx, clock, { type: 'base.document_erased', v: 1, actor: actorOf(madeBy(asker)), details: { base: id, texts } })
    }, 'bases.erase')
    this.parts.ring()
  }

  // --- Versions -----------------------------------------------------------------------------------------------------------------------------

  /** The newest first, below `after`. */
  versions(areaId: string, asker: Asker, id: string, { after = null, limit }: Page<number> = {}): Promise<VersionRow[]> {
    return this.parts.store.inArea(areaId, async (tx) => {
      const { may } = await this.base(tx, asker, id, 'see')
      const rows = await listVersions(tx, id, { before: after, ...(limit !== undefined && { limit }) })
      // the names of documents are for those who may see every document
      return may.change ? rows : rows.map((row) => ({ ...row, named: [] }))
    }, 'bases.versions')
  }

  /**
   * From now on the newest version answers, and agents may decide by it until this day. `number`: the version that the owner has looked at. The
   * one that answers already can be approved for longer.
   */
  async approve(areaId: string, asker: Asker, id: string, number: number, { until: last, note }: { /** Left out: a year. */ until?: string; note: string | null }): Promise<void> {
    const { store, clock } = this.parts
    await store.inArea(areaId, async (tx) => {
      const { base } = await this.base(tx, asker, id, 'approve', { holds: true })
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
      await addAreaEvent(tx, clock, { type: 'base.approved', v: 1, actor: actorOf(madeBy(asker)), details: { base: id, version: number, until, isNew: number > base.inUse } })
    }, 'bases.approve')
  }

  /** Agents do not decide by the version in use any more. They still explain with it. */
  async withdraw(areaId: string, asker: Asker, id: string, note: string | null): Promise<void> {
    const { store, clock } = this.parts
    await store.inArea(areaId, async (tx) => {
      const { base } = await this.base(tx, asker, id, 'set', { holds: true })
      const version = await getVersion(tx, id, base.inUse)
      if (!version || version.approvedUntil === null) throw new BaseRefused('not_waiting', 'Nobody has approved the version that answers, so there is nothing to withdraw.')
      const at = clock.now()
      await withdrawApproval(tx, id, base.inUse, { by: asker.id, at, note })
      await tellBaseOwners(tx, at)
      await addAreaEvent(tx, clock, { type: 'base.approval_withdrawn', v: 1, actor: actorOf(madeBy(asker)), details: { base: id, version: base.inUse } })
    }, 'bases.withdraw')
  }

  /** Nothing of what waits ever answers. The next change builds on what answers now. */
  async refuse(areaId: string, asker: Asker, id: string, note: string): Promise<VersionRow> {
    const { store, clock } = this.parts
    return store.inArea(areaId, async (tx) => {
      const { base } = await this.base(tx, asker, id, 'approve', { holds: true })
      if (base.latest === base.inUse) throw new BaseRefused('not_waiting', 'No version of this knowledge base waits for you.')
      const at = clock.now()
      const inUse = await getVersion(tx, id, base.inUse)
      const count = await refuseWaiting(tx, base, { by: asker.id, at, note })
      const next = (await makeVersionLike(tx, base, base.inUse, { what: 'refused', madeBy: madeBy(asker), at }))!
      // it has the same documents as the one before it, so what its owner has said about them still holds
      await letAnswer(tx, id, next.number, at, inUse?.approvedUntil ? { by: inUse.decidedBy!, at: inUse.decidedAt!, note: inUse.note, until: inUse.approvedUntil } : null)
      await tellBaseOwners(tx, at)
      await addAreaEvent(tx, clock, { type: 'base.refused', v: 1, actor: actorOf(madeBy(asker)), details: { base: id, versions: count, version: next.number } })
      return (await getVersion(tx, id, next.number))!
    }, 'bases.refuse')
  }

  /** The documents of an older version once more, as the next one. Where the owner has to approve, it answers at once only when the owner goes back. */
  async back(areaId: string, asker: Asker, id: string, number: number): Promise<VersionRow> {
    const { store, clock } = this.parts
    return store.inArea(areaId, async (tx) => {
      const { base, may } = await this.base(tx, asker, id, 'change', { holds: true })
      const version = await this.version(tx, base, may, number)
      const at = clock.now()
      const next = await makeVersionLike(tx, base, number, { what: 'back', madeBy: madeBy(asker), at })
      if (!next) throw new BaseRefused('no_difference', number === base.latest ? 'This is the newest version already.' : `The newest version has the same documents as version ${number}.`)
      const answers = !base.needsApproval || may.approve
      if (answers) {
        const holds = base.needsApproval && version.approvedUntil !== null && version.approvedUntil >= dayOf(at, (await getArea(tx))!.timeZone)
        await letAnswer(tx, id, next.number, at, holds ? { by: asker.id, at, note: null, until: version.approvedUntil! } : null)
      }
      await tellBaseOwners(tx, at)
      await addAreaEvent(tx, clock, { type: 'base.version', v: 1, actor: actorOf(madeBy(asker)), details: { ...ofVersion(base, next), change: null, answers } })
      return (await getVersion(tx, id, next.number))!
    }, 'bases.back')
  }

  // --- Search -------------------------------------------------------------------------------------------------------------------------------

  /** What somebody finds in it, with their own rights. */
  async search(areaId: string, asker: Asker, id: string, { question, by, limit = 5, version, signal }: { question: string; by: SearchWay; limit?: number; version?: number; signal?: AbortSignal }): Promise<{ version: number; parts: FoundInBase[]; more: boolean; without: WithoutMeaning | null; ms: number }> {
    const { edition } = await this.parts.store.inArea(areaId, async (tx) => {
      const { base, may } = await this.base(tx, asker, id, 'search')
      return { edition: await this.edition(tx, base, may, version) }
    }, 'bases.may_search')
    const answer = edition === 0 ? null : await this.parts.search.ask({ areaId, shelf: { kind: 'base', owner: id }, edition, reader: readerOf(asker), question, by, limit: Math.min(limit, MOST_FOUND), ...(signal && { signal }) })
    if (!answer) return { version: edition, parts: [], more: false, without: null, ms: 0 }
    return {
      version: edition, more: answer.more, without: answer.without, ms: Math.round(answer.ms),
      parts: answer.parts.map(({ of, alsoIn, place, text, by: found, inWords, inMeaning, likeness, score }) => ({
        place, text, by: found, inWords, inMeaning, likeness, score, alsoIn: alsoIn.map(({ name }) => name),
        document: { id: of.id, name: of.name, title: of.title, address: (of.about.address ?? null) as string | null, version: String(of.about.version) },
      })),
    }
  }

  // --- Rights -------------------------------------------------------------------------------------------------------------------------------

  /** The base with what this one may do there. For whoever may not see it, it is not there. */
  private async base(tx: AreaTx, asker: Asker, id: string, needs: keyof BaseRights, { holds = false, orElse }: { holds?: boolean; orElse?: keyof BaseRights } = {}): Promise<{ base: BaseRow; may: BaseRights }> {
    const base = await getBase(tx, id, { holds })
    const may = base && rightsOf(base, asker)
    if (!base || !may!.see) throw new BaseRefused('not_there', NOT_THERE)
    if (!may![needs] && !(orElse && may![orElse])) throw new BaseRefused('not_allowed', NEEDS[needs](base))
    return { base, may: may! }
  }

  /** The version that somebody reads: the one that answers, or the one that they name. One that waits, or was refused, is only for those who change documents. */
  private async edition(tx: AreaTx, base: BaseRow, may: BaseRights, number: number | undefined): Promise<number> {
    return number === undefined || (number === base.inUse && number !== base.startsAfter) ? base.inUse : (await this.version(tx, base, may, number)).number
  }

  /** One with its documents. */
  private async version(tx: AreaTx, base: BaseRow, may: BaseRights, number: number): Promise<VersionRow> {
    if (number > 0 && number <= base.startsAfter) throw new BaseRefused('is_gone', `Version ${number} is of an earlier knowledge base with this name, which was deleted with all of its documents.`)
    const version = await getVersion(tx, base.id, number)
    if (!version || (version.answersFrom === null && !may.change)) throw new BaseRefused('not_there', 'There is no version with this number.')
    if (version.isGone) throw new BaseRefused('is_gone', `Version ${number} is too old: its documents were deleted after ${base.keepDays} days.`)
    return version
  }
}

const NOT_THERE = 'There is no such knowledge base, or it is not for you.'
const listed = (roles: readonly string[]): string => [...new Set(roles)].join(', ')
const NEEDS: Record<keyof BaseRights, (base: BaseRow) => string> = {
  see: () => NOT_THERE,
  search: ({ owner, editors, searchers }) => `Only these roles read in this knowledge base: ${listed([owner, ...editors, ...searchers])}.`,
  change: ({ owner, editors }) => `Only these roles change the documents of this knowledge base: ${listed([owner, ...editors, 'administrator'])}.`,
  set: ({ owner }) => `Only its owner (${owner}) or an administrator may do this.`,
  give: () => 'Only an administrator gives a knowledge base another owner.',
  approve: ({ owner }) => `Only a person who is the owner of this knowledge base (${owner}) may say this.`,
}

function viewOf(row: BaseNow, may: BaseRights, users: ReadonlyMap<string, BaseUser[]>): BaseView {
  const state: BaseState = row.waiting > 0 || row.openChanges > 0 ? 'reads' : row.latest > row.inUse ? 'waits' : row.unreadable > 0 ? 'unreadable' : row.inUse === row.startsAfter ? 'empty' : 'ready'
  // the numbers of a base go on after those of a deleted one with the same name, and without a version of its own it has none
  const own = (number: number): number => (number === row.startsAfter ? 0 : number)
  return { ...row, inUse: own(row.inUse), latest: own(row.latest), state, may, users: users.get(row.id) ?? [] }
}

const madeBy = ({ kind, id }: Asker): MadeBy => ({ kind, id })
/** Whose the files are that this one hands in for a base. */
export const giverOf = ({ kind, id }: Asker): FileGiver => ({ kind: kind === 'person' ? 'person' : 'api', id })
const settingsIn = ({ title, about, owner, editors, searchers, agents, needsApproval, forTests, keepDays }: BaseRow): BaseSettings => ({ title, about, owner, editors, searchers, agents, needsApproval, forTests, keepDays })
/** For the record: who may do what. What people have written about the base stays out of it. */
const saidOf = ({ owner, editors, searchers, agents, needsApproval, forTests, keepDays }: BaseSettings) => ({ owner, editors: [...editors], searchers: [...searchers], agents: [...agents], needsApproval, forTests, keepDays })
const namesOf = (users: readonly BaseUser[]): string => {
  const names = users.map(({ package: name, title }) => `"${title}" (${name})`)
  return names.length <= 1 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`
}
const TOO_LARGE: ReadonlySet<FileProblem> = new Set(['file_too_large', 'more_than_said'])
const ofFile = ({ reason, message }: { reason: FileProblem; message: string }): BaseRefused => new BaseRefused(TOO_LARGE.has(reason) ? 'file_too_large' : reason === 'too_many_files' ? 'too_many_files' : 'bad_file', message)
async function* once(bytes: Uint8Array): AsyncGenerator<Uint8Array> {
  yield bytes
}
