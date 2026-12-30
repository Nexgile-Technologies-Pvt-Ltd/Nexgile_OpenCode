/**
 * Whole workbooks (ACT-1, #2135): a new one, empty or from a template, and a copy of one.
 *
 * Graph has a call that copies a file (https://learn.microsoft.com/en-us/graph/api/driveitem-copy), but it only says that it has begun, and the end of
 * it is read at an address outside of Graph. So a copy is read and put as a new file, which is there completely or not at all.
 */
import { emptyWorkbook, workbookFrom } from '@nexgile/agent-spec/file-templates'
import { BadInput } from '../../calls/fill.ts'
import type { Json, JsonObject } from '../../json.ts'
import { isText } from '../common.ts'
import type { AppFile, AppFunction } from '../index.ts'
import { nameOfSheet } from './excel-sheets.ts'
import { type DriveItem, fetched, nameIn, placed } from './files.ts'
import { sameName, isWorkbook } from './workbook.ts'

const TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
const asFile = (name: string, bytes: Uint8Array): Pick<AppFile, 'name' | 'type' | 'size' | 'read'> => ({ name, type: TYPE, size: bytes.length, async *read() { yield bytes } })
/** The name of the new one. It is a workbook without macros, so there is one ending. */
function nameOfBook(name: Json | undefined, usual = ''): string {
  const wanted = nameIn(name, usual)
  const ending = /\.(xl\w{1,3}|ods|csv|xml|pdf)$/i.exec(wanted)?.[1]?.toLowerCase()
  if (ending !== undefined && ending !== 'xlsx') throw new BadInput(`The new one is a workbook (.xlsx), and "${wanted}" ends otherwise. Give it a name with ".xlsx", or without an ending.`)
  return ending === undefined ? nameIn(`${wanted}.xlsx`) : wanted
}
/** Its bytes, with a sentence about everything that no workbook comes from. A template (.xltx) is only for a new one. */
async function bookFrom(parts: Parameters<typeof fetched>[0], where: JsonObject, what: Json | undefined, mayBeTemplate = false): Promise<{ item: DriveItem; bytes: Uint8Array }> {
  const { item, bytes } = await fetched(parts, where, what)
  if (!(mayBeTemplate && /\.xltx$/i.test(item.name))) isWorkbook(item.name, true)
  const book = workbookFrom(bytes)
  if (book === null) throw new BadInput(`"${item.name}" is no workbook that can be copied: it has macros, is locked with a password, or is no file of Excel.`)
  return { item, bytes: book }
}
function sheetsIn(value: Json | undefined): string[] {
  const names = (Array.isArray(value) ? value : []).map(nameOfSheet)
  const twice = names.find((name, at) => names.findIndex((one) => sameName(one, name)) !== at)
  if (twice !== undefined) throw new BadInput(`Two sheets cannot have the same name, and "${twice}" is there twice.`)
  return names.length > 0 ? names : ['Sheet1']
}

const makeWorkbook: AppFunction = async (parts) => {
  const { input } = parts
  const hasTemplate = isText(input.template)
  if (hasTemplate && Array.isArray(input.sheets) && input.sheets.length > 0) throw new BadInput('A workbook from a template has the sheets of the template. Leave out "sheets", and change them afterwards.')
  if (!hasTemplate && isText(input.fromLibrary)) throw new BadInput('"fromLibrary" says where the template lies. Name the "template" too.')
  const name = nameOfBook(input.name)
  const sheets = sheetsIn(input.sheets)
  return placed(parts, name, async () => asFile(name, hasTemplate ? (await bookFrom(parts, { library: input.fromLibrary ?? null }, input.template, true)).bytes : emptyWorkbook(sheets)))
}

const copyWorkbook: AppFunction = async (parts) => {
  const { input, known } = parts
  // when the try before has begun, the copy may be there, and the original may be gone
  const source = known === null ? await bookFrom(parts, input, input.file) : null
  const name = source === null ? String(known!.name) : nameOfBook(input.name, source.item.name)
  // without a folder it lies beside the original, and in another library at the top
  const folder = isText(input.folder) ? input.folder : isText(input.toLibrary) ? null : (source?.item.parentReference?.id ?? null)
  const target: JsonObject = { library: isText(input.toLibrary) ? input.toLibrary : (input.library ?? null), folder, sameName: input.sameName ?? null }
  return placed({ ...parts, input: target }, name, async () => asFile(name, (source ?? (await bookFrom(parts, input, input.file))).bytes))
}

export const RUN: Readonly<Record<string, AppFunction>> = { 'make-workbook': makeWorkbook, 'copy-workbook': copyWorkbook }
