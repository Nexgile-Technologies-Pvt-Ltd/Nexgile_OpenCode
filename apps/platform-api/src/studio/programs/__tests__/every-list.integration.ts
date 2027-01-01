/**
 * Every list of Studio that comes in pages (#2215), read from its first page to its last: each row is there once and in the same order, also when many have
 * come in the same moment, and the last page has something on it. The requests are those of the isolation suite, and each row that they have made stands there
 * many times. Run by `bun run test:platform studio/programs` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { type AnyRouteDef, ROUTES } from '@nexgile/platform-client'
import { repeatRows } from '../../../../../../packages/agent-runtime/src/testing/many-rows.ts'
import { requestFor } from '../../../../test/helpers/isolation.ts'
import type { Answer } from '../../../../test/helpers/two-orgs.ts'
import { type FixtureRequest, ISOLATION_FIXTURES, type IsolationFixture } from '../../../../test/isolation-fixtures.ts'
import { STUDIO_ROUTE_IDS } from '../../../flags/registry.ts'
import { type AccessWorld, accessWorld } from '../../access/__tests__/access-world.ts'

setDefaultTimeout(600_000)

type Json = Record<string, any>
function fieldsOf(schema: unknown): Record<string, unknown> {
  let def = (schema as { _zod?: { def: Json } } | undefined)?._zod?.def
  while (def && !def.shape && (def.innerType ?? def.in)) def = (def.innerType ?? def.in)._zod.def
  return def?.shape ?? {}
}
const routeOf = (id: string) => (ROUTES as Record<string, AnyRouteDef>)[id]!
const WAYS = ['after', 'before', 'cursor', 'offset'] as const
const wayOf = (id: string) => WAYS.find((name) => name in fieldsOf(routeOf(id).query))
const LISTS = STUDIO_ROUTE_IDS.filter((id) => routeOf(id).method === 'GET' && wayOf(id) !== undefined && !id.startsWith('studio.companyMap.'))

/** The list, where an answer has more than one. */
const ROWS: Record<string, string> = { 'studio.findings.agents': 'agents', 'studio.findings.audit': 'findings', 'studio.registry.list': 'items', 'studio.agents.list': 'agents', 'studio.map.list': 'entries', 'studio.groups.get': 'people', 'studio.rounds.list': 'rounds' }
/** What is in these comes from a Runtime, from Nexgile or from many saves: the file beside each has that, and turns their pages. */
const ELSEWHERE: Record<string, string> = {
  'studio.given.list': 'given/__tests__/given-limits.integration.ts', 'studio.versions.sittings': 'projects/__tests__/studio-sittings.integration.ts', 'studio.hosted.copiesHistory': 'hosted/real/copies/__tests__/copies.integration.ts',
  'studio.tries.look': 'tries/__tests__/tries.integration.ts', 'studio.map.history': 'ontology/__tests__/studio-map.integration.ts', 'studio.releases.list': 'releases/__tests__/review.integration.ts', 'studio.tries.chats': 'tries/__tests__/try-chats.integration.ts',
}

let s: AccessWorld
const at = new Map<string, FixtureRequest>()
beforeAll(async () => {
  s = await accessWorld('every-list')
  for (const id of LISTS) at.set(id, (await (ISOLATION_FIXTURES as Record<string, IsolationFixture>)[id]!.setup!(s.c)).input)
  // what is encrypted is bound to the id of its row: for a row that was made from another one, to the id of that one
  const first = new Map<string, string>()
  for (const { name } of (await s.w.t.admin`select c.table_name as name from information_schema.columns c where c.table_schema = 'public' and c.column_name = 'id' and c.data_type = 'uuid' and c.table_name like 'studio\\_%'`) as unknown as Array<{ name: string }>) {
    for (const { id } of (await s.w.t.admin.unsafe(`select id::text as id from ${name}`)) as unknown as Array<{ id: string }>) first.set(id.slice(0, 24), id)
  }
  const keys = s.w.deps.keys as { decryptForOrg: typeof s.w.deps.keys.decryptForOrg }
  const decrypt = keys.decryptForOrg.bind(keys)
  keys.decryptForOrg = (tx, of, value) => decrypt(tx, { ...of, id: first.get(of.id.slice(0, 24)) ?? of.id }, value)
  // only one version of the rules is not signed yet, so there can be many of a signed one only
  await s.w.t.admin`update studio_content_rules set state = 'signed', asked_at = now(), approved_at = now(), signed_at = now(), file_encrypted = rules_encrypted, file_bytes = 1, digest = repeat('0', 64) where org_id = ${s.A}`
  await repeatRows(s.w.t.admin, (table) => (/^(org_(group_members|unit_people)|users|memberships)$/.test(table) ? 110 : /^(studio_(?!registry_)|org_groups$)/.test(table) ? 60 : 0), {
    also: { memberships: ['user_id'], org_group_members: ['user_id'], org_unit_people: ['user_id'], studio_test_cases: ['case_id'] },
  })
  // the service writes these times itself, to the millisecond. Only the fixtures leave it to the database, and a page that ends in the middle of a millisecond is no case of the product
  const times = (await s.w.t.admin`
    select table_name as "table", string_agg(format('%1$I = date_trunc(''milliseconds'', %1$I)', column_name), ', ') as set from information_schema.columns
    where table_schema = 'public' and table_name like 'studio\\_%' and data_type = 'timestamp with time zone' group by 1`) as unknown as Array<{ table: string; set: string }>
  await s.w.t.admin.begin(async (tx) => {
    await tx.unsafe('set local session_replication_role = replica')
    for (const { table, set } of times) await tx.unsafe(`update ${table} set ${set}`)
  })
  // a project that was made from another one has its versions and files
  for (const table of ['studio_versions', 'studio_files']) {
    await s.w.t.admin.begin(async (tx) => {
      await tx.unsafe('set local session_replication_role = replica')
      await tx.unsafe(`insert into ${table} select (jsonb_populate_record(null::${table}, to_jsonb(v) || jsonb_build_object('project_id', p.id))).* from studio_projects p join studio_projects o on left(o.id::text, 24) = left(p.id::text, 24) and o.id <> p.id
        join ${table} v on v.project_id = o.id where ${table === 'studio_versions' ? 'v.version <= o.version' : 'v.from_version <= o.version'} on conflict do nothing`)
    })
  }
})
afterAll(() => s?.close())

