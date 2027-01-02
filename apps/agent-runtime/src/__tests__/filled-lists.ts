/**
 * Every list of `ROUTES` with something in it (#2215): what a good request to each route has made, copied until there is more than one page, and nobody at work any
 * more, so that nothing changes while somebody reads. A list that comes with a new route is in here with its first day.
 */
import { expect } from 'bun:test'
import { repeatRows } from '@nexgile/agent-runtime/testing'
import type { Route } from '../http/routes.ts'
import type { Program } from '../program.ts'
import { ROUTES } from '../routes/index.ts'
import { addKey, addPerson, call, NOBODY, type TestCaller } from './callers.ts'
import { madeUpChannels } from './made-up-channels.ts'
import { newAsk, newDanger } from './person-request-things.ts'
import { newPromise } from './promise-things.ts'
import { PARTS_IN_FILE, ROUTE_FIXTURES, withPeopleInMemory } from './route-fixtures.ts'
import { createInstallation, type TestInstallation, withFeatures } from './test-program.ts'
import { GRANT, workerConnection } from './worker-calls.ts'

export type Json = Record<string, any>
/** The fields of a query or an answer. */
export function fieldsOf(schema: unknown): Record<string, unknown> {
  let def = (schema as { _zod?: { def: Json } } | undefined)?._zod?.def
  while (def && !def.shape && (def.innerType ?? def.in)) def = (def.innerType ?? def.in)._zod.def
  return def?.shape ?? {}
}
/** An archive is one file, also when it holds the documents from one name to another (`saved-base.integration.ts`). */
const isArchive = (answer: Route['answer']): boolean => answer !== null && 'own' in answer && answer.type === 'application/zip'
/** The lists that come in pages. */
export const LISTS = ROUTES.filter(({ method, query, answer }) => method === 'GET' && !isArchive(answer) && ['after', 'before'].some((name) => name in fieldsOf(query)))


