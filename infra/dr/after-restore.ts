#!/usr/bin/env bun
/**
 * Brings a restored copy of the platform database up to what the world knows, before it takes the place of the database it replaces
 * (docs/runbooks/restore-database.md, step 5). The copy is from an earlier moment, but the runners of the time between still run, what was sent is
 * sent, and whoever lost their access must not have it again. `after-restore-rules.ts` says which tables, and what of them.
 *
 *   bun infra/dr/after-restore.ts --replaced <url> --restored <url> --since <ISO time> [--apply]
 *     [--with given] [--without <group,…>] [--except <table,…>] [--agree <table,…>]
 *
 * platform-api is stopped while it runs, and neither database is the one that `DATABASE_URL` of a running service names. Everything happens in one
 * transaction on the copy; the replaced database is only read. Without `--apply` the transaction is undone at the end, so that the numbers it prints
 * are those that `--apply` would reach. It prints names of tables and counts, never what a row holds, and never a connection URL.
 *
 * - `--since`: the moment the copy is from, as `restore-db.ts` printed it. Ten minutes are added before it.
 * - `--with given`: also what was given to people since (accounts, memberships, rights, tokens). Not by itself, because whoever did the damage may have
 *   given rights as well.
 * - `--without`, `--except`: leave out a group or a table, such as the one whose rows were damaged.
 * - `--agree`: a table that loses many rows (more than 20, and more than one in twenty) stops `--apply` until it is named here: the damage may be just
 *   that somebody deleted them.
 *
 * Exit 0 when it is done, 1 when it failed or stopped (the copy is as before), 2 on wrong usage.
 */
import { SQL } from 'bun'
import { AFTER_RESTORE_RULES, GROUP_WORDS, GROUPS, type Group, type Rule } from './after-restore-rules.ts'
import { readOptions, reportError } from './cli.ts'
import { DrError, safeUrl } from './provider.ts'

/** The clocks of two machines differ, and a transaction commits after its times were taken. */
const MARGIN_MS = 10 * 60_000
const MANY_ROWS = 20
const MANY_SHARE = 0.05
/** Rows that are read at once, and the characters that go over at once. */
const READ_ROWS = 2_000
const SEND_CHARS = 2_000_000

export interface AfterRestoreOptions {
  /** The database that is replaced (only read), and the copy that takes its place: URLs of an operator, whom row-level security does not filter. */
  replaced: string
  restored: string
  since: Date
  isApplied?: boolean
  with?: readonly Group[]
  without?: readonly Group[]
  except?: readonly string[]
  agree?: readonly string[]
  rules?: readonly Rule[]
}

export interface TableResult {
  table: string
  group: Group
  added: number
  changed: number
  /** Rows that say now that they ended, or whose role is lower. */
  ended: number
  removed: number
  /** Rows that the copy did not take: what they belong to was made since and is not in it, or something else has their place. */
  left: number
}

export interface AfterRestoreResult {
  tables: TableResult[]
  /** Rows made since in tables that nothing was taken from, for the people who have to hear of it. */
  lost: Array<{ table: string; rows: number }>
  /** Tables that lose many rows and were not agreed to. */
  tooMany: Array<{ table: string; rows: number; of: number }>
  /** Logins other than ours that still have a connection to the replaced database. */
  connected: string[]
  isApplied: boolean
}

interface Column {
  name: string
  type: string
  isKey: boolean
  /** An empty value in the key counts as one. */
  isLoose: boolean
  /** The database gives it, and no update may change it. */
  isNumbered: boolean
  sequence: string | null
}

type Sql = Pick<SQL, 'unsafe'>

const q = (name: string) => `"${name.replaceAll('"', '""')}"`
const list = (names: readonly string[], of = '') => names.map((n) => `${of}${q(n)}`).join(', ')
const literal = (text: string) => `'${text.replaceAll("'", "''")}'`

async function rowsOf<T>(sql: Sql, text: string, values: unknown[] = []): Promise<T[]> {
  return [...((await sql.unsafe(text, values)) as Iterable<T>)]
}
const countOf = async (sql: Sql, text: string): Promise<number> => Number((await rowsOf<{ n: string | number }>(sql, text))[0]?.n ?? 0)

