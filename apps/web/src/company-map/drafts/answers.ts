/**
 * What the worker of "Bring in a model that you have" does (DRF-4, docs/cloud/company-map-models.md): it reads the files of a model and makes drafts of them, with the code that the service
 * tests. The files stay in the browser of the person: only the drafts go to the service.
 */
import { draftFromModel, knownTable, pickModel, readModel, REASONS, type Counted, type Instead, type KnownTable, type Left, type Lies, type ModelDrafts, type ModelRefusal, type NotPicked, type ReadModel, type TableAt } from '@nexgile/agent-ontology/from-models'
import type { PackageFiles } from '@nexgile/agent-spec/files'
import type { CompanyModelFormat, CompanyModelTable, CompanyModelTables } from '@nexgile/platform-client'

export type ModelQuestion =
  /** What the files are, and which tables they speak about. */
  | { do: 'read' }
  /** The drafts, with the tables that the sources have. `which`: what a person said where several have the name, by the id of the table in the model. */
  | { do: 'draft'; ref: string; readAt: string; tables: CompanyModelTables['found']; which: readonly (readonly [string, TableAt | null])[] }

export interface ModelRefused { ok: false; code: NotPicked | ModelRefusal; file: string | null; line: number | null; /** In English: what the reader says of this very file. */ message: string | null }
export interface ModelRead {
  ok: true
  do: 'read'
  format: CompanyModelFormat
  files: number
  /** Files that hold no model. */
  others: number
  /** Files that could not be read, by their paths. */
  unread: string[]
  /** Each table of a source that the model names, once. */
  lies: CompanyModelTable[]
  tables: number
  numbers: number
}
/** `instead`: what a person can do about it. */
export type LeftOut = Omit<Left, 'place'> & { file: string; instead: Instead }
export interface ModelDrafted extends Omit<ModelDrafts, 'left' | 'counts'> {
  ok: true
  do: 'draft'
  left: LeftOut[]
  counts: Record<keyof ModelDrafts['counts'], Counted>
}
export type ModelAnswer = ModelRefused | ModelRead | ModelDrafted

/** As many as the service looks for at once. */
const MOST_TABLES = 5_000
const LONGEST_PART = 300

type Done = { read: Extract<ReadModel, { ok: true }>; files: number; others: number; unread: string[] }
/** The files were read for the first question, and the second one is about the same ones. */
let last: { bytes: readonly Uint8Array[]; done: Done } | null = null

const refused = (code: ModelRefused['code'], file?: string, line?: number, message?: string): ModelRefused => ({ ok: false, code, file: file ?? null, line: line ?? null, message: message ?? null })

function readFiles(files: PackageFiles): Done | ModelRefused {
  const bytes = [...files.values()]
  if (last?.bytes.length === bytes.length && last.bytes.every((one, at) => one === bytes[at])) return last.done
  const picked = pickModel([...files].map(([path, one]) => ({ path, bytes: one })))
  if (!picked.ok) return refused(picked.code, picked.file)
  const read = readModel(picked.files)
  if (!read.ok) return refused(read.code, read.file, read.line, read.message)
  const done: Done = { read, files: picked.files.length, others: picked.others, unread: picked.left }
  last = { bytes, done }
  return done
}

/** What the service looks for. A name that is longer than any database has one is nowhere. */
function asked({ database, schema, name }: Lies): CompanyModelTable | null {
  if (name === '' || name.length > LONGEST_PART) return null
  const part = (text: string | undefined) => (text === undefined || text === '' || text.length > LONGEST_PART ? undefined : text)
  const [inDatabase, inSchema] = [part(database), part(schema)]
  return { ...(inDatabase && { database: inDatabase }), ...(inSchema && { schema: inSchema }), name }
}

const known = ({ source, table, object }: CompanyModelTables['found'][number]): KnownTable => ({
  ...knownTable({ source: source.key, system: source.system, table, ...(object && { object: object.content as NonNullable<KnownTable['object']> }) }),
  ...(object?.isUntouched && { isUntouched: true }), ...(object?.found && { found: object.found as NonNullable<KnownTable['found']> }),
})

export function answer(files: PackageFiles, question: ModelQuestion): ModelAnswer {
  const done = readFiles(files)
  if ('ok' in done) return done
  const { model } = done.read
  if (question.do === 'read') {
    const lies = new Map(model.tables.flatMap((table) => { const one = table.lies && asked(table.lies); return one ? [[JSON.stringify(one), one] as const] : [] }))
    return { ok: true, do: 'read', format: model.format, files: done.files, others: done.others, unread: done.unread, lies: [...lies.values()].slice(0, MOST_TABLES), tables: model.tables.length, numbers: model.numbers.length + model.left.filter(({ kind }) => kind === 'number').length }
  }
  const { left, ...drafts } = draftFromModel({ model, ref: question.ref, readAt: question.readAt, tables: question.tables.map(known), which: new Map(question.which) })
  return { ok: true, do: 'draft', ...drafts, left: left.map(({ place, ...one }) => ({ ...one, file: place.file, instead: REASONS[one.why.code].instead })) }
}
