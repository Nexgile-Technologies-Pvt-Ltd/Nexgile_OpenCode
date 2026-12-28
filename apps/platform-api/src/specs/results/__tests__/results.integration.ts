/**
 * SHL-5 (#1875) on PostgreSQL through platform-api's routes: the six numbers of Results.
 *
 * - A project made by hand, with fixed dates in 2026: 12 requirements, 20 items, two releases, nine differences and the work of agents. The
 *   numbers that were worked out on paper stand beside what the test expects, for the summer quarter and the one before it.
 * - The rules one by one: items from before the phases, reopened three times, a leap day, the edges of a period, own models, releases.
 * - The rows behind a number are those that it counted. The period: months, quarters and years, and what is refused.
 * - Who gets it: every role of the whole project; nobody with a part of it, outside it or of another organisation. No name of a person in any answer.
 * - An organisation with 50 projects and 20,000 items answers in under 2 seconds. A number that fails or takes too long leaves the others.
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { createHash } from 'node:crypto'
import { OrgResults, ProjectResults, RESULT_NUMBERS, ResultRows, type Release, type ResultNumberName } from '@nexgile/platform-client'
import { authHeaders } from '../../../../test/helpers/sign-in.ts'
import { addMember, BASE, orgsWorld, twoOrgs, type OrgsWorld, type Person, type TwoOrgContext } from '../../../../test/helpers/two-orgs.ts'
import { pdfFile, plainText } from '../../../doc-files/__tests__/pdf-files.ts'
import { createTestRun, updateTestExecution } from '../../../testing/runs.ts'
import { createTestCase } from '../../../testing/service.ts'
import { createProject, createSpec, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../../store.ts'
import { catchUpReleaseCriteria } from '../release-criteria.ts'
import { projectResults, type ResultsEnv } from '../service.ts'

setDefaultTimeout(120_000)

let w: OrgsWorld
let c: TwoOrgContext
let A = ''
let sctx: SpecsContext
const P = {} as Record<'owner' | 'admin' | 'editor' | 'viewer' | 'orgViewer' | 'part' | 'stranger' | 'outsider', Person>
const run = Date.now().toString(36)

beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'resu')
  A = c.orgA.id
  P.owner = c.members.A.owner
  P.outsider = c.members.B.owner
  for (const who of ['admin', 'editor', 'viewer', 'orgViewer', 'part', 'stranger'] as const) {
    P[who] = await w.signIn(`resu-${who.toLowerCase()}-${run}@a.test`)
    await addMember(w, A, P[who], who === 'orgViewer' ? 'viewer' : 'editor')
  }
  sctx = { audit: w.deps.auditSink, limits: { ...DEFAULT_SPECS_LIMITS, maxProjectsPerOrg: 1_000_000 }, now: () => w.clock.now }
}, 120_000)

afterAll(async () => {
  await w?.close()
})
beforeEach(() => {
  w.clock.now += 121_000
})

const actor = () => ({ userId: P.owner.userId, source: 'person' as const })
const inA = <T>(fn: Parameters<typeof w.t.db.withOrg<T>>[1]) => w.t.db.withOrg(A, fn, { userId: P.owner.userId })
const sha = (s: string) => createHash('sha256').update(s, 'utf8').digest('hex')

let keys = 0
async function aProject(name = 'Results', visibility: 'private' | 'organisation' = 'private'): Promise<string> {
  return inA(async (tx) => {
    const project = await createProject(tx, sctx, actor(), { name, key: `RE${(++keys).toString(36).toUpperCase().padStart(3, '0')}`, description: 'SHL-5', visibility }, { builtinSkills: false })
    for (const who of ['admin', 'editor', 'viewer'] as const) await putMember(tx, sctx, actor(), project.id, P[who].userId, who)
    return project.id
  })
}

const HOUR_MS = 3_600_000
const at = (when: string) => new Date(when.length === 10 ? `${when}T12:00:00.000Z` : when)
const after = (when: string, days: number) => new Date(at(when).getTime() + days * 24 * HOUR_MS)

const CRITERIA = (n: number) => `# Requirements: A thing\n\n## Requirement 1: Do it\n\n### Acceptance Criteria\n\n${Array.from({ length: n }, (_, i) => `${i + 1}. THE SYSTEM SHALL do thing number ${i + 1}`).join('\n')}\n`

/** A spec whose requirements were begun at one time and agreed at others. */
async function aSpec(projectId: string, name: string, of: { begun: string; agreed?: readonly (string | Date)[]; type?: 'feature' | 'bugfix'; markdown?: string }) {
  const made = await inA((tx) => createSpec(tx, sctx, actor(), projectId, { name, type: of.type ?? 'feature', description: name } as never))
  const kind = of.type === 'bugfix' ? 'bugfix' : 'requirements'
  const documentId = made.documents.find((d) => d.kind === kind)!.id
  const markdown = of.markdown ?? '# Requirements: A thing\n\nWhat it is about.\n'
  await w.t.admin`update spec_documents set created_at = ${at(of.begun)}, markdown = ${markdown}, markdown_sha256 = ${sha(markdown)}, size_bytes = ${Buffer.byteLength(markdown)}, revision = revision + 1 where id = ${documentId}`
  for (const when of of.agreed ?? []) await agree(projectId, made.spec.id, when, kind)
  return { id: made.spec.id, slug: made.spec.slug, documentId }
}
async function agree(projectId: string, specId: string, when: string | Date, phase = 'requirements') {
  await w.t.admin`
    insert into spec_activity (org_id, project_id, source, verb, object_type, object_id, spec_id, data, at, actor_user_id)
    values (${A}, ${projectId}, 'person', 'specs.phase.approved', 'approval', ${specId}, ${specId}, ${{ specId, phase }}::jsonb, ${typeof when === 'string' ? at(when) : when}, ${P.editor.userId})`
}

type Move = readonly [to: string, when: string | Date]
const numbers = new Map<string, number>()
/** An item with its moves from one status to the next, from "backlog", and the merge of its pull request. */
async function anItem(projectId: string, moves: readonly Move[], of: { spec?: string; merged?: string | Date; title?: string; pull?: Record<string, unknown> } = {}): Promise<string> {
  const id = crypto.randomUUID()
  const number = (numbers.get(projectId) ?? 0) + 1
  numbers.set(projectId, number)
  await w.t.admin`
    insert into work_items (id, org_id, project_id, spec_id, number, title, status, blocked_reason, blocked_source, created_by, assignee_user_id)
    values (${id}, ${A}, ${projectId}, ${of.spec ?? null}, ${number}, ${of.title ?? `Item ${number}`}, 'backlog', null, null, ${P.editor.userId}, ${P.editor.userId})`
  let from = 'backlog'
  for (const [to, when] of moves) {
    await w.t.admin`
      insert into work_item_events (id, org_id, project_id, item_id, actor_user_id, source, field, old, new, at)
      values (${crypto.randomUUID()}, ${A}, ${projectId}, ${id}, ${P.editor.userId}, 'person', 'status', to_jsonb(${from}::text), to_jsonb(${to}::text), ${typeof when === 'string' ? at(when) : when})`
    from = to
  }
  if (of.merged) await aPull(projectId, id, { state: 'merged', mergedAt: (typeof of.merged === 'string' ? at(of.merged) : of.merged).toISOString(), ...of.pull })
  return id
}
let pulls = 0
async function aPull(projectId: string, itemId: string, ref: Record<string, unknown>, unlinked = false) {
  await w.t.admin`
    insert into work_item_links (id, org_id, project_id, item_id, kind, ref, origin, created_by, unlinked_at)
    values (${crypto.randomUUID()}, ${A}, ${projectId}, ${itemId}, 'pull_request', ${{ repo: 'acme/shop', number: ++pulls, url: `https://github.com/acme/shop/pull/${pulls}`, author: 'editor-on-github', ...ref }}::jsonb, 'manual', ${P.editor.userId}, ${unlinked ? new Date() : null})`
}

