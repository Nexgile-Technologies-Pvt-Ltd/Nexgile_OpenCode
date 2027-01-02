/**
 * Reads the text of a file of a case for one of its agents: a file with which its run began (FIL-1), or one that a person gave with an answer (#1656).
 * A photo and the scanned pages of a PDF are recognised, in the areas that have this (FIL-2).
 *
 * In a try and in a test it can be a made-up one, of which only the text is there (#1691). A package holds only texts, and nobody makes a PDF for it:
 * the text is what the reader would have found in it. What the reader makes of a real PDF is no matter of a package.
 */
import { noSheet, type RowsRead } from '@nexgile/agent-spec/data-step'
import type { Part, ReadFile } from '@nexgile/agent-spec/documents'
import { kindOfBytes, kindOfFile, plainType, TYPES } from '@nexgile/agent-spec/file-kinds'
import { isJsonName } from '@nexgile/agent-spec/own-tables'
import { mediaTypeOf } from '@nexgile/agent-spec/schema'
import { PICTURE_TYPES } from '@nexgile/text-recognition/picture'
import { AtOnce } from '../clock/index.ts'
import { type CaseFiles, type FileOfCase, type PasswordTried, type PicturesOfFile, type RowsOfCase, withDocuments } from '../agent-step/index.ts'
import { type Actor, type BesidePages, type ContentKind, type ContentOf, isHiddenFromAgents, type LinkedSystems, type RunScope } from '../contracts/index.ts'
import type { GivenTables, GivenTablesQuestion, ReadsGivenTables } from '../own-tables/index.ts'
import { type AboutFile, CHANGED_THERE, createDocumentReader, type DocumentReader, type Form, FORM_BY_TYPE, formOf, isTable, LOST, NO_FILES_HERE, NO_TABLE, NOT_GIVEN, notRead, type Paper, readerTypeOf, type RowsOrder, sheetOfText, type TablesOfFile, type WholeFile, WHY_UNREADABLE } from '../documents/index.ts'
import { BEGINS_ARE_READ, beginOf, FileLost, FileNotGiven, FileParts, isLinked } from '../files/index.ts'
import { allOf, type GivenBytes, isAskedFor } from '../own-process/index.ts'
import { nameOfNumber, type OwnerOfFile, type PageOfFile, type PageWaits, papersOfPicture, papersWithPictures, picturesOn, type ReadPages, recognise, type Written } from '../recognition/index.ts'
import type { RuntimeKeys } from '../record/case-keys.ts'
import { type AreaTx, asOpened, type FileRow, getFile, getQuestionFile, hasGoneOnFrom, isLocked, listCaseWithBefore, listGivenFilesOfCase, listQuestionFilesOfCase, loadFile, noteFoundInFile, PERSONAL_KINDS, type Store } from '../store/index.ts'
import { KeptReads } from './kept-reads.ts'

/** Those that are text already are read as such. For PDF and Word, the text is what the reader would have found: a PDF has no headings, only pages. */
const AS_TOLD: Readonly<Record<Form, Form>> = { pdf: 'text', docx: 'markdown', html: 'html', markdown: 'markdown', table: 'table', text: 'text' }
/** Where a part of it stands. The lines are those of the made-up text, and neither a PDF nor a Word file has any. */
const placeIn = (form: Form, place: string): string => (form === 'pdf' ? 'Page 1' : form === 'docx' ? place.replace(/^Line \d+$/, '') : place)

/** So many pages of one file are recognised, which is more than an agent gets of a text at once. */
export const MOST_PICTURES = 30
/** So many are in an area that takes large files: the run waits for them (STP-7). */
export const MOST_PICTURES_OF_LARGE = 500

/** Which pictures of its files an area shows to a model that can see. `unread`: also those on which nobody can say what stands there. */
export interface ShownToModels {
  read: boolean
  unread: boolean
}
export const NOTHING_SHOWN: ShownToModels = { read: false, unread: false }

/** Who recognises the text of pictures, and in which areas. */
export interface PicturesOfCases {
  pages: Pick<ReadPages, 'read'>
  isOn(areaId: string): boolean
  /** Without it: none. */
  shownToModels?(of: ContentOf): Promise<ShownToModels>
  /** How many pages of one file are read. Without it: `MOST_PICTURES`. */
  mostPages?(areaId: string): number
  /** Who reads the pages of a long file behind its run. Without it, whoever reads the file reads them. */
  waits?: Pick<PageWaits, 'ask'>
  /** Whoever reads files that stay in the system in which they lie (STP-7). Without it, such a file is one that is not here. */
  linked?: LinkedSystems
}

