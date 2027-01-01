/**
 * Every filter of every list of Studio (#2215): rows of every kind, what each filter is asked for, and which rows have to come. What comes is compared with the rows themselves by
 * `wrongOfList` of packages/agent-runtime/src/testing, as for the lists of the Runtime.
 */
import { type AskedList, pickIn, wrongOfList } from '@nexgile/agent-runtime/testing'
import { lookedFor } from '@nexgile/agent-spec/signs'
import { STUDIO_INDUSTRIES, STUDIO_STORE_AREAS } from '@nexgile/platform-client'
import { wordsIn } from '../../../languages/texts.ts'
import type { Person } from '../../../../test/helpers/two-orgs.ts'
import type { AccessWorld } from '../../access/__tests__/access-world.ts'
import { fieldsOf, type FilledLists, type Json, routeOf, rowsOf } from './filled-lists.ts'

/** Every n-th row of a table becomes another one: `n` counts them, by `by`. */
const spread = (table: string, by: string, set: string, where = 'true'): string => `update ${table} t set ${set} from (select ctid as row, row_number() over (order by ${by}) as n from ${table} where ${where}) x where t.ctid = x.row`
const ago = (hours: string): string => `date_trunc('milliseconds', now()) - (${hours}) * interval '1 hour'`
const NAMES = ['Anna Groß', 'Søren Łukasz', 'Maeve O’Connor', 'Zoë Kowalska', 'Hans Müller–Lüdenscheidt', 'İpek Yılmaz', '50 % _x\\y']
const THINGS = ['Größen der „Nordwind“', 'Übergabe Łódź', 'Réclamations', 'Køb og salg', 'D’accord – oui', 'Returns 100% *']
const nameOf = (values: readonly string[]): string => `${pickIn(values)} || ' ' || n`

const AGENT = `E'id: secret-of-a\\ntitle: "' || replace(${pickIn(THINGS)}, '"', '') || ' ' || n || E'"\\ndescription: ' || ${pickIn(['Antwortet über Maße', 'Looks at orders', 'Pays back'])} || E'.\\ninstructions: Say.\\nmodel: ' || ${pickIn(['main', 'quick'])}
  || ${pickIn(['', '\ntools: [read:open-orders]', '\nmode: act\ntools: [read:open-orders, action:pay-back]', '\ntools: [rule:is-late]'])} || E'\\n'`

/** States of a row, by `n`. What goes with a state is written in the same moment, as the table asks for it. */
const PROMOTED = pickIn(['done', 'asked', 'closed', 'done', 'withdrawn', 'asked', 'done'])
const COPIED = pickIn(['made', 'failed', 'deleted', 'made'])
const EXPORTED = pickIn(['made', 'failed', 'deleted'])
const CASED = pickIn(['ready', 'open', 'left_out', 'ready'])
const RESTORED = pickIn(['tried', 'asked', 'lost', 'asked', 'update'])
/** What was copied belongs to the Runtime that works, and not each to one of its own. */
const IN_ONE = `hosted_id = (select h.id from studio_hosted h where h.org_id = t.org_id order by h.state = 'ended', h.created_at desc, h.id desc limit 1)`
const isUndone = `${PROMOTED} = 'done' and n % 2 = 0`