const releasesPath = (projectId: string) => `/api/v1/orgs/${A}/spec-projects/${projectId}/releases`
/** Freezes the project as it is now, and says that it was at another time. */
async function aRelease(projectId: string, name: string, when: string | Date, kind: 'release' | 'baseline' = 'release'): Promise<string> {
  const res = await w.call(P.owner, 'POST', releasesPath(projectId), { name, kind, freeze: true })
  if (res.status !== 201) throw new Error(`freeze answered ${res.status} ${res.text}`)
  const { id } = (res.body as { release: Release }).release
  await w.t.admin`update spec_releases set frozen_at = ${typeof when === 'string' ? at(when) : when} where id = ${id}`
  return id
}

let differences = 0
async function aDifference(projectId: string, found: string, of: { merged?: string; textSince?: string; state?: string; endedWhy?: string; beforeMerge?: boolean } = {}): Promise<string> {
  const id = crypto.randomUUID()
  const state = of.state ?? (of.endedWhy ? 'gone' : 'open')
  await w.t.admin`
    insert into drift_differences (id, org_id, project_id, number, question, state, before_merge, sides, since, pr_number, pr_author, pr_merged_at, decided_at, decided_by, decide_reason, ended_at, ended_why, created_at, updated_at)
    values (${id}, ${A}, ${projectId}, ${++differences}, 'How many days may a parcel go back?', ${state}, ${of.beforeMerge ?? false}, '{requirement,code}', ${at(found)}, ${of.merged ? 214 : null}, ${of.merged ? 'editor-on-github' : null}, ${of.merged ? at(of.merged) : null},
      ${state === 'not_a_difference' ? at(found) : null}, ${state === 'not_a_difference' ? P.editor.userId : null}, ${state === 'not_a_difference' ? 'Both are fine.' : null}, ${of.endedWhy ? at(found) : null}, ${of.endedWhy ?? null}, ${at(found)}, ${at(found)})`
  const [doc] = (await w.t.admin`select id from spec_documents where project_id = ${projectId} and kind = 'requirements' limit 1`) as Array<{ id: string }>
  const documentId = doc?.id ?? (await aSpec(projectId, 'Parcels', { begun: '2026-01-01' })).documentId
  await w.t.admin`
    insert into drift_difference_places (org_id, project_id, difference_id, position, kind, document_id, anchor, commit_sha, path, line_from, line_to, says, value, since) values
      (${A}, ${projectId}, ${id}, 1, 'requirement', ${documentId}, '1.1', null, null, null, null, 'A parcel can go back for 90 days', '90 days', ${of.textSince ? at(of.textSince) : null}),
      (${A}, ${projectId}, ${id}, 2, 'code', null, null, ${'a'.repeat(40)}, 'src/returns.ts', 4, 4, 'const DAYS = 60', '60', null)`
  return id
}

/** An answer of the agent in a chat of somebody. */
async function anAnswer(projectId: string, when: string, usd: number | null, status = 'done') {
  const chatId = crypto.randomUUID()
  await w.t.admin`insert into spec_agent_chats (id, org_id, project_id, user_id, title) values (${chatId}, ${A}, ${projectId}, ${P.editor.userId}, 'A private chat')`
  await w.t.admin`insert into spec_agent_chat_messages (id, org_id, chat_id, role, text, status, cost_usd, created_at, finished_at) values (${crypto.randomUUID()}, ${A}, ${chatId}, 'agent', '', ${status}, ${usd}, ${at(when)}, ${at(when)})`
}
async function aJob(projectId: string, when: string, usd: number | null, status = 'succeeded') {
  await w.t.admin`
    insert into agent_jobs (id, org_id, project_id, kind, status, base_versions, max_cost_usd, cost_usd, source, requested_by, created_at, started_at, finished_at)
    values (${crypto.randomUUID()}, ${A}, ${projectId}, 'analyze', ${status}, '[]'::jsonb, 1, ${usd}, 'person', ${P.editor.userId}, ${at(when)}, ${at(when)}, ${at(when)})`
}

/** The words of a PDF without its spaces: a line ends where the page does. */
const tight = (words: string) => plainText(words).replace(/\s+/g, '')
async function fileOf(who: Person | null, path: string) {
  const res = await w.fetch(`${BASE}${path}`, { headers: who ? authHeaders(who, BASE) : {} })
  return { status: res.status, type: res.headers.get('content-type'), bytes: new Uint8Array(await res.arrayBuffer()), name: decodeURIComponent(res.headers.get('content-disposition')?.split("filename*=UTF-8''")[1] ?? '') }
}

const pathOf = (projectId: string) => `/api/v1/orgs/${A}/spec-projects/${projectId}`
type Query = Record<string, string>
const asked = (query: Query) => `?${new URLSearchParams(query).toString()}`
async function ok(answer: ReturnType<typeof w.call>, status = 200) {
  const res = await answer
  if (res.status !== status) throw new Error(`answered ${res.status} ${res.text}`)
  return res.body
}
const resultsOf = async (projectId: string, query: Query = { period: 'quarter', from: '2026-07' }, who: Person = P.viewer) => ProjectResults.parse(await ok(w.call(who, 'GET', `${pathOf(projectId)}/results${asked(query)}`)))
const rowsOf = async (projectId: string, number: ResultNumberName, query: Query = { period: 'quarter', from: '2026-07' }, who: Person = P.viewer) => ResultRows.parse(await ok(w.call(who, 'GET', `${pathOf(projectId)}/results/${number}${asked(query)}`)))
const orgOf = async (query: Query = { period: 'quarter', from: '2026-07' }, who: Person = P.viewer) => OrgResults.parse(await ok(w.call(who, 'GET', `/api/v1/orgs/${A}/spec-results${asked(query)}`)))

/**
 * The project that was worked out by hand. The summer quarter is July to September 2026, the one before it April to June.
 *
 * | Item | What happened | Finished in summer | Agreed to merged | Sent back |
 * |---|---|---|---|---|
 * | 1 to 8 | done in summer, requirements agreed 1 to 8 days before the merge | yes | 1, 2, 3, 4, 5, 6, 7, 8 | no |
 * | 9 | done, no spec | yes | left out | no |
 * | 10 | done, its requirements were agreed after the merge | yes | left out | no |
 * | 11 | done, without a pull request | yes | left out | no |
 * | 12 | done three times and opened again twice, done at the end | yes, once | 10 | yes, once |
 * | 13 | done and opened again, in progress at the end | no | | yes |
 * | 14 | in review, back to progress, in review again | no | | yes |
 * | 15 | in review, then blocked | no | | no |
 * | 16 | in review, then canceled | no | | no |
 * | 17 | done, then canceled | no | | no |
 * | 18 | in progress all the time | no | | not counted |
 * | 19 | done in spring, opened again in summer | no | | yes |
 * | 20 | done, but its spec was deleted | not counted | | not counted |
 *
 * Finished in summer: 12. With both days: 9 (1, 2, 3, 4, 5, 6, 7, 8, 10), the middle one is 5; 3 are left out.
 * In review or done in summer: 1 to 17 and 19, which are 18; sent back: 12, 13, 14 and 19, which are 4. 4 of 18 is 0.2222.
 */
