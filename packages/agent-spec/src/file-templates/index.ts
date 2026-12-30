/** Files that a program writes from data: templates of Word, Excel and PowerPoint, and documents from Markdown. docs/agents/written-files.md */
import type { ExprType } from '../expr/index.ts'
import type { Json } from '../schema/values.ts'
import type { TemplateKind } from '../schema/written-files.ts'
import { LOOK_KINDS, type LookKind, lookProblems as problemsOfLook } from './look.ts'
import { type Level, NotWritten, type Writing } from './data.ts'
import { fillExcel, readExcel } from './excel.ts'
import { Room } from './fill.ts'
import { lookForDangers, lookForLostPlaces, OfficeFile } from './office-file.ts'
import { type Piece, type Place, placesOf, Problems, type TemplateProblem } from './pieces.ts'
import { fillPowerPoint, readPowerPoint } from './powerpoint.ts'
import { fillWord, readWord } from './word.ts'
import { type Starter, writeStarter } from './starter.ts'
import { type RowsToWrite, writeCsv, writePlain, writeSheet, writeSlides, writeWordText } from './write.ts'

export { type Content, readContent } from './content.ts'
export { checkPlaces, freeNames, type PlaceFinding, unusedNames, withTexts, type Writing } from './data.ts'
export type { RowsToWrite } from './write.ts'
export { asPlainMarkdown, blocksOf, plainLines, type Block, type Words } from './markdown.ts'
export type { Place, TemplateProblem } from './pieces.ts'
export { type Counted, countsIn } from './counts.ts'
export { emptyWorkbook, workbookFrom } from './workbook.ts'
export { TEMPLATE_KINDS, type TemplateKind } from '../schema/written-files.ts'

export type Written = { ok: true; bytes: Uint8Array } | { ok: false; message: string }

/** A template that was read once and can be filled as often as somebody wants. */
export interface Template {
  kind: TemplateKind
  places: Place[]
  /** With one of them, no file is written. */
  problems: TemplateProblem[]
  /** `type`: of the data, so that an amount is written as an amount and a day as a day. The same data give the same bytes. */
  fill(data: Json, type: ExprType, writing: Writing): Written
}

export function readTemplate(kind: TemplateKind, bytes: Uint8Array): Template {
  const problems = new Problems()
  const file = OfficeFile.open(bytes)
  if (!file) {
    problems.add('', 'This is no file of Word, Excel or PowerPoint, or it is locked with a password. Open it in the program that wrote it, and save it again.')
    return { kind, places: [], problems: problems.all, fill: () => ({ ok: false, message: problems.all[0]!.message }) }
  }
  lookForDangers(file, problems)
  const read = readers[kind](file, problems)
  if (!read) problems.add('', `This is no file of ${{ docx: 'Word (.docx)', xlsx: 'Excel (.xlsx)', pptx: 'PowerPoint (.pptx)' }[kind]}, as its name says.`)
  return {
    kind, places: read ? placesOf(read.pieces) : [], problems: problems.all,
    fill(data, type, writing) {
      const [problem] = problems.all
      if (problem || !read) return { ok: false, message: problem ? `The template has a mistake${problem.where === '' ? '' : ` in “${problem.where}”`}: ${problem.message}` : 'The template cannot be read.' }
      const copy = file.copy()
      try {
        read.fill(copy, [{ value: data, type, index: null }], writing, new Room())
      } catch (error) {
        if (error instanceof NotWritten) return { ok: false, message: error.message }
        throw error
      }
      return { ok: true, bytes: copy.bytes() }
    },
  }
}

interface Reader {
  pieces: Array<Piece<unknown>>
  fill(file: OfficeFile, levels: readonly Level[], writing: Writing, room: Room): void
}
const readers: Record<TemplateKind, (file: OfficeFile, problems: Problems) => Reader | null> = {
  docx(file, problems) {
    const template = readWord(file, problems)
    if (!template) return null
    const names = new Set(template.parts.map(({ name }) => name))
    lookForLostPlaces(file, (name) => names.has(name), problems)
    return { pieces: template.parts.flatMap(({ pieces }) => pieces), fill: (copy, ...how) => fillWord(copy, template, ...how) }
  },
  xlsx(file, problems) {
    const read = readExcel(file, problems)
    if (!read) return null
    const names = new Set(read.template.sheets.map(({ part }) => part))
    lookForLostPlaces(file, (name) => names.has(name) || /sharedStrings/i.test(name), problems)
    return { pieces: read.pieces, fill: (copy, ...how) => fillExcel(copy, read.template, ...how) }
  },
  pptx(file, problems) {
    const template = readPowerPoint(file, problems)
    if (!template) return null
    const names = new Set(template.parts.map(({ name }) => name))
    lookForLostPlaces(file, (name) => names.has(name), problems)
    return { pieces: template.parts.flatMap(({ pieces }) => pieces), fill: (copy, ...how) => fillPowerPoint(copy, template, ...how) }
  },
}

/** Why a file cannot be the letter head or the slides of a company. */
export const lookProblems = (kind: LookKind, bytes: Uint8Array): string[] => problemsOfLook(kind, bytes, readTemplate)
export { LOOK_KINDS, type LookKind }

/** `look`: the letter head or the slides of a company, without a problem of `lookProblems`. */
export function writeText(as: 'docx' | 'pptx' | 'md' | 'txt', markdown: string, writing: Writing, look?: Uint8Array): Written {
  if (as === 'docx') return writeWordText(readTemplate, markdown, writing, look)
  if (as === 'pptx') return writeSlides(markdown, look)
  return as === 'md' ? { ok: true, bytes: new TextEncoder().encode(markdown.endsWith('\n') ? markdown : `${markdown}\n`) } : writePlain(markdown)
}
export const writeRows = (as: 'xlsx' | 'csv', rows: RowsToWrite, writing: Writing): Written => (as === 'xlsx' ? writeSheet(readTemplate, rows, writing) : writeCsv(rows, writing))

/** A template to begin with, made of the data that is there. A person makes their own letter of it. */
export const starterTemplate = (starter: Starter): Written => writeStarter(starter, (as, markdown) => writeText(as, markdown, { timeZone: 'UTC' }))
export type { Starter }
