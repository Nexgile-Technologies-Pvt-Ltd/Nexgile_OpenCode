/**
 * WEB-04 step 4: the start-up view's phases from a fake platform and a fake runner. The platform phase polls every
 * 2 s until running and stops there; a failed workspace can be started again; a slow start leaves one breadcrumb
 * without names; the runner phase follows RUN-03's status and its pushes; trust always sends the `headSha` of the
 * summary shown, and a moved checkout (`TRUST_STALE_HEAD`) shows `cloud.trust.changed`, reloads the summary and does
 * not trust by itself.
 */
import { describe, expect, test } from 'bun:test'
import { PlatformApiError, type Workspace, type WorkspaceState } from '@nexgile/platform-client'
import { RPC_CHANNELS, type CloudRepositoryStatus, type CloudWorkspaceStatus, type TrustSummary } from '@nexgile/shared/protocol'
import en from '@nexgile/shared/i18n/locales/en.json' with { type: 'json' }
import { IDS } from '../../../shell/__tests__/fake-fetch'
import { allCheckedOut, allReady, isTrustSummary, isWorkspaceStatus, needsTrust, openedAsItIs, platformPhaseOf, rememberOpened, runnerProblem, STARTUP_POLL_MS, STARTUP_SETTLED_POLL_MS, STARTUP_SLOW_MS, WorkspaceStartup, type StartupRunner } from '../startup-phases'
import type { AgentsClient } from '../workspaces-store'
import { inLine, workspace } from './fixtures'

const CH = RPC_CHANNELS.cloudWorkspace
const words = en as Record<string, string>

async function settle() {
  for (let i = 0; i < 10; i++) await Promise.resolve()
  await new Promise(resolve => setTimeout(resolve, 0))
}

function fakeTimers() {
  let now = 0
  let seq = 0
  const timers = new Map<number, { at: number; fn: () => void }>()
  return {
    now: () => now,
    setTimer: (fn: () => void, ms: number) => {
      timers.set(++seq, { at: now + ms, fn })
      return seq
    },
    clearTimer: (h: unknown) => void timers.delete(h as number),
    planned: () => [...timers.values()].map(t => t.at - now),
    async advance(ms: number) {
      const until = now + ms
      for (;;) {
        const due = [...timers.entries()].filter(([, t]) => t.at <= until).sort((a, b) => a[1].at - b[1].at)[0]
        if (!due) break
        timers.delete(due[0])
        now = due[1].at
        due[1].fn()
        await settle()
      }
      now = until
    },
  }
}

const WS = workspace({ name: '<img src=x onerror=alert(1)>', state: 'pending', desiredState: 'running', myAccess: 'owner' })

function inState(state: WorkspaceState, extra: Partial<Workspace> = {}): Workspace {
  return { ...WS, state, desiredState: state === 'stopped' || state === 'failed' ? 'stopped' : 'running', ...extra }
}

/** A platform whose `workspaces.get` answers the queue in turn (the last one repeats). */
function platform(states: Array<Workspace | Error>) {
  const calls: Array<{ id: string; input: unknown }> = []
  let startAnswer: Workspace | Error = inState('pending')
  const client: AgentsClient = {
    call: (async (id: string, input: unknown) => {
      calls.push({ id, input })
      if (id === 'workspaces.start') {
        if (startAnswer instanceof Error) throw startAnswer
        return { workspace: startAnswer }
      }
      const gets = calls.filter(c => c.id === 'workspaces.get').length
      const answer = states[Math.min(gets - 1, states.length - 1)]!
      if (answer instanceof Error) throw answer
      return { workspace: answer }
    }) as AgentsClient['call'],
  }
  return { client, calls, setStart: (a: Workspace | Error) => void (startAnswer = a) }
}

function repo(name: string, state: CloudRepositoryStatus['state'], extra: Partial<CloudRepositoryStatus> = {}): CloudRepositoryStatus {
  return { nameWithOwner: `e2e-abc123/${name}`, path: `/data/workspace/e2e-abc123/${name}`, state, lastFetchedAt: null, trusted: null, changedSinceTrust: [], ...extra }
}

