/**
 * One organisation with something in every table (QAL-4, #2107), without a line for each table: the database itself says which tables,
 * columns and connections there are. Each text gets an unusual word of its own, so a test can look for it in an export.
 *
 * The rows are made by hand, not by the product: checks of the database are taken away in the test's own database, and a column with a
 * short list of values goes through all of them. What such a row cannot be in the product, a test must say.
 */
import type { SQL } from 'bun'

interface Column {
  name: string
  type: string
  required: boolean
  /** The values that a check allows, or null. */
  values: string[] | null
  hex: number | null
  json: 'object' | 'array' | null
}

interface Reference {
  columns: string[]
  table: string
  targets: string[]
}

export interface Table {
  name: string
  columns: Column[]
  references: Reference[]
}

export type Row = Record<string, unknown>
export interface Word {
  table: string
  column: string
  row: Row
}

export async function readCatalogue(admin: SQL): Promise<Map<string, Table>> {
  const columns = (await admin`
    select c.relname as "table", a.attname as name, format_type(a.atttypid, null) as type, a.attnotnull as required, pg_get_expr(d.adbin, d.adrelid) as start
    from pg_attribute a join pg_class c on c.oid = a.attrelid left join pg_attrdef d on d.adrelid = a.attrelid and d.adnum = a.attnum
    where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p') and not c.relispartition and a.attnum > 0 and not a.attisdropped and a.attgenerated = ''
    order by c.relname, a.attnum`) as Array<{ table: string; name: string; type: string; required: boolean; start: string | null }>
  const constraints = (await admin`
    select c.conrelid::regclass::text as "table", c.contype::text as kind, pg_get_constraintdef(c.oid) as words, c.confrelid::regclass::text as target,
      array(select a.attname::text from unnest(c.conkey) with ordinality k(n, i) join pg_attribute a on a.attrelid = c.conrelid and a.attnum = k.n order by k.i)::text as columns,
      array(select a.attname::text from unnest(c.confkey) with ordinality k(n, i) join pg_attribute a on a.attrelid = c.confrelid and a.attnum = k.n order by k.i)::text as targets
    from pg_constraint c join pg_class r on r.oid = c.conrelid
    where c.contype in ('c', 'f') and c.connamespace = 'public'::regnamespace and not r.relispartition and c.conparentid = 0`) as Array<{ table: string; kind: string; words: string; target: string; columns: string; targets: string }>
  const names = (list: string) => list.slice(1, -1).split(',').filter(Boolean)
  const tables = new Map<string, Table>()
  for (const { table, start, ...column } of columns) {
    if (!tables.has(table)) tables.set(table, { name: table, columns: [], references: [] })
    tables.get(table)!.columns.push({ ...column, values: null, hex: null, json: start?.startsWith("'[") ? 'array' : null })
  }
  for (const c of constraints) {
    const table = tables.get(c.table)
    if (!table) continue
    if (c.kind === 'f') {
      table.references.push({ columns: names(c.columns), table: c.target, targets: names(c.targets) })
      continue
    }
    const one = names(c.columns)
    for (const column of table.columns) {
      const own = one.length === 1 && one[0] === column.name
      const list = new RegExp(`\\(${column.name} = ANY \\(ARRAY\\[([^\\]]*)\\]`).exec(c.words)?.[1] ?? (own ? /<@ ARRAY\[([^\]]*)\]/.exec(c.words)?.[1] : undefined)
      if (list && (own || column.values === null)) column.values = [...list.matchAll(/'([^']*)'|(-?\d+(?:\.\d+)?)/g)].map((m) => m[1] ?? m[2]!)
      const only = own ? new RegExp(`^CHECK \\(\\(${column.name} = '([^']*)'::text\\)\\)$`).exec(c.words)?.[1] : undefined
      if (only) column.values = [only]
      const json = new RegExp(`jsonb_typeof\\(${column.name}\\) = '(object|array)'`).exec(c.words)?.[1]
      if (json) column.json = json as Column['json']
      if (!own) continue
      const hex = /\^\[0-9a-f\]\{(\d+)\}/.exec(c.words)?.[1] ?? (/\^\(\[0-9a-f\]\{40\}/.test(c.words) ? '40' : undefined)
      if (hex) column.hex = Number(hex)
    }
  }
  return tables
}

