/** A sheet as a file that an Office program opens (TLK-1). A browser makes the others by itself: a picture of a chart, the lines of a table as text, a page, a text. */
import { linesOf, type SheetContent, type SheetView, viewOf } from '@nexgile/agent-spec/sheets'
import { mediaTypeOf } from '@nexgile/agent-spec/schema'
import { ownFile } from '../agent-step/write-step.ts'
import type { Json } from '../contracts/index.ts'
import type { Printer } from '../documents/index.ts'
import { type FileOrder, type FileWriter, type Look, nameOfFile } from '../written-files/index.ts'

export const SHEET_FILES = ['docx', 'pdf', 'xlsx'] as const
export type SheetFileKind = (typeof SHEET_FILES)[number]
export type SheetFile = { ok: true; name: string; type: string; bytes: Uint8Array } | { ok: false; why: 'other_kind' | 'not_made' | 'no_printer'; message: string }

export const filesOfSheet = (kind: SheetContent['kind']): readonly SheetFileKind[] => (kind === 'document' ? ['docx', 'pdf'] : kind === 'table' || kind === 'chart' ? ['xlsx'] : [])

export interface SheetToFile {
  /** What the file is called, without its ending. */
  name: string
  content: SheetContent
  /** Of a table: only the lines that the person sees, in their order. */
  view?: SheetView | undefined
  language: string
  timeZone: string
}

export interface MakesSheetFiles {
  writer: FileWriter
  printer: Printer
  /** The letter head of the area. */
  look: Look
}

/** The same sheet gives the same file. Throws `NotNow` while the program that makes it has no room, or while the service that prints is away. */
export async function fileOfSheet({ writer, printer, look }: MakesSheetFiles, sheet: SheetToFile, as: SheetFileKind, signal?: AbortSignal): Promise<SheetFile> {
  const { content, language, timeZone } = sheet
  const no = (why: Extract<SheetFile, { ok: false }>['why'], message: string): SheetFile => ({ ok: false, why, message })
  if (!filesOfSheet(content.kind).includes(as)) return no('other_kind', `A sheet of the kind "${content.kind}" is not saved as a file of this kind.`)
  const wanted = 'data' in content ? ownFile(['xlsx'], tableOf(sheet)) : ownFile(['docx'], { name: sheet.name, kind: 'docx', text: (content as Extract<SheetContent, { kind: 'document' }>).text })
  if ('problem' in wanted) return no('not_made', wanted.problem)
  const { source, data } = wanted.order(wanted.name, wanted.words, wanted.data)
  const order: FileOrder = { source: source.way === 'content' && source.as === 'docx' && look.docx !== undefined ? { ...source, look: look.docx } : source, data, type: wanted.type, language, timeZone }
  const made = await writer.write(order, signal)
  if (!made.ok) return no('not_made', made.message)
  const file = (kind: SheetFileKind, bytes: Uint8Array): SheetFile => ({ ok: true, name: nameOfFile(sheet.name, kind) ?? `sheet.${kind}`, type: mediaTypeOf(`sheet.${kind}`)!, bytes })
  if (as !== 'pdf') return file(as, made.bytes)
  const printed = await printer.print(mediaTypeOf('sheet.docx') as Parameters<Printer['print']>[0], made.bytes, signal)
  if (printed.ok) return file('pdf', printed.pdf)
  return printed.why === 'not_here' ? no('no_printer', 'No program that makes a PDF is set up here. Save it as Word, or print it.') : no('not_made', 'Making the PDF took more time or memory than one file may.')
}

function tableOf({ name, content, view }: SheetToFile): { [key: string]: Json } {
  const { data } = content as Extract<SheetContent, { kind: 'table' }>
  const { rows } = linesOf(data)
  const lines = view ? viewOf(data, view) : rows.map((_, at) => at)
  const columns = data.columns.map(({ title, unit, kind }) => ({ heading: unit === undefined ? title : `${title} (${unit})`, holds: kind === 'number' ? 'number' : kind === 'day' ? 'day' : 'text' }))
  return { name, kind: 'xlsx', table: { columns, rows: lines.map((line) => rows[line]!.map((cell) => cell ?? '')) } }
}
