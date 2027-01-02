/**
 * Every filter of every list (#2215): what stays of the whole list when somebody asks for a part of it. A filter is a question to the database, or a piece of a
 * program, and what it lets through is compared here with what stands in the rows themselves.
 */
import { wordOfType } from '@nexgile/agent-spec/file-kinds'
import { type AskedList, filtersIn, pickIn, wrongOfList } from '@nexgile/agent-runtime/testing'
import { lookedFor } from '@nexgile/agent-spec/signs'
import type { Route } from '../http/routes.ts'
import { fieldsOf, type FilledLists, type Json, pagesOf, rowsOf } from './filled-lists.ts'

/** Every n-th row of a table of the area "finance" becomes another one: `n` counts them, by `by`. */
export const spread = (table: string, by: string, set: string, where = 'true'): string => `update ${table} t set ${set} from (select ctid as row, row_number() over (order by ${by}) as n from ${table} where area_id = 'finance' and ${where}) x where t.ctid = x.row`
export const VARIED = [
  // alerts: some are over, some are old, and they are about a package, an agent, a workflow or a connection
  spread('alert_times', 'id', `opened_at = date_trunc('second', now()) - (n * 11 % 97) * interval '1 day', since = date_trunc('second', now()) - (n * 11 % 97) * interval '1 day', over_at = case when n % 3 = 0 then date_trunc('second', now()) - (n * 11 % 97) * interval '1 day' + interval '1 hour' end, over_why = case when n % 3 = 0 then 'fine' end, end_told = n % 3 = 0,
    about = (array['{"package": "helpdesk", "agent": "refunds"}', '{"package": "orders"}', '{"connection": "crm"}', '{"package": "letters", "workflow": "letters"}', '{"package": "call._", "workflow": "call:address"}']::jsonb[])[1 + n % 5] || jsonb_build_object('of', n::text)`, 'opened_at is not null'),
  spread('guard_calls', 'id', `result = ${pickIn(['go_on', 'changed', 'ask_a_person', 'blocked'])}, kind = ${pickIn(['prompt', 'tool_call', 'tool_answer', 'reply', 'restore'])}, by_id = case when n % 3 = 0 then 'another-key' else by_id end, by_kind = case when n % 3 = 0 then 'access_key' else by_kind end,
    policies = case when n % 2 = 0 then array['shop@1', 'letters@2'] else array['letters@1'] end, found = case when n % 5 < 2 then '[{"what": "value", "kind": "iban", "name": null, "rule": "hide", "severity": "high", "count": 1}]'::jsonb else '[]'::jsonb end`),
  spread('case_tests', 'id', `state = 'sent', sent_at = now(), body = null`, "state = 'agreed'") + ' and n % 2 = 0',
  spread('case_sets', 'id', `state = 'sent', sent_at = now()`, "state = 'agreed'") + ' and n % 2 = 0',
  spread('case_sets', 'id', `state = 'making'`, "state = 'draft'") + ' and n % 3 = 0',
  spread('case_sets', 'id', `name = ${pickIn(['Réclamations de mars', 'ﬁnal round', 'Straße', 'Zwölf % von_hundert', 'O’Brien and sons'])}`) + ' and n < 40',
  spread('case_set_runs', 'set_id, place', `state = ${pickIn(['waits', 'made', 'double', 'cannot', 'left_out'])}, test_id = case when n % 5 = 1 then coalesce(test_id, gen_random_uuid()) end, same_as = case when n % 5 = 2 then run_id end, reason = case when n % 5 in (3, 4) then 'too_large' end, says = ${pickIn(['confirmed', 'corrected', 'wrong', 'taken_back', 'open'], 'n / 2')}`),
  spread('rechecks', 'id', 'ended_at = case when n % 2 = 0 then now() end, ended_by = case when n % 2 = 0 then made_by end, ended_why = null'),
  spread('recheck_runs', 'recheck_id, place', `outcome = ${pickIn(['fine', 'repaired', 'stays'])}, decided_at = now(), decided_by = case when n % 2 = 0 then 'somebody-else' else (select made_by from rechecks r where r.id = t.recheck_id) end`) + ' and n % 4 > 0',
  spread('quality_rounds', 'id', `state = ${pickIn(['done', 'working', 'stopped'])}, ended_at = case when n % 3 <> 1 then now() end, stopped_at = case when n % 3 = 2 then now() end, made_by = case when n % 2 = 0 then 'somebody-else' else made_by end, name = ${pickIn(['March', 'Straße', 'Réclamations', 'O’Brien'])} || ' ' || n`),
  spread('troubles', 'id', `severity = ${pickIn(['low', 'medium', 'high', 'critical'])}, noted_by = case when n % 3 = 0 then 'mia' end, noted_at = case when n % 3 = 0 then now() end`) + ' and n % 5 > 0',
  spread('said_no', 'number', `what = ${pickIn(['decide', 'write', 'use', 'died'])}, request = 1 + n::int % 3`, 'ended_at is null'),
  spread('said_no', 'number', `ended_by = 'otto', ended_at = now() - n * interval '1 day'`, 'ended_at is null') + ' and n % 3 = 0',
  spread('danger_reports', 'id', `state = ${pickIn(['looked_after', 'done', 'none'])}, decided_by = 'otto', decided_at = now()`, "state = 'open'") + ' and n % 2 = 0',
  spread('person_asks', 'id', `state = 'none', decided_by = 'otto', decided_at = now()`, "state = 'open'") + ' and n % 2 = 0',
  spread('promises', 'id', `state = ${pickIn(['kept', 'none'])}, decided_by = 'otto', decided_at = date_trunc('second', now()) - n * interval '1 minute'`, "state = 'open'") + ' and n % 2 = 0',
  spread('letters_out', 'attempt_id', `decision = null, decided_by = null, decided_at = null, state = ${pickIn(['back', 'late', 'back'])}`, "state <> 'out'"),
  spread('letters_out', 'attempt_id', `decision = ${pickIn(['done', 'right'])}, decided_by = 'otto', decided_at = date_trunc('second', now()) - n * interval '1 minute'`, "state = 'back'") + ' and n % 2 = 0',
  spread('start_lists', 'id', `state = ${pickIn(['going', 'held', 'over'])}, why = (array[null, 'person', 'stopped'])[1 + n % 3], refusal = null, made_by = case when n % 2 = 0 then 'somebody-else' else made_by end,
    data_key = case when n % 3 = 2 then null else coalesce(data_key, '\\x01'::bytea) end, key_id = case when n % 3 = 2 then null else coalesce(key_id, 'k') end`),
  spread('promises', 'id', `from_them = true, is_last = n % 2 = 0, attempt_id = null, planned_by = null, answered_at = null`) + ' and n % 3 = 0',
  spread('person_requests', 'number', `what = ${pickIn(['know', 'copy', 'correct', 'delete', 'limit', 'no_sale', 'no_automation', 'explain'])}`, "state = 'open'"),
  spread('person_requests', 'number', `state = 'over', answered_on = current_date, done_on = current_date - n::int, answer = 'done'`, "state = 'open'") + ' and n % 3 = 0',
  spread('kept_values', 'id', `value = (array['4', '{"says": "He said \\"no\\" to Zoë"}', '"C:\\\\Reports\\\\2026"']::jsonb[])[1 + n % 3], package = ${pickIn(['letters', 'orders', 'helpdesk'])}, workflow = ${pickIn(['one-letter', 'letters'])}, changed_at = date_trunc('second', now()) - n * interval '1 minute'`),
  "update areas set created_at = date_trunc('second', now()) - interval '300 days' where id = 'finance'",
  spread('area_settings', 'number', `back_to = case when n % 4 = 0 and value is not null and replaces > 1 then 1 end, at = date_trunc('second', now()) - (n * 7 % 200) * interval '1 day' - n * interval '1 second', approved_by = case when n % 5 = 0 then (select id from people p where p.id <> t.by_id and p.name is not null order by id limit 1) end`, "name ~ '-[0-9]$'"),
  spread('area_setting_proposals', 'id', `state = 'outdated', decided_by = null, decided_reason = null`, "state = 'refused'") + ' and n % 2 = 0',
  spread('area_setting_proposals', 'id', `decided_at = date_trunc('second', now()) - (n * 13 % 120) * interval '1 day'`, "decided_at is not null"),
  spread('webhook_calls', 'id', `webhook_id = (select id from webhooks w where w.area_id = 'finance' order by id offset n % 3 limit 1), state = ${pickIn(['waits', 'sent', 'given_up', 'not_needed'])}, next_at = case when n % 4 = 0 then date_trunc('second', now()) + interval '1 day' end, ended_at = case when n % 4 > 0 then now() end`),
  spread('agent_memory_calls', 'id', `did = ${pickIn(['read', 'kept', 'changed', 'deleted', 'refused', 'known', 'waits'])}, by = ${pickIn(['agent', 'program', 'person', 'runtime'])}, who = case when n % 4 in (1, 2) then coalesce(who, 'mia') end, run_id = null, request_key = null`),
  spread('agent_memory_state', 'memory_id, number', `kind = ${pickIn(['preference', 'agreement', 'fact'])}, kind_by = 'person'`),
  spread('access_keys', 'id', `role = ${pickIn(['builder', 'approver', 'operator', 'auditor', 'administrator', 'costs'])}, revoked_at = case when n % 4 = 0 then now() end, revoked_by = case when n % 4 = 0 then 'mia' end, created_at = date_trunc('second', now()) - interval '40 days', ends_at = case when n % 5 = 0 then date_trunc('second', now()) - interval '1 day' else date_trunc('second', now()) + interval '9 days' end, name = ${pickIn(['Nightly import', 'Büro', 'O’Brien', 'Straße 7'])} || ' ' || n`, 'worker is null and agent is null and memory is null and guard is null and program is null'),
  // what an agent remembers, and what a program has sent
  spread('agent_memory_entries', 'memory_id, number', `person = case when n % 3 = 0 then null else t.person end, run_id = case when n % 3 = 0 then null else t.run_id end, request_key = case when n % 3 = 0 then null else t.request_key end, access_key = case when n % 3 = 0 then 'their-key' else t.access_key end, source = case when n % 3 = 0 then ${pickIn(['CRM', 'Helpdesk'], 'n / 3')} else t.source end`, "memory_id in (select id from agent_memories where package = '')"),
  spread('area_events', 'number', `at = date_trunc('second', now()) - (n * 7 % 90) * interval '1 day' - n * interval '1 second'`),
  // files of every kind and age, and a case that has to stay
  spread('files', 'id', `type = ${pickIn(['application/pdf', 'image/png', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'text/csv', 'text/html', 'text/plain', 'application/json', 'application/x-made-up', 'message/rfc822', 'audio/mpeg', 'text/calendar', 'image/tiff'])}, added_at = date_trunc('second', now()) - (n * 17 % 400) * interval '1 day' - n * interval '1 second',
    personal = (array[null, '{name}', '{iban,name}', null, '{card}'])[1 + n % 5]::text[]`),
  "insert into legal_holds (area_id, id, kind, target, reason, person, at) select 'finance', 'held-' || id, 'case', id, 'A court asks.', 'mia', now() from (select distinct case_id as id from files where area_id = 'finance' and case_id is not null order by 1 limit 4) c on conflict do nothing",
  // somebody has said yes for a later time, and some questions are for people
  spread('approvals', 'id', `goes_at = case when n % 3 = 0 then date_trunc('second', now()) + n * interval '1 hour' end, role = ${pickIn(['approver', 'operator'])}, due_at = date_trunc('second', now()) + n * interval '2 hours'`, "state = 'open'"),
  spread('questions', 'id', `due_at = date_trunc('second', now()) + n * interval '3 hours', role = null, to_people = array[(select id from people where name = 'Mia' limit 1)]`, "state = 'open'") + ' and n % 2 = 0',
  spread('conversations', 'id', `package = ${pickIn(['helpdesk', 'letters'])}, agent = ${pickIn(['refunds', 'reader', 'writer'])}`),
  spread('event_arrivals', 'id', `outcome = ${pickIn(['started', 'again', 'joined', 'not_wanted', 'hello', 'refused', 'not_proven', 'too_many'])}, run_id = case when n % 8 < 3 then coalesce(run_id, 'run-gone') end, event = ${pickIn(['order.returned', 'Order.sent', 'hello_100%'])}, at = date_trunc('second', now()) - n * interval '1 minute'`),
  // documents of several kinds, questions without an answer yet, and what a measurement says of them
  spread('search_documents', 'id', `about = about || jsonb_build_object('type', ${pickIn(['text/plain', 'application/pdf', 'image/png', 'text/html', 'text/csv', 'application/json', 'text/markdown', 'message/rfc822'])}, 'isInPart', n % 3 = 0, 'source', case when n % 4 = 0 then 'https://help.invalid' end), title = ${pickIn(['Réclamations', 'Straße', 'limits', 'O’Brien'])} || ' ' || n`),
  spread('knowledge_questions', 'id', `state = ${pickIn(['known', 'draft'])}, question = ${pickIn(['How much do we refund?', 'Wie viel erstatten wir für eine Nacht in München?', 'What is “final”?'])} || ' ' || n`),
  spread('knowledge_measured', 'number, way, question_id', `place = case when n % 5 < 3 then n % 11 + 1 end, wrong_place = case when n % 4 = 0 then n % 9 + 1 end, why = case when n % 5 = 3 then ${pickIn(['gone', 'text_gone', 'not_marked'], 'n / 5')} end`),
  spread('knowledge_source_pages', 'source_id, address', `result = ${pickIn(['new', 'changed', 'same', 'double', 'moved', 'missing', 'gone', 'closed', 'broken', 'unreadable', 'left_out'])}, marks = case when n % 3 = 0 then '{speaks_to_model}'::text[] else '{}'::text[] end, title = ${pickIn(['Réclamations', 'Retours', 'FAQ'])} || ' ' || n`),
  spread('knowledge_thing_pairs', 'one_id, two_id', `state = ${pickIn(['open', 'same', 'two'])}, decided_by = case when n % 3 > 0 then 'mia' end, decided_at = case when n % 3 > 0 then now() end`),
  spread('knowledge_facts', 'id', `made_at = date_trunc('second', now()) - (n * 7 % 90) * interval '1 day', by_rule = n % 3 = 0, state = ${pickIn(['draft', 'approved', 'refused', 'gone'])}, decided_by = case when n % 4 > 0 then coalesce(decided_by, 'mia') end, decided_at = case when n % 4 > 0 then now() end, sure = case when n % 6 > 0 then (n * 7 % 101)::int2 end`),
  spread('agent_memory_findings', 'id', `what = ${pickIn(['same', 'against', 'old', 'no_source', 'left'])}, other_memory_id = case when n % 5 < 2 then other_memory_id end, other_number = case when n % 5 < 2 then other_number end, other_version = case when n % 5 < 2 then other_version end`),
  spread('agent_memory_proposals', 'id', `package = ${pickIn(['refund', 'helpdesk'])}, agent = ${pickIn(['letter-reader', 'refunds', 'writer'])}`),
  spread('quality_runs', 'run_id', `is_low = n % 2 = 0, score = 1 + n % 5, severity = ${pickIn(['critical', 'high', 'medium', 'low'])}, kind = ${pickIn(['run', 'answer'])}, day = current_date - (n % 9)::int`),
  `insert into quality_scores (area_id, run_id, agent, judge, title, result, least, most, good_from, cost_usd, at)
    select q.area_id, q.run_id, q.agent, j.id, j.id, 1 + (x.n + j.at) % 5, 1, 5, 4, 0, now() from quality_runs q join (select run_id, agent, row_number() over (order by run_id) as n from quality_runs where area_id = 'finance') x using (run_id, agent)
      join (values ('judge:tone', 0), ('judge:facts', 1)) j (id, at) on x.n % 3 <> j.at where q.area_id = 'finance' on conflict do nothing`,
  spread('quality_round_works', 'round_id, run_id', `is_low = n % 2 = 0, score = 1 + n % 5, severity = ${pickIn(['critical', 'high', 'medium', 'low'])}`, "state = 'judged'"),
]
export const filtersOf = (route: Route): string[] => filtersIn(fieldsOf(route.query))

