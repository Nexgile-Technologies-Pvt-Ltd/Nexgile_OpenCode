/**
 * Files that the Runtime writes from data (FIL-4), for a step `write-file` of a workflow and for an agent. A program fills a template of the package, or
 * makes the file out of a text or a list, and no model writes the file itself. Each file belongs to its case. One with the name of an earlier file of the
 * case is the next version of it, and the earlier one stays as it was: whoever said yes to a version said it to these bytes.
 */
import type { LookKind } from '@nexgile/agent-spec/file-templates'
import { TYPES } from '@nexgile/agent-spec/file-kinds'
import type { WrittenKind } from '@nexgile/agent-spec/schema'
import { idFrom } from '../calculations/ids.ts'
import { type Clock, NotNow, type RunScope } from '../contracts/index.ts'
import { createPrinter, type OpensOldFiles, type Printed, type PrintedType, type Printer } from '../documents/index.ts'
import { fileName, type Files, FileParts, MOST_OF_A_FILE } from '../files/index.ts'
import { folderOfFile } from '../files/gone.ts'
import { newFileKey, PART_BYTES } from '../files/parts.ts'
import { ScannerAway } from '../files/viruses/index.ts'
import type { RuntimeKeys } from '../record/index.ts'
import { addWrittenFile, type FileFound, type FilePart, type FileRow, getFile, keepPages, lastWritten, type MostWritten, sha256, type Store, type ToldFile } from '../store/index.ts'
import type { FileOrder, FileSource, OwnKind } from './make.ts'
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
}

/** `isNew`: whether this step has written it, and not another one the same before. */
export type FileWritten = { kind: 'written'; file: FileRow; isNew: boolean }
/** `code`: for the package, which can answer it with `on_failure`. `again`: another attempt may go better. */
export type NotWritten = { kind: 'refused'; code: 'file_not_written' | 'too_many_files' | 'files_not_here' | 'pdf_not_made'; message: string; again: boolean }

/** A file that `write` has written, of which a PDF is made. */
export interface FileToPrint {
  file: FileRow
  bytes: Uint8Array
  /** Somebody tries a draft. Where no program makes a PDF, one that is made up stands in for it, so that the try goes on. */
  isTrial: boolean
}

export interface WrittenFiles {
  /**
   * Writes a file and keeps it for the case.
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
}

export interface WrittenFilesOptions {
  store: Store
  keys: RuntimeKeys
  clock: Pick<Clock, 'now'>
  files: Pick<Files, 'lookAt'>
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

  async write(by: WrittenBy, { name: given, as, order, template }: FileToWrite, signal?: AbortSignal): Promise<(FileWritten & { bytes: Uint8Array }) | NotWritten> {
    const { store, isOn } = this.options
    const { areaId, runId, caseId } = by.scope
    if (!isOn(areaId)) return refused('files_not_here', 'This area does not work with files. An operator can switch that on.')
    const name = nameOfFile(given, as)
    if (name === null) return refused('file_not_written', 'The name of the file is empty.')
    const made = await this.writer.write({ ...order, source: this.withLook(areaId, order.source) }, signal)
    if (!made.ok) return refused('file_not_written', made.message)
    const { bytes, holds } = made
    const digest = sha256(bytes)
    const id = idFrom('file', [areaId, runId, callOf(by), name, digest])
    const known = await store.inArea(areaId, async (tx) => {
      const last = (await getFile(tx, id)) ?? (await lastWritten(tx, { caseId, name }))
      return last?.digest === digest && last.state === 'ready' ? last : null
    }, 'files.written')
    if (known) return { ...writtenBy(by, known), bytes }
    signal?.throwIfAborted()
    const kept = await this.keep(by, { id, name, template, digest, bytes, madeFrom: null, told: null, holds: holds.length > 0 ? holds : null })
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
    const bytes = printed.ok ? printed.pdf : new TextEncoder().encode(standsIn(from))
    const digest = sha256(bytes)
    const pages = printed.ok ? ((await this.options.countPages?.(bytes, signal)) ?? null) : null
    const kept = await this.keep(by, { id: idFrom('file', [areaId, runId, callOf(by), name, digest, from.id]), name, template: from.template, digest, bytes, madeFrom: from.id, told: printed.ok ? null : 'text', holds: pages === null ? null : [{ what: 'pages', count: pages }] })
    // a workbook has rows and sheets, and on how many pages it is printed says nothing about it
    if (kept.kind === 'written' && pages !== null && from.type === TYPES.docx) await store.inArea(areaId, (tx) => keepPages(tx, { id: from.id, pages }), 'files.written')
    return kept
  }

  /** A document without a template of the package has the look of the company. */
  private withLook(areaId: string, source: FileSource): FileSource {
    const look = source.way === 'content' && (source.as === 'docx' || source.as === 'pptx') ? this.options.lookOf?.(areaId)[source.as] : undefined
    return look === undefined ? source : { ...source, look } as FileSource
  }