function summary(path: string, headSha: string, extra: Partial<TrustSummary> = {}): TrustSummary {
  return {
    path,
    nameWithOwner: path.split('/').slice(-2).join('/'),
    headSha,
    trusted: null,
    wouldLoad: { hooks: [{ file: '.nexgile/hooks.json', events: ['PreToolUse'], commands: ['echo hi'] }], agents: ['.nexgile/agents/a.md'], steering: [], skills: [], contextFiles: ['AGENTS.md'], other: [] },
    changedSinceTrust: [],
    outsideLinks: [],
    truncated: false,
    ...extra,
  }
}

/** A runner: answers from the test's handlers, records calls, and pushes status changes. */
function fakeRunner(handlers: Record<string, (...args: unknown[]) => unknown>) {
  const calls: Array<{ channel: string; args: unknown[] }> = []
  const listeners = new Map<string, Set<(...args: unknown[]) => void>>()
  const runner: StartupRunner = {
    async invoke(channel, ...args) {
      calls.push({ channel, args })
      const handler = handlers[channel]
      if (!handler) throw Object.assign(new Error(`No handler for: ${channel}`), { code: 'CHANNEL_NOT_FOUND' })
      return handler(...args)
    },
    on(channel, listener) {
      const set = listeners.get(channel) ?? new Set()
      set.add(listener)
      listeners.set(channel, set)
      return () => set.delete(listener)
    },
  }
  return {
    runner,
    calls,
    push: (status: unknown) => { for (const l of listeners.get(CH.STATUS_CHANGED) ?? []) l(status) },
    listening: () => listeners.get(CH.STATUS_CHANGED)?.size ?? 0,
  }
}

function startup(states: Array<Workspace | Error>) {
  const timers = fakeTimers()
  const p = platform(states)
  const crumbs: Array<{ category: string; message: string; data?: Record<string, string | number> }> = []
  const seen: Workspace[] = []
  const model = new WorkspaceStartup({
    client: p.client,
    orgId: IDS.acme,
    workspaceId: WS.id,
    now: timers.now,
    setTimer: timers.setTimer,
    clearTimer: timers.clearTimer,
    crash: { addBreadcrumb: c => void crumbs.push(c) },
    onWorkspace: ws => void seen.push(ws),
  })
  return { model, timers, p, crumbs, seen }
}

const gone = () => new PlatformApiError({ status: 404, code: 'not_found', message: 'gone', routeId: 'workspaces.get' })
const unavailable = () => new PlatformApiError({ status: 503, code: 'unavailable', message: 'x', routeId: 'workspaces.get', requestId: 'req_7' })

