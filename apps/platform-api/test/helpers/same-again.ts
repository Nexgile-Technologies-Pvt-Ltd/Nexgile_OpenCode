/**
 * Makes one thing of a test many times, in one moment and with the longest name that it may have: a person with their membership, a group with its people, a key with its places.
 *
 * It knows no table. What is called `value` stands in some columns of some tables; each of these tables gets one row more for each copy, with another id in these columns. Whatever else has to
 * differ for a place in every unique index differs too. `more-rows.ts` beside it makes a whole organisation larger, and does not say what it made.
 */
import type { SQL } from 'bun'

interface Column {
  name: string
  type: string
}
interface Table {
  columns: Column[]
  /** The columns of each unique index. */
  uniques: string[][]
  /** Columns that name a row of another table. */
  parents: ReadonlySet<string>
}
export interface Copies {
  /** What the copies are called, in the place of `value`. */
  ids: string[]
  tables: string[]
}

export const IS_ID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i
const isText = (type: string): boolean => /^(text|citext|varchar)$/.test(type)
/** Columns with what somebody called a thing. */
const NAMES = /^(name|title|display_name|full_name|subject|label|file_name|group_name|source_name)$/
/** Columns that tell one thing from another, and not of which kind it is. */
const CALLS = /key|name|slug|hash|sha|digest|id$|number|path|title|email|address/
/** Columns that say the how manieth a thing is: no two of one parent have the same. */
const NUMBERS = /^(position|ordinal|(.+_)?number)$/
/** Written by the service for each call and each change: they name everything, and no list shows a thing because of them. */
const NOT = new Set(['audit_events', 'jobs', 'user_sessions'])
/** The longest name where no rule of the table says another one. */
const LONGEST = 200
/** So many columns are looked at in one question. */
const AT_ONCE = 400

export class SameAgain {
  private readonly tables = new Map<string, Table>()
  private readonly longest = new Map<string, number>()
  private turn = 0

  private constructor(private readonly admin: SQL) {}

  static async of(admin: SQL): Promise<SameAgain> {
    const all = new SameAgain(admin)
    for (const { t, name, type } of (await admin`
      select c.table_name as t, c.column_name as name, c.udt_name as type from information_schema.columns c join information_schema.tables x using (table_schema, table_name)
      where c.table_schema = 'public' and x.table_type = 'BASE TABLE' and c.is_generated = 'NEVER' and c.is_identity = 'NO' order by c.ordinal_position`) as Array<Column & { t: string }>) {
      const table = all.tables.get(t) ?? { columns: [], uniques: [], parents: new Set<string>() }
      table.columns.push({ name, type })
      all.tables.set(t, table)
    }
    const named = (of: string, key: string) => admin.unsafe(`select c.relname as t, array_to_json(array(select a.attname from unnest(${key}::int[]) k(n) join pg_attribute a on a.attrelid = c.oid and a.attnum = k.n))::text as columns from ${of} join pg_class c on c.oid = ${of === 'pg_index i' ? 'i.indrelid' : 'i.conrelid'} join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and ${of === 'pg_index i' ? 'i.indisunique' : "i.contype = 'f'"}`) as unknown as Promise<Array<{ t: string; columns: string }>>
    for (const { t, columns } of await named('pg_index i', 'i.indkey')) all.tables.get(t)?.uniques.push(JSON.parse(columns) as string[])
    for (const { t, columns } of await named('pg_constraint i', 'i.conkey')) for (const one of JSON.parse(columns) as string[]) if (one !== 'org_id') (all.tables.get(t)?.parents as Set<string> | undefined)?.add(one)
    for (const { t, rule } of (await admin`select conrelid::regclass::text as t, pg_get_constraintdef(oid) as rule from pg_constraint where contype = 'c' and connamespace = 'public'::regnamespace`) as Array<{ t: string; rule: string }>)
      for (const [, name, most] of rule.matchAll(/(?:char_length|length)\(\(?(\w+)\)?(?:::text)?\) <= (\d+)/g)) all.longest.set(`${t}.${name}`, Math.min(Number(most), all.longest.get(`${t}.${name}`) ?? Infinity))
    return all
  }

  /** The columns that hold `value`, by table: an id wherever it stands, and a word where it is a key. */
  private async placesOf(value: string): Promise<Map<string, string[]>> {
    const filled = new Set(((await this.admin.unsafe([...this.tables.keys()].map((t) => `select '${t}' as t where exists (select 1 from "${t}")`).join(' union all '))) as Array<{ t: string }>).map(({ t }) => t))
    const places = [...this.tables].filter(([t]) => filled.has(t)).flatMap(([t, { columns, uniques }]) =>
      columns.filter((c) => !(NOT.has(t) && c.name !== 'id') && (IS_ID.test(value) ? c.type === 'uuid' : isText(c.type) && uniques.some((u) => u.includes(c.name)))).map((c) => ({ t, c })))
    const found = new Map<string, string[]>()
    for (let from = 0; from < places.length; from += AT_ONCE) {
      const some = places.slice(from, from + AT_ONCE)
      const rows = (await this.admin.unsafe(some.map(({ t, c }, i) => `select * from (select ${i}::int as i from "${t}" where "${c.name}" = $1::${c.type} limit 1) x${i}`).join(' union all '), [value])) as Array<{ i: number }>
      for (const { i } of rows) found.set(some[i]!.t, [...(found.get(some[i]!.t) ?? []), some[i]!.c.name])
    }
    return found
  }

