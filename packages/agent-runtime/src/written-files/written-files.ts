/**
 * Files that the Runtime writes from data (FIL-4), for a step `write-file` of a workflow and for an agent. A program fills a template of the package, or
 * makes the file out of a text or a list, and no model writes the file itself. Each file belongs to its case. One with the name of an earlier file of the
 * case is the next version of it, and the earlier one stays as it was: whoever said yes to a version said it to these bytes. The pictures that a model
 * has made for an agent (FIL-6) are kept in the same way.
 */
import { type AiMark, type AiShare, MARKED_KINDS, markPdf } from '@nexgile/agent-spec/ai-mark'
import type { LookKind } from '@nexgile/agent-spec/file-templates'
import { TYPES } from '@nexgile/agent-spec/file-kinds'
import type { WrittenKind } from '@nexgile/agent-spec/schema'
import { idFrom } from '../calculations/ids.ts'
import { type Clock, NotNow, type RunScope, type SentFile, type OpenedMark } from '../contracts/index.ts'
import { createPrinter, type OpensOldFiles, type Printed, type PrintedType, type Printer } from '../documents/index.ts'
import { fileName, type Files, FileParts, MOST_OF_A_MADE_FILE } from '../files/index.ts'
import { folderOfFile } from '../files/folder.ts'
import { FILE_ID } from '../files/in-input.ts'
import { newFileKey, PART_BYTES } from '../files/parts.ts'
import { ScannerAway } from '../files/viruses/index.ts'
import { ENDINGS, type MarkedPicture } from '../pictures/mark.ts'
import type { RuntimeKeys } from '../record/index.ts'
import { addUnfit, addWrittenFile, type DrawnBy, type FileFound, type FilePart, type FileRow, getFile, keepPages, lastWritten, listDrawn, type MostWritten, type WrittenFile as NewVersion, sha256, type Store, type ToldFile } from '../store/index.ts'
import type { Draft, FileOrder, FileSource, OwnKind } from './make.ts'
import { createFileWriter, type FileWriter } from './writer.ts'

/** Of one case, with all versions. */
export const MOST_WRITTEN: MostWritten = { files: 1_000, bytes: 1024 * 1024 * 1024 }

export interface WrittenBy {
  scope: RunScope
  /** Who has it written. */
  by: { kind: 'workflow' | 'agent'; id: string }
  /** The step with its places in the loops around it, without the number of an attempt. */
  step: string
  /** The call of its tool with which an agent writes the file: it can write the same one again and again. Left out: a step writes one file. */
  requestKey?: string
}

export interface FileToWrite {
  /** What it is called, with or without its ending. */
  name: string
  as: OwnKind
  order: FileOrder
  /** The name of the template in the package. */
  template: string | null
  /** Values that a step has opened stand in the data (`markOf`). */
  opened?: OpenedMark
  /** A model has written the text of the file, or a part of it. Left out: nothing of it. The file says so itself, where its kind has a place for it. */
  words?: AiShare
}

/** `isNew`: whether this step has written it, and not another one the same before. */
export type FileWritten = { kind: 'written'; file: FileRow; isNew: boolean }
/** `code`: for the package, which can answer it with `on_failure`. `again`: another attempt may go better. */
export type NotWritten = {
  kind: 'refused'; code: 'file_not_written' | 'too_many_files' | 'files_not_here' | 'pdf_not_made'; message: string; again: boolean
  /** Of a value that does not fit its shape: under this number a person looks at what came. `message` can have a piece of the value in it then, so whoever passes it on has it looked at. */
  unfit?: { file: string; name: string; misfits: number }
}

/** A file that `write` has written, of which a PDF is made. */
export interface FileToPrint {
  file: FileRow
  bytes: Uint8Array
  /** Somebody tries a draft. Where no program makes a PDF, one that is made up stands in for it, so that the try goes on. */
  isTrial: boolean
}

/** The pictures of one call, as they came, each with the mark that a model has made it. */
export interface PicturesToKeep {
  /** What the picture is called, with or without its ending. Of several, each has its number behind it. */
  name: string
  pictures: readonly MarkedPicture[]
  /** How many the agent wanted. A program that ended in the middle may have left bytes of one that did not come this time, and they go. */
  wanted: number
  by: Pick<DrawnBy, 'connection' | 'model'>
}
export type PicturesKept = { kind: 'kept'; files: FileWritten[] }

