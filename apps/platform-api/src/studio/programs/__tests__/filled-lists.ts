/**
 * Every list of Studio with something in it (#2215): what the requests of the isolation suite have made, and each of these rows many times. A list that comes with a new route is in here
 * with its first day.
 */
import { expect } from 'bun:test'
import { type AnyRouteDef, ROUTES } from '@nexgile/platform-client'
import { repeatRows } from '../../../../../../packages/agent-runtime/src/testing/many-rows.ts'
import { requestFor } from '../../../../test/helpers/isolation.ts'
import type { Answer, Person } from '../../../../test/helpers/two-orgs.ts'
import { type FixtureRequest, ISOLATION_FIXTURES, type IsolationFixture } from '../../../../test/isolation-fixtures.ts'
import { type AccessWorld, accessWorld } from '../../access/__tests__/access-world.ts'

export type Json = Record<string, any>
export function fieldsOf(schema: unknown): Record<string, unknown> {
  let def = (schema as { _zod?: { def: Json } } | undefined)?._zod?.def
  while (def && !def.shape && (def.innerType ?? def.in)) def = (def.innerType ?? def.in)._zod.def
  return def?.shape ?? {}
}
export const routeOf = (id: string) => (ROUTES as Record<string, AnyRouteDef>)[id]!
export const WAYS = ['after', 'before', 'cursor', 'offset'] as const
/** One list has pages that begin at a number. Elsewhere `from` is a version or a day. */
export const wayOf = (id: string) => (id === 'studio.toolTexts.calls' ? 'from' : WAYS.find((name) => name in fieldsOf(routeOf(id).query)))

/** The list, where an answer has more than one. */
const ROWS: Record<string, string> = {
  'studio.findings.agents': 'agents', 'studio.findings.audit': 'findings', 'studio.registry.list': 'items', 'studio.agents.list': 'agents', 'studio.map.list': 'entries', 'studio.groups.get': 'people',
  'studio.rounds.list': 'rounds',
}
export const rowsOf = (id: string, answer: Json): Json[] => {
  const lists = Object.entries(answer).filter(([, value]) => Array.isArray(value))
  // the one that was asked for, and the others empty
  if (id === 'studio.hosted.copiesHistory') return lists.flatMap(([, rows]) => rows as Json[])
  const name = ROWS[id] ?? (lists.length === 1 ? lists[0]![0] : undefined)
  if (name === undefined) throw new Error(`Say in ROWS which of these is the list of ${id}: ${lists.map(([one]) => one).join(', ')}.`)
  return answer[name] as Json[]
}

export interface FilledLists {
  s: AccessWorld
  /** What the request of the isolation suite asks each list for. */
  at: Map<string, FixtureRequest>
  ask(id: string, more: Record<string, string>, who?: Person): Promise<Answer>
  /** All pages of a list. */
  pagesOf(id: string, limit: number | null, more?: Record<string, string>, who?: Person): Promise<Json[]>
}

