/**
 * A file read part by part (DRD-12): what the converter says of one part, and the whole file put together from its parts.
 * A part of a PDF is a page. A long Word file is cut at its top headings and a long text at its headings or lines, each
 * part about `PART_CHARS` of it; every other file, and a short one, is one part.
 *
 * The parts' texts follow each other as they are, so a part holds the empty lines before or after it. A part that could
 * not be read is there without text, with the reason (`left`), so that the file can name what is missing.
 */
import { KNOWLEDGE_READING_PLACES_MAX, type KnowledgeReadingNote, type KnowledgeReadingNoteCode } from '@nexgile/platform-client/schemas/specs-knowledge'
import { credentialsInText } from '@nexgile/shared/artifacts/secret-patterns'
import { PERSONAL_DATA_KINDS, PERSONAL_DATA_PLACES_MAX, type PersonalDataFinding } from '@nexgile/shared/personal-data'
import { PICTURES_MAX, pictureNote, pictureWords, withoutPicture, type Converted, type FilePicture } from './convert/pictures.ts'
import { EXTRACT_FAILURES, type ExtractFailure } from './converter-process.ts'
import type { ExtractResult } from './extractor.ts'
import { FILE_PAGES_MAX, type FilePages } from './file-pages.ts'
import { parseHiddenLines, shifted, type HiddenLines } from './hidden-lines.ts'
import { isPlainText, withConverted } from './personal-data/file.ts'
import { parseFindings } from './personal-data/policy.ts'
import { contentCharacters, KNOWLEDGE_CONVERTER_VERSION, parseConverterVersion, parsePictures, parseReadingReport, readingReport } from './reading-report.ts'

/** The size of a part of a long text or Word file (of its XML), where it can be cut there. */
export const PART_CHARS = 1_000_000
/** Parts of one file that are read; the ones after them are left out. */
export const FILE_PARTS_MAX = FILE_PAGES_MAX

const PDF = 'application/pdf'
const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
const OLD_WORD = 'application/msword'
/** The types that are read part by part; the others are one part whatever their size. */
const LONG_TYPES: ReadonlySet<string> = new Set([PDF, DOCX, OLD_WORD, 'text/plain', 'text/markdown'])
export const hasParts = (contentType: string): boolean => LONG_TYPES.has(contentType)
/** The types with a larger limit of their own (KNOWLEDGE_LARGE_FILE_MAX_BYTES). */
export const isLargeFileType = (contentType: string): boolean => contentType === PDF || contentType === DOCX

/** What a converter reads in one part. */
export interface ReadPart {
  markdown: string
  notes: KnowledgeReadingNote[]
  /** The pictures in this part, numbered from 1, at their places in its text. */
  pictures: FilePicture[]
  /** Letters and digits of the file's own text. */
  characters: number
  /** A page of a PDF that is a picture of text (DRD-5). */
  scanned?: boolean
  /** The text with what `markdown` leaves out, for the personal data finder only (`Converted.whole`). */
  whole?: string
}

/** A file that a converter has open: how many parts it has, and each of them from number `from` on; null for one that cannot be read. */
export interface OpenFile {
  total: number
  parts(from: number): AsyncIterable<ReadPart | null>
}

/** A part as the converter answers it. */
export interface FilePart extends Omit<ReadPart, 'whole'> {
  /** Its number, from 1. */
  part: number
  personalData: PersonalDataFinding[]
  /** Why it is not here. */
  left?: ExtractFailure
  /** The lines that were hidden in its text when it was kept (DRD-9, `keptPart`). */
  hidden?: HiddenLines[]
}

/** How many parts the file has, and what was found in its own bytes (null for a type that is looked at through its text). */
export interface PartsStart {
  total: number
  personalData: PersonalDataFinding[] | null
  converterVersion: number | null
}

export const partLeftOut = (part: number, left: ExtractFailure): FilePart => ({ part, markdown: '', notes: [], pictures: [], characters: 0, personalData: [], left })

/** A converted file, or the pieces of one, as its parts. */
export function filed(contentType: string, reads: ReadonlyArray<Partial<Converted> & { markdown: string }>): OpenFile {
  return {
    total: reads.length,
    async *parts(from) {
      for (const read of reads.slice(from - 1)) yield { notes: [], pictures: [], ...read, characters: contentCharacters(read.markdown, contentType) }
    },
  }
}

/** Part `part` of a file as the converter answers it, with the personal data that `find` sees in it. */
export function answered(part: number, read: ReadPart | null, find: (text: string) => PersonalDataFinding[]): FilePart {
  if (!read) return partLeftOut(part, 'convert_error')
  const { whole, scanned, ...rest } = read
  return { part, ...rest, personalData: find(whole ?? read.markdown), ...(scanned ? { scanned } : {}) }
}