/** Who opens a file that needs a password (`../locked-files`). */
export interface OpensLocked {
  /** With a password that the area has written down. Null: none fits. */
  openWithOwn(areaId: string, file: FileRow): Promise<{ kind: string } | null>
  /** Asks somebody, when the area says whom. The number of the question for which the run waits. Null: nobody is asked, or not any more. */
  ask(scope: RunScope, file: FileRow): Promise<string | null>
  /** With one that an agent has read. Null: there is no such file. */
  open(areaId: string, id: string, password: string, by: { kind: 'agent'; step: string }, actor: Actor): Promise<{ kind: 'too_many'; until: Date } | { kind: 'opened' | Exclude<PasswordTried['is'], 'too_many' | 'no_file'> } | null>
}

/** The step has to wait. */
class PagesAsked extends Error {
  constructor(readonly waitId: string) {
    super('The pages of this file are read behind the run.')
  }
}
class PasswordAsked extends Error {
  constructor(readonly questionId: string) {
    super('Somebody is asked for the password of this file.')
  }
}
/** The step that reads, when its run can wait. */
interface Waiting {
  scope: RunScope
  stepKey: string
  /** Nobody is asked for a password. */
  asksNobody: boolean
}

type ScopeOfFile = Pick<RunScope, 'areaId' | 'caseId'> & Partial<Pick<RunScope, 'releaseDigest'>>

export class StoredCaseFiles implements CaseFiles, ReadsGivenTables {
  private readonly reader: DocumentReader
  private readonly parts: FileParts
  /** What was found in files, those that were asked last behind the others. Each question about a table needs it again, and a file never changes. */
  private readonly found = new Map<string, { read: Promise<TablesOfFile>; size: number }>()
  private readonly texts = new KeptReads<ReadFile>(MOST_KEPT_TEXT)

  constructor(private readonly deps: { store: Store; keys: RuntimeKeys; reader?: DocumentReader; pictures?: PicturesOfCases; locked?: OpensLocked }) {
    this.reader = deps.reader ?? createDocumentReader()
    this.parts = new FileParts({ objects: deps.store.objects, keys: deps.keys, linked: deps.pictures?.linked, isForRuns: true })
  }

  async noteFound({ areaId }: Pick<RunScope, 'areaId'>, id: string, kinds: readonly ContentKind[]): Promise<void> {
    const personal = [...new Set(kinds)].filter((kind) => PERSONAL_KINDS.includes(kind))
    if (personal.length > 0) await this.deps.store.inArea(areaId, (tx) => noteFoundInFile(tx, id, personal), 'files.note_found')
  }

  read(scope: ScopeOfFile, id: string, signal?: AbortSignal, forWork?: 'for work'): Promise<FileOfCase | null> {
    return this.readFor(scope, id, null, signal, forWork)
  }

  async readOrWait(scope: RunScope, id: string, stepKey: string, signal?: AbortSignal, asksNobody = false): Promise<{ file: FileOfCase | null } | { waitsForPages: string } | { waitsForPassword: string }> {
    try {
      return { file: await this.readFor(scope, id, { scope, stepKey, asksNobody }, signal) }
    } catch (error) {
      if (error instanceof PagesAsked) return { waitsForPages: error.waitId }
      if (error instanceof PasswordAsked) return { waitsForPassword: error.questionId }
      throw error
    }
  }

  async askForPassword(scope: RunScope, ids: readonly string[]): Promise<string | null> {
    for (const id of ids) {
      const found = await this.deps.store.inArea(scope.areaId, (tx) => fileOfCase(tx, scope.caseId, id), 'files.read')
      try {
        if (found) await this.opened(scope.areaId, found, scope)
      } catch (error) {
        if (error instanceof PasswordAsked) return error.questionId
        throw error
      }
    }
    return null
  }