async function byHand(): Promise<string> {
  const id = await aProject('Storefront checkout')
  // agreed in summer after 1, 2, 3, 4, 6, 10 and 20 days: the middle one is 4. In spring after 5, 6, 7, 8 and 9: the middle one is 7
  const summer = [1, 2, 3, 4, 6, 10, 20]
  const spring = [5, 6, 7, 8, 9]
  for (const [n, days] of summer.entries()) await aSpec(id, `Summer ${n}`, { begun: '2026-07-01', agreed: [after('2026-07-01', days), '2026-09-30'] })
  for (const [n, days] of spring.entries()) await aSpec(id, `Spring ${n}`, { begun: '2026-05-01', agreed: [after('2026-05-01', days)], type: n === 0 ? 'bugfix' : 'feature' })

  const agreedOn = async (when: string) => (await aSpec(id, `Of ${when} ${++keys}`, { begun: '2026-01-10', agreed: ['2026-01-20', when] })).id
  for (let days = 1; days <= 8; days++) await anItem(id, [['in_progress', '2026-07-20'], ['in_review', '2026-08-02'], ['done', '2026-08-20']], { spec: await agreedOn('2026-08-01'), merged: after('2026-08-01', days) })
  await anItem(id, [['done', '2026-07-05']], { merged: '2026-07-05' })
  await anItem(id, [['done', '2026-07-05']], { spec: (await aSpec(id, 'Later', { begun: '2026-01-10', agreed: ['2026-02-20'] })).id, merged: '2026-02-01' })
  await anItem(id, [['done', '2026-07-05']], { spec: await agreedOn('2026-07-01') })
  await anItem(id, [['done', '2026-07-10'], ['in_progress', '2026-07-11'], ['done', '2026-07-12'], ['ready', '2026-07-13'], ['in_progress', '2026-07-14'], ['done', '2026-07-15']], { spec: await agreedOn('2026-07-01'), merged: '2026-07-11', title: 'Came back twice' })
  await anItem(id, [['done', '2026-07-10'], ['in_progress', '2026-07-11']], { spec: await agreedOn('2026-07-01'), merged: '2026-07-09', title: 'Opened again' })
  await anItem(id, [['in_progress', '2026-07-01'], ['in_review', '2026-07-10'], ['in_progress', '2026-07-12'], ['in_review', '2026-07-13']], { title: 'Sent back' })
  await anItem(id, [['in_review', '2026-07-10'], ['blocked', '2026-07-11']])
  await anItem(id, [['in_review', '2026-07-10'], ['canceled', '2026-07-11']])
  await anItem(id, [['done', '2026-07-10'], ['canceled', '2026-07-11']])
  await anItem(id, [['in_progress', '2026-07-10']])
  await anItem(id, [['done', '2026-06-20'], ['in_progress', '2026-07-02']], { title: 'Of spring' })
  const deleted = await aSpec(id, 'Deleted', { begun: '2026-01-10', agreed: ['2026-07-01'] })
  await anItem(id, [['done', '2026-07-10'], ['in_progress', '2026-07-11'], ['done', '2026-07-12']], { spec: deleted.id, merged: '2026-07-09' })
  await w.t.admin`update specs set deleted_at = now() where id = ${deleted.id}`

  // agents in summer: 3 + 2.50 for answers, 1.25 for a document, 6.25 for a run and 1 for tests: 14 dollars; one answer of a model without a price
  await anAnswer(id, '2026-07-01T00:00:00.000Z', 3)
  await anAnswer(id, '2026-09-30T23:59:59.999Z', 2.5)
  await anAnswer(id, '2026-08-01', 0)
  await aJob(id, '2026-08-01', 1.25)
  // a job that never began, and one that failed before it cost anything
  await w.t.admin`insert into agent_jobs (id, org_id, project_id, kind, status, base_versions, max_cost_usd, source, created_at, finished_at) values (${crypto.randomUUID()}, ${A}, ${id}, 'analyze', 'refused', '[]'::jsonb, 1, 'automation', ${at('2026-08-01')}, ${at('2026-08-01')})`
  await aJob(id, '2026-08-01', null, 'failed')
  // outside the quarter, by a moment
  await anAnswer(id, '2026-06-30T23:59:59.999Z', 100)
  await anAnswer(id, '2026-10-01T00:00:00.000Z', 100)
  await cloudWork(id, '2026-08-05', { run: 6.25, tests: 1 })

  // 14 criteria, begun and not agreed yet. In spring 1 to 4 had passed. At the last release of summer 1 to 9 had; 10 failed last, 11 passed one test and failed
  // another, 12 has no test, 13 is "not now", and the test of 14 is a draft: 9 of 13, and 4 of 13 before
  const checkout = await aSpec(id, 'Checkout', { begun: '2026-07-01', markdown: CRITERIA(14) })
  await w.t.admin`insert into requirement_scope (id, org_id, project_id, document_id, anchor, anchor_text, importance, decided_by, decided_at) values (${crypto.randomUUID()}, ${A}, ${id}, ${checkout.documentId}, '1.13', 'later', 'not_now', ${P.editor.userId}, now())`
  for (let n = 1; n <= 4; n++) await aTest(id, [`${checkout.slug}:1.${n}`], ['pass'])
  await aRelease(id, 'Spring', '2026-05-15')
  await aRelease(id, 'A look in between', '2026-09-29', 'baseline')
  for (let n = 5; n <= 9; n++) await aTest(id, [`${checkout.slug}:1.${n}`], ['fail', 'pass'])
  await aRelease(id, 'July', '2026-07-31')
  await aTest(id, [`${checkout.slug}:1.10`, `${checkout.slug}:1.11`], ['pass', 'fail'])
  await aTest(id, [`${checkout.slug}:1.11`], ['pass'])
  await aTest(id, [`${checkout.slug}:1.14`], ['pass'], 'draft')
  await aRelease(id, 'September', '2026-09-20')

  // 8 differences were found in summer, and 3 of them came through; 1 in spring, before the first release
  await aDifference(id, '2026-07-10', { merged: '2026-07-12' })
  await aDifference(id, '2026-07-25', { merged: '2026-07-20' })
  await aDifference(id, '2026-08-05', { merged: '2026-07-20' }) // July had it
  await aDifference(id, '2026-08-10') // nothing says since when: it was there before
  await aDifference(id, '2026-08-10', { textSince: '2026-08-03' })
  await aDifference(id, '2026-09-01', { beforeMerge: true, textSince: '2026-08-31' })
  await aDifference(id, '2026-09-15', { merged: '2026-09-10', endedWhy: 'agree' })
  await aDifference(id, '2026-09-21', { merged: '2026-09-19' }) // September had it
  await aDifference(id, '2026-08-05', { merged: '2026-07-20', state: 'not_a_difference' })
  await aDifference(id, '2026-08-05', { merged: '2026-07-20', endedWhy: 'same' })
  await aDifference(id, '2026-08-05', { endedWhy: 'not_merged' })
  await aDifference(id, '2026-04-10', { merged: '2026-04-09' })
  return id
}

/** A test case of these criteria that was run once for each result; the last one counts. */
async function aTest(projectId: string, criteria: readonly string[], results: readonly ('pass' | 'fail')[], status: 'active' | 'draft' = 'active') {
  await inA(async (tx) => {
    const env = { audit: w.deps.auditSink, now: () => (w.clock.now += 1000) }
    const testCase = await createTestCase(tx, env, actor(), projectId, { title: `Of ${criteria.join(', ')}`, steps: [{ action: 'Do it', expected: 'It happens' }], status: 'active', criteria: [...criteria] })
    for (const result of results) {
      const { run } = await createTestRun(tx, env, actor(), projectId, { name: `A run ${result}`, environment: 'staging', caseIds: [testCase.id], testerId: P.owner.userId })
      const [e] = await tx.named('test.execution')<{ id: string }>`select id from test_executions where run_id = ${run.id}`
      await updateTestExecution(tx, env, actor(), e!.id, { version: 1, result, ...(result === 'fail' ? { comment: 'It did not' } : {}) }, { manage: true })
    }
    // only an active one is run
    if (status === 'draft') await tx.named('test.draft')`update test_cases set status = 'draft' where id = ${testCase.id}`
  })
}

/** A run in the cloud on an item, and a test run by the agent. */
async function cloudWork(projectId: string, when: string, usd: { run: number; tests: number }) {
  const [workspaceId, repositoryId, runId] = [crypto.randomUUID(), crypto.randomUUID(), crypto.randomUUID()]
  await w.t.admin`insert into test_runs (id, org_id, project_id, name) values (${runId}, ${A}, ${projectId}, 'By the agent')`
  await w.t.admin`
    insert into test_agent_runs (id, org_id, project_id, run_id, status, environment_url, execution_ids, max_cost_usd, cost_usd, started_by, created_at, started_at, finished_at)
    values (${crypto.randomUUID()}, ${A}, ${projectId}, ${runId}, 'finished', 'https://app.example.test', ${`{${crypto.randomUUID()}}`}::uuid[], 5, ${usd.tests}, ${P.editor.userId}, ${at(when)}, ${at(when)}, ${at(when)})`
  // the item, the workspace and the repository of a run are of no interest here
  await w.t.admin.begin(async (sql) => {
    await sql`set local session_replication_role = replica`
    await sql`
      insert into work_item_runs (id, org_id, project_id, work_item_id, workspace_id, repository_id, budget_usd, status, spent_usd, requested_by, created_at, started_at, finished_at)
      values (${crypto.randomUUID()}, ${A}, ${projectId}, ${crypto.randomUUID()}, ${workspaceId}, ${repositoryId}, 10, 'finished', ${usd.run}, ${P.editor.userId}, ${at(when)}, ${at(when)}, ${at(when)})`
  })
}

