/**
 * Every list of Specs that comes in pages (#2538), read from its first page to its last: each row is there once and in the same order, also when many have come in
 * one moment, the last page has something on it, and a page goes on where the one before it ended when the last row of that one has gone. The requests are those of
 * the isolation suite, each row that they have made stands there many times, and every moment has the microseconds that `now()` of the database gives it. Studio has
 * the same for its lists (`studio/programs/__tests__/every-list.integration.ts`). Needs TEST_DATABASE_URL.
 */
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { ROUTES, type AnyRouteDef } from '@nexgile/platform-client'
import { requestFor } from '../../../test/helpers/isolation.ts'
import type { Person } from '../../../test/helpers/two-orgs.ts'
import { type FixtureRequest, ISOLATION_FIXTURES, type IsolationFixture } from '../../../test/isolation-fixtures.ts'
import { fieldsOf, type FilledSpecs, fillSpecs, type Json, routeOf } from './filled-lists.ts'

setDefaultTimeout(120_000)

const WAYS = ['offset', 'cursor', 'after', 'before']
const wayOf = (id: string) => WAYS.find((way) => way in fieldsOf(routeOf(id).query))
const LISTS = Object.entries(ROUTES as Record<string, AnyRouteDef>).flatMap(([id, { method }]) => (method === 'GET' && id.startsWith('specs.') && wayOf(id) !== undefined ? [id] : []))

/** What is in these is counted, compared or fetched, and stands in no row: the file beside each has that, and turns their pages. */
const ELSEWHERE: Record<string, string> = {
  'specs.projects.waits': 'specs/__tests__/project-home-waits.integration.ts',
  'specs.sources.without': 'specs/__tests__/source-coverage.integration.ts',
  'specs.sourceQuestions.list': 'specs/source-questions/__tests__/source-questions.integration.ts',
  'specs.ruleSamples.rules': 'specs/rule-samples/__tests__/rule-samples.integration.ts',
  'specs.results.rows': 'specs/results/__tests__/results.integration.ts',
  'specs.contractScope.list': 'specs/demands/__tests__/contract-scope.integration.ts',
  'specs.ruleChecks.rules': 'specs/rule-checks/__tests__/rule-checks.integration.ts',
  'specs.connections.get': 'specs/__tests__/connections.integration.ts',
  'specs.codeUses.get': 'specs/code-uses/__tests__/code-uses.integration.ts',
  'specs.rehearsals.list': 'specs/__tests__/rehearsals.integration.ts',
  'specs.agentChats.steps': 'specs/agent-chat/__tests__/steps.integration.ts',
  'specs.knowledge.sources.notCopied': 'knowledge/__tests__/knowledge-sync-waits.integration.ts',
  'specs.knowledgeConnections.closedFiles': 'knowledge/__tests__/knowledge-readers.integration.ts',
  'specs.knowledgeConnections.places': 'knowledge/__tests__/knowledge-choose.integration.ts',
  // one after another of the documents that wait, around and around: from each one the others
  'specs.suggestions.pendingDocuments': 'specs/__tests__/suggestions.integration.ts',
  // the search by an index, which shows the best first
  'specs.search.query': 'specs/search/__tests__/search.integration.ts',
  'specs.search.everywhere': 'specs/search/everywhere/__tests__/everywhere.integration.ts',
}
const HERE = LISTS.filter((id) => !(id in ELSEWHERE))