export interface FillOptions {
  orgId: string
  /** Who has made everything that a person makes. */
  userId: string
  /** The row that a connection leads to, instead of one that is made: `null` leaves the choice to the filler. */
  target?: (from: Table, reference: Reference, variant: number) => Row | null
  /** What a table's row holds, whatever the filler would write. */
  fixed?: (table: string, variant: number) => Row | null
  /** What stands in a jsonb column around its word, where the export reads into it. */
  shape?: (table: string, column: string, word: string, row: Row) => unknown
  /** What stands in a column that is encrypted, from its word. */
  sealed?: (word: string) => Uint8Array
  /** Tables that stay empty. */
  skip?: ReadonlySet<string>
  /** Only these tables, and what they need. */
  only?: ReadonlySet<string>
}

/** No two rows of a test have a word in common, also where it fills tables more than once. */
let count = 0

export class Filler {
  readonly words = new Map<string, Word>()
  readonly refused = new Map<string, string>()
  private readonly made = new Map<string, Row>()
  private readonly rows: Array<{ table: Table; row: Row }> = []

  constructor(private readonly admin: SQL, readonly tables: Map<string, Table>, private readonly options: FillOptions) {}

  /** Tables of an organisation. */
  ofOrg(): Table[] {
    return [...this.tables.values()].filter((t) => t.columns.some((c) => c.name === 'org_id') && !this.options.skip?.has(t.name) && (this.options.only?.has(t.name) ?? true))
  }

  /** How many rows show every value of the table's short lists and both of a yes or no, and each once with and once without what may be left out. */
  private variants(table: Table): number {
    return 2 * Math.max(1, ...table.columns.map((c) => c.values?.length ?? (c.type === 'boolean' ? 2 : 1)))
  }

  row(name: string, variant: number): Row {
    const table = this.tables.get(name)
    if (!table) throw new Error(`no table ${name}`)
    const at = variant % this.variants(table)
    const key = `${name} ${at}`
    const known = this.made.get(key)
    if (known) return known
    const row: Row = {}
    this.made.set(key, row)
    const fixed = this.options.fixed?.(name, at) ?? {}
    const isPlain = at % 2 === 1
    for (const column of table.columns) row[column.name] = column.name in fixed ? fixed[column.name] : undefined
    if ('org_id' in row) row.org_id = this.options.orgId
    // the keys first: a table that leads back here must find them
    for (const column of table.columns) if (row[column.name] === undefined && column.type === 'uuid' && !table.references.some((r) => r.columns.includes(column.name))) row[column.name] = Bun.randomUUIDv7()
    for (const [i, reference] of table.references.entries()) {
      // two of the same table are two rows of it, where it has as many
      const nth = table.references.slice(0, i).filter((one) => one.table === reference.table).length
      const open = reference.columns.filter((c) => row[c] === undefined)
      if (open.length === 0) continue
      const columns = open.map((c) => table.columns.find((one) => one.name === c)!)
      if (reference.table === name && columns.some((c) => !c.required)) {
        for (const c of columns) if (!c.required) row[c.name] = null
        continue
      }
      const to = this.options.target?.(table, reference, at) ?? (reference.table === 'users' ? { id: this.options.userId } : reference.table === 'organizations' ? { id: this.options.orgId } : this.row(reference.table, at + 2 * nth))
      // two tables that lead to each other: the other row may be half made, and a number that it does not have yet is one of this row's own, below
      for (const { name: c, type } of columns) row[c] = to[reference.targets[reference.columns.indexOf(c)]!] ?? (/int/.test(type) ? undefined : Bun.randomUUIDv7())
      // a row that repeats the project of the one that it hangs on, without a connection of its own, repeats it here too
      if (to.project_id && table.columns.some((c) => c.name === 'project_id') && !table.references.some((r) => r.columns.includes('project_id'))) row.project_id = to.project_id
    }
    for (const column of table.columns) if (row[column.name] === undefined) row[column.name] = this.value(table, column, at, isPlain, row)
    this.rows.push({ table, row })
    return row
  }