/**
 * The columns that somebody writes (no generated ones), with the key and the sequence that gives their numbers. The key is the primary one, or the one
 * unique index that takes an empty value for a value as any other (`org_unit_rules`, whose rows may be of no unit).
 */
async function columnsOf(sql: Sql, table: string): Promise<Column[]> {
  const rows = await rowsOf<{ name: string; type: string; is_key: boolean; is_loose: boolean; is_numbered: boolean; sequence: string | null }>(
    sql,
    `select a.attname as name, format_type(a.atttypid, a.atttypmod) as type, coalesce(a.attnum = any(k.indkey), false) as is_key, not coalesce(k.indisprimary, true) as is_loose, a.attidentity = 'a' as is_numbered, pg_get_serial_sequence(quote_ident($1), a.attname) as sequence
     from pg_attribute a left join lateral (
       select i.indkey::smallint[] as indkey, i.indisprimary from pg_index i where i.indrelid = a.attrelid and (i.indisprimary or (i.indisunique and i.indnullsnotdistinct and i.indpred is null)) order by i.indisprimary desc limit 1
     ) k on true
     where a.attrelid = to_regclass(quote_ident($1)) and a.attnum > 0 and not a.attisdropped and a.attgenerated = '' order by a.attnum`,
    [table],
  )
  if (rows.length === 0) throw new DrError(`the table ${table} is not in the database`)
  return rows.map((r) => ({ name: r.name, type: r.type, isKey: r.is_key, isLoose: r.is_loose, isNumbered: r.is_numbered, sequence: r.sequence }))
}

/** The columns a rule needs of the replaced database. */
function wanted(rule: Rule, columns: readonly Column[]): Column[] {
  const isWhole = rule.rows === 'new' || rule.rows === 'all' || (rule.rows === 'changed' && !rule.columns)
  if (isWhole) return [...columns]
  const names = new Set([...(rule.columns ?? []), ...(rule.ends ?? []).flat(), ...Object.keys(rule.lowers ?? {})])
  const known = new Set(columns.map((c) => c.name))
  for (const n of names) if (!known.has(n)) throw new DrError(`the table ${rule.table} has no column ${n}`)
  return columns.filter((c) => c.isKey || names.has(c.name))
}

/** Every value travels as PostgreSQL writes it, so that nothing is rounded or turned on its way. */
async function bring(from: Sql, to: Sql, rule: Rule, columns: readonly Column[], since: Date): Promise<number> {
  // A look at all keys, for what is gone, or only at the rows that matter
  const isAll = rule.gone || rule.lowers !== undefined || (rule.rows !== undefined && rule.where === undefined)
  const ends = (rule.ends ?? []).map((e) => `${q(e[0]!)} >= $1`)
  const where = isAll ? '' : `where ${[...(rule.where ? [`(${rule.where})`] : []), ...ends].join(' or ')}`
  await to.unsafe('drop table if exists pg_temp.incoming')
  await to.unsafe(`create temp table incoming as select ${list(columns.map((c) => c.name))} from ${q(rule.table)} with no data`)
  await from.unsafe(
    `declare rows_of_it no scroll cursor for select jsonb_build_array(${columns.map((c) => `${q(c.name)}::text`).join(', ')})::text as line from ${q(rule.table)} ${where}`,
    where.includes('$1') ? [since.toISOString()] : [],
  )
  const put = `insert into pg_temp.incoming select ${columns.map((c, i) => `(l ->> ${i})::${c.type}`).join(', ')} from jsonb_array_elements($1::text::jsonb) l`
  let n = 0
  let waiting: string[] = []
  let chars = 0
  const send = async () => {
    if (waiting.length > 0) await to.unsafe(put, [`[${waiting.join(',')}]`])
    waiting = []
    chars = 0
  }
  for (;;) {
    const some = await rowsOf<{ line: string }>(from, `fetch ${READ_ROWS} from rows_of_it`)
    if (some.length === 0) break
    n += some.length
    for (const { line } of some) {
      waiting.push(line)
      chars += line.length
      if (chars >= SEND_CHARS) await send()
    }
  }
  await send()
  await from.unsafe('close rows_of_it')
  await to.unsafe('analyze pg_temp.incoming')
  return n
}

