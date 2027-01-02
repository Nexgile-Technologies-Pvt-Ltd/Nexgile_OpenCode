/** The third part of `every-filter.ts` (#2512): rules and what they come from: old files and systems, reasons, sources, suggestions, settings, clauses and controls, and where code and texts differ. */
import { pickIn } from '@nexgile/agent-runtime/testing'
import type { Json } from './filled-lists.ts'
import { ago, type AskedSpecs, byId, byWords, type Filled, NAMES, own, spread, thing, THINGS } from './filters.ts'

const when = (ways: Record<string, (row: Json) => boolean>) => ({ values: () => Object.keys(ways), fits: (row: Json, value: string) => ways[value]!(row) })
const DIFFERENCE = ['open', 'asked', 'code_wrong', 'text_wrong', 'not_a_difference', 'gone']
const DECIDED = ['code_wrong', 'text_wrong', 'not_a_difference']
const OF_RULE = byWords(({ ref, text, feature }) => [ref, text, feature])
const OF_WISH = byWords(({ wish }) => [wish.name, wish.title])

export const RULES = ({ at }: Filled): Record<string, AskedSpecs> => ({
  'specs.oldSpecs.findings': {
    rows: 'findings',
    fits: { kind: own('kind', ['differs', 'only_old']), code: { values: () => ['found', 'otherwise', 'not_found', 'not_looked'], fits: ({ code }, value) => code?.state === value }, file: { values: (rows) => [...new Set(rows.map(({ files }) => files[0].id as string))], fits: ({ files }, id) => files.some((one: Json) => one.id === id) } },
  },
  'specs.oldSpecs.differences': {
    rows: 'differences', countsAll: true,
    whole: { each: 'state', values: ['open', 'asked', 'decided'], is: ({ state }, value) => state === value },
    fits: { kind: own('kind', ['value', 'condition', 'period', 'only_code', 'only_handbook']), document: byId(({ today }) => today?.document?.id) },
    finds: byWords(({ title, today, handbook }) => [title, today?.text, today?.heading, today?.document?.title, ...(today?.places ?? []).map((one: Json) => one.path), handbook?.quote, handbook?.silent, ...(handbook?.files ?? []).flatMap((one: Json) => [one.name, ...one.headingPath])]),
  },
  'specs.ruleReasons.rules': {
    rows: 'rules',
    fits: { state: when({ reason: ({ state }) => state === 'reason', kept: ({ state }) => state === 'kept', fits: ({ state }) => ['reason', 'kept'].includes(state), maybe: ({ state }) => state === 'maybe', none: ({ state }) => state === 'none', waiting: ({ state }) => state === 'waiting' }), documentId: byId(({ documentId }) => documentId, { none: false }) },
    // what a rule says, or what its reason is called: not one word here and one there
    finds: {
      of: ({ ref, text, feature, best }) => [ref, text, feature, best?.wish?.name, best?.wish?.title].filter((one): one is string => typeof one === 'string'),
      is: (row, search) => OF_RULE.is(row, search) || (row.best !== null && OF_WISH.is(row.best, search)),
    },
  },
  'specs.ruleReasons.wishes': { rows: 'wishes', fits: { kind: { values: () => ['request', 'ticket'], fits: ({ wish }, value) => wish.kind === value } }, finds: OF_WISH },
  'specs.configTables.get': { rows: 'rows', countsAll: true, fits: {}, finds: byWords(({ cells }) => cells) },
  'specs.configTables.flags': {
    countsAll: true,
    fits: { view: when({ all: () => true, changed: ({ changed }) => changed?.length > 0, unknown: ({ livePath }) => livePath === 'unknown', same: ({ sameSince }) => sameSince !== null }) },
    finds: byWords(({ name }) => [name]),
  },
  'specs.configTables.jobs': {
    countsAll: true,
    fits: { view: when({ all: () => true, look: ({ inCircle, waitsForJobs, lateBy }) => inCircle || lateBy !== null || waitsForJobs.some((one: Json) => !one.known) }), chain: { values: (rows) => [...new Set(rows.flatMap(({ chain }) => (chain === null ? [] : [String(chain)])))].slice(0, 4), fits: ({ chain }, value) => String(chain) === value } },
    finds: byWords(({ name, runs, group, owner, remarks, waitsForJobs, waitsForFiles }) => [name, runs, group, owner, remarks, ...waitsForJobs.map((one: Json) => one.name), ...waitsForFiles]),
  },
  'specs.contractScope.list': {
    countsAll: true,
    whole: { each: 'view', values: ['open', 'goodwill', 'change_request', 'internal'], is: ({ mark }, value) => (mark?.kind ?? 'open') === value },
    fits: { type: own('type', ['feature', 'spec', 'work_item']) },
  },
  'specs.controls.list': {
    countsAll: true,
    fits: {
      view: when({ all: () => true, gaps: ({ state }) => !['covered_proved', 'not_relevant'].includes(state) }), state: own('state', ['covered_proved', 'covered_no_proof', 'proof_too_old', 'not_covered', 'not_relevant']),
      reason: { values: () => ['control_changed', 'proof_ended', 'no_requirement', 'not_tested', 'test_failed', 'requirement_gone', 'organisation'], fits: ({ reasons }, value) => reasons.includes(value) },
      demandId: byId(({ demand }) => demand.id, { none: false }), ownerUserId: byId(({ demand }) => demand.ownerUserId, { none: false }),
    },
    finds: byWords(({ demand }) => [demand.number, demand.title, demand.text]),
  },
  'specs.differences.list': {
    whole: { each: 'state', values: ['all', 'waiting', 'decided', ...DIFFERENCE], is: ({ state, waits, beforeMerge }, value) => (value === 'all' ? true : value === 'waiting' ? waits : value === 'decided' ? DECIDED.includes(state) && !beforeMerge : state === value && !beforeMerge) },
    fits: {
      mine: { values: () => ['true'], fits: ({ waitsForMe }) => waitsForMe }, pullRequest: { values: () => ['7', '8', '9'], fits: ({ pullRequest }, value) => String(pullRequest?.number) === value },
      documentId: { values: (rows) => [...new Set(rows.flatMap(({ places }) => places.flatMap((one: Json) => one.document?.id ?? [])))].slice(0, 4) as string[], fits: ({ places }, id) => places.some((one: Json) => one.document?.id === id) },
      repositoryId: { values: (rows) => [...new Set(rows.flatMap(({ places }) => places.flatMap((one: Json) => one.code?.repositoryId ?? [])))] as string[], fits: ({ places }, id) => places.some((one: Json) => one.code?.repositoryId === id) },
    },
  },
  'specs.sources.list': { whole: { each: 'state', values: ['all', 'active', 'proposed'], is: ({ state }, value) => value === 'all' || state === value }, fits: { anchor: own('anchor') } },
  'specs.sources.toCheck': { fits: { document: byId(({ document }) => document.id, { none: false }) } },
  'specs.suggestions.list': {
    whole: { each: 'status', values: ['all', 'pending', 'outdated', 'decided'], is: ({ status }, value) => value === 'all' || (value === 'decided' ? ['accepted', 'rejected', 'withdrawn'].includes(status) : status === value) },
    fits: {}, not: { order: 'an order' },
  },
})

