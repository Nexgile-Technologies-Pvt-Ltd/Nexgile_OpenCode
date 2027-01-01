/** The fourth part of `every-filter.ts` (#2512): test sets, products that become one, old code that was read, code that nothing uses, differences in short, and the runs of all automations. */
import { pickIn } from '@nexgile/agent-runtime/testing'
import type { Json } from './filled-lists.ts'
import { ago, type AskedSpecs, byId, byWords, type Filled, NAMES, own, spread, thing, THINGS } from './filters.ts'

const when = (ways: Record<string, (row: Json) => boolean>) => ({ values: () => Object.keys(ways), fits: (row: Json, value: string) => ways[value]!(row) })
/** `2027-01`: this month, or so many before it. */
const month = (back: number): string => {
  const now = new Date()
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - back, 1)).toISOString().slice(0, 7)
}
const DECIDED = ['code_wrong', 'text_wrong', 'not_a_difference']
const isBad = ({ outcome }: Json) => outcome === 'wrong' || outcome === 'dangerous'

export const PROJECTS = ({ at }: Filled): Record<string, AskedSpecs> => ({
  'specs.differences.overview': {
    whole: {
      each: 'show', values: ['all', 'waiting', 'mine', 'decided', 'gone'],
      is: ({ state, waitsForMe, beforeMerge }, value) => value === 'all' || (value === 'mine' ? waitsForMe : value === 'waiting' ? ['open', 'asked'].includes(state) && !beforeMerge : !beforeMerge && (value === 'gone' ? state === 'gone' : DECIDED.includes(state))),
    },
    fits: {}, not: { foundIn: 'what a check found in a month: `drift/__tests__/differences-together.integration.ts`' },
    // what the sides say stands on the page of a difference, and where the code is
    finds: byWords(({ question, number, sides }) => [question, `#${number}`, 'they say', 'jobs/keep.ts', ...sides.flatMap((one: Json) => [one.value, one.anchor, one.heading, one.document?.title, one.document?.name, one.document?.specTitle])]),
  },
  'specs.productMerges.rows': {
    countsAll: true,
    fits: {
      show: when({
        open: ({ choice }) => choice === null, new: ({ choice }) => choice?.kind === 'new', drop: ({ choice }) => choice?.kind === 'drop', a: ({ choice }) => choice?.side === 'a', b: ({ choice }) => choice?.side === 'b',
        common: ({ features }) => new Set(features.map((one: Json) => one.side)).size > 1, alone: ({ features }) => new Set(features.map((one: Json) => one.side)).size === 1, proposed: ({ proposal }) => proposal !== null,
      }),
    },
    finds: byWords(({ name, newName, choice, features }) => [name, newName, choice?.reason, ...features.map((one: Json) => one.title)]),
  },
  'specs.aiTestSets.cases': {
    countsAll: true,
    always: at.get('specs.aiTestSets.cases')?.query as Record<string, string>,
    fits: { group: { values: () => ['', 'Größen', 'Übergabe'], fits: ({ group }, value) => group === value }, only: when({ not_right: isBad }) },
    finds: byWords(({ input, expected, rules }) => [input, expected, rules]),
    not: { result: 'always sent', version: 'the run says it' },
    // and `before`, a second run to compare with: `testing/__tests__/ai-sets.integration.ts`
  },
  'specs.recovery.areas': { fits: { state: own('state', ['waiting', 'running', 'done', 'failed', 'left_out']), repositoryId: byId(({ repository }) => repository.id, { none: false }) } },
  'specs.unusedCode.get': {
    countsAll: true,
    always: at.get('specs.unusedCode.get')?.query as Record<string, string>,
    whole: { each: 'view', values: ['probably_unused', 'candidate', 'not_seen', 'used', 'kept'], is: ({ class: of, kept }, value) => (kept ? 'kept' : of) === value },
    fits: {}, finds: byWords(({ name, in: container, file }) => [`${container ?? ''}.${name}`, file]),
    not: { repository: 'always sent' },
  },
  'specs.automations.projectRuns': {
    countsAll: true,
    whole: { each: 'month', values: [month(0), month(1), month(2)], is: ({ run }, value) => run.createdAt.startsWith(value) },
    fits: { automationId: byId(({ automation }) => automation.id, { none: false }) },
    not: { of: 'what each number of the page counts: `automations/__tests__/overview.integration.ts`' },
  },
})