  async openWith({ areaId, caseId }: RunScope, id: string, password: string, { step, actor }: { step: string; actor: Actor }): Promise<PasswordTried> {
    const { store, locked } = this.deps
    const found = await store.inArea(areaId, (tx) => fileOfCase(tx, caseId, id), 'files.read')
    if (found === null) return { is: 'no_file' }
    // one that came with an answer is read as it came
    if (found.ofRun === null || !locked) return { is: 'elsewhere' }
    const opened = await locked.open(areaId, found.ofRun.id, password, { kind: 'agent', step }, actor)
    if (opened === null) return { is: 'no_file' }
    return opened.kind === 'too_many' ? { is: 'too_many', until: opened.until.toISOString() } : { is: opened.kind === 'opened' ? 'open' : opened.kind }
  }

  /** What is read of a file. One that needs a password is opened with one of the area, or its run waits for somebody who has it. */
  private async opened(areaId: string, found: FileFound, by: RunScope | null): Promise<FileFound> {
    const { store, locked } = this.deps
    const { ofRun } = found
    if (ofRun === null) return found
    if (!isLocked(ofRun) || !locked) return toRead(found)
    if ((await locked.openWithOwn(areaId, ofRun)) !== null) return toRead({ ...found, ofRun: (await store.inArea(areaId, (tx) => getFile(tx, ofRun.id), 'files.read')) ?? ofRun })
    const questionId = by && (await locked.ask(by, ofRun))
    if (questionId !== null) throw new PasswordAsked(questionId)
    return toRead(found)
  }

  private async readFor(scope: ScopeOfFile, id: string, by: Waiting | null, signal?: AbortSignal, forWork?: 'for work'): Promise<FileOfCase | null> {
    const file = await this.textOf(scope, id, by, signal, forWork)
    return file && withDocuments(file)
  }

  private async textOf({ areaId, caseId, releaseDigest }: ScopeOfFile, id: string, by: Waiting | null, signal?: AbortSignal, forWork?: 'for work'): Promise<FileOfCase | null> {
    const { store, pictures } = this.deps
    const given = await store.inArea(areaId, (tx) => fileOfCase(tx, caseId, id), 'files.read')
    if (given === null) return null
    const found = await this.opened(areaId, given, by && !by.asksNobody ? by.scope : null)
    const { ofRun, ofAnswer } = found
    const { name, type, told, runId, caseId: owner, reading } = (ofRun ?? ofAnswer)!
    if (ofRun && isHiddenFromAgents(ofRun) && !forWork) return { name, kind: 'no_text', why: 'opened' }
    const isRead = pictures?.isOn(areaId) === true
    if (isRead && told === null) return { name, ...(await this.whole(found, { areaId, caseId: owner!, runId: runId!, reading }, { areaId, caseId, ...(releaseDigest && { release: releaseDigest }) }, by, signal)) }
    if (!isRead && (/\.doc$/i.test(name) || type === TYPES.doc)) return { name, kind: 'no_text', why: 'old_word' }
    // somebody has looked into the one, and the other is what its name says
    const known = ofRun && told === null ? FORM_BY_TYPE[type] : (formOf(name) ?? FORM_BY_TYPE[type])
    // the text that somebody made up for a workbook or a slide deck is what a reader would have found there
    const form = known ?? (isRead && readerTypeOf({ name, type: TYPES.unknown }) !== null ? 'docx' : undefined)
    const isPicture = isRead && form === undefined && PICTURE_TYPES.includes(plainType(type))
    if (form === undefined && !isPicture) return { name, kind: 'no_text', why: isRead ? 'other_file' : 'other_kind' }
    if (told === 'nothing') return { name, kind: 'no_text', why: isPicture ? 'unclear' : form === 'pdf' ? 'scan' : 'empty' }
    const as = told && form ? AS_TOLD[form] : (form ?? 'text')
    const read = await this.reading(areaId, found, signal, async (bytes) => this.once(`${areaId}/${id}/${as}`, bytes, () => withBegin(as === 'table' || as === 'markdown' || as === 'text', bytes, (begin) => this.reader.read(as, begin, signal))), noText)
    if (read.kind === 'no_text') return { name, ...read }
    const parts = read.kind !== 'text' ? [] : told ? read.parts.map((part) => ({ ...part, place: form ? placeIn(form, part.place) : '' })) : read.parts
    return { name, ...asOfCase(read.kind === 'text' ? { ...read, parts } : read) }
  }