/**
 * One statement for every row that `choose` finds, as a whole or, when one of them is refused, row by row: what a row belongs to may not be in the copy,
 * and that must not keep the others out. `act` works on the row `it`.
 */
async function each(to: Sql, choose: string, act: string): Promise<{ done: number; left: number }> {
  await to.unsafe('drop table if exists pg_temp.outcome')
  await to.unsafe('create temp table outcome (done bigint not null, kept_out bigint not null)')
  await to.unsafe(`do $each$
declare
  it record;
  n bigint;
  done bigint := 0;
  kept_out bigint := 0;
begin
  for it in ${choose} loop
    begin
      ${act};
      get diagnostics n = row_count;
      done := done + n;
    exception when integrity_constraint_violation or raise_exception or insufficient_privilege then
      kept_out := kept_out + 1;
    end;
  end loop;
  insert into pg_temp.outcome values (done, kept_out);
end $each$`)
  const [r] = await rowsOf<{ done: string; kept_out: string }>(to, 'select done, kept_out from pg_temp.outcome')
  return { done: Number(r?.done ?? 0), left: Number(r?.kept_out ?? 0) }
}

async function inOneOrEach(to: Sql, statement: string, choose: string, act: string): Promise<{ done: number; left: number }> {
  await to.unsafe('savepoint whole')
  try {
    const done = await countOf(to, `with done as (${statement} returning 1) select count(*) as n from done`)
    await to.unsafe('release savepoint whole')
    return { done, left: 0 }
  } catch {
    await to.unsafe('rollback to savepoint whole')
    return each(to, choose, act)
  }
}

async function applyRule(to: Sql, rule: Rule, all: readonly Column[], had: ReadonlySet<string>): Promise<TableResult & { of: number }> {
  const t = q(rule.table)
  const result = { table: rule.table, group: rule.group, added: 0, changed: 0, ended: 0, removed: 0, left: 0, of: 0 }
  const keys = all.filter((c) => c.isKey).map((c) => c.name)
  if (keys.length === 0) throw new DrError(`the table ${rule.table} has no key`)
  const isEqual = all.some((c) => c.isKey && c.isLoose) ? 'is not distinct from' : '='
  const same = (a: string, b: string) => keys.map((k) => `${a}.${q(k)} ${isEqual} ${b}.${q(k)}`).join(' and ')
  const take = (r: { done: number; left: number }, as: 'added' | 'changed' | 'ended' | 'removed') => {
    result[as] += r.done
    result.left += r.left
  }

  if (rule.gone) {
    result.of = await countOf(to, `select count(*) as n from ${t}`)
    const isGone = `not exists (select 1 from pg_temp.incoming i where ${same('i', 't')})`
    take(await inOneOrEach(to, `delete from ${t} t where ${isGone}`, `select ${list(keys, 't.')} from ${t} t where ${isGone}`, `delete from ${t} t where ${same('t', 'it')}`), 'removed')
  }
  for (const set of rule.ends ?? []) {
    const first = q(set[0]!)
    const sets = (of: string) => set.map((c) => `${q(c)} = ${of}.${q(c)}`).join(', ')
    take(
      await inOneOrEach(
        to,
        `update ${t} t set ${sets('i')} from pg_temp.incoming i where ${same('t', 'i')} and t.${first} is null and i.${first} is not null`,
        `select i.* from pg_temp.incoming i join ${t} t on ${same('t', 'i')} where t.${first} is null and i.${first} is not null`,
        `update ${t} t set ${sets('it')} where ${same('t', 'it')}`,
      ),
      'ended',
    )
  }
  for (const [column, order] of Object.entries(rule.lowers ?? {})) {
    const rank = (of: string) => `array_position(array[${order.map(literal).join(', ')}]::text[], ${of}.${q(column)}::text)`
    take(
      await inOneOrEach(
        to,
        `update ${t} t set ${q(column)} = i.${q(column)} from pg_temp.incoming i where ${same('t', 'i')} and ${rank('i')} < ${rank('t')}`,
        `select i.* from pg_temp.incoming i join ${t} t on ${same('t', 'i')} where ${rank('i')} < ${rank('t')}`,
        `update ${t} t set ${q(column)} = it.${q(column)} where ${same('t', 'it')}`,
      ),
      'ended',
    )
  }
  if (rule.rows === 'changed' || rule.rows === 'all') {
    const names = rule.columns ?? all.filter((c) => !c.isKey && !c.isNumbered).map((c) => c.name)
    if (names.length > 0) {
      const sets = (of: string) => names.map((c) => `${q(c)} = ${of}.${q(c)}`).join(', ')
      const isOther = `(${names.map((c) => `t.${q(c)}::text`).join(', ')}) is distinct from (${names.map((c) => `i.${q(c)}::text`).join(', ')})`
      take(
        await inOneOrEach(
          to,
          `update ${t} t set ${sets('i')} from pg_temp.incoming i where ${same('t', 'i')} and ${isOther}`,
          `select i.* from pg_temp.incoming i join ${t} t on ${same('t', 'i')} where ${isOther}`,
          `update ${t} t set ${sets('it')} where ${same('t', 'it')}`,
        ),
        'changed',
      )
    }
  }
  if (rule.rows === 'new' || rule.rows === 'all') {
    const names = all.map((c) => c.name)
    const only = rule.onlyWithNew
    if (only && !had.has(only.table)) throw new DrError(`${rule.table} waits for the new rows of ${only.table}, which come before it`)
    const isNew = `not exists (select 1 from ${t} t where ${same('t', 'i')})${only ? ` and not exists (select 1 from pg_temp.${q(`had_${only.table}`)} h where h.id = i.${q(only.column)})` : ''}`
    const insert = `insert into ${t} (${list(names)}) overriding system value`
    take(await inOneOrEach(to, `${insert} select ${list(names, 'i.')} from pg_temp.incoming i where ${isNew}`, `select i.* from pg_temp.incoming i where ${isNew}`, `${insert} values (${list(names, 'it.')})`), 'added')
    for (const c of all) if (c.sequence) await to.unsafe(`select setval(${literal(c.sequence)}, greatest((select last_value from ${c.sequence}), (select coalesce(max(${q(c.name)}), 1) from ${t})))`)
  }
  return result
}

