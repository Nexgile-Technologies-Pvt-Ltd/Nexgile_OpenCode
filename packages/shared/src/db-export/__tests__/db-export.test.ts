import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { countDifferences, DbExportError, dbExportFiles, decodeDbExport, objectPaths, readDbExport, type DbExportProblem, type DbObject } from '../index.ts'

/** What the five scripts wrote for the made-up shop in the real databases (`scripts/db-export/__tests__/db-export.container.ts`). */
const fixture = (name: string) => readFileSync(join(import.meta.dir, 'fixtures', `${name}.txt`), 'utf8').replace(/\r\n/g, '\n')
const DATABASES = ['oracle', 'sqlserver', 'postgresql', 'db2', 'mysql'] as const

const HEAD = '@@ {"format":"nexgile-db-export","version":1,"database":"oracle","server":"19.0","name":"SHOP","time":"2026-12-22T10:00:00Z"}'
const END = '@@ {"end":true}'
const exportOf = (...lines: string[]) => [HEAD, ...lines, END, ''].join('\n')
const problem = (text: string): DbExportProblem | undefined => {
  try {
    readDbExport(text)
  } catch (error) {
    if (error instanceof DbExportError) return error.code
    throw error
  }
}
const object = (name: string, more: Partial<DbObject> = {}): DbObject => ({ kind: 'table', schema: 'S', name, text: 'x', ...more })
const pathOf = (name: string, more: Partial<DbObject> = {}) => objectPaths([object(name, more)])[0]!