  async besidePages({ areaId, caseId }: Pick<RunScope, 'areaId' | 'caseId'>, id: string, signal?: AbortSignal): Promise<BesidePages[]> {
    const given = await this.deps.store.inArea(areaId, (tx) => fileOfCase(tx, caseId, id), 'files.read')
    // whoever gets a file with a password opens it, and sees what stands beside its pages too
    const found = given && toRead(given)
    const { name, type: said, told } = found?.ofRun ?? found?.ofAnswer ?? { name: '', type: '', told: '' }
    // somebody has written the text of it for a try or a test, and there is no such file
    if (found === null || told !== null) return []
    return this.reading(areaId, found, signal, async (bytes) => {
      const reader = readerTypeOf({ type: found.ofRun ? said : await typeIn(bytes, name), name })
      return reader === null || BEGINS_ARE_READ.has(reader) ? [] : ((await this.reader.readWhole(reader, bytes, signal)).beside ?? [])
    }, () => [])
  }

  async rows({ areaId, caseId }: Pick<RunScope, 'areaId' | 'caseId'>, id: string, order: RowsOrder, signal?: AbortSignal): Promise<RowsOfCase | null> {
    const { store } = this.deps
    const given = await store.inArea(areaId, (tx) => fileOfCase(tx, caseId, id), 'files.read')
    if (given === null) return null
    const found = await this.opened(areaId, given, null)
    const read = await this.rowsIn(areaId, found, order, signal)
    return found.ofRun?.opened ? { ...read, opened: found.ofRun.opened } : read
  }

  private async rowsIn(areaId: string, found: FileFound, order: RowsOrder, signal: AbortSignal | undefined): Promise<RowsRead> {
    const { store, pictures } = this.deps
    // somebody has written the text of it for a try or a test, and there it is the same in every area
    const { name, type: said, told } = (found.ofRun ?? found.ofAnswer)!
    if (told === null && pictures?.isOn(areaId) !== true) return NO_FILES_HERE
    if (told === 'nothing') return NO_TABLE
    return this.reading(areaId, found, signal, async (bytes) => {
      const type = readerTypeOf({ type: told !== null || found.ofRun ? said : await typeIn(bytes, name), name })
      if (!isTable(type)) return NO_TABLE
      if (told === null) return this.reader.rows(type, bytes, order, signal)
      const { sheet, ...table } = order.table
      const text = sheetOfText(new TextDecoder().decode(await allOf(bytes)), sheet)
      return text === null ? noSheet(sheet!, 0) : this.reader.rows(TYPES.csv, new TextEncoder().encode(text), { ...order, table }, signal)
    }, (why) => ({ lost: LOST, changed_there: CHANGED_THERE, not_given: NOT_GIVEN, too_much: notRead('too_much') })[why])
  }

  async givenTables({ areaId, caseId, personId, timeZone }: GivenTablesQuestion, signal?: AbortSignal): Promise<GivenTables> {
    const answer: GivenTables = { tables: [], without: [] }
    if (personId === null) return answer
    const files = await this.deps.store.inArea(areaId, (tx) => tableFilesOf(tx, caseId, personId), 'files.tables')
    for (const file of files) {
      const { id, name, told } = (file.ofRun ?? file.ofAnswer)!
      const without = (sheet: string | null, why: string): number => answer.without.push({ fileName: name, sheet, why })
      if (told === null && this.deps.pictures?.isOn(areaId) !== true) without(null, 'This area does not read such files.')
      else if (answer.tables.length >= MOST_GIVEN_TABLES) without(null, TOO_MANY_TABLES)
      else {
        const read = await untilAborted(this.tablesOf(areaId, await this.opened(areaId, file, null), timeZone), signal)
        if (!read.ok) {
          without(null, read.why)
          continue
        }
        if (read.more > 0) without(null, `It has ${read.more} more ${read.more === 1 ? 'sheet' : 'sheets'}, and they are left out.`)
        for (const [index, sheet] of read.sheets.entries()) {
          if (!sheet.ok) without(sheet.sheet, sheet.why)
          else if (answer.tables.length >= MOST_GIVEN_TABLES) without(sheet.sheet, TOO_MANY_TABLES)
          else answer.tables.push({ ...sheet, place: { caseId, file: id, sheet: index + 1 }, fileName: name, ofSheets: read.sheets.length })
        }
      }
    }
    return answer
  }