const SEAL = ['seq', 'prev_hash', 'hash', 'sealed_at'] as const

/** The audit log takes a row only unsealed, and a seal only once: first the rows, then their places in the chain, both exactly as they were. */
async function applyAudit(to: Sql, rule: Rule, all: readonly Column[]): Promise<TableResult & { of: number }> {
  const names = all.map((c) => c.name).filter((c) => !(SEAL as readonly string[]).includes(c))
  const isNew = 'not exists (select 1 from audit_events t where t.id = i.id)'
  const added = await inOneOrEach(
    to,
    `insert into audit_events (${list(names)}) select ${list(names, 'i.')} from pg_temp.incoming i where ${isNew}`,
    `select i.* from pg_temp.incoming i where ${isNew}`,
    `insert into audit_events (${list(names)}) values (${list(names, 'it.')})`,
  )
  const sets = SEAL.map((c) => `${c} = i.${c}`).join(', ')
  await to.unsafe(`update audit_events t set ${sets} from pg_temp.incoming i where t.id = i.id and t.seq is null and i.seq is not null`)
  return { table: rule.table, group: rule.group, added: added.done, changed: 0, ended: 0, removed: 0, left: added.left, of: 0 }
}

/** The release that a database is at, and when something was last written down in it. */
async function stateOf(sql: Sql): Promise<{ migrations: string; last: Date | null }> {
  const [m] = await rowsOf<{ n: string }>(sql, "select string_agg(id || ':' || sha256, ',' order by id) as n from schema_migrations")
  const [a] = await rowsOf<{ last: Date | null }>(sql, 'select max(occurred_at) as last from audit_events')
  return { migrations: m?.n ?? '', last: a?.last ? new Date(a.last) : null }
}