/** The list, where an answer has more than one. */
const ROWS: Record<string, string> = {
  'secrets.list': 'secrets', 'releases.list': 'releases', 'knowledge_bases.documents': 'documents', 'knowledge_bases.compare': 'documents', 'memory.list': 'memories', 'memory.entries': 'entries', 'my_memory.list': 'entries',
  'memory.proposals': 'proposals', 'kept.list': 'values', 'schedules.history': 'starts', 'inbox.list': 'entries', 'conversations.messages': 'messages', 'visitors.messages': 'messages', 'runs.events': 'events', 'conversations.events': 'events', 'events.follow': 'events',
  'said_no.list': 'list', 'danger_reports.list': 'reports', 'person_asks.list': 'asks', 'promises.list': 'promises', 'came_back.list': 'letters', 'person_requests.list': 'requests', 'knowledge_facts.whole_facts': 'facts', 'stops.cases': 'cases',
}
/** Those without a field `next`: whoever reads goes on behind the last one that they have, as long as a page is full. */
const byNumber = (rows: Json[], _: Json, limit: number): unknown => (rows.length === limit ? rows.at(-1)!.number : null)
export const BEHIND: Record<string, (rows: Json[], answer: Json, limit: number) => unknown> = {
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
/** Where a part of what the good request asks for stays: without these, which only look for something. */
const NEEDED: Record<string, readonly string[]> = {
  'knowledge_bases.compare': ['limit'], 'knowledge_facts.of_document': ['limit', 'state'], 'memory.findings': [], 'events.follow': [],
}
/** Lists of which a page has fifty, whoever asks. */
const LONG = new Set(['kept_values', 'agent_memories', 'agent_memory_state', 'agent_memory_entries', 'agent_memory_proposals', 'case_tests', 'case_sets', 'case_set_runs', 'rechecks', 'recheck_runs', 'danger_reports', 'person_asks', 'promises', 'start_lists'])
/** What lies in these is encrypted for the one row alone, and nobody can read the one beside it. */
const WITH_KEYS = new Set(['conversations', 'person_requests', 'said_no', 'said_no_marks', 'said_no_prints'])
/** What no request brings about without a model or days of time: rows of these tables, each from one that is there. */
const like = (table: string, rows: string, changed: string): string => `insert into ${table} overriding system value select (jsonb_populate_record(null::${table}, to_jsonb(t) || ${changed})).* from ${rows}`
const MORE_ROWS = [
  // an agent is stopped, and its cases wait
  `insert into stopped_runs (area_id, run_id, step, stop_id, since) select r.area_id, r.id, 'held', s.id, now() from runs r join stops s on s.area_id = r.area_id and s.target = 'held-for-days'
    where r.area_id = 'finance' and r.parent_run_id is null and r.ended_at is null and r.workflow not like 'chat:%' on conflict do nothing`,
  // where every part is on from the start (`all-parts.ts`), nobody has turned one on
  like('area_settings', "(select * from area_settings where area_id = 'finance' order by number limit 1) t, generate_series(0, 4) k where not exists (select from area_settings where area_id = 'finance' and starts_with(name, 'parts.'))",
    "jsonb_build_object('number', 3000000 + k, 'name', 'parts.flows', 'value', k % 2 = 0, 'replaces', case when k > 0 then 3000000 + k - 1 end, 'back_to', null)"),
  // five people leave, and a secret is given again and again
  like('area_events', "(select * from area_events where type = 'role.taken' limit 1) t, (select id, row_number() over () as n from people order by id limit 5) p", "jsonb_build_object('number', 900000 + p.n, 'details', jsonb_build_object('role', 'operator', 'person', p.id, 'hasLeft', true))"),
  like('area_events', "area_events t, generate_series(1, 60) k where t.type = 'connection.secret_stored'", "jsonb_build_object('number', 1000000 + t.number * 100 + k)"),
  like('area_events', "area_events t, generate_series(1, 5) k where t.type in ('secret.value_given', 'secret.new_put')", "jsonb_build_object('number', 2000000 + t.number * 100 + k)"),
  `insert into quality_runs (area_id, run_id, agent, package, day, version, why, place, state, score, is_low, severity, kind, chosen_at, ended_at)
    select area_id, id, 'reader', package, date '2026-12-31', '1', 'sample', id, 'judged', 1, true, 'high', 'run', created_at, created_at from runs where area_id = 'finance' order by id limit 5`,
  // the run that has promised something is over, and nothing was done since
  `update promises set (case_id, run_id) = (select r.case_id, r.id from runs r where r.area_id = 'finance' and r.ended_at is not null
    and not exists (select from runs o where o.area_id = r.area_id and o.case_id = r.case_id and o.ended_at is null) order by r.id limit 1)`,
  // a hundred mails came back, each of an action of its own. What one of them says is encrypted for it alone
  like('action_attempts', "(select * from action_attempts a where exists (select from letters_out l where l.area_id = a.area_id and l.attempt_id = a.id) and a.area_id = 'finance' limit 1) t, generate_series(1, 120) k", "jsonb_build_object('id', gen_random_uuid(), 'request_key', 'clone/' || k, 'key', 'clone/' || k, 'receipt', null, 'state', 'claimed', 'sends', 0, 'sent_at', null, 'ended_at', null, 'settled_by', null)"),
  like('letters_out', "(select * from letters_out where area_id = 'finance' and state = 'back' limit 1) t, (select id, row_number() over (order by id) as n from action_attempts where area_id = 'finance' and request_key like 'clone/%') a", "jsonb_build_object('attempt_id', a.id, 'said', null, 'decision', null, 'decided_by', null, 'decided_at', null, 'came_at', date_trunc('second', now()) - a.n * interval '1 minute')"),
  // nobody has answered these yet, and they were not read for a year
  "update agent_memory_proposals set decision = null, decided_at = null, decided_by = null, expires_at = now() + interval '30 days', text = coalesce(text, 'By mail.'), kind = coalesce(kind, 'preference'), place = coalesce(place, 'person'), sentence = case when access_key is null then 'She said so.' end",
  "update agent_memory_state set idle_since = date_trunc('day', now()) - interval '800 days', until = now() + interval '300 days'",
  like('agent_memory_state', "(select * from agent_memory_state where area_id = 'finance' and deletion_id is null limit 1) t, agent_memories m where m.area_id = 'finance' and not exists (select from agent_memory_state s where s.memory_id = m.id)", "jsonb_build_object('memory_id', m.id, 'package', m.package, 'agent', m.agent)"),
  // not one that came from a system: an entry of an agent names none
  like('agent_memory_entries', "(select e.* from agent_memory_entries e join agent_memory_state s on s.memory_id = e.memory_id and s.number = e.number and s.version = e.version where e.source is null order by e.memory_id, e.number limit 1) t, agent_memory_state s where not exists (select from agent_memory_entries e where e.memory_id = s.memory_id and e.number = s.number and e.version = s.version)", "jsonb_build_object('memory_id', s.memory_id, 'number', s.number, 'version', s.version)"),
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

const settings = (text: string): string => withPeopleInMemory(withFeatures(...PARTS_IN_FILE)(text)).replace(/^( {2}finance:\n)/m, '$1    connectionHosts: [127.0.0.1]\n')

const callerOf = (people: Record<string, TestCaller>, { id }: Route): TestCaller => people[ROUTE_FIXTURES[id]!.who as string] ?? people.person!

export interface FilledLists {
  t: TestInstallation
  program: Program
  people: Record<string, TestCaller>
  /** Where each list is, as its good request names it, without what that looks for. */
  at: Map<string, { path: string; headers: Record<string, string> }>
  stop(): Promise<void>
}
/** `more`: statements that make or change rows at the end, when there are many of each. */
export async function fillLists(lists: readonly Route[], more: readonly string[] = []): Promise<FilledLists> {
  const at: FilledLists['at'] = new Map()
  const t = await createInstallation(settings)
  const options = { connectionsIn: 'database' as const, channels: madeUpChannels() }
  const first = await t.start(options)
  await workerConnection(first, 'finance')
  const people: Record<string, TestCaller> = {
    person: await addPerson(first, 'Mia', { finance: ['approver', 'builder', 'operator', 'auditor', 'administrator'] }),
    worker: await addKey(first, 'finance', 'worker', { worker: GRANT }),
    outside_agent: await addKey(first, 'finance', 'agent', { agent: { package: 'no-package', agent: 'no-agent', workflow: 'no-workflow' } }),
    memory: await addKey(first, 'finance', 'memory'),
    anyone: NOBODY,
  }
  for (const route of ROUTES) {
    const isList = lists.includes(route)
    if (route.id === 'sign_in.end' || (route.method === 'GET' && !isList)) continue
    const { path, headers = {}, body } = (await ROUTE_FIXTURES[route.id]!.request(first, ['approver'], callerOf(people, route))) as { path: string; headers?: Record<string, string>; body?: unknown }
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
    await fetch(`${first.url}${path}`, { method: route.method, headers: { ...callerOf(people, route).headers, ...(type !== undefined && { 'content-type': type }), ...headers }, ...(sent !== undefined && { body: sent }), redirect: 'manual', signal: AbortSignal.timeout(4_000) })
      .then((response) => response.body?.cancel(), () => undefined)
  }
  for (let n = 0; n < 55; n++) {
    for (const id of ['person_requests.add', 'said_no.add']) {
      const { path, body } = (await ROUTE_FIXTURES[id]!.request(first, ['approver'], people.person!)) as { path: string; body: unknown }
      expect((await call(first, people.person!, 'POST', path, body)).status).toBe(201)
    }
  }
  // those of the good requests are decided at once
  await newAsk(first)
  await newPromise(first)
  await newDanger(first)
  await first.stop()
  await repeatRows(t.owner, (table, rows) => (WITH_KEYS.has(table) ? 0 : LONG.has(table) ? 60 : rows > 200 ? 1 : 4), {
    also: {
      search_documents: ['name'], quality_round_works: ['place'], knowledge_things: ['root_id', 'name', 'key', 'loose'], knowledge_facts: ['document_id'], knowledge_measurements: ['number'], knowledge_measured: ['number'], knowledge_readings: ['number'],
    },
    only: { area_events: "number > 1 and type not like 'role.%'", case_set_runs: 'place = 1', recheck_runs: 'place = 1', quality_round_judges: 'false' },
  })
  for (const sql of [...MORE_ROWS, ...more]) {
    await t.owner.begin(async (tx) => {
      await tx.unsafe('set local session_replication_role = replica')
      await tx.unsafe(sql)
    })
  }
  const program = await t.start({ ...options, parts: () => [] })
  return { t, program, people, at, stop: async () => {
    await program.stop()
    await t.drop()
  } }
}

/** All pages of a list. */
export async function pagesOf({ program, people, at }: FilledLists, route: Route, limit: number | null): Promise<Json[]> {
  const pages: Json[] = []
  const { path, headers } = at.get(route.id)!
  // an answer that does not say whether there is more: whoever asks for no number gets as many as the route gives by itself
  const full = limit ?? Number((fieldsOf(route.query).limit as { _zod?: { def: Json } } | undefined)?._zod?.def.defaultValue ?? 0)
  const behind = 'before' in fieldsOf(route.query) && !(route.id === 'memory.unused') ? 'before' : 'after'
  for (let next: unknown = null; ; ) {
    const url = new URL(path, program.url)
    if (limit !== null) url.searchParams.set('limit', String(limit))
    if (next !== null) url.searchParams.set(behind, String(next))
    const response = await fetch(url, { headers: { ...callerOf(people, route).headers, ...headers } })
    const text = await response.text()
    if (response.status !== 200) throw new Error(`${route.id}, page ${pages.length + 1}: ${response.status} ${text.slice(0, 300)}`)
    const answer = JSON.parse(text) as Json
    pages.push(answer)
    next = 'next' in answer ? answer.next : !LISTS.includes(route) ? null : BEHIND[route.id]!(rowsOf(route, answer), answer, full)
    if (next === null) return pages
    if (pages.length > 2_000) throw new Error(`${route.id} does not end.`)
  }
}
export const rowsOf = (route: Route, answer: Json): Json[] => {
  const lists = Object.entries(answer).filter(([, value]) => Array.isArray(value))
  const name = ROWS[route.id] ?? (lists.length === 1 ? lists[0]![0] : undefined)
  if (name === undefined) throw new Error(`Say in ROWS which of these is the list of ${route.id}: ${lists.map(([one]) => one).join(', ')}.`)
  return answer[name] as Json[]
}
