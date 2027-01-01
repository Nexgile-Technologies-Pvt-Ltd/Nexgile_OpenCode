/** The second part of `every-filter.ts` (#2512): what the project keeps of its work, such as versions, comments, runs, findings, and the history of its code. */
import { pickIn } from '@nexgile/agent-runtime/testing'
import { API_VERSIONS_LEAVING_BELOW } from '@nexgile/shared/platform-inventory'
import type { Json } from './filled-lists.ts'
import { ago, type AskedSpecs, byId, byWords, day, type Filled, flag, NAMES, own, spread, thing } from './filters.ts'

const since = (field: string) => ({ values: (rows: readonly Json[]) => [rows[3]![field], rows[Math.floor(rows.length / 2)]![field]], fits: (row: Json, value: string) => row[field] >= value })
const until = (field: string) => ({ ...since(field), fits: (row: Json, value: string) => row[field] < value })
/** One value of `of`, which stands for what no field of the row says by itself. */
const by = (values: readonly string[], of: (row: Json) => unknown) => ({ values: () => values, fits: (row: Json, value: string) => of(row) === value })
const when = (ways: Record<string, (row: Json) => boolean>) => ({ values: () => Object.keys(ways), fits: (row: Json, value: string) => ways[value]!(row) })

const SOURCES = ['agent', 'automation', 'mcp', 'api']
const KINDS = ['auto', 'named', 'approval', 'import', 'export', 'restore', 'baseline']
const LEFT_OUT = ['versions', 'formatting', 'typo', 'upkeep', 'joins', 'taken_back', 'says_nothing', 'empty', 'hidden']
const HAD_TO_BE = ['contradicts', 'missing', 'unclear', 'twice', 'differs']

