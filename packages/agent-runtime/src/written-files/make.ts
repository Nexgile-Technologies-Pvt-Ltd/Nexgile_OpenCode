/** Makes one file out of data (FIL-4). It runs in a process of its own (`child.ts`), and it is no model: the same order gives the same bytes. */
import type { AiMark } from '@nexgile/agent-spec/ai-mark'
import { startOf } from '@nexgile/agent-spec/cut'
import type { ExprType } from '@nexgile/agent-spec/expr'
import { bytesOfWords } from '@nexgile/agent-spec/files'
import {
  type Counted, countsIn, type HtmlRules, type JsonHow, type Misfit, type OutKind, readContent, readTemplate, type TakenOut, type TemplateKind, textOfBlocks, writeJson, writeRows, writeText, type Writing, type Written,
} from '@nexgile/agent-spec/file-templates'
import type { DataSchema, WrittenBlock, WrittenKind } from '@nexgile/agent-spec/schema'
import type { Json } from '../contracts/index.ts'

/** All that a step can have written without another program. A PDF is made of one of them. */
export type OwnKind = Exclude<WrittenKind, 'pdf'>

/** What a file is made of. */
export type FileSource =
  /** `words`: the template as a package holds it. */
  | { way: 'template'; kind: TemplateKind; words: string; name?: string; html?: HtmlRules }
  /** Markdown with the same places. `look`: the file of Word or PowerPoint whose look the document has. */
  | ({ way: 'content'; text: string } & OfText)
  /** The same, put together out of pieces. */
  | ({ way: 'blocks'; blocks: readonly WrittenBlock[] } & OfText)
  | { way: 'rows'; as: 'xlsx' | 'csv' | 'html'; name: string; columns?: ReadonlyArray<{ field: string; heading?: string }> }
  /** The data itself, in the shape that the package says. */
  | { way: 'value'; as: 'json' | 'jsonl'; shape: DataSchema; how?: JsonHow }

interface OfText {
  as: Extract<OwnKind, 'docx' | 'pptx' | 'md' | 'txt' | 'html'>
  look?: string
  /** What the file is called: the title of a page. */
  name?: string
  /** Whoever wrote the package wrote the text too, so in a page its links are links and its pictures are pictures. What a model writes gets neither. */
  isOurs?: boolean
  html?: HtmlRules
}

export interface FileOrder {
  source: FileSource
  data: Json
  /** What the data is, as the check of the package knows it. */
  type: ExprType
  /** How its numbers and dates are written. */
  language?: string
  timeZone: string
  /** The pictures of the case that a page has asked for (`needs`), by their numbers, each as a `data:` address. */
  pictures?: Writing['pictures']
  /** Words of a model stand in the data, and the file says so. */
  mark?: AiMark
}

/** What was taken out of a page, by its kind. */
export type OutOfPage = `${OutKind}_out`
export interface Held {
  what: Counted['what'] | OutOfPage
  count: number
}
/** What a person or a model is shown of a value that does not fit its shape. */
export interface Draft {
  misfits: Misfit[]
  /** The value as it came: the beginning of it, when it is long. */
  text: string
  isCut: boolean
}

/**
 * `bytes`: in Base64. `holds`: how much is in it, and what was taken out of it. `message`: why there is no file, for a person. `needs`: the page has these
 * pictures of the case in it, by their numbers. With them in `pictures`, the same order gives the file.
 */
export type FileMade = { ok: true; bytes: string; holds: Held[] } | { ok: false; message: string; needs?: string[]; draft?: Draft }

/** Of a value that does not fit. A person looks at it, and no program reads it. */
const MOST_OF_A_DRAFT = 1_000_000

export function makeFile({ source, data, type, language, timeZone, pictures, mark }: FileOrder): FileMade {
  const writing: Writing = { timeZone, ...(language !== undefined && { language }), ...(pictures && { pictures }), ...(mark && { mark }), ...('html' in source && source.html && { html: source.html }) }
  if (source.way === 'template') return answerOf(source.kind, data, readTemplate(source.kind, bytesOfWords(source.words), source.name).fill(data, type, writing))
  if (source.way === 'value') {
    const written = writeJson(source.as, data, source.shape, source.how)
    if (written.ok) return answerOf(source.as, data, written)
    const text = new TextDecoder().decode(written.draft)
    return { ok: false, message: written.message, draft: { misfits: written.misfits, text: startOf(text, MOST_OF_A_DRAFT), isCut: text.length > MOST_OF_A_DRAFT } }
  }
  if (source.way === 'rows') {
    const fields = fieldsOfRows(data, type)
    const wanted = source.columns ?? Object.keys(fields).map((field) => ({ field }))
    return answerOf(source.as, data, writeRows(source.as, { name: source.name, rows: data, fields: wanted.map(({ field, heading = field }: { field: string; heading?: string }) => ({ field, heading, type: fields[field] ?? UNKNOWN })) }, writing))
  }
  const written = readContent(source.way === 'blocks' ? textOfBlocks(source.blocks, type).text : source.text).fill(data, type, writing)
  if (!written.ok) return written
  const { as, look, name, isOurs } = source
  return answerOf(as, data, writeText(as, written.markdown, writing, { ...(look !== undefined && { look: bytesOfWords(look) }), ...(name !== undefined && { name }), ...(isOurs && { isOurs }) }))
}

const UNKNOWN: ExprType = { kind: 'unknown' }
const answerOf = (as: OwnKind, data: Json, written: Written): FileMade =>
  (written.ok ? { ok: true, bytes: Buffer.from(written.bytes).toString('base64'), holds: [...holdsOf(as, written.bytes, data), ...outOf(written.out ?? [])] } : written)
/** As a reader counts it: with the row of the headings, which lines of JSON do not have. */
function holdsOf(as: OwnKind, bytes: Uint8Array, data: Json): Counted[] {
  if (as === 'csv' || as === 'jsonl') return [{ what: 'rows', count: (Array.isArray(data) ? data.length : 0) + (as === 'csv' ? 1 : 0) }]
  return as === 'docx' || as === 'xlsx' || as === 'pptx' ? countsIn(as, bytes) : []
}
function outOf(taken: readonly TakenOut[]): Held[] {
  const times = new Map<OutOfPage, number>()
  for (const { what, times: more } of taken) times.set(`${what}_out`, (times.get(`${what}_out`) ?? 0) + more)
  return [...times].map(([what, count]) => ({ what, count }))
}

/** Of an entry of the list. Where no schema says what is in one, what stands in the entries. */
function fieldsOfRows(rows: Json, type: ExprType): Record<string, ExprType> {
  if (type.kind === 'list' && type.of.kind === 'object') return Object.fromEntries(Object.entries(type.of.fields).map(([name, field]) => [name, field.type]))
  const names = (Array.isArray(rows) ? rows : []).flatMap((row) => (typeof row === 'object' && row !== null && !Array.isArray(row) ? Object.keys(row) : []))
  return Object.fromEntries([...new Set(names)].map((name) => [name, UNKNOWN]))
}
