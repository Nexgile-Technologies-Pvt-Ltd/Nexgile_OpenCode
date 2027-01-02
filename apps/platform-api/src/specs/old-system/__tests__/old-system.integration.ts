/**
 * OLD-1 on PostgreSQL: the old systems of a project, their seven steps, and steps that go on by themselves.
 *
 * - Every number is the one that the page of its step shows: the sorting, the recovery run, the rules, the second looks, the
 *   comparison and the checks of experts. Several systems in one project: each counts its own.
 * - A group: named, changed, taken away; a repository in two, none, too many, wrong input, the same request twice, two
 *   people at the same moment.
 * - Roles, another organisation, another project's system, switches that are off, a step that cannot be read.
 * - "Go on by yourself up to $…": one step after the other, never twice, never above the amount, also after a push; not
 *   past a person who stopped it, who may not any more, or without an agent.
 * - 10,000 rules are counted in under 500 ms.
 *
 * What the agents do is written as they leave it: their own tests are beside their services. Run by `bun run test:platform`
 * with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { createJobQueue, type JobQueue, type OrgTx } from '@nexgile/db'
import {
  CodeSort,
  FeatureRuleList,
  MyRuleChecks,
  OLD_SYSTEM_LIMITS,
  OLD_SYSTEM_STEPS,
  OldSpecDifferences,
  OldSpecPlan,
  OldSystemView,
  RecoveryRun,
  RuleCheckProgress,
  SecondLook,
  type CodeSortKind,
  type CreateOldSystemBody,
  type DecideSuggestionsBody,
  type OldSystem,
  type OldSystemNumbers,
  type OldSystemStepName,
  type OldSystemStepOf,
  type PendingSuggestionsDocuments,
  type SecondLookPair,
  type UpdateOldSystemBody,
} from '@nexgile/platform-client'
import { setDefaultAiConnection, shareAiConnection, type SharedAiConnection } from '../../../../test/helpers/ai-connection.ts'
import { addKnowledgeFile } from '../../../../test/helpers/knowledge-file.ts'
import { addMember, orgsWorld, twoOrgs, type OrgsWorld, type Person, type WorldApp } from '../../../../test/helpers/two-orgs.ts'
import type { AppDeps } from '../../../http/deps.ts'
import { JobRegistry, type JobContext } from '../../../jobs/registry.ts'
import { createCapturingLogger } from '../../../observability/logger.ts'
import { WebSocketRouteRegistry } from '../../../server.ts'
import { registerSpecsActivityJobs, specsActivityJobKind } from '../../activity.ts'
import { suggestSections } from '../../agent-chat/proposals.ts'
import { applyServerChange, startCollab, type CollabService } from '../../collab/index.ts'
import { saysSorted } from '../../code-sorts/__tests__/known.ts'
import { said as sortSaid } from '../../code-sorts/events.ts'
import { readSort, repositoriesOf, writeRepository, writeSort, type SortRow } from '../../code-sorts/store.ts'
import { said as planSaid } from '../../old-specs/events.ts'
import { insertFindings, readFiles, readPlan, writeFiles, writePlan } from '../../old-specs/store.ts'
import { endRun, said as runSaid } from '../../recovery/service.ts'
import { insertAreas, readActiveRun, readAreas, readRun, writeArea, writePlanned, writeRun, type RunRow } from '../../recovery/store.ts'
import { claimDocument, recoveryDocumentCreated } from '../../recovery/work-store.ts'
import { projectRuleCounts, wordingKey } from '../../rule-certainty.ts'
import { createProject, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../../store.ts'
import { startSuggestions, suggestionsEnv } from '../../suggestions.ts'
import { oldSystemEnv } from '../env.ts'
import { factsOf, nextOrFacts } from '../facts.ts'
import { goOn, OLD_SYSTEM_STEPS_SUBSCRIBER, sweepOldSystems, WRITING_MS } from '../go-on.ts'
import { registerOldSystemJobs, watchOldSystems } from '../index.ts'
import { AFTER_DOCUMENT_MS, OLD_SYSTEM_GO_ON_JOB } from '../queue.ts'
import { viewOf } from '../service.ts'
import { listSystems } from '../store.ts'
import { waitingStep, waitingSystems } from '../waiting.ts'

setDefaultTimeout(120_000)

type Who = 'owner' | 'admin' | 'editor' | 'second' | 'viewer' | 'outsider'
let w: OrgsWorld
let app: WorldApp
let deps: AppDeps
let sctx: SpecsContext
let queue: JobQueue
let connection: SharedAiConnection
let stop = () => {}
let collab: CollabService | null = null
let A = ''
let B = ''
const P = {} as Record<Who, Person>
const on: Record<string, boolean> = {}
const registry = new JobRegistry()
const log = createCapturingLogger({ env: 'test', version: 'test' })
const org = (id = A) => `/api/v1/orgs/${id}`
/** A name that is nowhere in a log line, an audit entry or an activity row. */
const SECRET = 'Quokka'
/** The repositories of the organisation, by a short name. */
const git: Record<string, string> = {}
const REPOS = ['alpha', 'beta', 'gamma', 'delta']

beforeAll(async () => {
  w = await orgsWorld()
  const c = await twoOrgs(w, 'olds')
  A = c.orgA.id
  B = c.orgB.id
  P.owner = c.members.A.owner
  P.outsider = c.members.B.owner
  for (const who of ['admin', 'editor', 'second', 'viewer'] as const) {
    P[who] = await w.signIn(`olds-${who}-${Date.now().toString(36)}@a.test`)
    await addMember(w, A, P[who], 'editor')
    await w.t.admin`update users set display_name = ${who} where id = ${P[who].userId}`
  }
  const isEnabled: AppDeps['flags']['isEnabled'] = (key, who) => on[key] ?? w.deps.flags.isEnabled(key, who)
  const flags = Object.assign(Object.create(w.deps.flags) as AppDeps['flags'], { isEnabled })
  deps = { ...w.deps, flags, logger: log.logger, now: () => w.clock.now }
  app = w.app({ deps: { flags, logger: log.logger } })
  connection = await shareAiConnection(app, P.owner, A)
  sctx = { audit: w.deps.auditSink, limits: { ...DEFAULT_SPECS_LIMITS, maxProjectsPerOrg: 10_000 }, now: () => w.clock.now }
  queue = createJobQueue(w.t.db)
  const now = new Date()
  const installation = Bun.randomUUIDv7()
  await w.t.admin`
    insert into git_installations (id, org_id, provider, external_id, account_login, account_type, repository_selection, permissions, installed_by, created_at, updated_at)
    values (${installation}, ${A}, 'github', ${String(Date.now())}, 'acme', 'organization', 'selected', ${{ contents: 'read' }}::jsonb, ${P.owner.userId}, ${now}, ${now})`
  for (const name of REPOS) {
    git[name] = Bun.randomUUIDv7()
    await w.t.admin`
      insert into repositories (id, org_id, installation_id, provider, external_id, full_name, default_branch, private, html_url, clone_url, synced_at)
      values (${git[name]}, ${A}, ${installation}, 'github', ${`olds-${name}`}, ${`acme/${name}`}, 'main', true, ${`https://github.test/acme/${name}`}, ${`https://github.test/acme/${name}.git`}, ${now})`
  }
  collab = await startCollab({
    db: w.t.db,
    config: { ...w.config.specsCollab, groupCommitMs: 20, roomUnloadMs: 200, materializeDebounceMs: 20, materializeMaxMs: 100, versionsAutoIdleSeconds: 3600, versionsAutoMaxSeconds: 3600 },
    logger: log.logger,
    authenticator: w.deps.authenticator,
    audit: w.deps.auditSink,
    now: () => w.clock.now,
    webSockets: new WebSocketRouteRegistry(),
    flags: w.deps.flags,
  })
  registerOldSystemJobs(registry, deps)
  const [unwatch, stopSuggestions] = [watchOldSystems(deps), startSuggestions(suggestionsEnv(deps))]
  stop = () => (unwatch(), stopSuggestions())
  registerSpecsActivityJobs(registry)
}, 120_000)

afterAll(async () => {
  stop()
  await collab?.close()
  if (!w) return
  const kept = JSON.stringify(await w.t.admin`select details as d from audit_events where action like 'specs.old_system.%' union all select data from spec_activity where verb = 'specs.old_system.changed'`)
  const lines = [...log.lines, ...w.lines, ...(app?.lines ?? [])].join('\n')
  await w.close()
  for (const change of ['created', 'changed', 'auto_on', 'auto_off', 'auto_started', 'deleted']) expect(kept).toContain(`"${change}"`)
  for (const place of [kept, lines]) expect(place).not.toContain(SECRET)
}, 60_000)

beforeEach(async () => {
  for (const key of Object.keys(on)) delete on[key]
  failed.length = 0
  await w.t.admin`delete from jobs where status in ('queued', 'failed')`
  // the limits of an hour begin anew
  w.clock.now += 3_601_000
})

// ---- a project ----

interface Scene {
  projectId: string
  /** The connection of each repository. */
  repositories: Record<string, string>
  url: string
}
let n = 0
const inOrg = <T>(fn: (tx: OrgTx) => Promise<T>, who = P.owner): Promise<T> => w.t.db.withOrg(A, fn, { userId: who.userId })
const by = (who: Person) => ({ userId: who.userId, source: 'person' as const })
async function scene(...repos: string[]): Promise<Scene> {
  const projectId = await inOrg(async (tx) => {
    const made = await createProject(tx, sctx, by(P.owner), { name: 'Policies', key: `OLD${++n}`, description: 'OLD-1', visibility: 'private' })
    for (const [who, role] of [['admin', 'admin'], ['editor', 'editor'], ['second', 'editor'], ['viewer', 'viewer']] as const) await putMember(tx, sctx, by(P.owner), made.id, P[who].userId, role)
    return made.id
  })
  const s: Scene = { projectId, repositories: {}, url: `${org()}/spec-projects/${projectId}/old-system` }
  for (const repo of repos) await connect(s, repo)
  return s
}
async function connect(s: Scene, repo: string): Promise<string> {
  const res = await app.call(P.owner, 'POST', `${org()}/spec-projects/${s.projectId}/repositories`, { gitRepositoryId: git[repo] })
  expect(res.status).toBe(201)
  return (s.repositories[repo] = res.body.id)
}
const answered = (res: { status: number; body: { error?: { code?: string; details?: { reason?: string } } } }) => [res.status, res.body?.error?.code ?? null, res.body?.error?.details?.reason ?? null]
const view = (res: { status: number; body: unknown }, status: number): OldSystemView => {
  expect([res.status, res.status === status ? null : res.body]).toEqual([status, null])
  return OldSystemView.parse(res.body)
}
/** What the home of the project says that waits is the step that all seven say: it reads only as many as it needs. */
async function homeSaysTheSame(s: Scene): Promise<void> {
  const env = oldSystemEnv(deps, { orgId: A, userId: P.owner.userId })
  await inOrg(async (tx) => {
    for (const system of await listSystems(tx, s.projectId)) {
      const [little, all] = [await nextOrFacts(env, tx, system), await factsOf(env, tx, system)]
      for (const who of [P.owner, P.editor]) for (const goesOn of [false, true]) expect(waitingStep(little, { goesOn }, who.userId)).toBe(waitingStep(all, { goesOn }, who.userId))
    }
  })
}
const get = async (s: Scene, system?: string, who = P.owner): Promise<OldSystemView> => {
  const answer = view(await app.call(who, 'GET', `${s.url}${system ? `?system=${system}` : ''}`), 200)
  await homeSaysTheSame(s)
  return answer
}
const post = (s: Scene, body: unknown, who = P.editor, headers?: Record<string, string>) => app.call(who, 'POST', s.url, body, headers)
const create = async (s: Scene, body: Partial<CreateOldSystemBody> = {}, who = P.editor): Promise<OldSystem> => view(await post(s, { name: `Policies ${SECRET}`, ...body }, who), 201).system!
const patch = (s: Scene, id: string, body: unknown, who = P.owner) => app.call(who, 'PATCH', `${s.url}/${id}`, body)
const change = async (s: Scene, id: string, body: UpdateOldSystemBody, who = P.owner): Promise<OldSystem> => view(await patch(s, id, body, who), 200).system!
const remove = (s: Scene, id: string, who = P.editor) => app.call(who, 'DELETE', `${s.url}/${id}`)
const step = <N extends OldSystemStepName>(system: OldSystem | null, name: N): OldSystemStepOf<N> => system!.steps.find((x) => x.step === name) as OldSystemStepOf<N>
const numbers = <N extends OldSystemStepName>(system: OldSystem | null, name: N): OldSystemNumbers<N> => step(system, name).numbers as OldSystemNumbers<N>
const says = (system: OldSystem | null) => Object.fromEntries(system!.steps.map((x) => [x.step, x.reason === null ? x.state : `${x.state}: ${x.reason}`]))
const nextOf = ({ next }: OldSystem) => next && `${next.step} ${next.action}`
const changes = async (s: Scene) => ((await w.t.admin`select data ->> 'change' as change from spec_activity where project_id = ${s.projectId} and verb = 'specs.old_system.changed' order by id`) as Array<{ change: string }>).map((r) => r.change)

// ---- what the steps leave ----

const sorted = (s: Scene, repo: string, files: Record<string, Record<string, CodeSortKind | 'person' | null>>) =>
  inOrg(async (tx) => {
    const at = new Date(w.clock.now)
    const id = await saysSorted(tx, { projectId: s.projectId, connectionId: s.repositories[repo]!, userId: P.editor.userId, at }, files)
    for (const r of await repositoriesOf(tx, [id])) await writeRepository(tx, { ...r, state: 'read', commitSha: 'a'.repeat(40), files: Object.keys(files).length, readAt: at })
    return id
  })