  /** The same question of two callers reads the file once. */
  private async tablesOf(areaId: string, file: FileFound, timeZone: string): Promise<TablesOfFile> {
    const { id, name, type: said, told } = (file.ofRun ?? file.ofAnswer)!
    if (told === 'nothing') return { ok: false, why: WHY_UNREADABLE.empty }
    const key = `${areaId}/${id}/${timeZone}`
    const known = this.found.get(key)
    if (known) {
      this.found.delete(key)
      this.found.set(key, known)
      return known.read
    }
    const reading = this.reading<TablesOfFile, TablesOfFile>(areaId, file, undefined, async (bytes) => {
      const type = readerTypeOf({ type: told !== null || file.ofRun ? said : await typeIn(bytes, name), name })
      // of a made-up workbook only the texts of its sheets are there
      const order = { timeZone, ...(isJsonName(name) && { json: name }) }
      if (told !== null) return this.reader.tables(type === TYPES.text ? type : TYPES.csv, bytes, { ...order, isMadeUp: true })
      return isTable(type) ? this.reader.tables(type, bytes, order) : { ok: false, why: WHY_UNREADABLE.damaged }
    }, (why) => ({ ok: false, why: why === 'too_much' ? WHY_UNREADABLE.too_much : why === 'changed_there' ? 'Somebody has changed it in the system in which it lies.' : why === 'not_given' ? 'The system in which it lies does not give it any more.' : 'The file is not there any more.' }))
    const kept = { read: reading, size: 0 }
    this.found.set(key, kept)
    reading.then((of) => {
      // the machine may have had no room for it, so the next one tries again
      if (!of.ok) this.found.delete(key)
      else kept.size = of.sheets.reduce((all, sheet) => all + (sheet.ok ? sheet.csv.length : 0), 0)
      this.forget()
    }, () => this.found.delete(key))
    return reading
  }

  private forget(): void {
    let size = [...this.found.values()].reduce((all, one) => all + one.size, 0)
    for (const [key, one] of this.found) {
      if (size <= MOST_KEPT_BYTES || this.found.size === 1) return
      this.found.delete(key)
      size -= one.size
    }
  }

  /** A real file of any kind, where the area reads files (FIL-3): its text, and what of it is missing. */
  private async whole(found: FileFound, owner: OwnerOfFile, readBy: ContentOf, by: Waiting | null, signal?: AbortSignal): Promise<Told> {
    return this.reading(owner.areaId, found, signal, (bytes) => this.readWhole(found, bytes, owner, readBy, by, signal), noText)
  }

  /** What comes of the bytes, or why nobody gets them. Of a file that lies in another system, nothing counts before that one has said that it is still the same. */
  private async reading<T, Not>(areaId: string, found: FileFound, signal: AbortSignal | undefined, work: (bytes: GivenBytes) => Promise<T>, not: (why: WhyNoBytes) => Not): Promise<T | Not> {
    try {
      const bytes = await openedOf(this.parts, this.deps.store, areaId, found, signal)
      if (bytes === null) return not('lost')
      const result = await work(bytes)
      if (isLinked(bytes)) await bytes.settled()
      return result
    } catch (error) {
      if (error instanceof FileLost) return not(error instanceof FileNotGiven ? error.why : 'lost')
      throw error
    }
  }

  /** A file never changes, but one that lies in another system can. What did not open may have found no room on the machine, so the next one tries again. */
  private async once<R extends ReadFile>(key: string, bytes: GivenBytes, reads: () => Promise<R>): Promise<R> {
    if (isLinked(bytes)) return reads()
    const known = this.texts.of(key)
    if (known) return known as R
    const read = await reads()
    if (read.kind === 'text' || read.why === 'scan') this.texts.keep(key, read, 1_000 + (read.kind === 'text' ? read.parts.reduce((all, { text }) => all + text.length, 0) : 0))
    return read
  }