const ask = (id: string, more: Record<string, string>): Promise<Answer> => {
  const input = at.get(id)!
  const { method, path, body } = requestFor(routeOf(id), { ...input, query: { ...input.query, ...more } })
  s.w.clock.now += 1_000
  return s.w.call(s.c.members.A.owner, method, path, body)
}
const rowsOf = (id: string, answer: Json): Json[] => {
  const lists = Object.entries(answer).filter(([, value]) => Array.isArray(value))
  const name = ROWS[id] ?? (lists.length === 1 ? lists[0]![0] : undefined)
  if (name === undefined) throw new Error(`Say in ROWS which of these is the list of ${id}: ${lists.map(([one]) => one).join(', ')}.`)
  return answer[name] as Json[]
}
/** From where the next page goes on, as the pages of Studio and the document for programs do it. Null: this was the last one. */
function behind(id: string, answer: Json, had: number): string | null {
  const last = rowsOf(id, answer).at(-1)
  if (wayOf(id) === 'offset') return had < (answer.total as number) ? String(had) : null
  if ('next' in answer || 'nextCursor' in answer) return answer.next ?? answer.nextCursor ?? null
  if (!(answer.more ?? answer.isMore)) return null
  // somebody who is told that there is more has something to go on from
  expect(last).toBeDefined()
  return String(last!.version !== undefined && id.startsWith('studio.versions.') ? last!.version : last!.id)
}
async function pagesOf(id: string, limit: number | null): Promise<Json[]> {
  const pages: Json[] = []
  for (let [next, had] = [null as string | null, 0]; ;) {
    const answer = await ask(id, { ...(limit !== null && { limit: String(limit) }), ...(next !== null && { [wayOf(id)!]: next }) })
    if (answer.status !== 200) throw new Error(`${id}, page ${pages.length + 1}: ${answer.status} ${answer.text.slice(0, 300)}`)
    pages.push(answer.body)
    had += rowsOf(id, answer.body).length
    next = behind(id, answer.body, had)
    if (next === null) return pages
    if (pages.length > 2_000) throw new Error(`${id} does not end.`)
  }
}

test('the lists that need more than the requests of the isolation suite are turned in the files that are named here', async () => {
  for (const [id, file] of Object.entries(ELSEWHERE)) {
    expect(LISTS).toContain(id)
    expect(await Bun.file(new URL(`../../${file}`, import.meta.url)).text()).toMatch(/before=|after=/)
  }
})

describe('each row is there once, and the last page has something on it', () => {
  test.each(LISTS.filter((id) => !(id in ELSEWHERE)))('%s', async (id) => {
    const read: string[][] = []
    const hasLimit = 'limit' in fieldsOf(routeOf(id).query)
    for (const limit of hasLimit ? [null, 7] : [null]) {
      const pages = await pagesOf(id, limit)
      const all = pages.flatMap((page) => rowsOf(id, page).map((row) => JSON.stringify(row)))
      expect(all.length - new Set(all).size).toBe(0)
      expect(pages.length === 1 || rowsOf(id, pages.at(-1)!).length > 0).toBe(true)
      if (read.length > 0) expect(all).toEqual(read[0]!)
      for (const page of pages) if ('total' in page) expect(page.total).toBe(all.length)
      read.push(all)
      if (limit !== null || !hasLimit) expect(pages.length).toBeGreaterThan(1)
    }
  })
})