/** The sorting as it stands after somebody worked on it, told like the service does. */
async function sortIs(id: string, next: Partial<SortRow>, change: Parameters<typeof sortSaid>[4]): Promise<void> {
  await inOrg(async (tx) => {
    const sort = (await readSort(tx, id))!
    const at = new Date(w.clock.now)
    const state = next.state ?? sort.state
    await writeSort(tx, { ...sort, pause: null, budgetUsd: sort.budgetUsd ?? 100, ...next, endedAt: state === 'done' ? at : null }, at)
    await sortSaid(tx, sctx, null, sort, change)
  })
}
/** Every piece that waits is about the business now. */
const sortAll = (id: string) => w.t.admin`update code_sort_pieces set state = 'settled', kind = 'business', settled_by = 'two' where sort_id = ${id} and state = 'waiting'`

/** The plan of the run is made: one area for each path. */
async function plannedRun(s: Scene, repo: string, places: string[]): Promise<RunRow> {
  return inOrg(async (tx) => {
    const run = (await readActiveRun(tx, s.projectId))!
    const at = new Date(w.clock.now)
    await insertAreas(
      tx,
      run,
      places.map((place, i) => ({ id: Bun.randomUUIDv7(), position: i + 1, repositoryId: s.repositories[repo]!, repositoryName: `acme/${repo}`, name: place, paths: [{ path: place, files: 5 }], files: 5, state: 'waiting', reason: null, commitSha: 'a'.repeat(40) })),
      at,
    )
    await writePlanned(tx, run.id, [], at)
    const next: RunRow = { ...run, state: 'planned' }
    await writeRun(tx, next, at)
    return next
  })
}
/** The run as it stands after its areas worked, told like the service does. */
const runIs = (id: string, next: Partial<RunRow>) =>
  inOrg(async (tx) => {
    const run = (await readRun(tx, id))!
    await writeRun(tx, { ...run, ...next }, new Date(w.clock.now))
    await runSaid(tx, sctx, null, run, 'paused')
  })
/** The run ends as its last area does; `failed`: how many of its areas could not be described. */
async function runEnds(s: Scene, id: string, o: { spentUsd: number; failed?: number; documents?: string[] }): Promise<void> {
  await inOrg(async (tx) => {
    const at = new Date(w.clock.now)
    const areas = await readAreas(tx, id)
    for (const [i, a] of areas.entries()) await writeArea(tx, { ...a, state: i < (o.failed ?? 0) ? 'failed' : 'done', reason: null, lastError: i < (o.failed ?? 0) ? 'turn_failed' : null, startedAt: at, finishedAt: at }, at)
    for (const [i, name] of (o.documents ?? []).entries()) await claimDocument(tx, { runId: id, areaId: areas[i % areas.length]!.id, kind: 'feature', name, title: `Feature ${name}`, parent: null, messageId: id, proposalId: name.slice(0, 20) }, at)
    const run = (await readRun(tx, id))!
    const spent = { ...run, startedBy: P.editor.userId, spentUsd: o.spentUsd }
    await writeRun(tx, spent, at)
    await endRun(w.t.db, tx, sctx, null, spent, 'done', at)
  })
}
/** A person created what the run proposed. */
const created = (runId: string, documentId: string, proposalId: string) => inOrg((tx) => recoveryDocumentCreated(tx, { messageId: runId, proposalId, documentId }))

/** A person created a document of what the run proposed: the agent's words stand in it as suggestions, one for each section. */
async function createdAsSuggested(s: Scene, runId: string, name: string, rules: string[]): Promise<string> {
  const documentId = await feature(s, name, [])
  await applyServerChange(A, documentId, { kind: 'api', actorUserId: P.editor.userId }, ({ doc, adapter, kind }) => adapter.applyMarkdown(doc, '# Premiums\n\n## Overview\n\nWhat a policy costs.\n', kind, 'api'))
  await created(runId, documentId, name)
  const agent = { userId: P.editor.userId, source: 'agent' as const, sourceRef: `agent-chat:${runId}`, sourceDetails: { agentChatId: runId, agentChatMessageId: runId } }
  const { ids } = await suggestSections(suggestionsEnv(deps), agent, A, documentId, `## Requirements\n\n${rules.map((r) => `- ${r}`).join('\n')}\n\n## Out of scope\n\nNothing.\n`, () => {})
  expect(ids).toHaveLength(2)
  return documentId
}
/** The rules of the documents that a run proposed, as the check beside their code counts them (OLD-3). */
async function counted(runId: string, rules: Record<string, number>): Promise<void> {
  for (const [name, count] of Object.entries(rules))
    await w.t.admin`
      insert into rule_verdicts (id, org_id, project_id, run_id, recovery_document_id, position, under, rule_text, before_key, wording_key, code_key)
      select gen_random_uuid(), d.org_id, r.project_id, d.run_id, d.id, i, 'Requirements', 'A rule ' || i, repeat('a', 64), repeat('a', 64), repeat('a', 64)
      from recovery_documents d join recovery_runs r on r.id = d.run_id cross join generate_series(1, ${count}::int) i where d.run_id = ${runId} and d.name = ${name}`
}
const decide = async (documentId: string, body: DecideSuggestionsBody): Promise<void> => {
  const res = await app.call(P.editor, 'POST', `${org()}/documents/${documentId}/suggestions/decide`, body)
  expect([res.status, res.body.skipped]).toEqual([200, []])
}
const waitingIn = async (documentId: string) => ((await w.t.admin`select id from spec_suggestions where document_id = ${documentId} and status = 'pending' order by created_at, id`) as Array<{ id: string }>).map((r) => r.id)

const FEATURE = (...rules: string[]) => `# Premiums\n\n## Overview\n\nWhat a policy costs.\n\n## Requirements\n\n${rules.map((r) => `- ${r}`).join('\n')}\n`
const rule = (area: string, i: number) => `REQ-${area}-${String(i).padStart(3, '0')}: The ${SECRET} pays ${i} euros.`
async function feature(s: Scene, name: string, rules: string[], repo?: string): Promise<string> {
  const res = await app.call(n++ % 2 ? P.editor : P.owner, 'POST', `${org()}/spec-projects/${s.projectId}/documents`, { kind: 'feature', name, title: `Feature ${name}` })
  expect([res.status, res.body?.error ?? null]).toEqual([201, null])
  await applyServerChange(A, res.body.id, { kind: 'api', actorUserId: P.editor.userId }, ({ doc, adapter, kind }) => adapter.applyMarkdown(doc, FEATURE(...rules), kind, 'api'))
  // the words are kept a moment after the change
  for (const end = Date.now() + 10_000; ; await Bun.sleep(20)) {
    const [doc] = (await w.t.admin`select markdown from spec_documents where id = ${res.body.id}`) as Array<{ markdown: string }>
    if (rules.every((r) => doc!.markdown.includes(r.split(': ')[0]!)) && doc!.markdown.includes('What a policy costs')) break
    if (Date.now() > end) throw new Error('the document was not kept in time')
  }
  if (repo) await evidence(s, res.body.id, rules[0]!, repo)
  return res.body.id
}
/** The lines of code that a rule rests on. */
async function evidence(s: Scene, documentId: string, words: string, repo: string): Promise<void> {
  const [ref, text] = words.split(': ') as [string, string]
  const id = Bun.randomUUIDv7()
  const now = new Date(w.clock.now)
  await w.t.admin`
    insert into requirement_sources (id, org_id, project_id, document_id, anchor, anchor_text, kind, wording_key, source, created_at, activated_at)
    values (${id}, ${A}, ${s.projectId}, ${documentId}, ${ref}, ${text}, 'code', ${wordingKey(text)}, 'agent', ${now}, ${now})`
  await w.t.admin`
    insert into requirement_source_code (source_id, org_id, project_id, repository_id, repository, path, line_from, line_to, commit_sha, lines, state, checked_at)
    values (${id}, ${A}, ${s.projectId}, ${s.repositories[repo]}, ${`acme/${repo}`}, 'src/PRMCALC.cbl', 1, 2, ${'a'.repeat(40)}, 'x', 'checked', ${now})`
}
/** A second look at a feature: how many rules are the same, how many both have with other words, and how many only one has. */
async function look(s: Scene, documentId: string, o: { same?: number; different?: number; onlyFirst?: number; onlySecond?: number; status?: 'succeeded' | 'running' | 'failed'; costUsd?: number } = {}): Promise<void> {
  const { same = 0, different = 0, onlyFirst = 0, onlySecond = 0, status = 'succeeded' } = o
  const at = new Date((w.clock.now += 1_000))
  const first = (i: number) => ({ ruleId: Bun.randomUUIDv7(), ref: `REQ-X-${i}`, text: `Rule ${i}`, key: `k${i}` })
  const second = (i: number) => ({ section: 'requirements', text: `Rule ${i}`, code: [], concluded: null })
  const pair = (i: number, more: object) => ({ first: first(i), second: second(i), by: 'words', difference: null, elsewhere: false, suggestionId: null, point: null, ...more })
  const pairs = [
    ...Array.from({ length: same }, (_, i) => pair(i, {})),
    ...Array.from({ length: different }, (_, i) => pair(i, { difference: 'number' })),
    ...Array.from({ length: onlyFirst }, (_, i) => pair(i, { second: null, by: null })),
    ...Array.from({ length: onlySecond }, (_, i) => pair(i, { first: null, by: null })),
  ]
  const result = { kind: 'feature_second_look', repository: { id: s.repositories.alpha, gitRepositoryId: git.alpha, fullName: 'acme/alpha' }, others: [], commit: 'a'.repeat(40), left: 0, pairs, counts: { rules: same + different + onlyFirst, found: same + different + onlySecond, same, different, onlyFirst, onlySecond } }
  await w.t.admin`
    insert into agent_jobs (id, org_id, project_id, document_id, kind, requested_by, status, base_versions, max_cost_usd, cost_usd, error_code, result, created_at, started_at, finished_at)
    values (${Bun.randomUUIDv7()}, ${A}, ${s.projectId}, ${documentId}, 'feature_second_look', ${P.editor.userId}, ${status}, '[]'::jsonb, 1, ${o.costUsd ?? 0.4}, ${status === 'failed' ? 'timeout' : null}, ${status === 'succeeded' ? result : null}::jsonb, ${at}, ${at}, ${status === 'running' ? null : at})`
}
/** A comparison with a handbook of `files` files, made by a person. */
async function handbook(s: Scene, files = 1): Promise<string> {
  const folder = Bun.randomUUIDv7()
  await w.t.admin`insert into knowledge_folders (id, org_id, project_id, name) values (${folder}, ${A}, ${s.projectId}, ${`Handbook ${SECRET}`})`
  for (let i = 0; i < files; i++) {
    const id = await addKnowledgeFile(w.t.admin, { orgId: A, projectId: s.projectId, name: `handbook-${i}.md`, createdBy: P.owner.userId, chunks: [{ path: ['Premiums'], text: `Chapter ${i} of the handbook says what a policy costs, number ${i * 7}.` }] })
    await w.t.admin`update knowledge_files set folder_id = ${folder} where id = ${id}`
  }
  const res = await app.call(P.editor, 'POST', `${org()}/spec-projects/${s.projectId}/old-specs`, { place: { kind: 'folder', id: folder } })
  expect([res.status, res.body?.error ?? null]).toEqual([201, null])
  return res.body.id
}
/** The comparison is done: each file says this many things otherwise, and has one thing that only it says. */
async function compared(id: string, spentUsd: number, differs = 2): Promise<void> {
  await inOrg(async (tx) => {
    const at = new Date(w.clock.now)
    const plan = (await readPlan(tx, id))!
    const files = await readFiles(tx, id)
    await writeFiles(tx, plan, files.map((f) => ({ ...f, state: 'done' as const, version: 1, covered: true, run: 1, comparedAt: at })), at)
    const finding = { difference: 'value' as const, silent: null, page: null, amount: null, oldKeys: [], nowKeys: [], headingPath: ['Premiums'], documentId: null, ruleId: null, documentHeading: null, pointId: null, pointError: null, agentJobId: null, code: [] }
    const same = Bun.randomUUIDv7()
    await insertFindings(
      tx,
      plan,
      files.flatMap((f) => [
        ...Array.from({ length: differs }, (_, i) => ({ ...finding, id: Bun.randomUUIDv7(), sameId: Bun.randomUUIDv7(), planFileId: f.id, kind: 'differs' as const, title: `Which number ${i}?`, quote: `It is ${i}.`, documentQuote: `It is ${i + 1}.`, pointState: 'waiting' as const, codeState: null })),
        // the same in every file: one thing
        { ...finding, id: Bun.randomUUIDv7(), sameId: same, planFileId: f.id, kind: 'only_old' as const, title: null, quote: 'A bonus after ten years.', documentQuote: null, pointState: null, codeState: 'not_found' as const, difference: null },
      ]),
      at,
    )
    await writePlan(tx, { ...plan, state: 'done', spentUsd, budgetUsd: plan.budgetUsd ?? 100, runs: 1, startedAt: at, endedAt: at }, at)
    await planSaid(tx, sctx, null, plan, 'done', { files: files.length })
  })
}

// ---- the jobs ----

/** What jobs threw. */
const failed: Error[] = []
const STEPS = specsActivityJobKind(OLD_SYSTEM_STEPS_SUBSCRIBER)
/** Has the systems looked at that something happened to, as workers do; how many looks. */
async function settle(): Promise<number> {
  let looks = 0
  for (;;) {
    await w.t.admin`update jobs set run_at = now() where kind in (${STEPS}, ${OLD_SYSTEM_GO_ON_JOB}) and status = 'queued'`
    const jobs = await queue.claim('old-system-test', [STEPS, OLD_SYSTEM_GO_ON_JOB], 100, 60)
    if (jobs.length === 0) break
    looks += jobs.length
    await Promise.all(
      jobs.map(async (job) => {
        const ctx: JobContext = { jobId: job.id, kind: job.kind, orgId: job.orgId, attempt: job.attempt, maxAttempts: job.maxAttempts, log: log.logger, signal: new AbortController().signal, db: w.t.db, queue, now: () => new Date(w.clock.now) }
        try {
          await registry.get(job.kind)!.handler(job.payload, ctx)
        } catch (err) {
          failed.push(err as Error)
        }
        await queue.complete(job.id, 'old-system-test')
      }),
    )
  }
  expect(failed).toEqual([])
  return looks
}
const sortOf = (id: string) => inOrg((tx) => readSort(tx, id))
/** The text of a document is kept, and its suggestions looked at, a moment after a change. */
async function until(is: () => Promise<boolean>): Promise<void> {
  for (const end = Date.now() + 10_000; !(await is()); await Bun.sleep(25)) if (Date.now() > end) throw new Error('it did not come in time')
}
const runOf = (id: string) => inOrg((tx) => readRun(tx, id))
const planOf = (id: string) => inOrg((tx) => readPlan(tx, id))