  /** What has to differ, beside the columns with the value. `isStrict`: also the thing on which it hangs, where nothing of its own can. An index is often about some of the rows only. */
  private differs({ columns, uniques, parents }: Table, of: readonly string[], row: Record<string, unknown>, isStrict: boolean): Set<string> {
    const typeOf = (c: string): string => columns.find(({ name }) => name === c)?.type ?? ''
    const out = new Set<string>()
    for (const u of uniques) {
      if (u.some((c) => out.has(c) || of.includes(c) || row[c] === null)) continue
      const own = u.filter((c) => c !== 'org_id' && !parents.has(c))
      const pick = own.find((c) => typeOf(c) === 'uuid') ?? own.find((c) => isText(typeOf(c)) && CALLS.test(c)) ?? own.find((c) => isText(typeOf(c))) ?? own.find((c) => /^(int|numeric)/.test(typeOf(c))) ??
        own.find((c) => typeOf(c) === 'bytea') ?? (isStrict ? u.find((c) => c !== 'org_id' && typeOf(c) === 'uuid') : undefined)
      if (pick) out.add(pick)
    }
    return out
  }

  /** What one column of a copy says, in SQL: `r` is the row it is made of, `g` holds the number and the id of the copy. */
  private copied(table: string, { name, type }: Column, { of, different, from, isLong }: { of: readonly string[]; different: ReadonlySet<string>; from: number; isLong: boolean }): string {
    const own = `r."${name}"`
    const nth = `(${from} + g.n)`
    if (of.includes(name)) return `(case when ${own}::text = $2 then g.id else ${own}::text end)::${type}`
    // the service writes what its clock says, which knows no more than milliseconds
    if (type === 'timestamptz') return `date_trunc('milliseconds', ${own})`
    if (isLong && isText(type) && NAMES.test(name)) {
      const most = this.longest.get(`${table}.${name}`) ?? LONGEST
      return `(case when ${own} is null then null else left(${nth} || ' ' || repeat('名', ${most}), ${most}) end)::${type}`
    }
    if (!different.has(name) && !(NUMBERS.test(name) && /^int/.test(type))) return own
    if (type === 'uuid') return 'gen_random_uuid()'
    if (type === 'bytea') return `sha256(convert_to(${nth}::text, 'UTF8'))`
    return isText(type) ? `(${own}::text || '-' || ${nth})::${type}` : `(${own} + 1000 + ${nth})::${type}`
  }

  /** `n` more of what is called `value`. `isLong`: what somebody called them is as long as it may be. Some names have a form of their own, and no route shows them otherwise. */
  async make(value: string, n: number, isLong: boolean): Promise<Copies> {
    const ids = Array.from({ length: n }, (_, i) => (IS_ID.test(value) ? Bun.randomUUIDv7() : `${value}-${this.turn}-${i}`))
    const tables: string[] = []
    for (const [name, of] of await this.placesOf(value)) {
      const table = this.tables.get(name)!
      const [found] = (await this.admin.unsafe(`select to_jsonb(r)::text as row from "${name}" r where "${of[0]}"::text = $1 limit 1`, [value])) as Array<{ row: string }>
      const row = JSON.parse(found!.row) as Record<string, unknown>
      for (const isStrict of [false, true]) {
        const different = this.differs(table, of, row, isStrict)
        const from = (this.turn += n)
        const columns = table.columns.map((c) => this.copied(name, c, { of, different, from, isLong }))
        const isIn = await this.insert(name, `insert into "${name}" (${table.columns.map((c) => `"${c.name}"`).join(', ')}) select ${columns.join(', ')}
          from (select * from "${name}" where ${of.map((c) => `"${c}"::text = $2`).join(' or ')} limit 1) r cross join jsonb_array_elements_text($1::text::jsonb) with ordinality g(id, n)`, [JSON.stringify(ids), value])
        if (!isIn) continue
        tables.push(name)
        break
      }
    }
    return { ids, tables }
  }

  /** False: the table takes no copy. A rule about how a text is written is in the way of a copy only, and this database is the test's own. */
  private async insert(table: string, statement: string, values: string[]): Promise<boolean> {
    for (let tries = 0; tries < 6; tries++) {
      try {
        await this.admin.begin(async (tx) => {
          await tx.unsafe('set local session_replication_role = replica')
          await tx.unsafe(statement, values)
        })
        return true
      } catch (error) {
        const rule = /violates check constraint "([^"]+)"/.exec(String((error as Error).message))?.[1]
        if (!rule) return false
        await this.admin.unsafe(`alter table "${table}" drop constraint "${rule}"`)
      }
    }
    return false
  }

  /** Takes copies away again, in every table in which they were made. */
  async remove({ ids, tables }: Copies): Promise<void> {
    await this.admin.begin(async (tx) => {
      await tx.unsafe('set local session_replication_role = replica')
      for (const name of tables) {
        const columns = this.tables.get(name)!.columns.filter((c) => c.type === 'uuid' || isText(c.type))
        await tx.unsafe(`delete from "${name}" where ${columns.map((c) => `"${c.name}"::text = any(array(select jsonb_array_elements_text($1::text::jsonb)))`).join(' or ')}`, [JSON.stringify(ids)])
      }
    })
  }
}