/** `count` more rows like the first one that `where` finds, with what `set` says of each: pairs of a column and an expression. */
const copies = (table: string, where: string, set: Record<string, string>, count = 120): string => `insert into ${table} select (jsonb_populate_record(one.x, jsonb_build_object(${Object.entries({ id: 'gen_random_uuid()', ...set }).filter(([, value]) => value !== '').map(([name, value]) => `'${name}', ${value}`).join(', ')}))).*
  from (select x from ${table} x where ${where} limit 1) one, generate_series(1, ${count}) n`
const key = (what: string) => `encode(sha256((${what})::text::bytea), 'hex')`

export const rulesVaried = ({ c, at }: Filled): readonly string[] => {
  const { owner, admin, editor } = c.members.A
  const param = (id: string, name = 'projectId') => at.get(id)!.params![name]!
  const ofA = `org_id = '${c.orgA.id}'`
  const [FOUND, DIFFERENT] = [param('specs.oldSpecs.findings', 'planId'), param('specs.oldSpecs.differences', 'planId')]
  const KIND = pickIn(['differs', 'only_old', 'differs', 'only_old', 'only_old'])
  const CODE = pickIn(['found', 'otherwise', 'not_found', 'not_looked', 'otherwise', 'not_found'], 'n / 2')
  const plans = [FOUND, DIFFERENT].flatMap((plan) => [
    // a second old file, and rows with its words
    `with one as (select f from knowledge_files f join old_spec_files o on o.file_id = f.id where o.plan_id = '${plan}' limit 1),
      made as (insert into knowledge_files select (jsonb_populate_record(one.f, jsonb_build_object('id', gen_random_uuid(), 'name', 'Übersicht ' || (one.f).name))).* from one returning id),
      with_text as (insert into knowledge_versions select (jsonb_populate_record(v, jsonb_build_object('file_id', made.id, 'object_id', null))).* from made, one join knowledge_versions v on v.file_id = (one.f).id returning file_id)
      insert into old_spec_files select (jsonb_populate_record(o, jsonb_build_object('id', made.id, 'file_id', made.id, 'position', o.position + 100))).* from made, old_spec_files o where o.plan_id = '${plan}'`,
    `update old_spec_findings x set plan_file_id = o.file_id from old_spec_files o where o.id = x.plan_file_id and x.plan_id = '${plan}'`,
    `update old_spec_files set id = file_id where plan_id = '${plan}'`,
    `insert into old_spec_findings select (jsonb_populate_record(one.x, jsonb_build_object('id', made.id, 'same_id', made.id))).* from (select x from old_spec_findings x where plan_id = '${plan}' order by id limit 1) one, (select gen_random_uuid() as id from generate_series(1, 150)) made`,
  ])
  const WORKS = ['open', 'open', 'asked', 'code_wrong', 'text_wrong', 'not_a_difference', 'gone']
  const STATE = pickIn(WORKS)
  const differences = [param('specs.differences.list')].flatMap((project) => [
    copies('drift_differences', `project_id = '${project}'`, { number: '100 + n' }, 140),
    `insert into drift_difference_places select (jsonb_populate_record(p, jsonb_build_object('difference_id', d.id, 'repository_id', case when p.kind = 'code' and d.number % 3 = 0 then null else p.repository_id end))).*
      from (select * from drift_differences where project_id = '${project}' and number > 100) d, drift_difference_places p where p.difference_id = (select id from drift_differences where project_id = '${project}' and number < 100 limit 1)`,
    spread('drift_differences', 'number', `question = ${thing()}, state = ${STATE}, asked_at = case when ${STATE} = 'asked' then ${ago('n')} end, asked_user_id = case when ${STATE} = 'asked' then ${pickIn([owner.userId, editor.userId])}::uuid end,
      decided_at = case when ${STATE} in ('code_wrong', 'text_wrong', 'not_a_difference') then ${ago('n')} end, decide_reason = case when ${STATE} = 'not_a_difference' then 'x' end, ended_at = case when ${STATE} = 'gone' then ${ago('n')} end, ended_why = case when ${STATE} = 'gone' then 'agree' end,
      before_merge = n % 11 = 0, pr_number = case when n % 4 > 0 then 6 + n % 4 end, pr_title = case when n % 4 > 0 then 'A request' end, responsible_user_id = ${pickIn([owner.userId, editor.userId, admin.userId], 'n / 2')}::uuid, since = ${ago('n * 3')}`, `project_id = '${project}'`),
  ])
  const [REASONS, WISHES] = [param('specs.ruleReasons.rules'), param('specs.ruleReasons.wishes')]
  const SCOPE = param('specs.contractScope.list')
  const [CONTROLS, LIST] = [param('specs.controls.list'), param('specs.controls.list', 'listId')]
  const table = (id: string) => param(id, 'tableId')
  const rowsOf = (id: string, cells: string, count: number, more = '') => `insert into config_table_rows (table_id, row_key, org_id, position, cells${more && ', same_since'}) select '${table(id)}', ${key('n')}, '${c.orgA.id}', 1 + n, to_jsonb(array[${cells}])${more && `, ${more}`} from generate_series(1, ${count}) n`
  return [
    ...plans,
    spread('old_spec_findings', 'id', `plan_file_id = (select o.id from old_spec_files o where o.plan_id = t.plan_id order by o.position limit 1 offset n % 2), kind = ${KIND}, code_state = case when ${KIND} = 'only_old' then ${CODE} end, point_state = case when ${KIND} = 'differs' then 'waiting' end,
      title = case when ${KIND} = 'differs' then ${thing()} end, quote = ${pickIn(NAMES, 'n / 3')} || ' sagt ' || n, silent = case when n % 4 = 1 then ${pickIn(NAMES, 'n / 5')} end, heading_path = array[${pickIn(THINGS, 'n / 4')}], amount = case when n % 3 = 0 then n * 10 end, rule_id = null, point_id = null,
      difference = case when ${KIND} = 'differs' or ${CODE} = 'otherwise' then ${pickIn(['value', 'condition', 'period'], 'n / 3')} end, document_quote = case when ${KIND} = 'differs' then ${pickIn(THINGS, 'n / 6')} || ' ' || n end, document_heading = null,
      document_id = case when ${KIND} = 'differs' and n % 3 > 0 then (select d.id from spec_documents d where d.project_id = t.project_id and d.kind = 'feature' and d.spec_id is null order by d.id limit 1) end,
      code = case when ${KIND} = 'only_old' and ${CODE} in ('found', 'otherwise') then code else '[]'::jsonb end, old_keys = array[${key("'old ' || n")}], now_keys = case when ${KIND} = 'differs' then array[${key("'now ' || n")}] else '{}' end`, `plan_id in ('${FOUND}', '${DIFFERENT}')`),
    // one in five was decided, and an expert was asked about another one in five
    `insert into old_spec_decisions (id, org_id, project_id, kind, outcome, reason, old_keys, now_keys, now_side, decided_by, decided_at, point_id)
      select gen_random_uuid(), f.org_id, f.project_id, case when f.kind = 'differs' or f.code_state = 'otherwise' then coalesce(f.difference, 'condition') else 'only_handbook' end, case when f.n % 5 = 1 then 'code' else 'expert' end, 'So it is', f.old_keys, f.now_keys,
        case when f.kind = 'differs' then 'said' when f.code_state = 'otherwise' then 'code' else 'none' end, '${owner.userId}', now(), case when f.n % 5 = 2 then (select id from open_points where ${ofA} and state = 'open' order by id limit 1) end
      from (select *, row_number() over (order by id) as n from old_spec_findings where plan_id = '${DIFFERENT}') f where f.n % 5 in (1, 2)`,

    copies('spec_documents', `project_id = '${REASONS}' and kind = 'feature' and spec_id is null`, { name: "'another'", title: `'Übergabe Łódź'` }, 1),
    copies('feature_rules', `project_id = '${REASONS}' and ref is null`, { text: thing(), position: '100 + n', text_key: key("'rule ' || n"), document_id: `(select d.id from spec_documents d where d.project_id = '${REASONS}' and d.kind = 'feature' and d.spec_id is null order by d.id limit 1 offset n % 2)` }, 150),
    copies('rule_wishes', `project_id = '${REASONS}' and kind = 'request'`, { key: `'more ' || n`, name: `'CR-' || n`, title: pickIn(NAMES, 'n / 2'), digest: 'md5(n::text)' }, 150),
    `insert into rule_reason_rules (rule_id, org_id, project_id, document_id, text_key, tries, ranked_at) select id, org_id, project_id, document_id, text_key, 0, now() from feature_rules where project_id = '${REASONS}' and position > 100 and position % 6 > 0`,
    `insert into rule_reason_pairs (id, org_id, project_id, document_id, rule_id, wish_id, score, fit, waits, words, files, lines, rule_key, wish_digest, decision, decided_at, created_at, updated_at)
      select gen_random_uuid(), r.org_id, r.project_id, r.document_id, r.id, w.id, 0.5, ${pickIn(['90', '60', '10', '95', '0'], 'r.position / 2').replaceAll("'", '')}, false, '{}', '{}', false, r.text_key, w.digest, case when r.position % 7 = 1 then 'kept' when r.position % 7 = 2 then 'refused' end, case when r.position % 7 in (1, 2) then now() end, now(), now()
      from feature_rules r join rule_wishes w on w.project_id = r.project_id and w.key = 'more ' || (r.position - 100) where r.project_id = '${REASONS}' and r.position > 100 and r.position % 4 > 0`,
    copies('rule_wishes', `project_id = '${WISHES}' and kind = 'request' and outcome = 'done'`, { key: `'more ' || n`, name: `'CR-' || n`, title: thing(), digest: 'md5(n::text)' }, 130),
    spread('rule_wishes', 'id', `kind = 'ticket', tracker_item_id = gen_random_uuid(), file_id = null`, `project_id = '${WISHES}' and key like 'more %' and right(key, 1) in ('1', '4', '7')`),

    rowsOf('specs.configTables.get', `${thing()}, ${pickIn(NAMES, 'n / 2')}`, 260),
    rowsOf('specs.configTables.flags', `${thing('(n + 1) / 2')}, case when n % 2 = 0 then 'production' else 'test' end, ${pickIn(['on', 'off', 'unknown', 'on', '50 %'], 'n / 2')}, '', ''`, 240, `case when (n + 1) / 2 % 3 = 0 then '2026-01-01'::date end`),
    `update config_tables set version = 2 where id = '${table('specs.configTables.flags')}'`,
    `insert into config_table_versions (table_id, version, org_id, taken_on, columns, left_out, kept, row_count, added, changed, gone, changes, imported_at)
      select v.table_id, 2, v.org_id, '2026-07-02', v.columns, v.left_out, v.kept, 241, 0, 31, 0, (select jsonb_agg(jsonb_build_object('kind', 'changed', 'key', jsonb_build_array(${thing('(n * 4 + 1) / 2')}, 'production'), 'cells', jsonb_build_array(jsonb_build_object('column', 'state', 'was', 'off', 'now', 'on')))) from generate_series(1, 31) n), now()
      from config_table_versions v where v.table_id = '${table('specs.configTables.flags')}'`,
    `update config_table_versions set columns = '{job,starts,waits for jobs,usual duration (min),remarks,owner,group,runs,waits for files}' where table_id = '${table('specs.configTables.jobs')}'`,
    `update config_table_rows set cells = cells || '["", "", "", ""]' where table_id = '${table('specs.configTables.jobs')}'`,
    rowsOf('specs.configTables.jobs', `'JOB_' || n, case when n % 5 = 1 then '22:00' else '' end, case when n % 5 <> 1 then 'JOB_' || (n - 1) when n % 15 = 1 then 'NOT_THERE' else '' end, '5', ${pickIn(['', 'Größe', 'später'], 'n / 3')}, ${pickIn(NAMES, 'n / 2')}, ${pickIn(['Nacht', 'Übergabe'], 'n / 7')}, ${thing()} , case when n % 9 = 0 then 'kurse.csv' else '' end`, 150),

    `update demand_lists set kind = 'contract' where project_id = '${SCOPE}'`,
    `insert into specs select (jsonb_populate_record(one.x, jsonb_build_object('id', gen_random_uuid(), 'project_id', '${SCOPE}', 'slug', 'one-of-many-' || n, 'title', ${thing()}, 'repository_id', null, 'deleted_at', null))).* from (select x from specs x where ${ofA} limit 1) one, generate_series(1, 120) n`,
    `insert into work_items select (jsonb_populate_record(one.x, jsonb_build_object('id', gen_random_uuid(), 'project_id', '${SCOPE}', 'number', 5000 + n, 'title', ${thing()}, 'spec_id', null, 'parent_id', null, 'phase_id', null, 'status', 'backlog', 'status_id', null, 'blocked_reason', null, 'canceled_from', null, 'task_ref', null, 'from_past', false))).*
      from (select x from work_items x where ${ofA} limit 1) one, generate_series(1, 120) n`,
    `insert into spec_documents select (jsonb_populate_record(one.x, jsonb_build_object('id', gen_random_uuid(), 'project_id', '${SCOPE}', 'name', 'one-of-many-' || n, 'title', ${thing()}, 'parent_id', null, 'position', null, 'deleted_at', null, 'retired_at', null))).*
      from (select x from spec_documents x where ${ofA} and kind = 'feature' and spec_id is null limit 1) one, generate_series(1, 120) n`,
    ...['specs:spec_id', 'work_items:work_item_id', 'spec_documents:document_id'].map((one, i) => {
      const [from, column] = one.split(':')
      return `insert into contract_scope_marks (id, org_id, project_id, ${column}, mark, marked_by, marked_at) select gen_random_uuid(), org_id, project_id, id, ${pickIn(['goodwill', 'change_request', 'internal'], 'n / 2')}, '${owner.userId}', now()
        from (select *, row_number() over (order by id) as n from ${from} where project_id = '${SCOPE}' ${i === 2 ? "and kind = 'feature'" : ''}) x where n % 2 = 1`
    }),

    copies('demands', `list_id = '${LIST}' and status = 'listed'`, { position: '100 + n', number: `'A.' || n`, number_key: `'a.' || n`, body: thing(), title: `case when n % 3 > 0 then ${pickIn(NAMES, 'n / 2')} end`, kind: pickIn(['must', 'should']), section_id: 'null' }, 180),
    `insert into demand_answers (org_id, project_id, demand_id, state, answer, reason, owner_user_id, revision, recheck_at, created_at, updated_at) select org_id, '${CONTROLS}', id, case when position % 9 = 0 then 'not_a_demand' else 'open' end, '', case when position % 9 = 0 then 'Not ours' else '' end,
      ${pickIn([owner.userId, admin.userId, editor.userId], 'position')}::uuid, 1, case when position % 10 = 1 then now() + interval '1 hour' end, now(), now() from demands where list_id = '${LIST}' and position > 100 and position % 4 <> 2`,
    `insert into control_proofs (id, org_id, project_id, demand_id, kind, title, url, good_until, revision, created_by, created_at, updated_at) select gen_random_uuid(), org_id, '${CONTROLS}', id, 'link', 'Proof', 'https://proof.example.com/b', case when position % 2 = 0 then '2099-01-01'::date else '2020-01-01' end, 1, '${owner.userId}', now(), now()
      from demands where list_id = '${LIST}' and position > 100 and position % 5 in (1, 2)`,
    `insert into demand_requirements (id, org_id, project_id, demand_id, document_id, anchor, anchor_text, anchor_gone_at, status, reason, source, created_by, decided_by, decided_at, created_at) select gen_random_uuid(), org_id, '${CONTROLS}', id, (select d.id from spec_documents d where d.project_id = '${CONTROLS}' order by d.id limit 1), '1.1', 'x',
      case when position % 2 = 0 then now() end, 'accepted', '', 'person', '${owner.userId}', '${owner.userId}', now(), now() from demands where list_id = '${LIST}' and position > 100 and position % 5 in (2, 3)`,
    ...differences,
    copies('requirement_sources', `document_id = '${param('specs.sources.list', 'documentId')}' and removed_at is null`, { anchor: `'#place-' || n % 7`, activated_at: `case when n % 3 > 0 then ${ago('n')} end`, created_at: ago('n') }, 90),
    copies('requirement_sources', `project_id = '${param('specs.sources.toCheck')}' and removed_at is null`, { anchor: `'1.' || n`, document_id: `(select d.id from spec_documents d where d.project_id = (one.x).project_id and d.spec_id is not null order by d.id limit 1 offset n % 2)` }, 60),
    `insert into requirement_source_files select (jsonb_populate_record(f, jsonb_build_object('source_id', s.id))).* from requirement_source_files f join requirement_sources s on s.project_id = f.project_id and s.anchor like '1.%' and s.id <> f.source_id
      where f.project_id = '${param('specs.sources.toCheck')}' and not exists (select 1 from requirement_source_files o where o.source_id = s.id)`,
    `insert into spec_suggestions (id, org_id, project_id, document_id, source, source_key, kind, anchor, before_text, after_text, truncated, status, author_user_id, decided_at, decided_by, created_at, updated_at)
      select gen_random_uuid(), org_id, project_id, id, 'person', 'person ' || n, 'replace', '{"type":"document"}', 'x', 'y', false, ${pickIn(['pending', 'accepted', 'rejected', 'outdated', 'withdrawn'])}, '${owner.userId}', case when n % 5 in (1, 2, 4) then ${ago('n')} end, case when n % 5 in (1, 2, 4) then '${editor.userId}'::uuid end, ${ago('n + 2')}, ${ago('n')}
      from spec_documents, generate_series(1, 130) n where id = '${param('specs.suggestions.list', 'documentId')}'`,
  ]
}