export interface WrittenFiles {
  /**
   * Writes a file and keeps it for the case.
   *
   * What does not fit the shape of a JSON is never a file, and is kept for people to look at until this step has written the same name once more.
   *
   * - Repeat: the same step with the same data has the same file, and no second version.
   * - Restart: what was not kept is written again.
   * - Cancel: the signal ends the program that writes. Nothing is kept then.
   */
  write(by: WrittenBy, file: FileToWrite, signal?: AbortSignal): Promise<(FileWritten & { bytes: Uint8Array }) | NotWritten>
  /**
   * Makes a PDF of a file of Word, Excel or PowerPoint that was written before, and keeps it beside that one.
   *
   * - Repeat: the PDF of the same file is there already, and no second one is made.
   * - Restart: what was not kept is made again.
   * - Cancel: the signal ends the program that makes it. Nothing is kept then, and the other file stays.
   */
  print(by: WrittenBy, of: FileToPrint, signal?: AbortSignal): Promise<FileWritten | NotWritten>
  /**
   * Keeps the pictures of one call for the case, all of them or none. Without any, only what an earlier attempt has left is taken away.
   *
   * - Repeat: the same pictures of the same call are there already, and are not kept twice.
   * - Restart: what was not kept is lost, and `picturesOf` has none of it.
   * - Cancel: nothing is kept then.
   */
  keepPictures(by: WrittenBy, of: PicturesToKeep, signal?: AbortSignal): Promise<PicturesKept | NotWritten>
  /**
   * The pictures that are kept for this call, in their order. None: it has not made any, or the program stopped before they were kept.
   *
   * - Repeat: only reads.
   * - Restart: the same answer.
   * - Cancel: does not concern it.
   */
  picturesOf(by: WrittenBy): Promise<FileWritten[]>
}

export interface WrittenFilesOptions {
  store: Store
  keys: RuntimeKeys
  clock: Pick<Clock, 'now'>
  files: Pick<Files, 'lookAt'>
  /** The files of the case with their bytes, for the pictures in a page. Left out: a page that wants one is not written. */
  given?: { of(scope: RunScope, ids: readonly string[]): Promise<ReadonlyMap<string, SentFile>> }
  /** Whether an area works with files. */
  isOn(areaId: string): boolean
  /** The service that prints files, or null: this machine does it where it can. */
  office: OpensOldFiles | null
  /** The letter head and the slides of an area, as words (`wordsOf`), for a text that is written without a template of the package. */
  lookOf?(areaId: string): Look
  /** Every run here is one of a test, as `FileToPrint.isTrial` says it of one. */
  isTest?: boolean
  writer?: FileWriter
  printer?: Printer
  /** How many pages a PDF has. Null: nobody can say it. Left out: nobody counts them. */
  countPages?(pdf: Uint8Array, signal?: AbortSignal): Promise<number | null>
  most?: MostWritten
}

/** A file without a mistake (`lookProblems`) for each kind that has one. */
export type Look = Readonly<Partial<Record<LookKind, string>>>

export class StoredWrittenFiles implements WrittenFiles {
  private readonly parts: FileParts
  private readonly writer: FileWriter
  private readonly printer: Printer

  constructor(private readonly options: WrittenFilesOptions) {
    this.parts = new FileParts({ objects: options.store.objects, keys: options.keys })
    this.writer = options.writer ?? createFileWriter()
    this.printer = options.printer ?? createPrinter(options.office)
  }

