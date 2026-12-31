/**
 * The files that people give in a test (#1691): what a test writes where a field of the format `file` has the number of a file in a real case.
 * That is in the filled form of a question, and in the input of an agent that is tested alone. A package holds only texts, so a test says the
 * name of the file and its text, and nobody has to make a PDF for it.
 *
 * `value` and `input` are free in the file of a test. The check of a package knows from the form and from the input of what is tested which
 * fields take a file, and holds what stands there against this.
 */
import { z } from 'zod'
import type { DataSchema } from './data.ts'
import { PACKAGE_LIMITS } from './limits.ts'
import type { ProblemPath } from './problems.ts'
import { text } from './text.ts'
import type { Json } from './values.ts'

/** What a browser says about a file with this ending. Of the first two groups, an agent can read the text. */
const READABLE: Readonly<Record<string, string>> = {
  pdf: 'application/pdf',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', docm: 'application/vnd.ms-word.document.macroenabled.12', dotx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.template',
  html: 'text/html', htm: 'text/html', md: 'text/markdown', markdown: 'text/markdown', csv: 'text/csv', tsv: 'text/tab-separated-values', txt: 'text/plain', text: 'text/plain', log: 'text/plain',
  json: 'application/json', jsonl: 'application/jsonl', xml: 'application/xml', yaml: 'application/yaml', yml: 'application/yaml',
}
/** A program recognises the text in them. */
const PICTURES: Readonly<Record<string, string>> = {
  jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp', heic: 'image/heic', tif: 'image/tiff', tiff: 'image/tiff', bmp: 'image/bmp',
}
/** Files of an office, emails and archives. An area that takes files (`features: [files]`) reads them as well. */
const OFFICE: Readonly<Record<string, string>> = {
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  doc: 'application/msword', xls: 'application/vnd.ms-excel', ppt: 'application/vnd.ms-powerpoint', rtf: 'application/rtf', odt: 'application/vnd.oasis.opendocument.text', ods: 'application/vnd.oasis.opendocument.spreadsheet',
  odp: 'application/vnd.oasis.opendocument.presentation', eml: 'message/rfc822', msg: 'application/vnd.ms-outlook', zip: 'application/zip',
}
const OTHERS: Readonly<Record<string, string>> = { svg: 'image/svg+xml', mp3: 'audio/mpeg', mp4: 'video/mp4', mov: 'video/quicktime' }
/** The endings of the files whose text an agent can read. The Runtime has a reader for each. */
export const READABLE_ENDINGS: readonly string[] = Object.keys(READABLE)
/** And those of pictures, whose text it recognises. */
export const PICTURE_ENDINGS: readonly string[] = Object.keys(PICTURES)
/** And those of an office, of emails and of archives. */
export const OFFICE_ENDINGS: readonly string[] = Object.keys(OFFICE)

const endingOf = (name: string): string => /\.([a-z0-9]+)$/i.exec(name.trim())?.[1]?.toLowerCase() ?? ''
const canBeRead = (name: string): boolean => [READABLE, PICTURES, OFFICE].some((group) => Object.hasOwn(group, endingOf(name)))
/** What a browser says about a file with this name. */
export function mediaTypeOf(name: string): string {
  const ending = endingOf(name)
  return [READABLE, PICTURES, OFFICE, OTHERS].find((group) => Object.hasOwn(group, ending))?.[ending] ?? 'application/octet-stream'
}

const FORM = 'Write the file itself: { name: letter.pdf, text: "What stands in it." }, or without "text" for one that nobody can read.'

/** Of an archive in a test: a small one shows what an agent does as well as a large one. */
const MOST_IN_ARCHIVE = 100

export const TestFileSchema = z
  .strictObject(
    {
      name: text({ max: PACKAGE_LIMITS.title, lines: 'one' }).describe('Its name. The ending says what kind of file it is: "letter.pdf", "damage.jpg".'),
      text: text({ max: PACKAGE_LIMITS.documentText }).describe('Its text, as an agent reads it. Of a photo or a scan it is what a program recognises. Without this field nobody can read anything in it.').optional(),
      files: z
        .array(z.strictObject({
          name: text({ max: PACKAGE_LIMITS.title, lines: 'one' }).describe('Its name in the archive, with the folders in which it lies: "prices/north.csv".'),
          text: text({ max: PACKAGE_LIMITS.documentText }).describe('What stands in it. These signs are its bytes. Without this field the file is empty.').optional(),
        }))
        .min(1)
        .max(MOST_IN_ARCHIVE)
        .describe('In place of a text, for an archive (`.zip`): the files that lie in it. An agent with a workbench unpacks it there.')
        .optional(),
    },
    { error: (issue) => (issue.code === 'invalid_type' && issue.input !== undefined ? `Here a person gives a file. ${FORM}` : undefined) },
  )
  .superRefine((file, ctx) => {
    if (file.files !== undefined) {
      if (endingOf(file.name) !== 'zip') ctx.addIssue({ code: 'custom', path: ['files'], message: 'Only an archive holds other files. Give it a name that ends in ".zip", or take "files" out.' })
      else if (file.text !== undefined) ctx.addIssue({ code: 'custom', path: ['text'], message: 'An archive has either files or a text. Take one of them out.' })
      const names = new Set<string>()
      for (const [nth, { name }] of file.files.entries()) {
        const parts = name.split('/')
        if (name.includes('\\') || parts.some((part) => part === '' || part === '.' || part === '..')) ctx.addIssue({ code: 'custom', path: ['files', nth, 'name'], message: 'Write the name as it lies in the archive: "prices/north.csv", without "..", and without a slash at its beginning or end.' })
        else if (names.has(name)) ctx.addIssue({ code: 'custom', path: ['files', nth, 'name'], message: 'Another file of the archive has this name.' })
        names.add(name)
      }
      return
    }
    if (file.text !== undefined && !canBeRead(file.name)) ctx.addIssue({ code: 'custom', message: `Nobody can read the text of such a file, so take "text" out, or give the name of one that can be read: ${['pdf', 'docx', 'xlsx', 'txt', 'jpg'].map((ending) => `"letter.${ending}"`).join(', ')}.`, path: ['text'] })
  })
export type TestFile = z.infer<typeof TestFileSchema>

/** The value with something else in each place where this shape has a file. A place where nothing stands is none. */
export function withFilesAs(shape: DataSchema, value: Json, change: (file: Json, path: ProblemPath) => Json, path: ProblemPath = []): Json {
  if (value === undefined || value === null) return value
  if (shape.type === 'string') return shape.format === 'file' ? change(value, path) : value
  if (shape.type === 'array') return Array.isArray(value) ? value.map((one, index) => withFilesAs(shape.items, one, change, [...path, index])) : value
  if (shape.type !== 'object' || typeof value !== 'object' || Array.isArray(value)) return value
  return Object.fromEntries(Object.entries(value).map(([name, one]) => [name, Object.hasOwn(shape.properties, name) ? withFilesAs(shape.properties[name]!, one, change, [...path, name]) : one]))
}

/** Settled cases and the fields of a try have only the text of a file. For a test, the text in the field `letter` is that of a "letter.txt". */
export const withTextsAsFiles = (shape: DataSchema, value: Json): Json =>
  withFilesAs(shape, value, (file, path) => (typeof file === 'string' ? { name: `${path.findLast((part) => typeof part === 'string') ?? 'file'}.txt`, text: file } : file))