  private async readWhole(found: FileFound, bytes: GivenBytes, owner: OwnerOfFile, readBy: ContentOf, by: Waiting | null, signal?: AbortSignal): Promise<Told> {
    const { id, name, type: said } = (found.ofRun ?? found.ofAnswer)!
    // somebody has looked into a file with which a run began. Of one with an answer, only the browser of the person has said something
    const type = found.ofRun ? said : await typeIn(bytes, name)
    const file = { id, bytes, owner, readBy, by }
    if (PICTURE_TYPES.includes(plainType(type))) {
      const papers = await papersOfPicture(bytes)
      const count = papers[0]?.count ?? 0
      const about: AboutFile = { holds: count > 1 ? { pages: count } : {}, noticed: [] }
      return { ...(count === 0 ? { kind: 'no_text', why: 'damaged' } : await this.recognised(file, papers, null, signal)), about }
    }
    const reader = readerTypeOf({ type, name })
    if (reader === null) return { kind: 'no_text', why: PICTURE_TYPES.includes(mediaTypeOf(name)) ? 'damaged' : 'other_file', about: { holds: {}, noticed: [] } }
    const whole = await this.once(`${owner.areaId}/${id}/whole/${reader}`, bytes, () => withBegin(BEGINS_ARE_READ.has(reader), bytes, (begin) => this.reader.readWhole(reader, begin, signal)))
    const { scans, about, beside: _, files, papers: __, ...read } = whole
    const papers = papersWithPictures(whole)
    return papers.length === 0 ? toldOf(whole) : { ...(await this.recognised(file, papers, { read, ...(files && !scans && { files }) }, signal)), about }
  }

  /** `papers`: the file itself, those in an archive, or on an email or a PDF. `written`: what stands in the same file as a text. */
  private async recognised({ id, bytes, owner, readBy, by }: { id: string; bytes: GivenBytes; owner: OwnerOfFile; readBy: ContentOf; by: Waiting | null }, papers: readonly Paper[], written: Written | null, signal?: AbortSignal): Promise<Told> {
    const { waits, mostPages } = this.deps.pictures!
    const most = mostPages?.(owner.areaId) ?? MOST_PICTURES
    const waitId = by && waits ? await waits.ask({ owner, runId: by.scope.runId, stepKey: by.stepKey, fileId: id, pages: picturesOn(papers).slice(0, most) }) : null
    if (waitId !== null) throw new PagesAsked(waitId)
    const { parts, files, notes, why, recognised, pages, unclear } = await recognise(this.deps.pictures!.pages, owner, { id, bytes, papers }, written, { most }, signal)
    const pictures = await this.shown(readBy, pages, unclear, written?.files ? (number) => nameOfNumber(papers, number) : null)
    return why !== null ? { kind: 'no_text', ...pictures, why, recognised } : { kind: 'text', ...pictures, parts, notes, ...(files && { files }), recognised }
  }

  /** The pages that a model may see. One that is empty, or that cannot be opened, is not among them. */
  private async shown(of: ContentOf, pages: readonly PageOfFile[], unclear: readonly number[], nameOf: ((page: number) => string) | null): Promise<{ pictures?: PicturesOfFile }> {
    const may = (await this.deps.pictures?.shownToModels?.(of)) ?? NOTHING_SHOWN
    if (!may.read) return {}
    const unread = pages.filter(({ page, state, why }) => unclear.includes(page) || (state === 'failed' && why !== 'broken')).map(({ page }) => page)
    const seen = pages.filter(({ page, state }) => (state === 'read' && !unread.includes(page)) || (may.unread && unread.includes(page))).map(({ page }) => page)
    return seen.length === 0 ? {} : { pictures: { pages: seen, unread: unread.filter((page) => seen.includes(page)), ...(nameOf && { names: seen.map(nameOf) }) } }
  }
}

/** So many tables of files can be asked in one conversation. */
const MOST_GIVEN_TABLES = 50
const TOO_MANY_TABLES = `At most ${MOST_GIVEN_TABLES} tables of files can be asked in one conversation, and there are as many already.`
/** So many characters of files stay here for the next check of the same action. */
const MOST_KEPT_TEXT = 20_000_000
/** So many characters of tables stay here for the next question. */
const MOST_KEPT_BYTES = 200_000_000

/** Others may wait for the same, so it goes on when one of them ends. */
async function untilAborted<T>(work: Promise<T>, signal: AbortSignal | undefined): Promise<T> {
  if (!signal) return work
  signal.throwIfAborted()
  const { promise, reject } = Promise.withResolvers<never>()
  const stop = (): void => reject(signal.reason as Error)
  signal.addEventListener('abort', stop, { once: true })
  return Promise.race([work, promise]).finally(() => signal.removeEventListener('abort', stop))
}

/**
 * The files with tables that this person has added to the case, or to one from which it has gone on, the oldest first. Those with which another program began
 * it count too: it did so for the person. What somebody else has given is not here, and neither is what an agent has written.
 */