  async write(by: WrittenBy, { name: given, as, order, template, opened, words }: FileToWrite, signal?: AbortSignal): Promise<(FileWritten & { bytes: Uint8Array }) | NotWritten> {
    const { store, isOn } = this.options
    const { areaId, runId, caseId } = by.scope
    if (!isOn(areaId)) return refused('files_not_here', 'This area does not work with files. An operator can switch that on.')
    const name = nameOfFile(given, as)
    if (name === null) return refused('file_not_written', 'The name of the file is empty.')
    const aiMark = words === undefined || !MARKED_KINDS.has(as) ? null : markFor(by.scope, name, words)
    const whole = { ...order, source: this.withLook(areaId, order.source), ...(aiMark && { mark: aiMark }) }
    let mark = opened ?? null
    let made = await this.writer.write(whole, signal)
    if (!made.ok && made.needs) {
      const pictures = await this.picturesFor(by.scope, made.needs, signal)
      if (pictures.kind === 'refused') return pictures
      mark = stricter(mark, pictures.opened)
      made = await this.writer.write({ ...whole, pictures: pictures.here }, signal)
    }
    if (!made.ok) return made.draft ? this.keepUnfit(by, name, made.draft, made.message, mark) : refused('file_not_written', made.message)
    const { bytes, holds } = made
    const digest = sha256(bytes)
    const id = idFrom('file', [areaId, runId, callOf(by), name, digest, ...(mark ? [JSON.stringify(mark)] : [])])
    const known = await store.inArea(areaId, async (tx) => {
      const last = (await getFile(tx, id)) ?? (await lastWritten(tx, { caseId, name }))
      return last?.digest === digest && last.state === 'ready' && JSON.stringify(last.opened) === JSON.stringify(mark) ? last : null
    }, 'files.written')
    if (known) return { ...writtenBy(by, known), bytes }
    signal?.throwIfAborted()
    const kept = await this.keep(by, { id, name, template, digest, bytes, madeFrom: null, told: null, holds: holds.length > 0 ? holds : null, opened: mark, aiMark })
    return kept.kind === 'written' ? { ...kept, bytes } : kept
  }

  async print(by: WrittenBy, { file: from, bytes: source, isTrial }: FileToPrint, signal?: AbortSignal): Promise<FileWritten | NotWritten> {
    const { store, isTest = false } = this.options
    const { areaId, runId, caseId } = by.scope
    const name = nameOfFile(from.name.replace(/\.[a-z]+$/, ''), 'pdf')!
    const known = await store.inArea(areaId, (tx) => lastWritten(tx, { caseId, name }), 'files.written')
    if (known?.madeFrom === from.id && known.state === 'ready') return writtenBy(by, known)
    const printed = await this.printer.print(from.type as PrintedType, source, signal)
    signal?.throwIfAborted()
    if (!printed.ok && !((isTrial || isTest) && printed.why === 'not_here')) return refused('pdf_not_made', `${WHY_NO_PDF[printed.why]} “${from.name}” is there, in the same case.`, printed.why !== 'not_here')
    // the program that prints it leaves out what the other file says about itself
    const aiMark = from.aiMark && printed.ok ? markFor(by.scope, name, from.aiMark.share) : null
    const marked = aiMark && printed.ok ? markPdf(printed.pdf, aiMark) : null
    const bytes = printed.ok ? (marked ?? printed.pdf) : new TextEncoder().encode(standsIn(from))
    const digest = sha256(bytes)
    const pages = printed.ok ? ((await this.options.countPages?.(bytes, signal)) ?? null) : null
    const kept = await this.keep(by, { id: idFrom('file', [areaId, runId, callOf(by), name, digest, from.id]), name, template: from.template, digest, bytes, madeFrom: from.id, opened: from.opened, aiMark: marked && aiMark, told: printed.ok ? null : 'text', holds: pages === null ? null : [{ what: 'pages', count: pages }] })
    // a workbook has rows and sheets, and on how many pages it is printed says nothing about it
    if (kept.kind === 'written' && pages !== null && from.type === TYPES.docx) await store.inArea(areaId, (tx) => keepPages(tx, { id: from.id, pages }), 'files.written')
    return kept
  }

