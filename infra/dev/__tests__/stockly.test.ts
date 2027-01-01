/**
 * Stockly, the made-up database (AFD-5, #1357). Its lists say what is true about it: which tables there are, which
 * columns point to which table, what was planted as wrong. Other tests hold their results against these lists, so
 * every entry is measured here in a real PostgreSQL, and the database is searched for wrong things that are not on
 * the list.
 *
 * The tests with a database start a cluster of their own in a temporary folder and stop it at the end. They are
 * skipped on a machine without PostgreSQL 16.
 */
import { afterAll, beforeAll, describe, expect, setSystemTime, test } from 'bun:test'
import { SQL } from 'bun'
import { spawnSync } from 'node:child_process'
import { chmodSync, mkdtempSync, rmSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { type Cluster, clusterOwner, clusterUrl, ensureDatabases, makeCluster, startCluster, stopCluster } from '../../../scripts/agents-dev/cluster.ts'
import { locatePostgres, postgresBinCandidates } from '../../../scripts/cloud-dev/local-postgres.ts'
import { createLedgerly } from '../fake-business/ledgerly.ts'
import {
  installStockly,
  isStockly,
  NotStockly,
  notThisMachine,
  STOCKLY_DAY,
  STOCKLY_LINKS,
  STOCKLY_LOGINS,
  STOCKLY_MARK,
  STOCKLY_MOVES_SEEN,
  STOCKLY_OBJECTS,
  STOCKLY_ODD,
  STOCKLY_OUTSIDE,
  STOCKLY_PERSON_SETTING,
  STOCKLY_RETURN_WITHOUT_SHIPMENT,
  STOCKLY_TWO_MEANINGS,
  STOCKLY_WRONG,
  type StocklyLink,
  stocklySql,
  stocklyUrl,
} from '../fake-business/stockly.ts'

const ROOT = resolve(import.meta.dir, '..', '..', '..')
const FILE = join(ROOT, 'infra', 'dev', 'fake-business', 'stockly.ts')

/** A name as SQL spells it: `"gezählt am"`. */
const q = (name: string) => `"${name.replaceAll('"', '""')}"`
const sameSet = (a: readonly string[], b: readonly string[]) => expect([...a].sort()).toEqual([...b].sort())
const linkName = (l: Pick<StocklyLink, 'from' | 'to'>) => `${l.from.table}(${l.from.columns.join(', ')}) -> ${l.to.table}(${l.to.columns.join(', ')})`

describe('the lists of Stockly, without a database', () => {
  const tables = STOCKLY_OBJECTS.map(object => object.table)

  test('name each table once, and every other list speaks of tables of the first', () => {
    expect(new Set(tables).size).toBe(tables.length)
    for (const l of STOCKLY_LINKS) {
      expect(tables).toContain(l.from.table)
      expect(tables).toContain(l.to.table)
      expect(l.from.columns.length).toBe(l.to.columns.length)
      expect(l.found).toBeLessThanOrEqual(l.of)
      // A link is declared, or to be found, or it follows from another: never two of these
      expect(l.declared && l.implied).toBe(false)
    }
    expect(new Set(STOCKLY_LINKS.map(linkName)).size).toBe(STOCKLY_LINKS.length)
    for (const wrong of STOCKLY_WRONG) expect(tables).toContain(wrong.table)
    expect(new Set(STOCKLY_WRONG.map(wrong => wrong.id)).size).toBe(STOCKLY_WRONG.length)
    for (const outside of STOCKLY_OUTSIDE) expect(tables).toContain(outside.table)
    for (const odd of STOCKLY_ODD) expect(tables).toContain(odd.table)
    expect(tables).toContain(STOCKLY_TWO_MEANINGS.table)
  })

  test('hold what the issues that read Stockly ask for', () => {
    // ONT-2 #1388: links with a key and without one, names that need quotes, two schemas with the same names, a view on a view, two columns together
    expect(STOCKLY_LINKS.filter(l => l.declared).length).toBe(16)
    expect(STOCKLY_LINKS.filter(l => !l.declared && !l.implied).length).toBe(14)
    expect(STOCKLY_LINKS.filter(l => !l.implied && l.from.columns.length === 2).length).toBe(2)
    expect(tables).toContain('public."T_LAGPL"')
    expect(tables).toContain('public."Inventur Zählung"')
    for (const name of ['shipments', 'shipment_lines']) expect(tables.filter(table => table.endsWith(`.${name}`)).length).toBe(2)
    expect(STOCKLY_OBJECTS.filter(object => object.kind === 'view').length).toBe(2)
    expect(STOCKLY_OBJECTS.filter(object => object.rows === 0).map(object => object.table)).toEqual(['public.price_changes'])
    // ONT-5 #1391: one planted thing at least for each of its checks, and a link that is right for 99% of the rows
    for (const kind of ['no_partner', 'two_partners', 'key_twice', 'mostly_empty', 'always_same', 'stale']) expect(STOCKLY_WRONG.some(wrong => wrong.kind === kind)).toBe(true)
    const almost = STOCKLY_LINKS.find(l => l.from.table === 'public.shipment_lines' && l.to.table === 'public.shipments')
    expect((almost?.found ?? 0) / (almost?.of ?? 1)).toBe(0.99)
    // KDL-1 #1396: a table and a column that the reader may not read
    expect(STOCKLY_OBJECTS.filter(object => object.hidden).map(object => [object.table, object.hidden])).toEqual([
      ['public.suppliers', ['bank_account']],
      ['public.payroll', 'table'],
    ])
  })

  test('the SQL is the same each time, names only made-up people and carries the mark', () => {
    const sql = stocklySql()
    expect(stocklySql()).toBe(sql)
    const addresses = sql.match(/[\w.+-]+@[\w.-]+/g) ?? []
    expect(addresses.length).toBeGreaterThan(600)
    // The repository is public and a queued mail goes out: an address ends in .test, which nobody owns
    expect(addresses.filter(address => !address.endsWith('.test'))).toEqual([])
    expect(sql).toContain(`comment on schema public is '${STOCKLY_MARK}'`)
    // Nothing of today in it: the data has a fixed newest day, so on any other day it is the same
    for (const day of ['2026-12-20T12:00:00Z', '2027-01-01T00:00:01Z', '2031-05-05T05:05:05Z']) {
      setSystemTime(new Date(day))
      try {
        expect(stocklySql() === sql, day).toBe(true)
      } finally {
        setSystemTime()
      }
    }
    expect(STOCKLY_DAY).toBe('2026-12-20')
  })

  test('the address of a login is the address of the administrator with another name', () => {
    expect(stocklyUrl('postgres://nexgile@127.0.0.1:5443/stockly', 'reader')).toBe('postgres://stockly_reader@127.0.0.1:5443/stockly')
    expect(stocklyUrl('postgres://admin:a-word@127.0.0.1:5443/stockly', 'writer')).toBe('postgres://stockly_writer@127.0.0.1:5443/stockly')
    expect(stocklyUrl('postgres://admin:a-word@127.0.0.1:5443/stockly', 'owner', true)).toBe(`postgres://stockly_owner:${STOCKLY_LOGINS.owner.password}@127.0.0.1:5443/stockly`)
    // Made-up words that say so, so that nobody takes one for a real password
    for (const login of Object.values(STOCKLY_LOGINS)) expect(login.password).toMatch(/^made-up-stockly-[a-z]+-password$/)
  })

  test('an install is refused on staging and in production, before anything is connected', async () => {
    for (const name of ['staging', 'production']) {
      // Port 1: nothing listens there, so an install that went on would fail in another way
      const tried = await installStockly('postgres://nexgile@127.0.0.1:1/stockly', { NEXGILE_ENV: name }).then(
        () => null,
        (error: unknown) => error,
      )
      expect(tried).toBeInstanceOf(NotStockly)
      expect((tried as Error).message).toBe(`Stockly is for development and test only: no install with NEXGILE_ENV=${name}`)
    }
  })

  test('an install is for a database of this machine, and says why without showing the address', async () => {
    expect(notThisMachine('postgres://nexgile@127.0.0.1:5443/stockly')).toBeNull()
    expect(notThisMachine('postgresql://nexgile@localhost:5443/stockly')).toBeNull()
    expect(notThisMachine('postgres://nexgile@[::1]:5443/stockly')).toBeNull()
    const refused = ['postgres://someone:a-secret-word@db.example.test:5432/app', 'postgres://someone:a-secret-word@127.0.0.1.example.test/app', 'postgres://someone:a-secret-word@127.0.0.1:5443/app?host=db.example.test', 'postgres://someone:a-secret-word@127.0.0.1:5443/app?hostaddr=192.0.2.1', 'postgres://someone:a-secret-word@127.0.0.1:5443/app?port=5432', 'postgres://someone:a-secret-word@127.0.0.1:5443/app?service=prod', 'postgres://someone:a-secret-word@127.0.0.1:5443', 'postgres://someone:a-secret-word@127.0.0.1:5443/', 'https://someone:a-secret-word@127.0.0.1/app', 'a-secret-word']
    for (const address of refused) {
      const why = notThisMachine(address)
      expect(why).not.toBeNull()
      expect(why).not.toContain('a-secret-word')
      expect(why).not.toContain('example.test')
      // Refused before anything is connected: an answer comes at once
      const tried = await installStockly(address, {}).then(
        () => null,
        (error: unknown) => error,
      )
      expect(tried).toBeInstanceOf(NotStockly)
      expect((tried as Error).message).toBe(why as string)
    }
  })

  test('the file as a command: prints the SQL, refuses production, and says how it is called', () => {
    const run = (args: string[], env: Record<string, string> = {}) => spawnSync(process.execPath, [FILE, ...args], { encoding: 'utf8', env: { PATH: process.env.PATH ?? '', ...env } })
    const printed = run(['--print'])
    expect(printed.status).toBe(0)
    expect(printed.stdout.trimEnd()).toBe(stocklySql().trimEnd())
    for (const name of ['production', 'staging']) {
      const refused = run(['--install', 'postgres://nexgile@127.0.0.1:1/stockly'], { NEXGILE_ENV: name })
      expect(refused.status).toBe(1)
      expect(refused.stderr).toContain(`stockly: Stockly is for development and test only: no install with NEXGILE_ENV=${name}`)
    }
    for (const args of [[], ['--install'], ['--print', 'more'], ['--install', 'a', 'b'], ['--help']]) {
      const wrong = run(args)
      expect(wrong.status).toBe(2)
      expect(wrong.stderr).toContain('Usage: bun infra/dev/fake-business/stockly.ts')
    }
    const elsewhere = run(['--install', 'postgres://someone:a-secret-word@db.example.test:5432/app'])
    expect(elsewhere.status).toBe(1)
    expect(elsewhere.stderr).toContain('of this machine only')
    expect(elsewhere.stdout + elsewhere.stderr).not.toContain('a-secret-word')
    // No server at this port: a sentence, not a stack trace and not the address
    const nobody = run(['--install', 'postgres://someone:a-secret-word@127.0.0.1:1/app'])
    expect(nobody.status).toBe(1)
    expect(nobody.stderr).toContain('stockly: the install failed')
    expect(nobody.stdout + nobody.stderr).not.toContain('a-secret-word')
    expect(nobody.stderr).not.toContain('    at ')
  })
})

// ── With a real PostgreSQL ──────────────────────────────────────────────────────────────────────────────────────────

const located = locatePostgres(postgresBinCandidates(process.platform, process.env.PATH ?? ''))
let canRun = 'dir' in located
try {
  clusterOwner()
} catch {
  // root on a machine without the user `postgres`: PostgreSQL cannot run here
  canRun = false
}

function freePort(): Promise<number> {
  return new Promise((done, fail) => {
    const server = createServer()
    server.once('error', fail)
    server.listen(0, '127.0.0.1', () => {
      const address = server.address()
      server.close(() => done(typeof address === 'object' && address ? address.port : 0))
    })
  })
}

describe.skipIf(!canRun)('Stockly in a real PostgreSQL', () => {
  let folder = ''
  let cluster: Cluster | null = null
  let port = 0
  const clients: SQL[] = []
  /** A connection of its own, so that a setting of one test never reaches another. */
  function connect(login: keyof typeof STOCKLY_LOGINS | 'admin', database = 'stockly'): SQL {
    const admin = clusterUrl(port, database)
    const sql = new SQL(login === 'admin' ? admin : stocklyUrl(admin, login), { max: 1, connectionTimeout: 15 })
    clients.push(sql)
    return sql
  }
  let admin: SQL
  const rows = async <T = Record<string, unknown>>(sql: SQL, text: string): Promise<T[]> => [...((await sql.unsafe(text)) as T[])]
  const one = async <T = Record<string, unknown>>(sql: SQL, text: string): Promise<T> => (await rows<T>(sql, text))[0] as T
  /** The SQLSTATE that PostgreSQL answers a statement with, or 'done' when it was carried out. */
  const refusal = (sql: SQL, text: string): Promise<string> =>
    sql.unsafe(text).then(
      () => 'done',
      (error: { errno?: string }) => String(error.errno),
    )
  const DENIED = '42501'

  /** One text for everything that is in the database: the rows of every table, the tables, the rights, the rules. */
  async function everything(sql: SQL): Promise<string> {
    const parts: string[] = []
    for (const object of STOCKLY_OBJECTS) {
      const { sum } = await one<{ sum: string }>(sql, `select md5(coalesce(string_agg(t::text, '|' order by t::text), '')) as sum from ${object.table} t`)
      parts.push(`${object.table} ${sum}`)
    }
    const catalog = await rows<{ line: string }>(
      sql,
      `select concat_ws(' ', 'table', n.nspname, c.relname, c.relkind, pg_get_userbyid(c.relowner), c.relrowsecurity, c.relacl) as line from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname in ('public', 'archive')
       union all select concat_ws(' ', 'column', n.nspname, c.relname, a.attname, format_type(a.atttypid, a.atttypmod), a.attnotnull, a.attacl) from pg_attribute a join pg_class c on c.oid = a.attrelid join pg_namespace n on n.oid = c.relnamespace where n.nspname in ('public', 'archive') and a.attnum > 0 and not a.attisdropped
       union all select concat_ws(' ', 'rule', schemaname, tablename, policyname, roles, cmd, qual, with_check) from pg_policies
       union all select concat_ws(' ', 'key', n.nspname, c.relname, p.conname, pg_get_constraintdef(p.oid)) from pg_constraint p join pg_class c on c.oid = p.conrelid join pg_namespace n on n.oid = c.relnamespace where n.nspname in ('public', 'archive')
       union all select concat_ws(' ', 'view', schemaname, viewname, definition) from pg_views where schemaname in ('public', 'archive')
       union all select concat_ws(' ', 'schema', nspname, pg_get_userbyid(nspowner), nspacl, obj_description(oid, 'pg_namespace')) from pg_namespace where nspname in ('public', 'archive')
       union all select concat_ws(' ', 'database', has_database_privilege('public', current_database(), 'TEMPORARY'), has_database_privilege('public', current_database(), 'CONNECT'))
       union all select concat_ws(' ', 'comment', n.nspname, c.relname, d.objsubid, d.description) from pg_description d join pg_class c on c.oid = d.objoid and d.classoid = 'pg_class'::regclass join pg_namespace n on n.oid = c.relnamespace where n.nspname in ('public', 'archive')
       order by 1`,
    )
    return [...parts, ...catalog.map(row => row.line)].join('\n')
  }
  let atStart = ''

  beforeAll(async () => {
    if (!('dir' in located)) return
    folder = mkdtempSync(join(tmpdir(), 'stockly-'))
    // As root the cluster runs as the user `postgres`, who has to reach the folder
    if (process.platform !== 'win32') chmodSync(folder, 0o755)
    port = await freePort()
    cluster = { binDir: located.dir, dir: join(folder, 'pg'), port, logFile: join(folder, 'pg.log'), owner: clusterOwner() }
    makeCluster(cluster, 'TMPDIR')
    startCluster(cluster)
    await ensureDatabases(port, ['stockly', 'second', 'other', 'archived'])
    // The first two installs of a new cluster at the same moment: both make the three logins
    await Promise.all([installStockly(clusterUrl(port, 'stockly')), installStockly(clusterUrl(port, 'second'))])
    admin = connect('admin')
    await admin.unsafe("set time zone 'UTC'")
    atStart = await everything(admin)
  }, 120_000)

  afterAll(async () => {
    for (const sql of clients) await sql.close().catch(() => {})
    if (cluster) stopCluster(cluster)
    if (folder) rmSync(folder, { recursive: true, force: true })
  }, 120_000)

  test('two installs at the same moment gave two databases that are the same', async () => {
    const second = connect('admin', 'second')
    await second.unsafe("set time zone 'UTC'")
    expect(await everything(second)).toBe(atStart)
    expect(atStart.split('\n').length).toBeGreaterThan(200)
  })

  test('has the tables and views of the list, with their rows, their keys and their owner', async () => {
    const found = await rows<{ name: string; kind: string; owner: string; statistics: number; key: string | null }>(
      admin,
      `select quote_ident(n.nspname) || '.' || quote_ident(c.relname) as name, c.relkind::text as kind, pg_get_userbyid(c.relowner) as owner, c.reltuples::int as statistics,
         (select string_agg(a.attname, ',' order by k.ord) from pg_constraint p cross join lateral unnest(p.conkey) with ordinality k(attnum, ord) join pg_attribute a on a.attrelid = p.conrelid and a.attnum = k.attnum where p.conrelid = c.oid and p.contype = 'p') as key
       from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname not in ('pg_catalog', 'information_schema', 'pg_toast') and c.relkind in ('r', 'v', 'm', 'p', 'f')`,
    )
    sameSet(
      found.map(row => `${row.name} ${row.kind === 'r' ? 'table' : row.kind === 'v' ? 'view' : row.kind}`),
      STOCKLY_OBJECTS.map(object => `${object.table} ${object.kind}`),
    )
    for (const object of STOCKLY_OBJECTS) {
      const inDatabase = found.find(row => row.name === object.table)
      expect(inDatabase?.owner).toBe(STOCKLY_LOGINS.owner.name)
      expect({ table: object.table, key: inDatabase?.key?.split(',') ?? null }).toEqual({ table: object.table, key: object.key })
      const { n } = await one<{ n: number }>(admin, `select count(*)::int as n from ${object.table}`)
      expect({ table: object.table, rows: n }).toEqual({ table: object.table, rows: object.rows })
      // A reader that does not count a big table takes this number
      if (object.kind === 'table') expect({ table: object.table, statistics: inDatabase?.statistics }).toEqual({ table: object.table, statistics: object.rows })
      if (object.identity) {
        const { different } = await one<{ different: number }>(admin, `select count(*)::int as different from (select distinct ${object.identity.map(q).join(', ')} from ${object.table}) t`)
        expect({ table: object.table, different }).toEqual({ table: object.table, different: object.rows })
        const { empty } = await one<{ empty: number }>(admin, `select count(*)::int as empty from ${object.table} where ${object.identity.map(column => `${q(column)} is null`).join(' or ')}`)
        expect({ table: object.table, empty }).toEqual({ table: object.table, empty: 0 })
      }
      // The columns that the list names are there
      const columns = (await rows<{ attname: string }>(admin, `select attname::text from pg_attribute where attrelid = '${object.table.replaceAll("'", "''")}'::regclass and attnum > 0 and not attisdropped`)).map(row => row.attname)
      for (const column of [...(object.key ?? []), ...(object.identity ?? []), ...object.personal, ...(object.time ? [object.time] : []), ...(Array.isArray(object.hidden) ? object.hidden : [])]) expect(columns).toContain(column)
    }
  })

  test('nothing but the declared keys says what identifies a row', async () => {
    // A unique index would give away the key of a table that is said to have none
    const unique = await rows<{ name: string; main: boolean }>(admin, "select quote_ident(n.nspname) || '.' || quote_ident(c.relname) as name, i.indisprimary as main from pg_index i join pg_class c on c.oid = i.indrelid join pg_namespace n on n.oid = c.relnamespace where n.nspname in ('public', 'archive')")
    sameSet(
      unique.map(row => row.name),
      STOCKLY_OBJECTS.filter(object => object.key).map(object => object.table),
    )
    expect(unique.filter(row => !row.main)).toEqual([])
    expect(STOCKLY_OBJECTS.filter(object => object.kind === 'table' && !object.key).map(object => object.table)).toEqual(['public.shipment_lines', 'public."T_LAGPL"'])
  })

  test('a part of the identity alone does not identify a row, where the list names two columns', async () => {
    // Otherwise a draft with a shorter key would be as right as the list
    for (const object of STOCKLY_OBJECTS.filter(o => o.kind === 'table' && o.identity && o.identity.length > 1)) {
      for (const column of object.identity ?? []) {
        const { different } = await one<{ different: number }>(admin, `select count(distinct ${q(column)})::int as different from ${object.table}`)
        expect({ table: object.table, column, alone: different < object.rows }).toEqual({ table: object.table, column, alone: true })
      }
    }
  })

  test('declares exactly the foreign keys that the list calls declared', async () => {
    const declared = await rows<{ name: string }>(
      admin,
      `select quote_ident(fn.nspname) || '.' || quote_ident(f.relname) || '(' ||
         (select string_agg(a.attname, ', ' order by k.ord) from unnest(c.conkey) with ordinality k(attnum, ord) join pg_attribute a on a.attrelid = c.conrelid and a.attnum = k.attnum) || ') -> ' ||
         quote_ident(tn.nspname) || '.' || quote_ident(t.relname) || '(' ||
         (select string_agg(a.attname, ', ' order by k.ord) from unnest(c.confkey) with ordinality k(attnum, ord) join pg_attribute a on a.attrelid = c.confrelid and a.attnum = k.attnum) || ')' as name
       from pg_constraint c join pg_class f on f.oid = c.conrelid join pg_namespace fn on fn.oid = f.relnamespace join pg_class t on t.oid = c.confrelid join pg_namespace tn on tn.oid = t.relnamespace where c.contype = 'f'`,
    )
    sameSet(
      declared.map(row => row.name),
      STOCKLY_LINKS.filter(l => l.declared).map(linkName),
    )
  })

  /** How many rows of a link have a value, find a partner, and find more than one. */
  async function measure(l: StocklyLink): Promise<{ of: number; found: number; twice: number }> {
    const filled = l.from.columns.map(column => `f.${q(column)} is not null`).join(' and ')
    const partners = `(select count(*) from ${l.to.table} t where ${l.from.columns.map((column, i) => `t.${q(l.to.columns[i] as string)} = f.${q(column)}`).join(' and ')})`
    return one(admin, `select count(*) filter (where ${filled})::int as of, count(*) filter (where ${filled} and ${partners} >= 1)::int as found, count(*) filter (where ${filled} and ${partners} > 1)::int as twice from ${l.from.table} f`)
  }

  test('every link of the list finds as many partners as the list says', async () => {
    for (const l of STOCKLY_LINKS) expect({ link: linkName(l), ...(await measure(l)) }).toEqual({ link: linkName(l), of: l.of, found: l.found, twice: l.twice })
  })

  test('the wrong things of the kinds "no partner" and "two partners" are the planted ones, and no other', async () => {
    const withoutPartner = STOCKLY_LINKS.filter(l => l.found < l.of)
    const planted = STOCKLY_WRONG.filter(wrong => wrong.kind === 'no_partner')
    sameSet(
      withoutPartner.map(l => `${l.from.table} ${l.from.columns.join(',')}`),
      planted.map(wrong => `${wrong.table} ${wrong.columns.join(',')}`),
    )
    for (const wrong of planted) {
      const l = withoutPartner.find(candidate => candidate.from.table === wrong.table && candidate.from.columns.join(',') === wrong.columns.join(',')) as StocklyLink
      expect({ id: wrong.id, count: wrong.count, of: wrong.of }).toEqual({ id: wrong.id, count: l.of - l.found, of: l.of })
      const column = q(wrong.columns[0] as string)
      const lost = await rows<{ value: string }>(admin, `select f.${column}::text as value from ${l.from.table} f where f.${column} is not null and not exists (select 1 from ${l.to.table} t where t.${q(l.to.columns[0] as string)} = f.${column})`)
      sameSet(lost.map(row => row.value), wrong.values ?? [])
    }
    // What is written wrong is near a right value: the same letters in small, a space in front
    const lines = STOCKLY_WRONG.flatMap(wrong => (wrong.kind === 'no_partner' ? (wrong.values ?? []) : []))
    expect(lines).toContain('sh-000050')
    expect(lines).toContain('sku-1004')
    expect(lines).toContain(' SKU-1007')

    const twoPartners = STOCKLY_WRONG.filter(wrong => wrong.kind === 'two_partners')
    sameSet(
      STOCKLY_LINKS.filter(l => l.twice > 0).map(l => `${l.from.table} ${l.from.columns.join(',')} ${l.twice} ${l.of}`),
      twoPartners.map(wrong => `${wrong.table} ${wrong.columns.join(',')} ${wrong.count} ${wrong.of}`),
    )
    const shared = await rows<{ vat_number: string; ids: string }>(admin, 'select vat_number, string_agg(id::text, \',\' order by id) as ids from suppliers where vat_number is not null group by vat_number having count(*) > 1')
    expect(shared).toEqual([{ vat_number: twoPartners[0]?.values?.[0] as string, ids: '7,12' }])
  })

  test('one line of a shipment is there twice, and no other key that is meant is there twice', async () => {
    const without = STOCKLY_OBJECTS.filter(object => object.identity === null)
    const planted = STOCKLY_WRONG.filter(wrong => wrong.kind === 'key_twice')
    expect(without.map(object => object.table)).toEqual(planted.map(wrong => wrong.table))
    for (const wrong of planted) {
      const key = wrong.columns.map(q).join(', ')
      const twice = await rows<{ shipment_id: string; line_no: number; n: number; quantities: number }>(admin, `select ${key}, count(*)::int as n, count(distinct quantity)::int as quantities from ${wrong.table} group by ${key} having count(*) > 1`)
      expect(twice).toEqual([{ shipment_id: wrong.values?.[0] as string, line_no: 2, n: wrong.count, quantities: 2 }])
      expect((await one<{ n: number }>(admin, `select count(*)::int as n from ${wrong.table}`)).n).toBe(wrong.of)
    }
  })

  /** The columns of each table of the list, in their order. */
  async function columnsOf(table: string): Promise<string[]> {
    return (await rows<{ attname: string }>(admin, `select attname::text from pg_attribute where attrelid = '${table.replaceAll("'", "''")}'::regclass and attnum > 0 and not attisdropped order by attnum`)).map(row => row.attname)
  }

  test('one column is empty in almost every row, and no other is', async () => {
    const mostlyEmpty: string[] = []
    for (const object of STOCKLY_OBJECTS.filter(o => o.kind === 'table' && o.rows > 0)) {
      const columns = await columnsOf(object.table)
      const counted = await one<Record<string, number>>(admin, `select ${columns.map((column, i) => `count(${q(column)})::int as c${i}`).join(', ')} from ${object.table}`)
      columns.forEach((column, i) => {
        const empty = object.rows - (counted[`c${i}`] as number)
        if (empty / object.rows >= 0.9) mostlyEmpty.push(`${object.table} ${column} ${empty} ${object.rows}`)
      })
    }
    sameSet(
      mostlyEmpty,
      STOCKLY_WRONG.filter(wrong => wrong.kind === 'mostly_empty').map(wrong => `${wrong.table} ${wrong.columns.join(',')} ${wrong.count} ${wrong.of}`),
    )
    // And the one return without a shipment is an empty field, not a wrong value
    expect(await rows(admin, 'select id from returns where shipment_id is null')).toEqual([{ id: STOCKLY_RETURN_WITHOUT_SHIPMENT }])
  })

  test('two columns say the same in every row, and no other two do', async () => {
    const alwaysSame: string[] = []
    for (const object of STOCKLY_OBJECTS.filter(o => o.kind === 'table' && o.rows > 0)) {
      const columns = await columnsOf(object.table)
      const pairs: Array<[string, string]> = []
      for (let a = 0; a < columns.length; a++) for (let b = a + 1; b < columns.length; b++) pairs.push([columns[a] as string, columns[b] as string])
      const counted = await one<Record<string, number>>(admin, `select ${pairs.map(([a, b], i) => `count(*) filter (where ${q(a)}::text is distinct from ${q(b)}::text)::int as p${i}`).join(', ')} from ${object.table}`)
      pairs.forEach(([a, b], i) => {
        if (counted[`p${i}`] === 0) alwaysSame.push(`${object.table} ${a},${b} ${object.rows}`)
      })
    }
    sameSet(
      alwaysSame,
      STOCKLY_WRONG.filter(wrong => wrong.kind === 'always_same').map(wrong => `${wrong.table} ${wrong.columns.join(',')} ${wrong.of}`),
    )
  })

  test('the newest row of each table is of the day the list says, and one table is years behind', async () => {
    const day = Date.parse(`${STOCKLY_DAY}T00:00:00Z`)
    const old: string[] = []
    for (const object of STOCKLY_OBJECTS.filter(o => o.time)) {
      const { newest } = await one<{ newest: string | null }>(admin, `select max(${q(object.time as string)})::date::text as newest from ${object.table}`)
      expect({ table: object.table, newest }).toEqual({ table: object.table, newest: object.newest ?? null })
      if (newest === null) continue
      // Nothing is newer than the day of the data
      expect(Date.parse(`${newest}T00:00:00Z`)).toBeLessThanOrEqual(day)
      if (day - Date.parse(`${newest}T00:00:00Z`) > 365 * 86_400_000) old.push(object.table)
    }
    const stale = STOCKLY_WRONG.filter(wrong => wrong.kind === 'stale')
    // The archive is old as well, and that is right: the list of objects says so
    sameSet(old, [...stale.map(wrong => wrong.table), 'archive.shipments'])
    expect(STOCKLY_OBJECTS.find(object => object.table === 'archive.shipments')?.note).toContain('An archive')
    for (const wrong of stale) expect(wrong.values).toEqual([STOCKLY_OBJECTS.find(object => object.table === wrong.table)?.newest as string])
  })

  test('the column that means two things: a supplier is a person or a company', async () => {
    const byType = await rows<{ type: number; n: number; with_vat: number }>(admin, 'select type::int as type, count(*)::int as n, count(vat_number)::int as with_vat from suppliers group by type order by type')
    expect(byType).toEqual([
      { type: 1, n: STOCKLY_TWO_MEANINGS.rows[1], with_vat: 0 },
      { type: 2, n: STOCKLY_TWO_MEANINGS.rows[2], with_vat: STOCKLY_TWO_MEANINGS.rows[2] },
    ])
    expect((await rows<{ name: string }>(admin, 'select name from suppliers where type = 1 order by id')).map(row => row.name)).toEqual([...STOCKLY_TWO_MEANINGS.people])
  })

  test('the odd values stand in the database as the list says', async () => {
    for (const odd of STOCKLY_ODD) {
      const found = await rows<{ value: string | null }>(admin, `select ${q(odd.column)}::text as value from ${odd.table} where ${odd.where}`)
      expect({ odd: `${odd.table}.${odd.column} ${odd.where}`, found }).toEqual({ odd: `${odd.table}.${odd.column} ${odd.where}`, found: [{ value: odd.as_text }] })
    }
    // More digits than a number of JavaScript keeps
    const big = STOCKLY_ODD[0]?.as_text as string
    expect(String(Number(big))).not.toBe(big)
  })

  test('the columns that point to Ledgerly name its customers and invoices, and the customer is the one of the invoice', async () => {
    const ledgerly = createLedgerly().state() as { customers: Array<{ id: string }>; invoices: Array<{ id: string; customerId: string }> }
    const customers = ledgerly.customers.map(customer => customer.id)
    const customerOf = new Map(ledgerly.invoices.map(invoice => [invoice.id, invoice.customerId]))
    expect(customers.length).toBe(6)
    expect(customerOf.size).toBe(12)
    const shipments = await rows<{ customer_no: string; invoice_no: string }>(admin, 'select customer_no, invoice_no from shipments')
    expect(shipments.length).toBe(100)
    for (const row of shipments) expect({ invoice: row.invoice_no, customer: row.customer_no }).toEqual({ invoice: row.invoice_no, customer: customerOf.get(row.invoice_no) as string })
    // Every invoice and every customer of Ledgerly has a shipment
    sameSet([...new Set(shipments.map(row => row.invoice_no))], [...customerOf.keys()])
    sameSet([...new Set(shipments.map(row => row.customer_no))], customers)
    for (const row of await rows<{ customer_no: string }>(admin, 'select distinct customer_no from archive.shipments')) expect(customers).toContain(row.customer_no)
    sameSet(
      STOCKLY_OUTSIDE.map(outside => `${outside.table}.${outside.column}`),
      ['public.shipments.customer_no', 'public.shipments.invoice_no', 'archive.shipments.customer_no'],
    )
  })

  test('the tables that somebody wrote down have comments, the old ones have none', async () => {
    const commented = (await rows<{ name: string }>(admin, "select quote_ident(n.nspname) || '.' || quote_ident(c.relname) as name from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname in ('public', 'archive') and obj_description(c.oid, 'pg_class') is not null")).map(row => row.name)
    for (const table of ['public.shipment_lines', 'public."T_LAGPL"', 'public."Inventur Zählung"', 'archive.shipments', 'archive.shipment_lines']) expect(commented).not.toContain(table)
    for (const table of ['public.products', 'public.suppliers', 'public.shipments', 'public.stock_moves']) expect(commented).toContain(table)
    expect((await one<{ mark: string }>(admin, "select obj_description('public'::regnamespace) as mark")).mark).toBe(STOCKLY_MARK)
  })

  test('the reader reads, and every attempt to write is refused', async () => {
    const reader = connect('reader')
    expect((await one<{ who: string }>(reader, 'select current_user::text as who')).who).toBe(STOCKLY_LOGINS.reader.name)
    for (const object of STOCKLY_OBJECTS.filter(o => !o.hidden)) expect(await refusal(reader, `select count(*) from ${object.table}`)).toBe('done')
    const attempts = [
      "insert into warehouses values ('WH-99', 'x', 'x', 'DE', 'UTC', '2026-01-01')",
      "update products set name = 'x'",
      'delete from returns',
      'truncate price_changes',
      "insert into stock_moves (warehouse_id, sku, quantity, reason, moved_at) values ('WH-01', 'SKU-1001', 1, 'count', now())",
      'delete from stock_moves',
      'delete from archive.shipment_lines',
      'create table public.mine (a integer)',
      'create table archive.mine (a integer)',
      'create temporary table mine (a integer)',
      'create schema mine',
      'drop table shipment_lines',
      'drop view v_low_stock',
      'alter table stock_moves disable row level security',
      "comment on table products is 'x'",
      'select * from products for update',
      `set role ${STOCKLY_LOGINS.owner.name}`,
      `set role ${STOCKLY_LOGINS.writer.name}`,
      `grant select on payroll to ${STOCKLY_LOGINS.reader.name}`,
    ]
    for (const attempt of attempts) expect({ attempt, answer: await refusal(reader, attempt) }).toEqual({ attempt, answer: DENIED })
    // And nothing changed
    expect(await everything(admin)).toBe(atStart)
  })

  test('the reader may not read the pay, and not the bank accounts of the suppliers', async () => {
    const reader = connect('reader')
    for (const attempt of ['select * from payroll', 'select count(*) from payroll', 'select grade from payroll', 'select bank_account from suppliers', 'select * from suppliers', 'select s from suppliers s', "select 1 from suppliers where bank_account like 'XX%'", 'select count(bank_account) from suppliers', 'select id from suppliers order by bank_account']) {
      expect({ attempt, answer: await refusal(reader, attempt) }).toEqual({ attempt, answer: DENIED })
    }
    const columns = await rows<{ column_name: string }>(reader, "select column_name::text from information_schema.column_privileges where table_name = 'suppliers' and grantee = current_user and privilege_type = 'SELECT'")
    sameSet(columns.map(row => row.column_name), ['id', 'name', 'type', 'country', 'vat_number', 'contact_name', 'contact_email', 'created_at'])
    expect((await rows(reader, 'select id, name, type, country, vat_number, contact_name, contact_email, created_at from suppliers')).length).toBe(12)
    // The administrator sees that the column is there and filled
    expect((await one<{ n: number }>(admin, 'select count(bank_account)::int as n from suppliers')).n).toBe(12)
  })

  test('the reader sees the moves of the warehouse of the person it reads for, and none without a person', async () => {
    const reader = connect('reader')
    const count = () => one<{ n: number }>(reader, 'select count(*)::int as n from stock_moves').then(row => row.n)
    expect(await count()).toBe(0)
    for (const [person, seen] of Object.entries(STOCKLY_MOVES_SEEN)) {
      // As a program does it for one question: the setting lives as long as the transaction
      const inside = await reader.begin(async tx => {
        await tx`select set_config(${STOCKLY_PERSON_SETTING}, ${person}, true)`
        const [counted] = (await tx`select count(*)::int as n, count(distinct warehouse_id)::int as warehouses from stock_moves`) as Array<{ n: number; warehouses: number }>
        return counted
      })
      expect({ person, n: inside?.n }).toEqual({ person, n: seen })
      expect(inside?.warehouses).toBe(seen === 600 ? 4 : seen === 0 ? 0 : 1)
      // After the transaction the next question starts with no person
      expect(await count()).toBe(0)
    }
    // The warehouse is the one of the table `staff`
    const mine = await reader.begin(async tx => {
      await tx.unsafe("set local stockly.person = 'member@acme.test'")
      return [...((await tx`select distinct warehouse_id from stock_moves`) as Array<{ warehouse_id: string }>)]
    })
    expect(mine).toEqual([{ warehouse_id: 'WH-01' }])
    // Words that are no person of the table, and words that try to be SQL
    for (const person of ['', ' ', 'OWNER@ACME.TEST', 'owner@acme.test ', '%', "x' or '1'='1", 'member@acme.test; owner@acme.test', 'viewer@globex.test']) {
      const seen = await reader.begin(async tx => {
        await tx`select set_config(${STOCKLY_PERSON_SETTING}, ${person}, true)`
        const [counted] = (await tx`select count(*)::int as n from stock_moves`) as Array<{ n: number }>
        return counted?.n
      })
      expect({ person, seen }).toEqual({ person, seen: 0 })
    }
    // In a transaction that may only read, the setting still works, and a write is refused twice over
    const readOnly = await reader.begin('read only', async tx => {
      await tx`select set_config(${STOCKLY_PERSON_SETTING}, ${'editor@acme.test'}, true)`
      const [counted] = (await tx`select count(*)::int as n from stock_moves`) as Array<{ n: number }>
      return counted?.n
    })
    expect(readOnly).toBe(150)
    // The rule holds for the sums as well: a view or a count gives away no row of another warehouse
    const sum = await reader.begin(async tx => {
      await tx`select set_config(${STOCKLY_PERSON_SETTING}, ${'lee@stockly.test'}, true)`
      return [...((await tx`select warehouse_id, count(*)::int as n from stock_moves group by warehouse_id`) as Array<{ warehouse_id: string; n: number }>)]
    })
    expect(sum).toEqual([{ warehouse_id: 'WH-03', n: 150 }])
  })

  test('only the logins of Stockly connect to it, and they connect to no other database that is closed like it', async () => {
    await admin.unsafe('create role somebody login')
    const connects = (login: string, database: string) => {
      const sql = new SQL(clusterUrl(port, database, login), { max: 1, connectionTimeout: 15 })
      clients.push(sql)
      return refusal(sql, 'select 1')
    }
    expect(await connects('somebody', 'stockly')).toBe(DENIED)
    expect(await connects('somebody', 'second')).toBe(DENIED)
    // The same login gets into a database that nobody closed: so it is the install that keeps it out
    expect(await connects('somebody', 'postgres')).toBe('done')
    for (const login of Object.values(STOCKLY_LOGINS)) expect({ login: login.name, answer: await connects(login.name, 'stockly') }).toEqual({ login: login.name, answer: 'done' })
  })

  test('the writer has more rights than a reader needs, and the database shows it', async () => {
    const rights = await rows<{ login: string; may_write: number; may_create: boolean; may_temp: boolean }>(
      admin,
      `select r.rolname::text as login,
         (select count(*)::int from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname in ('public', 'archive') and c.relkind = 'r' and (has_table_privilege(r.oid, c.oid, 'INSERT') or has_table_privilege(r.oid, c.oid, 'UPDATE') or has_table_privilege(r.oid, c.oid, 'DELETE') or has_table_privilege(r.oid, c.oid, 'TRUNCATE'))) as may_write,
         has_schema_privilege(r.oid, 'public', 'CREATE') as may_create, has_database_privilege(r.oid, current_database(), 'TEMPORARY') as may_temp
       from pg_roles r where r.rolname in ('${STOCKLY_LOGINS.reader.name}', '${STOCKLY_LOGINS.writer.name}') order by 1`,
    )
    const tables = STOCKLY_OBJECTS.filter(object => object.kind === 'table').length
    expect(rights).toEqual([
      { login: STOCKLY_LOGINS.reader.name, may_write: 0, may_create: false, may_temp: false },
      { login: STOCKLY_LOGINS.writer.name, may_write: tables, may_create: true, may_temp: true },
    ])
    // None of the three is an administrator of the server
    const strong = await rows(admin, "select rolname from pg_roles where rolname like 'stockly_%' and (rolsuper or rolcreaterole or rolcreatedb or rolbypassrls or rolreplication)")
    expect(strong).toEqual([])
  })

  test('the writer changes rows, a new install brings back what Stockly starts with', async () => {
    const writer = connect('writer')
    expect((await one<{ n: number }>(writer, 'select count(*)::int as n from stock_moves')).n).toBe(600)
    for (const change of [
      "insert into warehouses values ('WH-99', 'New', 'Nowhere', 'DE', 'UTC', '2026-01-01')",
      "update products set name = 'changed' where sku = 'SKU-1001'",
      'delete from returns where id = 1',
      "insert into stock_moves (warehouse_id, sku, quantity, reason, moved_at) values ('WH-01', 'SKU-1001', 1, 'count', '2026-12-20 12:00:00+00')",
      'delete from shipment_lines where line_no = 3',
      'truncate valuations',
      'create table public.left_behind (a integer)',
      'insert into left_behind values (1)',
    ]) {
      expect({ change, answer: await refusal(writer, change) }).toEqual({ change, answer: 'done' })
    }
    // What the writer may not do either: it does not own the tables
    for (const attempt of ['drop table returns', 'alter table stock_moves disable row level security', 'create table archive.mine (a integer)']) expect({ attempt, answer: await refusal(writer, attempt) }).toEqual({ attempt, answer: DENIED })
    expect(await everything(admin)).not.toBe(atStart)

    // A reader is connected while the install runs: it is not cut off, and reads the new database afterwards
    const reader = connect('reader')
    expect((await one<{ n: number }>(reader, 'select count(*)::int as n from returns')).n).toBe(29)
    await installStockly(clusterUrl(port, 'stockly'))
    expect(await everything(admin)).toBe(atStart)
    expect((await one<{ n: number }>(reader, 'select count(*)::int as n from returns')).n).toBe(30)
    expect((await one<{ n: number }>(admin, "select count(*)::int as n from pg_class where relname = 'left_behind'")).n).toBe(0)
    // The numbers of the moves start at 1 again
    expect(await one<{ first: number; last: number }>(admin, 'select min(id)::int as first, max(id)::int as last from stock_moves')).toEqual({ first: 1, last: 600 })
  })

  test('an install that is cut off in the middle leaves the database as it was', async () => {
    // Somebody holds a table. The install has dropped the schema `archive` by then, and waits before it drops `public`
    const holder = connect('admin')
    await holder.unsafe('begin; lock table public.products in access exclusive mode')
    let waiting: number | undefined
    try {
      const install = installStockly(clusterUrl(port, 'stockly')).then(
        () => 'done',
        (error: { errno?: string }) => String(error.errno),
      )
      for (const until = Date.now() + 15_000; waiting === undefined && Date.now() < until; ) {
        waiting = (await rows<{ pid: number }>(admin, "select pid from pg_stat_activity where datname = 'stockly' and wait_event_type = 'Lock' and pid <> pg_backend_pid()"))[0]?.pid
        if (waiting === undefined) await Bun.sleep(50)
      }
      expect(waiting).toBeDefined()
      // The install is ended from outside, as when its program is stopped
      await admin.unsafe(`select pg_terminate_backend(${Number(waiting)})`)
      expect(await install).not.toBe('done')
    } finally {
      await holder.unsafe('rollback')
    }
    // Nothing of the half install stayed: the schema `archive` is there again
    expect(await everything(admin)).toBe(atStart)
  })

  test('a database with tables of somebody else is refused and stays as it is', async () => {
    const other = connect('admin', 'other')
    await other.unsafe("create table keep_me (a integer); insert into keep_me values (42); comment on schema public is 'mine'")
    const tried = await installStockly(clusterUrl(port, 'other')).then(
      () => null,
      (error: unknown) => error,
    )
    expect(tried).toBeInstanceOf(NotStockly)
    expect((tried as Error).message).toContain('1 table in the schemas public and archive that are not Stockly\'s')
    expect(await rows(other, 'select a from keep_me')).toEqual([{ a: 42 }])
    expect((await one<{ n: number }>(other, "select count(*)::int as n from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind = 'r'")).n).toBe(1)

    // Tables in a schema `archive` only: that schema would be replaced as well
    const archived = connect('admin', 'archived')
    await archived.unsafe('create schema archive; create table archive.old_letters (a integer); create sequence archive.numbers')
    const second = await installStockly(clusterUrl(port, 'archived')).then(
      () => null,
      (error: unknown) => error,
    )
    expect(second).toBeInstanceOf(NotStockly)
    expect((second as Error).message).toContain('2 tables in the schemas public and archive')
    expect((await one<{ n: number }>(archived, "select count(*)::int as n from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'archive'")).n).toBe(2)

    // Once the tables are gone, the same database takes Stockly, and a second install as well
    await archived.unsafe('drop schema archive cascade')
    await installStockly(clusterUrl(port, 'archived'))
    await installStockly(clusterUrl(port, 'archived'))
    await archived.unsafe("set time zone 'UTC'")
    expect(await everything(archived)).toBe(atStart)
  })

  test('a program can ask whether a database is Stockly', async () => {
    expect(await isStockly(stocklyUrl(clusterUrl(port, 'stockly'), 'reader'))).toBe(true)
    expect(await isStockly(clusterUrl(port, 'stockly'))).toBe(true)
    // Somebody else's database, a database that is not there, a login that is not there, a server that is not there
    expect(await isStockly(clusterUrl(port, 'other'))).toBe(false)
    expect(await isStockly(clusterUrl(port, 'postgres'))).toBe(false)
    expect(await isStockly(clusterUrl(port, 'no_such_database'))).toBe(false)
    expect(await isStockly(clusterUrl(port, 'stockly', 'no_such_login'))).toBe(false)
    expect(await isStockly('postgres://nexgile@127.0.0.1:1/stockly')).toBe(false)
  })

  test('the command installs it, and tells a database that is not Stockly without a stack trace', async () => {
    const run = (url: string) => spawnSync(process.execPath, [FILE, '--install', url], { encoding: 'utf8', env: { PATH: process.env.PATH ?? '' } })
    const done = run(clusterUrl(port, 'second'))
    expect(done.stdout).toContain('Stockly is installed.')
    expect(done.status).toBe(0)
    const refused = run(clusterUrl(port, 'other'))
    expect(refused.status).toBe(1)
    expect(refused.stderr).toContain("stockly: this database has 1 table in the schemas public and archive that are not Stockly's")
    expect(refused.stderr).not.toContain('    at ')
    // A login that may not make logins and schemas: a sentence
    const weak = run(stocklyUrl(clusterUrl(port, 'second'), 'reader'))
    expect(weak.status).toBe(1)
    expect(weak.stderr).toContain('stockly: the install failed')
    expect(weak.stderr).not.toContain('    at ')
  })
})
