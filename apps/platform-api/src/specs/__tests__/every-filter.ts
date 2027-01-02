/**
 * Every filter of every list of Specs (#2512): rows of every kind, what each filter is asked for, and which rows have to come. What comes is compared with the rows themselves by
 * `wrongOfList` of packages/agent-runtime/src/testing, as for the lists of Studio and of the Runtime.
 */
import { pickIn, wrongOfList } from '@nexgile/agent-runtime/testing'
import { WORK_ITEM_QUERY_FIELDS } from '@nexgile/platform-client'
import { MANY_RECORDS, RECORDS, recordsVaried } from './every-filter-records.ts'
import { PROJECTS, projectsVaried } from './every-filter-projects.ts'
import { RULES, rulesVaried } from './every-filter-rules.ts'
import { fieldsOf, type FilledSpecs, type Json, routeOf } from './filled-lists.ts'
import { ago, anyOf, type AskedSpecs, byId, byWords, day, day10, type Filled, flag, NAMES, own, spread, thing, THINGS } from './filters.ts'

export const ASKED = (filled: Filled): Record<string, AskedSpecs> => ({ ...WORK(filled), ...RECORDS(filled), ...RULES(filled), ...PROJECTS(filled) })
/** Lists with filters that are asked for in another test, because no row of them says what the filter means. */
export const ELSEWHERE: Record<string, readonly string[]> = {
  // whom a comment of this document can name
  'specs.members.list': ['specs/__tests__/guests.integration.ts', 'specs/__tests__/members-only-comments.integration.ts'],
  'specs.projects.stage': ['specs/__tests__/project-home-stages.integration.ts'],
  'specs.projects.waits': ['specs/__tests__/project-home-waits.integration.ts'],
  // documents with the suggestions that wait in them, by who made these
  'specs.suggestions.pendingDocuments': ['specs/__tests__/suggestions.integration.ts'],
  'specs.sources.without': ['specs/__tests__/source-coverage.integration.ts'],
  'specs.sourceQuestions.list': ['specs/source-questions/__tests__/source-questions.integration.ts'],
  'specs.ruleSamples.rules': ['specs/rule-samples/__tests__/rule-samples.integration.ts'],
  'specs.ruleSamples.file': ['specs/rule-samples/__tests__/rule-samples.integration.ts'],
  'specs.ruleChecks.rules': ['specs/rule-checks/__tests__/rule-checks.integration.ts'],
  'specs.ruleChecks.mine': ['specs/rule-checks/__tests__/rule-checks.integration.ts'],
  // which rows of a comparison belong to a rule or to a group
  'specs.parityRuns.rows': ['specs/__tests__/parity-runs.integration.ts'],
  // each number of the page with the rows that it counts
  'specs.results.rows': ['specs/results/__tests__/results.integration.ts'],
  // the same function as `specs.controls.list`, for all projects that use the list
  'specs.controlLists.controls': ['specs/controls/__tests__/controls.integration.ts'],
  // what hangs on one thing, and what a host says: no lists of ours
  'specs.connections.get': ['specs/__tests__/connections.integration.ts'],
  'specs.codeUses.get': ['specs/code-uses/__tests__/code-uses.integration.ts'],
  'specs.knowledgeConnections.places': ['knowledge/__tests__/knowledge-choose.integration.ts'],
  'specs.knowledgeConnections.closedFiles': ['knowledge/__tests__/knowledge-source-readers-http.integration.ts'],
  // the same function as `specs.knowledge.project.list`
  'specs.knowledge.org.list': ['knowledge/owners/__tests__/owners.integration.ts', 'knowledge/tree/__tests__/tree-groups.integration.ts'],
  'specs.knowledge.tree.level': ['knowledge/tree/__tests__/tree.integration.ts'],
  // the search by an index, which shows the best first
  'specs.search.query': ['specs/search/__tests__/search.integration.ts', 'specs/search/__tests__/partly.integration.ts'],
  'specs.search.everywhere': ['specs/search/everywhere/__tests__/everywhere.integration.ts'],
}
const WORK = ({ c }: Filled): Record<string, AskedSpecs> => {
  const me = c.members.A.owner.userId
  const today = new Date().toISOString().slice(0, 10)
  return {
    'specs.workItems.list': {
      // what an item waits for comes only when somebody asks for that column
      always: { tz: 'UTC', fields: WORK_ITEM_QUERY_FIELDS.join() },
      fits: {
        status: anyOf('status', ['backlog', 'ready', 'blocked', 'in_progress', 'in_review', 'done', 'canceled']),
        priority: anyOf('priority', ['urgent', 'high', 'medium', 'low', 'none']),
        type: anyOf('type', ['feature', 'bug', 'chore', 'test', 'docs']),
        assignee: byId(({ assigneeId }) => assigneeId, { me }),
        label: { values: () => ['Größe', 'größe', 'Øko', 'no such label'], fits: ({ labels }, label) => labels.some(({ name }: Json) => name.toLowerCase() === label.toLowerCase()) },
        labeled: flag(({ labels }) => labels.length > 0),
        specId: byId(({ specId }) => specId),
        parent: byId(({ parentId }) => parentId),
        id: byId(({ id }) => id, { none: false }),
        fromPast: { values: () => ['with'], fits: () => true },
        due: {
          values: () => ['overdue', 'this_week', `before:${today}`, `after:${today}`],
          fits: ({ dueDate, status }, value) => dueDate !== null && (value === 'overdue' ? dueDate < today && !['done', 'canceled'].includes(status) : value.startsWith('before:') ? dueDate < today : value.startsWith('after:') ? dueDate > today : inWeekOf(today, dueDate)),
        },
        dated: flag(({ startDate, dueDate }) => startDate !== null || dueDate !== null),
        dates: { values: () => [`${addDays(today, -3)}..${addDays(today, 2)}`, `${addDays(today, 3)}..${addDays(today, 40)}`], fits: ({ startDate, dueDate }, range) => (startDate ?? dueDate) !== null && (startDate ?? dueDate) <= range.split('..')[1]! && (dueDate ?? startDate) >= range.split('..')[0]! },
        updatedSince: { values: (rows) => [rows[Math.floor(rows.length / 2)]!.updatedAt], fits: ({ updatedAt }, since) => updatedAt >= since },
        blocked: flag(({ status, waitsFor, openRequests }) => status === 'blocked' || (!['done', 'canceled'].includes(status) && (openRequests > 0 || (waitsFor ?? []).some((one: Json) => !['done', 'canceled'].includes(one.status))))),
      },
      finds: byWords(({ title }) => [title], { key: ({ key }) => key }),
      not: {
        statusId: 'statuses of a project: `work-items/__tests__/statuses.integration.ts`', phase: 'phases by today: `work-items/__tests__/views.integration.ts`', hasPullRequest: 'the same', linked: '`work-items/__tests__/context.integration.ts`', linkedTo: 'the same', reworded: '`work-items/__tests__`',
        sort: 'an order, and no filter: below', fields: 'which columns', tz: 'whose day it is',
      },
    },
    // the work items of all projects: those of one person, as the page asks for them; the other questions are those of the list above (`work-items/query.ts`)
    'specs.workItems.myWork': {
      always: { tz: 'UTC', assignee: me },
      fits: { status: anyOf('status', ['backlog', 'ready', 'blocked', 'in_progress', 'in_review', 'done', 'canceled']), priority: anyOf('priority', ['urgent', 'high', 'medium', 'low', 'none']) },
      finds: byWords(({ title }) => [title], { key: ({ key }) => key }),
      not: Object.fromEntries(['statusId', 'type', 'assignee', 'label', 'labeled', 'phase', 'specId', 'parent', 'id', 'hasPullRequest', 'linked', 'linkedTo', 'blocked', 'reworded', 'fromPast', 'due', 'dates', 'dated', 'updatedSince', 'sort', 'fields', 'tz'].map((one) => [one, 'asked of the list of a project'])),
    },
    'specs.testCases.list': {
      fits: { status: own('status', ['draft', 'active', 'deprecated']), assignee: byId(({ defaultAssignee }) => defaultAssignee?.id, { me }), label: byId(({ labels }) => labels[0]?.id, { none: false }) },
      finds: byWords(({ title }) => [title], { key: ({ key }) => key }),
      not: { result: 'the last result of a case is in no row: `testing/__tests__/test-cases.integration.ts`', workItem: 'the same', criterion: 'the same', noRule: '`testing/__tests__/test-rules.integration.ts`', rule: 'the same', feature: 'the same', variant: '`specs/product-variants/__tests__`', groupBy: 'how they stand together' },
    },
    'specs.testRuns.list': {
      fits: {
        status: own('status', ['draft', 'in_progress', 'completed']), owner: byId(({ owner }) => owner?.id, { none: false, me }),
        system: { values: () => ['new', 'old', 'other'], fits: ({ system }, value) => (system ?? 'new') === value },
        createdAfter: { values: (rows) => [rows[3]!.createdAt, rows[20]!.createdAt], fits: ({ createdAt }, from) => createdAt >= from },
        createdBefore: { values: (rows) => [rows[3]!.createdAt, rows[20]!.createdAt], fits: ({ createdAt }, to) => createdAt < to },
      },
      finds: byWords(({ name }) => [name]),
    },
    'specs.testRuns.executions': {
      fits: { result: own('result', ['untested', 'pass', 'fail', 'blocked', 'skipped', 'invalid']), tester: byId(({ tester }) => tester?.id, { me }) },
      finds: byWords(({ caseTitle }) => [caseTitle], { key: ({ caseKey }) => caseKey }),
      not: { groupBy: 'how they stand together' },
    },
    'specs.testBugs.list': {
      fits: {
        status: own('status', ['unresolved', 'planned', 'declined', 'resolved']), assignee: byId(({ assignee }) => assignee?.id, { me }), reporter: byId(({ reporter }) => reporter?.id, { none: false, me }),
        run: byId(({ run }) => run?.id, { none: false }), execution: byId(({ execution }) => execution?.id, { none: false }), case: byId(({ case: of }) => of?.id, { none: false }),
      },
      finds: byWords(({ title }) => [title], { key: ({ key }) => key }),
    },
    'specs.openPoints.list': {
      // those that are open stand by the day that they are due, and the others do not
      whole: { each: 'state', values: ['all', 'proposed', 'open', 'decided', 'confirmed', 'wrong', 'dismissed'], is: ({ state }, value) => value === 'all' || state === value },
      countsAll: true,
      fits: {
        kind: own('kind', ['contradiction', 'assumption']), owner: byId(({ ownerId }) => ownerId, { me }),
        specId: byId(({ links }) => links.find((one: Json) => one.spec)?.spec.id, { none: false }),
      },
      finds: byWords(({ title, note, assumed, howToCheck, ifWrong, decision }) => [title, note, assumed, howToCheck, ifWrong, decision?.decision, decision?.reason], { key: ({ key }) => key }),
      not: { view: '`open-points` of a code area: `specs/__tests__/oddities.integration.ts`', verdict: 'the same', documentId: '`specs/__tests__/open-points.integration.ts`', chatId: 'the same' },
    },
    'specs.changeRequests.list': { countsAll: true, fits: { state: own('state', ['draft', 'in_review', 'decided', 'done']) }, finds: byWords(({ title, askedBy }) => [title, askedBy], { key: ({ key }) => key }) },
    'specs.feedback.list': {
      fits: {
        status: own('status', ['new', 'triaged', 'planned', 'done', 'declined', 'duplicate']), source: own('source', ['web_form', 'api', 'mcp', 'member', 'application', 'alarm', 'email']), theme: byId(({ theme }) => theme?.id),
        days: { values: () => ['7', '30'], fits: ({ createdAt }, days) => Date.parse(createdAt) >= Date.now() - Number(days) * 86_400_000 },
      },
      finds: byWords(({ title }) => [title], { key: ({ key }) => key }),
    },
    'specs.themes.list': {
      fits: {
        status: own('status', ['open', 'planned', 'shipped', 'archived']), type: { values: () => ['bug', 'feature_request', 'enhancement', 'other'], fits: ({ type }, value) => type === value },
        priority: own('priority', ['urgent', 'high', 'medium', 'low', 'none']), assignee: byId(({ assignee }) => assignee?.userId, { me }), key: own('key'),
      },
      not: { sort: 'an order', feature: '`feedback/__tests__`', label: 'the same' },
    },
  }
}
const addDays = (date: string, days: number): string => day10(new Date(Date.parse(date) + days * 86_400_000).toISOString())
const inWeekOf = (today: string, date: string): boolean => {
  const monday = addDays(today, -((new Date(today).getUTCDay() + 6) % 7))
  return date >= monday && date <= addDays(monday, 6)
}