export const projectsVaried = ({ c, at }: Filled): readonly string[] => {
  const { owner, editor, admin } = c.members.A
  const param = (id: string, name = 'projectId') => at.get(id)!.params![name]!
  const [MERGE, SET, AREAS, RUNS, OVERVIEW] = [param('specs.productMerges.rows', 'mergeId'), param('specs.aiTestSets.cases', 'setId'), param('specs.recovery.areas', 'runId'), param('specs.automations.projectRuns'), param('specs.differences.overview')]
  const CODE = at.get('specs.unusedCode.get')!.query!.repository as string
  const CHOICE = pickIn(['', 'side', 'new', '', 'drop', 'side'], 'n / 2')
  const STATE = pickIn(['open', 'open', 'asked', 'code_wrong', 'text_wrong', 'not_a_difference', 'gone'])
  const AREA = pickIn(['waiting', 'running', 'done', 'failed', 'left_out'])
  return [
    // the two lists of old features get more of them, and each of these a row: some alone and some together
    `insert into product_merge_rows select (jsonb_populate_record(one.x, jsonb_build_object('id', gen_random_uuid(), 'name', ${pickIn(THINGS, 'n / 2')} || ' ' || n, 'proposal', null, 'version', 1000 + n))).* from (select x from product_merge_rows x where merge_id = '${MERGE}' order by id limit 1) one, generate_series(1, 130) n`,
    `insert into parity_items select (jsonb_populate_record(one.i, jsonb_build_object('id', gen_random_uuid(), 'old_feature_id', null, 'old_name', case when s.side = 'a' then ${pickIn(THINGS, 'n / 2')} else ${pickIn(NAMES, 'n / 3')} end || ' ' || n, 'position', 5000 + n))).*
      from product_merge_sides s join lateral (select i from parity_items i where i.plan_id = s.plan_id and i.level = 'feature' and i.old_name is not null order by i.id limit 1) one on true, generate_series(1, 120) n where s.merge_id = '${MERGE}' and (s.side = 'a' or n <= 60)`,
    `insert into product_merge_features (id, org_id, project_id, merge_id, row_id, side, item_id) select gen_random_uuid(), r.org_id, r.project_id, r.merge_id, r.id, s.side, i.id from product_merge_sides s join parity_items i on i.plan_id = s.plan_id and i.position > 5000
      join product_merge_rows r on r.merge_id = s.merge_id and r.version = 1000 + i.position - 5000 + case when s.side = 'b' and i.position > 5050 then 70 else 0 end where s.merge_id = '${MERGE}'`,
    spread('product_merge_rows', 'id', `choice = nullif(${CHOICE}, ''), side = case when ${CHOICE} = 'side' then (select min(f.side) from product_merge_features f where f.row_id = t.id) end, reason = case when ${CHOICE} <> '' then ${pickIn(NAMES, 'n / 3')} end, decided_by = case when ${CHOICE} <> '' then '${owner.userId}'::uuid end,
      decided_at = case when ${CHOICE} <> '' then ${ago('n')} end, proposal = case when n % 5 = 0 then '{"same": null, "difference": "x", "rules": [], "refused": false}'::jsonb end`, `merge_id = '${MERGE}' and version > 1000`),

    `insert into ai_test_set_cases (set_id, version, position, org_id, group_name, input, expected, rules) select '${SET}', 1, 1 + n, '${c.orgA.id}', ${pickIn(['', 'Größen', 'Übergabe'], 'n / 2')}, ${thing()}, ${pickIn(NAMES, 'n / 3')}, case when n % 4 = 0 then ${pickIn(THINGS, 'n / 5')} else '' end from generate_series(1, 150) n`,
    `update ai_test_set_versions set cases = 151 where set_id = '${SET}'`,
    `update ai_test_results set cases = 151, correct = 30, dangerous = 30, handed_over = 0, outcomes = repeat('rwdR-', 30) || 'r' where set_id = '${SET}'`,

    `insert into recovery_areas select (jsonb_populate_record(one.x, jsonb_build_object('id', gen_random_uuid(), 'position', 100 + n, 'name', ${thing()}))).* from (select x from recovery_areas x where run_id = '${AREAS}' order by id limit 1) one, generate_series(1, 120) n`,
    spread('recovery_areas', 'id', `state = ${AREA}, reason = case when ${AREA} = 'left_out' then 'x' end, started_at = case when ${AREA} <> 'waiting' then ${ago('n + 2')} end, finished_at = case when ${AREA} in ('done', 'failed') then ${ago('n')} end,
      repository_id = case when n % 3 = 0 then (select r.id from spec_project_repositories r where r.project_id <> t.project_id and r.org_id = t.org_id order by r.id limit 1) else repository_id end`, `run_id = '${AREAS}'`),

    `update unused_code_looks set found_total = 151, found = found || (select jsonb_agg((found -> 0) || jsonb_build_object('name', ${pickIn(['AUSZAHLUNG', 'ÜBERGABE', 'RECLAMATION'])} || n, 'in', case when n % 3 = 0 then 'Größen' end, 'file', 'src/teil-' || n % 9 || '/programm-' || n || '.cbl', 'line', n, 'why', ${pickIn(['nothing_uses', 'nothing_uses', 'only_unused'], 'n / 2')}))
      from generate_series(1, 150) n) where connection_id = '${CODE}'`,
    `insert into unused_code_kept (id, org_id, project_id, connection_id, file, container, name, kept_by, kept_at) select gen_random_uuid(), l.org_id, l.project_id, l.connection_id, f ->> 'file', coalesce(f ->> 'in', ''), f ->> 'name', '${owner.userId}', now()
      from unused_code_looks l, jsonb_array_elements(l.found) with ordinality x (f, n) where l.connection_id = '${CODE}' and n % 5 = 0`,

    `insert into automations select (jsonb_populate_record(one.x, jsonb_build_object('id', gen_random_uuid(), 'name', 'Another automation'))).* from (select x from automations x where project_id = '${RUNS}' order by id limit 1) one`,
    `update automation_runs r set automation_id = a.id, created_at = ${ago('x.n * 5')} from (select id, row_number() over (order by id) as n from automation_runs where org_id = '${c.orgA.id}' and automation_id <> '${param('specs.automations.runs', 'automationId')}' order by id limit 200) x, lateral (select id from automations where project_id = '${RUNS}' order by id limit 1 offset x.n % 2) a where r.id = x.id`,

    `insert into drift_differences select (jsonb_populate_record(one.x, jsonb_build_object('id', gen_random_uuid(), 'number', 100 + n))).* from (select x from drift_differences x where project_id = '${OVERVIEW}' limit 1) one, generate_series(1, 140) n`,
    `insert into drift_difference_places select (jsonb_populate_record(p, jsonb_build_object('difference_id', d.id))).* from drift_differences d, drift_difference_places p where d.project_id = '${OVERVIEW}' and d.number > 100 and p.difference_id = (select id from drift_differences where project_id = '${OVERVIEW}' and number < 100 limit 1)`,
    `update drift_difference_places set says = 'They say', path = case when kind = 'code' then 'jobs/keep.ts' end where project_id = '${OVERVIEW}'`,
    spread('drift_differences', 'number', `question = ${thing()}, state = ${STATE}, asked_at = case when ${STATE} = 'asked' then ${ago('n')} end, asked_user_id = case when ${STATE} = 'asked' then ${pickIn([owner.userId, editor.userId])}::uuid end,
      decided_at = case when ${STATE} in ('code_wrong', 'text_wrong', 'not_a_difference') then ${ago('n')} end, decide_reason = case when ${STATE} = 'not_a_difference' then 'x' end, ended_at = case when ${STATE} = 'gone' then ${ago('n')} end, ended_why = case when ${STATE} = 'gone' then 'agree' end,
      before_merge = n % 11 = 0, responsible_user_id = ${pickIn([owner.userId, editor.userId, admin.userId], 'n / 2')}::uuid, since = ${ago('n * 3')}`, `project_id = '${OVERVIEW}'`),
  ]
}