export const VARIED = (at: FilledLists['at']): readonly string[] => [
  spread('users', 'id', `display_name = ${nameOf(NAMES)}`),
  spread('org_groups', 'id', `name = ${nameOf(THINGS)}, description = ${pickIn([...NAMES, ''])}`),
  spread('studio_projects', 'id', `title = ${nameOf(THINGS)}, description = '', updated_at = ${ago('n % 50')}`, 'branch_of is null'),
  spread('studio_files', 'project_id, path, from_version', `content = ${AGENT}, sha256 = encode(sha256(convert_to(${AGENT}, 'UTF8')), 'hex'), size_bytes = octet_length(${AGENT})`, "path = 'agents/secret-of-a.yaml'"),
  // more agents than a few pages would only take longer
  spread('studio_files', 'project_id, path, from_version', `path = 'notes/' || n || '.md'`, "path = 'agents/secret-of-a.yaml' and project_id not in (select project_id from studio_files where path = 'agents/secret-of-a.yaml' group by 1 order by md5(project_id::text) limit 200)"),
  spread('studio_promotions', 'id', `state = ${PROMOTED}, source_name = ${pickIn(['main', 'größe', 'Łódź'])}, target_name = ${nameOf(['run/', 'übergabe', 'main'])}, message = ${pickIn([...THINGS, ''], 'n / 2')}, way = 'direct', target_before = coalesce(target_before, 1), asked_at = ${ago('n * 7 % 90')},
    ended_at = case when ${PROMOTED} <> 'asked' then ${ago('n * 7 % 90 - 1')} end, target_version = case when ${PROMOTED} = 'done' then coalesce(target_before, 1) + 1 end,
    undone_version = case when ${isUndone} then coalesce(target_before, 1) + 2 end, undone_at = case when ${isUndone} then ${ago('n * 7 % 90 - 2')} end`),
  spread('studio_given_versions', 'given_id, number', `state = 'approved', decided_at = ${ago('n')}, title = ${nameOf(THINGS)}, area = ${pickIn(STUDIO_STORE_AREAS)}, industry = ${pickIn(STUDIO_INDUSTRIES, 'n / 3')},
    summary = jsonb_set(summary, '{needs,connections}', case when n % 2 = 0 then '[]'::jsonb else '[{"name":"erp","title":"Warenwirtschaft Köln","kind":"service"}]'::jsonb end)`),
  spread('studio_hosted_copies', 'id', `${IN_ONE}, why = ${pickIn(['daily', 'update', 'restore'])}, state = ${COPIED}, version = ${pickIn(['1.16.2', '1.17.0', '2.0.0'])}, began_at = ${ago('n * 7')}, moment = case when ${COPIED} <> 'failed' then ${ago('n * 7 - 1')} end,
    made_at = case when ${COPIED} <> 'failed' then ${ago('n * 7 - 1')} end, bytes = 1000, rows = n, chain = coalesce(chain, id), from_file = coalesce(from_file, repeat('0', 24)), to_file = coalesce(to_file, repeat('0', 24)),
    deleted_at = case when ${COPIED} = 'deleted' then ${ago('n * 7 - 200')} end`),
  spread('studio_hosted_restores', 'id', `${IN_ONE}, kind = ${RESTORED}, state = ${pickIn(['done', 'failed', 'thrown', 'refused', 'withdrawn', 'expired', 'done'])}, asked_at = ${ago('n * 11')}, moment = ${ago('n * 11 + 30')}, ended_at = ${ago('n * 11 - 3')}, label = null,
    reason = case when ${RESTORED} = 'asked' then ${pickIn([...THINGS, ''])} else '' end, asked_by = case when ${RESTORED} = 'asked' then asked_by end, confirmed_by = case when ${RESTORED} = 'asked' and n % 3 = 0 then asked_by end,
    confirmed_at = case when ${RESTORED} = 'asked' and n % 3 = 0 then ${ago('n * 11 - 1')} end, ended_by = null`),
  spread('studio_hosted_updates', 'id', `${IN_ONE}, state = ${pickIn(['done', 'failed', 'back', 'withdrawn'])}, from_version = ${pickIn(['1.16.2', '1.17.0'])}, to_version = ${pickIn(['1.17.0', '2.0.0', '2.1.0-rc.1'])}, announced_at = ${ago('n * 13 + 60')}, begins_at = ${ago('n * 13 + 6')}, ended_at = ${ago('n * 13')}`),
  spread('studio_hosted_exports', 'id', `${IN_ONE}, state = ${EXPORTED}, asked_at = ${ago('n * 5')}, bytes = 1000, files = 7, sha256 = repeat('0', 64), made_at = ${ago('n * 5 - 2')}, delete_at = ${ago('n * 5 - 50')}, deleted_at = case when ${EXPORTED} = 'deleted' then ${ago('n * 5 - 50')} end`),
  // an organisation has one hosted Runtime, and the fixture of its copies has made it anew, without the breaks of the one before
  `insert into studio_hosted_breaks (org_id, id, hosted_id, began_at, ended_at, minutes, what, places, cause, cause_text, done_text)
    select h.org_id, gen_random_uuid(), h.id, ${ago('n * 17')}, ${ago('n * 17 - 1')}, 60, 'p', '["fra"]', ${pickIn(['away', 'bucket', 'slow', 'no_room'])}, case when n % 2 = 0 then ${pickIn(THINGS)} end, case when n % 3 = 0 then ${pickIn(NAMES)} end
    from studio_hosted h, generate_series(1, 70) n where (h.org_id, h.id) in (select org_id, hosted_id from studio_hosted_copies)`,
  spread('studio_map_entries', 'project_id, kind, entry_id', `state = ${pickIn(['draft', 'tested', 'approved', 'outdated', 'removed'])}, risk = ${pickIn(['high', 'middle', 'low'])}, rank = n % 7, title = ${nameOf(THINGS)}, owner = case when n % 4 > 0 then ${pickIn(['role:finance-head', 'person:anna'])} end,
    sources = case when n % 7 > 0 then array[${pickIn(['database orders', 'document Größen.pdf'], 'n / 5')}]::text[] else '{}'::text[] end, content = jsonb_set(content::jsonb, '{title}', to_jsonb(${nameOf(THINGS)}))::json`, "kind = 'object'"),
  spread('studio_map_entries', 'project_id, entry_id', `state = ${pickIn(['draft', 'approved'])}, title = ${nameOf(THINGS)}, content = (content::jsonb || jsonb_build_object('id', entry_id, 'title', ${nameOf(THINGS)}))::json`, "kind = 'read'"),
  spread('studio_map_entries', 'entry_id', `kind = ${pickIn(['object', 'rule', 'number', 'action'])}`, `project_id = '${at.get('studio.map.list')!.params!.projectId}'`),
  // examples of right answers, one for most of these entries
  `insert into studio_map_entries select (jsonb_populate_record(null::studio_map_entries, to_jsonb(e) || jsonb_build_object('project_id', '${at.get('studio.examples.list')!.params!.projectId}', 'kind', 'example', 'content',
      jsonb_build_object('id', e.entry_id, 'title', e.title, 'description', 'x', 'question', ${pickIn(['Wie groß ist es? ', 'How many – today? ', 'Łódź oder Køb? '])} || n, 'query', 'SELECT 1')))).*
    from (select *, row_number() over (order by entry_id) as n from studio_map_entries where project_id = '${at.get('studio.map.list')!.params!.projectId}') e where n <= 48`,
  spread('studio_tool_text_proposals', 'round_id, entry_id', `state = ${pickIn(['open', 'taken', 'left', 'open'])}, decided_at = case when ${pickIn(['open', 'taken', 'left', 'open'])} <> 'open' then now() end`),
  spread('studio_test_cases', 'set_id, case_id', `state = ${CASED}, locked = n % 3 = 0, last_tests = null, input = ('{"word":' || to_json(${nameOf(THINGS)}) || ',"amount":"' || n * 1000.5 || '"}')::json, note = ${pickIn([...NAMES, ''])}, day = case when n % 2 = 0 then current_date - (n % 9)::int end,
    right_answer = case when ${CASED} = 'ready' then '{"allowed":true}'::json end, because = case when ${CASED} = 'open' then 'to_look_at' end`),
]