describe('one page with the seven steps', () => {
  test('nothing is there yet: no system, the repositories to make one of, and what a person may do', async () => {
    const s = await scene('beta', 'alpha')
    const none = await get(s)
    expect(none).toEqual({ systems: [], system: null, free: [{ id: s.repositories.alpha!, fullName: 'acme/alpha' }, { id: s.repositories.beta!, fullName: 'acme/beta' }], handbooks: [], allowed: ['create', 'change', 'delete', 'start', 'budget'] })
    expect((await get(s, undefined, P.editor)).allowed).toEqual(['create', 'change', 'delete', 'start'])
    expect((await get(s, undefined, P.viewer)).allowed).toEqual([])
  })

  test('naming a system has its code cut into pieces and a recovery run planned, and starts nothing that costs', async () => {
    const s = await scene('alpha', 'beta')
    const system = await create(s, { name: '  Policy administration ' })
    expect(system).toMatchObject({ name: 'Policy administration', createdBy: { id: P.editor.userId, name: 'editor' }, repositories: [{ fullName: 'acme/alpha' }, { fullName: 'acme/beta' }], spentUsd: 0, auto: null, next: null })
    expect(system.steps.map((x) => x.step)).toEqual(['read', 'sort', 'write', 'check', 'compare', 'experts', 'publish'])
    expect(says(system)).toEqual({ read: 'going', sort: 'not_begun', write: 'not_begun: planning', check: 'not_begun', compare: 'not_begun: no_handbook', experts: 'not_begun', publish: 'not_begun' })
    expect(numbers(system, 'read')).toMatchObject({ files: 0, repositories: { all: 2, read: 0, failed: 0 } })
    const { sortIds } = numbers(system, 'sort')
    expect(sortIds).toHaveLength(1)
    expect(await sortOf(sortIds[0]!)).toMatchObject({ state: 'draft', budgetUsd: null })
    expect(await runOf(numbers(system, 'write').runId!)).toMatchObject({ state: 'planning', budgetUsd: null, repositoryIds: [s.repositories.alpha, s.repositories.beta] })
    expect((await get(s)).free).toEqual([])
    expect(await changes(s)).toEqual(['created'])
    // nothing starts by itself unless somebody says so
    await settle()
    expect([(await sortOf(sortIds[0]!))!.state, (await runOf(numbers(system, 'write').runId!))!.state, await changes(s)]).toEqual(['draft', 'planning', ['created']])
  })

  test('every number is the one that the page of its step shows', async () => {
    const s = await scene('alpha')
    const sortId = await sorted(s, 'alpha', { 'src/PRMCALC.cbl': { 'A-1': 'business', 'A-2': 'technical', 'A-3': 'mixed', 'A-4': 'person' }, 'src/CLMADJ.cbl': { 'B-1': 'technical', 'B-2': null } })
    const system = await create(s)
    const runId = numbers(system, 'write').runId!
    await plannedRun(s, 'alpha', Array.from({ length: 40 }, (_, i) => `src/area-${i}`))
    await runEnds(s, runId, { spentUsd: 3.21, failed: 3, documents: ['one', 'two', 'three'] })
    const docs = [await feature(s, 'one', [1, 2, 3].map((i) => rule('ONE', i))), await feature(s, 'two', [1, 2].map((i) => rule('TWO', i))), await feature(s, 'empty', [])]
    await created(runId, docs[0]!, 'one')
    await look(s, docs[0]!, { same: 9, onlySecond: 9 })
    await look(s, docs[0]!, { same: 1, different: 1, onlyFirst: 1, onlySecond: 2 })
    await look(s, docs[0]!, { status: 'failed' })
    await look(s, docs[1]!, { same: 2 })
    const planId = await handbook(s, 3)
    await compared(planId, 1.5)
    const checks = `${org()}/spec-projects/${s.projectId}/rule-checks`
    expect((await app.call(P.editor, 'POST', checks, { areas: [{ documentId: docs[0], personIds: [P.second.userId] }, { documentId: docs[1], personIds: [P.second.userId] }] })).status).toBe(200)
    const mine = MyRuleChecks.parse((await app.call(P.second, 'GET', `${checks}/mine?limit=100`)).body).items
    expect((await app.call(P.second, 'PUT', `${checks}/${mine[0]!.id}/answer`, { answer: 'right', text: mine[0]!.rule.text })).status).toBe(200)
    expect((await app.call(P.second, 'PUT', `${checks}/${mine[1]!.id}/answer`, { answer: 'wrong', text: mine[1]!.rule.text })).status).toBe(200)
    const now = await change(s, system.id, { handbookId: planId }, P.editor)

    const sort = CodeSort.parse((await app.call(P.viewer, 'GET', `${org()}/spec-projects/${s.projectId}/code-sorts/${sortId}`)).body)
    const { kinds } = sort
    expect(numbers(now, 'sort')).toEqual({ pieces: sort.all.pieces, sorted: kinds.business.pieces + kinds.mixed.pieces + kinds.technical.pieces, waiting: sort.waiting.pieces, person: sort.person.pieces, businessShare: sort.businessShare!.lines, sortIds: [sortId] })
    expect(numbers(now, 'sort')).toMatchObject({ pieces: 6, sorted: 4, waiting: 1, person: 1, businessShare: 50 })
    expect(numbers(now, 'read')).toEqual({ files: 2, programs: 2, jobs: 0, lines: 48, unreadable: 0, truncated: false, unknown: [], languages: [{ language: 'COBOL', files: 2, lines: 48 }], repositories: { all: 1, read: 1, failed: 0 } })

    const run = RecoveryRun.parse((await app.call(P.viewer, 'GET', `${org()}/spec-projects/${s.projectId}/recovery-runs/${runId}`)).body)
    const counts = await inOrg((tx) => projectRuleCounts(tx, s.projectId))
    const lists = await Promise.all(docs.map(async (id) => FeatureRuleList.parse((await app.call(P.viewer, 'GET', `${org()}/documents/${id}/rules`)).body).items.filter((r) => !r.retired).length))
    expect(numbers(now, 'write')).toEqual({ rules: lists.reduce((a, b) => a + b, 0), features: counts.features, runId, areas: { all: 40, done: run.areas.done, failed: run.areas.failed }, toReview: run.toReview.documents, toReviewBy: run.startedBy, toAccept: 0, firstToAccept: null, rulesWaiting: 0 })
    expect(run.startedBy).toMatchObject({ id: P.editor.userId })
    expect(numbers(now, 'write')).toMatchObject({ rules: 5, features: 2, areas: { done: 37, failed: 3 }, toReview: 2 })

    const looks = await Promise.all(docs.map(async (id) => SecondLook.parse((await app.call(P.editor, 'GET', `${org()}/documents/${id}/second-look`)).body).result?.pairs ?? null))
    const sum = (is: (p: SecondLookPair) => boolean) => looks.reduce((n, l) => n + (l?.filter(is).length ?? 0), 0)
    // no line of code is named for these rules (rule-verdicts.integration.ts has the step with some)
    expect(numbers(now, 'check')).toEqual({ rules: { withCode: 0, agree: 0, again: 0, toAccept: 0, toAcceptIn: [], person: 0, personIn: [], decided: 0, hidden: 0, left: 0, noCode: 5, reworded: 0, rewordedFirst: [] }, runId: null, features: 2, looked: looks.filter((l) => l !== null).length, same: sum((p) => p.first !== null && p.second !== null && p.difference === null), different: sum((p) => p.difference !== null), onlyDocument: sum((p) => p.second === null), onlyCode: sum((p) => p.first === null) })
    expect(numbers(now, 'check')).toMatchObject({ looked: 2, same: 3, different: 1, onlyDocument: 1, onlyCode: 2 })

    const plan = OldSpecPlan.parse((await app.call(P.viewer, 'GET', `${org()}/spec-projects/${s.projectId}/old-specs/${planId}`)).body)
    const found = OldSpecDifferences.parse((await app.call(P.viewer, 'GET', `${org()}/spec-projects/${s.projectId}/old-specs/${planId}/differences`)).body)
    expect(numbers(now, 'compare')).toEqual({ planId, name: plan.name, files: plan.files.length, compared: 3, rules: { all: 0, looked: 0, left: 0 }, kinds: found.kinds, same: found.same })
    expect(numbers(now, 'compare')).toMatchObject({ files: 3, same: 0 })
    expect(found.kinds.filter((k) => k.open + k.asked + k.decided > 0)).toEqual([{ kind: 'value', open: 6, asked: 0, decided: 0 }, { kind: 'only_handbook', open: 1, asked: 0, decided: 0 }])

    const progress = RuleCheckProgress.parse((await app.call(P.editor, 'GET', checks)).body)
    expect(numbers(now, 'experts')).toEqual({ asked: progress.rules, confirmed: progress.confirmed, waiting: 3, toRead: progress.attention.nobody + progress.attention.wrong + progress.attention.disagree, sample: null })
    expect(numbers(now, 'experts')).toMatchObject({ asked: 5, confirmed: 1, toRead: 1 })

    expect(says(now)).toEqual({ read: 'done', sort: 'not_begun', write: 'needs_you: documents_to_review', check: 'done', compare: 'needs_you: differences_to_decide', experts: 'needs_you: answers_to_read', publish: 'not_begun' })
    // 3.21 for the run, 1.50 for the comparison and four looks at 0.40; its own page says the same of the sorting that is next
    expect([now.spentUsd, nextOf(now), now.next!.id, now.next!.money]).toEqual([6.31, 'sort start', sortId, { budgetUsd: null, spentUsd: 0, estimate: sort.estimate }])
  })

  test('two systems in one project: each has its own code, documents and costs, and a document of none is in none', async () => {
    const s = await scene('alpha', 'beta')
    await sorted(s, 'alpha', { 'a.cbl': { 'A-1': 'business' } })
    await sorted(s, 'beta', { 'b.cbl': { 'B-1': 'technical', 'B-2': 'technical' }, 'c.cbl': { 'C-1': 'business' } })
    const one = await create(s, { name: 'Zeta', repositoryIds: [s.repositories.alpha!] })
    const [a, b] = [await feature(s, 'alpha-doc', [rule('AAA', 1), rule('AAA', 2)], 'alpha'), await feature(s, 'beta-doc', [rule('BBB', 1)], 'beta')]
    await feature(s, 'nobody', [rule('NNN', 1)])
    // the other repository is in no system yet: what names no code is not counted
    expect(numbers((await get(s, one.id)).system, 'write')).toMatchObject({ rules: 2, features: 1 })
    const two = await create(s, { name: 'Eta' })
    expect(two.repositories.map((r) => r.id)).toEqual([s.repositories.beta!])
    await look(s, a, { same: 2, costUsd: 0.5 })
    await look(s, b, { different: 1, costUsd: 0.25 })
    const [first, second] = [(await get(s, one.id)).system!, (await get(s, two.id)).system!]
    expect([first, second].map((x) => [numbers(x, 'read').files, numbers(x, 'sort').pieces, numbers(x, 'write').rules, numbers(x, 'check').same, numbers(x, 'check').different, x.spentUsd])).toEqual([[1, 1, 2, 2, 0, 0.5], [2, 3, 1, 0, 1, 0.25]])
    // by name, and the first of them without a choice
    const all = await get(s)
    expect([all.systems.map((x) => x.name), all.system!.id, all.free]).toEqual([['Eta', 'Zeta'], two.id, []])
    // a project has one recovery run at a time; the second system has rules already, so nobody is asked to plan one
    expect([step(first, 'write').reason, says(second).write, second.next]).toEqual(['planning', 'done: without_run', null])
    // its rules can be checked (OLD-3) once the run of the other one is over
    await w.t.admin`update recovery_runs set state = 'stopped', ended_at = now() where project_id = ${s.projectId}`
    expect((await get(s, two.id)).system!.next).toMatchObject({ step: 'check', action: 'plan' })

    // the last one that is left has every document again
    expect((await remove(s, one.id)).status).toBe(204)
    await change(s, two.id, { repositoryIds: [s.repositories.alpha!, s.repositories.beta!] })
    expect(numbers((await get(s)).system, 'write')).toMatchObject({ rules: 4, features: 3 })
  })

  test('a run that is paused: what is left of it costs what its own page says, less what it cost', async () => {
    const s = await scene('alpha')
    const sortId = await sorted(s, 'alpha', { 'a.cbl': { 'A-1': 'business' } })
    const { runId } = numbers(await create(s), 'write')
    await plannedRun(s, 'alpha', ['src/a', 'src/b'])
    const is = async (spentUsd: number) => {
      await inOrg(async (tx) => writeRun(tx, { ...(await readRun(tx, runId!))!, state: 'paused', pause: 'person', budgetUsd: 100, spentUsd, startedAt: new Date(w.clock.now) }, new Date(w.clock.now)))
      const { estimate } = (await app.call(P.owner, 'GET', `${org()}/spec-projects/${s.projectId}/recovery-runs/${runId}`)).body as { estimate: { lowUsd: number; highUsd: number } }
      const { next } = (await get(s)).system!
      expect([next!.step, next!.action]).toEqual(['write', 'continue'])
      expect(next!.money).toMatchObject({ budgetUsd: 100, spentUsd, estimate: { lowUsd: Math.max(0, estimate.lowUsd - spentUsd), highUsd: Math.max(0, estimate.highUsd - spentUsd) } })
      return next!.money!.estimate!.lowUsd
    }
    // none of its areas is over: all of them still cost what they did before
    const all = await is(0)
    expect(all).toBeGreaterThan(0)
    expect(await is(3)).toBeCloseTo(all, 6)
    expect((await sortOf(sortId))!.spentUsd).toBe(0)
  })

  test('before the first step starts: what all that are left cost together, with the check of rules that nobody wrote yet, and a chosen handbook', async () => {
    const s = await scene('alpha')
    await sorted(s, 'alpha', { 'a.cbl': { 'A-1': null, 'A-2': null } })
    const system = await create(s)
    // nothing has a price but the sorting, whose own says it: the areas of the code are not read yet
    const first = (await get(s)).system!.next!
    expect([first.step, first.action, first.whole]).toEqual(['sort', 'start', null])
    await plannedRun(s, 'alpha', ['src/a', 'src/b'])
    const run = (await app.call(P.editor, 'GET', `${org()}/spec-projects/${s.projectId}/recovery-runs/${numbers(system, 'write').runId}`)).body as { estimate: { lowUsd: number; highUsd: number } }
    const next = (await get(s)).system!.next!
    const sort = next.money!.estimate!
    const cents = (usd: number) => Math.round(usd * 100) / 100
    expect(next.whole).toEqual({ steps: ['sort', 'write', 'check'], lowUsd: cents(sort.lowUsd + run.estimate.lowUsd * 1.4), highUsd: cents(sort.highUsd + run.estimate.highUsd * 2.2) })
    expect(next.whole!.lowUsd).toBeGreaterThan(sort.lowUsd)

    const planId = await handbook(s)
    await change(s, system.id, { handbookId: planId })
    const plan = OldSpecPlan.parse((await app.call(P.editor, 'GET', `${org()}/spec-projects/${s.projectId}/old-specs/${planId}`)).body)
    const all = (await get(s)).system!.next!
    expect(all.whole).toEqual({ steps: ['sort', 'write', 'check', 'compare'], lowUsd: cents(next.whole!.lowUsd + plan.estimate!.lowUsd), highUsd: cents(next.whole!.highUsd + plan.estimate!.highUsd) })
    expect(all.money).toEqual(next.money)
    // switched off, the rules are not read beside their code
    on['specs.rule_verdicts'] = false
    try {
      expect((await get(s)).system!.next!.whole!.steps).toEqual(['sort', 'write', 'compare'])
    } finally {
      delete on['specs.rule_verdicts']
    }
  })

  test('a created document counts once its text is accepted: until then the page says that it waits, and which is the first', async () => {
    const s = await scene('alpha')
    const system = await create(s)
    const { runId } = numbers(system, 'write')
    await plannedRun(s, 'alpha', ['src/a', 'src/b'])
    await runEnds(s, runId!, { spentUsd: 1, documents: ['one', 'two', 'three'] })
    // without the check of rules nobody knows how many the documents hold
    expect(numbers((await get(s, system.id, P.viewer)).system, 'write')).toMatchObject({ rules: 0, toReview: 3, rulesWaiting: 0 })
    await counted(runId!, { one: 1, two: 2, three: 1 })
    const stands = async () => {
      const now = (await get(s, system.id, P.viewer)).system
      const { rules, toReview, toAccept, firstToAccept, rulesWaiting } = numbers(now, 'write')
      return [says(now).write, rules, toReview, toAccept, firstToAccept?.name ?? null, rulesWaiting]
    }
    const two = await createdAsSuggested(s, runId!, 'two', [rule('TWO', 1), rule('TWO', 2)])
    // what nobody created yet comes first
    expect(await stands()).toEqual(['needs_you: documents_to_review', 0, 2, 1, 'two', 4])
    const one = await createdAsSuggested(s, runId!, 'one', [rule('ONE', 1)])
    await created(runId!, await feature(s, 'three', [rule('THREE', 1)]), 'three')
    // in the order in which the run proposed them
    expect(await stands()).toEqual(['needs_you: texts_to_accept', 1, 0, 2, 'one', 3])

    await decide(one, { decision: 'accept' })
    await until(async () => (await stands())[1] === 2)
    expect(await stands()).toEqual(['needs_you: texts_to_accept', 2, 0, 1, 'two', 2])
    // one section of two: the other one still waits
    const [first, second] = await waitingIn(two)
    await decide(two, { decision: 'accept', ids: [first!] })
    await until(async () => (await stands())[1] === 4)
    expect(await stands()).toEqual(['needs_you: texts_to_accept', 4, 0, 1, 'two', 0])
    // what somebody does not want waits no more
    await decide(two, { decision: 'reject', ids: [second!] })
    expect(await stands()).toEqual(['done', 4, 0, 0, null, 0])

    // a later suggestion, of a person or of another answer of the agent, is no text of the run that waits
    const later = { userId: P.editor.userId, source: 'agent' as const, sourceRef: 'agent-chat:x', sourceDetails: { agentChatId: runId!, agentChatMessageId: crypto.randomUUID() } }
    expect((await suggestSections(suggestionsEnv(deps), later, A, one, '## Notes\n\nMore.\n', () => {})).ids).toHaveLength(1)
    expect(await stands()).toEqual(['done', 4, 0, 0, null, 0])
  })

  test('one way through all documents of a run: they keep their places when they are decided, and one decision on each takes the text of the run and nothing else', async () => {
    const s = await scene('alpha')
    const system = await create(s)
    const { runId } = numbers(system, 'write')
    await plannedRun(s, 'alpha', ['src/a', 'src/b'])
    await runEnds(s, runId!, { spentUsd: 1, documents: ['one', 'two', 'three', 'four'] })
    // created in another order than the one in which the page and the bar go through them
    const two = await createdAsSuggested(s, runId!, 'two', [rule('TWO', 1)])
    const one = await createdAsSuggested(s, runId!, 'one', [rule('ONE', 1)])
    const three = await createdAsSuggested(s, runId!, 'three', [rule('THREE', 1)])
    // another answer of the agent suggests something in one of them, and in a document that is not of the run
    const other = await feature(s, 'elsewhere', [rule('ELSE', 1)])
    const later = { userId: P.editor.userId, source: 'agent' as const, sourceRef: 'agent-chat:x', sourceDetails: { agentChatId: runId!, agentChatMessageId: crypto.randomUUID() } }
    for (const id of [one, other]) expect((await suggestSections(suggestionsEnv(deps), later, A, id, '## Notes\n\nMore.\n', () => {})).ids).toHaveLength(1)

    const ofRun = async (query = '', by = P.viewer) => {
      const res = await app.call(by, 'GET', `${org()}/spec-projects/${s.projectId}/pending-suggestions?source=agent&recovery=${runId}${query}`)
      expect(res.status).toBe(200)
      return res.body as PendingSuggestionsDocuments
    }
    const names = async (query = '') => (await ofRun(query)).documents.map((d) => `${d.name} ${d.pending}`)
    const place = async (after: string) => (await ofRun(`&after=${after}`)).place
    expect(numbers((await get(s, system.id)).system, 'write').firstToAccept?.name).toBe('one')
    expect(await names()).toEqual(['one 2', 'three 2', 'two 2'])
    expect((await ofRun()).waiting).toEqual({ documents: 3, suggestions: 6 })
    expect([await place(one), await place(three), await place(two)]).toEqual([1, 2, 3].map((position) => ({ position, documents: 3 })))
    // a document that is not of the run has no place in it, and the way begins at the first
    expect([await place(other), await names(`&after=${other}&limit=1`)]).toEqual([null, ['one 2']])

    // the numbers stay while somebody goes through them: "Document 3 of 3" is the last one, not the start of a second round
    await decide(one, { decision: 'accept', source: 'agent', recovery: runId! })
    expect(await waitingIn(one)).toHaveLength(1)
    expect([await place(one), await place(three), await place(two)]).toEqual([1, 2, 3].map((position) => ({ position, documents: 3 })))
    expect([await names(`&after=${one}`), await names(`&after=${two}`)]).toEqual([['three 2', 'two 2'], ['three 2']])

    // an approved one is listed, and what one decision would take leaves it out
    await w.t.admin`update spec_documents set lock = 'approved' where id = ${three}`
    expect((await ofRun()).documents.map((d) => [d.name, d.locked])).toEqual([['three', true], ['two', false]])
    expect((await ofRun('&limit=1')).waiting).toEqual({ documents: 1, suggestions: 2 })
    await w.t.admin`update spec_documents set lock = 'none' where id = ${three}`

    // a retired one waits for nobody, as the page says
    await w.t.admin`update spec_documents set retired_at = now() where id = ${three}`
    expect([await names(), await place(two)]).toEqual([['two 2'], { position: 2, documents: 2 }])
    await w.t.admin`update spec_documents set retired_at = null where id = ${three}`

    await decide(two, { decision: 'reject', recovery: runId! })
    await decide(three, { decision: 'accept', recovery: runId!.toUpperCase() })
    expect([await names(), (await ofRun()).waiting, await place(two)]).toEqual([[], { documents: 0, suggestions: 0 }, { position: 3, documents: 3 }])
    // the fourth is still a proposal: nobody created it
    expect(numbers((await get(s, system.id)).system, 'write')).toMatchObject({ toReview: 1, toAccept: 0, firstToAccept: null })
    // what the other answer wrote was never touched
    expect([(await waitingIn(one)).length, (await waitingIn(other)).length]).toEqual([1, 1])
    // nothing of the run is left: a decision takes nothing, also not what others wrote
    const again = await app.call(P.editor, 'POST', `${org()}/documents/${one}/suggestions/decide`, { decision: 'accept', recovery: runId })
    expect([again.status, again.body]).toEqual([200, { decided: [], skipped: [] }])

    // a run that nobody knows, and the run of one project asked for in another
    const else_ = await scene('alpha')
    const at = (projectId: string, run: string) => app.call(P.viewer, 'GET', `${org()}/spec-projects/${projectId}/pending-suggestions?recovery=${run}`)
    for (const res of [await at(s.projectId, crypto.randomUUID()), await at(else_.projectId, runId!)]) expect([res.status, res.body]).toEqual([200, { documents: [], total: 0, place: null, waiting: { documents: 0, suggestions: 0 } }])
    expect((await at(s.projectId, 'x')).status).toBe(400)
    expect((await app.call(P.viewer, 'POST', `${org()}/documents/${one}/suggestions/decide`, { decision: 'accept', recovery: runId })).status).toBe(403)
  })

  test('a document that is deleted before its text is accepted waits for nobody', async () => {
    const s = await scene('alpha')
    const system = await create(s)
    const { runId } = numbers(system, 'write')
    await plannedRun(s, 'alpha', ['src/a'])
    await runEnds(s, runId!, { spentUsd: 1, documents: ['one', 'two'] })
    const [one, two] = [await createdAsSuggested(s, runId!, 'one', [rule('ONE', 1)]), await createdAsSuggested(s, runId!, 'two', [rule('TWO', 1)])]
    await counted(runId!, { one: 1, two: 3 })
    const waits = async () => numbers((await get(s, system.id)).system, 'write')
    expect(await waits()).toMatchObject({ toAccept: 2, firstToAccept: { kind: 'feature', name: 'one' }, rulesWaiting: 4 })
    await w.t.admin`update spec_documents set deleted_at = now() where id = ${one}`
    expect(await waits()).toMatchObject({ toAccept: 1, firstToAccept: { kind: 'feature', name: 'two' }, rulesWaiting: 3 })
    await w.t.admin`update spec_documents set retired_at = now() where id = ${two}`
    expect(await waits()).toMatchObject({ toAccept: 0, firstToAccept: null, rulesWaiting: 0 })
  })

  test('a document that rests on the code of two systems counts in both; a deleted or retired one in none', async () => {
    const s = await scene('alpha', 'beta')
    const one = await create(s, { name: 'One', repositoryIds: [s.repositories.alpha!] })
    const two = await create(s, { name: 'Two' })
    const shared = await feature(s, 'shared', [rule('SHA', 1), rule('SHA', 2)], 'alpha')
    await evidence(s, shared, rule('SHA', 2), 'beta')
    const gone = await feature(s, 'gone', [rule('GON', 1)], 'alpha')
    const rules = async () => [numbers((await get(s, one.id)).system, 'write').rules, numbers((await get(s, two.id)).system, 'write').rules]
    expect(await rules()).toEqual([3, 2])
    await w.t.admin`update spec_documents set deleted_at = now() where id = ${gone}`
    expect(await rules()).toEqual([2, 2])
    await w.t.admin`update requirement_sources set removed_at = now() where id in (select source_id from requirement_source_code where repository_id = ${s.repositories.beta})`
    expect(await rules()).toEqual([2, 0])
  })

  test('a rule that left its text, a fork, and a repository that the organisation no longer has count nowhere', async () => {
    const s = await scene('alpha', 'beta', 'gamma')
    const free = async () => (await get(s)).free.map((r) => r.fullName)
    await w.t.admin`insert into project_forks (org_id, project_id, repository_id, base_id, name, position) values (${A}, ${s.projectId}, ${s.repositories.beta}, ${s.repositories.alpha}, 'North', 1)`
    expect(await free()).toEqual(['acme/alpha', 'acme/gamma'])
    await w.t.admin`update repositories set removed_at = now() where id = ${git.gamma}`
    try {
      expect(await free()).toEqual(['acme/alpha'])
      // without a choice the system has what is free, and one that is gone cannot be named
      expect(answered(await post(s, { name: 'Gone', repositoryIds: [s.repositories.gamma] })).slice(0, 2)).toEqual([400, 'validation_failed'])
      expect((await create(s)).repositories.map((r) => r.fullName)).toEqual(['acme/alpha'])
    } finally {
      await w.t.admin`update repositories set removed_at = null where id = ${git.gamma}`
    }
    const doc = await feature(s, 'one', [rule('ONE', 1), rule('ONE', 2)], 'alpha')
    const rules = async () => numbers((await get(s)).system, 'write').rules
    expect(await rules()).toBe(2)
    await applyServerChange(A, doc, { kind: 'api', actorUserId: P.editor.userId }, ({ doc: d, adapter, kind }) => adapter.applyMarkdown(d, FEATURE(rule('ONE', 1)), kind, 'api'))
    await until(async () => (await rules()) === 1)
    expect(await w.t.admin`select 1 from feature_rules where document_id = ${doc} and gone_at is not null`).toHaveLength(1)
  })

  test('a sorting that two systems share: each has the files and pieces of its own code', async () => {
    const s = await scene('alpha', 'beta')
    const [both, other] = [await sorted(s, 'alpha', { 'a.cbl': { 'A-1': 'business' } }), await sorted(s, 'beta', { 'b.cbl': { 'B-1': 'technical', 'B-2': null } })]
    for (const table of ['code_sort_repositories', 'code_sort_pieces']) await w.t.admin`update ${w.t.admin(table)} set sort_id = ${both} where sort_id = ${other}`
    const one = await create(s, { name: 'One', repositoryIds: [s.repositories.alpha!] })
    const two = await create(s, { name: 'Two' })
    for (const [system, pieces, waiting] of [[one, 1, 0], [two, 2, 1]] as const) {
      expect(numbers(system, 'read')).toMatchObject({ files: 1, repositories: { all: 1, read: 1, failed: 0 } })
      expect(numbers(system, 'sort')).toMatchObject({ pieces, waiting, sortIds: [both] })
    }
  })

  test('without a sorting the files are those that the plan of the run found; one that could not be read is not among them', async () => {
    on['specs.code_sorts'] = false
    const s = await scene('alpha', 'beta')
    const system = await create(s)
    const { runId } = numbers(system, 'write')
    const found = { branch: 'main', commitSha: 'a'.repeat(40), files: 12, covered: 0, tests: 0, notText: 0, unused: 0, truncated: false, error: null }
    await inOrg((tx) => writePlanned(tx, runId!, [{ ...found, id: s.repositories.alpha!, name: 'acme/alpha' }, { ...found, id: s.repositories.beta!, name: 'acme/beta', files: 7, error: 'unreachable' }] as never, new Date(w.clock.now)))
    expect(numbers((await get(s)).system, 'read')).toMatchObject({ files: 12, repositories: { all: 2, read: 1, failed: 0 } })
  })

  test('a run that somebody stopped: what its areas proposed until then waits, also where an area was not over', async () => {
    const s = await scene('alpha')
    const { runId } = numbers(await create(s), 'write')
    await plannedRun(s, 'alpha', ['src/a', 'src/b'])
    const waits = async () => [numbers((await get(s)).system, 'write').toReview, (await app.call(P.owner, 'GET', `${org()}/spec-projects/${s.projectId}/recovery-runs/${runId}`)).body.toReview.documents]
    const run = async (more: Partial<RunRow>) => inOrg(async (tx) => writeRun(tx, { ...(await readRun(tx, runId!))!, ...more }, new Date(w.clock.now)))
    await inOrg(async (tx) => {
      const [area] = await readAreas(tx, runId!)
      await claimDocument(tx, { runId: runId!, areaId: area!.id, kind: 'feature', name: 'one', title: 'One', parent: null, messageId: runId!, proposalId: 'one' }, new Date(w.clock.now))
    })
    await run({ state: 'running', budgetUsd: 10, startedAt: new Date(w.clock.now) })
    // the area still works on it
    expect(await waits()).toEqual([0, 0])
    await run({ state: 'stopped', endedAt: new Date(w.clock.now) })
    expect(await waits()).toEqual([1, 1])
  })

  test('a step that cannot be read says so, the others keep their numbers, and nothing is offered', async () => {
    const s = await scene('alpha')
    const sortId = await sorted(s, 'alpha', { 'a.cbl': { 'A-1': 'business', 'A-2': null } })
    const system = await create(s)
    await feature(s, 'one', [rule('ONE', 1)], 'alpha')
    const env = oldSystemEnv(deps, { orgId: A, userId: P.owner.userId })
    const viewer = { userId: P.owner.userId, mayEdit: true, mayManage: true }
    const before = await inOrg((tx) => viewOf(env, tx, s.projectId, viewer))
    expect(before.system).toEqual((await get(s)).system)
    expect(nextOf(before.system!)).toBe('sort start')
    for (const broken of OLD_SYSTEM_STEPS) {
      const { system: now } = await inOrg((tx) =>
        viewOf(
          {
            ...env,
            beforeStep: (x) => {
              if (x === broken) throw new Error('the database is tired')
            },
          },
          tx,
          s.projectId,
          viewer,
        ),
      )
      for (const [i, x] of now!.steps.entries()) expect(x).toEqual(x.step === broken ? ({ step: broken, state: 'unavailable', reason: null, numbers: null } as never) : before.system!.steps[i]!)
      expect(nextOf(now!)).toBe(broken === 'check' || broken === 'experts' || broken === 'publish' ? 'sort start' : null)
    }
    expect(log.lines.filter((l) => l.includes('specs.old_system.step_failed') && l.includes(system.id))).toHaveLength(OLD_SYSTEM_STEPS.length)
    // also when it is the database that refuses: what comes after asks it again
    const { system: refused } = await inOrg((tx) => {
      const broken = new Proxy(tx, { get: (of, key) => (key === 'named' ? (name: string) => (name === 'specs.old_system.languages' ? () => tx.named('broken')`select 1 / 0` : tx.named(name)) : Reflect.get(of, key)) })
      return viewOf(env, broken, s.projectId, viewer)
    })
    expect(refused!.steps.map((x) => x.state)).toEqual(before.system!.steps.map((x) => (x.step === 'read' ? 'unavailable' : x.state)))
    expect(sortId).toBe(before.system!.next!.id!)
  })

  test('the home asks what waits: while that is the sorting or the writing, the rules with their code are not read', async () => {
    const s = await scene('alpha')
    const sortId = await sorted(s, 'alpha', { 'a.cbl': { 'A-1': 'business', 'A-2': null } })
    await create(s)
    const looked = async () => {
      const [read, names]: [OldSystemStepName[], string[]] = [[], []]
      const env = { ...oldSystemEnv(deps, { orgId: A, userId: P.owner.userId }), beforeStep: (x: OldSystemStepName) => void read.push(x) }
      const waits = await inOrg((tx) => {
        const counting = new Proxy(tx, { get: (of, key) => (key === 'named' ? (name: string) => (names.push(name), tx.named(name)) : Reflect.get(of, key)) })
        return waitingSystems(env, counting, s.projectId, P.owner.userId, () => true)
      })
      return { step: waits[0]?.step ?? null, read, withCode: names.filter((n) => n === 'specs.rule_verdicts.rules').length }
    }
    expect(await looked()).toEqual({ step: 'sort', read: ['read', 'sort', 'write'], withCode: 0 })
    await sortAll(sortId)
    await w.t.admin`update code_sorts set state = 'done', budget_usd = 1, ended_at = now() where id = ${sortId}`
    const run = await plannedRun(s, 'alpha', ['src/a'])
    expect(await looked()).toEqual({ step: 'write', read: ['read', 'sort', 'write'], withCode: 0 })
    // the writing is over: which rules were read beside their code decides
    await feature(s, 'one', [rule('ONE', 1)], 'alpha')
    await w.t.admin`update recovery_runs set state = 'done', ended_at = now() where id = ${run.id}`
    const later = await looked()
    expect(later.read).toEqual([...OLD_SYSTEM_STEPS])
    expect(later.withCode).toBeGreaterThan(0)
  })

  test('the page reads the rules with their code, and how far they were compared, once, whatever its steps and their prices ask of them', async () => {
    const s = await scene('alpha')
    await sorted(s, 'alpha', { 'a.cbl': { 'A-1': 'business', 'A-2': null } })
    await feature(s, 'one', [rule('ONE', 1), rule('ONE', 2)], 'alpha')
    const system = await create(s)
    await change(s, system.id, { handbookId: await handbook(s) })
    const names: string[] = []
    const viewer = { userId: P.owner.userId, mayEdit: true, mayManage: true }
    const view = await inOrg((tx) => {
      const counting = new Proxy(tx, { get: (of, key) => (key === 'named' ? (name: string) => (names.push(name), tx.named(name)) : Reflect.get(of, key)) })
      return viewOf(oldSystemEnv(deps, { orgId: A, userId: P.owner.userId }), counting, s.projectId, viewer)
    })
    expect(view.system).toEqual((await get(s)).system)
    // the check, the comparison, and what all that is left will cost
    expect(nextOf(view.system!)).toBe('sort start')
    expect(numbers(view.system!, 'compare').rules).not.toBeNull()
    for (const read of ['specs.rule_verdicts.rules', 'specs.old_specs.rules']) expect(names.filter((n) => n === read), read).toHaveLength(1)
  })

  test('a switch that is off: its step says so, and the system can be made all the same', async () => {
    for (const key of ['specs.code_sorts', 'specs.recovery_runs', 'specs.second_look', 'specs.old_specs', 'specs.rule_checks', 'specs.old_system_files']) on[key] = false
    const s = await scene('alpha')
    const system = await create(s)
    expect(says(system)).toEqual({ read: 'not_begun: switched_off', sort: 'not_begun: switched_off', write: 'not_begun: switched_off', check: 'not_begun: switched_off', compare: 'not_begun: switched_off', experts: 'not_begun: switched_off', publish: 'not_begun: switched_off' })
    expect([system.next, numbers(system, 'write').runId, numbers(system, 'sort').sortIds]).toEqual([null, null, []])
    // back on: what is missing can be made
    delete on['specs.code_sorts']
    const back = (await get(s)).system!
    expect([nextOf(back), back.next!.repositoryIds]).toEqual(['sort plan', [s.repositories.alpha!]])
  })

  test('10,000 rules in 100 features, with a second look at each, are counted in under half a second', async () => {
    const s = await scene('alpha')
    const system = await create(s)
    const at = new Date(w.clock.now)
    await w.t.admin.begin(async (tx) => {
      await tx`set local session_replication_role = replica`
      const ids = Array.from({ length: 100 }, () => Bun.randomUUIDv7())
      for (const [i, id] of ids.entries()) {
        await tx`insert into spec_documents (id, org_id, project_id, kind, name, title, markdown, markdown_sha256, size_bytes, revision, rules_revision) values (${id}, ${A}, ${s.projectId}, 'feature', ${`many-${i}`}, ${`Many ${i}`}, '', ${'0'.repeat(64)}, 0, 1, 1)`
        await tx`
          insert into feature_rules (id, org_id, project_id, document_id, ref, section, text, position, text_key)
          select gen_random_uuid(), ${A}, ${s.projectId}, ${id}, 'REQ-X-' || n, 'requirements', 'Rule ' || n, n, encode(sha256(n::text::bytea), 'hex') from generate_series(1, 100) n`
        await tx`
          insert into agent_jobs (id, org_id, project_id, document_id, kind, status, base_versions, max_cost_usd, cost_usd, result, created_at, started_at, finished_at)
          values (gen_random_uuid(), ${A}, ${s.projectId}, ${id}, 'feature_second_look', 'succeeded', '[]'::jsonb, 1, 0.1, ${{ pairs: [], counts: { same: 90, different: 6, onlyFirst: 4, onlySecond: 1 } }}::jsonb, ${at}, ${at}, ${at})`
      }
    })
    const read = () => inOrg((tx) => viewOf(oldSystemEnv(deps, { orgId: A, userId: P.owner.userId }), tx, s.projectId, { userId: P.owner.userId, mayEdit: true, mayManage: true }, system.id))
    const many = (await read()).system
    expect([numbers(many, 'write').rules, numbers(many, 'write').features, numbers(many, 'check').same]).toEqual([10_000, 100, 9_000])
    const times: number[] = []
    for (let i = 0; i < 5; i++) {
      const from = performance.now()
      await read()
      times.push(performance.now() - from)
    }
    const middle = times.toSorted((a, b) => a - b)[2]!
    console.log(`10,000 rules: ${Math.round(middle)} ms`)
    expect(middle).toBeLessThan(500)
  })
})

