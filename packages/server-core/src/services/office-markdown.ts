/**
 * An Office file attached to a chat, as the Markdown the agent reads beside it (Claude cannot read the file itself). The same is done with an email, rich text, a file of
 * LibreOffice and a drawing: the agent got their bytes, in which it read nothing, or the attached files of a mail as endless letters (#2305).
 *
 * Read here and not by markitdown-js: it leaves out an empty cell and moves the values after it one column to the left,
 * refuses a workbook in which one sheet is empty, writes a Word table as a list of its cells, and calls a slide by the
 * number of its file, which is not its place once slides were moved. The agent then answers with the wrong amount or
 * the wrong slide and nothing says so. The readers of `@nexgile/file-readers` also say what was struck, changed, hidden or remarked, and where the arrows of a drawing go.
 */
import { readFile } from 'fs/promises'
import { extname } from 'path'
import * as XLSX from 'xlsx'
import { xlsxToMarkdown } from '@nexgile/shared/artifact-types/sheet'
import type { MessageContentType } from '@nexgile/file-readers/file-types'
import type { AttachedFile, AttachmentRules } from '@nexgile/file-readers/message-parts'
import { UNREAD_PICTURES } from '@nexgile/file-readers/pictures'
import { withoutUnseen } from '@nexgile/file-readers/unseen-words'
import { ZipParts } from '@nexgile/file-readers/zip-parts'

/** Why a file has no text for the agent, in words for the person who attached it (they stand after "was not sent:"). */
export class OfficeTextError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'OfficeTextError'
  }
}

/** The older formats nothing here reads, and what to save such a file as. */
const OLDER: Record<string, { app: string; saveAs: string }> = {
  '.doc': { app: 'Word', saveAs: '.docx' },
  '.ppt': { app: 'PowerPoint', saveAs: '.pptx' },
}

type Read = (bytes: Uint8Array) => string | Promise<string>
const word: Read = async (bytes) => {
  const text = new (await import('@nexgile/file-readers/whole')).WholeText()
  for await (const part of (await import('@nexgile/file-readers/docx')).openDocx(bytes, Infinity).parts(1)) if (part) text.add(part)
  return text.markdown
}
const deck: Read = async bytes => (await import('@nexgile/file-readers/pptx')).convertPptx(bytes).markdown
const sheet: Read = async (bytes) => {
  const { readWorkbook } = await import('@nexgile/file-readers/xlsx-sheets')
  const remarks = readWorkbook(bytes).sheets.flatMap(({ name, remarks }) => remarks.map(({ row, column, text, replies, resolved }) =>
    `- ${name}!${XLSX.utils.encode_cell({ r: row - 1, c: column })}: ${[text, ...replies.map(reply => `[Reply: ${reply}]`), ...(resolved ? ['(resolved)'] : [])].join(' ')}`))
  return [xlsxToMarkdown(bytes), ...(remarks.length > 0 ? [`## Notes on cells\n\n${remarks.join('\n')}`] : [])].join('\n\n')
}
/** The old binary format, the packed one and that of LibreOffice: the same workbook in the format of today. */
const otherSheet: Read = bytes => sheet(new Uint8Array(XLSX.write(XLSX.read(bytes, { cellNF: true }), { type: 'array', bookType: 'xlsx' }) as ArrayBuffer))
const openDocument: Read = async (bytes) => {
  const page = (await import('@nexgile/file-readers/open-document')).pageOfOpenDocument(bytes)
  if (page === null) throw new Error('no text of this kind')
  return pageToMarkdown(page)
}
const richText: Read = async (bytes) => {
  const { isRich } = await import('@nexgile/file-readers/rich-text')
  if (!isRich(bytes)) throw new Error('no rich text')
  return pageToMarkdown((await import('@nexgile/file-readers/rich-text-words')).wordsOfRich(bytes).html)
}
const email = (type: MessageContentType): Read => async bytes =>
  // with the addresses: whoever gives an email to an agent may want it to write back
  (await (await import('@nexgile/file-readers/message')).convertMessage(bytes, type, await attachedToMail())).whole
const visio: Read = async bytes => (await import('@nexgile/file-readers/vsdx')).convertVsdx(bytes).markdown
const drawio: Read = async bytes => (await import('@nexgile/file-readers/drawio')).convertDrawio(new TextDecoder().decode(bytes)).markdown