/** Rows made since, in the tables that nothing new was taken from. */
async function lostRows(from: Sql, since: Date, taken: ReadonlySet<string>): Promise<Array<{ table: string; rows: number }>> {
  const tables = await rowsOf<{ name: string }>(
    from,
    `select c.relname as name from pg_class c join pg_attribute a on a.attrelid = c.oid and a.attname = 'created_at' and a.atttypid = 'timestamptz'::regtype
     where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p') and c.relpersistence = 'p' order by 1`,
  )
  const out: Array<{ table: string; rows: number }> = []
  for (const { name } of tables) {
    if (taken.has(name)) continue
    const rows = Number((await rowsOf<{ n: string }>(from, `select count(*) as n from ${q(name)} where created_at >= $1`, [since.toISOString()]))[0]?.n ?? 0)
    if (rows > 0) out.push({ table: name, rows })
  }
  return out.sort((a, b) => b.rows - a.rows || (a.table < b.table ? -1 : 1))
}

export function chosenRules(o: Pick<AfterRestoreOptions, 'with' | 'without' | 'except' | 'agree' | 'rules'>): Rule[] {
  const rules = o.rules ?? AFTER_RESTORE_RULES
  const tables = new Set(rules.map((r) => r.table))
  for (const t of [...(o.except ?? []), ...(o.agree ?? [])]) if (!tables.has(t)) throw new DrError(`no rule takes anything from a table ${t}`, 2)
  const groups = new Set<Group>(GROUPS.filter((g) => (g !== 'given' || o.with?.includes(g)) && !o.without?.includes(g)))
  return rules.filter((r) => groups.has(r.group) && !o.except?.includes(r.table))
}

class Undo extends Error {}

export async function afterRestore(o: AfterRestoreOptions, print: (line: string) => void = () => {}): Promise<AfterRestoreResult> {
  const rules = chosenRules(o)
  const from = new SQL(o.replaced, { max: 1, connectionTimeout: 15 })
  const to = new SQL(o.restored, { max: 1, connectionTimeout: 15 })
  const result: AfterRestoreResult = { tables: [], lost: [], tooMany: [], connected: [], isApplied: false }
  try {
    await from.begin('isolation level repeatable read read only', async (old) => {
      const was = await stateOf(old)
      const [one] = await rowsOf<{ id: string }>(old, 'select system_identifier::text || current_database() as id from pg_control_system()').catch(() => [])
      result.connected = (
        await rowsOf<{ login: string }>(old, "select distinct usename as login from pg_stat_activity where datname = current_database() and backend_type = 'client backend' and usename <> current_user order by 1")
      ).map((r) => r.login)
      await to
        .begin(async (copy) => {
          const now = await stateOf(copy)
          const [other] = await rowsOf<{ id: string }>(copy, 'select system_identifier::text || current_database() as id from pg_control_system()').catch(() => [])
          if (one && other && one.id === other.id) throw new DrError('--replaced and --restored are the same database', 2)
          if (was.migrations !== now.migrations) throw new DrError('the two databases are not of the same release: bring the copy to the migrations of the replaced one first (packages/db/src/migrate.ts up)')
          if (was.last && now.last && now.last > was.last) throw new DrError('the copy is newer than the replaced database: --replaced and --restored are the wrong way round, or platform-api runs on the copy already')
          if (was.last && o.since > was.last) throw new DrError(`nothing was written down in the replaced database since ${o.since.toISOString()}: is this the time the copy is from?`)
          const since = new Date(o.since.getTime() - MARGIN_MS)

          const had = new Set(rules.flatMap((r) => (r.onlyWithNew ? [r.onlyWithNew.table] : [])))
          for (const table of had) await copy.unsafe(`create temp table ${q(`had_${table}`)} on commit drop as select id from ${q(table)}`)
          for (const rule of rules) {
            const all = await columnsOf(copy, rule.table)
            await bring(old, copy, rule, wanted(rule, all), since)
            const done = rule.table === 'audit_events' ? await applyAudit(copy, rule, all) : await applyRule(copy, rule, all, had)
            const { of, ...row } = done
            if (row.added + row.changed + row.ended + row.removed + row.left > 0) {
              result.tables.push(row)
              print(line(row))
            }
            if (row.removed > MANY_ROWS && row.removed > of * MANY_SHARE && !o.agree?.includes(rule.table)) result.tooMany.push({ table: rule.table, rows: row.removed, of })
          }
          await copy.unsafe('drop table if exists pg_temp.incoming, pg_temp.outcome')
          result.lost = await lostRows(old, o.since, new Set(rules.filter((r) => r.rows === 'new' || r.rows === 'all').map((r) => r.table)))
          if (!o.isApplied || result.tooMany.length > 0) throw new Undo()
        })
        .then(() => {
          result.isApplied = true
        })
        .catch((err: unknown) => {
          if (!(err instanceof Undo)) throw err
        })
    })
    return result
  } finally {
    await Promise.all([from.close(), to.close()].map((c) => c.catch(() => {})))
  }
}