describe('platform phase', () => {
  test('the connector supplies platform state without a second polling loop', async () => {
    const { model, timers, p } = startup([])
    model.seen(inState('starting'))
    expect(model.getSnapshot().platform).toBe('starting')
    await timers.advance(STARTUP_POLL_MS * 2)
    model.seen(inState('running'))
    expect(model.getSnapshot().platform).toBe('running')
    expect(p.calls).toEqual([])
    expect(timers.planned()).toEqual([])
  })

  test('TIM-4: in line it is read as often, and its time and the word about a slow start begin when its turn has come', async () => {
    const waits = { ...inState('stopped'), line: inLine().line }
    const states = Array.from({ length: 200 }, () => waits as Workspace)
    const { model, timers, crumbs } = startup([...states, inState('starting')])
    await model.start()
    expect([model.getSnapshot().platform, timers.planned()]).toEqual(['waits', [STARTUP_POLL_MS]])
    await timers.advance(STARTUP_POLL_MS * 199)
    expect([model.getSnapshot().platform, model.getSnapshot().openedAt]).toEqual(['waits', 0])
    await timers.advance(STARTUP_POLL_MS)
    expect([model.getSnapshot().platform, model.getSnapshot().openedAt]).toEqual(['starting', STARTUP_POLL_MS * 200])
    expect(STARTUP_POLL_MS * 200).toBeGreaterThan(STARTUP_SLOW_MS)
    expect(crumbs).toEqual([])
    await timers.advance(STARTUP_SLOW_MS)
    expect(crumbs).toHaveLength(1)
  })

  test('TIM-4: taken out of the line it is stopped, with Start; a refusal is thrown for the card', async () => {
    const waits = { ...inState('stopped'), line: inLine().line } as Workspace
    const calls: string[] = []
    let refuse = false
    const model = new WorkspaceStartup({ client: { call: (async (id: string) => {
      calls.push(id)
      if (refuse) throw new PlatformApiError({ status: 409, code: 'conflict' as never, message: 'x', routeId: id })
      return { workspace: id === 'workspaces.stop' ? inState('stopped') : waits }
    }) as AgentsClient['call'] }, orgId: IDS.acme, workspaceId: WS.id, setTimer: () => 0, clearTimer: () => {} })
    await model.start()
    refuse = true
    await expect(model.leaveLine()).rejects.toThrow()
    expect(model.getSnapshot().platform).toBe('waits')
    refuse = false
    await model.leaveLine()
    expect([model.getSnapshot().platform, calls]).toEqual(['stopped', ['workspaces.get', 'workspaces.stop', 'workspaces.stop']])
  })

  test('polls workspaces.get every 2 s through pending, provisioning and starting, and stops once running', async () => {
    const { model, timers, p, seen } = startup([inState('pending'), inState('provisioning'), inState('starting'), inState('running')])
    await model.start()
    expect(p.calls[0]).toEqual({ id: 'workspaces.get', input: { params: { orgId: IDS.acme, workspaceId: WS.id } } })
    expect(model.getSnapshot().platform).toBe('starting')
    expect(timers.planned()).toEqual([STARTUP_POLL_MS])
    await timers.advance(STARTUP_POLL_MS)
    expect(model.getSnapshot().workspace?.state).toBe('provisioning')
    await timers.advance(STARTUP_POLL_MS)
    expect(model.getSnapshot().workspace?.state).toBe('starting')
    await timers.advance(STARTUP_POLL_MS)
    expect(model.getSnapshot().platform).toBe('running')
    expect(timers.planned()).toEqual([])
    await timers.advance(60_000)
    expect(p.calls).toHaveLength(4)
    // Every answer also goes to the Agents cache
    expect(seen.map(w => w.state)).toEqual(['pending', 'provisioning', 'starting', 'running'])
  })

  test('failed: its reason stays shown, Try again starts it and it is read every 2 s again', async () => {
    const { model, timers, p } = startup([inState('failed', { stateReason: 'start_timeout' }), inState('starting'), inState('running')])
    await model.start()
    expect(model.getSnapshot().platform).toBe('failed')
    expect(model.getSnapshot().workspace?.stateReason).toBe('start_timeout')
    expect(timers.planned()).toEqual([STARTUP_SETTLED_POLL_MS])
    p.setStart(inState('pending'))
    await model.startWorkspace()
    expect(p.calls.at(-1)).toEqual({ id: 'workspaces.start', input: { params: { orgId: IDS.acme, workspaceId: WS.id } } })
    expect(model.getSnapshot()).toMatchObject({ platform: 'starting', acting: false })
    await timers.advance(STARTUP_POLL_MS)
    await timers.advance(STARTUP_POLL_MS)
    expect(model.getSnapshot().platform).toBe('running')
  })

  test('opening a stopped workspace starts it: what the page hears of it shows, and polling resumes', async () => {
    const at = (state: WorkspaceState, seconds: number) => inState(state, { stateChangedAt: new Date(Date.UTC(2026, 11, 24, 8, 0, seconds)).toISOString() })
    const { model, timers, p } = startup([at('stopped', 0), at('starting', 1), at('running', 9)])
    await model.start()
    expect(model.getSnapshot().platform).toBe('stopped')
    model.seen(at('starting', 1))
    expect(model.getSnapshot().platform).toBe('starting')
    // the answer to Stop or an older read that comes late does not take it back
    model.seen(at('stopped', 0))
    expect(model.getSnapshot().platform).toBe('starting')
    await timers.advance(STARTUP_POLL_MS * 2)
    expect(model.getSnapshot().platform).toBe('running')
    expect(p.calls.map(c => c.id)).toEqual(['workspaces.get', 'workspaces.get', 'workspaces.get'])
    // another workspace's answer is not this view's
    model.seen({ ...at('failed', 20), id: IDS.acme })
    expect(model.getSnapshot().platform).toBe('running')
  })

  test('a stopped or failed workspace is read on: somebody else may start it', async () => {
    for (const settled of ['stopped', 'failed'] as const) {
      const { model, timers } = startup([inState(settled), inState(settled), inState('starting'), inState('running')])
      await model.start()
      expect(timers.planned()).toEqual([STARTUP_SETTLED_POLL_MS])
      await timers.advance(STARTUP_SETTLED_POLL_MS)
      expect(model.getSnapshot().platform).toBe(settled)
      await timers.advance(STARTUP_SETTLED_POLL_MS + STARTUP_POLL_MS)
      expect(model.getSnapshot().platform).toBe('running')
      expect(timers.planned()).toEqual([])
    }
  })

  test('stopped offers Start; deleting, deleted or desired deleted is gone', () => {
    expect(platformPhaseOf({ state: 'stopped', desiredState: 'stopped' })).toBe('stopped')
    expect(platformPhaseOf({ state: 'stopping', desiredState: 'stopped' })).toBe('starting')
    expect(platformPhaseOf({ state: 'deleting', desiredState: 'deleted' })).toBe('gone')
    expect(platformPhaseOf({ state: 'running', desiredState: 'deleted' })).toBe('gone')
    expect(platformPhaseOf({ state: 'deleted', desiredState: 'deleted' })).toBe('gone')
  })

  test('a 404 is gone and stops polling', async () => {
    const { model, timers } = startup([inState('pending'), gone()])
    await model.start()
    await timers.advance(STARTUP_POLL_MS)
    expect(model.getSnapshot().platform).toBe('gone')
    expect(timers.planned()).toEqual([])
  })

  test('a failed read shows the problem and keeps polling; the next success clears it', async () => {
    const { model, timers } = startup([unavailable(), inState('running')])
    await model.start()
    expect(model.getSnapshot()).toMatchObject({ platform: 'loading', platformProblem: { key: 'web.common.unexpectedWithId', values: { requestId: 'req_7' } } })
    expect(timers.planned()).toEqual([STARTUP_POLL_MS])
    await timers.advance(STARTUP_POLL_MS)
    expect(model.getSnapshot()).toMatchObject({ platform: 'running', platformProblem: null })
  })

  test('a quota refusal on Start says which limit, with the usage link', async () => {
    const { model, p } = startup([inState('stopped')])
    await model.start()
    p.setStart(new PlatformApiError({ status: 402, code: 'quota_exceeded', message: 'x', routeId: 'workspaces.start', details: { limitKey: 'runners.running.max', limit: 1, used: 1 } }))
    await model.startWorkspace()
    expect(model.getSnapshot().actionProblem).toEqual({ key: 'cloud.agents.quota.running', values: { limit: 1, used: 1, limitKey: 'runners.running.max' }, usageLink: true })
    expect(model.getSnapshot().platform).toBe('stopped')
  })

  test('the cloud.runner.wake kill switch on Start shows web.flags.disabled', async () => {
    const { model, p } = startup([inState('stopped')])
    await model.start()
    p.setStart(new PlatformApiError({ status: 403, code: 'feature_disabled', message: 'x', routeId: 'workspaces.start', details: { flag: 'cloud.runner.wake' } }))
    await model.startWorkspace()
    expect(model.getSnapshot().actionProblem).toEqual({ key: 'web.flags.disabled' })
  })

  test('still not running after 5 minutes: one workspace_startup_slow breadcrumb with the id and the last state, no names', async () => {
    const { model, timers, crumbs } = startup([inState('provisioning')])
    await model.start()
    await timers.advance(STARTUP_SLOW_MS - STARTUP_POLL_MS)
    expect(crumbs).toEqual([])
    await timers.advance(STARTUP_POLL_MS * 10)
    expect(crumbs).toEqual([{ category: 'agents', message: 'workspace_startup_slow', data: { workspaceId: WS.id, state: 'provisioning' } }])
    expect(JSON.stringify(crumbs)).not.toContain('img')
  })

  test('a fast start leaves no breadcrumb; dispose stops polling', async () => {
    const { model, timers, crumbs } = startup([inState('starting')])
    await model.start()
    await timers.advance(STARTUP_POLL_MS * 3)
    model.dispose()
    expect(timers.planned()).toEqual([])
    await timers.advance(STARTUP_SLOW_MS)
    expect(crumbs).toEqual([])
  })
})

