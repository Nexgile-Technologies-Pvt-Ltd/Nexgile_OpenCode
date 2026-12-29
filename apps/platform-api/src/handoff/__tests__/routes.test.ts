/**
 * HND-02 step 4 without a database: the routes' contract (202, idempotency, body size, rules, permissions, audit), the
 * request body, a run as the API answers it, and the run's helpers (masked text, actor, metric label, audit details).
 */
import { describe, expect, test } from 'bun:test'
import { CloudRun, CreateCloudRunBody, CreateStoryRunsBody, HANDOFF_ROUTES, ROUTES } from '@nexgile/platform-client'
import type { AppDeps } from '../../http/deps.ts'
import { changeRefusal } from '../changes.ts'
import { CLOUD_RUN_CHANGES, CLOUD_RUN_CREATES, CLOUD_RUN_LIVE_READS, CLOUD_RUN_READS, CLOUD_RUN_STOPS, handoffHandlers } from '../handlers.ts'
import { actingForOf, metricErrorCode, runAuditDetails, runTarget, runText } from '../service.ts'
import { isFinal, itemKeyOf, runActor, runJson, type RunRow, type RunView, type StepRow } from '../store.ts'

const ID = '01a23af9-c841-7000-929c-3bdd113e12d2'
const run = (o: Partial<RunRow> = {}): RunRow => ({
  id: ID,
  orgId: '01a23af9-ad76-7000-8000-e242498898a6',
  projectId: '01a23af9-ae4c-7000-ac03-f3f9edd7e465',
  workItemId: '01a23af9-c7fb-7000-94bd-06107623b443',
  projectKey: 'DM',
  itemNumber: 12,
  moreItems: [],
  storyId: null,
  storyTitle: null,
  waitsFor: [],
  heldBy: null,
  releasedAt: null,
  taskTitle: null,
  enabledSourceSlugs: null,
  workspaceId: '01a23af9-aeaa-7000-a289-9eae2bdb9303',
  workspaceName: 'Dana',
  repositoryId: '01a23af9-ae3f-7001-baf9-bdcfd406a3b6',
  repository: 'acme/app',
  repositoryDefaultBranch: 'main',
  isRepositoryPublic: false,
  videos: { days: 90, pictureInPullRequest: true },
  baseBranch: null,
  requestedBy: '01a23af9-add8-7000-879c-d763a55f406f',
  requestedByName: 'Dana',
  source: 'person',
  automationRunId: null,
  startedByLabel: null,
  budgetUsd: 5,
  mode: 'code',
  openPullRequest: true,
  forcedWaits: [],
  status: 'running',
  statusSync: 'on',
  threadState: 'working',
  threadId: 'thread-1',
  runnerProjectId: 'project-1',
  branch: 'nexgile/thread-runner/dm-12',
  prUrl: null,
  spentUsd: 0.12345,
  lastEventAt: new Date('2026-12-03T10:00:00Z'),
  syncKey: 'working||||',
  errorCode: null,
  errorMessage: null,
  createdAt: new Date('2026-12-03T09:59:00Z'),
  startedAt: new Date('2026-12-03T09:59:30Z'),
  finishedAt: null,
  updatedAt: new Date('2026-12-03T10:00:00Z'),
  itemStatus: 'in_progress',
  round: 1,
  model: 'recommended',
  models: null,
  steps: [],
  tries: [],
  changes: [],
  stepsAt: null,
  ...o,
})
const NOW = Date.parse('2026-12-03T10:05:00Z')
const view = (o: Partial<RunView> = {}): RunView => ({ mayOpen: true, seesCosts: true, hasNoPrice: false, steps: true, mayAsk: false, mayTryNow: false, now: NOW, ...o })