describe('a project made by hand', () => {
  let id = ''
  beforeAll(async () => {
    id = await byHand()
  })

  test('from the first text to agreed: 4 days, the middle one of 7; in the quarter before it 7 days, the middle one of 5', async () => {
    expect((await resultsOf(id)).numbers.agreed).toMatchObject({ state: 'counted', value: 4, from: 7, part: null, before: { value: 7, from: 5, part: null } })
  })
  test('from agreed to merged: 5 days, the middle one of 9; 3 finished items are left out', async () => {
    expect((await resultsOf(id)).numbers.merged).toMatchObject({ state: 'counted', value: 5, from: 9, leftOut: 3, before: null })
  })
  test('sent back or opened again: 4 of 18 items', async () => {
    expect((await resultsOf(id)).numbers.sentBack).toMatchObject({ state: 'counted', value: 0.2222, from: 18, part: 4, before: null })
  })
  test('criteria with a passed test at release: 9 of 13 at the last release of the quarter, 4 of 13 at the one before', async () => {
    expect((await resultsOf(id)).numbers.tested).toMatchObject({ state: 'counted', value: 0.6923, from: 13, part: 9, before: { value: 0.3077, from: 13, part: 4 } })
  })
  test('differences found before release: 5 of 8, and the only one of the quarter before', async () => {
    expect((await resultsOf(id)).numbers.differences).toMatchObject({ state: 'counted', value: 0.625, from: 8, part: 5, before: { value: 1, from: 1, part: 1 } })
  })
  test('agents for each finished item: 14 dollars for 12 items, and one answer without a known cost', async () => {
    expect((await resultsOf(id)).numbers.cost).toMatchObject({ state: 'counted', value: 1.1667, from: 12, totalUsd: 14, leftOut: 1 })
  })

  test('the small line: a quarter for each of twelve months, the last is the period, and the comparison is one of its points', async () => {
    const { numbers, period } = await resultsOf(id)
    expect(period).toEqual({ kind: 'quarter', from: '2026-07-01', to: '2026-09-30', beforeFrom: '2026-04-01', beforeTo: '2026-06-30', running: false })
    for (const name of RESULT_NUMBERS) {
      expect(numbers[name].trend).toHaveLength(12)
      expect(numbers[name].trend.at(-1)).toBe(numbers[name].value)
      expect(numbers[name].trend.at(-4)).toBe(numbers[name].before?.value ?? null)
    }
    // nothing was released from February to April; from May to July the last one is that of July, with 9 of 13
    expect(numbers.tested.trend.slice(-6)).toEqual([null, 0.3077, 0.3077, 0.6923, 0.6923, 0.6923])
  })

  test('the rows behind each number are those it counted', async () => {
    const { numbers } = await resultsOf(id)
    const all = Object.fromEntries(await Promise.all(RESULT_NUMBERS.map(async (name) => [name, await rowsOf(id, name)]))) as Record<ResultNumberName, ResultRows>
    for (const name of RESULT_NUMBERS) {
      expect([name, all[name].total, all[name].part]).toEqual([name, numbers[name].from, numbers[name].part])
      expect(all[name].items).toHaveLength(numbers[name].from)
      expect(all[name].nextCursor).toBeNull()
    }
    const daysOf = (r: ResultRows) => r.items.flatMap((i) => ('days' in i && i.days !== null ? [i.days] : [])).toSorted((a, b) => a - b)
    expect(daysOf(all.agreed)).toEqual([1, 2, 3, 4, 6, 10, 20])
    expect(daysOf(all.merged)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 10])
    // what came back stands first, with how often
    expect(all.sentBack.items.slice(0, 5).map((i) => i.kind === 'item' && [i.title, i.times])).toEqual([['Came back twice', 2], ['Sent back', 1], ['Opened again', 1], ['Of spring', 1], [expect.any(String), 0]])
    // what no test proves stands first
    expect(all.tested.items.map((i) => i.kind === 'criterion' && [i.criterion, i.passed]).slice(0, 6)).toEqual([['1.10', false], ['1.11', false], ['1.12', false], ['1.14', false], ['1.1', true], ['1.2', true]])
    expect(all.tested.items[0]).toMatchObject({ spec: 'Checkout', text: 'THE SYSTEM SHALL do thing number 10' })
    expect(all.tested.release).toMatchObject({ name: 'September', frozenAt: '2026-09-20T12:00:00.000Z' })
    expect(all.differences.items.map((i) => i.kind === 'difference' && i.cameThrough)).toEqual([true, true, true, false, false, false, false, false])
    expect(all.cost.work).toEqual([
      { work: 'items', times: 1, usd: 6.25, unknown: 0 },
      { work: 'chats', times: 3, usd: 5.5, unknown: 1 },
      { work: 'documents', times: 2, usd: 1.25, unknown: 0 },
      { work: 'tests', times: 1, usd: 1, unknown: 0 },
    ])
  })

  test('the rows come in pages: each once, in one order', async () => {
    const whole = await rowsOf(id, 'sentBack')
    const read: unknown[] = []
    let cursor: string | null = ''
    for (let n = 0; cursor !== null && n < 10; n++) {
      const page: ResultRows = await rowsOf(id, 'sentBack', { period: 'quarter', from: '2026-07', limit: '5', ...(cursor ? { cursor } : {}) })
      expect([page.total, page.part]).toEqual([18, 4])
      read.push(...page.items)
      cursor = page.nextCursor
    }
    expect(read).toEqual(whole.items)
    expect(await rowsOf(id, 'tested', { period: 'quarter', from: '2026-07', limit: '4', cursor: '12' })).toMatchObject({ total: 13, items: [{ criterion: '1.9' }], nextCursor: null })
    // past the end: no rows, and the numbers are there
    expect(await rowsOf(id, 'agreed', { period: 'quarter', from: '2026-07', cursor: '500' })).toMatchObject({ total: 7, items: [], nextCursor: null })
    for (const wrong of ['x', '-1', '1.5', '99999999', "1'"]) expect((await w.call(P.viewer, 'GET', `${pathOf(id)}/results/agreed${asked({ from: '2026-07', cursor: wrong })}`)).status).toBe(400)
  })

  test('nobody is named: no name, no address and no id of a person in any answer', async () => {
    const answers = [JSON.stringify(await resultsOf(id)), JSON.stringify(await orgOf({ period: 'quarter', from: '2026-07' }))]
    for (const name of RESULT_NUMBERS) answers.push(JSON.stringify(await rowsOf(id, name)))
    const people = (await w.t.admin`select id::text, primary_email::text as email, display_name as name from users`) as Array<{ id: string; email: string; name: string | null }>
    expect(people.length).toBeGreaterThan(5)
    for (const answer of answers) {
      for (const p of people) for (const word of [p.id, p.email, p.name]) if (word) expect(answer).not.toContain(word)
      expect(answer).not.toContain('editor-on-github')
      expect(answer).not.toMatch(/@|avatar|userId|email|author/i)
    }
  })

  test('the file: one page with the period, when it was made, the six numbers, what they were counted from and how, and no person', async () => {
    for (const paper of ['a4', 'letter']) {
      const got = await fileOf(P.viewer, `${pathOf(id)}/results-file${asked({ period: 'quarter', from: '2026-07', paper })}`)
      expect([got.status, got.type, got.name]).toEqual([200, 'application/pdf', 'storefront-checkout-results-quarter-2026-07.pdf'])
      const pdf = await pdfFile(got.bytes)
      if (process.env.RESULTS_PDF) await Bun.write(`${process.env.RESULTS_PDF}/project-${paper}.pdf`, got.bytes)
      expect(pdf.pages).toHaveLength(1)
      const words = tight(pdf.text)
      for (const said of [
        'Results of Storefront checkout', 'July to September 2026, compared with April to June 2026', `Made on ${new Intl.DateTimeFormat('en', { dateStyle: 'long', timeStyle: 'short', timeZone: 'UTC' }).format(new Date(w.clock.now))} (UTC)`,
        'From the first text to agreed', '4 days', '3 days faster', 'Middle value of 7 requirements documents',
        'From agreed to merged', '5 days', 'Middle value of 9 finished items. 3 more had no agreed requirements or no merged pull request.',
        'Sent back or opened again', '22%', '4 of 18 items, each counted once',
        'Criteria with a passed test at release', '69%', 'was 31%', '9 of 13 criteria',
        'Differences found before release', '5 of 8', '3 found too late', 'Before: 1 of 1.',
        'Agents, for each finished item', '$1.17', '$14.00 in all, work without a known cost not counted',
        'People are not measured. No name of a person appears in this file.',
        'What the AI agents cost in this time, divided by the items that were finished in it.',
      ])
        expect([said, words.includes(tight(said))]).toEqual([said, true])
      const people = (await w.t.admin`select primary_email::text as email, display_name as name from users`) as Array<{ email: string; name: string | null }>
      for (const p of people) for (const word of [p.email, p.name]) if (word) expect(words).not.toContain(tight(word))
      expect(pdf.text).not.toContain('@')
    }
  })

  test('the file of an organisation: one page too, with the projects that have room and how many more there are', async () => {
    const got = await fileOf(P.viewer, `/api/v1/orgs/${A}/spec-results/file${asked({ period: 'quarter', from: '2026-07' })}`)
    expect([got.status, got.type]).toEqual([200, 'application/pdf'])
    if (process.env.RESULTS_PDF) await Bun.write(`${process.env.RESULTS_PDF}/org.pdf`, got.bytes)
    const pdf = await pdfFile(got.bytes)
    expect(pdf.pages).toHaveLength(1)
    for (const said of ['Results of ', 'All projects together', 'Storefront checkout', 'What it was counted from', 'How it is counted', 'Items that went back a step or were opened again, of all that came to review or were finished.'])
      expect([said, tight(pdf.text).includes(tight(said))]).toEqual([said, true])
  })

  test('in a personal space the file says "your projects" and does not name the space', async () => {
    const own = (await ok(w.call(P.stranger, 'POST', '/api/v1/me/personal-space'))).org as { id: string }
    const project = await ok(w.call(P.stranger, 'POST', `/api/v1/orgs/${own.id}/spec-projects`, { name: 'My garden', key: 'GARD', visibility: 'private' }), 201)
    const all = await fileOf(P.stranger, `/api/v1/orgs/${own.id}/spec-results/file${asked({ period: 'quarter', from: '2026-07' })}`)
    const one = await fileOf(P.stranger, `/api/v1/orgs/${own.id}/spec-projects/${project.id}/results-file${asked({ period: 'quarter', from: '2026-07' })}`)
    expect([all.status, all.name, one.status, one.name]).toEqual([200, 'projects-results-quarter-2026-07.pdf', 200, 'my-garden-results-quarter-2026-07.pdf'])
    for (const [got, title] of [[all, 'Results of your projects'], [one, 'Results of My garden']] as const) {
      const { text } = await pdfFile(got.bytes)
      expect(tight(text)).toContain(tight(title))
      expect(text).not.toMatch(/Personal/)
    }
  })

  test('the same question twice at one moment, by two people: the same answer', async () => {
    const both = await Promise.all([resultsOf(id), resultsOf(id), resultsOf(id, undefined, P.editor), resultsOf(id, undefined, P.owner)])
    for (const other of both) expect(other).toEqual(both[0]!)
  })
})