export const RECORDS = ({ c, at }: Filled): Record<string, AskedSpecs> => {
  const today = new Date().toISOString().slice(0, 10)
  const person = byId(({ actorUserId }) => actorUserId, { none: false })
  const isLate = ({ state, acceptedFor, neededBy }: Json) => ['sent', 'accepted'].includes(state) && ((acceptedFor !== null && acceptedFor > neededBy) || neededBy < today)
  return {
    'specs.activity.list': {
      // what an agent or an automation did for somebody is not theirs
      fits: { userId: { ...person, fits: (row, value) => person.fits(row, value) && !['agent', 'automation'].includes(row.source) }, source: own('source', SOURCES), since: since('at'), until: until('at') },
      not: { area: 'where each kind of event belongs: `specs/__tests__/activity-areas.test.ts`' },
    },
    'specs.versions.list': { fits: { kind: own('kind', KINDS), named: flag(({ name }) => name !== null) } },
    'specs.versions.timeline': {
      fits: {
        specId: byId(({ specId }) => specId, { none: false }), documentId: byId(({ documentId }) => documentId, { none: false }), kind: own('kind', KINDS), since: since('createdAt'), until: until('createdAt'),
        userId: { values: () => [c.members.A.owner.userId, c.members.A.editor.userId, c.members.A.viewer.userId], fits: ({ createdBy, authors }, id) => createdBy === id || authors.some((one: Json) => one.id === id || one.userId === id) },
      },
    },
    'specs.comments.listThreads': { whole: { each: 'status', values: ['all', 'open', 'resolved'], is: ({ status }, value) => value === 'all' || status === value }, fits: { kind: by([...HAD_TO_BE, 'none'], ({ kind }) => kind ?? 'none') } },
    'specs.releases.list': { fits: { state: own('state', ['planned', 'frozen']) }, not: { documentId: '`specs/releases/__tests__`' } },
    'specs.agentJobs.list': {
      rows: 'jobs',
      fits: {
        status: { values: () => ['queued', 'dispatched', 'running', 'succeeded', 'failed', 'canceled', 'refused', 'active', 'final'], fits: ({ status }, value) => (value === 'active' || value === 'final' ? ['queued', 'dispatched', 'running'].includes(status) === (value === 'active') : status === value) },
        kind: own('kind'), specId: byId(({ specId }) => specId, { none: false }), documentId: byId(({ documentId }) => documentId, { none: false }),
      },
    },
    'specs.agentChats.list': { whole: { each: 'archived', values: ['include', 'exclude', 'only'], is: ({ archivedAt }, value) => value === 'include' || (archivedAt === null) === (value === 'exclude') }, fits: { documentId: byId(({ context }) => context?.documentId, { none: false }) } },
    'specs.automations.runs': { fits: { status: own('status', ['queued', 'running', 'waiting', 'succeeded', 'failed', 'skipped', 'canceled']) } },
    'specs.skillProposals.list': { whole: { each: 'state', values: ['waits', 'decided'], is: ({ state }, value) => (state === 'waits') === (value === 'waits') }, fits: {} },
    'specs.findings.list': { fits: { state: own('state', ['open', 'fixed', 'dismissed']) } },
    'specs.urgentFixes.list': { fits: { show: when({ open: ({ state }) => state === 'open', done: ({ state }) => state === 'done', withdrawn: ({ state }) => state === 'withdrawn', overdue: ({ state, dueOn }) => state === 'open' && dueOn < today }) } },
    'specs.projectRequests.list': {
      whole: { each: 'side', values: ['asked', 'received'], is: ({ isAsked }, value) => isAsked === undefined || isAsked === (value === 'asked') },
      fits: {
        show: when({ open: ({ state }) => ['sent', 'accepted'].includes(state), late: isLate, ...Object.fromEntries(['sent', 'accepted', 'refused', 'done', 'withdrawn'].map((one) => [one, ({ state }: Json) => state === one])) }),
      },
      not: { specId: 'the specs of its work items are in no row: `specs/project-requests/__tests__`' },
    },
    'specs.ruleVerdicts.list': { rows: 'items', fits: { state: own('state', ['open', 'agrees', 'person', 'decided', 'skipped']) } },
    'specs.wordChanges.texts': {
      rows: 'texts', countsAll: true,
      fits: {
        kind: own('kind', ['rule', 'name', 'test']),
        show: when({ all: () => true, agent: ({ by: who }) => who === 'agent', person: ({ state }) => state === 'person', proposed: ({ state }) => state === 'proposed', trial: ({ isTrial }) => isTrial, kept: ({ state }) => state === 'kept' }),
      },
    },
    'specs.codeSorts.pieces': {
      rows: 'pieces',
      fits: { state: own('state', ['waiting', 'person', 'settled']), kind: own('kind', ['business', 'technical', 'mixed']), settledBy: own('settledBy', ['two', 'three', 'person']), repository: own('repositoryId'), path: own('path') },
    },
    'specs.pastWork.items': {
      fits: {
        phase: byId(({ phaseId }) => phaseId), feature: { values: () => ['none'], fits: ({ feature }) => feature === null }, certainty: own('certainty', ['pull_request', 'commits', 'ticket']),
      },
      not: { state: 'what was taken out is no part of the whole list: `specs/past-work/__tests__`' },
    },
    'specs.pastWork.leftOut': { rows: 'works', fits: { reason: own('reason', LEFT_OUT) } },
    'specs.parity.items': {
      countsAll: true,
      fits: {
        show: when({
          open: ({ state }) => state === 'open', kept: ({ state }) => state === 'kept', changed: ({ state }) => state === 'changed', dropped: ({ state }) => state === 'dropped', added: ({ state }) => state === 'added',
          look_again: ({ lookAgain }) => lookAgain !== null, waiting: ({ waiting }) => waiting, late: ({ late }) => late, gone: ({ old, new: now }) => !!old?.gone || now.some((one: Json) => one.gone), proved: ({ proved }) => proved, not_proved: ({ state, proved }) => state === 'kept' && !proved,
        }),
      },
      finds: byWords(({ old, new: now }) => [old?.name, old?.ref, ...now.map((one: Json) => one.name)]),
      not: { level: 'features, and with `parent` the rules of one: `specs/parity/__tests__`', parent: 'the same' },
    },
    'specs.platform.objects': {
      countsAll: true,
      always: { upgradeId: at.get('specs.platform.objects')?.query?.upgradeId as string },
      fits: {
        platform: own('platform', ['salesforce', 'sap']), class: own('class', ['standard', 'configured', 'custom']), way: own('way', ['standard', 'package', 'settings', 'flow', 'apex', 'trigger', 'page']), risk: own('risk', ['high', 'medium', 'low']),
        api: when({ saved: ({ platform, apiVersion }) => platform === 'salesforce' && apiVersion !== null && apiVersion.version < API_VERSIONS_LEAVING_BELOW, calls: ({ calls }) => calls.some((one: Json) => Number(one.version) < API_VERSIONS_LEAVING_BELOW) }),
        list: by(['touched', 'maybe', 'nothing_to_do', 'not_named'], ({ finding }) => finding?.verdict ?? 'not_named'),
      },
      finds: byWords(({ name, type }) => [name, type]),
      not: { upgradeId: 'always sent', since: 'two inventories: `specs/platform-upgrades/__tests__`', outdated: 'the same' },
    },
    'specs.demands.list': {
      countsAll: true,
      whole: { each: 'view', values: ['listed', 'waiting', 'declined', 'dropped'], is: ({ status, pending }, view) => (view === 'waiting' ? pending !== null : status === view) },
      fits: {
        state: own('state', ['open', 'met', 'partly_met', 'refused', 'not_a_demand']), kind: own('kind', ['must', 'should', 'information']), change: own('change', ['new', 'changed', 'renumbered']),
        demandId: byId(({ id }) => id, { none: false }), ownerUserId: byId(({ ownerUserId }) => ownerUserId, { none: false }), requirement: { values: () => ['none'], fits: ({ requirements }) => requirements.length === 0 },
      },
      finds: byWords(({ number, title, text, answer }) => [number, title, text, answer]),
      not: { sectionId: '`specs/demands/__tests__`', delivery: 'only of a contract: the same', deliverable: 'the same' },
    },
    'specs.knowledge.project.list': {
      fits: { kind: own('kind', ['file', 'note']), folderId: byId(({ folderId }) => folderId) },
      finds: byWords(({ name }) => [name]),
      not: { personalData: '`knowledge/__tests__/personal-data.integration.ts`', owner: '`knowledge/__tests__`', needs: '`knowledge/__tests__`', sourceId: 'the same' },
    },
  }
}