describe('the routes', () => {
  test('the session routes of the organisation, in ROUTES; both ways to create answer 202, take Idempotency-Key and a small body', () => {
    const ids = Object.keys(HANDOFF_ROUTES)
    expect(ids).toEqual(['specs.cloudRuns.options', 'specs.cloudRuns.create', 'specs.cloudRuns.list', 'specs.cloudRuns.storyOptions', 'specs.cloudRuns.createForStories', 'specs.cloudRuns.get', 'specs.cloudRuns.askForChange', 'specs.cloudRuns.stop', 'specs.cloudRuns.tryNow', 'specs.cloudRuns.film', 'specs.cloudRuns.filmVideo', 'specs.cloudRuns.filmPicture', 'specs.cloudRuns.publicPicture', 'specs.cloudRuns.find'])
    for (const id of ids) expect((ROUTES as Record<string, unknown>)[id]).toBe((HANDOFF_ROUTES as Record<string, unknown>)[id])
    // a Git host fetches the picture of a pull request without a sign-in; a link that names only the run is looked up in the person's organisations
    const others: Record<string, [string, string]> = { 'specs.cloudRuns.publicPicture': ['public', 'org'], 'specs.cloudRuns.find': ['session', 'user'] }
    for (const r of Object.values(HANDOFF_ROUTES)) expect<string[]>([r.id, r.auth, r.scope]).toEqual([r.id, ...(others[r.id] ?? ['session', 'org'])])
    const create = HANDOFF_ROUTES['specs.cloudRuns.create']
    expect([create.method, create.path, create.status, create.idempotency, create.maxBodyBytes]).toEqual(['POST', '/api/v1/orgs/:orgId/work-items/:key/cloud-runs', 202, 'supported', 4096])
    const stories = HANDOFF_ROUTES['specs.cloudRuns.createForStories']
    expect([stories.method, stories.path, stories.status, stories.idempotency, stories.maxBodyBytes]).toEqual(['POST', '/api/v1/orgs/:orgId/specs/:specId/cloud-runs', 202, 'supported', 8192])
    const change = HANDOFF_ROUTES['specs.cloudRuns.askForChange']
    expect([change.method, change.path, change.status, change.idempotency, change.maxBodyBytes]).toEqual(['POST', '/api/v1/orgs/:orgId/cloud-runs/:runId/changes', 202, 'supported', 32768])
    const again = HANDOFF_ROUTES['specs.cloudRuns.tryNow']
    expect([again.method, again.path]).toEqual(['POST', '/api/v1/orgs/:orgId/cloud-runs/:runId/try-now'])
    expect(HANDOFF_ROUTES['specs.cloudRuns.stop'].path).toBe('/api/v1/orgs/:orgId/cloud-runs/:runId/stop')
  })

  test('permissions, rules and audit: write on the item to create, view to read and stop (who may stop is checked in the handler); the module writes its own audit rows', () => {
    const h = handoffHandlers({} as AppDeps)
    expect(CLOUD_RUN_CREATES).toEqual({ key: 'user', limit: 20, windowSeconds: 3600 })
    expect(CLOUD_RUN_STOPS).toEqual({ key: 'user', limit: 60, windowSeconds: 60 })
    expect(CLOUD_RUN_READS).toEqual({ key: 'user', limit: 120, windowSeconds: 60 })
    for (const id of ['specs.cloudRuns.create', 'specs.cloudRuns.createForStories'] as const) {
      expect(h[id].authz).toMatchObject({ action: 'specs.workItem.write', orgFrom: 'params.orgId' })
      expect(h[id].rateLimit).toBe(CLOUD_RUN_CREATES)
    }
    for (const id of ['specs.cloudRuns.options', 'specs.cloudRuns.storyOptions', 'specs.cloudRuns.list', 'specs.cloudRuns.get'] as const) {
      expect(h[id].authz).toMatchObject({ action: 'specs.project.view' })
      expect([id, h[id].audit]).toEqual([id, null])
    }
    for (const id of ['specs.cloudRuns.options', 'specs.cloudRuns.storyOptions'] as const) expect(h[id].rateLimit).toBe(CLOUD_RUN_READS)
    // a page that shows a run at work reads it every two seconds: two tabs stay below half of what one person may
    for (const id of ['specs.cloudRuns.list', 'specs.cloudRuns.get'] as const) expect(h[id].rateLimit).toBe(CLOUD_RUN_LIVE_READS)
    expect(CLOUD_RUN_LIVE_READS).toEqual({ key: 'user', limit: 240, windowSeconds: 60 })
    expect(h['specs.cloudRuns.askForChange'].authz).toMatchObject({ action: 'specs.workItem.write', orgFrom: 'params.orgId' })
    expect(h['specs.cloudRuns.askForChange'].rateLimit).toBe(CLOUD_RUN_CHANGES)
    expect(h['specs.cloudRuns.tryNow'].authz).toMatchObject({ action: 'specs.workItem.write', orgFrom: 'params.orgId', transaction: 'authz-only' })
    expect(h['specs.cloudRuns.tryNow'].rateLimit).toBe(CLOUD_RUN_STOPS)
    expect(h['specs.cloudRuns.stop'].authz).toMatchObject({ action: 'specs.project.view', transaction: 'authz-only' })
    expect(h['specs.cloudRuns.stop'].rateLimit).toBe(CLOUD_RUN_STOPS)
    for (const id of ['specs.cloudRuns.create', 'specs.cloudRuns.createForStories', 'specs.cloudRuns.askForChange', 'specs.cloudRuns.stop'] as const) expect(h[id].audit).toEqual({ none: expect.stringContaining('work_item.cloud_run_') })
  })
})