/** Lists whose own request has nothing in it: this one makes a row first, in the same place. */
const MADE_BY: Record<string, string> = {
  'specs.comments.listThreads': 'specs.comments.createThread', 'specs.workItems.list': 'specs.workItems.create', 'specs.workItems.comments': 'specs.workItems.comment', 'specs.testBugs.comments': 'specs.testBugs.comment',
  'specs.suggestions.list': 'specs.suggestions.undo', 'specs.agentChats.list': 'specs.agentChats.create', 'specs.knowledge.org.list': 'specs.knowledge.org.createNote', 'specs.demands.list': 'specs.demands.create',
}
/** What is asked beside that, where a list shows a part of its rows by itself. */
const QUERY: Record<string, Record<string, string>> = { 'specs.comments.listThreads': { status: 'all' }, 'specs.suggestions.list': { status: 'all' }, 'specs.parity.items': { level: 'rule' }, 'specs.ruleChecks.mine': { show: 'answered' }, 'specs.unusedCode.get': { view: 'candidate' } }
/** Where the rows stand in an answer that does not call them `items`. */
const ROWS: Record<string, string> = {
  'specs.oldSpecs.findings': 'findings', 'specs.oldSpecs.differences': 'differences', 'specs.codeSorts.pieces': 'pieces', 'specs.pastWork.leftOut': 'works', 'specs.ruleReasons.rules': 'rules',
  'specs.ruleReasons.wishes': 'wishes', 'specs.ruleSamples.file': 'rows', 'specs.wordChanges.texts': 'texts', 'specs.configTables.get': 'rows', 'specs.agentJobs.list': 'jobs', 'specs.outsideActions.lists': 'lists',
}
const rowsOf = (id: string, page: Json): Json[] => page[ROWS[id] ?? 'items']

/** These come in pages of one size, 50 to 200 rows. */
const PAGED = /^(ai_test_set_cases|code_sort_pieces|config_table_rows|config_tables|feature_rules|old_spec_findings|outside_action_lists|parity_run_rows|past_work_items|past_work_sources|rule_reason_rules|rule_wishes|tracker_items|word_change_texts)$/
const ONCE = /^(orgs|sessions|audit_|jobs|job_|api_tokens|legal|spec_search_chunks)/
const many = (table: string): number => (PAGED.test(table) ? 130 : ONCE.test(table) ? 0 : 12)