/** Files of Office, with their templates and those with macros. One that cannot be read is not sent, and the person is told why. */
const OFFICE: Record<string, Read> = {
  '.docx': word, '.docm': word, '.dotx': word, '.dotm': word,
  '.xlsx': sheet, '.xlsm': sheet, '.xltx': sheet, '.xltm': sheet, '.xls': otherSheet, '.xlt': otherSheet, '.xlsb': otherSheet,
  '.pptx': deck, '.pptm': deck, '.potx': deck, '.potm': deck, '.ppsx': deck, '.ppsm': deck,
}
/** Others whose text is read here too. The agent gets one that cannot be read as it gets any file. */
const ALSO: Record<string, Read> = {
  '.ods': otherSheet, '.ots': otherSheet,
  '.odt': openDocument, '.ott': openDocument, '.odp': openDocument, '.otp': openDocument, '.odg': openDocument, '.otg': openDocument,
  '.rtf': richText,
  '.eml': email('message/rfc822'), '.msg': email('application/vnd.ms-outlook'),
  '.vsdx': visio, '.drawio': drawio,
}

const endingOf = (name: string): string => extname(name).toLowerCase()
const isOffice = (name: string): boolean => endingOf(name) in OFFICE || endingOf(name) in OLDER
/** Whether `textOfFile` has something to say of a file with this name. */
export const isReadHere = (name: string): boolean => isOffice(name) || endingOf(name) in ALSO

/** The text of a file for the agent. Null: it is none of Office's, and cannot be read here. Throws `OfficeTextError` for one of Office's, and for one with a password. */
export async function textOfFile(filePath: string): Promise<string | null> {
  try {
    return await officeToMarkdown(filePath)
  } catch (error) {
    if (isOffice(filePath) || (error instanceof OfficeTextError && [LOCKED, RIGHTS].includes(error.message))) throw error
    return null
  }
}

const LOCKED = 'it is protected with a password'
const RIGHTS = "it is protected by your company's rights management"

/** The text of an Office file, or of another of `ALSO`. Throws `OfficeTextError` when it cannot be read. */
export async function officeToMarkdown(filePath: string): Promise<string> {
  const ext = endingOf(filePath)
  const older = OLDER[ext]
  if (older) throw new OfficeTextError(`${older.app}'s older format (${ext}) cannot be read, save it as ${older.saveAs} and attach it again`)
  const bytes = await readFile(filePath)
  const text = await converted(ext, bytes).catch((error: unknown) => {
    const reason = error instanceof Error ? `${error.name} ${error.message}` : String(error)
    throw new OfficeTextError(/rights_protected/.test(reason) ? RIGHTS : /password|encrypt/i.test(reason) ? LOCKED : 'it is damaged, or not the kind of file its name says')
  })
  // some programs write "ü" as "u" and its two dots, and whoever looks for the word does not find it
  return forTheAgent(text.normalize('NFC')).trim() || withoutText(bytes)
}

async function converted(ext: string, bytes: Buffer): Promise<string> {
  // also a workbook that is only protected against changes, which Excel opens without asking
  const opened = ext in OFFICE ? (await import('@nexgile/file-readers/office-lock')).openOffice(bytes, null) : bytes
  return (OFFICE[ext] ?? ALSO[ext] ?? deck)(opened)
}

/** Words that nobody sees who opens the file, such as white ones on white, may be meant for an agent alone: it gets to know that there are some. Nobody looks at a picture here. */
function forTheAgent(text: string): string {
  const { text: seen, places } = withoutUnseen(text)
  const shown = seen.replace(UNREAD_PICTURES, words => words.replace(': not read', ''))
  return places > 0 ? `${shown.trimEnd()}\n\n(Left out here: words in ${places} ${places === 1 ? 'place' : 'places'} that a person who opens the file does not see.)` : shown
}

/** An empty template, or a letter that is a picture: nothing is wrong with it, and the agent is told what there is instead. */
function withoutText(bytes: Buffer): string {
  let pictures: string[] = []
  try {
    pictures = new ZipParts(bytes).names.filter(name => /(?:^|\/)(?:media|Pictures)\/[^/]+$/.test(name))
  } catch { /* one that is no zip archive */ }
  return ['There is no text in this file.', ...(pictures.length > 0 ? [`It holds pictures (the file is a zip archive): ${pictures.slice(0, 50).join(', ')}`] : [])].join(' ')
}

const pageToMarkdown = async (html: string): Promise<string> => (await import('@nexgile/file-readers/html')).convertHtml(html).markdown

/** So many files of one email lie beside it. */
const MAIL_FILES_MAX = 50
/** Also the pictures in its text, which then says their names where they stand. */
const attachedToMail = async (): Promise<AttachmentRules> => ({ typeOf: () => 'file', max: MAIL_FILES_MAX, picturesShown: (await import('@nexgile/file-readers/message-pictures')).picturesShown })

/** What somebody attached to an email, and the pictures in it; none of another file. */
export async function filesInMail(filePath: string): Promise<AttachedFile[]> {
  const type = { '.eml': 'message/rfc822', '.msg': 'application/vnd.ms-outlook' }[endingOf(filePath)] as MessageContentType | undefined
  return type ? (await import('@nexgile/file-readers/message-parts')).attachedFiles(await readFile(filePath), type, await attachedToMail()) : []
}
