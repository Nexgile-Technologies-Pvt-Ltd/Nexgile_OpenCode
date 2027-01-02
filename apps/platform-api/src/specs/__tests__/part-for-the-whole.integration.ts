/**
 * #2520 on PostgreSQL: what is read or listed up to a number takes what matters first, and says how much more there is.
 *
 * - The start of a product from old files: 20,000 files are looked at, and the tree says how many more there are.
 * - The themes of Feedback: the open ones come first, the answer says how many more match, and each is found by its key.
 * - What the agent may rest a one-page summary on: the releases that come next beside those that came last, and the loudest theme however old it is.
 * - The last job of one of a few kinds, whatever else ran since.
 *
 * Run by `bun run test:platform part-for-the-whole`. What follows from a question or a run: outside-actions/__tests__/outside-many.integration.ts.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { AgentJobList, THEMES_LISTED_MAX, ThemeList } from '@nexgile/platform-client'
import { addKnowledgeFile } from '../../../test/helpers/knowledge-file.ts'
import { manyLike } from '../../../test/helpers/many-rows.ts'
import { createTheme } from '../../feedback/service.ts'
import { knowledgeRead, knowledgeToRead } from '../recovery/reading-documents.ts'
import { FACTS_LIMITS, summaryFacts } from '../summaries/facts.ts'
import { A, aProject, aRelease, closeSummaryWorld, inA, openSummaryWorld, P, w } from '../summaries/__tests__/world.ts'

setDefaultTimeout(120_000)
beforeAll(() => openSummaryWorld('part-whole'), 120_000)
afterAll(closeSummaryWorld, 60_000)

const aTheme = (projectId: string, title: string) => inA((tx) => createTheme(tx, { audit: w.deps.auditSink, now: () => w.clock.now }, { userId: P.owner.userId }, projectId, { title, description: null }))
const facts = (projectId: string) => inA((tx) => summaryFacts(tx, { userId: P.owner.userId, projectId, seesPart: false }, { kind: 'product', id: null, name: null } as never, w.clock.now, null))

test('a project with more files than are looked at: each of the 20,000 first ones is offered, and the tree says how many more there are', async () => {
  const p = await aProject('Many files')
  const read = () => inA((tx) => knowledgeToRead(tx, P.owner.userId, p.id))
  const add = (name: string, text: string) => addKnowledgeFile(w.t.admin, { orgId: A, projectId: p.id, name, createdBy: P.owner.userId, chunks: [{ path: [], text }] })
  const first = await add('a.md', 'How the warehouse counts.')
  const last = await add('zz.md', 'Who pays for a parcel that is sent back.')
  await manyLike(w.t.admin, 'knowledge_files', first, 1_200, { name: "'b-' || lpad(n::text, 6, '0') || '.md'" })
  const some = await read()
  expect([some.files.length, some.documents.map((d) => d.id).sort(), some.closed, some.more]).toEqual([1_202, [first, last].sort(), 0, 0])

  await manyLike(w.t.admin, 'knowledge_files', first, 18_805, { name: "'c-' || lpad(n::text, 6, '0') || '.md'" })
  const at = performance.now()
  const all = await read()
  console.info(`knowledgeToRead of 20,007 files: ${(performance.now() - at).toFixed(0)} ms`)
  expect([all.files.length, all.more, all.closed]).toEqual([20_000, 7, 0])
  // the tree has a line for them: no number in it stands for more than was looked at
  const rows = knowledgeRead(all, new Set([first]))
  expect(rows.filter((r) => r.why === 'too_many' && r.files === 7)).toEqual([{ kind: 'knowledge', id: null, name: 'Knowledge', files: 7, read: 0, why: 'too_many' }])
  expect(rows.reduce((n, r) => n + r.files, 0)).toBe(20_007)
})

test('more themes than one answer has: the open ones first, how many more there are, and each by its key', async () => {
  const p = await aProject('Many themes')
  const old = await aTheme(p.id, 'The basket forgets')
  await manyLike(w.t.admin, 'feedback_themes', old.id, THEMES_LISTED_MAX - 1, { number: '100 + n', title: "'Theme ' || n" })
  const list = async (query = '') => {
    const res = await w.call(P.viewer, 'GET', `/api/v1/orgs/${A}/spec-projects/${p.id}/themes${query}`)
    expect(res.status).toBe(200)
    return ThemeList.parse(res.body)
  }
  const whole = await list()
  expect([whole.items.length, whole.more, whole.items.some((t) => t.id === old.id)]).toEqual([THEMES_LISTED_MAX, undefined, true])
  // newer ones that are done take no place from those that are open
  await manyLike(w.t.admin, 'feedback_themes', old.id, 30, { number: '5000 + n', title: "'Done ' || n", status: "'shipped'" })
  const open = await list()
  expect([open.items.length, open.more, open.items.some((t) => t.id === old.id), open.items.some((t) => t.status === 'shipped')]).toEqual([THEMES_LISTED_MAX, 30, true, false])
  await manyLike(w.t.admin, 'feedback_themes', old.id, 5, { number: '6000 + n', title: "'New ' || n" })
  const part = await list('?status=open')
  expect([part.items.length, part.more, part.items.some((t) => t.id === old.id)]).toEqual([THEMES_LISTED_MAX, 5, false])
  // the page of a theme asks for it by its key
  expect((await list(`?key=THM-${old.number}`)).items.map((t) => t.id)).toEqual([old.id])
  expect((await list('?key=THM-99999')).items).toEqual([])
  expect((await w.call(P.viewer, 'GET', `/api/v1/orgs/${A}/spec-projects/${p.id}/themes?key=nonsense`)).status).toBe(400)
})

test('a summary rests on the releases that come next and those that came last, and on the loudest theme however old it is', async () => {
  const p = await aProject('Many releases')
  const first = await aRelease(p.id, 'R000', '2020-01-01')
  await manyLike(w.t.admin, 'spec_releases', first, 60, { name: "'R' || lpad(n::text, 3, '0')", release_date: "date '2020-01-01' + 30 * n::int", state: "'frozen'", frozen_at: 'now()', counts: "'{}'::jsonb", specs_root: "'a'", steering_root: "'b'" })
  await w.t.admin`delete from spec_releases where id = ${first}`
  await aRelease(p.id, 'Spring', '2027-03-01')
  await aRelease(p.id, 'Summer', '2027-06-01')
  await aRelease(p.id, 'Some day', null)
  const old = await aTheme(p.id, 'Paying by invoice')
  await manyLike(w.t.admin, 'feedback_themes', old.id, 700, { number: '100 + n', title: "'Theme ' || n" })
  await w.t.admin`
    insert into feedback_items (id, org_id, project_id, number, title, body, source, submitter, metadata, status, theme_id)
    select gen_random_uuid(), ${A}, ${p.id}, 50000 + n, 'Invoice ' || n, 'May I pay by invoice?', 'web_form', jsonb_build_object('kind', 'external', 'email', 'shopper' || n || '@buyers.test'), '{}', 'triaged', ${old.id} from generate_series(1, 9) n`
  const { releases, themes } = await facts(p.id)
  expect(releases).toHaveLength(FACTS_LIMITS.releases)
  // the three that come next, and the newest of those that came; in the order of their days
  expect(releases.map((r) => r.name)).toEqual([...Array.from({ length: 27 }, (_, i) => `R${String(34 + i).padStart(3, '0')}`), 'Spring', 'Summer', 'Some day'])
  expect(themes[0]).toMatchObject({ ref: `THM-${old.number}`, title: 'Paying by invoice', people: 9 })
})

test('the last job of one of a few kinds is found with one question, whatever ran since', async () => {
  const p = await aProject('Many jobs')
  const id = Bun.randomUUIDv7()
  await w.t.admin`
    insert into agent_jobs (id, org_id, project_id, kind, source, requested_by, status, base_versions, max_cost_usd, created_at, finished_at)
    values (${id}, ${A}, ${p.id}, 'check_docs', 'person', ${P.owner.userId}, 'succeeded', '[]', 1, now() - interval '1 day', now())`
  await manyLike(w.t.admin, 'agent_jobs', id, 60, { kind: "'outside_actions'", created_at: 'now()' })
  const list = async (query: string) => {
    const res = await w.call(P.viewer, 'GET', `/api/v1/orgs/${A}/spec-projects/${p.id}/agent-jobs?${query}`)
    return res.status === 200 ? AgentJobList.parse(res.body).jobs.map((j) => j.id) : res.status
  }
  expect(await list('kind=check_docs,check_spec&limit=1')).toEqual([id])
  expect(await list('kind=check_docs&limit=1')).toEqual([id])
  expect(await list('kind=check_spec,check_rules&limit=1')).toEqual([])
  expect([await list('kind=check_docs,&limit=1'), await list(`kind=${Array(11).fill('a').join(',')}&limit=1`)]).toEqual([400, 400])
})