/** What the same rows once more do not give: rows that stand in the one place that is asked. */
const more = ({ c, at }: Pick<FilledSpecs, 'c' | 'at'>): readonly string[] => {
  const A = `'${c.orgA.id}'`
  const of = (id: string, param: string) => `'${at.get(id)!.params![param]}'`
  const project = (id: string) => of(id, 'projectId')
  const nth = (table: string, where: string) => `update ${table} t set %SET% from (select ctid as row, row_number() over (order by ctid) as n from ${table} where ${where}) x where t.ctid = x.row`
  const numbered = (table: string, set: string, where: string) => nth(table, where).replace('%SET%', set)
  const copies = (table: string, where: string, changed: string, times = 12) => `insert into ${table} select (jsonb_populate_record(one.row, jsonb_build_object('id', gen_random_uuid(), ${changed}))).* from (select t as row from ${table} t where ${where} limit 1) one, generate_series(1, ${times}) n`
  return [
    copies('spec_projects', `org_id = ${A} and archived_at is not null`, `'key', 'ZZ' || n`),
    `update rule_checks c set state = 'confirmed', answered_at = now(), right_text = null, right_key = null, code_wrong = null, landed_at = null, proposal_text = null, proposal_why = null, expert_user_id = '${c.members.A.owner.userId}', rule_id = r.id, document_id = r.document_id
      from (select id, document_id, row_number() over (order by id) as n from feature_rules where project_id = ${project('specs.ruleChecks.mine')}) r, (select ctid as row, row_number() over (order by ctid) as n from rule_checks where project_id = ${project('specs.ruleChecks.mine')}) x where x.n = r.n and c.ctid = x.row`,
    numbered('programme_weeks', `programme_id = ${of('specs.programmeWeeks.list', 'programmeId')}, sent_at = now()`, `org_id = ${A}`),
    `insert into agent_jobs (id, org_id, project_id, spec_id, document_id, kind, source, requested_by, status, base_versions, max_cost_usd, suggestion_count, skipped_count, created_at, finished_at, knowledge_used, guess_count, kept_files, given_files, left_out_files)
      select gen_random_uuid(), d.org_id, d.project_id, d.spec_id, d.id, 'draft', 'person', '${c.members.A.owner.userId}', 'failed', '[]', 1, 0, 0, now(), now(), '[]', 0, '{}', '{}', '{}' from (select * from spec_documents where project_id = ${project('specs.agentJobs.list')} limit 1) d, generate_series(1, 13)`,
    numbered('test_executions', 'case_number = n', `run_id = ${of('specs.testRuns.executions', 'runId')}`),
    `update test_executions e set case_id = ${of('specs.testCases.executions', 'caseId')}, run_id = r.id from (select id, row_number() over (order by id) as n from test_runs where project_id = (select project_id from test_cases where id = ${of('specs.testCases.executions', 'caseId')})) r,
      (select ctid as row, row_number() over (order by ctid) as n from test_executions where project_id = (select project_id from test_cases where id = ${of('specs.testCases.executions', 'caseId')})) x where x.n = r.n and e.ctid = x.row`,
    ...[`project_id = ${project('specs.knowledge.project.list')}`, `project_id is null and f.org_id = ${A}`].map((where) => `with one as (select f from knowledge_files f join knowledge_versions v on v.file_id = f.id and v.version = f.current_version where f.${where} order by f.id limit 1),
      made as (insert into knowledge_files select (jsonb_populate_record(one.f, jsonb_build_object('id', gen_random_uuid(), 'name', 'file ' || n, 'kind', 'file', 'document_id', null))).* from one, generate_series(1, 12) n returning id)
      insert into knowledge_versions select (jsonb_populate_record(v, jsonb_build_object('file_id', made.id, 'object_id', null))).* from made, one join knowledge_versions v on v.file_id = (one.f).id and v.version = (one.f).current_version`),
    numbered('feedback_items', `theme_id = ${of('specs.themeAnswers.reports', 'themeId')}`, `project_id = (select project_id from feedback_themes where id = ${of('specs.themeAnswers.reports', 'themeId')})`),
    // rows that say nothing else would be the same row twice
    `update config_table_rows set cells = jsonb_set(cells, '{0}', to_jsonb('name ' || position || ' ' || row_key)) where org_id = ${A}`,
    `update unused_code_looks set found_total = 130, found = (select jsonb_agg((found -> 0) || jsonb_build_object('name', 'PROGRAM' || n)) from generate_series(1, 130) n) where org_id = ${A}`,
    // the places of a run are one behind the other, and the id of a list says when it was made
    numbered('outside_action_lists', `created_at = created_at - n * interval '1 millisecond'`, `org_id = ${A}`),
    `update outside_action_lists set id = (lpad(to_hex(floor(extract(epoch from created_at) * 1000)::bigint), 12, '0') || '7000' || '8' || substr(md5(id::text), 1, 15))::uuid where org_id = ${A}`,
    numbered('recovery_areas', 'position = n', `run_id = ${of('specs.recovery.areas', 'runId')}`),
    copies('spec_releases', `project_id = ${project('specs.releases.list')} and deleted_at is null`, `'name', 'Release ' || n`),
    `insert into spec_document_shares (org_id, project_id, document_id, user_id, role, created_at, updated_at) select s.org_id, d.project_id, d.id, s.user_id, s.role, now(), now() from (select * from spec_document_shares where user_id = '${c.members.A.viewer.userId}' limit 1) s, spec_documents d
      where d.project_id = s.project_id and d.deleted_at is null and d.id <> s.document_id limit 20`,
    copies('rule_wishes', `project_id = ${project('specs.ruleReasons.wishes')} and key = 'SEC-2' and file_id in (select id from knowledge_files)`, `'key', 'wish ' || n`, 110),
    numbered('old_spec_findings', 'same_id = gen_random_uuid()', `org_id = ${A}`),
    numbered('code_sort_pieces', 'ordinal = n', `org_id = ${A}`),
    `update past_work_sources s set item_id = i.id, left_out = null from (select id, row_number() over (order by id) as n from past_work_items where project_id = ${project('specs.pastWork.items')}) i,
      (select ctid as row, row_number() over (order by ctid) as n from past_work_sources where project_id = ${project('specs.pastWork.items')}) x where x.n = i.n and s.ctid = x.row`,
  ]
}