  /** The pictures of the case that stand in a page, each inside the file. */
  private async picturesFor(scope: RunScope, ids: readonly string[], signal?: AbortSignal): Promise<{ kind: 'loaded'; here: Record<string, string>; opened: OpenedMark | null } | NotWritten> {
    const found = (await this.options.given?.of(scope, ids)) ?? (new Map() as ReadonlyMap<string, SentFile>)
    const no = (why: string): NotWritten => refused('file_not_written', why)
    const pictures: Record<string, string> = {}
    let left = MOST_OF_PICTURES
    for (const id of ids) {
      const file = found.get(id)
      if (!file) return no(`One of the pictures of the page is no file of this case${FILE_ID.test(id) ? `: ${id}` : ''}.`)
      if (file.isTold) {
        // a test names its files, and has no bytes of a picture
        pictures[id] = MADE_UP_PICTURE
        continue
      }
      if (!IN_A_PAGE.has(file.mediaType)) return no(`“${file.name}” cannot stand in a page: that takes pictures of the kinds PNG, JPEG, GIF and WebP.`)
      if (file.size > MOST_OF_A_PICTURE) return no(`“${file.name}” is larger than ${MOST_OF_A_PICTURE / 1024 / 1024} MB, and no picture in a page may be. Make it smaller first.`)
      if ((left -= file.size) < 0) return no(`The pictures of the page have more than ${MOST_OF_PICTURES / 1024 / 1024} MB together. Take fewer, or smaller ones.`)
      const bytes = Buffer.concat(await Array.fromAsync(file.read(signal)))
      pictures[id] = `data:${file.mediaType};base64,${bytes.toString('base64')}`
    }
    return { kind: 'loaded', here: pictures, opened: [...found.values()].reduce<OpenedMark | null>((all, { opened }) => stricter(all, opened ?? null), null) }
  }

  /** What came of a file that does not fit its shape. No program gets it, so nobody looks for viruses in it. */
  private async keepUnfit(by: WrittenBy, name: string, draft: Draft, message: string, opened: OpenedMark | null): Promise<NotWritten> {
    const { store, keys, clock } = this.options
    const { areaId, runId, caseId } = by.scope
    const bytes = new TextEncoder().encode(JSON.stringify(draft))
    const digest = sha256(bytes)
    const id = idFrom('file', [areaId, runId, callOf(by), name, digest, 'unfit'])
    const answer: NotWritten = { ...refused('file_not_written', message), unfit: { file: id, name, misfits: draft.misfits.length } }
    // written once more, its bytes would have another key than its row has
    if ((await store.inArea(areaId, (tx) => getFile(tx, id), 'files.unfit'))?.state === 'refused') return answer
    const row = { id, dataKey: newFileKey(keys, areaId, id) }
    const parts = await this.partsOf(areaId, row, bytes)
    await store.inArea(areaId, (tx) => addUnfit(tx, { ...row, name, type: TYPES.json, size: bytes.length, digest, hasPassword: false, parts, lookedBy: null, givenBy: by.by, addedAt: clock.now(), runId, caseId, step: by.step, requestKey: callOf(by) }), 'files.unfit')
    return answer
  }

  /** A document without a template of the package has the look of the company. */
  private withLook(areaId: string, source: FileSource): FileSource {
    const look = (source.way === 'content' || source.way === 'blocks') && (source.as === 'docx' || source.as === 'pptx') ? this.options.lookOf?.(areaId)[source.as] : undefined
    return look === undefined ? source : { ...source, look } as FileSource
  }

  async picturesOf(by: WrittenBy): Promise<FileWritten[]> {
    const { scope: { areaId, runId }, step } = by
    const files = await this.options.store.inArea(areaId, (tx) => listDrawn(tx, { runId, step, requestKey: callOf(by) }), 'files.written')
    return files.map((file) => writtenBy(by, file))
  }

  async keepPictures(by: WrittenBy, { name: given, pictures, wanted, by: { connection, model } }: PicturesToKeep, signal?: AbortSignal): Promise<PicturesKept | NotWritten> {
    const { store, isOn, most = MOST_WRITTEN } = this.options
    const { areaId, runId } = by.scope
    if (!isOn(areaId)) return refused('files_not_here', 'This area does not work with files. An operator can switch that on.')
    // by its place and not by what is in it: when a program ends before the rows are there, the provider makes other pictures the next time
    const idOf = (index: number) => idFrom('file', [areaId, runId, callOf(by), 'picture', String(index + 1)])
    await this.dropBytes(areaId, Array.from({ length: wanted }, (_, index) => ({ id: idOf(index) })).slice(pictures.length))
    const ready: NewVersion[] = []
    for (const [index, { bytes, type, width, height }] of pictures.entries()) {
      const name = nameOfPicture(given, ENDINGS[type], pictures.length > 1 ? index + 1 : null)
      if (name === null) return refused('file_not_written', 'The name of the picture is empty.')
      const digest = sha256(bytes)
      const drawn = { connection, model, width, height }
      const looked = await this.looked(by, { id: idOf(index), name, template: null, digest, bytes, madeFrom: null, told: null, holds: null, drawn })
      if ('kind' in looked) return looked
      ready.push(looked)
    }
    signal?.throwIfAborted()
    try {
      const kept = await store.inArea(areaId, async (tx) => {
        const files: FileRow[] = []
        for (const one of ready) {
          const added = await addWrittenFile(tx, one, most)
          // the others of the call go with it
          if (added.kind === 'too_many') throw new TooMany()
          files.push(added.file)
        }
        return files
      }, 'files.written')
      await this.dropBytes(areaId, ready.filter(({ id }) => kept.every((file) => file.id !== id)))
      return { kind: 'kept', files: kept.map((file) => writtenBy(by, file)) }
    } catch (error) {
      if (!(error instanceof TooMany)) throw error
      await this.dropBytes(areaId, ready)
      return tooMany(most)
    }
  }

