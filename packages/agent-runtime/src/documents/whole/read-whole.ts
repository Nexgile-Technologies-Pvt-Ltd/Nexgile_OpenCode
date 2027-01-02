/**
 * Any file as an agent reads it (FIL-3): with the readers that Specs has too (`@nexgile/file-readers`), so that a file has the same text in
 * both, and with what was not read said in words. A PDF is read by PDFium, page by page, because the pages that are pictures are read by a
 * program for them (FIL-2). This runs only in the process of `child.ts`.
 */
import { convertText, type Converted, cut, type Cutting, type ReadFile, unreadable } from '@nexgile/agent-spec/documents'
import { invitationIn, invitationInWords } from '@nexgile/agent-spec/invitations'
import { type FileBytes, wholeOf } from '@nexgile/file-readers/bytes'
import { isMessageType, isOldOfficeType, OFFICE_COMMAND, type ReadableContentType } from '@nexgile/file-readers/file-types'
import { FileLocked } from '@nexgile/file-readers/locked'
import type { Holds } from '@nexgile/file-readers/notes'
import { timesOf } from '@nexgile/file-readers/office-package'
import type { OpenFile } from '@nexgile/file-readers/parts'
import { openFile, readableFile } from '@nexgile/file-readers/read-file'
import { withoutUnseen } from '@nexgile/file-readers/unseen-words'
import { WholeText } from '@nexgile/file-readers/whole'
import { chartsWithoutNumbers } from '@nexgile/file-readers/office-charts'
import { ZipParts } from '@nexgile/file-readers/zip-parts'
import type { BesidePages } from '../../contracts/index.ts'
import { countPdf } from '../pdf.ts'
import { besideOf } from './beside.ts'
import { ON_AN_EMAIL } from './open-inside.ts'
import { type OwnDays, ownDays, timeIn, timeOfMail } from './own-days.ts'
import type { Paper } from './papers.ts'
import { hasSigns, plainText } from './plain-text.ts'
import { type Noticed, sentenceOf } from './said.ts'

/** As much as the parts of a text can hold. */
const MOST_CHARACTERS = 6_000_000
/** The process has a minute, and says what it has read before that ends. */
const MOST_PDF_MS = 45_000

/** What a list and the record say about a file. It holds numbers, and no word of the file. */
export interface AboutFile {
  holds: Holds & { pages?: number; /** Papers, one behind the other, in the scan of a pile. */ documents?: number }
  noticed: Array<Pick<Noticed, 'code' | 'count'>>
}
export type WholeFile = ReadFile & {
  about: AboutFile
  /** What goes along in it and stands on none of its pages. Left out: nobody knows, such as of a file that did not open. */
  beside?: BesidePages[]
  /** When it says itself that it was made and changed. */
  days?: OwnDays
  /** Of an archive, and of an email or a PDF with files: how many of the parts belong to which file, in their order. The email or the PDF itself has no name. */
  files?: Array<{ name: string; parts: number }>
  /** Those of which somebody can see the pages, in an archive, or on an email or a PDF with files. The PDF itself is one of them. */
  papers?: Paper[]
}

export const NOTHING_ABOUT: AboutFile = { holds: {}, noticed: [] }
const not = (why: Parameters<typeof unreadable>[0]): WholeFile => ({ ...unreadable(why), about: NOTHING_ABOUT })

