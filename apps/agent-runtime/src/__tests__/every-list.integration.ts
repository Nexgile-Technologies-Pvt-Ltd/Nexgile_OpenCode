/**
 * Every list that comes in pages (#2215), read from its first page to its last, with one row on a page, with three, and as a whole: each row is there once and
 * in the same order, also when many have come in the same moment, the last page has something on it, and a number that says how many there are is right.
 * The lists are those of `ROUTES`, so a new one is in here with its first day. What is in them was made by a good request to each route.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { repeatRows } from '@nexgile/agent-runtime/testing'
import type { Route } from '../http/routes.ts'
import type { Program } from '../program.ts'
import { ROUTES } from '../routes/index.ts'
import { addKey, addPerson, call, NOBODY, type TestCaller } from './callers.ts'
import { madeUpChannels } from './made-up-channels.ts'
import { PARTS_IN_FILE, ROUTE_FIXTURES, withPeopleInMemory } from './route-fixtures.ts'
import { createInstallation, type TestInstallation, withFeatures } from './test-program.ts'
import { GRANT, workerConnection } from './worker-calls.ts'

setDefaultTimeout(300_000)

type Json = Record<string, any>
/** The fields of a query or an answer. */
function fieldsOf(schema: unknown): Record<string, unknown> {
  let def = (schema as { _zod?: { def: Json } } | undefined)?._zod?.def
  while (def && !def.shape && (def.innerType ?? def.in)) def = (def.innerType ?? def.in)._zod.def
  return def?.shape ?? {}
}
const LISTS = ROUTES.filter(({ method, query }) => method === 'GET' && ['after', 'before'].some((name) => name in fieldsOf(query)))

/** The list, where an answer has more than one. */
const ROWS: Record<string, string> = {
  'secrets.list': 'secrets', 'releases.list': 'releases', 'knowledge_bases.documents': 'documents', 'knowledge_bases.compare': 'documents', 'memory.list': 'memories', 'memory.entries': 'entries', 'my_memory.list': 'entries',
  'memory.proposals': 'proposals', 'kept.list': 'values', 'schedules.history': 'starts', 'inbox.list': 'entries', 'conversations.messages': 'messages', 'visitors.messages': 'messages', 'runs.events': 'events', 'conversations.events': 'events', 'events.follow': 'events',
  'person_requests.list': 'requests', 'knowledge_facts.whole_facts': 'facts',
}
/** Those without a field `next`: whoever reads goes on behind the last one that they have, as long as a page is full. */
const byNumber = (rows: Json[], _: Json, limit: number): unknown => (rows.length === limit ? rows.at(-1)!.number : null)
const BEHIND: Record<string, (rows: Json[], answer: Json, limit: number) => unknown> = {
  'connections.changes': (rows, { more }) => (more ? rows.at(-1)!.number : null),
  'knowledge_bases.changes': byNumber,
  'knowledge_bases.unreadable': (rows, _, limit) => (rows.length === limit ? rows.at(-1)!.name : null),
  'knowledge_bases.versions': byNumber,
  'knowledge_bases.measurements': byNumber,
  'knowledge_bases.source_readings': byNumber,
  'knowledge_bases.source_news': byNumber,
  'knowledge_bases.people': (rows, _, limit) => (rows.length === limit ? rows.at(-1)!.id : null),
  'events.follow': (_, { more, last }) => (more ? last : null),
  'runs.events': (rows, { more }) => (more ? rows.at(-1)!.number : null),
}
/** What is in these comes from a model, a visitor, a workbench or a system of somebody else, or is encrypted for one row alone: the file beside each has that, and turns their pages. */
const ELSEWHERE: Record<string, string> = {
  'knowledge_records.names': 'customer-papers.integration.ts',
  'conversations.messages': 'conversations.integration.ts', 'conversations.read': 'conversations.integration.ts', 'conversations.events': 'conversations.integration.ts', 'visitors.messages': 'public-agents.integration.ts', 'visitors.follow': 'public-agents.integration.ts',
  'public_agents.unanswered': 'public-agents.integration.ts', 'help_doors.looks': 'help-doors.integration.ts', 'runs.workbench_acts': 'workbench.integration.ts', 'person_requests.finds': 'person-requests.integration.ts', 'knowledge_bases.source_news': 'source-news.integration.ts',
  'knowledge_facts.differences': 'fact-graphs.integration.ts',
}