  private async keep(by: WrittenBy, of: ToLookAt): Promise<FileWritten | NotWritten> {
    const { store, most = MOST_WRITTEN } = this.options
    const { areaId } = by.scope
    const ready = await this.looked(by, of)
    if ('kind' in ready) return ready
    const kept = await store.inArea(areaId, (tx) => addWrittenFile(tx, ready, most), 'files.written')
    if (kept.kind === 'too_many' || kept.file.id !== of.id) await this.dropBytes(areaId, [ready])
    return kept.kind === 'too_many' ? tooMany(most) : writtenBy(by, kept.file)
  }

  /** Looks into a file and writes its bytes, so that only its row is missing. */
  private async looked(by: WrittenBy, { bytes, ...of }: ToLookAt): Promise<NewVersion | NotWritten> {
    const { keys, clock, files } = this.options
    const { areaId, runId, caseId } = by.scope
    const { id, name, madeFrom } = of
    if (bytes.length > MOST_OF_A_MADE_FILE) return refused(madeFrom === null ? 'file_not_written' : 'pdf_not_made', `${name} would be larger than ${MOST_OF_A_MADE_FILE / 1024 / 1024} MB. Give it less data, or write several files.`)
    let found: FileFound
    try {
      // a template came with a package and the data from anywhere, so somebody looks into it as into every other file
      found = await files.lookAt(areaId, { id, name, bytes, by: by.by })
    } catch (error) {
      if (error instanceof ScannerAway) throw new NotNow('The file cannot be looked at, because the program that looks for viruses gives no answer now.')
      throw error
    }
    if (found.state === 'refused') return refused('file_not_written', found.why === 'virus' ? 'The program that looks for viruses found one in the file, so nobody gets it.' : 'The file was refused by the look into it.')
    const row = { id, dataKey: newFileKey(keys, areaId, id) }
    const parts = await this.partsOf(areaId, row, bytes)
    return { ...of, ...row, type: OF_A_PROGRAM[name.slice(name.lastIndexOf('.') + 1)] ?? found.type, size: bytes.length, hasPassword: false, parts, lookedBy: found.lookedBy, givenBy: by.by, addedAt: clock.now(), runId, caseId, step: by.step, requestKey: callOf(by) }
  }

  private async partsOf(areaId: string, row: Pick<FileRow, 'id' | 'dataKey'>, bytes: Uint8Array): Promise<FilePart[]> {
    const parts: FilePart[] = []
    for (let at = 0; at < bytes.length; at += PART_BYTES) parts.push(await this.parts.write(areaId, row, at, bytes.subarray(at, at + PART_BYTES)))
    return parts
  }

  /** No row names these bytes. */
  private async dropBytes(areaId: string, files: ReadonlyArray<Pick<NewVersion, 'id'>>): Promise<void> {
    for (const { id } of files) await this.options.store.objects.deleteUnder(folderOfFile(areaId, id))
  }
}

