/**
 * HND-02 step 9 without a database: `startCloudTask`'s input checks (refused before any query), the thread's mode for
 * each permission mode, the workspace it picks, and its refusals (`feature_disabled`, `not_found`, `run_as_no_access`)
 * with a stub transaction that answers each named query. The runs it creates are `handoff.integration.ts`'s.
 */
import { describe, expect, test } from 'bun:test'
import { CLOUD_TASK_PROMPT_MAX } from '@nexgile/shared/threads/work-items'
import { refusalEnd } from '../../automations/actions/run.ts'
import { ApiError } from '../../http/errors.ts'
import type { HandoffEnv } from '../service.ts'
import { cloudTaskMode, startCloudTaskWith, type StartCloudTaskInput } from '../start-cloud-task.ts'
import { mostRecentlyUsed } from '../workspaces.ts'

const ORG = '01a23af9-ad76-7000-8000-e242498898a6'
const PROJECT = '01a23af9-ae4c-7000-ac03-f3f9edd7e465'
const PERSON = '01a23af9-add8-7000-879c-d763a55f406f'
const REPO = '01a23af9-ae3f-7001-baf9-bdcfd406a3b6'
const WS = '01a23af9-aeaa-7000-a289-9eae2bdb9303'

type Rows = Record<string, unknown[]>

/** A stub `HandoffEnv`: `withOrg` runs the callback on a transaction whose named queries answer `rows[name]`. */
function stubEnv(rows: Rows, opts: { flag?: boolean } = {}) {
  const asked: string[] = []
  const hosts: unknown[] = []
  let opened = 0
  const tx = {
    orgId: ORG,
    fragment: () => '',
    named: (name: string) => {
      asked.push(name)
      return async () => {
        if (!(name in rows)) throw new Error(`unexpected query ${name}`)
        return rows[name]
      }
    },
  }
  const env = {
    db: {
      withOrg: async (orgId: string, fn: (t: typeof tx) => Promise<unknown>) => {
        opened++
        expect(orgId).toBe(ORG)
        return fn(tx)
      },
    },
    flagEnabled: () => opts.flag ?? true,
    rights: {
      beforeWork: async (who: unknown, at: unknown) => {
        expect(opened).toBe(0)
        hosts.push([who, at])
      },
    },
  } as unknown as HandoffEnv
  return { env, asked, hosts, opened: () => opened }
}

const input = (o: Partial<StartCloudTaskInput> = {}): StartCloudTaskInput => ({ orgId: ORG, projectId: PROJECT, prompt: 'Read the README.', budgetUsd: 1, runAs: PERSON, ...o })

async function refusal(p: Promise<unknown>): Promise<Pick<ApiError, 'code' | 'status' | 'details' | 'message'>> {
  const err = await p.then(
    () => null,
    (e: unknown) => e,
  )
  expect(err).toBeInstanceOf(ApiError)
  const e = err as ApiError
  return { code: e.code, status: e.status, details: e.details, message: e.message }
}

const workspaceRow = (o: Record<string, unknown> = {}) => ({ id: WS, name: 'Dana', state: 'running', role: 'editor', who: { role: 'editor' }, repositories: [REPO], lastRun: null, lastActive: new Date('2026-12-01T00:00:00Z'), ...o })

const liveProject: Rows = {
  'specs.authz.project': [{ id: PROJECT, visibility: 'private', kind: 'project' }],
  'handoff.options.repositories': [{ id: REPO, fullName: 'acme/app', defaultBranch: 'main' }],
}

describe('input checks (refused before the database)', () => {
  const cases: Array<[string, Partial<StartCloudTaskInput>, string]> = [
    ['orgId not a UUID', { orgId: 'acme' }, 'orgId'],
    ['projectId not a UUID', { projectId: 'p' }, 'projectId'],
    ['runAs not a UUID', { runAs: 'dana@example.com' }, 'runAs'],
    ['workItemId not a UUID', { workItemId: 'NEX-3', prompt: undefined }, 'workItemId'],
    ['workspaceId not a UUID', { workspaceId: 'ws' }, 'workspaceId'],
    ['automationRunId not a UUID', { automationRunId: 'run-1' }, 'automationRunId'],
    ['both a work item and a prompt', { workItemId: PERSON }, 'prompt'],
    ['neither a work item nor a prompt', { prompt: undefined }, 'prompt'],
    ['a blank prompt', { prompt: '  \n ' }, 'prompt'],
    ['a prompt over the maximum', { prompt: 'x'.repeat(CLOUD_TASK_PROMPT_MAX + 1) }, 'prompt'],
    ['an unknown permission mode', { permissionMode: 'yolo' as never }, 'permissionMode'],
    ['openPullRequest not a boolean', { openPullRequest: 'no' as never }, 'openPullRequest'],
    ['budgetUsd not a number', { budgetUsd: '5' as never }, 'budgetUsd'],
  ]
  for (const [name, o, path] of cases) {
    test(`${name}: 400 validation_failed on ${path}, no transaction`, async () => {
      const s = stubEnv({})
      const r = await refusal(startCloudTaskWith(s.env, input(o)))
      expect([r.code, r.status]).toEqual(['validation_failed', 400])
      expect((r.details as Array<{ path: string }>)[0]?.path).toBe(path)
      expect(s.opened()).toBe(0)
      expect(s.hosts).toEqual([])
    })
  }

  test(`a prompt of exactly ${CLOUD_TASK_PROMPT_MAX} characters passes the checks`, async () => {
    const s = stubEnv({ ...liveProject, 'handoff.options.workspaces': [] })
    const r = await refusal(startCloudTaskWith(s.env, input({ prompt: 'x'.repeat(CLOUD_TASK_PROMPT_MAX) })))
    expect(r.code).toBe('run_as_no_access')
  })
})

