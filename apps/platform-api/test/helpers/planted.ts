/**
 * PRV-3 (#2478): a value that stands in a source of a customer, looked for afterwards in every place where the platform keeps something. Rows live for the time of an
 * answer, so after it nothing of them may be in a table, a log, a trace or a file, in any shape: as it is, encoded, or as a digest that somebody finds by trying.
 *
 * `secret-guard.ts` looks for our own secrets in logs, answers and jobs. This one looks for values of others: an answer may hold them, and nothing else may.
 */
import { createHash } from 'node:crypto'
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import type { SQL } from 'bun'

/** A value that no other row, text or id holds: letters and digits only, so that it reads the same inside JSON, SQL and an address. */
export const plant = (word = 'Nordwerk'): string => `${word}${Buffer.from(crypto.getRandomValues(new Uint8Array(12))).toString('hex')}`

const digest = (kind: string, value: string, as: 'hex' | 'base64') => createHash(kind).update(value).digest(as)
/** What base64 makes of it wherever it begins: the signs that do not depend on what stands around it. */
const inBase64 = (value: string): string[] => [0, 1, 2].map((before) => {
  const text = Buffer.concat([Buffer.alloc(before), Buffer.from(value)]).toString('base64').replace(/=+$/, '')
  return text.slice(before === 0 ? 0 : before + 1, -2)
})

/** Every shape in which it would still be the value, or would give it away to whoever tries all customer numbers. */
export function shapesOf(value: string): Array<{ shape: string; text: string }> {
  const shapes = [
    { shape: 'as it is', text: value }, { shape: 'in hexadecimal', text: Buffer.from(value).toString('hex') }, ...inBase64(value).map((text) => ({ shape: 'in base64', text })),
    ...['sha256', 'sha1', 'md5'].flatMap((kind) => [{ shape: `as a plain digest (${kind})`, text: digest(kind, value, 'hex') }, { shape: `as a plain digest (${kind})`, text: digest(kind, value, 'base64').replace(/=+$/, '') }]),
  ]
  return [...shapes, { shape: 'backwards', text: [...value].reverse().join('') }, { shape: 'in capitals', text: value.toUpperCase() }, { shape: 'in small letters', text: value.toLowerCase() }]
    .filter(({ text }, at, all) => all.findIndex((other) => other.text === text) === at)
}
/** A digest in bytes stands in a row as `\x…`, which is its hexadecimal shape. The same for an array of bytes in JSON. */
const shapesOfAll = (values: readonly string[]) => values.flatMap((value) => shapesOf(value).map((one) => ({ ...one, value })))

const said = (place: string, { value, shape }: { value: string; shape: string }) => `${place}: ${value} ${shape}`

/** The finds in a text, such as every log line of a world. */
export const plantedIn = (place: string, text: string, values: readonly string[]): string[] => shapesOfAll(values).filter((one) => text.includes(one.text)).map((one) => said(place, one))

/** Every row of every table, also of those that come tomorrow. */
export async function plantedInDatabase(admin: SQL, values: readonly string[]): Promise<string[]> {
  const shapes = shapesOfAll(values)
  const tables = (await admin`select n.nspname as schema, c.relname as name from pg_class c join pg_namespace n on n.oid = c.relnamespace where c.relkind in ('r', 'm') and n.nspname not in ('pg_catalog', 'information_schema') and n.nspname not like 'pg_toast%' order by 1, 2`) as Array<{ schema: string; name: string }>
  const quoted = (name: string) => `"${name.replaceAll('"', '""')}"`
  const texts = `array[${shapes.map(({ text }) => `'${text.replaceAll("'", "''")}'`).join(', ')}]`
  const found: string[] = []
  for (const { schema, name } of tables) {
    const rows = (await admin.unsafe(`select distinct k.key as column, s.at from ${quoted(schema)}.${quoted(name)} t cross join lateral jsonb_each_text(to_jsonb(t)) k cross join lateral unnest(${texts}) with ordinality s(text, at) where strpos(k.value, s.text) > 0`)) as Array<{ column: string; at: string | number | bigint }>
    found.push(...rows.map(({ column, at }) => said(`${name}.${column}`, shapes[Number(at) - 1]!)))
  }
  return [...new Set(found)].sort()
}

/** Every file below a folder that was written since a moment (or ever), also one without a right ending. What goes away while it is read is not there. A PostgreSQL is left out: the made-up source lies in one, and ours is searched as a database. */
export function plantedInFolder(folder: string, values: readonly string[], since = 0): string[] {
  const found: string[] = []
  const walk = (at: string) => {
    for (const name of existsSync(at) && !existsSync(join(at, 'PG_VERSION')) ? readdirSync(at) : []) {
      const path = join(at, name)
      try {
        const stat = statSync(path)
        if (stat.isDirectory()) walk(path)
        else if (stat.isFile() && stat.mtimeMs >= since && stat.size < 256 * 1024 * 1024) found.push(...plantedIn(path, readFileSync(path, 'latin1'), values))
      } catch {
        // it is gone, or is no file that somebody can read
      }
    }
  }
  walk(folder)
  return found
}

/** What only the rows of the made-up shops say (`openShop` of the tests of databases): the addresses, the telephones and the one person of `hr.people`. */
const OF_A_SHOP = 'hidden-[0-9]+@acme[.]test|[+]49 30 5550[0-9]{4}|Hidden Person'

/** The lines of a log that hold something of a row of such a shop. */
export const rowsLeftInLog = (lines: readonly unknown[]): string[] => lines.map((line) => JSON.stringify(line)).filter((line) => new RegExp(OF_A_SHOP).test(line)).map((line) => `log: ${line.slice(0, 400)}`)

/**
 * Every place of our database that holds something of a row of such a shop. The worlds of the tests of databases ask it when they close, so each test that asks one is a search for what was kept.
 * `but`: columns in which a test itself wrote such a value, such as a question that names it.
 */
export async function rowsLeftIn(admin: SQL, but: readonly string[] = []): Promise<string[]> {
  const columns = (await admin`
    select c.table_schema as schema, c.table_name as name, c.column_name as column, c.data_type as type from information_schema.columns c join information_schema.tables t using (table_schema, table_name)
    where t.table_type = 'BASE TABLE' and c.table_schema not in ('pg_catalog', 'information_schema') and (c.data_type in ('text', 'character varying', 'json', 'jsonb', 'ARRAY', 'USER-DEFINED', 'bytea'))`) as unknown as Array<{ schema: string; name: string; column: string; type: string }>
  const quoted = (name: string) => `"${name.replaceAll('"', '""')}"`
  const ask = columns.map(({ schema, name, column, type }) => {
    const text = type === 'bytea' ? `encode(${quoted(column)}, 'escape')` : `${quoted(column)}::text`
    return `select '${name}.${column}' as place, (select left(${text}, 400) from ${quoted(schema)}.${quoted(name)} where ${text} ~ '${OF_A_SHOP}' limit 1) as found`
  })
  const rows = (await admin.unsafe(`select place, found from (${ask.join(' union all ')}) x where found is not null`)) as unknown as Array<{ place: string; found: string }>
  return rows.filter(({ place }) => !but.includes(place)).map(({ place, found }) => `${place}: ${found}`)
}