const ago = (days: number): number => Date.now() - days * 24 * 60 * 60_000
const day = (time: string): string => new Intl.DateTimeFormat('sv', { timeZone: 'Europe/Berlin' }).format(new Date(time))
/** Which days of the area a list with `from`, `to` and `days` is asked for, and whether the time of a row is in them. */
const DAYS = (field: string): AskedList['fits'] => ({
  from: { values: (rows) => edges(rows, field), fits: (row, from) => day(row[field]) >= from },
  to: { values: (rows) => edges(rows, field), fits: (row, to) => day(row[field]) <= to },
  days: { values: () => ['1', '7', '60'], fits: (row, days) => day(row[field]) > day(new Date(ago(Number(days))).toISOString()) },
})
const dayAgo = (days: number): string => day(new Date(ago(days)).toISOString())
const edges = (rows: readonly Json[], field: string): string[] => { const all = [...new Set(rows.map((row) => day(row[field])))].sort(); return [...new Set([all[0]!, all[Math.floor(all.length / 2)]!, all.at(-1)!])].filter(Boolean) }
const groupOf = (kind: string): string => (/^(setting|rules)/.test(kind) ? 'settings' : /^(role|person)/.test(kind) ? 'roles' : kind === 'release' ? 'releases' : /^help/.test(kind) ? 'help' : 'keys')
const own = (field: string) => ({ values: (rows: readonly Json[]) => [...new Set(rows.map((row) => row[field]).filter((one) => one !== null && one !== undefined && one !== '').map(String))], fits: (row: Json, value: string) => String(row[field]) === value })