describe('a group of repositories', () => {
  test('one repository is in one system; the answer names the other one', async () => {
    const s = await scene('alpha', 'beta')
    const one = await create(s, { name: 'One', repositoryIds: [s.repositories.alpha!, s.repositories.alpha!.toUpperCase()] })
    expect(one.repositories).toHaveLength(1)
    const taken = await post(s, { name: 'Two', repositoryIds: [s.repositories.beta, s.repositories.alpha] })
    expect([...answered(taken), taken.body.error.details.systemId]).toEqual([409, 'conflict', 'repository_taken', one.id])
    const two = await create(s, { name: 'Two' })
    expect(answered(await patch(s, two.id, { repositoryIds: [s.repositories.alpha] }))).toEqual([409, 'conflict', 'repository_taken'])
    // nothing is left for a third
    expect(answered(await post(s, { name: 'Three' }))).toEqual([409, 'conflict', 'no_repository'])
    expect((await get(s)).systems).toHaveLength(2)
    // moved from one to the other
    await change(s, two.id, { repositoryIds: [s.repositories.beta!] })
    expect((await remove(s, two.id)).status).toBe(204)
    expect((await change(s, one.id, { repositoryIds: [s.repositories.beta!] })).repositories.map((r) => r.fullName)).toEqual(['acme/beta'])
    expect((await get(s)).free.map((r) => r.fullName)).toEqual(['acme/alpha'])
  })

  test('a repository that is added later is read and planned, and nothing is sorted twice', async () => {
    const s = await scene('alpha')
    const sortId = await sorted(s, 'alpha', { 'a.cbl': { 'A-1': 'business' } })
    const system = await create(s)
    expect(numbers(system, 'sort').sortIds).toEqual([sortId])
    await connect(s, 'beta')
    expect((await get(s)).free.map((r) => r.fullName)).toEqual(['acme/beta'])
    const now = await change(s, system.id, { repositoryIds: Object.values(s.repositories) }, P.editor)
    expect(says(now)).toMatchObject({ read: 'going' })
    expect(numbers(now, 'read').repositories).toEqual({ all: 2, read: 1, failed: 0 })
    expect(numbers(now, 'sort').sortIds).toHaveLength(2)
    expect(numbers(now, 'sort').pieces).toBe(1)
    // the same again changes nothing
    const again = await change(s, system.id, { repositoryIds: Object.values(s.repositories).toReversed() }, P.editor)
    expect(again).toEqual(now)
    expect(await changes(s)).toEqual(['created', 'changed'])
  })

  test('a repository that is disconnected leaves its system; the system stays without one', async () => {
    const s = await scene('alpha')
    const system = await create(s)
    const res = await app.call(P.owner, 'DELETE', `${org()}/spec-projects/${s.projectId}/repositories/${s.repositories.alpha}`)
    expect(res.status).toBeLessThan(300)
    const now = (await get(s)).system!
    expect([now.id, now.repositories, now.next]).toEqual([system.id, [], null])
    expect(numbers(now, 'read').repositories).toEqual({ all: 0, read: 0, failed: 0 })
  })

  test('taking the group away takes nothing that its steps made', async () => {
    const s = await scene('alpha')
    const sortId = await sorted(s, 'alpha', { 'a.cbl': { 'A-1': 'business' } })
    const system = await create(s)
    const planId = await handbook(s)
    await change(s, system.id, { handbookId: planId })
    expect((await remove(s, system.id)).status).toBe(204)
    expect(answered(await remove(s, system.id)).slice(0, 2)).toEqual([404, 'not_found'])
    expect([await sortOf(sortId), await runOf(numbers(system, 'write').runId!), await planOf(planId)].every(Boolean)).toBe(true)
    expect(await changes(s)).toEqual(['created', 'changed', 'deleted'])
    // and it can be made again, with what is there
    const again = await create(s)
    expect([numbers(again, 'sort').sortIds, numbers(again, 'write').runId]).toEqual([[sortId], numbers(system, 'write').runId])
  })

  test('the comparison is deleted: "Compare" waits for another one', async () => {
    const s = await scene('alpha')
    const system = await create(s)
    const planId = await handbook(s)
    expect((await get(s)).handbooks).toEqual([{ id: planId, name: `Handbook ${SECRET}` }])
    expect(step(await change(s, system.id, { handbookId: planId }), 'compare')).toMatchObject({ state: 'not_begun', reason: null, numbers: { planId } })
    expect((await app.call(P.editor, 'DELETE', `${org()}/spec-projects/${s.projectId}/old-specs/${planId}`)).status).toBe(204)
    expect(step((await get(s)).system, 'compare')).toMatchObject({ state: 'not_begun', reason: 'no_handbook', numbers: { planId: null } })
    await change(s, system.id, { handbookId: null })
  })

  test('empty, wrong and too large input', async () => {
    const s = await scene('alpha')
    const other = await scene('beta')
    const wrong = async (body: unknown) => (await post(s, body)).status
    for (const body of [{}, { name: '' }, { name: '   ' }, { name: 'x'.repeat(OLD_SYSTEM_LIMITS.nameChars + 1) }, { name: 'a\nb' }, { name: 'a\u202eb' }, { name: 5 }, { name: 'a', repositoryIds: [] }, { name: 'a', repositoryIds: ['x'] }, { name: 'a', more: true }, { name: 'a', repositoryIds: Array.from({ length: OLD_SYSTEM_LIMITS.repositories + 1 }, () => crypto.randomUUID()) }]) expect([body, await wrong(body)]).toEqual([body, 400])
    // of another project, or of nobody
    for (const id of [other.repositories.beta!, crypto.randomUUID()]) expect(answered(await post(s, { name: 'a', repositoryIds: [id] })).slice(0, 2)).toEqual([400, 'validation_failed'])
    expect((await get(s)).systems).toEqual([])
    const system = await create(s, { name: 'x'.repeat(OLD_SYSTEM_LIMITS.nameChars) })
    for (const body of [{}, { name: '' }, { repositoryIds: [] }, { handbookId: 'x' }, { handbookId: crypto.randomUUID() }, { handbookId: await handbook(other) }, { auto: { budgetUsd: 0 } }, { auto: { budgetUsd: 0.99 } }, { auto: { budgetUsd: OLD_SYSTEM_LIMITS.autoMaxUsd + 1 } }, { auto: {} }, { auto: { budgetUsd: '5' } }, { auto: { budgetUsd: Number.MAX_VALUE } }]) expect([body, (await patch(s, system.id, body)).status]).toEqual([body, 400])
    expect((await get(s)).system).toEqual(system)
    expect(await changes(s)).toEqual(['created'])
    // no repository at all
    const empty = await scene()
    expect(answered(await post(empty, { name: 'a' }))).toEqual([409, 'conflict', 'no_repository'])
    expect(await get(empty)).toMatchObject({ systems: [], system: null, free: [] })
  })

  test('as many systems as a project may have, also when two people make the last one at the same moment', async () => {
    const s = await scene('alpha', 'beta')
    for (let i = 0; i < OLD_SYSTEM_LIMITS.systems - 1; i++) await w.t.admin`insert into old_systems (id, org_id, project_id, name) values (${Bun.randomUUIDv7()}, ${A}, ${s.projectId}, ${`System ${i}`})`
    const both = await Promise.all([post(s, { name: 'Last', repositoryIds: [s.repositories.alpha] }), post(s, { name: 'One more', repositoryIds: [s.repositories.beta] }, P.second)])
    expect(both.map(answered).toSorted()).toEqual([[201, null, null], [409, 'conflict', 'too_many_systems']])
    expect((await get(s)).systems).toHaveLength(OLD_SYSTEM_LIMITS.systems)
  })

  test('the same request twice makes one system; two people at the same moment make one, and the other is told which', async () => {
    const s = await scene('alpha')
    const key = { 'idempotency-key': crypto.randomUUID() }
    const [a, b] = [await post(s, { name: 'Once' }, P.editor, key), await post(s, { name: 'Once' }, P.editor, key)]
    expect([a.status, b.status, b.body.system.id]).toEqual([201, 201, a.body.system.id])
    expect((await get(s)).systems).toHaveLength(1)

    const t = await scene('beta')
    const both = await Promise.all([post(t, { name: 'Mine' }), post(t, { name: 'Yours', repositoryIds: [t.repositories.beta] }, P.second)])
    expect(both.map((r) => r.status).toSorted()).toEqual([201, 409])
    const made = both.find((r) => r.status === 201)!.body.system
    expect((await get(t)).systems).toEqual([{ id: made.id, name: made.name }])
    // one sorting, one run
    expect(numbers(made, 'sort').sortIds).toHaveLength(1)
    expect(((await w.t.admin`select id from recovery_runs where project_id = ${t.projectId}`) as unknown[]).length).toBe(1)
  })

  test('two systems want the same repository at the same moment: one gets it, the other is told', async () => {
    const s = await scene('alpha', 'beta', 'gamma')
    const one = await create(s, { name: 'One', repositoryIds: [s.repositories.alpha!] })
    const two = await create(s, { name: 'Two', repositoryIds: [s.repositories.beta!] })
    for (let i = 0; i < 5; i++) {
      const both = await Promise.all([patch(s, one.id, { repositoryIds: [s.repositories.alpha, s.repositories.gamma] }), patch(s, two.id, { repositoryIds: [s.repositories.beta, s.repositories.gamma] })])
      expect(both.map((r) => r.status).toSorted()).toEqual([200, 409])
      expect(answered(both.find((r) => r.status === 409)!)).toEqual([409, 'conflict', 'repository_taken'])
      for (const [id, repo] of [[one.id, 'alpha'], [two.id, 'beta']] as const) await change(s, id, { repositoryIds: [s.repositories[repo]!] })
    }
  })

  test('the run that wrote its documents is over: other repositories plan no second one by themselves', async () => {
    const s = await scene('alpha', 'beta')
    const system = await create(s, { repositoryIds: [s.repositories.alpha!] })
    const { runId } = numbers(system, 'write')
    await plannedRun(s, 'alpha', ['src/a'])
    await runEnds(s, runId!, { spentUsd: 1 })
    const now = await change(s, system.id, { repositoryIds: Object.values(s.repositories) })
    expect(numbers(now, 'write').runId).toBe(runId)
    expect(await w.t.admin`select id from recovery_runs where project_id = ${s.projectId}`).toHaveLength(1)
  })

  test('two people change it at the same moment: both changes stand', async () => {
    const s = await scene('alpha', 'beta')
    const system = await create(s, { repositoryIds: [s.repositories.alpha!] })
    const both = await Promise.all([patch(s, system.id, { name: 'New name' }, P.editor), patch(s, system.id, { repositoryIds: Object.values(s.repositories) }, P.second)])
    expect(both.map((r) => r.status)).toEqual([200, 200])
    const now = (await get(s)).system!
    expect([now.name, now.repositories.length]).toEqual(['New name', 2])
  })

  test('#2523: two people change it from the same moment: both repositories are in it, and a name that somebody else gave is not overwritten', async () => {
    const s = await scene('alpha', 'beta', 'gamma')
    const { alpha, beta, gamma } = s.repositories as Record<'alpha' | 'beta' | 'gamma', string>
    const system = await create(s, { name: 'One', repositoryIds: [alpha] })
    const was = { name: 'One', repositoryIds: [alpha] }
    const names = async () => (await get(s)).system!.repositories.map((r) => r.fullName).toSorted()
    await change(s, system.id, { name: 'Ledger', repositoryIds: [alpha, beta], was }, P.editor)
    const late = await patch(s, system.id, { name: 'Accounts', repositoryIds: [alpha, gamma], was }, P.second)
    expect([...answered(late), late.body.error.details.now]).toEqual([409, 'conflict', 'changed_meanwhile', { name: 'Ledger' }])
    expect(await names()).toEqual(['acme/alpha', 'acme/beta'])
    await change(s, system.id, { repositoryIds: [alpha, gamma], was: { repositoryIds: [alpha] } }, P.second)
    expect(await names()).toEqual(['acme/alpha', 'acme/beta', 'acme/gamma'])
    // each takes others out, and together they would leave none
    await change(s, system.id, { repositoryIds: [alpha], was: { repositoryIds: [alpha, beta, gamma] } }, P.editor)
    const none = await patch(s, system.id, { repositoryIds: [beta], was: { repositoryIds: [alpha, beta, gamma] } }, P.second)
    expect([...answered(none), none.body.error.details.now]).toEqual([409, 'conflict', 'changed_meanwhile', { repositoryIds: [alpha] }])
    expect(await names()).toEqual(['acme/alpha'])
    const handbookId = await handbook(s)
    await change(s, system.id, { handbookId, was: { handbookId: null } }, P.editor)
    await change(s, system.id, { handbookId: null, was: { handbookId } }, P.second)
    await change(s, system.id, { handbookId, was: { handbookId: null } }, P.editor)
    await change(s, system.id, { handbookId, was: { handbookId: null } }, P.second)
    // who does not say what they saw goes on as before, and what was seen alone is no change
    expect((await change(s, system.id, { name: 'Accounts', repositoryIds: [gamma] })).repositories.map((r) => r.fullName)).toEqual(['acme/gamma'])
    expect((await patch(s, system.id, { was })).status).toBe(400)
  })
})