describe('what the five scripts write', () => {
  for (const name of DATABASES) {
    test(`${name}: every object that the catalogue counts, each in a file of its own`, () => {
      const read = readDbExport(fixture(name))
      expect(read.database).toBe(name)
      expect(countDifferences(read)).toEqual([])
      expect(read.missing).toEqual([])
      const files = dbExportFiles(read)
      expect(files.length).toBe(read.objects.length + 1)
      expect(files.map(f => f.path).filter(path => /^(?:sales|shop)\/triggers\/check_credit\.sql$/i.test(path)).length).toBe(1)
      for (const { path, text } of files) {
        expect(path).toMatch(/^[^/]+(?:\/[^/]+\/[^/]+\.sql|\.json)$/)
        expect(path).not.toMatch(/[<>:"|?*\\\n]/)
        expect(text.endsWith('\n')).toBe(true)
        expect(text).not.toMatch(/^[|]/m)
      }
    })
  }

  test('a trigger keeps its lines, its comments and its letters', () => {
    const files = dbExportFiles(readDbExport(fixture('oracle')))
    const lines = files.find(f => f.path === 'SALES/triggers/CHECK_CREDIT.sql')!.text.split('\n')
    expect(lines[0]).toBe('create or replace trigger check_credit before insert on orders for each row')
    expect(lines[4]).toBe('  -- an order over the credit is refused, é 日本')
    // an empty line in the middle is a line of the source
    expect(lines[6]).toBe('')
    expect(lines[7]).toBe("  if :new.total > c then raise_application_error(-20001, 'over the credit'); end if;")
  })

  test('the manifest says the server, the time, the counts and what is not readable', () => {
    const manifest = JSON.parse(dbExportFiles(readDbExport(fixture('sqlserver'))).at(-1)!.text)
    expect(manifest).toMatchObject({ format: 'nexgile-db-export', version: 1, database: 'sqlserver', name: 'shop', missing: [], unreadable: [{ path: 'sales/procedures/secret.sql', reason: 'encrypted' }] })
    expect(manifest.counts.trigger).toBe(1)
    expect(manifest.inside.column).toBe(11)
    expect(dbExportFiles(readDbExport(fixture('sqlserver'))).find(f => f.path === 'sales/procedures/secret.sql')!.text).toBe('-- procedure sales.secret: not readable (encrypted)\n')
  })

  test('two runs differ in the time of the manifest and in nothing else', () => {
    const text = fixture('postgresql')
    const later = text.replace(/"time" : "[^"]+"/, '"time" : "2027-01-01T00:00:00Z"')
    expect(later).not.toBe(text)
    const [a, b] = [dbExportFiles(readDbExport(text)), dbExportFiles(readDbExport(later))]
    expect(b.slice(0, -1)).toEqual(a.slice(0, -1))
    expect(b.at(-1)!.text.replace(/"time": "[^"]+"/, '')).toBe(a.at(-1)!.text.replace(/"time": "[^"]+"/, ''))
  })
})

describe('reading', () => {
  test('a text that is no export, an empty one, a newer one, half of one and a damaged one are refused, each by its name', () => {
    expect(problem('')).toBe('not_an_export')
    expect(problem('create table a (b int);\n')).toBe('not_an_export')
    expect(problem('@@ {"format":"other"}\n')).toBe('not_an_export')
    expect(problem(HEAD.replace('"oracle"', '"access"'))).toBe('not_an_export')
    expect(problem(HEAD.replace('"version":1', '"version":2'))).toBe('newer_version')
    expect(problem(HEAD)).toBe('cut_off')
    expect(problem([HEAD, '@@ {"kind":"table","schema":"S","name":"A"}', '|create table a ('].join('\n'))).toBe('cut_off')
    expect(problem(exportOf('@@ {"kind":'))).toBe('damaged')
    expect(problem(exportOf('@@ [1]'))).toBe('damaged')
    expect(problem(exportOf('@@ {"kind":"table"}'))).toBe('damaged')
  })

  test('a line of an object’s text without its mark, as a mail program leaves it, is never left out in silence', () => {
    const table = '@@ {"kind":"table","schema":"S","name":"A"}'
    expect(problem(exportOf(table, '|create table a (', 'b int,', '|c int);'))).toBe('damaged')
    expect(problem(exportOf(table, 'create table a (', '|b int);'))).toBe('damaged')
    expect(problem(exportOf(table, '|create table a (b', 'int', '+eger);'))).toBe('damaged')
    // what a tool prints between two statements stays a message, also one that nobody knows
    const { objects } = readDbExport(exportOf(table, '|create table a (', '', '|b int);', '', '(2 rows affected)', '@@ {"kind":"view","schema":"S","name":"V"}', '|create view v'))
    expect(objects.map(({ text }) => text)).toEqual(['create table a (\nb int);', 'create view v'])
  })

  test('a long text of something else is given up on early', () => {
    const started = performance.now()
    expect(problem('select 1;\n'.repeat(3_000_000))).toBe('not_an_export')
    expect(performance.now() - started).toBeLessThan(1_000)
  })

  test('lines of any system, the byte order mark, UTF-16 and a line that the tool had to break', () => {
    const source = exportOf('@@ {"kind":"view","schema":"S","name":"Größe"}', '|create view "Größe" as', '|select 1', '+23', '+4 from t', '|', '|  ;')
    const text = 'create view "Größe" as\nselect 1234 from t\n\n  ;'
    expect(readDbExport(source).objects[0]).toEqual({ kind: 'view', schema: 'S', name: 'Größe', text })
    expect(readDbExport(`\ufeff${source.replaceAll('\n', '\r\n')}`).objects[0]!.text).toBe(text)
    const wide = new Uint8Array([0xff, 0xfe, ...new Uint8Array(Buffer.from(source, 'utf16le'))])
    expect(readDbExport(decodeDbExport(wide)).objects[0]!.text).toBe(text)
    expect(readDbExport(decodeDbExport(new TextEncoder().encode(source))).objects[0]!.text).toBe(text)
  })

  test('a control character that a script left in a name does not stop the reading', () => {
    expect(readDbExport(exportOf('@@ {"kind":"table","schema":"S","name":"a\u0001b\tc"}', '|x')).objects[0]!.name).toBe('a\u0001b\tc')
  })

  test('what a script says is missing, and what a tool prints for a statement that failed', () => {
    const { missing, objects } = readDbExport(exportOf(
      '@@ {"missing":"trigger","reason":"GRANT TRIGGER"}',
      'DB20000I  The SQL command completed successfully.', '',
      'DB21034E  The command was processed as an SQL statement because it was not a ', 'valid Command Line Processor command.  During SQL processing it returned:',
      'SQL0551N  The statement failed because the authorization ID does not have the ', 'required authorization.  Object: "SYSCAT.TRIGGERS".', 'SQLSTATE=42501', '',
      '@@ {"kind":"table","schema":"S","name":"A"}', '|create table a (b int);', 'ORA-00942: table or view does not exist',
    ))
    expect(missing).toEqual([
      { what: 'trigger', reason: 'GRANT TRIGGER' },
      { what: '', reason: 'SQL0551N The statement failed because the authorization ID does not have the required authorization. Object: "SYSCAT.TRIGGERS". SQLSTATE=42501' },
      { what: '', reason: 'ORA-00942: table or view does not exist' },
    ])
    expect(objects[0]!.text).toBe('create table a (b int);')
  })

  test('nothing after the end is read', () => {
    expect(readDbExport(`${exportOf('@@ {"kind":"table","schema":"S","name":"A"}', '|a')}@@ {"kind":"table","schema":"S","name":"B"}\n|b\n`).objects.length).toBe(1)
  })

  test('a number of objects that is not the catalogue’s is named, also a kind that is not there at all', () => {
    const read = readDbExport(exportOf('@@ {"kind":"table","schema":"S","name":"A"}', '|a', '@@ {"count":"table","objects":3}', '@@ {"count":"view","objects":1}', '@@ {"count":"column","inside":true,"objects":7}', '@@ {"count":"trigger","objects":null}'))
    expect(countDifferences(read)).toEqual([{ kind: 'table', written: 1, counted: 3 }, { kind: 'view', written: 0, counted: 1 }])
    expect(read.inside).toEqual({ column: 7 })
    expect(read.counts.trigger).toBeNull()
  })

  test('100,000 objects are read and laid out in seconds, one more is refused', () => {
    const one = (i: number) => `@@ {"kind":"table","schema":"S","name":"T${i}"}\n|create table t${i} (\n|  id int\n|);`
    const many = Array.from({ length: 100_000 }, (_, i) => one(i))
    const started = performance.now()
    expect(dbExportFiles(readDbExport(exportOf(...many))).length).toBe(100_001)
    expect(performance.now() - started).toBeLessThan(10_000)
    expect(problem(exportOf(...many, one(100_000)))).toBe('too_many_objects')
  })
})

describe('paths', () => {
  test('a plain name is the file’s name, in a folder of its schema and kind', () => {
    expect(pathOf('ORDERS')).toBe('S/tables/ORDERS.sql')
    expect(pathOf('Größe 日本')).toBe('S/tables/Größe 日本.sql')
    expect(pathOf('SHOP_API', { kind: 'package body' })).toBe('S/package-bodies/SHOP_API.sql')
    expect(pathOf('X', { kind: 'materialized view', schema: null })).toBe('_database/materialized-views/X.sql')
    expect(pathOf('SYS$NAME#1', { kind: 'index' })).toBe('S/indexes/SYS$NAME#1.sql')
  })

  test('no name leaves its folder, hides, or is one that a system refuses', () => {
    for (const name of ['..', '.', '../../etc/passwd', '/etc/passwd', 'C:\\x', 'a/b', '.git', 'CON', 'nul.txt', 'com1', 'a\nb', 'a\u0000b', 'trailing. ', ' ', '-rf', '🙂', '\ud800', 'x'.repeat(500), '😀'.repeat(80)]) {
      for (const path of [pathOf(name), pathOf('T', { schema: name })]) {
        const parts = path.split('/')
        expect(parts.length).toBe(3)
        for (const part of parts) {
          expect(part).not.toMatch(/^\.|^-|^ |[. ]$|[<>:"|?*\\\u0000-\u001f]/)
          expect(part).not.toMatch(/^(?:con|nul|com1)(?:\.|$)/i)
          expect(Buffer.byteLength(part)).toBeLessThan(255)
        }
        expect(path).toMatch(/~[0-9a-f]{8}/)
      }
    }
    expect(pathOf('T', { schema: '_database' })).toMatch(/^__database~[0-9a-f]{8}\//)
    // a folder of this name is never read as code
    for (const schema of ['node_modules', 'venv', 'Pods']) expect(pathOf('T', { schema })).toMatch(new RegExp(`^_${schema}~[0-9a-f]{8}/`))
  })

  test('two names never share a file, also where capitals make no difference', () => {
    const names = ['Orders', 'ORDERS', 'orders', 'a/b', 'a\\b', 'a:b', 'a_b']
    const paths = objectPaths(names.map(name => object(name)))
    expect(new Set(paths.map(path => path.toLowerCase())).size).toBe(names.length)
    // the same objects get the same paths again
    expect(objectPaths(names.map(name => object(name)))).toEqual(paths)
  })

  test('routines that share a name are told apart by their arguments, triggers by their table', () => {
    const same = [object('F', { kind: 'function', arguments: 'a integer' }), object('F', { kind: 'function', arguments: 'a text, b text' }), object('G', { kind: 'function', arguments: 'a text' }),
      object('T', { kind: 'trigger', on: 'A' }), object('T', { kind: 'trigger', on: 'B' }), object('F', { kind: 'function', arguments: 'a integer' })]
    expect(objectPaths(same)).toEqual(['S/functions/F(a integer).sql', 'S/functions/F(a text, b text).sql', 'S/functions/G.sql', 'S/triggers/T (A).sql', 'S/triggers/T (B).sql', expect.stringMatching(/^S\/functions\/F\(a integer\)~[0-9a-f]{8}\.sql$/)])
  })

  test('a text may be changed on its way into the file, and only there', () => {
    const read = readDbExport(exportOf('@@ {"kind":"table","schema":"S","name":"A"}', '|secret'))
    expect(dbExportFiles(read, (text, path) => `${path}:${text.length}`)[0]).toEqual({ path: 'S/tables/A.sql', text: 'S/tables/A.sql:6\n' })
    expect(read.objects[0]!.text).toBe('secret')
  })
})