describe('the request body', () => {
  const ok = { workspaceId: ID, repositoryId: ID }
  test('workspace and repository ids; budget, mode, branch and switches optional; nothing else', () => {
    expect(CreateCloudRunBody.safeParse(ok).success).toBe(true)
    expect(CreateCloudRunBody.safeParse({ ...ok, baseBranch: 'release/1.2', budgetUsd: 12.5, mode: 'chat', openPullRequest: false, takeOver: true, force: true }).success).toBe(true)
    for (const bad of [{}, { workspaceId: ID }, { ...ok, workspaceId: 'x' }, { ...ok, mode: 'agent' }, { ...ok, budgetUsd: '5' }, { ...ok, budgetUsd: Number.POSITIVE_INFINITY }, { ...ok, extra: 1 }, { ...ok, takeOver: 'yes' }]) {
      expect([bad, CreateCloudRunBody.safeParse(bad).success]).toEqual([bad, false])
    }
  })

  test('a base branch git accepts', () => {
    for (const b of ['main', 'release/1.2', 'feat/a_b-c.d', 'release/5-商城', 'größe', 'fix/#12+cents']) expect([b, CreateCloudRunBody.safeParse({ ...ok, baseBranch: b }).success]).toEqual([b, true])
    for (const b of ['', '-x', '.x', '/x', 'a..b', 'a//b', 'a.lock', 'a/', 'a b', 'a~b', 'a\tb', '发布/.x', '@', 'a@{1}', 'x'.repeat(256)]) expect([b, CreateCloudRunBody.safeParse({ ...ok, baseBranch: b }).success]).toEqual([b, false])
  })
})

describe('the request for stories', () => {
  test('one to 20 stories, a workspace and a repository; no way to skip what they wait for', () => {
    const ok = { stories: ['1', 'REQ-CHK-003'], workspaceId: ID, repositoryId: ID }
    expect(CreateStoryRunsBody.safeParse(ok).success).toBe(true)
    expect(CreateStoryRunsBody.safeParse({ ...ok, baseBranch: 'main', budgetUsd: 2, takeOver: true }).success).toBe(true)
    for (const bad of [{ ...ok, stories: [] }, { ...ok, stories: [''] }, { ...ok, stories: Array.from({ length: 21 }, (_, i) => `${i}`) }, { ...ok, force: true }, { stories: ['1'] }]) expect(CreateStoryRunsBody.safeParse(bad).success).toBe(false)
  })
})

