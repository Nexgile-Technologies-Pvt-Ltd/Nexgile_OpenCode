/** Files that a program writes from data: templates of Word, Excel, PowerPoint, HTML and XML, documents and pages from Markdown, and JSON. docs/agents/written-files.md */
import { markOffice } from '../ai-mark/index.ts'
import type { ExprType } from '../expr/index.ts'
import type { Json } from '../schema/values.ts'
import type { TakenOut } from '../html/index.ts'
import { isOfficeKind, type OfficeKind, type TemplateKind } from '../schema/written-files.ts'
import { fillHtml, readHtmlTemplate } from './html-file.ts'
import { writeHtmlRows, writeHtmlText } from './html-page.ts'
import { fillXml, readXmlTemplate } from './xml-file.ts'
import { LOOK_KINDS, type LookKind, lookProblems as problemsOfLook } from './look.ts'
import { type Along, lookAlong } from './along.ts'
import { type Level, NotWritten, type Writing } from './data.ts'
import { fillExcel, readExcel } from './excel.ts'
import { fillFileWords, readFileWords } from './file-words.ts'
import { Room } from './fill.ts'
import { lookForDangers, lookForLostPlaces, type OfficeFile } from './office-file.ts'
import { type Piece, type Place, placesOf, Problems, type TemplateProblem } from './pieces.ts'
import { fillPowerPoint, readPowerPoint } from './powerpoint.ts'
import { openOffice } from './tidy.ts'
import { fillWord, readWord } from './word.ts'
import { type Starter, writeStarter } from './starter.ts'
import { type RowsToWrite, writeCsv, writePlain, writeSheet, writeSlides, writeWordText } from './write.ts'

export { type Content, readContent } from './content.ts'
export { checkPlaces, freeNames, htmlRules, type PlaceFinding, unusedNames, withTexts, type Writing } from './data.ts'
export type { RowsToWrite } from './write.ts'
export { textOfBlocks } from './block-list.ts'
export type { HtmlRules } from './data.ts'
export { lossesOf } from './html-file.ts'
export { type JsonHow, type Misfit, writeJson, type WrittenJson } from './json-file.ts'
export type { OutKind, TakenOut } from '../html/index.ts'
export { asPlainMarkdown, blocksOf, plainLines, type Block, type Words } from './markdown.ts'
export type { Place, TemplateProblem } from './pieces.ts'
export { type Counted, countsIn } from './counts.ts'
export { emptyWorkbook, workbookFrom } from './workbook.ts'
export { TEMPLATE_KINDS, type TemplateKind } from '../schema/written-files.ts'

/** `out`: what was taken out of a page of HTML, of its template and of the values. `needs`: the pictures that a page wants and that nobody has given (`Writing.pictures`). */
export type Written = { ok: true; bytes: Uint8Array; out?: TakenOut[] } | { ok: false; message: string; needs?: string[] }

/** A template that was read once and can be filled as often as somebody wants. */
export interface Template {
  kind: TemplateKind
  places: Place[]
  /** With one of them, no file is written. */
  problems: TemplateProblem[]
  /** What goes into each file with the template, although probably nobody means it to: changes that nobody has accepted, a hidden sheet. */
  along(): Along[]
  /** `type`: of the data, so that an amount is written as an amount and a day as a day. The same data give the same bytes. */
  fill(data: Json, type: ExprType, writing: Writing): Written
}

const sayProblem = (problem: TemplateProblem): string => `The template has a mistake${problem.where === '' ? '' : ` in “${problem.where}”`}: ${problem.message}`

/** `name`: what the file is called, for a page without a title of its own. */
export const readTemplate = (kind: TemplateKind, bytes: Uint8Array, name = ''): Template => (isOfficeKind(kind) ? readOffice(kind, bytes) : readText(kind, bytes, name))

const letters = new TextDecoder('utf-8', { fatal: true })
/** A template that somebody writes in an editor. */
function readText(kind: Exclude<TemplateKind, OfficeKind>, bytes: Uint8Array, name: string): Template {
  const problems = new Problems()
  let text: string
  try {
    text = letters.decode(bytes)
  } catch {
    problems.add('', 'The letters of this file are no UTF-8. Save it with the encoding UTF-8.')
    return { kind, places: [], problems: problems.all, along: () => [], fill: () => ({ ok: false, message: sayProblem(problems.all[0]!) }) }
  }
  const html = kind === 'html' ? readHtmlTemplate(text, {}, problems) : null
  const xml = kind === 'xml' ? readXmlTemplate(text, problems) : null
  return {
    kind, places: html ? placesOf([...html.title, ...html.pieces]) : placesOf(xml!.pieces), problems: problems.all, along: () => [],
    fill(data, type, writing) {
      const levels: Level[] = [{ value: data, type, index: null }]
      // the scripts of a template have no places, and the package says whether they stay
      const found = writing.html ? new Problems() : problems
      const own = html && writing.html ? readHtmlTemplate(text, writing.html, found) : html
      const [problem] = [...problems.all, ...found.all]
      if (problem) return { ok: false, message: sayProblem(problem) }
      if (own) return fillHtml(own, levels, writing, new Room(), name)
      try {
        return { ok: true, bytes: fillXml(xml!, levels, writing, new Room()) }
      } catch (error) {
        if (error instanceof NotWritten) return { ok: false, message: error.message }
        throw error
      }
    },
  }
}