const t = wordsIn('de')
const inBerlin = (time: string | null | undefined): string => (time ? new Intl.DateTimeFormat('sv', { timeZone: 'Europe/Berlin', dateStyle: 'short', timeStyle: 'short' }).format(new Date(time)) : '')
const AS_SHOWN = { language: 'de', timeZone: 'Europe/Berlin' }
/** What the page of the history shows of a line, in German and by the clock of Berlin (`HistoryPage.tsx` of apps/web). */
const LINES: Record<string, (row: Json) => string[]> = {
  copies: (row) => [inBerlin(row.at ?? row.beganAt), t(`studio.hosted.history.why.${row.why}`), t(`studio.hosted.history.state.${row.state}`), inBerlin(row.deletedAt)],
  restores: ({ kind, state, askedAt, moment, reason, askedBy, answeredBy, answeredAt, endedBy, endedAt }) => [
    inBerlin(askedAt), t(kind === 'tried' && endedAt ? `studio.hosted.copies.tried.${state === 'done' ? 'same' : 'failed'}` : `studio.hosted.copies.state.${state}`), ...(kind === 'tried' ? [] : [inBerlin(moment)]),
    ...(kind === 'asked' ? [reason, askedBy?.name, answeredBy?.name, endedBy?.name, inBerlin(answeredAt), inBerlin(endedAt)] : []),
  ],
  updates: (row) => [row.from, row.to, t(`studio.hosted.updates.state.${row.state}`), inBerlin(row.announcedAt), inBerlin(row.beginsAt), inBerlin(row.endedAt), row.askedBy?.name],
  exports: (row) => [inBerlin(row.askedAt), t(`studio.hosted.history.state.${row.state}`), inBerlin(row.deletedAt ?? (row.state === 'made' ? row.deletesAt : null)), row.askedBy?.name],
}
const lineOf = (row: Json): string[] => LINES['bytes' in row && 'why' in row ? 'copies' : 'moment' in row ? 'restores' : 'announcedAt' in row ? 'updates' : 'exports']!(row)