let filled: FilledSpecs
const who = (id: string): Person => (id === 'specs.shares.mine' ? filled.c.members.A.viewer : filled.c.members.A.owner)
const hasLimit = (id: string) => 'limit' in fieldsOf(routeOf(id).query)
/** What the list is asked for, without what says which page. */
const asked = (id: string, limit: number | undefined): Record<string, string> => ({
  ...Object.fromEntries(Object.entries(filled.at.get(id)!.query ?? {}).filter(([name]) => name !== 'limit' && !WAYS.includes(name))), ...QUERY[id], ...(limit !== undefined && { limit: String(limit) }),
})
/** Where the next page begins. `read`: how many rows were read before it, for a list that says how many there are and not where to go on. */
function nextOf(id: string, page: Json, read: number): string | null {
  const said = page.nextCursor ?? page.next ?? page.nextOffset
  if (said !== undefined && said !== null) return String(said)
  if (page.more === true) return rowsOf(id, page).at(-1)!.id
  return wayOf(id) === 'offset' && typeof page.total === 'number' && read < page.total ? String(read) : null
}
async function pageOf(id: string, limit: number | undefined, next: string | null): Promise<Json> {
  const answer = await filled.ask(id, { ...asked(id, limit), ...(next !== null && { [wayOf(id)!]: next }) }, who(id))
  if (answer.status !== 200) throw new Error(`${id} answered ${answer.status} ${answer.text.slice(0, 300)} for ${next ?? 'the first page'}`)
  return answer.body
}
async function pagesOf(id: string, limit?: number): Promise<Json[]> {
  const pages: Json[] = []
  let read = 0
  for (let next: string | null = null; ;) {
    const page = await pageOf(id, limit, next)
    pages.push(page)
    read += rowsOf(id, page).length
    next = nextOf(id, page, read)
    if (next === null) return pages
    if (pages.length > 500) throw new Error(`${id} does not end.`)
  }
}

beforeAll(async () => {
  filled = await fillSpecs('every-list', LISTS, {
    many, more,
    async before(c, at) {
      for (const [id, maker] of Object.entries(MADE_BY)) {
        const { input } = await (ISOLATION_FIXTURES as Record<string, IsolationFixture>)[maker]!.setup!(c)
        const { method, path, body } = requestFor(routeOf(maker), input)
        const { status, text } = await c.world.call(c.members.A.owner, method, path, body)
        if (status >= 300) throw new Error(`${maker} answered ${status} ${text.slice(0, 300)}`)
        at.set(id, { params: { ...at.get(id)!.params, ...input.params } } satisfies FixtureRequest)
      }
      await c.world.t.admin`insert into feature_flags (key, rules, updated_at, updated_by) values ('specs.outside_actions', ${{ enabled: true, percent: 100 }}::jsonb, now(), 'test')`
    },
  })
  // the switch that a list needs is read again
  filled.w.clock.now += 120_000
  const { admin } = filled.w.t
  const times = (await admin`select table_name as name, array_agg(column_name::text) as columns from information_schema.columns join information_schema.tables using (table_schema, table_name)
    where table_schema = 'public' and table_type = 'BASE TABLE' and data_type = 'timestamp with time zone' and is_generated = 'NEVER' group by 1`) as Array<{ name: string; columns: string[] }>
  await admin.begin(async (tx) => {
    await tx.unsafe('set local session_replication_role = replica')
    for (const { name, columns } of times) await tx.unsafe(`update "${name}" set ${columns.map((one) => `"${one}" = date_trunc('milliseconds', "${one}") + interval '456 microseconds'`).join(', ')}`)
  })
}, 300_000)
afterAll(() => filled?.w.close(), 60_000)

