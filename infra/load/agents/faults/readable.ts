/**
 * Looks for the accounts of the orders wherever the Runtimes wrote (SHP-3): the area hides them, so nothing holds one that can be read, also
 * after calls got lost and Runtimes lost their power in the middle of a step. It knows what an attacker with a copy of the database does not,
 * the accounts themselves, and looks for what proves a guess too.
 */
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { SQL } from 'bun'
import { inputDigest } from '@nexgile/agent-runtime/ledger'
import { ACCOUNT, isTicket, type Order, type Plan } from './plan.ts'

/** As text, and in a column of bytes, which PostgreSQL shows as hexadecimal numbers. */
const [TEXT, BYTES] = [ACCOUNT.source, '4445(3[0-9]){20}']

export interface Readable {
  /** Where an account can be read, or guessed from its digest: tables with the number of rows, and files. */
  places: string[]
  /** Attempts that hold a sign in its place. With none, nothing was hidden and nothing is proven. */
  signs: number
}

export async function readableIn(owner: SQL, folder: string, plan: Pick<Plan, 'orders'>): Promise<Readable> {
  const places: string[] = []
  const tables = await owner<Array<{ name: string }>>`
    select format('%I.%I', schemaname, tablename) as name from pg_tables where schemaname not in ('pg_catalog', 'information_schema') order by 1`
  for (const { name } of tables) {
    const [{ rows }] = (await owner.unsafe(`select count(*)::int as rows from ${name} x where x::text ~ $1 or x::text ~ $2`, [TEXT, BYTES])) as [{ rows: number }]
    if (rows > 0) places.push(`${name}: ${rows} rows`)
  }
  for (const file of readdirSync(folder, { recursive: true, withFileTypes: true })) {
    if (!file.isFile()) continue
    const path = join(file.parentPath, file.name)
    if (ACCOUNT.test(readFileSync(path, 'latin1'))) places.push(path.slice(folder.length + 1))
  }

  const attempts = await owner<Array<{ order: string; row: string }>>`select a.input ->> 'order' as "order", a::text as row from action_attempts a`
  const guessed = attempts.filter(({ order, row }) => digestsOf(plan.orders.get(order)).some((digest) => row.includes(digest)))
  if (guessed.length > 0) places.push(`public.action_attempts: ${guessed.length} rows with a digest that proves the account`)
  return { places, signs: attempts.filter(({ row }) => /\[iban \d+ \w+\]/.test(row)).length }
}

/** What somebody makes who tries accounts: the digest of the whole input, whose other fields can be read. The first half is enough to know it again. */
function digestsOf(order: Order | undefined): string[] {
  if (!order || isTicket(order.action)) return []
  const cents = String(order.cents).padStart(3, '0')
  const written = `${cents.slice(0, -2)}.${cents.slice(-2)}`
  return [written, written.replace(/\.?0+$/, '')].map((amount) => inputDigest({ order: order.id, amount, account: order.account }).slice(0, 32))
}