describe('the thread mode', () => {
  test("safe runs in mode chat; ask, allow-all and the default in mode code", () => {
    expect(cloudTaskMode('safe')).toBe('chat')
    expect(cloudTaskMode('ask')).toBe('code')
    expect(cloudTaskMode('allow-all')).toBe('code')
    expect(cloudTaskMode(undefined)).toBe('code')
  })
})

describe('the workspace', () => {
  const at = (iso: string | null) => (iso ? new Date(iso) : null)
  test('where the person ran last wins, then the one active last; none is null', () => {
    const a = { id: 'a', lastRun: at(null), lastActive: at('2026-12-03T10:00:00Z') }
    const b = { id: 'b', lastRun: at('2026-12-01T10:00:00Z'), lastActive: at('2026-11-01T10:00:00Z') }
    const c = { id: 'c', lastRun: at(null), lastActive: at('2026-12-02T10:00:00Z') }
    expect(mostRecentlyUsed([a, b, c])?.id).toBe('b')
    expect(mostRecentlyUsed([a, c])?.id).toBe('a')
    expect(mostRecentlyUsed([c, a])?.id).toBe('a')
    expect(mostRecentlyUsed([])).toBeNull()
  })
})

describe('the repositories that the person may read', () => {
  test('the Git hosts are asked for the person the task runs as, before the transaction opens', async () => {
    const s = stubEnv({ ...liveProject, 'handoff.start_task.workspace': [] })
    expect((await refusal(startCloudTaskWith(s.env, input({ workspaceId: WS })))).code).toBe('not_found')
    expect(s.hosts).toEqual([[{ orgId: ORG, userId: PERSON }, { workspaceId: WS, projectId: PROJECT }]])
    expect(s.opened()).toBe(1)
  })
})

describe('refusals', () => {
  test('the kill switch specs.run_in_cloud off: 403 feature_disabled before any query', async () => {
    const s = stubEnv({}, { flag: false })
    const r = await refusal(startCloudTaskWith(s.env, input()))
    expect([r.code, r.status]).toEqual(['feature_disabled', 403])
    expect(r.details).toEqual({ flag: 'specs.run_in_cloud' })
    expect(s.asked).toEqual([])
  })

  test('a project that is not live in the organisation: 404 not_found', async () => {
    const s = stubEnv({ 'specs.authz.project': [] })
    expect((await refusal(startCloudTaskWith(s.env, input()))).code).toBe('not_found')
  })

  test("a work item of another project: 404 not_found", async () => {
    const s = stubEnv({ ...liveProject, 'specs.work_items.read': [{ id: PERSON, projectId: WS, labels: [], acceptance: [], requirementIds: [] }] })
    expect((await refusal(startCloudTaskWith(s.env, input({ workItemId: PERSON, prompt: undefined })))).code).toBe('not_found')
  })

  test('an unknown workspaceId: 404 not_found', async () => {
    const s = stubEnv({ ...liveProject, 'handoff.start_task.workspace': [] })
    expect((await refusal(startCloudTaskWith(s.env, input({ workspaceId: WS })))).code).toBe('not_found')
  })

  test('runAs with no workspace that holds a connected repository: 403 run_as_no_access', async () => {
    const s = stubEnv({ ...liveProject, 'handoff.options.workspaces': [] })
    const r = await refusal(startCloudTaskWith(s.env, input({ permissionMode: 'safe' })))
    expect([r.code, r.status]).toEqual(['run_as_no_access', 403])
  })

  test('runAs only a viewer, or an editor who is an organisation viewer: 403 run_as_no_access', async () => {
    for (const row of [workspaceRow({ role: 'viewer' }), workspaceRow({ role: 'editor', who: { role: 'viewer' } })]) {
      const s = stubEnv({ ...liveProject, 'handoff.options.workspaces': [row] })
      expect((await refusal(startCloudTaskWith(s.env, input()))).code).toBe('run_as_no_access')
    }
  })

  test('a project with no connected repository: 403 run_as_no_access without asking for workspaces', async () => {
    const s = stubEnv({ 'specs.authz.project': [{ id: PROJECT, visibility: 'private', kind: 'project' }], 'handoff.options.repositories': [], 'handoff.options.archived': [] })
    expect((await refusal(startCloudTaskWith(s.env, input()))).code).toBe('run_as_no_access')
    expect(s.asked).not.toContain('handoff.options.workspaces')
  })

  test('a project whose only repositories are archived: 409 repository_archived with their names, which an automation keeps as the reason', async () => {
    const s = stubEnv({ 'specs.authz.project': [{ id: PROJECT, visibility: 'private', kind: 'project' }], 'handoff.options.repositories': [], 'handoff.options.archived': [{ fullName: 'acme/old' }, { fullName: 'acme/older' }] })
    const refused = await refusal(startCloudTaskWith(s.env, input()))
    expect([refused.code, refused.message, refused.details]).toEqual(['conflict', 'acme/old, acme/older are archived on the Git host, so nothing can be pushed there.', { reason: 'repository_archived' }])
    expect(refusalEnd(refused)).toEqual({ status: 'failed', errorCode: 'repository_archived' })
    expect(s.asked).not.toContain('handoff.options.workspaces')
  })
})
