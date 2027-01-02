/**
 * One thing of each kind that the audit log calls by its name (#2522): whoever may not open it reads no name of it, through no door of the log: not of today, not
 * the one of before, not when it is deleted. Whoever may open it reads all of them.
 *
 * The kinds are read from the question itself (`calledNow`), and fill-every-table.ts makes a thing of each, with an unusual word in every text. So a kind that
 * comes later is in this test without a line here. Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { AuditEventsPage, AuditThings } from '@nexgile/platform-client'
import type { Person } from '../../../test/helpers/two-orgs.ts'
import { Filler, type FillOptions, madeWhole, readCatalogue, type Row, type Table, withoutChecks } from '../../privacy/__tests__/fill-every-table.ts'
import { accessWorld, type AccessWorld } from '../../studio/access/__tests__/access-world.ts'
import { sealAll } from '../sealer.ts'

setDefaultTimeout(300_000)

const SOURCES = join(import.meta.dir, '..')
/** The tables whose rows have a name in the log. People are called by their name for everybody who reads it. */
const KINDS = [...new Set(readdirSync(SOURCES).filter((file) => /^named.*\.ts$/.test(file)).flatMap((file) =>
  [...readFileSync(join(SOURCES, file), 'utf8').matchAll(/\bfrom (\w+) x\b/g)].map(([, table]) => table!)))].filter((table) => table !== 'users')
/** An unusual word of the filler, which is in no other text. */
const WORD = /zq[0-9a-z]+qz/g

let s: AccessWorld
let tables: Map<string, Table>
let [olivia, adam, eddie, ada] = [] as unknown as [Person, Person, Person, Person]
beforeAll(async () => {
  s = await accessWorld('every-name')
  ;({ owner: olivia, admin: adam, editor: eddie } = s.c.members.A as Record<'owner' | 'admin' | 'editor', Person>)
  // somebody who reads the log, and looks after nothing
  ada = await s.member('ada', 'viewer')
  await s.w.t.admin`update memberships set auditor = true where org_id = ${s.A} and user_id = ${ada.userId}`
  await withoutChecks(s.w.t.admin, ['audit_events', 'audit_names'])
  tables = await readCatalogue(s.w.t.admin)
})
afterAll(() => s?.close())

interface Thing { id: string; table: string; row: Row; /** Its words, with the column of each. */ words: Map<string, string> }
/** A thing of each of these kinds, all where `target` says, with an entry of the log about each. */
async function things(kinds: readonly string[], target: NonNullable<FillOptions['target']>, more: Partial<FillOptions> = {}): Promise<Map<string, Thing>> {
  const filler = new Filler(s.w.t.admin, tables, { orgId: s.A, userId: adam.userId, only: new Set(kinds), target, ...more })
  await filler.fill()
  expect(Object.fromEntries(filler.refused)).toEqual({})
  await madeWhole(s.w.t.admin)
  const found = new Map<string, Thing>()
  for (const [word, { table, column, row }] of filler.words) {
    if (!kinds.includes(table)) continue
    const id = String(row.id)
    if (!found.has(id)) found.set(id, { id, table, row, words: new Map() })
    found.get(id)!.words.set(word, column)
  }
  await entries(found.keys())
  return found
}
/** An entry about each of these, as the change that somebody makes now writes one. */
async function entries(ids: Iterable<string>): Promise<void> {
  const rows = { v: [...ids].map((id) => ({ id: Bun.randomUUIDv7(), target: id })) }
  await s.w.t.admin`
    insert into audit_events (id, org_id, occurred_at, actor_type, actor_id, action, target_type, target_id, outcome, details)
    select (v->>'id')::uuid, ${s.A}, now(), 'user', ${eddie.userId}, 'studio.text.deleted', 'thing', v->>'target', 'success', '{}'::jsonb from jsonb_array_elements((${rows}::jsonb) -> 'v') v`
}

const log = async (who: Person, path: string, query: Record<string, string>) => {
  const answer = await s.w.call(who, 'GET', `/api/v1/orgs/${s.A}/audit-events${path}?${new URLSearchParams(query)}`)
  if (answer.status !== 200) throw new Error(`${answer.status} ${answer.text.slice(0, 300)}`)
  return answer.body
}
/** The words that somebody reads on the pages of the log, for each thing: what it is called, and what it was called. */
async function onPages(who: Person, all: ReadonlyMap<string, Thing>): Promise<Map<string, Set<string>>> {
  const read = new Map<string, Set<string>>()
  for (let cursor: string | undefined; ; ) {
    const page = AuditEventsPage.parse(await log(who, '', { limit: '100', ...(cursor && { cursor }) }))
    for (const { target, names } of page.items) {
      if (!target || !all.has(target.id)) continue
      for (const word of JSON.stringify(names ?? {}).match(WORD) ?? []) read.set(target.id, (read.get(target.id) ?? new Set()).add(word))
    }
    if (!page.nextCursor) return read
    cursor = page.nextCursor
  }
}
/** The words in the whole file of the log. */
async function inFile(who: Person): Promise<Set<string>> {
  await sealAll(s.w.t.db, { budgetMs: 60_000 })
  // so many files an hour
  s.w.clock.now += 3_601_000
  const range = { from: new Date(Date.now() - 86_400_000).toISOString(), to: new Date(Date.now() + 86_400_000).toISOString() }
  const answer = await s.w.call(who, 'POST', `/api/v1/orgs/${s.A}/audit-events/export`, { format: 'csv', ...range, filters: {} })
  if (answer.status !== 200) throw new Error(`${answer.status} ${answer.text.slice(0, 300)}`)
  return new Set(answer.text.match(WORD))
}
/** What the field "What it happened to" finds for a word. */
const byWord = async (who: Person, word: string) => AuditThings.parse(await log(who, '/things', { q: word })).items.map(({ id }) => id)
const kindsOf = (all: ReadonlyMap<string, Thing>, ids: Iterable<string>) => [...new Set([...ids].map((id) => all.get(id)!.table))].sort()