  private async keep(by: WrittenBy, { id, name, template, digest, bytes, madeFrom, told, holds }: { id: string; bytes: Uint8Array; digest: string; told: ToldFile | null } & Pick<FileRow, 'name' | 'template' | 'madeFrom' | 'holds'>): Promise<FileWritten | NotWritten> {
    const { store, keys, clock, files, most = MOST_WRITTEN } = this.options
    const { areaId, runId, caseId } = by.scope
    if (bytes.length > MOST_OF_A_FILE) return refused(madeFrom === null ? 'file_not_written' : 'pdf_not_made', `${name} would be larger than ${MOST_OF_A_FILE / 1024 / 1024} MB. Give it less data, or write several files.`)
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
    const parts: FilePart[] = []
    for (let at = 0; at < bytes.length; at += PART_BYTES) parts.push(await this.parts.write(areaId, row, at, bytes.subarray(at, at + PART_BYTES)))
    const kept = await store.inArea(areaId, (tx) => addWrittenFile(tx, {
      ...row, name, type: found.type, size: bytes.length, digest, hasPassword: false, parts, lookedBy: found.lookedBy, givenBy: by.by, addedAt: clock.now(), runId, caseId, step: by.step, requestKey: callOf(by), template, madeFrom, told, holds,
    }, most), 'files.written')
    // no row names these bytes
    if (kept.kind === 'too_many' || kept.file.id !== id) await store.objects.deleteUnder(folderOfFile(areaId, id))
    if (kept.kind === 'too_many') return refused('too_many_files', `This case has as many written files as one may have: ${most.files.toLocaleString('en-US')}, or ${most.bytes / 1024 / 1024 / 1024} GB.`)
    return writtenBy(by, kept.file)
  }
}

const WHY_NO_PDF: Readonly<Record<Extract<Printed, { ok: false }>['why'], string>> = {
  not_here: 'No program that makes a PDF is set up here. An operator can add the service for files of Office programs.',
  too_much: 'Making the PDF took more time or memory than one file may.',
  broken: 'The program that makes a PDF could not read the file.',
}
/** It names the file, so that a second version of the one is a second version of the other. */
const standsIn = ({ name, digest }: FileRow): string =>
  `No program that makes a PDF is set up here. In a try and in a test, this text stands in for the PDF of “${name}” (SHA-256 ${digest}). A real run needs the service for files of Office programs.`

const refused = (code: NotWritten['code'], message: string, again = false): NotWritten => ({ kind: 'refused', code, message, again })
const callOf = ({ step, requestKey = step }: WrittenBy): string => requestKey
const writtenBy = (by: WrittenBy, file: FileRow): FileWritten => ({ kind: 'written', file, isNew: file.runId === by.scope.runId && file.requestKey === callOf(by) })

/** Signs that the name of a file cannot have on every system. */
const NOT_IN_A_NAME = /[\\/:*?"<>|\u0000-\u001f]+/g

/** What the file is called: with its own ending, once. Null: nothing is left of the name. */
export function nameOfFile(given: string, as: WrittenKind): string | null {
  const plain = given.replace(/\s+/g, ' ').replace(NOT_IN_A_NAME, '-').trim()
  const ending = /\.([a-z]{2,4})$/i.exec(plain)?.[1]?.toLowerCase()
  const stem = (ending === as ? plain.slice(0, -as.length - 1) : plain).replace(/[. ]+$/, '')
  return stem.replace(/[-. ]/g, '') === '' ? null : fileName(`${stem}.${as}`)
}
