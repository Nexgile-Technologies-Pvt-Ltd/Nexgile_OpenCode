/**
 * One thing of each kind that the audit log calls by its name (#2522): whoever may not open it reads no name of it, through no door of the log: not of today, not
 * the one of before, not when it is deleted. Whoever may open it reads all of them.
 *
 * The kinds are read from the question itself (`calledNow`), and fill-every-table.ts makes a thing of each, with an unusual word in every text. So a kind that
 * comes later is in this test without a line here. Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { AuditEventsPage, AuditThings } from '@nexgile/platform-client'
import { callWith, mintToken, type MintedToken } from '../../../test/helpers/api-tokens.ts'
import type { Person } from '../../../test/helpers/two-orgs.ts'
import { OWN_ROLES_FLAG } from '../../authz/own-roles.ts'
import { Filler, type FillOptions, madeWhole, readCatalogue, type Row, type Table, type Word, withoutChecks } from '../../privacy/__tests__/fill-every-table.ts'
import { sweepPrivateAreas } from '../../specs/private-areas/leaving.ts'
import { accessWorld, type AccessWorld } from '../../studio/access/__tests__/access-world.ts'
import { KINDS_OF_SPECS } from '../named-in-specs.ts'
import { sealAll } from '../sealer.ts'

setDefaultTimeout(300_000)

const read = (path: string) => readFileSync(join(import.meta.dir, '..', path), 'utf8')
/** The tables of Studio, and of people, groups and units, whose rows have a name in the log. People are called by their name for everybody who reads it. */
const KINDS = [...new Set([...read('named.ts').matchAll(/\bfrom (\w+) x\b/g)].map(([, table]) => table!))].filter((table) => table !== 'users')
/** What has a name in the log of Specs, each with the table of its things. The first one of a kind counts, as in `NAMED_IN_SPECS`. */
const OF_SPECS = new Map<string, string>()
for (const source of ['named-in-specs.ts', '../specs/activity-about.ts'])
  for (const [, kind, from] of read(source).matchAll(/^ {2}(\w+): \(tx(?:, projectId)?\) => \(\{\s*from: tx\.fragment`([^`]*)`/gm))
    if (!OF_SPECS.has(kind!)) OF_SPECS.set(kind!, /^\w+$/.test(from!) ? from! : /\bfrom (\w+)/.exec(from!)![1]!)
/** An unusual word of the filler, which is in no other text. */
const WORD = /zq[0-9a-z]+qz/g

let s: AccessWorld
let tables: Map<string, Table>
/** A token sees what its person sees. One of the organisation belongs to nobody, whoever made it: it opens what every administrator may open. */
let [tokenOfAda, tokenOfNobody] = [] as unknown as [MintedToken, MintedToken]
let [olivia, adam, eddie, ada] = [] as unknown as [Person, Person, Person, Person]
beforeAll(async () => {
  s = await accessWorld('every-name')
  ;({ owner: olivia, admin: adam, editor: eddie } = s.c.members.A as Record<'owner' | 'admin' | 'editor', Person>)
  // somebody who reads the log, and looks after nothing
  ada = await s.member('ada', 'viewer')
  await s.w.t.admin`update memberships set auditor = true where org_id = ${s.A} and user_id = ${ada.userId}`
  tokenOfAda = await mintToken(s.w, s.A, ada, ['audit:read'])
  tokenOfNobody = await mintToken(s.w, s.A, adam, ['audit:read'], { service: 'admin' })
  await withoutChecks(s.w.t.admin, ['audit_events', 'audit_names'])
  tables = await readCatalogue(s.w.t.admin)
})
afterAll(() => s?.close())

interface Thing { id: string; table: string; row: Row }
/** Where each word of these things stands: a name can be made of those of several. What an earlier test left in the log has other words. */
const places = new Map<string, Word>()
/** A thing of each of these kinds, all where `target` says, with an entry of the log about each. */
async function things(kinds: readonly string[], target: NonNullable<FillOptions['target']>, more: Partial<FillOptions> = {}, isOne: (row: Row) => boolean = () => true): Promise<Map<string, Thing>> {
  const filler = new Filler(s.w.t.admin, tables, { orgId: s.A, userId: adam.userId, only: new Set(kinds), target, ...more })
  const rowsOf = async (table: string) => ((await s.w.t.admin.unsafe(`select to_jsonb(t) as row from "${table}" t where org_id = $1`, [s.A])) as Array<{ row: Row }>).map(({ row }) => ({ id: String(row.id ?? row.entry_id), table, row }))
  const known = new Set((await Promise.all(kinds.map(rowsOf))).flat().map(({ id }) => id))
  await filler.fill()
  expect(Object.fromEntries(filler.refused)).toEqual({})
  await madeWhole(s.w.t.admin)
  places.clear()
  for (const [word, place] of filler.words) places.set(word, place)
  const found = new Map((await Promise.all(kinds.map(rowsOf))).flat().filter(({ id, row }) => !known.has(id) && isOne(row)).map((thing) => [thing.id, thing]))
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

/** Somebody at the pages, or a program with a token. */
type Reader = Person | MintedToken
const ask = (who: Reader, method: string, path: string, body?: unknown) =>
  'headers' in who ? callWith(s.w, who, method, `/api/v1/orgs/${s.A}/audit-events${path}`, body) : s.w.call(who, method, `/api/v1/orgs/${s.A}/audit-events${path}`, body)
const log = async (who: Reader, path: string, query: Record<string, string>) => {
  const answer = await ask(who, 'GET', `${path}?${new URLSearchParams(query)}`)
  if (answer.status !== 200) throw new Error(`${answer.status} ${answer.text.slice(0, 300)}`)
  return answer.body
}
const wordsIn = (text: string): string[] => (text.match(WORD) ?? []).filter((word) => places.has(word))
/** The words that somebody reads on the pages of the log, for each thing: what it is called, and what it was called. */
async function onPages(who: Reader, all: ReadonlyMap<string, Thing>): Promise<Map<string, Set<string>>> {
  const read = new Map<string, Set<string>>()
  for (let cursor: string | undefined; ; ) {
    const page = AuditEventsPage.parse(await log(who, '', { limit: '100', ...(cursor && { cursor }) }))
    for (const { target, names } of page.items) {
      if (!target || !all.has(target.id)) continue
      for (const word of wordsIn(JSON.stringify(names ?? {}))) read.set(target.id, (read.get(target.id) ?? new Set()).add(word))
    }
    if (!page.nextCursor) return read
    cursor = page.nextCursor
  }
}
/** The words in the whole file of the log. */
async function inFile(who: Reader): Promise<Set<string>> {
  await sealAll(s.w.t.db, { budgetMs: 60_000 })
  // so many files an hour
  s.w.clock.now += 3_601_000
  const range = { from: new Date(Date.now() - 86_400_000).toISOString(), to: new Date(Date.now() + 86_400_000).toISOString() }
  const answer = await ask(who, 'POST', '/export', { format: 'csv', ...range, filters: {} })
  if (answer.status !== 200) throw new Error(`${answer.status} ${answer.text.slice(0, 300)}`)
  return new Set(wordsIn(answer.text))
}
/** What the field "What it happened to" finds for a word. */
const byWord = async (who: Reader, word: string) => AuditThings.parse(await log(who, '/things', { q: word })).items.map(({ id }) => id)
const kindsOf = (all: ReadonlyMap<string, Thing>, ids: Iterable<string>) => [...new Set([...ids].map((id) => all.get(id)!.table))].sort()

/**
 * What `insider` reads, and `outsiders` may not: through each door, of today, after each got another name, and after each is deleted. Nobody else's words stand in the log,
 * because only these things have an entry. The answer: the kinds that the insider reads no name of, then and then.
 */
async function eachDoor(all: ReadonlyMap<string, Thing>, insider: Reader, outsiders: readonly Reader[]) {
  const nobodyElse = async (when: string) => {
    for (const who of outsiders) {
      const pages = await onPages(who, all)
      expect([when, kindsOf(all, pages.keys()), [...pages.values()].flatMap((words) => [...words])]).toEqual([when, [], []])
      expect([when, [...(await inFile(who))]]).toEqual([when, []])
      const asked = [...firstOfEach.values()].flatMap((id) => [id, ...(called.get(id) ?? [])])
      const found = await Promise.all(asked.map(async (words) => [words, await byWord(who, words)]))
      expect([when, found.filter(([, ids]) => ids!.length > 0)]).toEqual([when, []])
    }
  }
  const whole = kindsOf(all, all.keys())
  const without = (read: ReadonlyMap<string, unknown>) => whole.filter((kind) => !kindsOf(all, read.keys()).includes(kind))
  const firstOfEach = new Map([...all].reverse().map(([id, { table }]) => [table, id]))

  // today: the insider reads the words of each name on the page and in the file, and finds the thing by them
  const called = await onPages(insider, all)
  const withoutName = without(called)
  for (const [id] of called) firstOfEach.set(all.get(id)!.table, id)
  const old = new Set([...called.values()].flatMap((words) => [...words]))
  expect([...(await inFile(insider))].sort()).toEqual([...old].sort())
  for (const id of firstOfEach.values()) for (const word of called.get(id) ?? []) expect([all.get(id)!.table, await byWord(insider, word)]).toEqual([all.get(id)!.table, expect.arrayContaining([id])])
  await nobodyElse('today')

  // another name: each word is another one, wherever it stands
  const fresh = new Map<string, string>()
  const staysAsItIs = new Set<string>()
  for (const word of old) {
    const other = `zq${Bun.randomUUIDv7().replaceAll('-', '')}qz`
    const { table, column } = places.get(word)!
    const { type } = tables.get(table)!.columns.find(({ name }) => name === column)!
    await s.w.t.admin.unsafe(`update "${table}" set "${column}" = replace("${column}"::text, $1, $2)::${type} where "${column}"::text like '%' || $1 || '%'`, [word, other]).then(
      () => fresh.set(word, other) && places.set(other, places.get(word)!),
      (error: Error) => staysAsItIs.add(`${table}: ${error.message}`),
    )
  }
  const then = await onPages(insider, all)
  for (const [id, words] of called) expect([all.get(id)!.table, [...words].filter((word) => !then.get(id)?.has(fresh.get(word) ?? word))]).toEqual([all.get(id)!.table, []])
  const withoutNameOfBefore = without(new Map([...called].filter(([id, words]) => [...words].some((word) => fresh.has(word) && then.get(id)!.has(word)))))
  await nobodyElse('after another name')

  // deleted, each by itself: what hangs on another one goes with it or before it
  let left = [...all.keys()]
  let why = new Map<string, string>()
  for (let was = -1; was !== left.length; ) {
    was = left.length
    why = new Map()
    for (const id of left) await s.w.t.admin.unsafe(`delete from "${all.get(id)!.table}" where "${'id' in all.get(id)!.row ? 'id' : 'entry_id'}"::text = $1`, [id]).catch((error: Error) => why.set(id, `${all.get(id)!.table}: ${error.message}`))
    left = left.filter((id) => why.has(id))
  }
  for (const words of why.values()) staysAsItIs.add(words)
  const withoutNameWhenGone = without(await onPages(insider, all))
  await nobodyElse('after it is deleted')
  const beside = (kinds: readonly string[]) => kinds.filter((kind) => !withoutName.includes(kind))
  return { withoutName, staysAsItIs: [...staysAsItIs], withoutNameOfBefore: beside(withoutNameOfBefore), withoutNameWhenGone: beside(withoutNameWhenGone) }
}

describe('Studio', () => {
  test('the things of a project that not everybody may open', async () => {
    const project = await s.project('Dismissals')
    await s.shut(project, [[adam, 'manage']])
    const unit = (await s.ok(olivia, 'POST', '/units', { name: 'Works council', parentId: null })).unit.id as string
    const at: NonNullable<FillOptions['target']> = (_from, { table }) => (table === 'studio_projects' ? { id: project } : table === 'org_units' ? { id: unit } : null)
    const all = await things(KINDS.filter((table) => /^(studio|org)_/.test(table) && table !== 'studio_store_entries'), at, {}, (row) => row.project_id === project)
    expect(kindsOf(all, all.keys())).toEqual(['studio_releases', 'studio_test_sets'])
    // a release never gets another name, and goes with its project only
    expect(await eachDoor(all, adam, [olivia, ada, tokenOfNobody])).toEqual({ withoutName: [], staysAsItIs: [], withoutNameOfBefore: ['studio_releases'], withoutNameWhenGone: ['studio_releases'] })
  })

  test('what waits in the app store, or was refused there: for who put it in and for who decides', async () => {
    const all = await things(['studio_store_entries', 'studio_store_versions'], () => null, {}, (row) => 'last_number' in row)
    for (const { id } of (await s.w.t.admin`select entry_id as id from studio_store_versions where org_id = ${s.A} and state = 'approved'`) as Array<{ id: string }>) await s.w.t.admin`delete from studio_store_entries where id = ${id}`.then(() => all.delete(id))
    expect(kindsOf(all, all.keys())).toEqual(['studio_store_entries'])
    expect(await eachDoor(all, olivia, [ada])).toEqual({ withoutName: [], staysAsItIs: [], withoutNameOfBefore: ['studio_store_entries'], withoutNameWhenGone: ['studio_store_entries'] })
  })
})

describe('Specs', () => {
  const TABLES = [...new Set(OF_SPECS.values())]
  /** What belongs to no project, and everybody in the organisation knows of. */
  const OF_ALL = ['knowledge_connections', 'knowledge_labels', 'organization_topics', 'repository_templates', 'publish_targets', 'tracker_mappings', 'approval_policy_templates', 'library_skills', 'repositories', 'quality_entries', 'design_standards']
  /** What is made beside the things, so that somebody is on a list and a drawing is kept. */
  const BESIDE = ['demand_list_members', 'spec_drawing_versions']
  const IN_PROJECT = [...TABLES.filter((table) => table !== 'spec_projects'), ...BESIDE]
  /** A project that only these people may open. */
  const project = async (key: string, visibility: 'private' | 'organisation', people: readonly Person[], more: object = {}) => {
    const id = Bun.randomUUIDv7()
    await s.w.t.admin.begin(async (tx) => {
      await tx`insert into spec_projects ${tx({ id, org_id: s.A, key, name: key, visibility, created_by: adam.userId, ...more })}`
      for (const { userId } of [adam, ...people]) await tx`insert into spec_project_members (org_id, project_id, user_id, role) values (${s.A}, ${id}, ${userId}, ${userId === adam.userId ? 'owner' : 'viewer'})`
    })
    return id
  }
  const OPEN_FILE = { access_state: 'open', source_id: null, label_id: null }
  /** A file that is open to those who may open its project, a folder in the bin, and a quality requirement that the organisation wrote. */
  const fixed = (table: string): Row | null =>
    table === 'knowledge_files' ? OPEN_FILE : table === 'knowledge_deletions' ? { kind: 'folder' } : table === 'quality_entries' ? { entry_id: crypto.randomUUID() } : null
  /** Where the name of a thing stands that is kept as JSON. */
  const shape = (table: string, column: string, word: string) => (column !== 'content' ? undefined : table === 'organization_topics' ? { name: word } : table === 'quality_entries' ? { name: { en: word } } : undefined)
  /** The demands stand in a list, which the filler made there. */
  const isIn = (id: string) => (row: Row) => 'id' in row && (row.project_id === id || row.programme_id === id || 'list_id' in row)
  const reader = async (name: string) => {
    const person = await s.member(name, 'viewer')
    await s.w.t.admin`update memberships set auditor = true where org_id = ${s.A} and user_id = ${person.userId}`
    return person
  }

  test('each kind that has a name there is asked for', () => {
    expect([...OF_SPECS.keys()].sort()).toEqual([...KINDS_OF_SPECS].sort())
  })

  /** What a thing is called lives in another one, was written by a customer, or may have to be forgotten (migration 0854_audit_names_of_specs.sql). */
  const NOT_KEPT = ['feedback_items', 'knowledge_files', 'spec_attachments', 'spec_project_repositories']
  /** Decided once, so nobody may change or delete it: the database refuses it. */
  const DECIDED = ['change_requests: a decided change request does not change', 'change_requests: a decided change request is not deleted']

  test('the things of a private project: not for who reads the log without a role there, not for who had one, and not for who has a part of it', async () => {
    const [past, partly] = [await reader('past'), await reader('partly')]
    const shut = await project('SHUT', 'private', [past])
    await s.w.t.admin`insert into spec_project_area_members (org_id, project_id, user_id, role, added_by, created_at, updated_at) values (${s.A}, ${shut}, ${partly.userId}, 'viewer', ${adam.userId}, now(), now())`
    const all = await things(IN_PROJECT, (_from, { table }) => (table === 'spec_projects' ? { id: shut } : null), { fixed }, isIn(shut))
    // everything that Specs has, but for what belongs to the whole organisation
    expect(TABLES.filter((table) => !kindsOf(all, all.keys()).includes(table)).sort()).toEqual(['spec_projects', ...OF_ALL].sort())
    expect(kindsOf(all, (await onPages(past, all)).keys())).toEqual(kindsOf(all, all.keys()))
    await s.w.t.admin`delete from spec_project_members where project_id = ${shut} and user_id = ${past.userId}`
    expect(await eachDoor(all, adam, [ada, past, partly, tokenOfAda])).toEqual({
      withoutName: [], staysAsItIs: DECIDED, withoutNameWhenGone: NOT_KEPT,
      // a text and no name, and what a folder is called where a list is for some people only
      withoutNameOfBefore: ['change_requests', 'demands', 'knowledge_deletions', 'knowledge_folders', 'urgent_fixes', ...NOT_KEPT].sort(),
    })
  })

  test("somebody's private area: nobody else, whatever they look after, and nothing is kept of it", async () => {
    const around = await project('AROUND', 'organisation', [])
    const area = await project('AREA', 'private', [], { kind: 'private', private_of: around, private_to: adam.userId })
    const all = await things(IN_PROJECT, (_from, { table }) => (table === 'spec_projects' ? { id: area } : null), { fixed }, isIn(area))
    const kinds = kindsOf(all, all.keys())
    expect(await eachDoor(all, adam, [olivia, ada, tokenOfNobody])).toEqual({ withoutName: [], staysAsItIs: DECIDED, withoutNameOfBefore: kinds, withoutNameWhenGone: kinds.filter((kind) => kind !== 'change_requests') })
    expect(await s.w.t.admin`select name from audit_names where id::text = any(${s.w.t.admin.array([...all.keys()], 'TEXT')})`).toHaveLength(0)
  })

  test('a service token counts with its own role, also when whoever made it may more, may less or has left', async () => {
    const maker = await s.member('maker', 'admin')
    const ofAnAdmin = await mintToken(s.w, s.A, maker, ['audit:read'], { service: 'admin' })
    // one that reads the log through a role of the organisation's own, and looks after nothing
    const readsOnly = await mintToken(s.w, s.A, maker, ['audit:read'], { service: 'viewer' })
    const role = Bun.randomUUIDv7()
    await s.w.t.admin`insert into org_roles ${s.w.t.admin({ id: role, org_id: s.A, name: 'Reads the log', rights: ['audit.read'], known: ['audit.read'] })}`
    await s.w.t.admin`insert into org_role_grants (org_id, id, role_id, token_id) values (${s.A}, ${Bun.randomUUIDv7()}, ${role}, ${readsOnly.id})`
    await s.w.t.admin`insert into feature_flags (key, rules, updated_at, updated_by) values (${OWN_ROLES_FLAG}, ${{ enabled: true, percent: 100 }}::jsonb, now(), 'test') on conflict (key) do update set rules = excluded.rules`
    await s.w.app().deps.flags.refresh()

    const shut = await project('OFTOKENS', 'private', [maker])
    // a view and a drawing that whoever made the tokens keeps for themselves
    const own = (table: string): Row | null => (table === 'spec_saved_views' ? { shared: false, owner_user_id: maker.userId } : table === 'spec_drawings' ? { created_by: maker.userId } : fixed(table))
    const all = await things(['specs', 'test_cases', 'spec_saved_views', 'spec_drawings'], (_from, { table }) => (table === 'spec_projects' ? { id: shut } : null), { fixed: own, userId: maker.userId }, isIn(shut))
    const reads = async (who: Reader) => {
      const pages = await onPages(who, all)
      const found = await Promise.all([...all.keys()].map((id) => byWord(who, id)))
      expect(new Set(found.flat())).toEqual(new Set(pages.keys()))
      expect(await inFile(who)).toEqual(new Set([...pages.values()].flatMap((words) => [...words])))
      return kindsOf(all, pages.keys())
    }
    const ofEverybody = ['specs', 'test_cases']
    expect(await reads(maker)).toEqual(['spec_drawings', 'spec_saved_views', ...ofEverybody])
    expect([await reads(ofAnAdmin), await reads(readsOnly)]).toEqual([ofEverybody, []])
    await s.w.t.admin`update memberships set role = 'viewer' where org_id = ${s.A} and user_id = ${maker.userId}`
    expect([await reads(ofAnAdmin), await reads(readsOnly)]).toEqual([ofEverybody, []])
    await s.w.t.admin`delete from memberships where org_id = ${s.A} and user_id = ${maker.userId}`
    expect([await reads(ofAnAdmin), await reads(readsOnly)]).toEqual([ofEverybody, []])
  })

  test('an account that is deleted: nobody reads the name of the person any more, nor one of what they kept for themselves', async () => {
    const pia = await reader('pia')
    const NAME = 'Zacharias Quillfeather'
    await s.w.t.admin`update users set display_name = ${NAME} where id = ${pia.userId}`
    const around = await project('BESIDE', 'organisation', [pia])
    const area = await project('OFPIA', 'private', [], { kind: 'private', private_of: around, private_to: pia.userId })
    const all = await things(['knowledge_files', 'knowledge_folders', 'knowledge_deletions', 'spec_documents', 'spec_attachments'], (_from, { table }) => (table === 'spec_projects' ? { id: area } : null), { fixed }, isIn(area))
    await entries([pia.userId])
    expect(kindsOf(all, (await onPages(pia, all)).keys())).toEqual(kindsOf(all, all.keys()))
    expect(await byWord(ada, NAME)).toEqual([pia.userId])
    const readByAnybody = async () => {
      for (const who of [olivia, adam, ada, tokenOfNobody]) {
        expect([...(await onPages(who, all)).keys()]).toEqual([])
        expect([...(await inFile(who))]).toEqual([])
        expect(await byWord(who, NAME)).toEqual([])
        expect(JSON.stringify(await log(who, '', { limit: '100' }))).not.toContain('Quillfeather')
      }
      expect(await s.w.t.admin`select name from audit_names where name ~ 'Quillfeather' or id::text = any(${s.w.t.admin.array([...all.keys(), area, pia.userId], 'TEXT')})`).toHaveLength(0)
    }
    await s.w.t.admin`delete from memberships where user_id = ${pia.userId}`
    await s.w.t.admin`delete from users where id = ${pia.userId}`
    await readByAnybody()
    // the next round of the retention deletes what is nobody's any more
    expect(await sweepPrivateAreas(s.w.t.db, s.w.clock.now)).toMatchObject({ deleted: 1, failed: [] })
    expect(await s.w.t.admin`select 1 from spec_projects where id = ${area}`).toHaveLength(0)
    await readByAnybody()
  })

  test('a page that only some may read: neither the page nor its text, which is a thing of its own', async () => {
    const open = await project('OPEN', 'organisation', [])
    const all = await things(['knowledge_files', 'spec_documents'], (_from, { table }) => (table === 'spec_projects' ? { id: open } : null), { fixed: (table) => (table === 'spec_documents' ? { kind: 'knowledge', spec_id: null } : fixed(table)) }, isIn(open))
    expect(kindsOf(all, (await onPages(ada, all)).keys())).toEqual(['knowledge_files', 'spec_documents'])
    const [list, files] = [Bun.randomUUIDv7(), [...all.values()].filter(({ table }) => table === 'knowledge_files').map(({ id }) => id)]
    await s.w.t.admin`insert into demand_lists (id, org_id, project_id, name, kind, is_limited, file_ids) values (${list}, ${s.A}, ${open}, 'Contract', 'contract', true, ${s.w.t.admin.array(files, 'UUID')})`
    await s.w.t.admin`insert into demand_list_members (org_id, list_id, user_id) values (${s.A}, ${list}, ${adam.userId})`
    expect(await eachDoor(all, adam, [olivia, ada, tokenOfNobody])).toEqual({ withoutName: [], staysAsItIs: [], withoutNameOfBefore: ['knowledge_files', 'spec_documents'], withoutNameWhenGone: ['knowledge_files', 'spec_documents'] })
  })

  test('what belongs to the whole organisation: for everybody who reads the log, and for nobody of another organisation', async () => {
    const all = await things(OF_ALL, () => null, { fixed, shape })
    expect(kindsOf(all, all.keys())).toEqual([...OF_ALL].sort())
    // a standard is a file of Knowledge, and the two others are never deleted for good
    const notKept = ['design_standards', 'library_skills', 'repositories']
    expect(await eachDoor(all, ada, [])).toEqual({ withoutName: [], staysAsItIs: [], withoutNameOfBefore: notKept, withoutNameWhenGone: notKept })
    const answer = await s.w.call(s.c.members.B.owner, 'GET', `/api/v1/orgs/${s.A}/audit-events/things?q=zq`)
    expect(answer.status).toBe(404)
  })
})