/** A copy of a row has a name that no setting has. */
const SETTING = { values: (rows: readonly Json[]) => own('name').values(rows).filter((name) => /^[A-Za-z][A-Za-z0-9]*(?:\.[A-Za-z0-9._-]+)?$/.test(name)), fits: own('name').fits }

export const ASKED: Record<string, AskedList> = {
  'secrets.list': {
    fits: { only: (row, only) => (only === 'soon' ? row.daysLeft !== null && row.daysLeft <= 30 : only === 'old' ? row.value !== null && Date.parse(row.value.at) < ago(365) : row.uses.length === 0 && row.purposes === null) },
    finds: { of: ({ name, title, about, owner, uses }) => [name, title, about, owner, ...uses.flatMap((use: Json) => [use.title, use.page])], byWords: true },
  },
  'channel_links.list': {
    fits: { channel: own('channel'), state: ({ person }, state) => (person !== null) === (state === 'linked') },
    finds: { of: ({ name, person }) => [name, person?.name, person?.email] },
  },
  'people.list': { fits: { role: { values: (rows) => [...new Set(rows.flatMap(({ roles }) => roles.map((one: Json) => one.role)))], fits: ({ roles }, role) => roles.some((one: Json) => one.role === role) } }, finds: { of: ({ name, email }) => [name, email] } },
  'people.role_times': {
    fits: {
      person: { values: (rows) => [...new Set(rows.map(({ person }) => person.id))], fits: ({ person }, id) => person.id === id },
      role: own('role'),
      day: { values: () => [dayAgo(0), dayAgo(20), dayAgo(60)], fits: (row, one) => day(row.since) <= one && (row.until === null || day(row.until) >= one) },
    },
    finds: { of: ({ person }) => [person.name, person.email] },
  },
  'people.leavers': { fits: {}, finds: { of: ({ name, email }) => [name, email] } },
  'access_keys.list': {
    fits: {
      only: ({ revokedAt, endsAt }) => revokedAt === null && Date.parse(endsAt) > Date.now(),
      role: (row, role) => row.role === role,
    },
    finds: { of: ({ name, start }) => [name, start], is: ({ name, start }, search) => lookedFor(name).includes(lookedFor(search)) || start.startsWith(search) },
  },
  'alerts.told': {
    fits: {
      alert: own('alert'),
      state: ({ overAt }, state) => (overAt === null) === (state === 'now'),
      days: { values: () => ['1', '7', '30', '90'], fits: ({ openedAt, overAt }, days) => overAt === null || Date.parse(openedAt) >= ago(Number(days)) },
    },
    finds: { of: ({ alert, about, titles }) => [alert, ...Object.values(about as object), ...Object.values(titles as object)] },
  },
  'guard.calls': {
    fits: {
      by: { values: (rows) => [...new Set(rows.map(({ by }) => by.id))], fits: ({ by }, id) => by.id === id },
      result: (row, result) => row.result === result,
      kind: (row, kind) => row.kind === kind,
      policy: { values: (rows) => [...new Set(rows.flatMap(({ policies }) => policies.map((one: string) => one.split('@')[0]!)))], fits: ({ policies }, name) => policies.some((one: string) => one.split('@')[0] === name) },
      only: ({ found }) => found.length > 0,
    },
  },
  'quality_rounds.list': { fits: { state: (row, state) => row.state === state, mine: ({ by }, mine) => mine === 'false' || by.id !== 'somebody-else' }, finds: { of: ({ name }) => [name] } },
  'rechecks.list': { fits: { state: ({ ended }, state) => (ended === null) === (state === 'open') } },
  'rechecks.runs': { fits: { state: (row, state) => row.state === state, by: { values: (rows) => [...new Set(rows.flatMap(({ decided }) => (decided ? [decided.by.id] : [])))], fits: ({ decided }, id) => decided?.by.id === id }, run: own('run') } },
  'case_tests.list': { fits: { state: (row, state) => row.state === state }, finds: { of: ({ caseKey, subject }) => [caseKey, subject] } },
  'case_sets.list': { fits: { state: (row, state) => row.state === state, round: { values: (rows) => [...new Set(rows.flatMap(({ chosen }) => (chosen.round ? [chosen.round.id] : [])))], fits: ({ chosen }, id) => chosen.round?.id === id } }, finds: { of: ({ name }) => [name] } },
  'case_sets.runs': { fits: { state: (row, state) => row.state === state, says: (row, says) => row.says === says } },
  'releases.list': { fits: { package: own('package'), only: ({ isActive }) => isActive } },
  'troubles.list': {
    whole: { withNoted: 'true' },
    fits: { severity: { values: () => ['low', 'medium', 'high', 'critical', 'low,critical'], fits: ({ severity }, asked) => asked.split(',').includes(severity) }, withNoted: ({ notedAt }, all) => all === 'true' || notedAt === null },
    not: { order: 'says how they stand there: `troubles.integration.ts`' },
  },
  'said_no.list': {
    whole: { each: 'state', is: (row, state) => (row.endedAt === null) === (state === 'open') }, fits: { what: (row, what) => row.what === what, request: (row, request) => row.request === Number(request) },
    not: { search: 'the rows do not say who it is: `said-no.integration.ts`' },
  },
  'start_lists.list': { fits: { state: (row, state) => (row.state === 'over') === (state === 'over'), mine: ({ by }) => by.id !== 'somebody-else' } },
  'promises.list': { fits: { of: ({ isWanted }, of) => isWanted === (of === 'them') }, whole: { each: 'list', is: (row, list) => (row.state === 'open') === (list !== 'over') } },
  'came_back.list': { fits: {}, whole: { each: 'list', is: (row, list) => (list === 'late' ? row.isLate : !row.isLate && (row.decision === null) === (list === 'open')) } },
  'danger_reports.list': { fits: {}, whole: { each: 'state', is: (row, state) => row.state === state } },
  'person_asks.list': { fits: {}, whole: { each: 'state', is: (row, state) => row.state === state } },
  'person_requests.list': {
    whole: { each: 'state', is: (row, state) => row.state === state }, fits: { what: (row, what) => row.what === what },
    finds: { of: ({ number, who }) => [` ${number} `, who?.name, ...(who?.texts ?? [])], is: ({ number, who }, search) => String(number) === search || [who?.name ?? '', ...(who?.texts ?? [])].some((one) => lookedFor(one).includes(lookedFor(search))) },
  },
  'kept.list': {
    fits: { package: own('package'), workflow: own('workflow') },
    finds: { of: ({ name, workflow, title, key, value }) => [name, workflow, title, key?.value, typeof value === 'string' ? value : value?.says] },
  },
  'settings.changes': {
    fits: {
      ...DAYS('at'),
      result: { values: () => ['back', 'refused', 'outdated'], fits: ({ backTo }, result) => result === 'back' && backTo > 0 },
      name: SETTING,
      person: { values: (rows) => [...new Set(rows.flatMap(({ by, approvedBy }) => [by.id, ...(approvedBy ? [approvedBy.id] : [])]))], fits: ({ by, approvedBy }, id) => by.id === id || approvedBy?.id === id },
    },
    finds: { of: ({ name, reason, by, approvedBy }) => [name, reason, by.name, approvedBy?.name] },
  },
  'changes.not_done': {
    fits: { ...DAYS('decidedAt'), name: SETTING, result: (row, result) => row.result === result, person: { values: (rows) => [...new Set(rows.map(({ by }) => by.id))], fits: ({ by }, id) => by.id === id } },
    finds: { of: ({ name, reason, by, decidedBy, decidedReason }) => [name, reason, by.name, decidedBy?.name, decidedReason] },
  },
  'new_parts.changes': { fits: { part: (row, part) => row.part === part } },
  'webhook_calls.list': { fits: { webhook: own('webhook'), run: own('run'), state: (row, state) => row.state === state } },
  'memory.list': { fits: { package: own('package'), agent: own('agent') }, finds: { of: ({ about }) => [about.value] } },
  'memory.calls': { fits: { did: (row, did) => row.did === did, by: (row, by) => row.by === by, package: own('package'), agent: own('agent') } },
  'event_addresses.arrivals': {
    fits: {
      only: ({ outcome }, only) => (only === 'none' ? ['refused', 'not_proven', 'too_many'].includes(outcome) : outcome === only),
      find: { values: (rows) => [...new Set(rows.flatMap(({ event, eventId, run }) => [event, eventId, run?.id]).filter((one) => typeof one === 'string'))], fits: ({ event, eventId, run }, find) => event?.toLowerCase().startsWith(find.toLowerCase()) || eventId?.startsWith(find) || run?.id === find },
    },
  },
  'event_addresses.list': { countsAll: true, fits: { state: (row, state) => row.state === state }, finds: { of: ({ title, workflowTitle, packageTitle, workflow, package: name, id }) => [title, workflowTitle, packageTitle, workflow, name, id], byWords: true } },
  'schedules.list': {
    countsAll: true,
    fits: { state: (row, state) => row.state === state },
    finds: { of: ({ title, workflowTitle, packageTitle, workflow, package: name, call }) => (call ? [title, call.method, call.path, call.connection] : [title, workflowTitle, packageTitle, workflow, name]), byWords: true },
  },
  'memory.entries': {
    fits: {
      from: (row, from) => (row.package === '') === (from === 'programs'),
      source: { values: (rows) => [...new Set(rows.flatMap(({ program }) => (program ? [program.source] : [])))], fits: ({ program }, source) => program?.source === source },
      kind: { values: () => ['preference', 'agreement', '-'], fits: (row, kind) => (row.kind ?? '-') === kind },
      package: own('package'), agent: own('agent'),
    },
  },
  'memory.proposals': { fits: { package: own('package'), agent: own('agent') } },
  'memory.findings': { whole: { each: 'what', is: (row, what) => row.what === what }, fits: {} },
  'memory_entries.list': { fits: { from: ({ agent, source }, from) => (source !== null || agent === null) === (from === 'programs'), kind: own('kind'), source: own('source'), key: own('key') }, not: { ownerKind: 'whose entries the list has: `memory-entries.integration.ts`', owner: 'the same' } },
  'files.list': {
    fits: {
      kind: ({ type }, kind) => wordOfType(type) === kind,
      origin: ({ who }, origin) => ['agent', 'workflow'].includes(who.kind) === (origin === 'written'),
      olderThanDays: { values: () => ['1', '30', '100', '400'], fits: ({ addedAt }, days) => Date.parse(addedAt) < ago(Number(days)) },
      ids: { values: (rows) => [rows[0]!.id, `${rows.at(-1)!.id},${rows[1]!.id},nobody`], fits: ({ id }, ids) => ids.split(',').includes(id) },
      only: ({ kept, personal }, only) => (only === 'held' ? kept.why === 'hold' : only === 'personal' ? personal.length > 0 : personal.some((one: string) => ['iban', 'card'].includes(one))),
    },
    not: { sha256: 'the content of a file, which no row has: `area-files.integration.ts`', mark: 'the number in its bytes: the same' },
    finds: {
      of: ({ name, case: of, who }) => [name, of?.key, who.kind === 'person' ? who.name : null],
      is: ({ name, case: of, who }, search) => [name, who.kind === 'person' ? who.name : null].some((one) => lookedFor(one ?? '').includes(lookedFor(search))) || (of?.key ?? '').toLowerCase().startsWith(search.toLowerCase()),
    },
  },
  'inbox.list': {
    whole: { each: 'later', is: ({ goesAt }, later) => (goesAt !== null) === (later === 'yes') },
    fits: {
      kind: (row, kind) => row.kind === kind,
      role: own('role'),
      for: ({ role }, whose) => (role === null || role.startsWith('person:')) === (whose === 'me'),
      until: { values: () => [1, 2, 20].map((days) => new Date(Date.now() + days * 86_400_000).toISOString()), fits: ({ until }, before) => Date.parse(until) < Date.parse(before) },
    },
    finds: { of: ({ caseKey, subject }) => [caseKey, subject] },
  },
  'conversations.list': { fits: { package: own('package'), agent: own('agent') }, not: { search: 'looks in what was said, which no row has: `search.integration.ts` of the conversations' } },
  'conversations.all': { fits: { package: own('package'), agent: own('agent'), person: { values: (rows) => [...new Set(rows.flatMap(({ person }) => (person ? [person.id] : [])))], fits: ({ person }, id) => person?.id === id } } },
  'evidence.changes': { whole: { from: dayAgo(100) }, fits: { from: DAYS('at').from!, to: DAYS('at').to!, group: ({ kind }, group) => groupOf(kind) === group } },
  'evidence.exceptions': { whole: { from: dayAgo(100) }, fits: { from: DAYS('at').from!, to: DAYS('at').to!, kind: (row, kind) => row.kind === kind } },
  'knowledge_bases.documents': {
    fits: { kind: (row, kind) => row.kind === kind, only: ({ isInPart, readers }, only) => (only === 'in_part' ? isInPart : readers !== null) },
    finds: { of: ({ name, title }) => [name, title] },
    not: { version: 'another list: `documents.integration.ts` of the knowledge bases' },
  },
  'knowledge_bases.questions': { whole: { each: 'state', is: (row, state) => row.state === state }, fits: {}, finds: { of: ({ question, marks }) => [question, ...marks.map(({ title }: Json) => title)] } },
  'knowledge_bases.measurement': {
    fits: {
      only: ({ ways: [way] }, only) => (only === 'all' ? true : only === 'missed' ? way.why === null && (way.place === null || way.place > 5) : only === 'wrong' ? way.wrongPlace !== null && way.wrongPlace <= 5 : only === 'gone' ? way.why !== null : false),
    },
  },
  'knowledge_bases.source_pages': {
    fits: {
      group: { values: () => ['new', 'changed', 'same', 'double', 'moved', 'missing', 'gone', 'closed', 'broken', 'unreadable', 'left_out', 'new,changed,gone'], fits: (row, groups) => groups.split(',').includes(row.group) },
      marked: ({ marks }, marked) => marked === 'false' || marks.length > 0,
    },
    finds: { of: ({ address, title, folder }) => [address, title, folder] },
  },
  'knowledge_facts.of_document': { whole: { each: 'state', is: (row, state) => row.state === state }, fits: {} },
  'knowledge_bases.people': { fits: {}, finds: { of: ({ name }) => [name], is: ({ id, name }, search) => [id, name ?? ''].some((one) => lookedFor(one).includes(lookedFor(search))) || null! } },
  'knowledge_facts.whole_facts': {
    whole: { confirmed: 'all' },
    fits: {
      kind: { values: (rows) => { const all = [...new Set(rows.flatMap(({ from, to }) => [from.kind, to.kind]))]; return [...all, all.join(','), 'nothing'] }, fits: ({ from, to }, kinds) => [from.kind, to.kind].some((one) => kinds.split(',').includes(one)) },
      link: own('link'),
      document: { values: (rows) => [...new Set(rows.map(({ document }) => document.name)), 'nothing'], fits: ({ document }, name) => document.name === name },
      since: DAYS('foundAt').from!, until: DAYS('foundAt').to!,
      sure: { values: () => ['0', '50', '100'], fits: (row, sure) => row.sure !== null && row.sure >= Number(sure) },
      confirmed: ({ state, decided }, confirmed) => confirmed === 'all' || (confirmed === 'no' ? state === 'draft' : state === 'approved' && (confirmed === 'yes' || decided.byRule === (confirmed === 'rule'))),
    },
    not: { from: 'a thing of the picture: `knowledge-facts.integration.ts`', to: 'the same' },
  },
  'knowledge_facts.pairs': { whole: { each: 'state', is: (row, state) => row.state === state }, fits: {} },
  'knowledge_facts.things': { fits: { kind: own('kind') }, not: { search: 'finds a name also as another document writes it: `facts.integration.ts`' } },
  'quality.runs': {
    fits: {
      kind: { values: () => ['run', 'answer'], fits: (row, kind) => row.kind === kind },
      judge: { values: () => ['judge:tone', 'judge:facts'], fits: ({ judges }, judge) => judges.some(({ id, result }: Json) => id === judge && result < 4) },
      low: ({ isLow }, low) => low === 'false' || isLow,
    },
    not: { package: 'goes only with an agent: `quality.integration.ts`', agent: 'the same', tool: 'of calls alone: `quality-calls.integration.ts`', only: 'the same', result: 'goes only with a judge: `quality.integration.ts`', order: 'says how they stand there' },
  },
  'quality_rounds.runs': { fits: { low: ({ isLow }, low) => low === 'false' || isLow }, not: { judge: 'no row says it without a model: `quality-rounds.integration.ts`', reason: 'the same' } },
}

/** What goes wrong: a line for each question whose answer is not the rows that fit. `unseen`: values that say nothing here, because no row or each one fits. */
export function wrongOf(filled: FilledLists, route: Route): ReturnType<typeof wrongOfList> {
  const was = filled.at.get(route.id)!
  const fields = fieldsOf(route.query)
  const limit = 'limit' in fields ? (route.id === 'quality.runs' ? 20 : 50) : null
  return wrongOfList({
    asked: ASKED[route.id]!, fields,
    async pages(query) {
      const url = new URL(was.path, 'http://x')
      for (const [name, value] of Object.entries(query)) url.searchParams.set(name, value)
      filled.at.set(route.id, { ...was, path: url.pathname + url.search })
      try { return (await pagesOf(filled, route, limit)).map((answer) => ({ rows: rowsOf(route, answer), count: typeof answer.count === 'number' ? answer.count : null })) } finally { filled.at.set(route.id, was) }
    },
  })
}