/** Every part of an open file, and the file from them. */
export async function readWhole(file: OpenFile, contentType: string, find: (text: string) => PersonalDataFinding[] = () => []): Promise<{ total: number; whole: WholeFile }> {
  const parts: FilePart[] = []
  for await (const read of file.parts(1)) parts.push(answered(parts.length + 1, read, find))
  return { total: file.total, whole: wholeFile(parts, contentType, file.total) }
}

// ── a part from outside this process ────────────────────────────────────────

const isCount = (n: unknown): n is number => typeof n === 'number' && Number.isInteger(n) && n >= 0

/** One line of the converter's or the extract service's answer, checked; null when it is none. */
export function parsePartLine(line: string): { personalData: PersonalDataFinding[] } | PartsStart | FilePart | null {
  let value: Record<string, unknown> | null
  try {
    value = JSON.parse(line) as typeof value
  } catch {
    return null
  }
  if (typeof value !== 'object' || value === null) return null
  if (isCount(value.part) && value.part >= 1) return parseFilePart(value.part, value)
  const personalData = Array.isArray(value.personalData) ? parseFindings(value.personalData) : null
  if (isCount(value.total) && value.total >= 1) return { total: value.total, converterVersion: parseConverterVersion(value.converterVersion), personalData }
  return personalData && { personalData }
}

/** A part as it was printed or stored; the characters PostgreSQL does not store are left out of its text. */
export function parseFilePart(part: number, value: Record<string, unknown>): FilePart {
  const { left } = value
  if ((EXTRACT_FAILURES as readonly unknown[]).includes(left)) return partLeftOut(part, left as ExtractFailure)
  const written = (typeof value.markdown === 'string' ? value.markdown : '').toWellFormed()
  const { markdown, places } = withoutNulls(written, parsePictures(value.pictures, written))
  const hidden = parseHiddenLines(value.hidden)
  return {
    part,
    markdown,
    notes: parseReadingReport(value.notes),
    pictures: places,
    characters: isCount(value.characters) ? value.characters : 0,
    personalData: parseFindings(Array.isArray(value.personalData) ? value.personalData : []),
    ...(value.scanned === true ? { scanned: true } : {}),
    ...(hidden.length > 0 ? { hidden } : {}),
  }
}

/** The text without the character U+0000, which PostgreSQL does not store; what stands in it (ascending) moves with it. */
export function withoutNulls<T extends { at: number }>(text: string, places: readonly T[]): { markdown: string; places: T[] } {
  if (!text.includes('\u0000')) return { markdown: text, places: [...places] }
  let [nulls, from] = [0, 0]
  const moved = places.map((place) => {
    for (let next = text.indexOf('\u0000', from); next !== -1 && next < place.at; next = text.indexOf('\u0000', from)) {
      nulls += 1
      from = next + 1
    }
    return { ...place, at: place.at - nulls }
  })
  return { markdown: text.replaceAll('\u0000', ''), places: moved }
}

// ── the whole file ──────────────────────────────────────────────────────────

export interface WholeFile {
  markdown: string
  /** Whether it has text, and how much for its pages (DRD-1). */
  report: KnowledgeReadingNote[]
  /** What the parts say, and which are missing. */
  notes: KnowledgeReadingNote[]
  pictures: FilePicture[]
  filePages: FilePages | null
  personalData: PersonalDataFinding[]
  /** The lines of `markdown` that are hidden already. */
  hidden: HiddenLines[]
}

/**
 * The conversion of a whole file: `own` is the personal data in its own bytes, to which the text adds the kinds that the
 * file's markup does not show (a formatted number). Nobody can be shown a picture of a file that is locked.
 */
export function resultOf(whole: WholeFile, contentType: string, own: PersonalDataFinding[] | null, opts: { isLocked: boolean; converterVersion?: number | null }): ExtractResult {
  return {
    markdown: whole.markdown,
    report: [...whole.report, ...whole.notes],
    converterVersion: opts.converterVersion === undefined ? KNOWLEDGE_CONVERTER_VERSION : opts.converterVersion,
    personalData: own && isPlainText(contentType) ? own : withConverted(own, whole.personalData),
    ...(whole.pictures.length > 0 && !opts.isLocked ? { pictures: whole.pictures } : {}),
    ...(whole.filePages ? { filePages: whole.filePages } : {}),
    ...(whole.hidden.length > 0 ? { hidden: whole.hidden } : {}),
  }
}

const HEADING = /^#{1,6} (.+)$/gm

/**
 * The file from its parts, in their order. Its pictures are numbered through, and a picture that an earlier part has
 * already, such as a logo on each page, is left out of the text.
 */