  private word(table: Table, column: Column, row: Row): string {
    const word = `zq${(++count).toString(36)}qz`
    this.words.set(word, { table: table.name, column: column.name, row })
    return word
  }

  private value(table: Table, column: Column, variant: number, isPlain: boolean, row: Row): unknown {
    const { type } = column
    if (column.values) {
      const one = column.values[Math.floor(variant / 2) % column.values.length]!
      return type.endsWith('[]') ? [one] : one
    }
    if (/^(text|character varying|citext)$/.test(type)) {
      if (column.hex !== null) return Bun.SHA256.hash(`${table.name} ${column.name} ${variant} ${count++}`, 'hex').slice(0, column.hex).padEnd(column.hex, '0')
      const word = this.word(table, column, row)
      return /email/.test(column.name) ? `${word}@example.test` : word
    }
    if (type === 'jsonb' || type === 'json') {
      const word = this.word(table, column, row)
      const shape = this.options.shape?.(table.name, column.name, word, row)
      if (shape !== undefined) return shape
      return column.json === 'array' ? [{ text: word }] : { text: word }
    }
    if (/^(text|character varying)\[\]$/.test(type)) return [this.word(table, column, row)]
    // the first of a list
    if (/^(smallint|integer)\[\]$/.test(type)) return [0]
    if (type.endsWith('[]')) return []
    if (type === 'bytea' && this.options.sealed && column.name.endsWith('_encrypted') && !(isPlain && !column.required)) return this.options.sealed(this.word(table, column, row))
    if (isPlain && !column.required) return null
    if (type.startsWith('timestamp')) return new Date(Date.now() - 1000 * variant)
    switch (type) {
      case 'date': return '2026-12-29'
      case 'boolean': return Math.floor(variant / 2) % 2 === 0
      case 'uuid': return Bun.randomUUIDv7()
      case 'bytea': return new Uint8Array(32).fill(65 + variant)
      case 'inet': return '192.0.2.1'
      case 'cidr': return `192.0.2.${variant * 4}/30`
      case 'integer': case 'bigint': case 'smallint': case 'numeric': case 'real': case 'double precision': return variant + 1
      default: return null
    }
  }

  /** Makes the rows of all tables of an organisation; a row that the database refuses is in `refused`. */
  async fill(): Promise<void> {
    for (const table of this.ofOrg()) for (let at = 0; at < this.variants(table); at++) this.row(table.name, at)
    await this.admin.begin(async (tx) => {
      await tx`set local session_replication_role = 'replica'`
      // PostgreSQL refuses "on conflict" beside a unique key that is checked at the end of the transaction: there a row that is there already ends in an error
      const late = new Set(((await tx`select conrelid::regclass::text as t from pg_constraint where contype in ('u', 'p') and condeferrable`) as Array<{ t: string }>).map((r) => r.t))
      if (late.size > 0) await tx`set constraints all immediate`
      for (const { table, row } of this.rows) {
        if (table.name === 'organizations' || table.name === 'users') continue
        const columns = table.columns.filter((c) => row[c.name] !== undefined)
        const values = columns.map((c) => {
          const v = row[c.name]
          if (v === null) return null
          if (c.type === 'jsonb' || c.type === 'json') return JSON.stringify(v)
          if (Array.isArray(v)) return `{${v.map((one) => JSON.stringify(String(one))).join(',')}}`
          return v
        })
        const text = `insert into "${table.name}" (${columns.map((c) => `"${c.name}"`).join(', ')}) overriding system value values (${columns.map((c, i) => (c.type === 'json' || c.type === 'jsonb' ? `($${i + 1}::text)::${c.type}` : c.type.endsWith('[]') ? `($${i + 1}::text)::${c.type}` : `$${i + 1}`)).join(', ')})${late.has(table.name) ? '' : ' on conflict do nothing'} returning 1 as made`
        await tx.savepoint(async (sp) => {
          const made = (await sp.unsafe(text, values as never[])) as unknown[]
          if (made.length === 0) this.lost(row)
        }).catch((error: Error) => {
          this.lost(row)
          if (late.has(table.name) && /duplicate key/.test(error.message)) return
          this.refused.set(table.name, error.message)
        })
      }
    })
  }