/** Where a part of what the good request asks for stays: without these, which only look for something. */
const NEEDED: Record<string, readonly string[]> = {
  'knowledge_bases.compare': ['limit'], 'knowledge_facts.of_document': ['limit', 'state'], 'memory.findings': [], 'events.follow': [],
}
/** Lists of which a page has fifty, whoever asks. */
const LONG = new Set(['kept_values', 'agent_memories', 'agent_memory_state', 'agent_memory_entries', 'agent_memory_proposals', 'case_tests', 'case_sets', 'case_set_runs'])
/** What lies in these is encrypted for the one row alone, and nobody can read the one beside it. */
const WITH_KEYS = new Set(['conversations', 'person_requests'])
/** What no request brings about without a model or days of time: rows of these tables, each from one that is there. */
const like = (table: string, rows: string, changed: string): string => `insert into ${table} overriding system value select (jsonb_populate_record(null::${table}, to_jsonb(t) || ${changed})).* from ${rows}`
const MORE_ROWS = [
  // five people leave, and a secret is given again and again
  like('area_events', "(select * from area_events where type = 'role.taken' limit 1) t, (select id, row_number() over () as n from people order by id limit 5) p", "jsonb_build_object('number', 900000 + p.n, 'details', jsonb_build_object('role', 'operator', 'person', p.id, 'hasLeft', true))"),
  like('area_events', "area_events t, generate_series(1, 60) k where t.type = 'connection.secret_stored'", "jsonb_build_object('number', 1000000 + t.number * 100 + k)"),
  like('area_events', "area_events t, generate_series(1, 5) k where t.type in ('secret.value_given', 'secret.new_put')", "jsonb_build_object('number', 2000000 + t.number * 100 + k)"),
  `insert into quality_runs (area_id, run_id, agent, package, day, version, why, place, state, score, is_low, severity, kind, chosen_at, ended_at)
    select area_id, id, 'reader', package, date '2026-12-31', '1', 'sample', id, 'judged', 1, true, 'high', 'run', created_at, created_at from runs where area_id = 'finance' order by id limit 5`,
  // nobody has answered these yet, and they were not read for a year
  "update agent_memory_proposals set decision = null, decided_at = null, decided_by = null, expires_at = now() + interval '30 days', text = coalesce(text, 'By mail.'), kind = coalesce(kind, 'preference'), place = coalesce(place, 'person'), sentence = case when access_key is null then 'She said so.' end",
  "update agent_memory_state set idle_since = date_trunc('day', now()) - interval '800 days', until = now() + interval '300 days'",
  like('agent_memory_state', "(select * from agent_memory_state where area_id = 'finance' and deletion_id is null limit 1) t, agent_memories m where m.area_id = 'finance' and not exists (select from agent_memory_state s where s.memory_id = m.id)", "jsonb_build_object('memory_id', m.id)"),
  like('agent_memory_entries', "(select e.* from agent_memory_entries e join agent_memory_state s on s.memory_id = e.memory_id and s.number = e.number and s.version = e.version limit 1) t, agent_memory_state s where not exists (select from agent_memory_entries e where e.memory_id = s.memory_id and e.number = s.number and e.version = s.version)", "jsonb_build_object('memory_id', s.memory_id, 'number', s.number, 'version', s.version)"),
  `insert into agent_memory_findings (area_id, id, what, memory_id, number, version, other_memory_id, other_number, other_version, state, by_model, look, found_at)
    select a.area_id, gen_random_uuid(), 'same', a.memory_id, a.number, a.version, b.memory_id, b.number, b.version, 'open', false, 1, date_trunc('day', now()) from agent_memory_state a join agent_memory_state b on b.area_id = a.area_id and b.memory_id > a.memory_id
    where a.area_id = 'finance' order by a.memory_id, b.memory_id limit 60`,
  // somebody has changed all of them in the memory service of the area
  "insert into memory_services (area_id, id, kind, setting, space, state, began_at) values ('finance', 'theirs', 'mem0', 1, 'nexgile', 'used', now())",
  "insert into memory_outside (area_id, service, memory_id, number, about, state, there) select area_id, 'theirs', memory_id, number, 'x', 'differs', 'By letter.' from agent_memory_state where area_id = 'finance'",
  // several facts in one document, and pages that the site has given
  `insert into knowledge_facts overriding system value select (jsonb_populate_record(null::knowledge_facts, to_jsonb(t) || jsonb_build_object('id', 100000 + row_number() over (), 'from_id', a.id, 'to_id', b.id))).*
    from knowledge_facts t join knowledge_things f on f.id = t.from_id join knowledge_things o on o.id = t.to_id join knowledge_things a on a.base_id = t.base_id and a.kind = f.kind join knowledge_things b on b.base_id = t.base_id and b.kind = o.kind
    where (a.id, b.id) <> (t.from_id, t.to_id)
    on conflict do nothing`,
  "update knowledge_source_pages set result = 'new' where result is null",
  // half of what was found in the documents is a draft, and the things in them may be the same
  "update knowledge_facts set state = 'draft', decided_by = null, decided_at = null where id % 2 = 0",
  `insert into knowledge_thing_pairs (area_id, base_id, one_id, two_id, why) select a.area_id, a.base_id, a.id, b.id, 'spelling' from knowledge_things a join knowledge_things b on b.area_id = a.area_id and b.base_id = a.base_id and b.id > a.id where a.root_id = a.id and b.root_id = b.id`,
  `insert into knowledge_items (area_id, id, base_id, change, name, what, says_readers, state, why, beside, tries, added_at, pictures, behind)
    select area_id, gen_random_uuid(), id, 1, 'scan ' || k, 'put', false, 'unreadable', 'password', 0, 1, now(), false, false from knowledge_bases, generate_series(1, 5) k`,
  like('knowledge_measured', '(select distinct on (base_id, number, way) * from knowledge_measured) t, knowledge_questions q where q.area_id = t.area_id and q.base_id = t.base_id and not exists (select from knowledge_measured m where m.base_id = t.base_id and m.number = t.number and m.way = t.way and m.question_id = q.id)', "jsonb_build_object('question_id', q.id)"),
]

