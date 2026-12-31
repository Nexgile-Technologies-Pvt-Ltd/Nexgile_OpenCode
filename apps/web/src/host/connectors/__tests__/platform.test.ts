/**
 * WEB-05 step 1: the platform connector (host/connectors/platform.ts) with a fake platform and clock: a stopped
 * workspace is started once, the connector polls until `running` and connects with no token; not found (404, a
 * workspace being deleted, `manage` access) opens no connection and never tells the page the workspace; a failed
 * workspace is read less often; the page's abort ends it.
 */
import { describe, expect, test } from 'bun:test'
import { PlatformApiError, type Workspace } from '@nexgile/platform-client'
import type { AgentsClient } from '../../../cloud/agents/workspaces-store'
import { inLine, workspace } from '../../../cloud/agents/__tests__/fixtures'
import { CloudConnectError, connectToCloudWorkspace, isGone, mayConnect, type CloudConnectStatus, type ConnectArgs } from '../platform'

const ORG = '11111111-1111-4111-8111-111111111111'
const ORIGIN = 'https://app.example.test'

type Answer = Workspace | Error | ((input: unknown) => Workspace | Error)

/** `workspaces.get` and `workspaces.start` answer from the test's queues (the last answer repeats). */
function fakePlatform(gets: Answer[], starts: Answer[] = []) {
  const calls: Array<{ id: string; input: unknown }> = []
  const answer = (queue: Answer[], index: number, input: unknown) => {
    const next = queue[Math.min(index, queue.length - 1)]
    const value = typeof next === 'function' ? next(input) : next
    if (value instanceof Error) throw value
    if (!value) throw new Error('no answer queued')
    return { workspace: value }
  }
  let g = 0
  let s = 0
  const client: AgentsClient = {
    call: (async (id: string, input: unknown) => {
      calls.push({ id, input })
      if (id === 'workspaces.get') return answer(gets, g++, input)
      if (id === 'workspaces.start') return answer(starts, s++, input)
      throw new Error(`unexpected call ${id}`)
    }) as AgentsClient['call'],
  }
  return { client, calls, ids: () => calls.map(c => c.id) }
}

function apiError(status: number, code: string): PlatformApiError {
  return new PlatformApiError({ status, code: code as never, message: `${status} ${code}` })
}

/** Runs the connector with a clock that only records the waits. */
async function connect(platform: ReturnType<typeof fakePlatform>, ws: Workspace, extra: Partial<ConnectArgs> = {}) {
  const statuses: CloudConnectStatus[] = []
  const seen: Workspace[] = []
  const sleeps: number[] = []
  const controller = new AbortController()
  const result = connectToCloudWorkspace({
    orgId: ORG,
    workspaceId: ws.id,
    signal: controller.signal,
    onStatus: s => statuses.push(s),
    onWorkspace: w => seen.push(w),
    client: platform.client,
    origin: ORIGIN,
    pollMs: 2_000,
    failedPollMs: 5_000,
    sleep: async (ms) => {
      sleeps.push(ms)
      if (sleeps.length > 50) controller.abort()
    },
    ...extra,
  })
  return { result, statuses, seen, sleeps, controller }
}

describe('mayConnect and isGone', () => {
  test('owners, editors and viewers may open the page; manage (an admin’s other workspaces) and none may not', () => {
    expect(['owner', 'editor', 'viewer'].map(a => mayConnect(a as Workspace['myAccess']))).toEqual([true, true, true])
    expect(mayConnect('manage' as Workspace['myAccess'])).toBe(false)
    expect(mayConnect(undefined as unknown as Workspace['myAccess'])).toBe(false)
  })

  test('deleting, deleted and a desired delete are gone; stopped and failed are not', () => {
    expect(isGone({ state: 'deleting', desiredState: 'deleted' })).toBe(true)
    expect(isGone({ state: 'deleted', desiredState: 'deleted' })).toBe(true)
    expect(isGone({ state: 'running', desiredState: 'deleted' })).toBe(true)
    expect(isGone({ state: 'stopped', desiredState: 'stopped' })).toBe(false)
    expect(isGone({ state: 'failed', desiredState: 'running' })).toBe(false)
  })
})

