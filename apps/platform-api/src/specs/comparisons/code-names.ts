/**
 * RPO-16: the names of tables and routes in the lines of code that a feature's rules rest on. Two systems that keep orders
 * tend to have a table for them and an address to send them to, whatever their documents call the feature. Read from the
 * lines alone, in SQL and in the usual ways that programs name a table or an address. Pure.
 */
import { nameWordsOf } from '../parity/alike.ts'

const SQL = /\b(?:select|insert|update|delete|merge|create|alter|truncate)\b/i
/** `from orders`, `INSERT INTO "SALES"."ORDER_LINES"`, `create table if not exists orders`. */
const TABLE_IN_SQL = /\b(?:from|join|into|update|table(?:\s+if\s+(?:not\s+)?exists)?)\s+((?:["`[]?[\p{L}_][\p{L}\p{N}_$#]*["`\]]?\.){0,3}["`[]?[\p{L}_][\p{L}\p{N}_$#]*["`\]]?)/giu
/** `@Table(name = "orders")`, `__tablename__ = 'orders'`, `create_table :orders`, `Schema::create('orders'`, `pgTable('orders'`. */
const TABLE_IN_CODE = /(?:@Table\s*\([^)\n]*?name\s*=\s*|__tablename__\s*=\s*|\bcreate_table\s*(?:\(\s*)?|\bSchema::(?:create|table)\s*\(\s*|\b(?:pg|mysql|sqlite)Table\s*\(\s*|\btable\s*\(\s*):?["'`]?([\p{L}_][\p{L}\p{N}_$]*)/giu
/** A quoted address of a server's own: `'/orders/:id'`, `"/api/v1/orders/{id}"`. */
const ROUTE = /["'`](\/[\p{L}{:<][\p{L}\p{N}_\-/:{}<>.*$]*)["'`]/gu
/** An address in Git or on a disk, or a file that is handed out. */
const NO_ROUTE = /\.(?:[cm]?[jt]sx?|css|html?|png|jpe?g|svg|json|ya?ml|sql|java|cs|py|php|rb|go|txt|md)$|^\/(?:etc|usr|var|tmp|home|opt|dev|proc)\//i
const NO_NAME = new Set(['select', 'set', 'values', 'where', 'dual', 'only', 'lateral', 'unnest', 'the', 'a', 'an', 'this', 'each', 'if'])
/** Parts of an address that every address of a system has. */
const COMMON_PART = /^(?:api|rest|v\d+|index|public|internal)$/i

/** The names, as written, each once; tables without their schema, routes without their parameters. */
export function namesInCode(lines: string): string[] {
  const found = new Map<string, string>()
  const keep = (name: string) => {
    const key = nameWordsOf(name).join(' ')
    if (key !== '' && !found.has(key)) found.set(key, name)
  }
  const table = (raw: string) => {
    const name = raw.split('.').at(-1)!.replace(/["`[\]]/g, '')
    if (name.length > 1 && !NO_NAME.has(name.toLowerCase())) keep(name)
  }
  // a sentence in a comment has "from" and "update" too
  if (SQL.test(lines)) for (const m of lines.matchAll(TABLE_IN_SQL)) table(m[1]!)
  for (const m of lines.matchAll(TABLE_IN_CODE)) table(m[1]!)
  for (const m of lines.matchAll(ROUTE)) {
    if (NO_ROUTE.test(m[1]!)) continue
    const parts = m[1]!.split('/').filter((p) => p !== '' && !/^[:{<*$]/.test(p) && !COMMON_PART.test(p))
    if (parts.length > 0) keep(`/${parts.join('/')}`)
  }
  return [...found.values()]
}