/** `more`: statements that make or change rows at the end, when there are many of each. */
export async function fillLists(name: string, lists: readonly string[], more: (s: AccessWorld, at: FilledLists['at']) => readonly string[] = () => []): Promise<FilledLists> {
  const s = await accessWorld(name)
  const { admin } = s.w.t
  const changed = (sql: string) => admin.begin(async (tx) => {
    await tx.unsafe('set local session_replication_role = replica')
    await tx.unsafe(sql)
  })
  const at = new Map<string, FixtureRequest>()
  for (const id of lists) at.set(id, (await (ISOLATION_FIXTURES as Record<string, IsolationFixture>)[id]!.setup!(s.c)).input)
  // what is encrypted is bound to the id of its row: for a row that was made from another one, to the id of that one
  const first = new Map<string, string>()
  for (const { name } of (await admin`select c.table_name as name from information_schema.columns c where c.table_schema = 'public' and c.column_name = 'id' and c.data_type = 'uuid' and c.table_name like 'studio\\_%'`) as unknown as Array<{ name: string }>) {
    for (const { id } of (await admin.unsafe(`select id::text as id from ${name}`)) as unknown as Array<{ id: string }>) first.set(id.slice(0, 24), id)
  }
  const keys = s.w.deps.keys as { decryptForOrg: typeof s.w.deps.keys.decryptForOrg }
  const decrypt = keys.decryptForOrg.bind(keys)
  keys.decryptForOrg = (tx, of, value) => decrypt(tx, { ...of, id: first.get(of.id.slice(0, 24)) ?? of.id }, value)
  // only one version of the rules is not signed yet, so there can be many of a signed one only
  await admin`update studio_content_rules set state = 'signed', asked_at = now(), approved_at = now(), signed_at = now(), file_encrypted = rules_encrypted, file_bytes = 1, digest = repeat('0', 64) where org_id = ${s.A}`
  await repeatRows(admin, (table) => (/^(org_(group_members|unit_people)|users|memberships)$/.test(table) ? 110 : /^(studio_(?!registry_)|org_groups$)/.test(table) ? 60 : 0), {
    also: { memberships: ['user_id'], org_group_members: ['user_id'], org_unit_people: ['user_id'], studio_test_cases: ['case_id'] },
  })
  // the service writes these times itself, to the millisecond. Only the fixtures leave it to the database, and a page that ends in the middle of a millisecond is no case of the product
  const times = (await admin`
    select table_name as "table", string_agg(format('%1$I = date_trunc(''milliseconds'', %1$I)', column_name), ', ') as set from information_schema.columns
    where table_schema = 'public' and table_name like 'studio\\_%' and data_type = 'timestamp with time zone' group by 1`) as unknown as Array<{ table: string; set: string }>
  for (const { table, set } of times) await changed(`update ${table} set ${set}`)
  // a project that was made from another one has its versions and files
  for (const table of ['studio_versions', 'studio_files']) {
    await changed(`insert into ${table} select (jsonb_populate_record(null::${table}, to_jsonb(v) || jsonb_build_object('project_id', p.id))).* from studio_projects p join studio_projects o on left(o.id::text, 24) = left(p.id::text, 24) and o.id <> p.id
      join ${table} v on v.project_id = o.id where ${table === 'studio_versions' ? 'v.version <= o.version' : 'v.from_version <= o.version'} on conflict do nothing`)
  }
  for (const sql of more(s, at)) await changed(sql)

  const filled: FilledLists = {
    s, at,
    ask(id, more, who = s.c.members.A.owner) {
      const input = at.get(id)!
      const { method, path, body } = requestFor(routeOf(id), { ...input, query: { ...input.query, ...more } })
      s.w.clock.now += 1_000
      return s.w.call(who, method, path, body)
    },
    async pagesOf(id, limit, more = {}, who) {
      const pages: Json[] = []
      for (let [next, had] = [null as string | null, 0]; ;) {
        const answer = await filled.ask(id, { ...more, ...(limit !== null && { limit: String(limit) }), ...(next !== null && { [wayOf(id)!]: next }) }, who)
        if (answer.status !== 200) throw new Error(`${id}, page ${pages.length + 1}: ${answer.status} ${answer.text.slice(0, 300)}`)
        pages.push(answer.body)
        had += rowsOf(id, answer.body).length
        next = behind(id, answer.body, had)
        if (next === null) return pages
        if (pages.length > 2_000) throw new Error(`${id} does not end.`)
      }
    },
  }
  return filled
}

/** From where the next page goes on, as the pages of Studio and the document for programs do it. Null: this was the last one. */
function behind(id: string, answer: Json, had: number): string | null {
  const last = rowsOf(id, answer).at(-1)
  if (wayOf(id) === undefined) return null
  if (wayOf(id) === 'offset' || wayOf(id) === 'from') return had < (answer.total as number) ? String(had) : null
  if ('next' in answer || 'nextCursor' in answer) return answer.next ?? answer.nextCursor ?? null
  if (!(answer.more ?? answer.isMore)) return null
  // somebody who is told that there is more has something to go on from
  expect(last).toBeDefined()
  return String(last!.version !== undefined && id.startsWith('studio.versions.') ? last!.version : last!.id)
}
