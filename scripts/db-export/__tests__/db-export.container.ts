/**
 * The export scripts against the real databases (DBR-1.1), each in its container: `bun run test:db-export`.
 *
 * It needs Docker and pulls large images, so no other suite runs it: `.github/workflows/db-export.yml` does when a
 * script or its reader changes. What the reader makes of the output is tested without a container, on the outputs that
 * this test keeps in `packages/shared/src/db-export/__tests__/fixtures/` when DB_EXPORT_KEEP is set.
 *
 * DB_EXPORT_DATABASES names the databases to run (all five without it), DB_EXPORT_IMAGE another image for the one named. DB_EXPORT_MANY also makes 20,000 objects in
 * PostgreSQL and MySQL and exports them; not in the others, whose terms do not let anyone publish such a number.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { join } from 'node:path'
import { countDifferences, dbExportFiles, readDbExport, type DbObject } from '@nexgile/shared/db-export'
import { DatabaseContainer, DATABASES, type DatabaseName } from './databases.ts'

const asked = (process.env.DB_EXPORT_DATABASES ?? '').split(/[\s,]+/).filter(Boolean) as DatabaseName[]
const FIXTURES = join(import.meta.dir, '../../../packages/shared/src/db-export/__tests__/fixtures')

/** What the made-up shop of each database has (`schemas/<database>.sql`): the counts are the test's own, not the script's. */
const HAS: Record<DatabaseName, { kinds: Record<string, number>; odd: { table: string; column: string }; inTheTables: Record<string, number> }> = {
  postgresql: {
    kinds: { table: 6, view: 1, 'materialized view': 1, sequence: 2, function: 3, procedure: 1, aggregate: 1, trigger: 1, type: 3, extension: 2, 'linked database': 1 },
    odd: { table: 'Tab|le\ntwo', column: '"Col ""x""" integer' }, inTheTables: { column: 13, key: 3, check: 2, index: 1 },
  },
  mysql: {
    kinds: { table: 4, view: 1, function: 1, procedure: 1, trigger: 1, 'scheduled job': 1, 'linked database': 1 },
    odd: { table: 'Odd "Nä`me', column: '`Col "x"` int' }, inTheTables: { column: 16, key: 4, check: 2, index: 3 },
  },
  sqlserver: {
    kinds: { table: 3, view: 1, function: 1, procedure: 2, trigger: 1, 'database trigger': 1, sequence: 1, synonym: 1, type: 2, 'linked database': 1, 'scheduled job': 1 },
    odd: { table: 'Odd "Näme', column: '[Col ]] "x" 1] int' }, inTheTables: { column: 11, key: 3, check: 2, index: 1 },
  },
  oracle: {
    kinds: { table: 4, view: 1, 'materialized view': 1, function: 1, package: 1, 'package body': 1, procedure: 1, trigger: 1, type: 1, sequence: 1, synonym: 1, 'linked database': 1, 'scheduled job': 1 },
    // Oracle counts NOT NULL as a check
    odd: { table: 'Odd Näme', column: '"Col x" NUMBER' }, inTheTables: { column: 13, key: 3, check: 5, index: 2 },
  },
  db2: {
    kinds: { table: 4, view: 1, 'materialized view': 1, function: 1, procedure: 4, module: 1, package: 1, 'package body': 1, trigger: 1, sequence: 1, synonym: 1, type: 2, variable: 1 },
    odd: { table: 'Odd "Näme', column: '"Col ""x""" integer' }, inTheTables: { column: 14, key: 3, check: 2, index: 2 },
  },
}
/** What the limited login may not see, and how the output says so. */
const LIMITED: Record<DatabaseName, { named: RegExp; stillThere: string }> = {
  postgresql: { named: /trigger.*permission denied for table pg_trigger/, stillThere: 'function' },
  mysql: { named: /trigger.*GRANT TRIGGER/, stillThere: 'table' },
  sqlserver: { named: /scheduled job.*SELECT permission was denied/, stillThere: 'trigger' },
  oracle: { named: /every object.*SELECT_CATALOG_ROLE/, stillThere: 'package' },
  db2: { named: /"SYSCAT\.TRIGGERS"/, stillThere: 'procedure' },
}
/** What the databases call a routine whose text nobody can read; PostgreSQL and MySQL have none. */
const ENCRYPTED: Partial<Record<DatabaseName, string>> = { sqlserver: 'encrypted', oracle: 'wrapped', db2: 'wrapped' }