const own = (field: string) => ({ values: (rows: readonly Json[]) => [...new Set(rows.map((row) => row[field]).filter(Boolean).map(String))], fits: (row: Json, value: string) => String(row[field]) === value })
const leaves = (value: unknown): string[] => (Array.isArray(value) ? value.flatMap(leaves) : value !== null && typeof value === 'object' ? Object.values(value).flatMap(leaves) : value === null || value === undefined ? [] : [String(value)])
/** "oconnor" finds "O’Connor" where a search goes by words. */
const plain = (text: string): string => lookedFor(text).replaceAll("'", '')
const byWords = (of: (row: Json) => readonly unknown[]) => ({
  of: (row: Json) => of(row).flatMap(leaves),
  is: (row: Json, search: string) => plain(search).split(/\s+/).every((word) => plain(of(row).flatMap(leaves).join('\n')).includes(word)),
})
const names = (row: Json) => [row.name, row.email]

interface AskedStudioList extends AskedList {
  /** Who asks, where the owner of the organisation does not see it. */
  who?: 'admin' | 'editor'
}
export const ASKED: Record<string, AskedStudioList> = {
  'studio.access.shut': { fits: {}, finds: { of: ({ title }) => [title] } },
  'studio.access.people': { fits: {}, finds: { of: names } },
  'studio.access.personProjects': { fits: {}, finds: { of: ({ title }) => [title] } },
  'studio.groups.list': { fits: {}, finds: { of: ({ name, description }) => [name, description] } },
  'studio.groups.get': { fits: {}, finds: { of: names } },
  'studio.units.people': { whole: { each: 'which', is: ({ may }, which) => (which === 'administrators') === ['manage', 'people'].includes(may) }, fits: {}, finds: { of: ({ who }) => names(who) } },
  'studio.promotions.list': {
    fits: { state: ({ state, undone }, is) => (is === 'waits' ? ['asked', 'open'].includes(state) : is === 'done' ? state === 'done' && !undone : undone !== null) },
    finds: { of: ({ source, target, message }) => [source.name, target.name, message] },
  },
  'studio.ways.settings': { fits: {}, finds: byWords(({ file, path, value }) => [file, path, value]) },
  'studio.given.list': {
    fits: { area: own('area'), industry: own('industry'), alone: { values: () => ['true', 'false'], fits: ({ summary }, alone) => alone === 'false' || summary.needs.connections.length === 0 } },
    not: { find: 'finds what is near too: `find.test.ts` of packages/agent-spec' },
  },
  'studio.agents.list': {
    fits: { does: ({ tools }, does) => does === (tools.some(({ kind }: Json) => kind === 'action') ? 'acts' : tools.length > 0 ? 'looks' : 'answers') },
    bestFirst: true,
    finds: byWords(({ id, title, description, project, tools }) => [id, title, description, project.title, tools.flatMap((one: Json) => [one.id, one.id.replaceAll('-', ' ')])]),
    not: { stage: 'needs releases that work somewhere: `agents-list.integration.ts`' },
  },
  'studio.hosted.breaks': { fits: {}, finds: { of: ({ why, cause, done, from }) => [why ?? t(`studio.hosted.cause.${cause}`), done, inBerlin(from).slice(0, 10)] } },
  'studio.hosted.copiesHistory': { whole: { each: 'of', is: () => true }, fits: {}, finds: { of: lineOf } },
  'studio.examples.list': { whole: { search: '' }, fits: {}, finds: { of: ({ title, question }) => [title, question] } },
  'studio.map.list': {
    whole: { each: 'state', values: ['open', 'removed'], is: ({ state }, asked) => (asked === 'open' ? ['draft', 'tested', 'outdated'] : [asked]).includes(state) },
    fits: {
      kind: { values: () => ['object', 'rule', 'number', 'action', 'word'], fits: ({ kind }, value) => kind === value }, risk: ({ risk }, value) => risk === value,
      owner: { values: () => ['role:finance-head', 'person:anna', 'none'], fits: ({ owner }, value) => (owner ?? 'none') === value }, source: { values: () => ['database orders', 'document Größen.pdf', 'x'], fits: ({ sources }, value) => sources.includes(value) },
    },
    finds: { of: ({ title, id }) => [title, id] },
  },
  'studio.toolTexts.calls': {
    fits: { show: ({ state, weak }, show) => show === 'all' || (show === 'weak' ? weak.length > 0 : state === show) },
    finds: byWords(({ id, now, place, state, proposal }) => [id, now.name, now.title, state === 'taken' || state === 'open' ? proposal?.title : null, place]),
    not: { kind: 'says of which source, and is no filter', ref: 'the same', call: 'says on which page this call is: `tool-texts.integration.ts`', from: 'is the place of the page' },
  },
  'studio.tests.cases': {
    fits: { state: ({ state }, value) => state === value, locked: { values: () => ['true', 'false'], fits: ({ locked }, value) => String(locked) === value } },
    finds: byWords(({ input, start, said, right, day, note, run }) => [input, start, said.map((one: Json) => [one.decision, one.day]), right, day, note, run?.title, run?.note]),
  },
}

/** Which parameter is the search. */
export const searchOf = (id: string): string => ['search', 'q', 'find'].find((name) => name in fieldsOf(routeOf(id).query)) ?? 'search'
const personOf = (s: AccessWorld, id: string): Person => s.c.members.A[ASKED[id]!.who ?? 'owner']
export function wrongOf(filled: FilledLists, id: string): ReturnType<typeof wrongOfList> {
  const fields = fieldsOf(routeOf(id).query)
  const shown = 'timeZone' in fields && 'find' in fields ? AS_SHOWN : {}
  return wrongOfList({
    asked: ASKED[id]!, fields, search: searchOf(id),
    pages: async (query) => (await filled.pagesOf(id, 'limit' in fields ? 50 : null, { ...shown, ...query }, personOf(filled.s, id))).map((answer) => {
      const count = answer.total ?? answer.found
      return { rows: rowsOf(id, answer), count: typeof count === 'number' ? count : null }
    }),
  })
}