function readOffice(kind: OfficeKind, bytes: Uint8Array): Template {
  const problems = new Problems()
  const file = openOffice(bytes)
  if (!file) {
    problems.add('', 'This is no file of Word, Excel or PowerPoint, or it is locked with a password. Open it in the program that wrote it, and save it again.')
    return { kind, places: [], problems: problems.all, along: () => [], fill: () => ({ ok: false, message: problems.all[0]!.message }) }
  }
  lookForDangers(file, problems)
  const read = readers[kind](file, problems)
  if (!read) problems.add('', `This is no file of ${{ docx: 'Word (.docx)', xlsx: 'Excel (.xlsx)', pptx: 'PowerPoint (.pptx)' }[kind]}, as its name says.`)
  const words = readFileWords(file, problems)
  const names = new Set([...(read?.names ?? []), ...words.map(({ name }) => name)])
  if (read) lookForLostPlaces(file, (name) => names.has(name), problems)
  return {
    kind, places: read ? placesOf([...read.pieces, ...words.flatMap(({ pieces }) => pieces)]) : [], problems: problems.all, along: () => (read ? lookAlong(kind, file, read.names) : []),
    fill(data, type, writing) {
      const [problem] = problems.all
      if (problem || !read) return { ok: false, message: problem ? sayProblem(problem) : 'The template cannot be read.' }
      const copy = file.copy()
      try {
        const [levels, room] = [[{ value: data, type, index: null }], new Room()]
        read.fill(copy, levels, writing, room)
        fillFileWords(copy, words, levels, writing, room)
      } catch (error) {
        if (error instanceof NotWritten) return { ok: false, message: error.message }
        throw error
      }
      markOffice(copy, writing.mark)
      return { ok: true, bytes: copy.bytes() }
    },
  }
}

interface Reader {
  pieces: Array<Piece<unknown>>
  /** The parts of the file whose places are filled. */
  names: string[]
  fill(file: OfficeFile, levels: readonly Level[], writing: Writing, room: Room): void
}
const readers: Record<OfficeKind, (file: OfficeFile, problems: Problems) => Reader | null> = {
  docx(file, problems) {
    const template = readWord(file, problems)
    const parts = template && [...template.parts, ...template.charts]
    return parts && { pieces: parts.flatMap(({ pieces }) => pieces), names: parts.map(({ name }) => name), fill: (copy, ...how) => fillWord(copy, template, ...how) }
  },
  xlsx(file, problems) {
    const read = readExcel(file, problems)
    return read && { pieces: read.pieces, names: read.names, fill: (copy, ...how) => fillExcel(copy, read.template, ...how) }
  },
  pptx(file, problems) {
    const template = readPowerPoint(file, problems)
    return template && { pieces: template.parts.flatMap(({ pieces }) => pieces), names: template.parts.map(({ name }) => name), fill: (copy, ...how) => fillPowerPoint(copy, template, ...how) }
  },
}

/** Why a file cannot be the letter head or the slides of a company. */
export const lookProblems = (kind: LookKind, bytes: Uint8Array): string[] => problemsOfLook(kind, bytes, readTemplate)
export { LOOK_KINDS, type LookKind }

export interface TextHow {
  /** The letter head or the slides of a company, without a problem of `lookProblems`. */
  look?: Uint8Array
  /** What the file is called: the title of a page. */
  name?: string
  /** Whoever wrote the package wrote the text, so in a page its links are links and its pictures are pictures. */
  isOurs?: boolean
}
export function writeText(as: 'docx' | 'pptx' | 'md' | 'txt' | 'html', markdown: string, writing: Writing, { look, name = '', isOurs = false }: TextHow = {}): Written {
  if (as === 'html') return writeHtmlText(markdown, name, writing, isOurs)
  if (as === 'docx') return writeWordText(readTemplate, markdown, writing, look)
  if (as === 'pptx') return writeSlides(markdown, writing, look)
  return as === 'md' ? { ok: true, bytes: new TextEncoder().encode(markdown.endsWith('\n') ? markdown : `${markdown}\n`) } : writePlain(markdown)
}
export const writeRows = (as: 'xlsx' | 'csv' | 'html', rows: RowsToWrite, writing: Writing): Written =>
  as === 'xlsx' ? writeSheet(readTemplate, rows, writing) : as === 'csv' ? writeCsv(rows, writing) : writeHtmlRows(rows, writing)

/** A template to begin with, made of the data that is there. A person makes their own letter of it. */
export const starterTemplate = (starter: Starter): Written => writeStarter(starter, (as, markdown) => writeText(as, markdown, { timeZone: 'UTC' }))
export type { Starter }