describe('the rules, one by one', () => {
  const quarter = { period: 'quarter', from: '2026-07' }

  test('a period without data has no value for any number, and says how many there are', async () => {
    const p = await aProject('Empty')
    for (const query of [quarter, { period: 'month' }, { period: 'year', from: '2026-01' }]) {
      const { numbers } = await resultsOf(p, query)
      expect(Object.fromEntries(RESULT_NUMBERS.map((n) => [n, numbers[n].state]))).toEqual({ agreed: 'few', merged: 'few', sentBack: 'few', tested: 'no_release', differences: 'none_found', cost: 'few' })
      for (const n of RESULT_NUMBERS) expect(numbers[n]).toMatchObject({ value: null, from: 0, before: null, trend: Array(12).fill(null) })
      for (const n of RESULT_NUMBERS) expect(await rowsOf(p, n, query)).toMatchObject({ total: 0, items: [], nextCursor: null, release: null, work: [] })
    }
  })

  test('four are too few, five are enough', async () => {
    const p = await aProject('Five')
    for (let n = 0; n < 4; n++) await anItem(p, [['in_review', '2026-07-02'], ['done', '2026-07-03']])
    await anAnswer(p, '2026-07-02', 10)
    let { numbers } = await resultsOf(p, quarter)
    expect(numbers.sentBack).toMatchObject({ state: 'few', value: null, from: 4, part: 0 })
    expect(numbers.cost).toMatchObject({ state: 'few', value: null, from: 4, totalUsd: 10 })
    await anItem(p, [['done', '2026-07-03']])
    ;({ numbers } = await resultsOf(p, quarter))
    // five items and none was sent back: 0 percent, which is counted
    expect(numbers.sentBack).toMatchObject({ state: 'counted', value: 0, from: 5, part: 0 })
    expect(numbers.cost).toMatchObject({ state: 'counted', value: 2, from: 5 })
    // finished without requirements: they are counted as finished, and not as built from agreed ones
    expect(numbers.merged).toMatchObject({ state: 'few', from: 0, leftOut: 5 })
  })

  test('the edges of a period: its first moment is in it, its last too, the next one is not', async () => {
    const p = await aProject('Edges')
    const done = (when: string) => anItem(p, [['done', when]])
    await done('2026-06-30T23:59:59.999Z')
    for (let n = 0; n < 3; n++) await done('2026-07-01T00:00:00.000Z')
    for (let n = 0; n < 4; n++) await done('2026-09-30T23:59:59.999Z')
    await done('2026-10-01T00:00:00.000Z')
    expect((await resultsOf(p, quarter)).numbers.cost.from).toBe(7)
    expect((await resultsOf(p, { period: 'month', from: '2026-07' })).numbers.cost.from).toBe(3)
    expect((await resultsOf(p, { period: 'month', from: '2026-08' })).numbers.cost.from).toBe(0)
    expect((await resultsOf(p, { period: 'year', from: '2026-01' })).numbers.cost.from).toBe(9)
  })

  test('a leap day belongs to its February', async () => {
    const p = await aProject('Leap')
    for (let n = 0; n < 5; n++) await aSpec(p, `Of a leap year ${n}`, { begun: '2024-02-28', agreed: [n === 0 ? '2024-02-29T23:59:59.000Z' : '2024-02-29T12:00:00.000Z'] })
    const { numbers, period } = await resultsOf(p, { period: 'month', from: '2024-02' })
    expect(period).toMatchObject({ from: '2024-02-01', to: '2024-02-29', beforeFrom: '2024-01-01', beforeTo: '2024-01-31' })
    expect(numbers.agreed).toMatchObject({ state: 'counted', value: 1, from: 5 })
    expect((await resultsOf(p, { period: 'month', from: '2024-03' })).numbers.agreed.from).toBe(0)
    expect((await resultsOf(p, { period: 'year', from: '2024-01' })).period).toMatchObject({ from: '2024-01-01', to: '2024-12-31', beforeTo: '2023-12-31' })
    expect((await resultsOf(p, { period: 'year', from: '2024-01' })).numbers.agreed).toMatchObject({ value: 1, from: 5 })
  })

  test('an item that was finished in one quarter and again in the next counts in the quarter whose end it was finished at', async () => {
    const p = await aProject('Again')
    // finished in spring, still finished at its end, opened again in summer and finished again
    await anItem(p, [['done', '2026-06-20'], ['in_progress', '2026-07-02'], ['done', '2026-07-05']])
    // opened again before the end of spring, finished in summer
    await anItem(p, [['done', '2026-06-20'], ['in_progress', '2026-06-21'], ['done', '2026-07-05']])
    // finished again within one group of statuses: no move
    await anItem(p, [['done', '2026-07-05'], ['done', '2026-07-06']])
    expect((await resultsOf(p, { period: 'quarter', from: '2026-04' })).numbers.cost.from).toBe(1)
    expect((await resultsOf(p, quarter)).numbers.cost.from).toBe(3)
    expect((await rowsOf(p, 'cost', quarter)).total).toBe(3)
    expect((await rowsOf(p, 'sentBack', { period: 'quarter', from: '2026-04' })).part).toBe(1)
    expect((await rowsOf(p, 'sentBack', quarter)).items.map((i) => i.kind === 'item' && i.times)).toEqual([1, 0, 0])
  })

  test('an item that came back in July and again in August is one item of each month, and one of their quarter', async () => {
    const p = await aProject('Two months')
    await anItem(p, [['in_review', '2026-07-02'], ['in_progress', '2026-07-03'], ['in_review', '2026-08-04'], ['in_progress', '2026-08-05'], ['done', '2026-09-01']])
    for (let n = 0; n < 4; n++) await anItem(p, [['in_review', '2026-07-02'], ['done', '2026-08-03']])
    for (const query of [quarter, { period: 'month', from: '2026-07' }, { period: 'month', from: '2026-08' }])
      expect([query, (await resultsOf(p, query)).numbers.sentBack]).toMatchObject([query, { state: 'counted', value: 0.2, from: 5, part: 1 }])
    const { total, part, items } = await rowsOf(p, 'sentBack', quarter)
    expect([total, part, items.map((i) => i.kind === 'item' && i.times)]).toEqual([5, 1, [2, 0, 0, 0, 0]])
  })

  test('a pull request that was closed, taken off the item or has no day of its merge is no merge; of several the last counts', async () => {
    const p = await aProject('Pull requests')
    const { id: spec } = await aSpec(p, 'Agreed', { begun: '2026-06-01', agreed: ['2026-07-01'] })
    const done: Move[] = [['done', '2026-07-20']]
    const several = await anItem(p, done, { spec, merged: '2026-07-03' })
    await aPull(p, several, { state: 'merged', mergedAt: at('2026-07-09').toISOString() })
    await aPull(p, several, { state: 'open' })
    await aPull(p, await anItem(p, done, { spec }), { state: 'closed', mergedAt: null })
    await aPull(p, await anItem(p, done, { spec }), { state: 'merged' })
    await aPull(p, await anItem(p, done, { spec }), { state: 'merged', mergedAt: at('2026-07-09').toISOString() }, true)
    expect(await rowsOf(p, 'merged', quarter)).toMatchObject({ total: 1, items: [{ days: 8 }] })
    expect((await resultsOf(p, quarter)).numbers.merged).toMatchObject({ from: 1, leftOut: 3 })
  })

  test('own models without a price: the cost is not known and is not 0; no agent at all is said as such', async () => {
    const p = await aProject('Own model')
    for (let n = 0; n < 5; n++) await anItem(p, [['done', '2026-07-05']])
    expect((await resultsOf(p, quarter)).numbers.cost).toMatchObject({ state: 'no_agent', value: null, from: 5, totalUsd: 0, leftOut: 0 })
    await anAnswer(p, '2026-07-05', 0)
    await anAnswer(p, '2026-07-05', null)
    await aJob(p, '2026-07-05', 0)
    expect((await resultsOf(p, quarter)).numbers.cost).toMatchObject({ state: 'cost_unknown', value: null, from: 5, totalUsd: 0, leftOut: 3 })
    await anAnswer(p, '2026-07-06', 0.5)
    expect((await resultsOf(p, quarter)).numbers.cost).toMatchObject({ state: 'counted', value: 0.1, totalUsd: 0.5, leftOut: 3 })
  })

  test('releases: a baseline is none, a deleted one neither; without a release differences are found and nothing came through', async () => {
    const p = await aProject('Releases')
    await aDifference(p, '2026-08-05', { merged: '2026-07-20' })
    await aDifference(p, '2026-08-06')
    expect((await resultsOf(p, quarter)).numbers.differences).toMatchObject({ state: 'no_release', value: null, from: 2 })
    await aSpec(p, 'Seven criteria', { begun: '2026-07-01', markdown: CRITERIA(7) })
    await aRelease(p, 'A baseline', '2026-08-01', 'baseline')
    const deleted = await aRelease(p, 'Deleted', '2026-08-01')
    await w.t.admin`update spec_releases set deleted_at = now(), delete_reason = 'Wrong' where id = ${deleted}`
    expect((await resultsOf(p, quarter)).numbers).toMatchObject({ differences: { state: 'no_release', from: 2 }, tested: { state: 'no_release', from: 0 } })
    // after both were found: they were found before it
    await aRelease(p, 'First', '2026-08-20')
    const { numbers } = await resultsOf(p, quarter)
    expect(numbers.differences).toMatchObject({ state: 'counted', value: 1, from: 2, part: 2 })
    // seven criteria and no test: 0 percent is true here
    expect(numbers.tested).toMatchObject({ state: 'counted', value: 0, from: 7, part: 0 })
    // the quarter before had no release yet
    expect((await resultsOf(p, { period: 'quarter', from: '2026-04' })).numbers.tested).toMatchObject({ state: 'no_release' })
  })

  test('the criteria of a release stay those of its day, whatever happens to the documents, and are read once', async () => {
    const p = await aProject('Kept')
    const { slug, documentId } = await aSpec(p, 'Six criteria', { begun: '2026-07-01', markdown: CRITERIA(6) })
    for (let n = 1; n <= 3; n++) await aTest(p, [`${slug}:1.${n}`], ['pass'])
    const release = await aRelease(p, 'First', '2026-08-20')
    const kept = async () => ((await w.t.admin`select criteria_count as "count", criteria_passed as passed from spec_releases where id = ${release}`) as unknown[])[0]
    expect(await kept()).toEqual({ count: null, passed: null })
    // the job's way: once, and then there is nothing left to do
    expect(await catchUpReleaseCriteria(w.t.db, A, { projectIds: [p] }, 100)).toBe(1)
    expect(await catchUpReleaseCriteria(w.t.db, A, { projectIds: [p] }, 100)).toBe(0)
    expect(await kept()).toEqual({ count: 6, passed: 3 })
    await w.t.admin`update spec_documents set markdown = '# Nothing', deleted_at = now() where id = ${documentId}`
    expect((await resultsOf(p, quarter)).numbers.tested).toMatchObject({ value: 0.5, from: 6, part: 3 })
    expect((await rowsOf(p, 'tested', quarter)).items).toHaveLength(6)
  })

  test('the period of today is not over, and a quarter that has just begun has few of everything', async () => {
    const p = await aProject('Now')
    const now = new Date(w.clock.now)
    const month = now.toISOString().slice(0, 7)
    const { period, since } = await resultsOf(p, { period: 'month' })
    expect(period).toMatchObject({ kind: 'month', from: `${month}-01`, running: true })
    expect(since).toBe(now.toISOString().slice(0, 10))
    const env: ResultsEnv = { db: w.t.db, now: () => Date.parse('2026-10-01T00:00:01.000Z'), logger: { warn() {} } }
    for (let n = 0; n < 5; n++) await anItem(p, [['in_review', '2026-09-29'], ['done', '2026-09-30']])
    const { results } = await projectResults(env, A, { userId: P.viewer.userId }, p, { period: 'quarter' })
    expect(results.period).toEqual({ kind: 'quarter', from: '2026-10-01', to: '2026-12-31', beforeFrom: '2026-07-01', beforeTo: '2026-09-30', running: true })
    expect(results.numbers.sentBack).toMatchObject({ state: 'few', value: null, from: 0, before: { value: 0, from: 5, part: 0 } })
    // the points of the small line that end earlier have their value
    expect(results.numbers.sentBack.trend.slice(-3)).toEqual([0, 0, null])
  })

  test('a year is compared with the year before, which is no point of the small line', async () => {
    const p = await aProject('Years')
    for (const [year, days] of [['2025', 6], ['2026', 2]] as const) for (let n = 0; n < 5; n++) await aSpec(p, `Of ${year} ${n}`, { begun: `${year}-03-01`, agreed: [after(`${year}-03-01`, days)] })
    const { numbers, period } = await resultsOf(p, { period: 'year', from: '2026-01' })
    expect(period).toMatchObject({ kind: 'year', from: '2026-01-01', to: '2026-12-31', beforeFrom: '2025-01-01', beforeTo: '2025-12-31' })
    expect(numbers.agreed).toMatchObject({ value: 2, before: { value: 6, from: 5 } })
    // February 2025 to January 2026 and the next one have only March 2025; from March 2026 on it is March 2026 alone
    expect(numbers.agreed.trend).toEqual([6, 6, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2])
  })

  test('a period that is none is refused with one sentence, and nothing is counted', async () => {
    const p = await aProject('Wrong')
    const next = new Date(Date.UTC(new Date(w.clock.now).getUTCFullYear() + 1, 0, 1)).toISOString().slice(0, 7)
    const wrong: Query[] = [{ period: 'quarter', from: '2026-08' }, { period: 'year', from: '2026-07' }, { period: 'month', from: next }, { period: 'month', from: '2001-01' }, { period: 'week' }, { from: '2026-13' }, { from: '1999-01' }, { from: '2026-7' }, { from: 'x'.repeat(5000) }, { from: '2026-07', other: '1' }]
    for (const query of wrong) {
      for (const path of [`${pathOf(p)}/results`, `${pathOf(p)}/results/agreed`, `${pathOf(p)}/results-file`, `/api/v1/orgs/${A}/spec-results`, `/api/v1/orgs/${A}/spec-results/file`]) {
        const res = await w.call(P.viewer, 'GET', `${path}${asked(query)}`)
        expect([query, path, res.status, res.body.error?.code]).toEqual([query, path, 400, 'validation_failed'])
      }
    }
    expect((await w.call(P.viewer, 'GET', `${pathOf(p)}/results/people${asked({})}`)).status).toBe(400)
  })
})