let t: TestInstallation
let program: Program | undefined
let people: Record<string, TestCaller>
/** Where each list is, as its good request names it, without what that looks for. */
const at = new Map<string, { path: string; headers: Record<string, string> }>()
const callerOf = ({ id }: Route): TestCaller => people[ROUTE_FIXTURES[id]!.who as string] ?? people.person!

const settings = (text: string): string => withPeopleInMemory(withFeatures(...PARTS_IN_FILE)(text)).replace(/^( {2}finance:\n)/m, '$1    connectionHosts: [127.0.0.1]\n')
beforeAll(async () => {
  t = await createInstallation(settings)
  const options = { connectionsIn: 'database' as const, channels: madeUpChannels() }
  const first = await t.start(options)
  await workerConnection(first, 'finance')
  people = {
    person: await addPerson(first, 'Mia', { finance: ['approver', 'builder', 'operator', 'auditor', 'administrator'] }),
    worker: await addKey(first, 'finance', 'worker', { worker: GRANT }),
    outside_agent: await addKey(first, 'finance', 'agent', { agent: { package: 'no-package', agent: 'no-agent', workflow: 'no-workflow' } }),
    memory: await addKey(first, 'finance', 'memory'),
    anyone: NOBODY,
  }
  for (const route of ROUTES) {
    const isList = LISTS.includes(route)
    if (route.id === 'sign_in.end' || (route.method === 'GET' && !isList)) continue
    const { path, headers = {}, body } = (await ROUTE_FIXTURES[route.id]!.request(first, ['approver'], callerOf(route))) as { path: string; headers?: Record<string, string>; body?: unknown }
    if (isList) {
      const query = new URLSearchParams(path.split('?')[1])
      for (const name of NEEDED[route.id] ?? []) query.delete(name)
      at.set(route.id, { path: `${path.split('?')[0]}?${NEEDED[route.id] ? query : ''}`, headers })
      continue
    }
    // what it answers is the matter of other tests: some of them wait for more than they get here
    const file = route.file ?? route.pieces
    const type = body !== undefined && !file ? 'application/json' : [file?.type].flat()[0]
    const sent = body === undefined || body instanceof Blob ? body : body instanceof Uint8Array ? Uint8Array.from(body) : JSON.stringify(body)
    await fetch(`${first.url}${path}`, { method: route.method, headers: { ...callerOf(route).headers, ...(type !== undefined && { 'content-type': type }), ...headers }, ...(sent !== undefined && { body: sent }), redirect: 'manual', signal: AbortSignal.timeout(4_000) })
      .then((response) => response.body?.cancel(), () => undefined)
  }
  for (let n = 0; n < 55; n++) {
    const { path, body } = (await ROUTE_FIXTURES['person_requests.add']!.request(first, ['approver'], people.person!)) as { path: string; body: unknown }
    expect((await call(first, people.person!, 'POST', path, body)).status).toBe(201)
  }
  await first.stop()
  await repeatRows(t.owner, (table, rows) => (WITH_KEYS.has(table) ? 0 : LONG.has(table) ? 60 : rows > 200 ? 1 : 4), {
    also: {
      search_documents: ['name'], quality_round_works: ['place'], knowledge_things: ['root_id', 'name', 'key', 'loose'], knowledge_facts: ['document_id'], knowledge_measurements: ['number'], knowledge_measured: ['number'], knowledge_readings: ['number'],
    },
    only: { area_events: "number > 1 and type not like 'role.%'", case_set_runs: 'place = 1', quality_round_judges: 'false' },
  })
  for (const sql of MORE_ROWS) {
    await t.owner.begin(async (tx) => {
      await tx.unsafe('set local session_replication_role = replica')
      await tx.unsafe(sql)
    })
  }
  // nobody works any more, so nothing changes while the pages are turned
  program = await t.start({ ...options, parts: () => [] })
})
afterAll(async () => {
  await program?.stop()
  await t?.drop()
})