export const MANY_RECORDS = /^(spec_activity|spec_document_versions|spec_comment_threads|agent_jobs|spec_agent_chats|automation_runs|skill_proposals|restricted_findings|urgent_fixes|project_requests|rule_verdicts|word_change_texts|code_sort_pieces|past_work_items|past_work_sources)$/

export const recordsVaried = ({ c, at }: Filled): readonly string[] => {
  const { owner, admin, editor, viewer } = c.members.A
  const somebody = (n = 'n') => `(array['${owner.userId}', null, '${admin.userId}', '${editor.userId}', null, '${viewer.userId}'])[1 + (${n}) % 6]::uuid`
  const param = (id: string, name = 'projectId') => at.get(id)!.params![name]!
  const ofA = `org_id = '${c.orgA.id}'`
  const ended = (status: string) => `case when ${status} in ('succeeded', 'failed', 'canceled', 'refused') then ${ago('n')} end`
  const JOB = pickIn(['succeeded', 'failed', 'canceled', 'refused', 'succeeded'])
  const PIECE = pickIn(['waiting', 'person', 'settled'])
  const SETTLED = pickIn(['two', 'three', 'person'], 'n / 3')
  const PROPOSAL = pickIn(['waits', 'accepted', 'rejected', 'taken_back', 'waits'])
  const ASKED_STATE = pickIn(['sent', 'accepted', 'refused', 'done', 'withdrawn'])
  const VERDICT = pickIn(['check', 'rewrite', 'agrees', 'person', 'decided', 'skipped'])
  const TEXT = pickIn(['waiting', 'made', 'person', 'proposed', 'changed', 'left', 'back', 'kept'])
  const PARITY = pickIn(['open', 'kept', 'changed', 'dropped', 'added', 'open'])
  // the words of a test case are kept with its parts
  const CASE = (title: string) => `case when ${pickIn(['rule', 'name', 'test'], 'n / 2')} = 'test' then '{"title":"${title}","description":"","preconditions":"","steps":[]}' else '${title}' end`
  const DOCUMENT = `(select id from spec_documents where project_id = '${param('specs.agentChats.list')}' order by id limit 1)`
  return [
    // the isolation suite makes none of these for its lists
    `insert into spec_comment_threads (id, org_id, project_id, document_id, anchor, status, created_by, created_at, updated_at, rated_skill_ids, members_only, kept)
      select gen_random_uuid(), org_id, project_id, id, '{"type":"document"}', 'open', '${owner.userId}', now(), now(), '{}', false, false from spec_documents, generate_series(1, 60) where id = '${param('specs.comments.listThreads', 'documentId')}'`,
    `insert into agent_jobs (id, org_id, project_id, spec_id, document_id, kind, source, requested_by, status, base_versions, max_cost_usd, suggestion_count, skipped_count, created_at, finished_at, knowledge_used, guess_count, kept_files, given_files, left_out_files)
      select gen_random_uuid(), d.org_id, d.project_id, d.spec_id, d.id, 'draft', 'person', '${owner.userId}', 'failed', '[]', 1, 0, 0, now(), now(), '[]', 0, '{}', '{}', '{}' from spec_documents d, generate_series(1, 40) where d.project_id = '${param('specs.agentJobs.list')}'`,
    `insert into spec_agent_chats (id, org_id, project_id, user_id, title, context, created_at, updated_at, last_read_at, left_out_files) select gen_random_uuid(), '${c.orgA.id}', '${param('specs.agentChats.list')}', '${owner.userId}', 'x', '{}', now(), now(), now(), '{}' from generate_series(1, 60)`,
    // a file goes with its version, and no two files of a project have the same name
    `with one as (select f from knowledge_files f where f.project_id = '${param('specs.knowledge.project.list')}' order by f.id limit 1),
      made as (insert into knowledge_files select (jsonb_populate_record(one.f, jsonb_build_object('id', gen_random_uuid(), 'name', 'file ' || n, 'status', 'ready'))).* from one, generate_series(1, 120) n returning id)
      insert into knowledge_versions select (jsonb_populate_record(v, jsonb_build_object('file_id', made.id, 'object_id', null))).* from made, one join knowledge_versions v on v.file_id = (one.f).id and v.version = (one.f).current_version`,
    `insert into knowledge_folders (id, org_id, project_id, name, created_at, updated_at) select gen_random_uuid(), '${c.orgA.id}', '${param('specs.knowledge.project.list')}', 'Folder ' || n, now(), now() from generate_series(1, 2) n`,
    `insert into parity_items select (jsonb_populate_record(i, jsonb_build_object('id', gen_random_uuid(), 'old_feature_id', null, 'old_name', 'x', 'position', 100 + n))).* from parity_items i, generate_series(1, 120) n
      where i.id = (select id from parity_items where plan_id = '${param('specs.parity.items', 'planId')}' and level = 'feature' and old_name is not null and decision is null order by id limit 1)`,
    spread('parity_items', 'id', `old_name = ${thing()}, state = ${PARITY}, decision = nullif(${pickIn(['', 'kept', 'changed', 'dropped', '', 'dropped'])}, ''), late = n % 5 = 0, reason = case when n % 6 in (1, 2, 3, 5) then 'x' end,
      decided_at = case when n % 6 in (1, 2, 3, 5) then ${ago('n')} end, decided_by = case when n % 6 in (1, 2, 3, 5) then '${owner.userId}'::uuid end, judged = case when n % 6 in (1, 2, 3, 5) then '{}'::jsonb end, agreed_at = case when n % 6 = 3 then ${ago('n')} end,
      look_again = case when n % 7 = 1 then array['old_wording'] else '{}' end, look_again_at = case when n % 7 = 1 then ${ago('n')} end, old_gone = case when n % 11 = 0 then 'deleted' end, old_gone_at = case when n % 11 = 0 then ${ago('n')} end`,
      `plan_id = '${param('specs.parity.items', 'planId')}' and level = 'feature' and position > 100`),
    `insert into vendor_objects select (jsonb_populate_record(o, jsonb_build_object('id', gen_random_uuid(), 'key', o.key || ' ' || n))).* from vendor_objects o, generate_series(1, 150) n where o.id = (select id from vendor_objects where project_id = '${param('specs.platform.objects')}' order by id limit 1)`,
    spread('vendor_objects', 'key', `name = ${thing()}, class = ${pickIn(['standard', 'configured', 'custom'])}, way = ${pickIn(['standard', 'package', 'settings', 'flow', 'apex', 'trigger', 'page'], 'n / 2')}, api_version = case when n % 4 > 0 then 5 * (n % 14) end,
      calls = case when n % 6 = 0 then jsonb_build_array(jsonb_build_object('version', 20 + n % 20, 'path', 'a.cls', 'line', 1)) else '[]'::jsonb end`, `project_id = '${param('specs.platform.objects')}'`),
    `insert into demands (id, org_id, list_id, edition, position, number, number_key, body, text_key, kind, heading_path, status, source, created_at, updated_at)
      select gen_random_uuid(), '${c.orgA.id}', '${param('specs.demands.list', 'listId')}', 1, n, n::text, n::text, 'x', repeat('0', 64), 'must', '{}', 'listed', 'person', now(), now() from generate_series(1, 240) n`,
    spread('demands', 'id', `body = ${thing()}, title = case when n % 3 > 0 then ${pickIn(NAMES, 'n / 2')} end, kind = ${pickIn(['must', 'should', 'information'], 'n / 3')}, status = ${pickIn(['listed', 'listed', 'found', 'declined', 'listed', 'dropped'])}, pending = case when n % 6 = 2 then 'add' when n % 12 = 4 then 'drop' end,
      change = case when n % 5 < 3 then ${pickIn(['new', 'changed', 'renumbered'], 'n % 5')} end, change_edition = case when n % 5 < 3 then 2 end`, `list_id = '${param('specs.demands.list', 'listId')}'`),
    `update demand_lists set edition = 2 where id = '${param('specs.demands.list', 'listId')}'`,
    `insert into demand_answers (org_id, project_id, demand_id, state, answer, reason, owner_user_id, revision, created_at, updated_at) select org_id, '${param('specs.demands.list')}', id, ${pickIn(['open', 'met', 'partly_met', 'refused', 'not_a_demand'], 'position / 2')}, ${pickIn(['', 'Das erfüllen wir', 'Größer als verlangt'], 'position')}, 'x', ${somebody('position')}, 1, now(), now()
      from demands where list_id = '${param('specs.demands.list', 'listId')}' and position % 4 > 0`,
    spread('spec_activity', 'id', `source = ${pickIn(['person', ...SOURCES], 'n / 2')}, source_ref = null, actor_user_id = ${somebody('n / 3')}, at = ${ago('500 - n')}`, `project_id = '${param('specs.activity.list')}'`),
    // one version of a document in four has a name, and one in three was written by others than the one who made it
    spread('spec_document_versions', 'id', `kind = ${pickIn(KINDS)}, name = case when n % 4 = 1 then ${thing()} end, created_by = ${somebody('n / 2')}, authors = case when n % 3 = 0 then array['${editor.userId}'::uuid] else '{}' end, created_at = ${ago('n')}`, ofA),
    `update spec_document_versions set document_id = '${param('specs.versions.list', 'documentId')}', project_id = (select project_id from spec_documents where id = '${param('specs.versions.list', 'documentId')}') where ctid in (select ctid from spec_document_versions where ${ofA} order by id limit 70)`,
    spread('spec_comment_threads', 'id', `status = ${pickIn(['open', 'open', 'resolved'])}, resolved_at = case when n % 3 = 2 then ${ago('n')} end,
      kind = case when n % 2 = 0 then ${pickIn(HAD_TO_BE, 'n / 2')} end, created_at = ${ago('n')}, agent_rating = null, rated_at = null, members_only = false`, ofA),
    spread('spec_releases', 'id', `name = ${thing()}`, ofA),
    spread('agent_jobs', 'id', `status = ${JOB}, finished_at = ${ended(JOB)}, instruction = null, selection = null, sources = null, kind = ${pickIn(['draft', 'refine', 'analyze_requirements'], 'n / 2')}, created_at = ${ago('n')}`, ofA),
    // at most one of a document waits or works
    `update agent_jobs t set status = ${pickIn(['queued', 'dispatched', 'running'])}, finished_at = null, document_id = null from (select id, row_number() over (order by id) as n from agent_jobs where ${ofA} order by id limit 20) x where t.id = x.id`,
    spread('spec_agent_chats', 'id', `title = ${thing()}, archived_at = case when n % 3 = 0 then ${ago('n')} end, pinned_at = case when n % 7 = 0 then ${ago('n')} end, updated_at = ${ago('n')},
      context = case when n % 2 = 0 then jsonb_build_object('documentId', ${DOCUMENT}) else '{}'::jsonb end`, ofA),
    spread('automation_runs', 'id', `status = ${pickIn(['queued', 'running', 'waiting', 'succeeded', 'failed', 'skipped', 'canceled'])}, skipped_reason = case when n % 7 = 5 then 'daily_limit' end, created_at = ${ago('n')}`, ofA),
    spread('skill_proposals', 'id', `state = ${PROPOSAL}, decided_at = case when ${PROPOSAL} <> 'waits' then ${ago('n')} end, decided_by = case when ${PROPOSAL} <> 'waits' then '${owner.userId}'::uuid end, reason = null, name = ${thing()}, created_at = ${ago('n + 9')}`, ofA),
    spread('restricted_findings', 'id', `title = ${thing()}, state = ${pickIn(['open', 'fixed', 'dismissed'])}, reported_by = '${owner.userId}', created_at = ${ago('n')}`, ofA),
    spread('urgent_fixes', 'id', `body = ${thing()}, state = ${pickIn(['open', 'done', 'open', 'withdrawn'])}, closed_at = case when n % 2 = 1 then ${ago('n')} end, due_on = ${day('n % 9 - 4')}, recorded_at = ${ago('n')}`, ofA),
    spread('project_requests', 'id', `title = ${thing()}, state = ${ASKED_STATE}, needed_by = ${day('n % 13 - 4')}, accepted_for = case when ${ASKED_STATE} in ('accepted', 'done') then ${day('n % 7')} end, refusal_reason = case when ${ASKED_STATE} = 'refused' then 'No time' end, sent_at = ${ago('n')}`, ofA),
    `update project_requests set project_id = (select id from spec_projects where ${ofA} and id <> '${param('specs.projectRequests.list')}' order by id limit 1), to_project_id = '${param('specs.projectRequests.list')}', number = 5000 + number where id in (select id from project_requests where project_id = '${param('specs.projectRequests.list')}' order by id limit 20)`,
    spread('rule_verdicts', 'id', `state = ${VERDICT}, reason = case when n % 6 in (3, 4, 5) then 'rounds' end, decided_at = case when n % 6 = 4 then ${ago('n')} end, wording_key = before_key, point_id = null, suggestion_id = null`, ofA),
    spread('word_change_texts', 'id', `kind = ${pickIn(['rule', 'name', 'test'], 'n / 2')}, state = ${TEXT}, step = case when ${TEXT} = 'waiting' then 'read' end, reason = null, made_by = ${pickIn(['words', 'agent', 'person'], 'n / 3')}, is_trial = n % 5 = 0, title = ${thing()},
      before_text = ${CASE('x')}, after_text = ${CASE('y')}, after_key = repeat('0', 64)`, ofA),
    spread('code_sort_pieces', 'id', `state = ${PIECE}, kind = case when ${PIECE} = 'settled' then ${pickIn(['business', 'technical', 'mixed'], 'n / 6')} end, settled_by = case when ${PIECE} = 'settled' then ${SETTLED} end, decided_at = case when ${PIECE} = 'settled' and ${SETTLED} = 'person' then ${ago('n')} end, name = ${thing()}`, ofA),
    spread('past_work_items', 'id', `title = ${thing()}, from_at = ${ago('n * 7 + 90')}, to_at = ${ago('n * 7')}, phase_id = case when n % 3 > 0 then phase_id end, feature_id = null, feature_name = case when n % 4 > 0 then ${pickIn(NAMES, 'n')} end`, ofA),
    // each item has one source: a request, a commit or a ticket; the others were left out
    `update past_work_sources s set left_out = null, item_id = i.id from (select id, past_work_id, row_number() over (order by id) as n from past_work_items where ${ofA}) i,
      (select ctid as row, row_number() over (order by id) as n from past_work_sources where ${ofA} and left_out is null) x where s.ctid = x.row and i.n = x.n`,
    spread('past_work_sources', 'id', `kind = ${pickIn(['merge', 'commit', 'ticket'])}, name = coalesce(name, 'a1b2c3d'), sha = case when n % 3 = 2 then null else coalesce(sha, encode(sha256(id::text::bytea), 'hex')) end, past_work_repository_id = case when n % 3 = 2 then null else past_work_repository_id end`, `${ofA} and item_id is not null`),
    spread('past_work_sources', 'id', `left_out = ${pickIn(LEFT_OUT)}, at = ${ago('n * 3')}`, `${ofA} and left_out is not null`),
    spread('knowledge_files', 'id', `name = ${thing()} || '.md', kind = ${pickIn(['file', 'file', 'note'])},
      folder_id = (select id from knowledge_folders where project_id = '${param('specs.knowledge.project.list')}' order by name limit 1 offset n % 3)`, `project_id = '${param('specs.knowledge.project.list')}'`),
  ]
}
