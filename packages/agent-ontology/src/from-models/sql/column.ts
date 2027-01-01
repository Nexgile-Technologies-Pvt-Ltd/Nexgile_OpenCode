/** What stands behind a short formula: one column, one table, or the kind of a type. */
import type { ColumnKind } from '../../from-sql/describe.ts'
import type { Lies } from '../model.ts'
import { readSql, type Sql, type SqlOptions } from './parse.ts'

/** A name alone, such as `order_id`, `"Order Id"` or `order_id::text`. */
export function plainColumn(expr: string): string | null {
  const plain = /^\s*(?:"([^"]+)"|`([^`]+)`|([\p{L}_][\p{L}\p{N}_$]*))\s*$/u.exec(expr)
  const name = plain?.[1] ?? plain?.[2] ?? plain?.[3] ?? null
  return name !== null && /^(?:true|false|null|current_date|current_timestamp)$/i.test(name) ? null : name
}
/** The column behind `date_trunc('day', ordered_at)` and `cast(ordered_at as date)`: it lies on the same day. */
export function dayColumn(expr: string): string | null {
  try {
    const sql = readSql(expr)
    const of = sql.is === 'cast' && /^(?:date|timestamp.*|datetime)$/.test(sql.type) ? sql.of : sql.is === 'call' && sql.name === 'date' ? sql.args[0] : sql.is === 'call' && sql.name === 'date_trunc' && sql.args[0]?.is === 'text' && sql.args[0].text.toLowerCase() === 'day' ? sql.args[1] : undefined
    return of?.is === 'name' && of.parts.length === 1 ? of.parts[0]!.text : null
  } catch { return null }
}

const KINDS: ReadonlyArray<readonly [ColumnKind, RegExp]> = [
  ['list', /^(?:array|list)\b|\[\]$/],
  ['boolean', /^(?:bool|bit$)/],
  ['date', /^date$/],
  ['moment', /^(?:timestamp|datetime|smalldatetime)/],
  ['time', /^time/],
  ['integer', /^(?:u?(?:big|small|tiny|medium)?int(?:eger)?\d*|(?:big|small)?serial\d?|long|short|byte|byteint|year)\b|^(?:number|numeric|decimal)\(\d+(?:,\s*0)?\)$/],
  ['decimal', /^(?:num|dec|float|double|real|(?:small)?money|bignum|bigdec|binary_(?:float|double))/],
  ['text', /^(?:n?char|bpchar|n?varchar|(?:n|tiny|medium|long|ci)?text|string|n?clob|enum|set$|xml|sysname|name$)/],
  ['uuid', /^uuid|^uniqueid/],
  ['json', /^(?:json|variant|object|struct|map|super)/],
  ['binary', /^(?:binary|varbinary|bytea|(?:tiny|medium|long)?blob|bytes)/],
]
/** What a type of a database holds, by its name in any system. Undefined: nobody knows this type here. */
export const kindOfType = (type: string): ColumnKind | undefined => { const name = type.toLowerCase().trim(); return KINDS.find(([, is]) => is.test(name))?.[0] }

/** The table of `select * from a.b.c`, with the quotes of any database. */
export function wholeTable(query: string): Lies | null {
  const part = String.raw`(?:"[^"]+"|\[[^\]]+\]|\x60[^\x60]+\x60|[\p{L}_][\p{L}\p{N}_$]*)`
  const whole = query.replace(/#\(lf\)|#\(cr\)|#\(tab\)/g, ' ').trim()
  const found = new RegExp(String.raw`^select\s+\*\s+from\s+(${part}(?:\.${part}){0,2})$`, 'iu').exec(whole.endsWith(';') ? whole.slice(0, -1).trimEnd() : whole)
  if (!found) return null
  const [name, schema, database] = [...found[1]!.matchAll(new RegExp(part, 'giu'))].map(([one]) => one.replace(/^["[\x60]|["\]\x60]$/g, '')).reverse()
  return { ...(database === undefined ? {} : { database }), ...(schema === undefined ? {} : { schema }), name: name! }
}