describe('a run', () => {
  test('as the API answers it: the schema holds, the key is the item key, dates are ISO', () => {
    const json = runJson(run(), view())
    expect(CloudRun.parse(json)).toEqual(json)
    expect(json).toMatchObject({ id: ID, itemKey: 'DM-12', status: 'running', startedAt: '2026-12-03T09:59:30.000Z', finishedAt: null })
  })

  test("a story's run names the story, all its tasks and what it waits for", () => {
    const json = runJson(run({ status: 'queued', storyId: '2', storyTitle: 'The money goes back', moreItems: [{ id: ID, key: 'DM-14' }], waitsFor: ['DM-3'] }), view())
    expect(CloudRun.parse(json)).toEqual(json)
    expect(json).toMatchObject({ itemKey: 'DM-12', itemKeys: ['DM-12', 'DM-14'], story: { id: '2', title: 'The money goes back' }, waitsFor: ['DM-3'] })
    expect(runJson(run(), view())).toMatchObject({ story: null, itemKeys: ['DM-12'], waitsFor: [] })
  })

  test('a deleted requester has no name; a final run is final', () => {
    expect(runJson(run({ requestedBy: null, requestedByName: 'Dana' }), view()).requestedByName).toBeNull()
    expect(['queued', 'starting', 'running', 'needs_you'].map((s) => isFinal(s as RunRow['status']))).toEqual([false, false, false, false])
    expect(['finished', 'failed', 'stopped', 'refused'].map((s) => isFinal(s as RunRow['status']))).toEqual([true, true, true, true])
  })

  test('thread text is masked and cut to 2,000 characters; blank text is none', () => {
    const fakeKey = ['AKIA', 'Z', 'Q7', 'X'.repeat(13)].join('')
    const kept = runText(`used ${fakeKey} then ${'x'.repeat(3000)}`)!
    expect(kept).not.toContain(fakeKey)
    expect(kept.length).toBeLessThanOrEqual(2000)
    expect(runText('   ')).toBeNull()
    expect(runText(null)).toBeNull()
  })

  test('the runner call acts for the person who asked (an automation for itself); the item changes as the run acting for the person', () => {
    expect(actingForOf(run())).toEqual({ userId: run().requestedBy! })
    expect(actingForOf(run({ source: 'automation', automationRunId: 'auto-1' }))).toEqual({ automation: 'auto-1' })
    expect(() => actingForOf(run({ requestedBy: null }))).toThrow()
    expect(runActor(run())).toEqual({ userId: run().requestedBy!, source: 'agent', sourceRef: `cloud-run:${ID}` })
    expect(runActor(run({ requestedBy: null }))).toBeNull()
  })

  test('the metric label of a code is bounded: a code the run shows, none, or other', () => {
    expect(metricErrorCode(null)).toBe('none')
    expect(metricErrorCode('runner_unavailable')).toBe('runner_unavailable')
    expect(metricErrorCode('quota_exceeded')).toBe('quota_exceeded')
    expect(metricErrorCode('something_new')).toBe('other')
    expect(metricErrorCode('constructor')).toBe('other')
  })

  test('audit details: ids, the key, status, codes and amounts (rounded), nothing else', () => {
    expect(runAuditDetails(run())).toEqual({ runId: ID, item: 'DM-12', status: 'running', source: 'person', spentUsd: 0.1235 })
    expect(runAuditDetails(run({ status: 'failed', errorCode: 'thread_failed', errorMessage: 'secret text', spentUsd: null }), { durationMs: 5 })).toEqual({ runId: ID, item: 'DM-12', status: 'failed', source: 'person', errorCode: 'thread_failed', durationMs: 5 })
  })

  test("a cloud task's run (startCloudTask, no item): no key, its title, no audit target or item key", () => {
    const task = run({ workItemId: null, itemNumber: null, taskTitle: 'Update the changelog', source: 'automation', automationRunId: '01a23af9-c841-7000-929c-3bdd113e12d9', enabledSourceSlugs: ['github'] })
    expect(itemKeyOf(task)).toBeNull()
    const json = runJson(task, view())
    expect(CloudRun.parse(json)).toEqual(json)
    expect(json).toMatchObject({ workItemId: null, itemKey: null, taskTitle: 'Update the changelog' })
    expect(json).not.toHaveProperty('enabledSourceSlugs')
    expect(runAuditDetails(task)).toEqual({ runId: ID, status: 'running', source: 'automation', spentUsd: 0.1235 })
    expect(runTarget(task)).toEqual({})
    expect(runTarget(run())).toEqual({ target: { type: 'work_item', id: run().workItemId! } })
    expect(runJson(run(), view()).taskTitle).toBeNull()
  })
})