const MOST_OF_A_PICTURE = 10 * 1024 * 1024
/** In the page they take a third more, and a file has at most `MOST_OF_A_MADE_FILE`. */
const MOST_OF_PICTURES = 36 * 1024 * 1024
/** Every browser shows them, and none of them can hold a program. */
const IN_A_PAGE: ReadonlySet<string> = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp'])
/** A grey field, for a picture of which a test has only the name. */
export const MADE_UP_PICTURE = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAAAAADhZOFXAAAADklEQVR42mM4AQUMlDEACLEyAbXAq2UAAAAASUVORK5CYII='
/** The look reads the beginning of a file, and a long JSON looks like any text there. These were written by a program, so it is known what they are. */
const OF_A_PROGRAM: Readonly<Record<string, string>> = { json: TYPES.json, jsonl: TYPES.jsonl, xml: TYPES.xml }

/** Agents may read a file that holds two of them when they may read both. */
const stricter = (one: OpenedMark | null, other: OpenedMark | null): OpenedMark | null => (one && other ? { agents: one.agents === true && other.agents === true } : (one ?? other))

type ToLookAt = { bytes: Uint8Array } & Pick<NewVersion, 'id' | 'name' | 'digest' | 'template' | 'madeFrom' | 'told' | 'holds' | 'drawn' | 'opened' | 'aiMark'>
class TooMany extends Error {}

const tooMany = (most: MostWritten): NotWritten => refused('too_many_files', `This case has as many written files as one may have: ${most.files.toLocaleString('en-US')}, or ${most.bytes / 1024 / 1024 / 1024} GB.`)

const WHY_NO_PDF: Readonly<Record<Extract<Printed, { ok: false }>['why'], string>> = {
  not_here: 'No program that makes a PDF is set up here. An operator can add the service for files of Office programs.',
  too_much: 'Making the PDF took more time or memory than one file may.',
  broken: 'The program that makes a PDF could not read the file.',
}
/** It names the file, so that a second version of the one is a second version of the other. */
const standsIn = ({ name, digest }: FileRow): string =>
  `No program that makes a PDF is set up here. In a try and in a test, this text stands in for the PDF of “${name}” (SHA-256 ${digest}). A real run needs the service for files of Office programs.`

const refused = (code: NotWritten['code'], message: string, again = false): NotWritten => ({ kind: 'refused', code, message, again })
/** The same for every version of a file, so that the same data give the same bytes. Which version somebody has in their hand says its digest. */
const markFor = ({ areaId, caseId }: RunScope, name: string, share: AiShare): AiMark => ({ share, file: idFrom('file', ['words', areaId, caseId, name]) })
const callOf = ({ step, requestKey = step }: WrittenBy): string => requestKey
const writtenBy = (by: WrittenBy, file: FileRow): FileWritten => ({ kind: 'written', file, isNew: file.runId === by.scope.runId && file.requestKey === callOf(by) })

/** Signs that the name of a file cannot have on every system. */
const NOT_IN_A_NAME = /[\\/:*?"<>|\u0000-\u001f]+/g

/** What the file is called: with its own ending, once. Null: nothing is left of the name. */
export function nameOfFile(given: string, as: WrittenKind): string | null {
  const stem = stemOf(given, (ending) => ending === as)
  return stem === null ? null : fileName(`${stem}.${as}`)
}

/** The same for a picture, whose ending says what the vendor has made of it. `number`: its place among those of one call. */
export function nameOfPicture(given: string, as: (typeof ENDINGS)[keyof typeof ENDINGS], number: number | null): string | null {
  const stem = stemOf(given, (ending) => PICTURE_ENDINGS.has(ending))
  // a long name is cut, and never its number
  return stem === null ? null : fileName(number === null ? `${stem}.${as}` : `${[...stem].slice(0, MOST_BEFORE_A_NUMBER).join('').trimEnd()} ${number}.${as}`)
}
const PICTURE_ENDINGS: ReadonlySet<string> = new Set(['png', 'jpg', 'jpeg', 'webp', 'gif', 'svg'])
const MOST_BEFORE_A_NUMBER = 150

function stemOf(given: string, isItsEnding: (ending: string) => boolean): string | null {
  const plain = given.replace(/\s+/g, ' ').replace(NOT_IN_A_NAME, '-').trim()
  const ending = /\.([a-z]{2,5})$/i.exec(plain)?.[1]
  const stem = (ending !== undefined && isItsEnding(ending.toLowerCase()) ? plain.slice(0, -ending.length - 1) : plain).replace(/(?<![. ])[. ]+$/, '')
  return stem.replace(/[-. ]/g, '') === '' ? null : stem
}