export function wholeFile(parts: readonly FilePart[], contentType: string, total: number): WholeFile {
  const pictures: FilePicture[] = []
  const keys = new Set<string>()
  const notes = new Map<KnowledgeReadingNoteCode, KnowledgeReadingNote>()
  const starts: number[] = []
  const texts: string[] = []
  const hidden: HiddenLines[] = []
  let [length, lines, characters, unmarked] = [0, 0, 0, 0]
  let [end, personalData] = ['', [] as PersonalDataFinding[]]
  const add = (text: string) => {
    texts.push(text)
    length += text.length
    end = text || end
  }
  for (const part of parts) {
    starts.push(length)
    characters += part.characters
    personalData = withFindings(personalData, part.personalData, lines)
    hidden.push(...(part.hidden ?? []).map((h) => shifted(h, lines)))
    lines += part.markdown.split('\n').length - 1
    let from = 0
    for (const picture of part.pictures) {
      add(part.markdown.slice(from, picture.at))
      from = picture.at + pictureWords(picture.number).length
      const isNew = !keys.has(picture.key)
      if (isNew) keys.add(picture.key)
      if (isNew && keys.size <= PICTURES_MAX) {
        pictures.push({ ...picture, number: keys.size, at: length })
        add(pictureWords(keys.size))
      } else from = withoutPicture(end, part.markdown, from)
    }
    add(part.markdown.slice(from))
    for (const note of part.notes) {
      if (note.code === 'pictures') unmarked += Math.max(0, note.count - part.pictures.length)
      notes.set(note.code, note.code === 'pictures' ? pictureNote(keys.size + unmarked, pictures) : joined(notes.get(note.code), note))
    }
  }
  const scanned = parts.filter((p) => p.scanned).map((p) => p.part)
  const missing = leftOutNote(parts, contentType, total)
  return {
    markdown: texts.join(''),
    report: readingReport({ characters, pages: contentType === PDF ? total : undefined }),
    notes: [...(missing ? [missing] : []), ...notes.values()],
    pictures,
    filePages: contentType === PDF && parts.length <= FILE_PAGES_MAX ? { starts, scanned } : null,
    personalData,
    hidden,
  }
}

/** The findings of the parts before, and of one that starts after `lines` lines. */
function withFindings(before: PersonalDataFinding[], part: readonly PersonalDataFinding[], lines: number): PersonalDataFinding[] {
  if (part.length === 0) return before
  const all = [...before, ...part.map((f) => ({ ...f, lines: f.lines.map((line) => line + lines) }))]
  return PERSONAL_DATA_KINDS.flatMap((kind) => {
    const same = all.filter((f) => f.kind === kind)
    return same.length === 0 ? [] : [{ kind, count: same.reduce((n, f) => n + f.count, 0), columns: same.flatMap((f) => f.columns).slice(0, PERSONAL_DATA_PLACES_MAX), lines: same.flatMap((f) => f.lines).slice(0, PERSONAL_DATA_PLACES_MAX) }]
  })
}

const joined = (known: KnowledgeReadingNote | undefined, note: KnowledgeReadingNote): KnowledgeReadingNote =>
  known ? { ...known, count: known.count + note.count, places: [...known.places, ...note.places].slice(0, KNOWLEDGE_READING_PLACES_MAX) } : note

/** Which parts are missing: `page 7`, `pages 801 to 900`, `part 3 of 9, after "Payment terms"`. */
export function leftOutNote(parts: readonly FilePart[], contentType: string, total: number): KnowledgeReadingNote | null {
  const runs: Array<{ first: number; last: number; after: string }> = []
  let heading = ''
  const miss = (first: number, last: number) => {
    const before = runs.at(-1)
    if (before?.last === first - 1) before.last = last
    else runs.push({ first, last, after: heading })
  }
  let read = 0
  for (const part of parts) {
    if (part.part > read + 1) miss(read + 1, part.part - 1)
    read = part.part
    if (part.left) miss(part.part, part.part)
    // one with a secret is not named (DRD-9): cut and without its marks, the check would no longer know it
    else if (contentType !== PDF) heading = [...part.markdown.matchAll(HEADING)].map((m) => m[1]!).findLast((h) => credentialsInText(h).length === 0) ?? heading
  }
  if (read < total) miss(read + 1, total)
  if (runs.length === 0) return null
  const name = ({ first, last, after }: (typeof runs)[number]): string => {
    const [one, many] = contentType === PDF ? ['page', 'pages'] : ['part', 'parts']
    const numbers = first === last ? `${one} ${first}` : `${many} ${first} to ${last}`
    if (contentType === PDF) return numbers
    return `${numbers} of ${total}${after ? `, after "${after.replace(/[*_\\~]/g, '').slice(0, 100)}"` : ''}`
  }
  return { code: 'pages_left_out', count: runs.reduce((n, r) => n + r.last - r.first + 1, 0), places: runs.slice(0, KNOWLEDGE_READING_PLACES_MAX).map(name) }
}