describe('the steps of a run, as the API answers them', () => {
  const step = (o: Partial<StepRow> = {}): StepRow => ({ round: 1, step: 'build', state: 'running', reason: null, startedAt: '2026-12-03T10:00:00.123+00:00', endedAt: null, activeSince: '2026-12-03T10:01:00+00:00', seconds: 60, summary: null, numbers: { files: 2 }, costUsd: 0.5, models: [], posted: false, left: null, toldKey: null, ...o })
  const only = (o: Partial<RunRow>, v: Partial<RunView> = {}) => runJson(run({ steps: [step()], ...o }), view(v)).steps[0]!

  test('the schema holds; times are ISO in UTC; costs only for who may see them; nothing while the steps are off', () => {
    const json = runJson(run({ steps: [step(), step({ step: 'tests', state: 'waits', startedAt: null, activeSince: null, seconds: 0 })], round: 2, changes: [{ round: 2, text: 'Blue', askedBy: ID, askedByName: 'Dana', at: '2026-12-03T10:03:00+00:00' }] }), view())
    expect(CloudRun.parse(json)).toEqual(json)
    expect(json.steps[0]).toMatchObject({ startedAt: '2026-12-03T10:00:00.123Z', costUsd: 0.5 })
    expect(json.changes).toEqual([{ round: 2, text: 'Blue', askedBy: ID, askedByName: 'Dana', at: '2026-12-03T10:03:00.000Z' }])
    const hidden = runJson(run({ steps: [step()] }), view({ seesCosts: false }))
    expect([hidden.spentUsd, hidden.steps[0]!.costUsd, hidden.seesCosts]).toEqual([null, null, false])
    const off = runJson(run({ steps: [step()], changes: json.changes }), view({ steps: false, mayAsk: true }))
    expect([off.steps, off.changes, off.mayAskForChange]).toEqual([[], [], false])
  })

  test('at work in a run that works; a run that was stopped or failed, and a round that is over, have none at work', () => {
    const finishedAt = new Date('2026-12-03T10:02:00Z')
    expect(only({ status: 'running' })).toMatchObject({ state: 'running', activeSince: '2026-12-03T10:01:00.000Z', seconds: 60 })
    for (const status of ['stopped', 'failed', 'refused'] as const) expect(only({ status, finishedAt })).toMatchObject({ state: 'stopped', activeSince: null, seconds: 120, endedAt: '2026-12-03T10:02:00.000Z' })
    expect(only({ status: 'running', round: 2 })).toMatchObject({ state: 'stopped', activeSince: null })
  })

  test('a run that finished gives its workspace a minute and a half to say how the step ended', () => {
    const finishedAt = new Date(NOW - 89_000)
    expect(only({ status: 'finished', finishedAt }).state).toBe('running')
    expect(only({ status: 'finished', finishedAt: new Date(NOW - 90_000) }).state).toBe('stopped')
    expect(runJson(run({ status: 'finished', finishedAt: new Date(NOW - 90_000), steps: [step({ state: 'waits', activeSince: null })] }), view()).steps[0]!.state).toBe('waits')
  })

  test('a run takes a change when it has steps, a thread, a workspace, no merged pull request and rounds left', () => {
    const ok = run({ steps: [step()], status: 'finished', syncKey: 'finished|https://github.com/a/b/pull/1|open||' })
    expect(changeRefusal(ok)).toBeNull()
    expect(changeRefusal(run({ steps: [] }))).toBe('no_steps')
    for (const o of [{ threadId: null }, { runnerProjectId: null }, { workspaceName: null }, { requestedBy: null }, { errorCode: 'thread_gone' }] as Array<Partial<RunRow>>) expect(changeRefusal({ ...ok, ...o })).toBe('no_thread')
    expect(changeRefusal({ ...ok, syncKey: 'resolved|https://github.com/a/b/pull/1|merged||' })).toBe('merged')
    expect([changeRefusal({ ...ok, round: 19 }), changeRefusal({ ...ok, round: 20 })]).toEqual([null, 'rounds'])
  })
})