describe('connectToCloudWorkspace', () => {
  test('running: the gateway URL of this origin with no token, the workspace (and its ids for WEB-14\'s transfers), the role, and ready', async () => {
    const ws = workspace({ state: 'running', desiredState: 'running', name: 'hello-world' })
    const platform = fakePlatform([ws])
    const { result, statuses, seen } = await connect(platform, ws)
    const connection = await result
    expect(connection).toEqual({
      url: `wss://app.example.test/api/v1/orgs/${ORG}/workspaces/${ws.id}/rpc`,
      label: 'hello-world',
      kind: 'cloud-runner',
      workspace: ws,
      platform: { orgId: ORG, workspaceId: ws.id },
      role: 'owner',
    })
    expect(connection.url).not.toContain('token')
    expect(statuses).toEqual([{ kind: 'ready' }])
    expect(seen).toEqual([ws])
    expect(platform.ids()).toEqual(['workspaces.get'])
  })

  test('stopped: started once, then polled every 2 s through starting until running', async () => {
    const id = workspace().id
    const stopped = workspace({ id, state: 'stopped' })
    const starting = workspace({ id, state: 'starting', desiredState: 'running' })
    const running = workspace({ id, state: 'running', desiredState: 'running' })
    const platform = fakePlatform([stopped, starting, starting, running], [starting])
    const { result, statuses, sleeps } = await connect(platform, stopped)
    await result
    expect(platform.ids()).toEqual(['workspaces.get', 'workspaces.start', 'workspaces.get', 'workspaces.get', 'workspaces.get'])
    expect(platform.ids().filter(i => i === 'workspaces.start')).toHaveLength(1)
    expect(sleeps).toEqual([2_000, 2_000, 2_000])
    expect(statuses).toEqual([
      { kind: 'starting', state: 'stopped' },
      { kind: 'starting', state: 'starting' },
      { kind: 'ready' },
    ])
  })

  test('TIM-4: all are busy: it is started once, waits in line as long as that takes, and connects when it runs', async () => {
    const id = workspace().id
    const waits = inLine({ id })
    const running = workspace({ id, state: 'running', desiredState: 'running' })
    const platform = fakePlatform([workspace({ id, state: 'stopped' }), waits, waits, inLine({ id }, 1), workspace({ id, state: 'starting' }), running], [waits])
    const { result, statuses, seen } = await connect(platform, waits)
    expect((await result).workspace).toEqual(running)
    expect(platform.ids().filter(i => i === 'workspaces.start')).toHaveLength(1)
    expect(statuses).toEqual([{ kind: 'starting', state: 'stopped' }, { kind: 'starting', state: 'starting' }, { kind: 'ready' }])
    expect(seen.map(w => w.line?.place ?? null)).toEqual([null, 2, 2, 2, 1, null, null])
  })

  test('TIM-4: one that waits already is not asked for again, also not when somebody takes it out; a failed one that waits is no failure', async () => {
    const id = workspace().id
    const out = fakePlatform([inLine({ id }), workspace({ id, state: 'stopped' })])
    await expect((await connect(out, workspace({ id }))).result).rejects.toThrow('aborted')
    expect(out.ids()).not.toContain('workspaces.start')
    const failed = workspace({ id, state: 'failed', stateReason: 'provider_error' })
    const waits = inLine({ id, state: 'failed', stateReason: 'provider_error' })
    const again = fakePlatform([failed, waits, waits, workspace({ id, state: 'running' })], [waits])
    const { result, statuses } = await connect(again, failed, { retryFailedOnEntry: true })
    expect((await result).workspace.state).toBe('running')
    expect(statuses.map(s => s.kind)).not.toContain('failed')
    expect(again.ids().filter(i => i === 'workspaces.start')).toHaveLength(1)
  })

  test('an explicit first turn retries a previous failure once and waits for the worker to take over', async () => {
    const failed = workspace({ state: 'failed', stateReason: 'provider_error' })
    const requested = { ...failed, desiredState: 'running' as const }
    const running = workspace({ id: failed.id, state: 'running' })
    const platform = fakePlatform([failed, requested, requested, running], [requested])
    const { result, statuses } = await connect(platform, failed, { retryFailedOnEntry: true })
    expect((await result).workspace).toEqual(running)
    expect(platform.ids().filter(id => id === 'workspaces.start')).toHaveLength(1)
    expect(statuses).toEqual([{ kind: 'starting', state: 'starting' }, { kind: 'ready' }])
  })

  test('a start already requested elsewhere is observed, and a new failure does not trigger another start', async () => {
    const failed = workspace({ state: 'failed', stateReason: 'provider_error' })
    const platform = fakePlatform([{ ...failed, desiredState: 'running' }, failed])
    const { result } = await connect(platform, failed, {
      retryFailedOnEntry: true,
      onStatus(status) { if (status.kind === 'failed') throw new Error(status.code) },
    })
    await expect(result).rejects.toThrow('provider_error')
    expect(platform.ids()).toEqual(['workspaces.get', 'workspaces.get'])
  })

  test('capacity refusal on recovery is surfaced immediately with no extra starts', async () => {
    const failed = workspace({ state: 'failed', stateReason: 'provider_error' })
    const refusal = apiError(503, 'capacity_full')
    const platform = fakePlatform([failed], [refusal])
    const { result } = await connect(platform, failed, {
      retryFailedOnEntry: true,
      onStatus(status) { if (status.kind === 'failed') throw status.refusedStart },
    })
    await expect(result).rejects.toBe(refusal)
    expect(platform.ids()).toEqual(['workspaces.get', 'workspaces.start'])
  })

  test('a refused start (feature_disabled) is told to the page and the connector keeps reading, without a second start', async () => {
    const id = workspace().id
    const stopped = workspace({ id, state: 'stopped' })
    const running = workspace({ id, state: 'running', desiredState: 'running' })
    const platform = fakePlatform([stopped, stopped, running], [apiError(403, 'feature_disabled')])
    const { result, statuses } = await connect(platform, stopped)
    await result
    expect(platform.ids().filter(i => i === 'workspaces.start')).toHaveLength(1)
    expect(statuses).toContainEqual(expect.objectContaining({ kind: 'failed', code: 'feature_disabled' }))
    expect(statuses.at(-1)).toEqual({ kind: 'ready' })
  })

  test('the reason of a refused start stays told while the workspace is stopped, and goes once it starts (dev177, #1121)', async () => {
    const id = workspace().id
    const stopped = workspace({ id, state: 'stopped' })
    const starting = workspace({ id, state: 'starting', desiredState: 'running' })
    const running = workspace({ id, state: 'running', desiredState: 'running' })
    const refusal = apiError(402, 'quota_exceeded')
    const platform = fakePlatform([stopped, stopped, stopped, starting, running], [refusal])
    const { result, statuses } = await connect(platform, stopped)
    await result
    expect(statuses).toEqual([
      { kind: 'starting', state: 'stopped' },
      { kind: 'failed', code: 'quota_exceeded', message: refusal.message, refusedStart: refusal },
      { kind: 'starting', state: 'starting' },
      { kind: 'ready' },
    ])
  })

  test('failed: told with its reason and read every 5 s, until another tab’s Try again moves it on', async () => {
    const id = workspace().id
    const failed = workspace({ id, state: 'failed', stateReason: 'clone_failed' })
    const running = workspace({ id, state: 'running', desiredState: 'running' })
    const platform = fakePlatform([failed, failed, running])
    const { result, statuses, sleeps } = await connect(platform, failed)
    await result
    expect(sleeps).toEqual([5_000, 5_000])
    // The same status is told once
    expect(statuses).toEqual([{ kind: 'failed', code: 'clone_failed' }, { kind: 'ready' }])
    expect(platform.ids()).not.toContain('workspaces.start')
  })

  test('a network failure or a 500 is told and read again', async () => {
    const id = workspace().id
    const running = workspace({ id, state: 'running', desiredState: 'running' })
    const platform = fakePlatform([new TypeError('Failed to fetch'), apiError(500, 'internal'), running])
    const { result, statuses } = await connect(platform, running)
    await result
    expect(statuses.map(s => s.kind)).toEqual(['failed', 'failed', 'ready'])
    expect(statuses[0]).toMatchObject({ code: 'network', message: 'Failed to fetch' })
    expect(statuses[1]).toMatchObject({ code: 'internal' })
  })

  const notFoundCases: Array<[string, Answer]> = [
    ['a 404', apiError(404, 'not_found')],
    ['a 403 forbidden (a member of the organisation who was not added, or whose access was taken away)', apiError(403, 'forbidden')],
    ['manage access (an admin’s other workspaces row)', workspace({ state: 'running', myAccess: 'manage' as Workspace['myAccess'] })],
    ['a workspace being deleted', workspace({ state: 'deleting', desiredState: 'deleted' })],
    ['a running workspace whose delete was asked for', workspace({ state: 'running', desiredState: 'deleted' })],
  ]
  for (const [name, answer] of notFoundCases) {
    test(`${name}: not found, with no connection and nothing told to the page`, async () => {
      const platform = fakePlatform([answer])
      const { result, statuses, seen } = await connect(platform, workspace())
      const error = await result.catch((e: unknown) => e)
      expect(error).toBeInstanceOf(CloudConnectError)
      expect((error as CloudConnectError).code).toBe('not_found')
      expect(statuses).toEqual([])
      // The page never hears of a workspace it may not open (no name in the title or the start-up view)
      expect(seen).toEqual([])
      expect(platform.ids()).toEqual(['workspaces.get'])
    })
  }

  test('another 403 (feature_disabled) on the read is not "no access": said, and read again', async () => {
    const id = workspace().id
    const running = workspace({ id, state: 'running', desiredState: 'running' })
    const platform = fakePlatform([apiError(403, 'feature_disabled'), running])
    const { result, statuses } = await connect(platform, running)
    await result
    expect(statuses.map(s => s.kind)).toEqual(['failed', 'ready'])
    expect(statuses[0]).toMatchObject({ code: 'feature_disabled' })
  })

  test('a 404 on start is not found', async () => {
    const stopped = workspace({ state: 'stopped' })
    const platform = fakePlatform([stopped], [apiError(404, 'not_found')])
    const { result } = await connect(platform, stopped)
    expect(await result.catch((e: unknown) => (e as CloudConnectError).code)).toBe('not_found')
  })

  test('the page’s abort ends it (while polling, and before the first read)', async () => {
    const starting = workspace({ state: 'starting', desiredState: 'running' })
    const platform = fakePlatform([starting])
    const page = new AbortController()
    const run = await connect(platform, starting, {
      signal: page.signal,
      sleep: async () => {
        page.abort()
      },
    })
    expect(await run.result.catch((e: unknown) => (e as CloudConnectError).code)).toBe('aborted')
    expect(platform.ids()).toEqual(['workspaces.get'])

    const controller = new AbortController()
    controller.abort()
    const early = fakePlatform([starting])
    const error = await connectToCloudWorkspace({ orgId: ORG, workspaceId: starting.id, signal: controller.signal, onStatus() {}, client: early.client, origin: ORIGIN }).catch((e: unknown) => e)
    expect((error as CloudConnectError).code).toBe('aborted')
    expect(early.calls).toEqual([])
  })

  test('the abort signal is passed to each platform call', async () => {
    const running = workspace({ state: 'running', desiredState: 'running' })
    const signals: unknown[] = []
    const client: AgentsClient = {
      call: (async (_id: string, _input: unknown, options?: { signal?: AbortSignal }) => {
        signals.push(options?.signal)
        return { workspace: running }
      }) as AgentsClient['call'],
    }
    const controller = new AbortController()
    await connectToCloudWorkspace({ orgId: ORG, workspaceId: running.id, signal: controller.signal, onStatus() {}, client, origin: ORIGIN })
    expect(signals).toEqual([controller.signal])
  })
})
