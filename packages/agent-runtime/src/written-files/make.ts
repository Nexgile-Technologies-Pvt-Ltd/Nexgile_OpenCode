/** Makes one file out of data (FIL-4). It runs in a process of its own (`child.ts`), and it is no model: the same order gives the same bytes. */
import type { ExprType } from '@nexgile/agent-spec/expr'
import { bytesOfWords } from '@nexgile/agent-spec/files'
import { type Counted, countsIn, readContent, readTemplate, type TemplateKind, writeRows, writeText, type Written } from '@nexgile/agent-spec/file-templates'
import type { WrittenKind } from '@nexgile/agent-spec/schema'
import type { Json } from '../contracts/index.ts'

/** All that a step can have written without another program. A PDF is made of one of them. */
export type OwnKind = Exclude<WrittenKind, 'pdf'>

/** What a file is made of. */
export type FileSource =
  /** `words`: the template as a package holds it. */
  | { way: 'template'; kind: TemplateKind; words: string }
  /** Markdown with the same places. `look`: the file of Word or PowerPoint whose look the document has. */
  | { way: 'content'; as: Exclude<OwnKind, 'xlsx' | 'csv'>; text: string; look?: string }
  | { way: 'rows'; as: 'xlsx' | 'csv'; name: string; columns?: ReadonlyArray<{ field: string; heading?: string }> }

export interface FileOrder {
  source: FileSource
  data: Json
  /** What the data is, as the check of the package knows it. */
  type: ExprType
  /** How its numbers and dates are written. */
  language?: string
  timeZone: string
}

/** `bytes`: in Base64. `holds`: how much is in it. `message`: why there is no file, for a person. */
export type FileMade = { ok: true; bytes: string; holds: Counted[] } | { ok: false; message: string }

export function makeFile({ source, data, type, language, timeZone }: FileOrder): FileMade {
  const writing = { timeZone, ...(language !== undefined && { language }) }
  if (source.way === 'template') return answerOf(source.kind, data, readTemplate(source.kind, bytesOfWords(source.words)).fill(data, type, writing))
  if (source.way === 'rows') {
    const fields = fieldsOfRows(data, type)
    const wanted = source.columns ?? Object.keys(fields).map((field) => ({ field }))
    return answerOf(source.as, data, writeRows(source.as, { name: source.name, rows: data, fields: wanted.map(({ field, heading = field }: { field: string; heading?: string }) => ({ field, heading, type: fields[field] ?? UNKNOWN })) }, writing))
  }
  const written = readContent(source.text).fill(data, type, writing)
  return written.ok ? answerOf(source.as, data, writeText(source.as, written.markdown, writing, source.look === undefined ? undefined : bytesOfWords(source.look))) : written
}

const UNKNOWN: ExprType = { kind: 'unknown' }
const answerOf = (as: OwnKind, data: Json, written: Written): FileMade =>
  (written.ok ? { ok: true, bytes: Buffer.from(written.bytes).toString('base64'), holds: holdsOf(as, written.bytes, data) } : written)
/** As a reader counts it: with the row of the headings. */
const holdsOf = (as: OwnKind, bytes: Uint8Array, data: Json): Counted[] =>
  as === 'csv' ? [{ what: 'rows', count: Array.isArray(data) ? data.length + 1 : 1 }] : as === 'docx' || as === 'xlsx' || as === 'pptx' ? countsIn(as, bytes) : []

/** Of an entry of the list. Where no schema says what is in one, what stands in the entries. */
function fieldsOfRows(rows: Json, type: ExprType): Record<string, ExprType> {
  if (type.kind === 'list' && type.of.kind === 'object') return Object.fromEntries(Object.entries(type.of.fields).map(([name, field]) => [name, field.type]))
  const names = (Array.isArray(rows) ? rows : []).flatMap((row) => (typeof row === 'object' && row !== null && !Array.isArray(row) ? Object.keys(row) : []))
  return Object.fromEntries([...new Set(names)].map((name) => [name, UNKNOWN]))
}