function line(r: TableResult): string {
  const parts = ([['added', r.added], ['changed', r.changed], ['ended', r.ended], ['removed', r.removed], ['left out', r.left]] as const).filter(([, n]) => n > 0)
  return `${r.group.padEnd(8)} ${r.table.padEnd(34)} ${parts.map(([word, n]) => `${n} ${word}`).join(', ')}`
}

export const USAGE = `usage: bun infra/dr/after-restore.ts --replaced <url> --restored <url> --since <ISO time> [--apply]
  [--with given] [--without <group,...>] [--except <table,...>] [--agree <table,...>]
groups:
${GROUPS.map((g) => `  ${g.padEnd(8)} ${GROUP_WORDS[g]}`).join('\n')}`

function groupsOf(text: string | undefined, option: string): Group[] {
  const names = text ? text.split(',') : []
  for (const n of names) if (!(GROUPS as readonly string[]).includes(n)) throw new DrError(`${option} takes ${GROUPS.join(', ')}`, 2)
  return names as Group[]
}

export async function main(argv: string[], print: (line: string) => void = (l) => console.log(l)): Promise<number> {
  try {
    const o = readOptions(argv, { values: ['--replaced', '--restored', '--since', '--with', '--without', '--except', '--agree'], flags: ['--apply'] })
    const { '--replaced': replaced, '--restored': restored, '--since': sinceText } = o
    if (!replaced || !restored || !sinceText) throw new DrError('--replaced, --restored and --since are needed', 2)
    const since = new Date(sinceText)
    if (!/^\d{4}-\d{2}-\d{2}T.*(Z|[+-]\d{2}:\d{2})$/.test(sinceText) || Number.isNaN(since.getTime())) throw new DrError('--since is an ISO time with its zone, such as 2026-12-10T13:59:00Z', 2)
    if (safeUrl(replaced) === safeUrl(restored)) throw new DrError('--replaced and --restored are the same database', 2)
    const r = await afterRestore(
      { replaced, restored, since, isApplied: o['--apply'] === true, with: groupsOf(o['--with'], '--with'), without: groupsOf(o['--without'], '--without'), except: o['--except']?.split(','), agree: o['--agree']?.split(',') },
      print,
    )
    if (r.connected.length > 0) print(`warning: still connected to the replaced database: ${r.connected.join(', ')}. What they write from now on is lost`)
    const left = r.tables.reduce((n, t) => n + t.left, 0)
    if (left > 0) print(`${left} rows were left out: what they belong to was made since and is not in the copy${o['--with'] ? '' : ' (--with given brings the people and their rights)'}`)
    if (r.lost.length > 0) {
      print(`made since ${since.toISOString()} and not in the copy, for the people who have to do it again:`)
      for (const l of r.lost) print(`         ${l.table.padEnd(34)} ${l.rows}`)
    }
    if (r.tooMany.length > 0) {
      for (const t of r.tooMany) print(`${t.table} would lose ${t.rows} of its ${t.of} rows. If they were deleted rightly, name it in --agree; if that is the damage, in --except`)
      if (o['--apply']) {
        print('nothing was changed')
        return 1
      }
    }
    print(r.isApplied ? 'done: the copy is ready to take the place of the database' : 'nothing was changed: --apply does it')
    return 0
  } catch (err) {
    return reportError(err, print, USAGE)
  }
}

if (import.meta.main) process.exit(await main(Bun.argv.slice(2)))