describe('who gets it', () => {
  test('every role of the whole project; nobody outside it, of a part of it, or of another organisation', async () => {
    const p = await aProject('Private one')
    const other = `/api/v1/orgs/${c.orgB.id}/spec-projects/${p}`
    const paths = ['/results', '/results/sentBack', '/results-file'].map((path) => `${path}${asked({ from: '2026-07' })}`)
    for (const path of paths) {
      for (const who of ['owner', 'admin', 'editor', 'viewer'] as const) expect([path, who, (await w.call(P[who], 'GET', `${pathOf(p)}${path}`)).status]).toEqual([path, who, 200])
      const missing = await w.call(P.viewer, 'GET', `/api/v1/orgs/${A}/spec-projects/${crypto.randomUUID()}${path}`)
      expect(missing.status).toBe(404)
      for (const [who, at] of [[P.stranger, pathOf(p)], [P.outsider, pathOf(p)], [P.outsider, other], [P.viewer, other]] as const) {
        const res = await w.call(who, 'GET', `${at}${path}`)
        expect(res.status).toBe(404)
        // nothing says that it exists
        expect({ ...res.body.error, requestId: '' }).toEqual({ ...missing.body.error, requestId: '' })
      }
      expect((await w.call(null, 'GET', `${pathOf(p)}${path}`)).status).toBe(401)
    }
  })

  test('the organisation: over the projects that the person sees as a whole, each with its own numbers and all together', async () => {
    const [shared, own, secret] = [await aProject('Shared by all', 'organisation'), await aProject('Of a team'), await aProject('Secret')]
    await w.t.admin`delete from spec_project_members where project_id = ${secret} and user_id = ${P.viewer.userId}`
    await w.t.admin`delete from spec_project_members where project_id = ${own} and user_id = ${P.editor.userId}`
    const archived = await aProject('Archived', 'organisation')
    await w.t.admin`update spec_projects set archived_at = now() where id = ${archived}`
    const month = { period: 'month', from: '2025-05' }
    for (let n = 0; n < 3; n++) await anItem(shared, [['done', '2025-05-05']])
    for (let n = 0; n < 4; n++) await anItem(own, [['done', '2025-05-05'], ...(n < 2 ? ([['in_progress', '2025-05-06']] as const) : [])])
    for (let n = 0; n < 9; n++) await anItem(secret, [['done', '2025-05-05']])
    for (let n = 0; n < 50; n++) if (n < 5) await anItem(archived, [['done', '2025-05-05']])

    const seen = async (who: Person) => {
      const answer = await orgOf(month, who)
      const names = answer.projects.map((x) => x.id)
      return { has: [shared, own, secret, archived].map((id) => names.includes(id)), from: answer.numbers.sentBack.from, part: answer.numbers.sentBack.part, answer }
    }
    expect(await seen(P.viewer)).toMatchObject({ has: [true, true, false, false], from: 7, part: 2 })
    expect(await seen(P.editor)).toMatchObject({ has: [true, false, true, false], from: 12, part: 0 })
    expect(await seen(P.owner)).toMatchObject({ has: [true, true, true, false], from: 16, part: 2 })
    // no role on a project: what everybody of the organisation sees
    expect(await seen(P.stranger)).toMatchObject({ has: [true, false, false, false], from: 3 })
    expect(await seen(P.orgViewer)).toMatchObject({ has: [true, false, false, false], from: 3 })
    const { answer } = await seen(P.viewer)
    expect(answer.projects.find((x) => x.id === shared)!.numbers.sentBack).toEqual({ state: 'few', value: null, from: 3, part: 0, leftOut: 0, totalUsd: null })
    expect(answer.numbers.sentBack.value).toBe(0.2857)
    expect(answer.projects.map((x) => x.name.toLowerCase())).toEqual(answer.projects.map((x) => x.name.toLowerCase()).toSorted())
    // the project's own page says the same as its row
    const { before: _before, trend: _trend, ...alone } = (await resultsOf(shared, month)).numbers.sentBack
    expect(alone).toEqual(answer.projects.find((x) => x.id === shared)!.numbers.sentBack)
    for (const path of ['/spec-results', '/spec-results/file']) {
      expect((await w.call(P.outsider, 'GET', `/api/v1/orgs/${A}${path}`)).status).toBe(404)
      expect((await w.call(null, 'GET', `/api/v1/orgs/${A}${path}`)).status).toBe(401)
    }
    // the other organisation has none of them
    const theirs = OrgResults.parse(await ok(w.call(P.outsider, 'GET', `/api/v1/orgs/${c.orgB.id}/spec-results${asked(month)}`)))
    expect(theirs.projects.some((x) => [shared, own, secret].includes(x.id))).toBe(false)
    expect(theirs.numbers.sentBack.from).toBe(0)
  })
})