describe('who may', () => {
  test('viewers see everything but the costs; editors change it; only who manages the project says what may be spent; others see nothing', async () => {
    const s = await scene('alpha')
    await sorted(s, 'alpha', { 'a.cbl': { 'A-1': 'business', 'A-2': null } })
    const system = await create(s)
    await change(s, system.id, { auto: { budgetUsd: 20 } }, P.admin)
    const full = await get(s, undefined, P.editor)
    expect(full.system).toMatchObject({ spentUsd: 0, auto: { budgetUsd: 20, spentUsd: 0, by: { id: P.admin.userId, name: 'admin' }, error: null } })
    expect(full.system!.next!.money).not.toBeNull()
    const seen = await get(s, undefined, P.viewer)
    expect(seen).toEqual({ ...full, allowed: [], system: { ...full.system!, spentUsd: null, auto: null, next: { ...full.system!.next!, money: null, whole: null } } })

    expect(answered(await post(s, { name: 'Mine' }, P.viewer)).slice(0, 2)).toEqual([403, 'forbidden'])
    expect(answered(await patch(s, system.id, { name: 'Mine' }, P.viewer)).slice(0, 2)).toEqual([403, 'forbidden'])
    expect(answered(await remove(s, system.id, P.viewer)).slice(0, 2)).toEqual([403, 'forbidden'])
    // an editor changes the group, not the money: neither more, nor less, nor beside something that they may
    for (const body of [{ auto: { budgetUsd: 5 } }, { auto: null }, { name: 'New', auto: { budgetUsd: 5 } }]) expect(answered(await patch(s, system.id, body, P.editor)).slice(0, 2)).toEqual([403, 'forbidden'])
    expect((await get(s)).system).toMatchObject({ name: system.name, auto: { budgetUsd: 20 } })
    expect((await patch(s, system.id, { name: 'New' }, P.editor)).status).toBe(200)

    for (const res of [await app.call(P.outsider, 'GET', s.url), await post(s, { name: 'Mine' }, P.outsider), await patch(s, system.id, { name: 'Mine' }, P.outsider), await remove(s, system.id, P.outsider), await app.call(P.outsider, 'GET', `${org(B)}/spec-projects/${s.projectId}/old-system`)]) expect(answered(res).slice(0, 2)).toEqual([404, 'not_found'])
    expect((await app.call(null, 'GET', s.url)).status).toBe(401)
  })

  test("another project's system is not there, neither to read nor to change", async () => {
    const [s, other] = [await scene('alpha'), await scene('beta')]
    const theirs = await create(other)
    for (const res of [await app.call(P.owner, 'GET', `${s.url}?system=${theirs.id}`), await patch(s, theirs.id, { name: 'Mine' }), await remove(s, theirs.id), await app.call(P.owner, 'GET', `${s.url}?system=${crypto.randomUUID()}`)]) expect(answered(res).slice(0, 2)).toEqual([404, 'not_found'])
    expect((await app.call(P.owner, 'GET', `${s.url}?system=x`)).status).toBe(400)
    expect((await get(other, theirs.id.toUpperCase())).system!.id).toBe(theirs.id)
  })
})