/** All pages of a list. */
async function pagesOf(route: Route, limit: number | null): Promise<Json[]> {
  const pages: Json[] = []
  const { path, headers } = at.get(route.id)!
  // an answer that does not say whether there is more: whoever asks for no number gets as many as the route gives by itself
  const full = limit ?? Number((fieldsOf(route.query).limit as { _zod?: { def: Json } } | undefined)?._zod?.def.defaultValue ?? 0)
  const behind = 'before' in fieldsOf(route.query) && !(route.id === 'memory.unused') ? 'before' : 'after'
  for (let next: unknown = null; ; ) {
    const url = new URL(path, program!.url)
    if (limit !== null) url.searchParams.set('limit', String(limit))
    if (next !== null) url.searchParams.set(behind, String(next))
    const response = await fetch(url, { headers: { ...callerOf(route).headers, ...headers } })
    const text = await response.text()
    if (response.status !== 200) throw new Error(`${route.id}, page ${pages.length + 1}: ${response.status} ${text.slice(0, 300)}`)
    const answer = JSON.parse(text) as Json
    pages.push(answer)
    next = 'next' in answer ? answer.next : BEHIND[route.id]!(rowsOf(route, answer), answer, full)
    if (next === null) return pages
    if (pages.length > 2_000) throw new Error(`${route.id} does not end.`)
  }
}
const rowsOf = (route: Route, answer: Json): Json[] => {
  const lists = Object.entries(answer).filter(([, value]) => Array.isArray(value))
  const name = ROWS[route.id] ?? (lists.length === 1 ? lists[0]![0] : undefined)
  if (name === undefined) throw new Error(`Say in ROWS which of these is the list of ${route.id}: ${lists.map(([one]) => one).join(', ')}.`)
  return answer[name] as Json[]
}

test('the lists that need more than a good request are turned in the files that are named here', async () => {
  for (const [id, file] of Object.entries(ELSEWHERE)) {
    expect(LISTS.map((route) => route.id)).toContain(id)
    expect(await Bun.file(new URL(file, import.meta.url)).text()).toMatch(/before[=:,]|after[=:,]/)
  }
})

/** How long a run has worked is measured until the moment of each reading. */
const MOVES: Record<string, (row: Json) => unknown> = { 'runs.rows': ({ id, run }) => id ?? run }

describe('each row is there once, and the last page has something on it', () => {
  test.each(LISTS.filter(({ id }) => !(id in ELSEWHERE)).map((route) => [route.id, route] as const))('%s', async (id, route) => {
    const limits = 'limit' in fieldsOf(route.query) ? [null, 3, 1] : [null]
    const read: string[][] = []
    for (const limit of limits) {
      // one on a page tells no more about a long list than three do
      if (limit === 1 && read[0]!.length > 100) continue
      const pages = await pagesOf(route, limit)
      const rows = pages.map((page) => rowsOf(route, page).map((row) => JSON.stringify(MOVES[id]?.(row) ?? row)))
      const all = rows.flat()
      expect(all.length - new Set(all).size).toBe(0)
      // where the answer says that there is more, there is
      if (!(id in BEHIND)) expect(pages.length === 1 || rows.at(-1)!.length > 0).toBe(true)
      if (limit !== null) expect(rows.slice(0, -1).every((page) => page.length === limit)).toBe(true)
      if (read.length > 0) expect(all).toEqual(read[0]!)
      read.push(all)
    }
    expect(read[0]!.length).toBeGreaterThan(limits.length > 1 ? 3 : 50)
  })
})
