/** The numbers of the migrations, without a database: two people can take the same number at the same moment, and then no test with a database runs. */
import { expect, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const FOLDER = join(import.meta.dir, '../../../migrations')
const files = readdirSync(FOLDER).sort()

test('every migration has a number of its own, without a gap', () => {
  expect(files.map((file) => file.slice(0, 5))).toEqual(files.map((_, i) => `${String(i + 1).padStart(4, '0')}_`))
})

/** The first migration that the rule below holds for. The ones before it are in databases already, and a migration never changes. */
const FIRST_IN_TWO = 271

/** Migrations that are in databases already without their line "-- few rows: …", and what it would say. A new one gets the line itself. */
const FEW_ROWS: Record<string, string> = {
  '0280_keys_that_are_needed.sql': 'whoever comes from a release has no row yet: `class_prints` is from 0257, which is in none',
  '0328_changes_since.sql': '`areas` has one row for each area of an installation',
  '0340_start_lists.sql': '`person_requests` has one row for each person who has asked for their data, and only the open ones are changed',
}

/**
 * The tables that a migration shuts for everybody, and the ones whose rows it goes through, each time without the tables that it makes itself.
 * A migration is one transaction: what it shuts stays shut until its last row is changed.
 */
function shutAndGoneThrough(sql: string): { shut: string[]; through: string[] } {
  const own = new Set<string>()
  const shut = new Set<string>()
  const through = new Set<string>()
  // without the bodies of functions, which run later, and without texts and comments
  const plain = sql.replace(/(\$\w*\$)[\s\S]*?\1/g, "''").replace(/--[^\n]*/g, ' ').replace(/'(?:[^']|'')*'/g, "''").toLowerCase()
  for (const statement of plain.split(';').map((each) => each.replace(/\s+/g, ' ').trim())) {
    const made = /^create table (?:if not exists )?([\w.]+)/.exec(statement)
    if (made) own.add(made[1]!)
    const changed = /^alter table (?:if exists )?(?:only )?([\w.]+)/.exec(statement) ?? /^create (?:or replace )?(?:constraint )?trigger .*? on ([\w.]+)/.exec(statement) 
    if (changed) shut.add(changed[1]!)
    // an index that is not built "concurrently" does both by itself
    const index = /^create (?:unique )?index (?!concurrently).*? on (?:only )?([\w.]+)/.exec(statement)
    if (index) {
      shut.add(index[1]!)
      through.add(index[1]!)
    }
    if (made || changed) for (const other of statement.matchAll(/\breferences ([\w.]+)/g)) shut.add(other[1]!)
    const rows = /^(?:with .*? )?update (?:only )?([\w.]+)/.exec(statement) ?? /^(?:with .*? )?delete from (?:only )?([\w.]+)/.exec(statement) ?? /^(?:with .*? )?insert into .*? from ([\w.]+)/.exec(statement)
    if (rows) through.add(rows[1]!)
  }
  const others = (names: Set<string>) => [...names].filter((name) => !own.has(name)).sort()
  return { shut: others(shut), through: others(through) }
}

test('a migration does not go through the rows of a table while it has shut one', () => {
  const both = files.filter((file) => Number(file.slice(0, 4)) >= FIRST_IN_TWO).flatMap((file) => {
    const sql = readFileSync(join(FOLDER, file), 'utf8')
    const { shut, through } = shutAndGoneThrough(sql)
    if (shut.length === 0 || through.length === 0 || /^-- few rows: \S/m.test(sql) || FEW_ROWS[file]) return []
    return [`${file} shuts ${shut.join(', ')} and then goes through ${through.join(', ')}. Every program waits meanwhile. Put the second into the migration after it, or say why it is quick in a line "-- few rows: …"`]
  })
  expect(both).toEqual([])
})

test('the rule finds the migrations that made programs wait, and lets the others through', () => {
  const of = (file: string) => shutAndGoneThrough(readFileSync(join(FOLDER, file), 'utf8'))
  expect(of('0149_files_of_area.sql')).toEqual({ shut: ['files', 'question_files', 'releases'], through: ['files', 'question_files'] })
  expect(of('0197_quality_kinds.sql')).toMatchObject({ shut: expect.arrayContaining(['quality_runs', 'runs']), through: expect.arrayContaining(['quality_runs']) })
  expect(of('0150_files_list_index.sql')).toEqual({ shut: [], through: [] })
  expect(of('0267_names_of_read_documents_go.sql')).toEqual({ shut: [], through: ['observations'] })
  expect(of('0127_counted_files.sql')).toMatchObject({ shut: expect.arrayContaining(['files']), through: expect.arrayContaining(['files']) })
  // what a function does later, and a table that the migration itself has made, make nobody wait
  expect(shutAndGoneThrough(`create table a (id text); insert into a select id from a; alter table a add b text; create function f() returns void language sql as $$ update runs set x = 1; $$;`)).toEqual({ shut: [], through: [] })
  expect(shutAndGoneThrough(`alter table runs add b text default 'update files set x'; -- update files\n`)).toEqual({ shut: ['runs'], through: [] })
})

/** A function that hands over what it did itself: by its name, and to which ones. */
const HANDS_OVER: Record<string, string> = { forget_case: '`forget_run_rows` and `forget_rest_of_runs`' }

/** The tables of which the body of a function changes or deletes rows. */
const changedBy = (body: string): Set<string> => new Set([...body.replace(/--[^\n]*/g, ' ').matchAll(/\b(?:delete from|update|insert into) (?:only )?(\w+)/gi)].map(([, table]) => table!.toLowerCase()))

test('a function that is written anew forgets nothing that it did before', () => {
  const before = new Map<string, { file: string; tables: Set<string> }>()
  const lost: string[] = []
  for (const file of files) {
    for (const [, name, , body] of readFileSync(join(FOLDER, file), 'utf8').matchAll(/create (?:or replace )?function (\w+)\s*\([^$]*?(\$\w*\$)([\s\S]*?)\2/gi)) {
      const tables = changedBy(body!)
      const last = before.get(name!)
      const gone = [...(last?.tables ?? [])].filter((table) => !tables.has(table))
      if (gone.length > 0 && !HANDS_OVER[name!]) lost.push(`${file} writes ${name} anew, as it was before ${last!.file}: nothing changes ${gone.join(', ')} any more. Begin with the newest one, or say in HANDS_OVER who does it now`)
      before.set(name!, { file, tables })
    }
  }
  // what 0337 has brought back
  expect(lost).toEqual(lost.filter((one) => one.startsWith('0333_danger_reports.sql writes forget_rest_of_runs anew')))
  expect(before.size).toBeGreaterThan(20)
})