describe('runner phase (RUN-03)', () => {
  test('get-status once the runner is attached, then the pushes: checking out, ready', async () => {
    const hello = repo('hello-world', 'cloning')
    const r = fakeRunner({ [CH.GET_STATUS]: () => ({ repositories: [hello], tokenExpiresAt: null }), [CH.GET_TRUST_SUMMARY]: (path) => summary(path as string, 'sha-1') })
    const { model } = startup([inState('running')])
    await model.start()
    await model.attachRunner(r.runner)
    expect(r.calls[0]).toEqual({ channel: CH.GET_STATUS, args: [] })
    expect(model.getSnapshot().repositories?.map(x => x.state)).toEqual(['cloning'])
    r.push({ repositories: [{ ...hello, state: 'ready' }], tokenExpiresAt: null } satisfies CloudWorkspaceStatus)
    await settle()
    expect(model.getSnapshot().repositories?.map(x => x.state)).toEqual(['ready'])
    // Ready and untrusted: its summary is read
    expect(r.calls.at(-1)).toEqual({ channel: CH.GET_TRUST_SUMMARY, args: [hello.path] })
  })

  test('two repositories are both shown, in the order of the status', async () => {
    const r = fakeRunner({ [CH.GET_STATUS]: () => ({ repositories: [repo('hello-world', 'cloning'), repo('specs-demo', 'cloning')], tokenExpiresAt: null }) })
    const { model } = startup([inState('running')])
    await model.start()
    await model.attachRunner(r.runner)
    expect(model.getSnapshot().repositories?.map(x => x.nameWithOwner)).toEqual(['e2e-abc123/hello-world', 'e2e-abc123/specs-demo'])
  })

  test('a failed checkout keeps its error; Try again syncs and reaches ready', async () => {
    const failed = repo('hello-world', 'failed', { error: { code: 'auth_failed', message: 'fatal: Authentication failed' } })
    const r = fakeRunner({
      [CH.GET_STATUS]: () => ({ repositories: [failed], tokenExpiresAt: null }),
      [CH.SYNC_REPOSITORIES]: () => ({ repositories: [{ ...failed, state: 'ready', error: undefined, trusted: { by: 'u', at: '2026-11-30T00:00:00.000Z', commitSha: 'abc' } }], tokenExpiresAt: null }),
    })
    const { model } = startup([inState('running')])
    await model.start()
    await model.attachRunner(r.runner)
    expect(model.getSnapshot().repositories?.[0]?.error?.code).toBe('auth_failed')
    await model.syncRepositories()
    expect(r.calls.map(c => c.channel)).toContain(CH.SYNC_REPOSITORIES)
    expect(model.getSnapshot().repositories?.[0]?.state).toBe('ready')
    expect(allReady(model.getSnapshot().repositories)).toBe(true)
  })

  test('a runner that refuses get-status shows a problem; malformed pushes are ignored', async () => {
    const r = fakeRunner({ [CH.GET_STATUS]: () => { throw Object.assign(new Error('no'), { code: 'FORBIDDEN_ROLE' }) } })
    const { model } = startup([inState('running')])
    await model.start()
    await model.attachRunner(r.runner)
    expect(model.getSnapshot().runnerProblem).toEqual({ key: 'cloud.common.notAllowed' })
    r.push({ repositories: 'not a list' })
    r.push(null)
    r.push({ repositories: [{ path: 1 }] })
    await settle()
    expect(model.getSnapshot().repositories).toBeNull()
  })

  test('attaching another runner (a reconnect) drops the old push listener; null detaches', async () => {
    const one = fakeRunner({ [CH.GET_STATUS]: () => ({ repositories: [], tokenExpiresAt: null }) })
    const two = fakeRunner({ [CH.GET_STATUS]: () => ({ repositories: [], tokenExpiresAt: null }) })
    const { model } = startup([inState('running')])
    await model.start()
    await model.attachRunner(one.runner)
    expect(one.listening()).toBe(1)
    await model.attachRunner(two.runner)
    expect(one.listening()).toBe(0)
    expect(two.listening()).toBe(1)
    await model.attachRunner(null)
    expect(two.listening()).toBe(0)
  })
})

