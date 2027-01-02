/**
 * A list that goes into a query as JSON is unpacked once: `= any(array(select … from jsonb_array_elements_text(…)))`. With
 * `in (select … from jsonb_array_elements_text(…))` PostgreSQL can choose to unpack it again for every row, and it does so while its
 * statistics do not know rows that were just written: 200 ids in 2,000 rows took more than a minute (docs/cloud/database.md).
 */
import { expect, test } from 'bun:test'
import { Glob } from 'bun'
import { join, resolve } from 'node:path'

const ROOT = resolve(import.meta.dir, '../../../..')
const FOLDERS = ['apps/platform-api/src', 'apps/agent-runtime/src', 'packages/agent-runtime/src']
// also as a piece of its own, which another query puts behind its `in`
const UNPACKED_FOR_EACH_ROW = /(?:\bin |fragment`)\(\s*select [^(),]+ from jsonb_array_elements/g
/** `p.id = coalesce(w.project_id, s.project_id)` in a join. */
const LOOKED_UP_BEHIND_COALESCE = /\b(?:on|and|where|or)\s+\(?\s*[a-z_][a-z0-9_]*\.(?:id|[a-z_]+_id)\s*=\s*coalesce\(\s*[a-z_][a-z0-9_]*\.[a-z_]+\s*,\s*[a-z_][a-z0-9_]*\.[a-z_]+\s*\)/g

/** Where `look` finds something in the code of the folders. */
async function foundIn(folders: readonly string[], look: (code: string) => number[]): Promise<string[]> {
  const found: string[] = []
  let read = 0
  for (const folder of folders) {
    for await (const path of new Glob('**/*.ts').scan({ cwd: join(ROOT, folder) })) {
      if (path.includes('__tests__') || path.endsWith('.test.ts')) continue
      read++
      const code = (await Bun.file(join(ROOT, folder, path)).text()).replace(/\/\*[\s\S]*?\*\//g, (comment) => comment.replace(/[^\n]/g, ' '))
      for (const index of look(code)) found.push(`${folder}/${path}:${code.slice(0, index).split('\n').length}`)
    }
  }
  expect(read).toBeGreaterThan(1000)
  return found
}

test('a list in a query is unpacked once', async () => {
  expect(await foundIn(FOLDERS, (code) => [...code.matchAll(UNPACKED_FOR_EACH_ROW)].map((m) => m.index))).toEqual([])
}, 60_000) // it reads thousands of files: one second alone, more than five beside other work

/** The `(` that is still open before `end`, or -1. */
function openBefore(code: string, end: number): number {
  let depth = 0
  for (let i = end - 1; i >= 0; i--) {
    if (code[i] === ')') depth++
    else if (code[i] === '(' && depth-- === 0) return i
  }
  return -1
}

/** Choices that hold at most so many rows, and that PostgreSQL may make again for each row that it changes. */
function chosenAgain(code: string): number[] {
  const found: number[] = []
  for (const { index } of code.matchAll(/\bfor (?:no key )?(?:update|share)\b/g)) {
    const open = openBefore(code, index)
    if (open < 0) continue
    const choice = code.slice(open + 1, index)
    if (/^\s*select\b/.test(choice) && /\blimit\b/.test(choice) && /(?:\bin|\bfrom|\busing|\bjoin|,)\s*$/.test(code.slice(Math.max(0, open - 20), open))) found.push(index)
  }
  return found
}

/**
 * `update … where id in (select … limit 5 for update skip locked)` takes everything that waits, and not five: for a table that was empty a
 * moment ago PostgreSQL makes the choice again for each row, and each time it skips what this statement has changed already.
 */
test('what a statement takes of many is chosen once', async () => {
  for (const wrong of ['where id in (select id from a order by b limit 5 for update skip locked)', 'update a set b = 1 from (select id from a limit ${most} for no key update) next'])
    expect(chosenAgain(wrong)).toHaveLength(1)
  for (const right of ['id = any(array(select id from a limit 5 for update skip locked))', 'with due as materialized (select id from a limit 5 for update)', 'id = (select id from a limit 1 for update)', 'id in (select id from a for update)'])
    expect(chosenAgain(right)).toEqual([])
  expect(await foundIn([...FOLDERS, 'packages/db/src'], chosenAgain)).toEqual([])
}, 60_000)

/**
 * Under row-level security PostgreSQL uses an index only for what cannot give a hidden row away, and it knows that of `=` and of `case`, but not of
 * `coalesce`: `w.id = coalesce(t.thread_of, t.id)` reads all rows of the organisation. `case when … is null then … else … end` says the same.
 */
test('what a join looks up by its id is not hidden behind coalesce', async () => {
  expect('join a on a.id = coalesce(b.a_id, c.id)'.match(LOOKED_UP_BEHIND_COALESCE)).toHaveLength(1)
  expect('join a on a.id = case when b.a_id is null then c.id else b.a_id end'.match(LOOKED_UP_BEHIND_COALESCE)).toBeNull()
  expect(await foundIn(FOLDERS, (code) => [...code.matchAll(LOOKED_UP_BEHIND_COALESCE)].map((m) => m.index))).toEqual([])
}, 60_000)

/** `m.user_id in (select org_unit_reached_by(m.org_id, …))`: a function that answers with a list of people, called with a column of the row that is looked at. */
const ASKED_FOR_EACH_ROW = /\b(?:org_unit_reached_by|people_with_own_right)\(\s*[a-z_][a-z0-9_]*\./g
test('who has a right somewhere is asked once, and not for each person', async () => {
  expect('in (select org_unit_reached_by(sp.org_id, sp.unit_id, 1::smallint))'.match(ASKED_FOR_EACH_ROW)).toHaveLength(1)
  expect('in (select org_unit_reached_by(${tx.orgId}::uuid, ${unitId}::uuid, 1::smallint))'.match(ASKED_FOR_EACH_ROW)).toBeNull()
  expect(await foundIn(FOLDERS, (code) => [...code.matchAll(ASKED_FOR_EACH_ROW)].map((m) => m.index))).toEqual([])
}, 60_000)