// ── rows of every kind ───────────────────────────────────────────────────────

const MANY = /^(work_items|test_cases|test_runs|test_executions|test_bugs|open_points|open_point_links|open_point_sides|change_requests|feedback_items|feedback_themes)$/
export const many = (table: string): number => (MANY.test(table) || MANY_RECORDS.test(table) ? 40 : 0)

const DECIDED = pickIn(['open', 'proposed', 'decided', 'confirmed', 'open', 'wrong', 'dismissed'])
const isOut = `${DECIDED} not in ('open', 'proposed')`

export const varied = ({ c, at }: Filled): readonly string[] => {
  const { owner, admin, editor, viewer } = c.members.A
  const somebody = (n = 'n') => `(array['${owner.userId}', null, '${admin.userId}', '${editor.userId}', null, '${viewer.userId}'])[1 + (${n}) % 6]::uuid`
  const project = (id: string) => at.get(id)!.params!.projectId
  const ofA = `org_id = '${c.orgA.id}'`
  return [
    `update users set display_name = v.name from (values ('${owner.userId}', 'Anna Groß'), ('${admin.userId}', 'Søren Łukasz'), ('${editor.userId}', 'Maeve O’Connor'), ('${viewer.userId}', 'İpek Yılmaz')) v (id, name) where users.id = v.id::uuid`,
    spread('work_items', 'id', `title = ${thing()}, status = ${pickIn(['backlog', 'ready', 'blocked', 'in_progress', 'in_review', 'done', 'canceled'])}, status_id = null, blocked_reason = case when n % 7 = 2 then 'Waits' end, priority = ${pickIn(['urgent', 'high', 'medium', 'low', 'none'], 'n / 2')},
      type = ${pickIn(['feature', 'bug', 'chore', 'test', 'docs'], 'n / 3')}, assignee_user_id = ${somebody('n / 2')}, start_date = case when n % 4 = 1 then ${day('n % 11 - 12')} end, due_date = case when n % 3 = 0 then ${day('n % 23 - 2')} end,
      spec_id = case when n % 3 = 0 then null else spec_id end, updated_at = ${ago('n * 5 % 97')}`, ofA),
    // the list of work items has none of its own in the isolation suite
    `update work_items t set project_id = '${project('specs.workItems.list')}', spec_id = case when spec_id is not null then (select id from specs where project_id = '${project('specs.workItems.list')}' order by id limit 1) end, number = 1000 + x.n
      from (select id, row_number() over (order by id) as n from work_items where ${ofA} order by id limit 130) x where t.id = x.id`,
    `update work_items w set parent_id = (select p.id from work_items p where p.project_id = w.project_id and p.id <> w.id order by p.number limit 1 offset w.number % 3) where w.project_id = '${project('specs.workItems.list')}' and w.number % 5 = 0`,
    `insert into work_item_dependencies (org_id, project_id, item_id, waits_for_id, origin) select w.org_id, w.project_id, w.id, o.id, 'record' from work_items w join work_items o on o.project_id = w.project_id and o.number = w.number + 1
      where w.project_id = '${project('specs.workItems.list')}' and w.number % 6 = 0 on conflict do nothing`,
    `insert into work_item_labels (id, org_id, project_id, name, colour) select gen_random_uuid(), '${c.orgA.id}', '${project('specs.workItems.list')}', name, '#2563eb' from unnest(array['Größe', 'Øko', 'Plain']) name`,
    `insert into work_item_label_links (org_id, item_id, label_id) select w.org_id, w.id, l.id from work_items w join work_item_labels l on l.project_id = w.project_id where w.project_id = '${project('specs.workItems.list')}' and ((l.name = 'Größe' and w.number % 3 = 0) or (l.name = 'Øko' and w.number % 4 = 0))`,
    spread('test_cases', 'id', `title = ${thing()}, status = ${pickIn(['draft', 'active', 'deprecated'])}, default_assignee_id = ${somebody('n / 2')}, updated_at = ${ago('n')}`, ofA),
    spread('test_runs', 'id', `name = ${thing()}, status = ${pickIn(['draft', 'in_progress', 'completed'])}, started_at = case when n % 3 > 0 then ${ago('n')} end, completed_at = case when n % 3 = 2 then ${ago('n')} end, owner_id = ${somebody('n / 2')},
      system = ${pickIn(['new', 'old', 'other'], 'n / 4')}, system_name = case when ${pickIn(['new', 'old', 'other'], 'n / 4')} = 'other' then 'Warenwirtschaft' end, created_at = ${ago('n * 3')}, deleted_at = null`, ofA),
    spread('test_executions', 'id', `case_title = ${thing()}, result = ${pickIn(['untested', 'pass', 'fail', 'blocked', 'skipped', 'invalid'])}, finished_at = case when n % 6 > 0 then ${ago('n')} end, tester_id = ${somebody('n / 2')}`, ofA),
    spread('test_bugs', 'id', `title = ${thing()}, description = 'x', status = ${pickIn(['unresolved', 'planned', 'declined', 'resolved'])}, resolved_at = case when n % 4 = 3 then ${ago('n')} end, assignee_id = ${somebody('n / 2')}, reporter_id = ${somebody('n / 3')}, run_id = case when n % 3 > 0 then run_id end, execution_id = case when n % 3 > 0 then execution_id end, case_id = case when n % 4 > 0 then case_id end`, ofA),
    spread('open_points', 'id', `kind = ${pickIn(['contradiction', 'assumption'], 'n / 2')}, title = ${thing()}, state = ${DECIDED}, note = case when n % 2 = 0 then ${pickIn([...NAMES], 'n / 3')} end, owner_user_id = ${somebody('n / 2')}, due_on = case when n % 3 = 0 then ${day('n % 17 - 5')} end,
      decided_at = case when ${isOut} then ${ago('n')} end, decision = case when ${isOut} then ${pickIn(THINGS, 'n / 4')} end, reason = case when ${isOut} then ${pickIn(NAMES, 'n / 5')} end, assumed = case when ${pickIn(['contradiction', 'assumption'], 'n / 2')} = 'assumption' then ${pickIn(THINGS, 'n / 6')} end,
      rule_id = null, rule_ref = null, rule_text = null, rule_key = null, evidence_keys = null, verdict = null`, `${ofA} and kind in ('contradiction', 'assumption')`),
    spread('change_requests', 'id', `title = ${thing()}, asked_by = ${pickIn(NAMES, 'n / 2')}, why = null, what = null, state = ${pickIn(['draft', 'in_review', 'decided', 'done'])}, sent_at = case when n % 4 > 0 then ${ago('n + 9')} end, policy = case when n % 4 > 0 then policy end, effect = case when n % 4 > 0 then effect end,
      decision = case when n % 4 > 1 then 'accepted' end, decided_at = case when n % 4 > 1 then ${ago('n + 4')} end, done_at = case when n % 4 = 3 then ${ago('n')} end`, `${ofA} and policy is not null and effect is not null`),
    spread('feedback_themes', 'id', `title = ${thing()}, status = ${pickIn(['open', 'planned', 'shipped', 'archived'])}, type = ${pickIn(['bug', 'feature_request', 'enhancement', 'other'], 'n / 2')}, priority = ${pickIn(['urgent', 'high', 'medium', 'low', 'none'], 'n / 3')}, assignee_id = ${somebody('n / 2')}`, ofA),
    spread('feedback_items', 'id', `title = ${thing()}, body = 'x', status = ${pickIn(['new', 'triaged', 'planned', 'done', 'declined', 'duplicate'])}, duplicate_of = null, source = ${pickIn(['web_form', 'api', 'mcp', 'member', 'application', 'email'], 'n / 2')}, created_at = ${ago('n * 31 % 1500')},
      theme_id = (select th.id from feedback_themes th where th.project_id = t.project_id order by th.id limit 1 offset n % 4)`, `${ofA} and source <> 'alarm'`),
    // a theme of the project, for its feedback
    `insert into feedback_themes (id, org_id, project_id, number, title, status, priority, created_at, updated_at) select gen_random_uuid(), '${c.orgA.id}', '${project('specs.feedback.list')}', 900 + n, 'Theme ' || n, 'open', 'none', now(), now() from generate_series(1, 2) n`,
    `update feedback_items i set theme_id = (select th.id from feedback_themes th where th.project_id = i.project_id order by th.number limit 1 offset i.number % 3) where i.project_id = '${project('specs.feedback.list')}'`,
    ...recordsVaried({ c, at }),
    ...rulesVaried({ c, at }),
    ...projectsVaried({ c, at }),
  ]
}

export async function wrongOf(filled: FilledSpecs, id: string): Promise<{ wrong: string[]; asked: number; unseen: string[] }> {
  const { rows = 'items', drop = [], limit = 50, always = {}, ...asked } = ASKED(filled)[id]!
  const fields = fieldsOf(routeOf(id).query)
  return wrongOfList({
    asked, fields, search: searchOf(id),
    async pages(query) {
      const pages = await filled.pagesOf(id, { ...always, ...query }, limit, undefined, rows)
      return pages.map((page) => ({ rows: (page[rows] as Json[]).map((row) => Object.fromEntries(Object.entries(row).filter(([name]) => !drop.includes(name)))), count: typeof page.total === 'number' ? page.total : null }))
    },
  })
}
/** How a list calls its search. */
export const searchOf = (id: string): string => ['q', 'search', 'query'].find((name) => name in fieldsOf(routeOf(id).query)) ?? 'q'