describe('"go on by yourself up to $…"', () => {
  /** A system whose code is cut into pieces and whose run is planned, with one rule in a document and a handbook. */
  async function ready(o: { budgetUsd?: number } = {}) {
    const s = await scene('alpha')
    const sortId = await sorted(s, 'alpha', { 'a.cbl': { 'A-1': null, 'A-2': null } })
    const system = await create(s)
    const run = await plannedRun(s, 'alpha', ['src/a', 'src/b'])
    const planId = await handbook(s)
    await change(s, system.id, { handbookId: planId, ...(o.budgetUsd === undefined ? {} : { auto: { budgetUsd: o.budgetUsd } }) }, P.admin)
    return { s, id: system.id, sortId, runId: run.id, planId, now: async () => (await get(s)).system! }
  }

  test('one step after the other, each with what is left, as the person who allowed it, and never above the amount', async () => {
    const { s, sortId, runId, planId, now } = await ready({ budgetUsd: 50 })
    await settle()
    expect(await sortOf(sortId)).toMatchObject({ state: 'running', budgetUsd: 50, startedBy: P.admin.userId })
    expect((await runOf(runId))!.state).toBe('planned')

    await sortAll(sortId)
    await sortIs(sortId, { state: 'done', spentUsd: 10.004 }, 'done')
    await settle()
    // 50 less 10.004 for the sorting, less the 5 that its last area may cost more
    expect(await runOf(runId)).toMatchObject({ state: 'running', budgetUsd: 34.99, startedBy: P.admin.userId })
    // what the sorting did not need is not its own any more
    expect((await sortOf(sortId))!.budgetUsd).toBe(10.01)
    expect((await now()).auto).toMatchObject({ budgetUsd: 50, spentUsd: 10.004, error: null })

    await runEnds(s, runId, { spentUsd: 30, documents: ['one', 'two'] })
    await settle()
    // people create the documents first
    expect((await planOf(planId))!.state).toBe('draft')
    const doc = await feature(s, 'one', [rule('ONE', 1)])
    await created(runId, doc, 'one')
    expect(await settle()).toBe(0)
    await created(runId, await feature(s, 'two', [rule('TWO', 1)]), 'two')
    // what the last one says is written after it was created: the comparison waits a minute for it
    const [job] = (await w.t.admin`select run_at as at from jobs where kind = ${OLD_SYSTEM_GO_ON_JOB} and status = 'queued'`) as Array<{ at: Date }>
    expect(job!.at.getTime() - Date.now()).toBeWithin(AFTER_DOCUMENT_MS - 10_000, AFTER_DOCUMENT_MS + 1_000)
    await settle()
    expect(await planOf(planId)).toMatchObject({ state: 'running', budgetUsd: 9.99, startedBy: P.admin.userId })

    await compared(planId, 9)
    await settle()
    expect((await now()).auto).toMatchObject({ budgetUsd: 50, spentUsd: 49.004, error: null })
    expect(await changes(s)).toEqual(['created', 'changed', 'auto_on', 'auto_started', 'auto_started', 'auto_started'])
    const entries = (await w.t.admin`select actor_id as "by", details ->> 'step' as step, (details ->> 'budget_usd')::float8 as usd from audit_events where action = 'specs.old_system.changed' and details ->> 'project_id' = ${s.projectId} and details ->> 'change' = 'auto_started' order by id`) as Array<{ by: string; step: string; usd: number }>
    expect(entries).toEqual([{ by: P.admin.userId, step: 'sort', usd: 50 }, { by: P.admin.userId, step: 'write', usd: 34.99 }, { by: P.admin.userId, step: 'compare', usd: 9.99 }])

    // a push brings new code: the sorting has no money of its own left, so it pauses, and goes on with what is left
    await w.t.admin`update code_sort_pieces set state = 'waiting', kind = null, settled_by = null where sort_id = ${sortId} and name = 'A-1'`
    await sortIs(sortId, { state: 'paused', pause: 'budget' }, 'paused')
    await settle()
    expect(await sortOf(sortId)).toMatchObject({ state: 'running', budgetUsd: 10.99 })
    await sortIs(sortId, { state: 'paused', pause: 'budget', spentUsd: 10.9 }, 'paused')
    await settle()
    expect((await sortOf(sortId))!.state).toBe('paused')
    expect((await now()).auto).toMatchObject({ spentUsd: 49.9, error: 'budget' })
    // more money, counted from now
    await change(s, (await now()).id, { auto: { budgetUsd: 5 } })
    await settle()
    expect(await sortOf(sortId)).toMatchObject({ state: 'running', budgetUsd: 15.9, startedBy: P.owner.userId })
    expect((await now()).auto).toMatchObject({ budgetUsd: 5, spentUsd: 0, error: null, by: { id: P.owner.userId } })
  })

  test('a small amount writes documents too: the run gets half of it, no area costs more than the other half, and less than 50 cents starts nothing', async () => {
    const { s, id, sortId, runId, now } = await ready({ budgetUsd: 2.5 })
    await sortAll(sortId)
    await sortIs(sortId, { state: 'done', spentUsd: 0.08 }, 'done')
    await settle()
    expect((await now()).auto).toMatchObject({ budgetUsd: 2.5, spentUsd: 0.08, error: null })
    const { budgetUsd, areaMaxUsd, state } = (await runOf(runId))!
    expect({ budgetUsd, areaMaxUsd, state }).toEqual({ budgetUsd: 1.21, areaMaxUsd: 1.21, state: 'running' })
    // it pauses with its half spent, and goes on with half of what is left
    await runIs(runId, { state: 'paused', pause: 'budget', spentUsd: 1.3 })
    await settle()
    expect(await runOf(runId)).toMatchObject({ state: 'running', budgetUsd: 1.86, areaMaxUsd: 0.56 })
    await runIs(runId, { state: 'paused', pause: 'budget', spentUsd: 1.95 })
    await settle()
    expect((await runOf(runId))!.state).toBe('paused')
    expect((await now()).auto).toMatchObject({ spentUsd: 2.03, error: 'budget' })
    // whoever sets a budget by hand sets nothing for one area
    await change(s, id, { auto: null })
    expect((await app.call(P.admin, 'PUT', `${org()}/spec-projects/${s.projectId}/recovery-runs/${runId}/budget`, { budgetUsd: 9 })).status).toBe(200)
    expect(await runOf(runId)).toMatchObject({ budgetUsd: 9, areaMaxUsd: null })
  })

  test('the comparison waits until the text of every created document is accepted, or was declined, taken back or written over', async () => {
    const { s, id, sortId, runId, planId, now } = await ready({ budgetUsd: 50 })
    await sortAll(sortId)
    await sortIs(sortId, { state: 'done', spentUsd: 1 }, 'done')
    await settle()
    await runEnds(s, runId, { spentUsd: 2, documents: ['one', 'two', 'three', 'four'] })
    const docs: string[] = []
    for (const name of ['one', 'two', 'three', 'four']) docs.push(await createdAsSuggested(s, runId, name, [rule(name.toUpperCase(), 1)]))
    await settle()
    expect([(await planOf(planId))!.state, says(await now()).write, (await now()).next]).toEqual(['draft', 'needs_you: texts_to_accept', null])

    await decide(docs[0]!, { decision: 'accept' })
    await decide(docs[1]!, { decision: 'reject' })
    for (const suggestion of await waitingIn(docs[2]!)) expect((await app.call(P.editor, 'POST', `${org()}/suggestions/${suggestion}/withdraw`)).status).toBe(200)
    const [last, over] = await waitingIn(docs[3]!)
    expect((await app.call(P.editor, 'POST', `${org()}/suggestions/${last}/accept`)).status).toBe(200)
    // nobody looks as long as one waits
    expect([await settle(), (await planOf(planId))!.state]).toEqual([0, 'draft'])

    // somebody takes the last one out of the text: it is outdated, which nobody decided
    await applyServerChange(A, docs[3]!, { kind: 'api', actorUserId: P.editor.userId }, ({ doc, adapter, kind }) => adapter.applyMarkdown(doc, FEATURE(rule('FOUR', 1)), kind, 'api'))
    await until(async () => (await waitingIn(docs[3]!)).length === 0)
    expect((await w.t.admin`select status from spec_suggestions where id = ${over}`)[0]).toEqual({ status: 'outdated' })
    // the text of a document is kept a moment after the change
    const [job] = (await w.t.admin`select run_at as at from jobs where kind = ${OLD_SYSTEM_GO_ON_JOB} and status = 'queued'`) as Array<{ at: Date }>
    expect(job!.at.getTime() - Date.now()).toBeWithin(AFTER_DOCUMENT_MS - 10_000, AFTER_DOCUMENT_MS + 1_000)
    await settle()
    expect(await planOf(planId)).toMatchObject({ state: 'running', startedBy: P.admin.userId })

    // without it, a decision has nothing looked at
    await change(s, id, { auto: null })
    const more = await suggestSections(suggestionsEnv(deps), { userId: P.editor.userId, source: 'agent', sourceRef: 'x', sourceDetails: { agentChatId: runId, agentChatMessageId: runId } }, A, docs[0]!, '## Notes\n\nMore.\n', () => {})
    expect(more.ids).toHaveLength(1)
    await w.t.admin`delete from jobs where status = 'queued'`
    await decide(docs[0]!, { decision: 'accept' })
    expect(await w.t.admin`select kind from jobs where kind = ${OLD_SYSTEM_GO_ON_JOB} and status = 'queued'`).toHaveLength(0)
  })

  test('without it, no step starts by itself; switched off again, none does any more', async () => {
    const { s, id, sortId, runId } = await ready()
    await sortAll(sortId)
    await sortIs(sortId, { state: 'done', spentUsd: 1 }, 'done')
    await settle()
    expect((await runOf(runId))!.state).toBe('planned')
    await change(s, id, { auto: { budgetUsd: 30 } })
    await change(s, id, { auto: null })
    await settle()
    expect((await runOf(runId))!.state).toBe('planned')
    expect(await changes(s)).toEqual(['created', 'changed', 'auto_on', 'auto_off'])
    // twice is once
    await change(s, id, { auto: null })
    expect(await changes(s)).toHaveLength(4)
  })

  test('looked at by several workers at the same moment, a step starts once', async () => {
    const { s, sortId } = await ready({ budgetUsd: 50 })
    for (let i = 0; i < 6; i++) await queue.enqueue({ kind: OLD_SYSTEM_GO_ON_JOB, orgId: A, payload: { projectId: s.projectId } })
    expect(await settle()).toBeGreaterThan(6)
    expect((await sortOf(sortId))!.state).toBe('running')
    expect((await changes(s)).filter((c) => c === 'auto_started')).toHaveLength(1)
  })

  test('what nobody announces starts with the next look at all of them, and the page says before that it will', async () => {
    const { s, sortId, runId, planId, now } = await ready({ budgetUsd: 50 })
    const quiet = () => w.t.admin`delete from jobs where status = 'queued'`
    const itself = async () => (await now()).next?.startsItself ?? null
    await quiet()
    // who may not see what the steps cost is told so too
    expect([await itself(), (await get(s, undefined, P.viewer)).system!.next]).toMatchObject([true, { startsItself: true, money: null }])
    expect((await sweepOldSystems(deps)).failed).toBe(0)
    expect([(await sortOf(sortId))!.state, await itself()]).toEqual(['running', null])
    // twice is once
    await sweepOldSystems(deps)
    expect((await changes(s)).filter((c) => c === 'auto_started')).toHaveLength(1)

    await sortAll(sortId)
    await sortIs(sortId, { state: 'done', spentUsd: 1 }, 'done')
    await settle()
    await runEnds(s, runId, { spentUsd: 2, documents: ['one'] })
    const doc = await feature(s, 'one', [rule('ONE', 1)])
    await created(runId, doc, 'one')
    const written = (ago: number) => w.t.admin`update spec_documents set text_changed_at = ${new Date(w.clock.now - ago)} where id = ${doc}`
    // what the document says is on its way: the look that waits for it is the one that counts
    await written(WRITING_MS + 1)
    await sweepOldSystems(deps)
    expect((await planOf(planId))!.state).toBe('draft')
    await quiet()
    // somebody writes in a feature
    await written(WRITING_MS - 1_000)
    await sweepOldSystems(deps)
    expect([(await planOf(planId))!.state, await itself()]).toEqual(['draft', true])
    await written(WRITING_MS + 1)
    await sweepOldSystems(deps)
    expect(await planOf(planId)).toMatchObject({ state: 'running', startedBy: P.admin.userId })
  })

  test('the look at all of them starts nothing that a person stopped, that nobody allowed, or that could not go on; and one that fails does not keep the others from it', async () => {
    const stopped = await ready({ budgetUsd: 50 })
    await settle()
    expect((await app.call(P.editor, 'POST', `${org()}/spec-projects/${stopped.s.projectId}/code-sorts/${stopped.sortId}/stop`)).status).toBe(200)
    const [off, broken, archived, fine] = [await ready(), await ready({ budgetUsd: 50 }), await ready({ budgetUsd: 50 }), await ready({ budgetUsd: 50 })]
    await w.t.admin`delete from jobs where status = 'queued'`
    expect([(await stopped.now()).next, (await off.now()).next]).toMatchObject([{ step: 'sort', startsItself: false }, { step: 'sort', startsItself: false }])
    await w.t.admin`update spec_projects set archived_at = now() where id = ${archived.s.projectId}`
    const db: AppDeps['db'] = {
      ...deps.db,
      system: (task, fn, opts) => deps.db.system(task, fn, opts),
      async withOrg(orgId, fn, opts) {
        if (opts?.name !== 'specs.old_system.go_on_read') return deps.db.withOrg(orgId, fn, opts)
        const row = await deps.db.withOrg(orgId, fn, opts)
        if ((row as { id?: string } | null)?.id === broken.id) throw new Error('the database went away')
        return row
      },
    }
    // in pages of two, so that none falls between them
    const { systems, failed } = await sweepOldSystems({ ...deps, db }, 2)
    expect(failed).toBe(1)
    expect(systems).toBeGreaterThanOrEqual(3)
    expect(await Promise.all([stopped, off, broken, archived, fine].map(async (x) => (await sortOf(x.sortId))!.state))).toEqual(['stopped', 'draft', 'draft', 'draft', 'running'])
    // an archived project that is restored goes on
    expect((await w.t.admin`select auto_error as error from old_systems where id = ${archived.id}`)[0]).toEqual({ error: null })
    // it could not go on: somebody has to look at it, and the page says so in place of a promise
    await w.t.admin`update old_systems set auto_error = 'agent_unavailable' where id = ${broken.id}`
    await sweepOldSystems(deps)
    expect([(await sortOf(broken.sortId))!.state, (await broken.now()).next!.startsItself]).toEqual(['draft', false])
  })

  test('what a person stopped or paused stays so', async () => {
    const { s, sortId, runId, now } = await ready({ budgetUsd: 50 })
    await settle()
    expect((await app.call(P.editor, 'POST', `${org()}/spec-projects/${s.projectId}/code-sorts/${sortId}/stop`)).status).toBe(200)
    await settle()
    expect((await sortOf(sortId))!.state).toBe('stopped')
    expect(nextOf(await now())).toBe('sort start')
    await sortAll(sortId)
    await sortIs(sortId, { state: 'done' }, 'done')
    await settle()
    expect((await runOf(runId))!.state).toBe('running')
    expect((await app.call(P.editor, 'POST', `${org()}/spec-projects/${s.projectId}/recovery-runs/${runId}/pause`)).status).toBe(200)
    await settle()
    expect(await runOf(runId)).toMatchObject({ state: 'paused', pause: 'person' })
    expect((await now()).auto!.error).toBeNull()
  })

  test('three failures one after another wait for a person; a run that used up its own budget goes on with what is left', async () => {
    const { s, sortId, runId } = await ready({ budgetUsd: 50 })
    await settle()
    await sortIs(sortId, { state: 'paused', pause: 'failures' }, 'paused')
    await settle()
    expect((await sortOf(sortId))!.state).toBe('paused')
    await sortAll(sortId)
    await sortIs(sortId, { state: 'done', spentUsd: 2 }, 'done')
    // somebody had said less for the run
    expect((await app.call(P.admin, 'PUT', `${org()}/spec-projects/${s.projectId}/recovery-runs/${runId}/budget`, { budgetUsd: 7 })).status).toBeLessThan(300)
    await settle()
    expect(await runOf(runId)).toMatchObject({ state: 'running', budgetUsd: 43 })
    // what it cost until now is part of its budget: 6, and 50 less 2, less 6, less the 5 of its last area
    await inOrg(async (tx) => writeRun(tx, { ...(await readRun(tx, runId))!, state: 'paused', pause: 'budget', budgetUsd: 6, spentUsd: 6 }, new Date(w.clock.now)))
    await queue.enqueue({ kind: OLD_SYSTEM_GO_ON_JOB, orgId: A, payload: { projectId: s.projectId } })
    await settle()
    expect(await runOf(runId)).toMatchObject({ state: 'running', budgetUsd: 43 })
    await inOrg(async (tx) => writeRun(tx, { ...(await readRun(tx, runId))!, state: 'paused', pause: 'budget', spentUsd: 43.5 }, new Date(w.clock.now)))
    await queue.enqueue({ kind: OLD_SYSTEM_GO_ON_JOB, orgId: A, payload: { projectId: s.projectId } })
    await settle()
    // 50 less 2, less 43.50 are 4.50: half of it for the run, half for its last area, which may not cost the usual 5 now
    expect(await runOf(runId)).toMatchObject({ state: 'running', budgetUsd: 45.75, areaMaxUsd: 2.25 })
    await inOrg(async (tx) => writeRun(tx, { ...(await readRun(tx, runId))!, state: 'paused', pause: 'budget', spentUsd: 47.51 }, new Date(w.clock.now)))
    await queue.enqueue({ kind: OLD_SYSTEM_GO_ON_JOB, orgId: A, payload: { projectId: s.projectId } })
    await settle()
    // 49 cents are left: less than the least a step starts with
    expect((await runOf(runId))!.state).toBe('paused')
    expect((await get(s)).system!.auto).toMatchObject({ spentUsd: 49.51, error: 'budget' })
  })

  test('QAL-1: another run that a person plans by hand waits for a person who starts it, and never costs more than they said', async () => {
    const { s, sortId, runId, planId, now } = await ready({ budgetUsd: 50 })
    await sortAll(sortId)
    await sortIs(sortId, { state: 'done', spentUsd: 1 }, 'done')
    await settle()
    // the first one is the system's own: it began by itself
    expect((await runOf(runId))!.state).toBe('running')
    await runEnds(s, runId, { spentUsd: 2, documents: ['one'] })
    await created(runId, await feature(s, 'one', [rule('ONE', 1)]), 'one')

    // somebody has the same files read again, before the comparison began
    const url = `${org()}/spec-projects/${s.projectId}/recovery-runs`
    const another = async (body: object) => {
      const res = await app.call(P.admin, 'POST', url, { repositoryIds: [s.repositories.alpha], withCovered: true, ...body })
      expect([res.status, res.body?.error ?? null]).toEqual([201, null])
      return res.body.id as string
    }
    const looked = async () => (await settle(), await sweepOldSystems(deps))
    const second = await another({ budgetUsd: 1.5 })
    await looked()
    expect((await runOf(second))!.state).toBe('planning')
    await plannedRun(s, 'alpha', ['src/a', 'src/b'])
    await runIs(second, {})
    await looked()
    // with one tree of the product it was read as this person before, and still waits for whoever starts the writing
    expect(await runOf(second)).toMatchObject({ state: 'planned', budgetUsd: 1.5, areaMaxUsd: null })
    expect(await now()).toMatchObject({ next: { step: 'write', action: 'start', id: second, startsItself: false }, auto: { error: null } })
    // nothing after it begins either: the comparison would read rules that are written again
    expect((await planOf(planId))!.state).toBe('draft')

    expect((await app.call(P.editor, 'POST', `${url}/${second}/start`)).status).toBe(200)
    await runIs(second, { state: 'paused', pause: 'budget', spentUsd: 1.6 })
    await looked()
    expect(await runOf(second)).toMatchObject({ state: 'paused', pause: 'budget', budgetUsd: 1.5, startedBy: P.editor.userId })
    expect(await now()).toMatchObject({ next: { step: 'write', action: 'continue', id: second, startsItself: false }, auto: { error: null } })

    // it is over: the steps go on with what all of it left
    await runEnds(s, second, { spentUsd: 1.6 })
    await looked()
    expect(await planOf(planId)).toMatchObject({ state: 'running', budgetUsd: 45.4 })
    await compared(planId, 1)

    // one that is discarded leaves nothing behind, and without an amount one waits all the same
    const third = await another({})
    await plannedRun(s, 'alpha', ['src/a'])
    await runIs(third, {})
    await looked()
    expect(await runOf(third)).toMatchObject({ state: 'planned', budgetUsd: null })
  })

  test('QAL-1: a run whose files could not be put into areas is no earlier one: the next that is planned for it starts by itself', async () => {
    const { s, sortId, runId, now } = await ready({ budgetUsd: 50 })
    await inOrg(async (tx) => writeRun(tx, { ...(await readRun(tx, runId))!, state: 'failed', error: 'internal', endedAt: new Date(w.clock.now) }, new Date(w.clock.now)))
    await sortAll(sortId)
    await sortIs(sortId, { state: 'done', spentUsd: 1 }, 'done')
    await settle()
    expect(await now()).toMatchObject({ next: { step: 'write', action: 'plan', startsItself: false } })
    expect((await app.call(P.editor, 'POST', `${org()}/spec-projects/${s.projectId}/recovery-runs`, { repositoryIds: [s.repositories.alpha] })).status).toBe(201)
    const again = await plannedRun(s, 'alpha', ['src/a'])
    await runIs(again.id, {})
    await settle()
    expect(await runOf(again.id)).toMatchObject({ state: 'running', budgetUsd: 44 })

    // one that somebody discarded is: they plan the next one to look at it
    await inOrg(async (tx) => {
      const at = new Date(w.clock.now)
      await endRun(w.t.db, tx, sctx, by(P.editor), (await readRun(tx, again.id))!, 'stopped', at)
    })
    expect((await app.call(P.editor, 'POST', `${org()}/spec-projects/${s.projectId}/recovery-runs`, { repositoryIds: [s.repositories.alpha] })).status).toBe(201)
    const last = await plannedRun(s, 'alpha', ['src/a'])
    await runIs(last.id, {})
    await settle()
    expect((await runOf(last.id))!.state).toBe('planned')
  })

  test('who allowed it may not any more: nothing starts, and the page says why', async () => {
    const { s, id, sortId, now } = await ready({ budgetUsd: 50 })
    await inOrg((tx) => putMember(tx, sctx, by(P.owner), s.projectId, P.admin.userId, 'editor'))
    await settle()
    expect((await sortOf(sortId))!.state).toBe('draft')
    expect((await now()).auto!.error).toBe('not_allowed')
    // somebody else allows it
    await change(s, id, { auto: { budgetUsd: 40 } })
    await settle()
    expect(await sortOf(sortId)).toMatchObject({ state: 'running', budgetUsd: 40, startedBy: P.owner.userId })
    expect((await now()).auto!.error).toBeNull()
  })

  test('somebody else allows it while it is looked at: nothing starts as the person of before', async () => {
    const { s, id, sortId } = await ready({ budgetUsd: 50 })
    let read = 0
    const db: AppDeps['db'] = {
      ...deps.db,
      async withOrg(orgId, fn, opts) {
        const answer = await deps.db.withOrg(orgId, fn, opts)
        if (opts?.name === 'specs.old_system.go_on_read' && ++read === 1) await change(s, id, { auto: { budgetUsd: 10 } }, P.owner)
        return answer
      },
    }
    await goOn({ ...deps, db }, A, id)
    expect([read, (await sortOf(sortId))!.state]).toEqual([1, 'draft'])
    await settle()
    expect(await sortOf(sortId)).toMatchObject({ state: 'running', budgetUsd: 10, startedBy: P.owner.userId })
  })

  test('one at a time: while a person has the comparison at work the sorting waits, and one that used up its budget goes on with more', async () => {
    const { s, sortId, runId, planId } = await ready({ budgetUsd: 50 })
    const plan = (more: object) => inOrg(async (tx) => writePlan(tx, { ...(await readPlan(tx, planId))!, startedAt: new Date(w.clock.now), ...more }, new Date(w.clock.now)))
    const looked = async () => {
      await queue.enqueue({ kind: OLD_SYSTEM_GO_ON_JOB, orgId: A, payload: { projectId: s.projectId } })
      await settle()
    }
    await w.t.admin`delete from jobs where status = 'queued'`
    await plan({ state: 'running', budgetUsd: 5 })
    await looked()
    expect((await sortOf(sortId))!.state).toBe('draft')
    await plan({ state: 'paused', pause: 'budget', budgetUsd: 3, spentUsd: 3 })
    await looked()
    expect(await sortOf(sortId)).toMatchObject({ state: 'running', budgetUsd: 47 })

    await sortAll(sortId)
    await sortIs(sortId, { state: 'done', spentUsd: 1 }, 'done')
    await settle()
    await runEnds(s, runId, { spentUsd: 2, documents: ['one'] })
    await created(runId, await feature(s, 'one', [rule('ONE', 1)]), 'one')
    await settle()
    // it cost 3, and 50 less 3, less 1, less 2 are left
    expect(await planOf(planId)).toMatchObject({ state: 'running', budgetUsd: 47 })
  })

  test('no agent: nothing starts and nothing is lost, and it goes on once there is one', async () => {
    const { s, id, sortId, now } = await ready({ budgetUsd: 50 })
    await setDefaultAiConnection(app, P.owner, A, null)
    try {
      await settle()
      expect((await sortOf(sortId))!.state).toBe('draft')
      expect((await now()).auto!.error).toBe('agent_unavailable')
      expect(await changes(s)).toEqual(['created', 'changed', 'auto_on'])
    } finally {
      await setDefaultAiConnection(app, P.owner, A, connection.slug)
    }
    await change(s, id, { name: 'Something new' }, P.editor)
    await settle()
    expect((await sortOf(sortId))!.state).toBe('running')
    expect((await now()).auto!.error).toBeNull()
  })

  test('what repositories cost before they came is no part of it, and a sorting that is deleted does not give it back', async () => {
    const { s, id, sortId, now } = await ready({ budgetUsd: 50 })
    await settle()
    await sortAll(sortId)
    await sortIs(sortId, { state: 'done', spentUsd: 4 }, 'done')
    await settle()
    expect((await now()).auto!.spentUsd).toBe(4)
    await connect(s, 'beta')
    const old = await sorted(s, 'beta', { 'b.cbl': { 'B-1': 'business' } })
    await sortIs(old, { state: 'done', spentUsd: 30 }, 'done')
    // what was spent since somebody looked last counts, too
    await sortIs(sortId, { spentUsd: 4.5 }, 'done')
    expect((await change(s, id, { repositoryIds: Object.values(s.repositories) }, P.editor)).auto!.spentUsd).toBe(4.5)
    await sortIs(old, { spentUsd: 30.5 }, 'done')
    await settle()
    expect((await now()).auto!.spentUsd).toBe(5)
    expect((await app.call(P.editor, 'DELETE', `${org()}/spec-projects/${s.projectId}/code-sorts/${old}`)).status).toBe(204)
    await settle()
    expect((await now()).auto!.spentUsd).toBe(5)
    await sortIs(sortId, { spentUsd: 6 }, 'done')
    await settle()
    expect((await now()).auto!.spentUsd).toBe(6.5)
  })

  test('two systems that go on by themselves share the one recovery run a project has', async () => {
    const s = await scene('alpha', 'beta')
    for (const repo of ['alpha', 'beta']) await sorted(s, repo, { [`${repo}.cbl`]: { 'A-1': 'business' } })
    const one = await create(s, { name: 'One', repositoryIds: [s.repositories.alpha!] })
    const two = await create(s, { name: 'Two' })
    const run = await plannedRun(s, 'alpha', ['src/a'])
    for (const id of [one.id, two.id]) await change(s, id, { auto: { budgetUsd: 20 } })
    await settle()
    expect((await runOf(run.id))!.state).toBe('running')
    const state = async () => (await get(s, two.id)).system!
    expect([(await state()).auto!.error, numbers(await state(), 'write').runId]).toEqual([null, null])
    // once the first is over, the second's is planned
    await runEnds(s, run.id, { spentUsd: 3 })
    await settle()
    const runId = numbers(await state(), 'write').runId!
    expect(await runOf(runId)).toMatchObject({ state: 'planning', repositoryIds: [s.repositories.beta] })
    expect((await state()).auto!.spentUsd).toBe(0)
  })
})