describe('trust phase (RUN-05)', () => {
  const hello = repo('hello-world', 'ready')

  function trusting(trustHandler: (path: unknown, sha: unknown) => unknown, summaries: string[] = ['sha-1', 'sha-2']) {
    let reads = 0
    const r = fakeRunner({
      [CH.GET_STATUS]: () => ({ repositories: [hello], tokenExpiresAt: null }),
      [CH.GET_TRUST_SUMMARY]: (path) => summary(path as string, summaries[Math.min(reads++, summaries.length - 1)]!),
      [CH.TRUST_REPOSITORY]: trustHandler,
    })
    return r
  }

  test('reads the summary of each ready, untrusted checkout, and trusts with the headSha of the summary shown', async () => {
    const r = trusting((path, sha) => summary(path as string, sha as string, { trusted: { by: 'owner', at: '2026-11-30T00:00:00.000Z', commitSha: sha as string } }))
    const { model } = startup([inState('running')])
    await model.start()
    await model.attachRunner(r.runner)
    expect(model.getSnapshot().trust[hello.path]?.summary?.headSha).toBe('sha-1')
    await model.trust(hello.path)
    expect(r.calls.filter(c => c.channel === CH.TRUST_REPOSITORY)).toEqual([{ channel: CH.TRUST_REPOSITORY, args: [hello.path, 'sha-1'] }])
    expect(model.getSnapshot().repositories?.[0]?.trusted?.commitSha).toBe('sha-1')
    expect(needsTrust(model.getSnapshot().repositories![0]!)).toBe(false)
    expect(allReady(model.getSnapshot().repositories)).toBe(true)
  })

  test('a moved checkout: cloud.trust.changed, the summary is read again, and nothing is trusted by itself', async () => {
    const r = trusting(() => { throw Object.assign(new Error('The checkout moved'), { code: 'TRUST_STALE_HEAD' }) })
    const { model } = startup([inState('running')])
    await model.start()
    await model.attachRunner(r.runner)
    await model.trust(hello.path)
    const view = model.getSnapshot().trust[hello.path]!
    expect(view.changed).toBe(true)
    expect(view.trusting).toBe(false)
    expect(view.summary?.headSha).toBe('sha-2')
    expect(r.calls.filter(c => c.channel === CH.TRUST_REPOSITORY)).toHaveLength(1)
    expect(r.calls.filter(c => c.channel === CH.GET_TRUST_SUMMARY)).toHaveLength(2)
    expect(model.getSnapshot().repositories?.[0]?.trusted).toBeNull()
    expect(words['cloud.trust.changed']).toBe('The repository changed. Review what it loads again.')
  })

  test('after a reload the person trusts again, with the new headSha', async () => {
    let first = true
    const r = trusting((path, sha) => {
      if (first) {
        first = false
        throw Object.assign(new Error('moved'), { code: 'TRUST_STALE_HEAD' })
      }
      return summary(path as string, sha as string, { trusted: { by: 'owner', at: '2026-11-30T00:00:00.000Z', commitSha: sha as string } })
    })
    const { model } = startup([inState('running')])
    await model.start()
    await model.attachRunner(r.runner)
    await model.trust(hello.path)
    await model.trust(hello.path)
    expect(r.calls.filter(c => c.channel === CH.TRUST_REPOSITORY).map(c => c.args[1])).toEqual(['sha-1', 'sha-2'])
  })

  test("someone who is not the owner is refused by the runner, and the checkout stays untrusted", async () => {
    const r = trusting(() => { throw Object.assign(new Error('owner only'), { code: 'FORBIDDEN_ROLE' }) })
    const { model } = startup([inState('running', { myAccess: 'editor' })])
    await model.start()
    await model.attachRunner(r.runner)
    await model.trust(hello.path)
    expect(model.getSnapshot().trust[hello.path]?.problem).toEqual({ key: 'cloud.common.notAllowed' })
    expect(model.getSnapshot().repositories?.[0]?.trusted).toBeNull()
  })

  test('a second press while the first trust is in flight sends nothing', async () => {
    let release!: (v: unknown) => void
    const r = trusting(() => new Promise(resolve => (release = resolve)))
    const { model } = startup([inState('running')])
    await model.start()
    await model.attachRunner(r.runner)
    const first = model.trust(hello.path)
    await model.trust(hello.path)
    release(summary(hello.path, 'sha-1', { trusted: { by: 'o', at: '2026-11-30T00:00:00.000Z', commitSha: 'sha-1' } }))
    await first
    expect(r.calls.filter(c => c.channel === CH.TRUST_REPOSITORY)).toHaveLength(1)
  })

  test('a checkout already trusted needs no summary', async () => {
    const r = fakeRunner({ [CH.GET_STATUS]: () => ({ repositories: [{ ...hello, trusted: { by: 'o', at: '2026-11-30T00:00:00.000Z', commitSha: 'x' } }], tokenExpiresAt: null }) })
    const { model } = startup([inState('running')])
    await model.start()
    await model.attachRunner(r.runner)
    expect(r.calls.map(c => c.channel)).toEqual([CH.GET_STATUS])
    expect(allReady(model.getSnapshot().repositories)).toBe(true)
  })

  test('a summary read that fails can be retried', async () => {
    let fail = true
    const r = fakeRunner({
      [CH.GET_STATUS]: () => ({ repositories: [hello], tokenExpiresAt: null }),
      [CH.GET_TRUST_SUMMARY]: (path) => {
        if (fail) throw Object.assign(new Error('x'), { code: 'HANDLER_ERROR' })
        return summary(path as string, 'sha-1')
      },
    })
    const { model } = startup([inState('running')])
    await model.start()
    await model.attachRunner(r.runner)
    expect(model.getSnapshot().trust[hello.path]?.problem).toEqual({ key: 'cloud.trust.runnerError' })
    fail = false
    await model.reloadSummary(hello.path)
    expect(model.getSnapshot().trust[hello.path]).toMatchObject({ problem: null, summary: { headSha: 'sha-1' } })
  })
})