/** What `insider` reads, and `outsiders` may not: through each door, of today, after each got another name, and after each is deleted. */
async function eachDoor(all: ReadonlyMap<string, Thing>, insider: Person, outsiders: readonly Person[]) {
  const theirs = (words: Iterable<string>) => [...words].filter((word) => [...all.values()].some((thing) => thing.words.has(word)))
  const nobodyElse = async (words: Iterable<string>, when: string) => {
    for (const who of outsiders) {
      expect([when, kindsOf(all, (await onPages(who, all)).keys())]).toEqual([when, []])
      expect([when, theirs(await inFile(who))]).toEqual([when, []])
      for (const word of words) expect([when, word, await byWord(who, word)]).toEqual([when, word, []])
    }
  }
  const whole = kindsOf(all, all.keys())
  // today: the insider reads the words of each name on the page and in the file, and finds the thing by them
  const now = await onPages(insider, all)
  expect(kindsOf(all, now.keys())).toEqual(whole)
  const called = new Map([...now].map(([id, words]) => [id, [...words]]))
  const old = [...called.values()].flat()
  expect(theirs(await inFile(insider)).sort()).toEqual([...new Set(old)].sort())
  for (const [id, words] of called) for (const word of words) expect([all.get(id)!.table, await byWord(insider, word)]).toEqual([all.get(id)!.table, [id]])
  await nobodyElse(old, 'today')

  // another name
  const fresh: string[] = []
  for (const [id, [first]] of called) {
    const word = first!
    const { table, words } = all.get(id)!
    const other = `zq${Bun.randomUUIDv7().replaceAll('-', '')}qz`
    fresh.push(other)
    await s.w.t.admin.unsafe(`update "${table}" set "${words.get(word)!}" = replace("${words.get(word)!}", $2, $3) where id = $1`, [id, word, other])
    words.set(other, words.get(word)!)
  }
  const then = await onPages(insider, all)
  const before = new Map([...called].map(([id, [word]]) => [id, then.get(id)?.has(word!) ?? false]))
  expect(kindsOf(all, [...then.keys()].filter((id) => [...then.get(id)!].some((word) => fresh.includes(word))))).toEqual(whole)
  await nobodyElse([...old, ...fresh], 'after another name')

  // deleted, each by itself: what hangs on another one goes with it or before it
  let left = [...called.keys()]
  let why = new Map<string, string>()
  for (let was = -1; was !== left.length; ) {
    was = left.length
    why = new Map()
    for (const id of left) await s.w.t.admin.unsafe(`delete from "${all.get(id)!.table}" where id = $1`, [id]).catch((error: Error) => why.set(id, `${all.get(id)!.table}: ${error.message}`))
    left = left.filter((id) => why.has(id))
  }
  expect([...why.values()]).toEqual([])
  const gone = await onPages(insider, all)
  await nobodyElse([...old, ...fresh], 'after it is deleted')
  return { withoutNameOfBefore: kindsOf(all, [...before].filter(([, has]) => !has).map(([id]) => id)), withoutNameWhenGone: whole.filter((kind) => !kindsOf(all, gone.keys()).includes(kind)) }
}

describe('Studio', () => {
  test('the things of a project that not everybody may open', async () => {
    const project = await s.project('Dismissals')
    await s.shut(project, [[adam, 'manage']])
    const unit = (await s.ok(olivia, 'POST', '/units', { name: 'Works council', parentId: null })).unit.id as string
    const kinds = KINDS.filter((table) => /^(studio|org)_/.test(table))
    const all = await things(kinds, (_from, { table }) => (table === 'studio_projects' ? { id: project } : table === 'org_units' ? { id: unit } : null))
    const inProject = new Map([...all].filter(([, { row }]) => row.project_id === project))
    expect(kindsOf(all, inProject.keys())).toEqual(['studio_releases', 'studio_test_sets'])
    // a release never gets another name, and goes with its project only
    expect(await eachDoor(inProject, adam, [olivia, ada])).toEqual({ withoutNameOfBefore: ['studio_releases'], withoutNameWhenGone: ['studio_releases'] })
  })
})