export async function readWhole(file: FileBytes, type: ReadableContentType, cutting?: Cutting): Promise<WholeFile> {
  if (type === 'application/pdf') {
    const { read, pages, pictures, noticed: onTop, files, days } = await countPdf(file, { mostMs: MOST_PDF_MS })
    const noticed: Noticed[] = pictures.length > 0 ? [...onTop, { code: 'pictures', count: pictures.length, places: [...new Set(pictures)].map((page) => `page ${page}`) }] : onTop
    return { ...told(read, noticed, { ...(pages > 0 && { pages }), ...(files.length > 0 && { files: files.length }) }, cutting, besideOf(type, noticed, {})), ...withDays(days) }
  }
  let opened: OpenFile
  let modern: Awaited<ReturnType<typeof readableFile>>
  try {
    modern = await readableFile(file, type)
    opened = await openFile(modern.bytes, modern.contentType, { attachments: ON_AN_EMAIL, maxChars: MOST_CHARACTERS, isMine: true })
  } catch (error) {
    if (error instanceof FileLocked) return not('password')
    // without LibreOffice nothing here opens such a file, and nobody knows whether it is damaged
    if (isOldOfficeType(type) && Bun.which(OFFICE_COMMAND, { PATH: process.env.PATH ?? '' }) === null) return not(type === 'application/msword' ? 'old_word' : 'old_office')
    return not('damaged')
  }
  const whole = new WholeText()
  const holds: Holds = {}
  const seenAnyway: string[] = []
  for await (const part of opened.parts(1)) {
    // a part of a Word file that cannot be read: a contract with a chapter missing is no contract
    if (part === null) return not('damaged')
    whole.add(part)
    Object.assign(holds, part.holds)
    seenAnyway.push(...(part.seenAnyway ?? []))
  }
  const { text, places } = withoutUnseen(whole.markdown)
  const charts = isOfficeType(modern.contentType) ? chartsIn(modern.bytes) : 0
  const inPage = type === 'text/html' ? picturesInPage(wholeOf(file)) : 0
  const noticed: Noticed[] = [...whole.notes, ...(charts > 0 ? [{ code: 'charts' as const, count: charts, places: [] }] : []), ...(places > 0 ? [{ code: 'unseen' as const, count: places, places: [] }] : []), ...(inPage > 0 ? [{ code: 'pictures' as const, count: inPage, places: [] }] : [])]
  return { ...told(blocksOf(text, modern.contentType), noticed, holds, cutting, besideOf(modern.contentType, noticed, holds, seenAnyway)), ...withDays(daysOf(modern, whole.markdown)) }
}

function daysOf({ bytes, contentType }: { bytes: FileBytes; contentType: string }, markdown: string): OwnDays {
  if (isOfficeType(contentType)) {
    const { made, changed } = timesOf(bytes)
    return ownDays({ made: timeIn(made), changed: timeIn(changed) })
  }
  const sent = isMessageType(contentType) ? timeOfMail(markdown) : null
  return ownDays({ made: sent, changed: sent })
}
const withDays = (days: OwnDays | undefined): { days?: OwnDays } => (days?.made === undefined && days?.changed === undefined ? {} : { days })

function blocksOf(text: string, type: string): Converted {
  if (type === 'text/plain') return ofCalendar(text, convertText(text, 'text'))
  // the text says that something is struck out by itself
  const read = convertText(text.replaceAll('~~ (removed)', '~~'), 'markdown')
  if (type === 'text/markdown' || read.kind !== 'text') return read
  const plain = hasSigns(type) ? plainText : (words: string) => words
  // the lines are those of the converted text, which nobody sees who opens the file
  return { ...read, blocks: read.blocks.map(({ line: _, ...block }) => ({ ...block, text: plain(block.text) })), ...(read.tables && { tables: read.tables.map(plain) }) }
}

/** An invitation that lies there as a file is a text for programs: what it says stands in words in front of it. A whole calendar stays as it is. */
function ofCalendar(text: string, read: Converted): Converted {
  const one = read.kind === 'text' && /^\uFEFF?\s*BEGIN:VCALENDAR/i.test(text) ? invitationIn(text) : null
  return one && read.kind === 'text' ? { ...read, blocks: [{ text: invitationInWords(one, { in: 'file' }) }, ...read.blocks] } : read
}

function told(read: Converted, noticed: readonly Noticed[], holds: AboutFile['holds'], cutting: Cutting | undefined, beside: BesidePages[]): WholeFile {
  const about = { holds, noticed: noticed.map(({ code, count }) => ({ code, count })) }
  // of one that did not open nobody knows that there is nothing
  if (read.kind !== 'text') return { ...read, about, ...(read.why !== 'password' && read.why !== 'damaged' && { beside }) }
  return { ...cut({ ...read, notes: [...noticed.map(sentenceOf), ...read.notes] }, cutting), about, beside }
}

const isOfficeType = (type: string): boolean => type.startsWith('application/vnd.openxmlformats-officedocument.')
/** Pictures whose bytes stand in a page itself, as in one that the Runtime has written (BLD-5): nobody reads what they show. */
const picturesInPage = (page: Uint8Array): number => new TextDecoder('latin1').decode(page).match(/data:image\//gi)?.length ?? 0

/** Charts of an Office file without numbers beside their look: nothing says what they show. */
const chartsIn = (bytes: FileBytes): number => chartsWithoutNumbers(bytes, new ZipParts(bytes).names)
