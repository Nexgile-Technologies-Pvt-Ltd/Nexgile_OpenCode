/** What a model of another program says, in one shape for all formats. A reader writes it, and `draft.ts` makes entries of it. */
import type { ColumnKind } from '../from-sql/describe.ts'
import type { Columns, Notes } from './scope.ts'
import type { ColumnName } from './tree.ts'
import type { Why } from './why.ts'
import type { Expr } from '@nexgile/agent-spec/expr'

export const MODEL_FORMATS = ['dbt', 'power_bi', 'snowflake', 'databricks', 'ossie'] as const
export type ModelFormat = (typeof MODEL_FORMATS)[number]
export const FORMAT_NAMES: Readonly<Record<ModelFormat, string>> = { dbt: 'dbt', power_bi: 'Power BI', snowflake: 'Snowflake semantic view', databricks: 'Databricks metric view', ossie: 'Open semantic file' }

/** One text that somebody hands in, with its path inside of the folder or the archive. */
export interface ModelFile {
  path: string
  text: string
}

/** Where something stands: the file, and its place inside of it, which stays the same when other things move: `metrics.turnover`. */
export interface Place {
  file: string
  at: string
}

export interface Said {
  title?: string
  description?: string
  /** Other words that people use for it. */
  also?: string[]
}

/** Where a table lies, as far as the file says it. */
export interface Lies {
  database?: string
  schema?: string
  name: string
}

export interface TheirField extends Said {
  /** The name of the column in its table. */
  column: string
  kind?: ColumnKind
  place: Place
}

export interface TheirTable extends Said {
  /** What the other parts of the model call it. Each one is there once. */
  id: string
  name: string
  place: Place
  /** Null: no source has it, because a formula or a query makes it. */
  lies: Lies | null
  fields: TheirField[]
  /** The columns that make one row different from all others. */
  key: string[]
  /** It has only some rows of the table, or others, so its name is no name for the table. */
  isPart?: true
}

export interface TheirLink extends Said {
  name: string
  place: Place
  from: { table: string; columns: string[] }
  to: { table: string; columns: string[] }
  many: 'from' | 'to' | 'both' | 'none'
  /** What one end is to the other, when two links join the same tables: "ship date". */
  role?: string
}

export interface Translated {
  formula: Expr
  day: ColumnName | null
}

export interface TheirNumber extends Said {
  name: string
  place: Place
  /** The formula as it stands in the file, for the person who compares. */
  said: string
  unit?: string
  /** It throws `Untold` when the map cannot say it. */
  translate(columns: Columns, notes: Notes): Translated
}

export const PART_KINDS = ['table', 'field', 'link', 'number', 'filter', 'question', 'other'] as const
export type PartKind = (typeof PART_KINDS)[number]

/** A part of the file that does not become an entry, with the reason. Nothing of a file vanishes without one of these. */
export interface Left {
  kind: PartKind
  name: string
  place: Place
  why: Why
  /** The formula as it stands in the file. */
  said?: string
}

export interface TheirModel {
  format: ModelFormat
  tables: TheirTable[]
  links: TheirLink[]
  numbers: TheirNumber[]
  left: Left[]
}

export const emptyModel = (format: ModelFormat): TheirModel => ({ format, tables: [], links: [], numbers: [], left: [] })

/** Why the files cannot be read at all. */
export type ModelRefusal = 'empty' | 'too_large' | 'not_readable' | 'not_a_model' | 'other_version'
export type ReadModel = { ok: true; model: TheirModel } | { ok: false; code: ModelRefusal; message: string; /** The file, and the line in it, when they are known. */ file?: string; line?: number }
export const refuse = (code: ModelRefusal, message: string, at: { file?: string; line?: number } = {}): Extract<ReadModel, { ok: false }> => ({ ok: false, code, message, ...at })