async function tableFilesOf(tx: AreaTx, caseId: string, personId: string): Promise<FileFound[]> {
  const found: FileFound[] = []
  for (const id of await listCaseWithBefore(tx, caseId)) {
    for (const file of await listGivenFilesOfCase(tx, id)) if (file.givenBy.kind === 'person' ? file.givenBy.id === personId : !['agent', 'workflow'].includes(file.givenBy.kind)) found.push({ ofRun: file, ofAnswer: null })
    for (const file of await listQuestionFilesOfCase(tx, id)) if (file.personId === personId && file.isAnswered) found.push({ ofRun: null, ofAnswer: file })
  }
  return found.filter(({ ofRun, ofAnswer }) => isTable(readerTypeOf((ofRun ?? ofAnswer)!)))
}

/** Rows of a file that belongs to this case, or to one from which it has gone on. Null: a number can come from anywhere, also from a model, and a file of another case is nobody's here. */
export interface FileFound {
  ofRun: FileRow | null
  ofAnswer: Awaited<ReturnType<typeof getQuestionFile>>
}
export async function fileOfCase(tx: AreaTx, caseId: string, id: string): Promise<FileFound | null> {
  const [ofRun, ofAnswer] = [await getFile(tx, id), await getQuestionFile(tx, id)]
  // what came of it is for people alone
  if (ofRun?.why === 'does_not_fit') return null
  const owner = (ofRun ?? ofAnswer)?.caseId ?? null
  return owner === caseId || (owner !== null && (await hasGoneOnFrom(tx, caseId, owner))) ? { ofRun, ofAnswer } : null
}
/** What whoever works with the file here reads: of one that came with a lock, the open one. What goes out is the one of `fileOfCase`. */
export const toRead = (found: FileFound): FileFound => (found.ofRun ? { ...found, ofRun: asOpened(found.ofRun) } : found)
/** The file, of which nothing is fetched before somebody reads it: then `FileLost` says that its bytes are gone. Null: that is known at once. */
export const openedOf = async (parts: FileParts, { objects }: Pick<Store, 'objects'>, areaId: string, { ofRun, ofAnswer }: FileFound, signal?: AbortSignal): Promise<GivenBytes | null> =>
  ofRun ? parts.readable(areaId, ofRun, signal) : loadFile(objects, areaId, ofAnswer!)
type WhyNoBytes = 'lost' | FileNotGiven['why']
const noText = (why: WhyNoBytes) => ({ kind: 'no_text' as const, why })
/** Each of them lies in the memory while somebody reads it. */
const begins = new AtOnce(4)
async function withBegin<T extends ReadFile>(isText: boolean, bytes: GivenBytes, read: (bytes: GivenBytes) => Promise<T>): Promise<T> {
  if (!isText || !isLinked(bytes)) return read(bytes)
  const end = await begins.turn()
  try {
    const begin = await beginOf(bytes)
    const found = await read(begin.bytes)
    return found.kind === 'text' && begin.note !== null ? { ...found, notes: [begin.note, ...found.notes] } : found
  } finally {
    end()
  }
}
const typeIn = async (bytes: GivenBytes, name: string): Promise<string> => (await (isAskedFor(bytes) ? kindOfFile(bytes, name) : kindOfBytes(bytes, name))).type
export async function unlessLost<T, Lost>(work: Promise<T>, lost: Lost): Promise<T | Lost> {
  try {
    return await work
  } catch (error) {
    if (error instanceof FileLost) return lost
    throw error
  }
}
/** All of it at once, for a small one. Null: they are lost. */
export const bytesOf = (parts: FileParts, { objects }: Pick<Store, 'objects'>, areaId: string, { ofRun, ofAnswer }: FileFound): Promise<Uint8Array | null> =>
  ofRun ? parts.whole(areaId, ofRun) : loadFile(objects, areaId, ofAnswer!)

type Told = FileOfCase extends infer File ? (File extends { name: string } ? Omit<File, 'name'> : never) : never
const toldOf = ({ scans: _, about, beside: __, files, papers: ___, ...read }: WholeFile): Told => ({ ...asOfCase(read), ...(read.kind === 'text' && files && { files }), about })
const asOfCase = (read: ReadFile): Told => (read.kind === 'text' ? { kind: 'text', parts: read.parts, notes: read.notes } : { kind: 'no_text', why: read.why })
