/**
 * HND-02 step 4 without a database: the routes' contract (202, idempotency, body size, rules, permissions, audit), the
 * request body, a run as the API answers it, and the run's helpers (masked text, actor, metric label, audit details).
 */
import { describe, expect, test } from 'bun:test'
import { CloudRun, CreateCloudRunBody, CreateStoryRunsBody, HANDOFF_ROUTES, ROUTES } from '@nexgile/platform-client'
import type { AppDeps } from '../../http/deps.ts'
import { CLOUD_RUN_CREATES, CLOUD_RUN_READS, CLOUD_RUN_STOPS, handoffHandlers } from '../handlers.ts'
import { actingForOf, metricErrorCode, runActor, runAuditDetails, runTarget, runText } from '../service.ts'
import { isFinal, itemKeyOf, runJson, type RunRow } from '../store.ts'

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
  baseBranch: null,
  requestedBy: '01a23af9-add8-7000-879c-d763a55f406f',
  requestedByName: 'Dana',
  source: 'person',
  automationRunId: null,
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
  ...o,
})

describe('the routes', () => {
  test('the session routes of the organisation, in ROUTES; both ways to create answer 202, take Idempotency-Key and a small body', () => {
    const ids = Object.keys(HANDOFF_ROUTES)
    expect(ids).toEqual(['specs.cloudRuns.options', 'specs.cloudRuns.create', 'specs.cloudRuns.list', 'specs.cloudRuns.storyOptions', 'specs.cloudRuns.createForStories', 'specs.cloudRuns.get', 'specs.cloudRuns.stop'])
    for (const id of ids) expect((ROUTES as Record<string, unknown>)[id]).toBe((HANDOFF_ROUTES as Record<string, unknown>)[id])
    for (const r of Object.values(HANDOFF_ROUTES)) expect([r.id, r.auth, r.scope]).toEqual([r.id, 'session', 'org'])
    const create = HANDOFF_ROUTES['specs.cloudRuns.create']
    expect([create.method, create.path, create.status, create.idempotency, create.maxBodyBytes]).toEqual(['POST', '/api/v1/orgs/:orgId/work-items/:key/cloud-runs', 202, 'supported', 4096])
    const stories = HANDOFF_ROUTES['specs.cloudRuns.createForStories']
    expect([stories.method, stories.path, stories.status, stories.idempotency, stories.maxBodyBytes]).toEqual(['POST', '/api/v1/orgs/:orgId/specs/:specId/cloud-runs', 202, 'supported', 8192])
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
      expect([id, h[id].rateLimit, h[id].audit]).toEqual([id, CLOUD_RUN_READS, null])
    }
    expect(h['specs.cloudRuns.stop'].authz).toMatchObject({ action: 'specs.project.view', transaction: 'authz-only' })
    expect(h['specs.cloudRuns.stop'].rateLimit).toBe(CLOUD_RUN_STOPS)
    for (const id of ['specs.cloudRuns.create', 'specs.cloudRuns.createForStories', 'specs.cloudRuns.stop'] as const) expect(h[id].audit).toEqual({ none: expect.stringContaining('work_item.cloud_run_') })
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
    const json = runJson(run(), true)
    expect(CloudRun.parse(json)).toEqual(json)
    expect(json).toMatchObject({ id: ID, itemKey: 'DM-12', status: 'running', startedAt: '2026-12-03T09:59:30.000Z', finishedAt: null })
  })

  test("a story's run names the story, all its tasks and what it waits for", () => {
    const json = runJson(run({ status: 'queued', storyId: '2', storyTitle: 'The money goes back', moreItems: [{ id: ID, key: 'DM-14' }], waitsFor: ['DM-3'] }), true)
    expect(CloudRun.parse(json)).toEqual(json)
    expect(json).toMatchObject({ itemKey: 'DM-12', itemKeys: ['DM-12', 'DM-14'], story: { id: '2', title: 'The money goes back' }, waitsFor: ['DM-3'] })
    expect(runJson(run(), true)).toMatchObject({ story: null, itemKeys: ['DM-12'], waitsFor: [] })
  })

  test('a deleted requester has no name; a final run is final', () => {
    expect(runJson(run({ requestedBy: null, requestedByName: 'Dana' }), true).requestedByName).toBeNull()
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
    const json = runJson(task, true)
    expect(CloudRun.parse(json)).toEqual(json)
    expect(json).toMatchObject({ workItemId: null, itemKey: null, taskTitle: 'Update the changelog' })
    expect(json).not.toHaveProperty('enabledSourceSlugs')
    expect(runAuditDetails(task)).toEqual({ runId: ID, status: 'running', source: 'automation', spentUsd: 0.1235 })
    expect(runTarget(task)).toEqual({})
    expect(runTarget(run())).toEqual({ target: { type: 'work_item', id: run().workItemId! } })
    expect(runJson(run(), true).taskTitle).toBeNull()
  })
})