test('the lists that are not turned here are turned in the files that are named here', async () => {
  for (const [id, file] of Object.entries(ELSEWHERE)) {
    expect(LISTS).toContain(id)
    expect(await Bun.file(join(import.meta.dir, '../..', file)).text()).toMatch(/cursor|offset|after=/i)
  }
})

const said = (rows: readonly Json[]) => rows.map((row) => JSON.stringify(row))

describe('each row is there once, in the same order, and the last page has something on it', () => {
  test.each(HERE)('%s', async (id) => {
    let whole: string[] | undefined
    for (const limit of hasLimit(id) ? [undefined, 7, 1] : [undefined]) {
      const pages = await pagesOf(id, limit)
      const all = said(pages.flatMap((page) => rowsOf(id, page)))
      expect(all.length - new Set(all).size).toBe(0)
      expect(rowsOf(id, pages.at(-1)!).length).toBeGreaterThan(0)
      whole ??= all
      expect(all).toEqual(whole)
      for (const { total } of pages) if (typeof total === 'number') expect(total).toBe(all.length)
      if (limit === 1 || !hasLimit(id)) expect(pages.length).toBeGreaterThan(1)
    }
  })
})

/** What a row is called in the tables. */
const idOf = (row: Json): string => row.id ?? row.ruleId ?? row.runId ?? row.demandId ?? row.fileId ?? row.chatId ?? row.documentId ?? (row.run ?? row.demand ?? row.source ?? row.wish ?? row.document)?.id ?? row.userId ?? JSON.stringify(row.number ?? row.version ?? row.n)
/** Where the rows do not have that as their `id`. */
const GOES: Record<string, string> = {
  'specs.members.list': 'spec_project_members where user_id::text = $1', 'specs.activity.list': 'spec_activity where id::text = $1', 'specs.oldSpecs.findings': 'old_spec_findings where same_id::text = $1', 'specs.oldSpecs.differences': 'old_spec_findings where same_id::text = $1',
  'specs.parityRuns.rows': 'parity_run_rows where n::text = $1', 'specs.differences.overview': 'drift_differences where number::text = $1', 'specs.automations.noteVersions': 'automation_note_versions where version::text = $1',
}
/** Counted from the first row on: none of these rows goes by itself, since they were brought in or looked at as a whole. */
const COUNTED = ['specs.configTables.get', 'specs.configTables.flags', 'specs.configTables.jobs', 'specs.unusedCode.get', 'specs.aiTestSets.cases']

describe('the next page begins with the row after the last one that was read, also when that one has gone', () => {
  let tables: string[]
  beforeAll(async () => {
    const named = (await filled.w.t.admin`select c.table_name as name from information_schema.columns c join information_schema.tables t using (table_schema, table_name) where c.table_schema = 'public' and t.table_type = 'BASE TABLE' and c.column_name = 'id' and c.data_type = 'uuid'`) as Array<{ name: string }>
    tables = named.map(({ name }) => `${name} where id = $1`)
  })
  test.each(HERE.filter((id) => !COUNTED.includes(id)))('%s', async (id) => {
    expect(wayOf(id)).not.toBe('offset')
    const limit = hasLimit(id) ? 2 : undefined
    const first = await pageOf(id, limit, null)
    const next = nextOf(id, first, 0)
    const last = rowsOf(id, first).at(-1)!
    const all = (await pagesOf(id)).flatMap((page) => rowsOf(id, page)).map(idOf)
    const { admin } = filled.w.t
    const gone: Array<{ name: string; row: unknown }> = []
    await admin.begin(async (tx) => {
      await tx.unsafe('set local session_replication_role = replica')
      for (const from of GOES[id] ? [GOES[id]] : tables) {
        const name = from.split(' ')[0]!
        for (const { row } of await tx.unsafe(`delete from ${from} returning to_jsonb(${name}.*) as row`, [idOf(last)])) gone.push({ name, row })
      }
    })
    expect(gone.length).toBeGreaterThan(0)
    try {
      const page = rowsOf(id, await pageOf(id, limit, next)).map(idOf)
      expect(page.length).toBeGreaterThan(0)
      expect(page).toEqual(all.slice(all.indexOf(idOf(last)) + 1).slice(0, page.length))
    } finally {
      await admin.begin(async (tx) => {
        await tx.unsafe('set local session_replication_role = replica')
        for (const { name, row } of gone) await tx.unsafe(`insert into "${name}" overriding system value select * from jsonb_populate_record(null::"${name}", $1::text::jsonb)`, [JSON.stringify(row)])
      })
    }
  })
})