describe('when something fails', () => {
  test('a number that cannot be counted, or takes too long, is failed; the others are there', async () => {
    const p = await aProject('Partly')
    for (let n = 0; n < 5; n++) await anItem(p, [['in_review', '2026-07-04'], ['done', '2026-07-05']])
    for (let n = 0; n < 5; n++) await aSpec(p, `Agreed ${n}`, { begun: '2026-07-01', agreed: ['2026-07-03'] })
    const failed: unknown[] = []
    const read = async (beforeNumber: NonNullable<ResultsEnv['beforeNumber']>, times: ResultsEnv['times'] = {}) => {
      failed.length = 0
      const env: ResultsEnv = { db: w.t.db, now: () => w.clock.now, logger: { warn: (_message, fields) => void failed.push((fields as { number: string }).number) }, times, beforeNumber }
      const { numbers } = (await projectResults(env, A, { userId: P.viewer.userId }, p, { period: 'quarter', from: '2026-07' })).results
      return Object.fromEntries(RESULT_NUMBERS.map((n): [string, string] => [n, numbers[n].state]))
    }
    const whole = { agreed: 'counted', merged: 'few', sentBack: 'counted', tested: 'no_release', differences: 'none_found', cost: 'no_agent' }
    expect(await read(async () => {})).toEqual(whole)
    expect(await read(async (number) => { if (number === 'sentBack') throw new Error('broken') })).toEqual({ ...whole, sentBack: 'failed' })
    expect(failed).toEqual(['sentBack'])
    // the work of the agents is missing: only the cost is
    expect(await read(async (number) => { if (number === 'work') throw new Error('broken') })).toEqual({ ...whole, cost: 'failed' })
    // the finished items are missing: both numbers that rest on them are
    expect(await read(async (number) => { if (number === 'finished') throw new Error('broken') })).toEqual({ ...whole, merged: 'failed', cost: 'failed' })
    // the database gives up after the time of one number
    const slow = async (number: string, tx: Parameters<NonNullable<ResultsEnv['beforeNumber']>>[1]) => { if (number === 'agreed') await tx.named('test.slow')`select pg_sleep(5)` }
    const started = performance.now()
    expect(await read(slow, { numberMs: 200 })).toEqual({ ...whole, agreed: 'failed' })
    expect(performance.now() - started).toBeLessThan(3_000)
    // the time of all of them is over: what is not begun yet is failed
    expect(await read(async (number) => { if (number === 'sentBack') await Bun.sleep(300) }, { allMs: 200 })).toEqual({ ...whole, tested: 'failed', differences: 'failed', cost: 'failed' })
  })
})