const withoutTime = (text: string) => text.split('\n').filter(line => !line.includes('"nexgile-db-export"')).join('\n')
const find = (objects: DbObject[], kind: string, name: string) => objects.find(o => o.kind === kind && o.name.toLowerCase() === name)

for (const name of asked.length > 0 ? asked : (Object.keys(DATABASES) as DatabaseName[])) {
  describe(name, () => {
    let container: DatabaseContainer
    let first: { text: string; printed: string }

    beforeAll(async () => {
      container = await DatabaseContainer.start(name)
      first = await container.export('reader')
      if (process.env.DB_EXPORT_KEEP) await Bun.write(join(FIXTURES, `${name}.txt`), first.text)
    }, 15 * 60_000)
    afterAll(async () => { await container?.stop() }, 60_000)

    test('every object of the catalogue is written once, and the counts at the end say so', () => {
      const read = readDbExport(first.text)
      const kinds: Record<string, number> = {}
      for (const { kind } of read.objects) kinds[kind] = (kinds[kind] ?? 0) + 1
      expect(kinds).toEqual(HAS[name].kinds)
      expect(Object.fromEntries(Object.entries(read.counts).filter(([, n]) => n !== 0))).toEqual(HAS[name].kinds)
      expect(read.inside).toEqual(HAS[name].inTheTables)
      expect(countDifferences(read)).toEqual([])
      expect(read.missing).toEqual([])
      expect(read.server).toMatch(/\d/)
      expect(Math.abs(Date.now() - Date.parse(read.time))).toBeLessThan(15 * 60_000)
      expect(new Set(dbExportFiles(read).map(file => file.path)).size).toBe(read.objects.length + 1)
    })

    test('definitions are whole: the rule in the trigger, checks, keys, comments, letters of every kind', () => {
      const { objects } = readDbExport(first.text)
      const trigger = find(objects, 'trigger', 'check_credit')!
      expect(`${trigger.on}`.toLowerCase()).toBe('orders')
      const rule = name === 'postgresql' ? find(objects, 'function', 'check_credit')! : trigger
      expect(rule.text).toContain('-- an order over the credit is refused, é 日本')
      expect(rule.text).toContain('over the credit\'')
      expect(rule.text.trimEnd().split('\n').length).toBeGreaterThan(4)
      const orders = find(objects, 'table', 'orders')!.text.toLowerCase()
      expect(orders).toMatch(/state_known.*(?:open.*paid|paid.*open)/)
      expect(orders).toMatch(/orders_customer.*(?:foreign key)[\s\S]*references[\s\S]*customer[\s\S]*on delete cascade/)
      expect(orders).toContain('orders_state')
      expect(find(objects, 'table', 'customer')!.text).toContain('Who buys é')
      const odd = objects.find(o => o.kind === 'table' && o.name === HAS[name].odd.table)!
      expect(odd.text).toContain(HAS[name].odd.column)
      expect(odd.text).toContain('日本')
      // a text that looks like the end of the export is only a text
      expect(odd.text).toContain('@@ {"end":true}')
    })

    test('no row of a table, no address and no login of a linked database is in it', () => {
      expect(first.text).not.toContain('MARKED-ROW')
      expect(first.text).not.toContain('secret-host')
      expect(first.printed).not.toContain('MARKED-ROW')
    })

    test('an encrypted routine is named as not readable', () => {
      const { objects } = readDbExport(first.text)
      expect(objects.filter(o => o.unreadable !== undefined).map(o => [o.kind, o.name.toLowerCase(), o.unreadable!])).toEqual(ENCRYPTED[name] ? [['procedure', 'secret', ENCRYPTED[name]!]] : [])
      expect(first.text).not.toContain('HIDDEN-TEXT')
    })

    test('a second run writes the same bytes, except for the time', async () => {
      const second = await container.export('reader')
      expect(withoutTime(second.text)).toBe(withoutTime(first.text))
      expect(withoutTime(second.text).length).toBeGreaterThan(1_000)
    }, 120_000)

    test('a missing right is named and the rest is written', async () => {
      const { text } = await container.export('limited')
      const read = readDbExport(text)
      expect(read.missing.map(m => `${m.what}: ${m.reason}`).join('\n')).toMatch(LIMITED[name].named)
      expect(read.objects.some(o => o.kind === LIMITED[name].stillThere)).toBe(true)
      expect(text).not.toContain('MARKED-ROW')
    }, 120_000)

    test('it cannot change anything: its transaction is read-only, or its login has no right to write', async () => {
      const { database } = container
      const before = await container.rows()
      expect(before).toBeGreaterThan(0)
      if (database.readOnlyAfter) {
        // also as an administrator, who could write: a statement that writes is put behind the first line of the transaction
        const { text, printed } = await container.export('admin', script => {
          expect(script.split(database.readOnlyAfter!).length).toBe(2)
          return script.replace(database.readOnlyAfter!, `${database.readOnlyAfter}\n${name === 'oracle' ? 'set termout on' : ''}\n${database.write}`)
        })
        expect(printed + text).toMatch(database.refused)
      } else {
        const { stdout, stderr } = await container.runText('reader', database.write, 'query')
        expect(stdout + stderr).toMatch(database.refused)
      }
      expect(await container.rows()).toBe(before)
      expect(withoutTime((await container.export('reader')).text)).toBe(withoutTime(first.text))
    }, 180_000)

    test('only the schemas that were asked for', async () => {
      // MySQL's script reads the one database it is given
      if (name === 'mysql') return
      const only = (schemas: string) => (script: string) => {
        const changed = {
          postgresql: script.replace("\\set schemas ''", `\\set schemas ${schemas}`),
          sqlserver: script.replace(':setvar schemas ""', `:setvar schemas "${schemas}"`),
          oracle: script.replace("select '&1' a_schemas", `select '${schemas}' a_schemas`),
          db2: script.replace('set current path = system path;', `set current path = system path, ${schemas};`),
          mysql: script,
        }[name]
        expect(changed).not.toBe(script)
        return changed
      }
      const sales = name === 'oracle' || name === 'db2' ? 'NOPE,SALES' : 'nope,sales'
      const some = readDbExport((await container.export('reader', only(sales))).text)
      expect(new Set(some.objects.map(o => o.schema).filter(schema => schema !== null)).size).toBe(1)
      expect(countDifferences(some)).toEqual([])
      const none = readDbExport((await container.export('reader', only('nope'))).text)
      expect(none.objects.filter(o => o.schema !== null)).toEqual([])
    }, 180_000)

    test.skipIf(!process.env.DB_EXPORT_MANY || !DATABASES[name].many)('20,000 objects are written in under 10 minutes', async () => {
      await container.makeMany()
      const started = performance.now()
      const { text } = await container.export(name === 'mysql' ? 'admin' : 'reader')
      const seconds = (performance.now() - started) / 1_000
      const read = readDbExport(text)
      console.log(`${name}: ${read.objects.length} objects in ${seconds.toFixed(1)} s, ${(text.length / 1e6).toFixed(1)} MB`)
      expect(read.objects.length).toBeGreaterThan(20_000)
      expect(countDifferences(read)).toEqual([])
      expect(seconds).toBeLessThan(600)
    }, 20 * 60_000)
  })
}