  private lost(row: Row): void {
    for (const [word, one] of this.words) if (one.row === row) this.words.delete(word)
  }
}

/** Takes away what would refuse a row that only a test makes, but for the tables of `kept`, which the code under test writes itself. Only in a test's own database. */
export async function withoutChecks(admin: SQL, kept: readonly string[]): Promise<void> {
  await admin.unsafe(`do $$ declare c record; begin
    for c in select conrelid::regclass as t, conname from pg_constraint where contype = 'c' and connamespace = 'public'::regnamespace and conparentid = 0 and conislocal
        and not conrelid::regclass::text = any('{${kept.join(',')}}'::text[]) loop
      execute format('alter table %s drop constraint %I', c.t, c.conname);
    end loop;
    for c in select a.attrelid::regclass as t, a.attname as conname from pg_attribute a join pg_class r on r.oid = a.attrelid join pg_type y on y.oid = a.atttypid
      where r.relnamespace = 'public'::regnamespace and r.relkind in ('r', 'p') and not r.relispartition and a.attnum > 0 and not a.attisdropped and a.attnotnull and a.attgenerated = ''
        and y.typname in ('vector', 'halfvec', 'bit', 'tsvector', 'int4multirange') loop
      execute format('alter table %s alter column %I drop not null', c.t, c.conname);
    end loop;
  end $$`)
}

/**
 * Makes the rows of `Filler` ones that the product can work with: a row whose other row the database refused goes, and what is written next gets a
 * number that no row has. The deletions of the database run only on rows that hang together.
 */
export async function madeWhole(admin: SQL): Promise<void> {
  const references = (await admin`
    select c.conrelid::regclass::text as "from", c.confrelid::regclass::text as "to",
      array(select quote_ident(a.attname) from unnest(c.conkey) with ordinality k(n, i) join pg_attribute a on a.attrelid = c.conrelid and a.attnum = k.n order by k.i) as columns,
      array(select quote_ident(a.attname) from unnest(c.confkey) with ordinality k(n, i) join pg_attribute a on a.attrelid = c.confrelid and a.attnum = k.n order by k.i) as targets
    from pg_constraint c join pg_class r on r.oid = c.conrelid where c.contype = 'f' and c.connamespace = 'public'::regnamespace and c.conparentid = 0`) as Array<{ from: string; to: string; columns: string[]; targets: string[] }>
  const sequences = (await admin`select c.oid::regclass::text as name from pg_class c where c.relkind = 'S' and c.relnamespace = 'public'::regnamespace`) as Array<{ name: string }>
  await admin.begin(async (tx) => {
    await tx`set local session_replication_role = 'replica'`
    for (let gone = 1; gone > 0; ) {
      gone = 0
      for (const { from, to, columns, targets } of references) {
        const isSet = columns.map((c) => `r.${c} is not null`).join(' and ')
        const isThere = columns.map((c, i) => `o.${targets[i]} = r.${c}`).join(' and ')
        gone += ((await tx.unsafe(`delete from ${from} r where ${isSet} and not exists (select from ${to} o where ${isThere}) returning 1`)) as unknown[]).length
      }
    }
    for (const { name } of sequences) await tx.unsafe(`select setval('${name}', 1000000)`)
  })
}