describe('a large organisation', () => {
  test('50 projects with 20,000 items, a year of it: under 2 seconds', async () => {
    const projects: string[] = []
    for (let n = 0; n < 50; n++) projects.push(await aProject(`Large ${String(n).padStart(2, '0')}`))
    const list = `{${projects.join(',')}}`
    await w.t.admin.begin(async (sql) => {
      // 2,000 specs with their requirements, agreed once or twice; 20,000 items with their moves, three of four with a merged pull request
      await sql`
        insert into specs (id, org_id, project_id, slug, title, type, workflow, created_by)
        select ('00000000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid, ${A}, (${list}::uuid[])[1 + n % 50], 'large-' || n, 'Large ' || n, 'feature', '{}'::jsonb, ${P.owner.userId} from generate_series(1, 2000) n`
      await sql`
        insert into spec_documents (id, org_id, project_id, spec_id, kind, title, markdown, markdown_sha256, size_bytes, created_at)
        select gen_random_uuid(), org_id, project_id, id, 'requirements', title, 'x', ${sha('x')}, 1, '2024-12-01'::timestamptz + (random() * 700) * interval '1 day' from specs where slug like 'large-%'`
      await sql`
        insert into spec_activity (org_id, project_id, source, verb, object_type, object_id, spec_id, data, at)
        select d.org_id, d.project_id, 'person', case when k <= 2 then 'specs.phase.approved' else 'specs.document.edited' end, 'spec', d.spec_id, d.spec_id, jsonb_build_object('phase', 'requirements'), d.created_at + k * interval '3 days'
        from spec_documents d cross join generate_series(1, 60) k where d.title like 'Large %'`
      await sql`
        insert into work_items (id, org_id, project_id, spec_id, number, title, status)
        select ('00000000-0000-4000-9000-' || lpad(n::text, 12, '0'))::uuid, ${A}, (${list}::uuid[])[1 + n % 50], ('00000000-0000-4000-8000-' || lpad((1 + n % 2000)::text, 12, '0'))::uuid, n, 'Large ' || n, 'done' from generate_series(1, 20000) n`
      await sql`analyze specs, spec_documents, work_items`
      await sql`
        insert into work_item_events (id, org_id, project_id, item_id, source, field, old, new, at)
        select gen_random_uuid(), ${A}, i.project_id, i.id, 'person', 'status', to_jsonb(m.old), to_jsonb(m.new), '2025-01-01'::timestamptz + (i.number % 720) * interval '1 day' + m.k * interval '1 hour'
        from work_items i cross join (values (1, 'backlog', 'in_progress'), (2, 'in_progress', 'in_review'), (3, 'in_review', 'in_progress'), (4, 'in_progress', 'in_review'), (5, 'in_review', 'done')) m(k, old, new) where i.title like 'Large %'`
      await sql`
        insert into work_item_links (id, org_id, project_id, item_id, kind, ref, origin)
        select gen_random_uuid(), ${A}, i.project_id, i.id, 'pull_request', jsonb_build_object('repo', 'acme/large', 'number', i.number, 'state', 'merged', 'mergedAt', to_char('2025-01-01'::timestamptz + (i.number % 720) * interval '1 day', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')), 'manual'
        from work_items i where i.title like 'Large %' and i.number % 4 > 0`
      await sql`
        insert into spec_agent_chats (id, org_id, project_id, user_id, title) select ('00000000-0000-4000-a000-' || lpad(n::text, 12, '0'))::uuid, ${A}, (${list}::uuid[])[1 + n % 50], ${P.editor.userId}, 'Large' from generate_series(1, 2000) n`
      await sql`
        insert into spec_agent_chat_messages (id, org_id, chat_id, role, text, status, cost_usd, created_at, finished_at)
        select gen_random_uuid(), ${A}, ('00000000-0000-4000-a000-' || lpad((1 + n % 2000)::text, 12, '0'))::uuid, 'agent', '', 'done', 0.05, '2025-01-01'::timestamptz + (n % 720) * interval '1 day', '2025-01-01'::timestamptz + (n % 720) * interval '1 day' from generate_series(1, 20000) n`
    })
    await w.t.admin`analyze`
    for (const who of ['viewer', 'owner'] as const) {
      for (const query of [{ period: 'year', from: '2026-01' }, { period: 'quarter', from: '2026-07' }]) {
        const started = performance.now()
        const answer = await orgOf(query, P[who])
        const ms = Math.round(performance.now() - started)
        console.log(`results of ${answer.projects.length} projects, a ${query.period}, for the ${who}: ${ms} ms`)
        expect(RESULT_NUMBERS.filter((n) => answer.numbers[n].state === 'failed')).toEqual([])
        expect(answer.numbers.cost.from).toBeGreaterThan(query.period === 'year' ? 9_000 : 2_000)
        expect(answer.numbers.sentBack.value).toBeGreaterThan(0.9)
        expect(ms).toBeLessThan(2_000)
      }
    }
  })

  test('its file is one page, also with the longest names on the smaller paper; it says how many projects are not on it', async () => {
    const page = async (paper: string) => {
      const got = await fileOf(P.owner, `/api/v1/orgs/${A}/spec-results/file${asked({ period: 'quarter', from: '2026-07', paper })}`)
      expect(got.status).toBe(200)
      const pdf = await pdfFile(got.bytes)
      if (process.env.RESULTS_PDF) await Bun.write(`${process.env.RESULTS_PDF}/large-${paper}-${pdf.text.includes('Wide') ? 'wide' : 'short'}.pdf`, got.bytes)
      return { pages: pdf.pages.length, words: tight(pdf.text) }
    }
    const all = (await orgOf({ period: 'quarter', from: '2026-07' }, P.owner)).projects.length
    for (const paper of ['a4', 'letter']) {
      const { pages, words } = await page(paper)
      expect([paper, pages]).toEqual([paper, 1])
      const shown = (await orgOf({ period: 'quarter', from: '2026-07' }, P.owner)).projects.filter((p) => words.includes(tight(p.name)))
      expect(shown.length).toBeGreaterThanOrEqual(4)
      expect(words).toContain(tight(`${all - shown.length} more projects are on the page in Nexgile.`))
      expect(words).toContain(tight('– means nothing to count, or too little.'))
      // the one with the most numbers is there, and none without a number
      expect(shown.map((p) => p.name)).toContain('Storefront checkout')
      expect(shown.filter((p) => RESULT_NUMBERS.every((n) => p.numbers[n].state !== 'counted'))).toEqual([])
    }
    const [{ org }] = (await w.t.admin`select name as org from organizations where id = ${A}`) as [{ org: string }]
    try {
      await w.t.admin`update organizations set name = ${`${'Wide World '.repeat(18)}of Shops`.slice(0, 200)} where id = ${A}`
      await w.t.admin`update spec_projects set name = left(name || ' ' || repeat('Wide ', 40), 100) where org_id = ${A}`
      const { pages, words } = await page('letter')
      expect(pages).toBe(1)
      // the cost of the last line stands right before it, without a space
      const rest = Math.max(...Array.from({ length: all }, (_, n) => n).filter((n) => words.includes(`${n}moreprojectsareonthepage`)))
      expect(rest).toBeGreaterThan(0)
      expect(words).toMatch(/W(i(de?)?)?(…|\.\.\.)/)
      const widest = (await orgOf({ period: 'quarter', from: '2026-07' }, P.owner)).projects.find((p) => p.name.startsWith('Storefront'))!.id
      const one = await fileOf(P.owner, `${pathOf(widest)}/results-file${asked({ period: 'quarter', from: '2026-07', paper: 'letter' })}`)
      expect((await pdfFile(one.bytes)).pages).toHaveLength(1)
    } finally {
      await w.t.admin`update organizations set name = ${org} where id = ${A}`
      await w.t.admin`update spec_projects set name = left(name, 40) where org_id = ${A}`
    }
  })
})