describe('a cursor that nobody made is refused or begins a page, and is never an error of the service', () => {
  /** What somebody can make of a cursor, and of what stands in one. */
  const madeOf = (cursor: string): string[] => {
    const text = Buffer.from(cursor, 'base64url').toString('utf8')
    const isText = Buffer.from(text, 'utf8').toString('base64url') === cursor
    const other = [
      (was: string) => `${was}\u0000`, (was: string) => was.slice(0, -2), (was: string) => was.replace(/\d/g, '9'), (was: string) => was.replace(/\d/g, '0'), (was: string) => was.replace(/\d+/, '99999999999999999999'), (was: string) => was.replace(/\d+/, '-1'),
      (was: string) => was.replace(/\d{4}-\d\d-\d\dT/, '2027-02-30T'), (was: string) => was.replace(/T\d\d:/, 'T24:'), (was: string) => was.replace(/[0-9a-f]{8}-/g, "' or 1=1 --"), (was: string) => was.replace(/\d{4}-\d\d-\d\dT/, '0000-00-00T'), (was: string) => was.replace(/\d{4}-\d\d-\d\dT/, '+275760-09-13T'), (was: string) => was.replace(/[.,_|~]/g, ''), (was: string) => `${was}${was}`,
      (was: string) => was.replace(/[0-9a-f]{8}-[0-9a-f-]{27}/, '-'.repeat(36)), (was: string) => was.replace(/"[^"]*"/, '"\\u0000"'), (was: string) => was.replace(/"[^"]*"/g, 'null'), (was: string) => was.replace(/.$/, '\u0000$&'), (was: string) => was.replace(/\d+/, '5000000000'), (was: string) => was.replace(/\d+/, '1.5'),
    ]
    return [...new Set([...other.map((of) => of(cursor)), ...(isText ? other.map((of) => Buffer.from(of(text), 'utf8').toString('base64url')) : []), 'x', '!', '0', '-1', '[]', Buffer.from('[]').toString('base64url'), Buffer.from('null').toString('base64url'), Buffer.from('{}').toString('base64url'), '\u0000', 'x'.repeat(3_000)])].filter((one) => one !== cursor && one !== '')
  }
  // the places of a system of the customer come in the pages of that system, and its cursor is passed on
  test.each(LISTS.filter((id) => id !== 'specs.knowledgeConnections.places'))('%s', async (id) => {
    const limit = hasLimit(id) ? 1 : undefined
    const first = await pageOf(id, limit, null)
    // what has one page only is asked with the cursor of another list
    const next = id in ELSEWHERE ? (first.nextCursor ?? first.next ?? Buffer.from('["2027-01-02T05:04:32.292456Z",7,"a name","01a2273d-97a2-7000-9e62-918f72541c90"]').toString('base64url')) : nextOf(id, first, rowsOf(id, first).length)
    for (const cursor of madeOf(String(next))) {
      const { status } = await filled.ask(id, { ...asked(id, limit), [wayOf(id)!]: cursor }, who(id))
      expect({ cursor, text: Buffer.from(cursor, 'base64url').toString('utf8').slice(0, 200), status: [200, 400].includes(status) ? 'answered' : status }).toEqual({ cursor, text: expect.any(String), status: 'answered' })
    }
  })
})