describe('helpers', () => {
  test('a workspace opened with a failed checkout is not asked about again in this tab, until something about its checkouts changes', () => {
    const kept = new Map<string, string>()
    const storage = { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => void kept.set(key, value) }
    const t = { by: 'o', at: '2026-11-30T00:00:00.000Z', commitSha: 'x' }
    const now = [repo('a', 'ready', { trusted: t }), repo('b', 'failed'), repo('c', 'ready')]
    expect(openedAsItIs(storage, 'ws-1', now)).toBe(false)
    rememberOpened(storage, 'ws-1', now)
    expect(openedAsItIs(storage, 'ws-1', [now[2]!, now[1]!, now[0]!])).toBe(true)
    expect(openedAsItIs(storage, 'ws-2', now)).toBe(false)
    // The failed one is there now and waits for trust; a trusted one lost it; no answer yet
    expect(openedAsItIs(storage, 'ws-1', [now[0]!, repo('b', 'ready'), now[2]!])).toBe(false)
    expect(openedAsItIs(storage, 'ws-1', [repo('a', 'ready'), now[1]!, now[2]!])).toBe(false)
    expect(openedAsItIs(storage, 'ws-1', null)).toBe(false)
    expect(openedAsItIs(null, 'ws-1', now)).toBe(false)
  })

  test('allReady needs at least one checkout, every one ready and trusted', () => {
    const t = { by: 'o', at: '2026-11-30T00:00:00.000Z', commitSha: 'x' }
    expect(allReady(null)).toBe(false)
    expect(allReady([])).toBe(false)
    expect(allReady([repo('a', 'ready', { trusted: t }), repo('b', 'cloning')])).toBe(false)
    expect(allReady([repo('a', 'ready', { trusted: t }), repo('b', 'ready', { trusted: null })])).toBe(false)
    // Trust is asked in the app: the workspace opens once everything is there
    expect(allCheckedOut([repo('a', 'ready', { trusted: t }), repo('b', 'ready', { trusted: null })])).toBe(true)
    for (const not of [null, [], [repo('a', 'ready'), repo('b', 'cloning')], [repo('a', 'failed')]]) expect(allCheckedOut(not)).toBe(false)
    expect(allReady([repo('a', 'ready', { trusted: t }), repo('b', 'ready', { trusted: t })])).toBe(true)
  })

  test('runner answers are checked before they are shown', () => {
    expect(isWorkspaceStatus({ repositories: [repo('a', 'ready')], tokenExpiresAt: null })).toBe(true)
    expect(isWorkspaceStatus({ repositories: [{ nameWithOwner: 'a/b' }] })).toBe(false)
    expect(isWorkspaceStatus('x')).toBe(false)
    expect(isTrustSummary(summary('/p', 'sha'))).toBe(true)
    expect(isTrustSummary({ path: '/p' })).toBe(false)
  })

  test('runner refusals have words', () => {
    for (const code of ['FORBIDDEN_ROLE', 'AUTH_FAILED', 'TRUST_STALE_HEAD', 'TRUST_OUTSIDE_LINKS', 'HANDLER_ERROR', undefined]) {
      expect(words[runnerProblem(code ? { code } : new Error('x')).key]).toBeString()
    }
  })
})
