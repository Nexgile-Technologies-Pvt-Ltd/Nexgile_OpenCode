/**
 * WEB-05 step 3: the workspace page's watch over its runner connection (host/connectors/connection-watch.ts), with a
 * fake client, platform and clock. Each close code's handling, the runs of closes that end on a stable connection,
 * the holds that keep the client from reconnecting behind a screen, and the platform questions of 4102 and of a
 * refused upgrade.
 */
import { describe, expect, test } from 'bun:test'
import { PlatformApiError, type Workspace } from '@nexgile/platform-client'
import { RESTING_CLOSE_REASON } from '@nexgile/shared/protocol'
import type { TransportConnectionState } from '@nexgile/app-ui/transport/client'
import type { AgentsClient } from '../../../cloud/agents/workspaces-store'
import { inLine, workspace } from '../../../cloud/agents/__tests__/fixtures'
import { ERROR_AFTER_CLOSES, LIMITED_AFTER_CLOSES, MACHINE_AWAY_RETRY_MS, STABLE_AFTER_MS, START_AT_MOST_EVERY_MS, WAKING_RETRY_AFTER_MS } from '../close-codes'
import { ConnectionWatch, type WatchedClient } from '../connection-watch'

const ORG = '11111111-1111-4111-8111-111111111111'

function fakeClient() {
  let listener: ((state: TransportConnectionState) => void) | null = null
  const log: string[] = []
  let holds = 0
  const client: WatchedClient = {
    onConnectionStateChanged(l) {
      listener = l
      return () => {
        listener = null
      }
    },
    reconnectNow: () => log.push('reconnectNow'),
    pauseSocket: () => log.push('pauseSocket'),
    destroy: () => log.push('destroy'),
    hold: () => {
      holds += 1
      log.push('hold')
    },
    release: () => {
      holds -= 1
      log.push('release')
    },
  }
  const emit = (status: TransportConnectionState['status'], lastClose?: { code?: number; reason?: string }) =>
    listener?.({ mode: 'remote', status, url: 'wss://app.example.test/rpc', attempt: 1, updatedAt: 0, ...(lastClose ? { lastClose } : {}) })
  return {
    client,
    log,
    get holds() {
      return holds
    },
    get subscribed() {
      return listener !== null
    },
    count: (entry: string) => log.filter(e => e === entry).length,
    emit,
    connected: () => emit('connected'),
    /** A close of a socket that had opened (`disconnected`) or never did (`failed`), then the client's next attempt. */
    closed(code: number | undefined, opened = true, reason?: string) {
      emit(opened ? 'disconnected' : 'failed', { code, ...(reason ? { reason } : {}) })
      emit('reconnecting')
    },
  }
}

function fakeClock() {
  let now = 1_000_000
  let next = 0
  const timers = new Map<number, { at: number; fn: () => void }>()
  return {
    now: () => now,
    setTimer: (fn: () => void, ms: number) => {
      next += 1
      timers.set(next, { at: now + ms, fn })
      return next
    },
    clearTimer: (handle: unknown) => {
      timers.delete(handle as number)
    },
    advance(ms: number) {
      now += ms
      for (const [handle, timer] of [...timers].sort((a, b) => a[1].at - b[1].at)) {
        if (timer.at > now) continue
        timers.delete(handle)
        timer.fn()
      }
    },
    get pending() {
      return timers.size
    },
  }
}

type Answer = unknown | Error | Promise<unknown>

/** The platform answers each route from its queue (the last answer repeats); a route with no queue throws. */
function fakePlatform(answers: Partial<Record<'me.get' | 'workspaces.get' | 'workspaces.start', Answer[]>> = {}) {
  const calls: string[] = []
  const used: Record<string, number> = {}
  const client: AgentsClient = {
    call: (async (id: string) => {
      calls.push(id)
      const queue = answers[id as keyof typeof answers]
      if (!queue) throw new Error(`unexpected call ${id}`)
      const index = used[id] ?? 0
      used[id] = index + 1
      const answer = await queue[Math.min(index, queue.length - 1)]
      if (answer instanceof Error) throw answer
      return answer
    }) as AgentsClient['call'],
  }
  return { client, calls }
}

function apiError(status: number, code: string): PlatformApiError {
  return new PlatformApiError({ status, code: code as never, message: `${status} ${code}` })
}

const got = (ws: Workspace) => ({ workspace: ws })

async function settle() {
  for (let i = 0; i < 20; i++) await Promise.resolve()
  await new Promise(resolve => setTimeout(resolve, 0))
}

function setup(answers: Parameters<typeof fakePlatform>[0] = {}) {
  const client = fakeClient()
  const clock = fakeClock()
  const platform = fakePlatform(answers)
  const reports: Array<{ error: unknown; tags?: Record<string, string> }> = []
  const crumbs: Array<{ category: string; message: string; data?: Record<string, string | number> }> = []
  const seen: Workspace[] = []
  const watch = new ConnectionWatch({
    client: client.client,
    platform: platform.client,
    orgId: ORG,
    workspaceId: '22222222-2222-4222-8222-222222222222',
    now: clock.now,
    setTimer: clock.setTimer,
    clearTimer: clock.clearTimer,
    crash: {
      captureException: (error, context) => reports.push({ error, tags: context?.tags }),
      addBreadcrumb: crumb => crumbs.push(crumb),
    },
    onWorkspace: ws => seen.push(ws),
  })
  const screen = () => watch.getSnapshot().screen
  return { watch, client, clock, platform, reports, crumbs, seen, screen }
}

describe('TIM-4: a workspace that waits in line for its start', () => {
  test('the gateway asked for it and all are busy: the page shows its place, and connects again when the view says that it runs', async () => {
    const { watch, client, screen, platform } = setup({ 'workspaces.get': [got(inLine({ stateReason: 'idle' }))] })
    client.connected()
    client.closed(4101)
    await settle()
    expect([screen(), client.holds, platform.calls]).toEqual(['line', 1, ['workspaces.get']])
    watch.retry()
    expect([screen(), client.holds, client.count('reconnectNow')]).toEqual(['none', 0, 1])
  })

  test('one that fell asleep is started by this tab and waits; somebody else stopped or a failed one that waits shows its place too', async () => {
    const asleep = setup({ 'workspaces.get': [got(workspace({ state: 'stopped', stateReason: 'idle' }))], 'workspaces.start': [got(inLine({ stateReason: 'idle' }))] })
    asleep.client.closed(4102)
    await settle()
    expect([asleep.screen(), asleep.client.holds, asleep.platform.calls]).toEqual(['line', 1, ['workspaces.get', 'workspaces.start']])
    for (const ws of [inLine({ stateReason: 'api_stop' }), inLine({ state: 'failed', stateReason: 'provider_error' })]) {
      const other = setup({ 'workspaces.get': [got(ws)] })
      other.client.closed(4102)
      await settle()
      expect([other.screen(), other.platform.calls]).toEqual(['line', ['workspaces.get']])
    }
  })

  test('one that began, found no free machine and waits again says so, although it was being woken', async () => {
    const { client, screen } = setup({ 'workspaces.get': [got(workspace({ state: 'starting', stateReason: 'idle' })), got(inLine({ stateReason: 'idle' }))] })
    client.connected()
    client.closed(4101)
    await settle()
    expect(screen()).toBe('waking')
    client.closed(4101)
    await settle()
    expect(screen()).toBe('line')
  })
})

test('a page that is not looked at keeps its connection for five seconds, and its rests do not count as transport failures', () => {
  const { watch, client, clock, screen } = setup()
  client.connected()
  const resume = watch.letRest()
  expect(client.holds).toBe(1)
  clock.advance(1000)
  resume()
  clock.advance(5000)
  expect(client.holds).toBe(0)
  expect(client.count('pauseSocket')).toBe(0)
  for (let n = 0; n <= ERROR_AFTER_CLOSES; n++) {
    const show = watch.letRest()
    clock.advance(5000)
    expect(client.count('pauseSocket')).toBe(n + 1)
    client.closed(1006, true, RESTING_CLOSE_REASON)
    expect(watch.getSnapshot().closesInRow).toBe(0)
    show()
    expect(client.holds).toBe(0)
    client.connected()
  }
  expect(screen()).toBe('none')
  watch.dispose()
})

describe('ConnectionWatch: close codes', () => {
  test('4101: Waking the workspace; Retry after 3 minutes; connected clears it', () => {
    const { client, clock, screen, watch } = setup()
    client.connected()
    client.closed(4101)
    expect(screen()).toBe('waking')
    // More 4101s while waking keep the first start time
    clock.advance(WAKING_RETRY_AFTER_MS - 1)
    client.closed(4101)
    expect(screen()).toBe('waking')
    clock.advance(1)
    expect(screen()).toBe('wakingSlow')
    expect(client.count('hold')).toBe(0)

    watch.retry()
    expect(screen()).toBe('waking')
    expect(client.count('reconnectNow')).toBe(1)
    clock.advance(WAKING_RETRY_AFTER_MS)
    expect(screen()).toBe('wakingSlow')
    client.connected()
    expect(screen()).toBe('none')
  })

  test('4101 says what had stopped the workspace: its runner ended, it fell asleep, or nothing is known', async () => {
    const running = workspace({ state: 'running', stateReason: 'ready' })
    const crashed = workspace({ id: running.id, state: 'starting', stateReason: 'crash_restart' })
    const { client, watch } = setup({ 'workspaces.get': [got(running), got(crashed), got(running)] })
    const why = () => watch.getSnapshot().wakingAfter
    client.connected()
    client.closed(4101)
    await settle()
    // The platform has not seen the crash yet
    expect([watch.getSnapshot().screen, why()]).toEqual(['waking', null])
    client.closed(4101)
    await settle()
    expect(why()).toBe('crash')
    client.connected()
    await settle()
    expect([watch.getSnapshot().screen, why()]).toEqual(['none', null])

    for (const [stateReason, after] of [['connect', 'sleep'], ['idle', 'sleep'], ['api_start', null], ['provisioned', null]] as const) {
      const other = setup({ 'workspaces.get': [got(workspace({ state: 'starting', stateReason }))] })
      other.client.connected()
      other.client.closed(4101)
      await settle()
      expect([stateReason, other.watch.getSnapshot().wakingAfter]).toEqual([stateReason, after])
    }
  })

  test('4106: no more reconnects, the sign-in screen', () => {
    const { client, screen, platform } = setup()
    client.connected()
    client.closed(4106)
    expect(screen()).toBe('signIn')
    expect(client.log).toEqual(['destroy'])
    expect(platform.calls).toEqual([])
  })

  test('4104: no more reconnects, the protocol error screen, one crash report tagged workspace', () => {
    const { client, screen, reports, watch } = setup()
    client.connected()
    client.closed(4104)
    expect(screen()).toBe('protocolError')
    expect(client.log).toEqual(['destroy'])
    client.closed(4104)
    expect(reports).toHaveLength(1)
    expect(reports[0]!.tags).toEqual({ area: 'workspace' })
    expect(String((reports[0]!.error as Error).message)).toContain('protocol_violation')
    expect(watch.getSnapshot().lastCloseCode).toBe(4104)
  })

  for (const [code, other] of [[4105, 4107], [4107, 4105]] as const) {
    test(`${code}: the shared app's backoff until ${LIMITED_AFTER_CLOSES} in a row (with ${other}), then "limited" held until Retry`, () => {
      const { client, screen, watch } = setup()
      client.connected()
      for (let i = 1; i < LIMITED_AFTER_CLOSES; i++) {
        client.closed(i % 2 ? code : other)
        expect(screen()).toBe('none')
      }
      expect(client.log).toEqual([])
      client.closed(code)
      expect(screen()).toBe('limited')
      expect(watch.getSnapshot().closesInRow).toBe(LIMITED_AFTER_CLOSES)
      expect(client.holds).toBe(1)
      // Another close while held does not hold twice
      client.closed(code)
      expect(client.holds).toBe(1)

      watch.retry()
      expect(screen()).toBe('none')
      expect(client.holds).toBe(0)
      expect(client.count('reconnectNow')).toBe(1)
      expect(watch.getSnapshot().closesInRow).toBe(0)
    })
  }

  test('a connection that stays up 10 s ends the run; a shorter one does not', () => {
    const { client, clock, screen } = setup()
    for (let i = 0; i < LIMITED_AFTER_CLOSES - 1; i++) client.closed(4105)
    client.connected()
    clock.advance(STABLE_AFTER_MS - 1)
    client.closed(4105)
    expect(screen()).toBe('limited')

    const fresh = setup()
    for (let i = 0; i < LIMITED_AFTER_CLOSES - 1; i++) fresh.client.closed(4105)
    fresh.client.connected()
    fresh.clock.advance(STABLE_AFTER_MS)
    expect(fresh.watch.getSnapshot().closesInRow).toBe(0)
    fresh.client.closed(4105)
    expect(fresh.screen()).toBe('none')
    expect(fresh.watch.getSnapshot().closesInRow).toBe(1)
  })

  test('4103 before the first connection: the runner still gets the repositories, so the start goes on; Retry after 3 minutes', () => {
    const { client, clock, screen } = setup()
    for (let i = 0; i < ERROR_AFTER_CLOSES + 2; i++) client.closed(4103)
    expect(screen()).toBe('waking')
    expect([client.count('hold'), client.count('reconnectNow')]).toEqual([0, 0])
    clock.advance(WAKING_RETRY_AFTER_MS)
    expect(screen()).toBe('wakingSlow')
    client.connected()
    expect(screen()).toBe('none')
    // from then on a close is a dropped connection
    client.closed(4103)
    expect(screen()).toBe('none')
    expect(client.count('reconnectNow')).toBe(1)
  })

  test('4103: reconnect at once each time; the 10th in a row shows the error screen held, with no reconnect', () => {
    const { client, screen, watch } = setup()
    client.connected()
    for (let i = 1; i < ERROR_AFTER_CLOSES; i++) client.closed(4103)
    expect(screen()).toBe('none')
    expect(client.count('reconnectNow')).toBe(ERROR_AFTER_CLOSES - 1)
    client.closed(4103)
    expect(screen()).toBe('error')
    expect(client.count('reconnectNow')).toBe(ERROR_AFTER_CLOSES - 1)
    expect(client.holds).toBe(1)
    watch.retry()
    expect(client.holds).toBe(0)
    expect(screen()).toBe('none')
  })

  test('a code of no gateway row, or 1006 after opening: the client’s own reconnect, the error screen after 10', () => {
    const { client, screen } = setup()
    client.connected()
    for (let i = 1; i < ERROR_AFTER_CLOSES; i++) client.closed(i % 2 ? 1011 : 1006)
    expect(screen()).toBe('none')
    expect(client.log).toEqual([])
    client.closed(1000)
    expect(screen()).toBe('error')
  })

  test('a run of one kind does not carry into the other', () => {
    const { client, screen, watch } = setup()
    client.connected()
    for (let i = 1; i < LIMITED_AFTER_CLOSES; i++) client.closed(4105)
    client.closed(4103)
    expect(watch.getSnapshot().closesInRow).toBe(1)
    client.closed(4105)
    expect(screen()).toBe('none')
    expect(watch.getSnapshot().closesInRow).toBe(1)
  })

  test('4108: nothing but the client’s reconnect', () => {
    const { client, screen, watch, platform } = setup()
    client.connected()
    for (let i = 0; i < ERROR_AFTER_CLOSES + 2; i++) client.closed(4108)
    expect(screen()).toBe('none')
    expect(client.log).toEqual([])
    expect(platform.calls).toEqual([])
    expect(watch.getSnapshot().closesInRow).toBe(0)
  })

  test('each close leaves a breadcrumb with its code and handling (never a report)', () => {
    const { client, crumbs, reports } = setup()
    client.closed(4105)
    client.closed(1006, true)
    expect(crumbs).toEqual([
      { category: 'cloud-connect', message: 'closed 4105', data: { handling: 'limited', key: 'rate_limited' } },
      { category: 'cloud-connect', message: 'closed 1006', data: { handling: 'reconnect' } },
    ])
    expect(reports).toEqual([])
  })

  test('a state that repeats the close (no new attempt between) is one close', () => {
    const { client, watch } = setup()
    client.connected()
    client.emit('disconnected', { code: 4105 })
    client.emit('disconnected', { code: 4105 })
    client.emit('failed', { code: 4105 })
    expect(watch.getSnapshot().closesInRow).toBe(1)
    client.emit('connecting')
    client.emit('failed', { code: 4105 })
    expect(watch.getSnapshot().closesInRow).toBe(2)
  })
})

describe('ConnectionWatch: 4102 asks the platform', () => {
  test('stopped: started once and Waking the workspace; a second 4102 within 10 minutes starts nothing', async () => {
    const stopped = workspace({ state: 'stopped' })
    const starting = workspace({ id: stopped.id, state: 'starting', desiredState: 'running' })
    const { client, clock, screen, platform, seen } = setup({ 'workspaces.get': [got(stopped)], 'workspaces.start': [got(starting)] })
    client.connected()
    client.closed(4102)
    // The client waits while the platform is asked
    expect(client.holds).toBe(1)
    await settle()
    expect(screen()).toBe('waking')
    expect(platform.calls).toEqual(['workspaces.get', 'workspaces.start'])
    expect(seen).toEqual([stopped, starting])
    expect(client.holds).toBe(0)

    client.closed(4102)
    await settle()
    expect(platform.calls.filter(c => c === 'workspaces.start')).toHaveLength(1)

    clock.advance(START_AT_MOST_EVERY_MS)
    client.closed(4102)
    await settle()
    expect(platform.calls.filter(c => c === 'workspaces.start')).toHaveLength(2)
  })

  test('stopping: no start (the platform is still stopping it), Waking the workspace', async () => {
    const { client, screen, platform } = setup({ 'workspaces.get': [got(workspace({ state: 'stopping' }))] })
    client.closed(4102)
    await settle()
    expect(screen()).toBe('waking')
    expect(platform.calls).toEqual(['workspaces.get'])
  })

  test('stopped by a person, or by a rule: held on the stopped view, nothing starts it again; its Start brings the page back', async () => {
    for (const stateReason of ['api_stop', 'quota', 'suspended', 'owner_left']) {
      for (const state of ['stopping', 'stopped'] as const) {
        const { client, screen, platform, watch } = setup({ 'workspaces.get': [got(workspace({ state, desiredState: 'stopped', stateReason }))] })
        client.connected()
        client.closed(4102)
        await settle()
        expect({ stateReason, state, screen: screen(), calls: platform.calls, holds: client.holds }).toEqual({ stateReason, state, screen: 'stopped', calls: ['workspaces.get'], holds: 1 })
        watch.retry()
        expect({ screen: screen(), holds: client.holds, reconnects: client.count('reconnectNow') }).toEqual({ screen: 'none', holds: 0, reconnects: 1 })
      }
    }
  })

  test('asleep: started again', async () => {
    const { client, screen, platform, watch } = setup({ 'workspaces.get': [got(workspace({ state: 'stopped', stateReason: 'idle' }))], 'workspaces.start': [got(workspace({ state: 'starting', stateReason: 'api_start' }))] })
    client.closed(4102)
    await settle()
    expect(screen()).toBe('waking')
    expect(watch.getSnapshot().wakingAfter).toBe('sleep')
    expect(platform.calls).toEqual(['workspaces.get', 'workspaces.start'])
  })

  test('a refused start is logged and the page still waits for the workspace', async () => {
    const { client, screen } = setup({ 'workspaces.get': [got(workspace({ state: 'stopped' }))], 'workspaces.start': [apiError(403, 'feature_disabled')] })
    client.closed(4102)
    await settle()
    expect(screen()).toBe('waking')
    expect(client.holds).toBe(0)
  })

  test('a start refused with 503 capacity_full (OPS-13): the capacity screen, held until Retry; Retry starts it again at once', async () => {
    const stopped = workspace({ state: 'stopped' })
    const starting = workspace({ id: stopped.id, state: 'starting', desiredState: 'running' })
    const { client, screen, platform, watch } = setup({
      'workspaces.get': [got(stopped)],
      'workspaces.start': [apiError(503, 'capacity_full'), got(starting)],
    })
    client.connected()
    client.closed(4102)
    await settle()
    expect(screen()).toBe('capacity')
    // Nothing reconnects behind the message: the hold of the question ended, the screen's stays
    expect(client.holds).toBe(1)
    expect(client.count('reconnectNow')).toBe(0)

    // Retry: the hold ends and the client reconnects; the gateway's next 4102 starts it again, within the 10 minutes
    watch.retry()
    expect(screen()).toBe('none')
    expect(client.holds).toBe(0)
    expect(client.count('reconnectNow')).toBe(1)
    client.closed(4102)
    await settle()
    expect(platform.calls.filter(c => c === 'workspaces.start')).toHaveLength(2)
    expect(screen()).toBe('waking')
    expect(client.holds).toBe(0)
  })

  test('a start refused by a limit of the plan (402): stopped with the refusal, held; it never says that the workspace wakes, and Retry starts it again (dev177, #1121)', async () => {
    const stopped = workspace({ state: 'stopped', stateReason: 'idle' })
    const starting = workspace({ id: stopped.id, state: 'starting', desiredState: 'running' })
    const refusal = apiError(402, 'quota_exceeded')
    const { client, screen, platform, watch } = setup({
      'workspaces.get': [got(stopped)],
      'workspaces.start': [refusal, got(starting)],
    })
    client.connected()
    client.closed(4102)
    await settle()
    expect(screen()).toBe('stopped')
    expect(watch.getSnapshot().refusedStart).toBe(refusal)
    expect(client.holds).toBe(1)
    expect(client.count('reconnectNow')).toBe(0)

    watch.retry()
    expect(watch.getSnapshot().refusedStart).toBeNull()
    client.closed(4102)
    await settle()
    expect(platform.calls.filter(c => c === 'workspaces.start')).toHaveLength(2)
    expect(screen()).toBe('waking')
  })

  describe('running on a machine of the organisation that is away', () => {
    const away = workspace({ state: 'running', runsOn: { kind: 'own_machines', state: 'away', since: '2026-12-31T02:00:00.000Z' } })

    test('no screen covers the app, and it tries again after 5 seconds at the latest, each time', async () => {
      const { client, clock, screen } = setup({ 'workspaces.get': [got(away)] })
      client.connected()
      for (const tries of [1, 2, 3]) {
        client.closed(4102, false, 'workspace_machine_away')
        await settle()
        expect([screen(), client.holds, client.count('reconnectNow')]).toEqual(['none', 0, tries - 1])
        clock.advance(MACHINE_AWAY_RETRY_MS - 1)
        expect(client.count('reconnectNow')).toBe(tries - 1)
        clock.advance(1)
        expect(client.count('reconnectNow')).toBe(tries)
        client.emit('connecting')
      }
    })

    test("an attempt of the client's own that comes sooner is left alone", async () => {
      const { client, clock } = setup({ 'workspaces.get': [got(away)] })
      client.connected()
      client.closed(4102, false, 'workspace_machine_away')
      await settle()
      clock.advance(4_000)
      client.emit('connecting')
      clock.advance(60_000)
      expect(client.count('reconnectNow')).toBe(0)
    })

    test('nothing is tried after the page is left, and a workspace in the cloud keeps the backoff', async () => {
      const left = setup({ 'workspaces.get': [got(away)] })
      left.client.closed(4102, false, 'workspace_machine_away')
      await settle()
      left.watch.dispose()
      left.clock.advance(60_000)
      expect(left.client.count('reconnectNow')).toBe(0)

      const cloud = setup({ 'workspaces.get': [got(workspace({ state: 'running' }))] })
      cloud.client.closed(4102)
      await settle()
      cloud.clock.advance(60_000)
      expect(cloud.client.count('reconnectNow')).toBe(0)
    })
  })

  test('404: deleted, the Agents home (no reconnect)', async () => {
    const { client, screen } = setup({ 'workspaces.get': [apiError(404, 'not_found')] })
    client.closed(4102)
    await settle()
    expect(screen()).toBe('gone')
    expect(client.count('destroy')).toBe(1)
  })

  test('being deleted: gone', async () => {
    const { client, screen } = setup({ 'workspaces.get': [got(workspace({ state: 'deleting', desiredState: 'deleted' }))] })
    client.closed(4102)
    await settle()
    expect(screen()).toBe('gone')
  })

  test('failed: the failed view, held until Try again', async () => {
    const failed = workspace({ state: 'failed', stateReason: 'clone_failed' })
    const { client, screen, watch } = setup({ 'workspaces.get': [got(failed)] })
    client.closed(4102)
    await settle()
    expect(screen()).toBe('failed')
    expect(watch.getSnapshot().workspace).toEqual(failed)
    expect(client.holds).toBe(1)
    watch.retry()
    expect(client.holds).toBe(0)
    expect(client.count('reconnectNow')).toBe(1)
  })

  test('starting or running: waiting for the workspace (running: an ordinary drop, not counted)', async () => {
    const one = setup({ 'workspaces.get': [got(workspace({ state: 'starting', desiredState: 'running' }))] })
    one.client.closed(4102)
    await settle()
    expect(one.screen()).toBe('waking')

    const two = setup({ 'workspaces.get': [got(workspace({ state: 'running', desiredState: 'running' }))] })
    two.client.closed(4102)
    await settle()
    expect(two.screen()).toBe('none')
    expect(two.watch.getSnapshot().closesInRow).toBe(0)
    expect(two.client.holds).toBe(0)
  })

  test('the platform does not answer: the client’s own backoff, the hold ends', async () => {
    const { client, screen } = setup({ 'workspaces.get': [new TypeError('Failed to fetch')] })
    client.closed(4102)
    await settle()
    expect(screen()).toBe('none')
    expect(client.holds).toBe(0)
  })

  test('one question at a time: a close while the platform is asked asks nothing more', async () => {
    let answer!: (value: unknown) => void
    const pending = new Promise(resolve => {
      answer = resolve
    })
    const { client, platform, screen } = setup({ 'workspaces.get': [pending] })
    client.closed(4102)
    client.closed(4102)
    await settle()
    expect(platform.calls).toEqual(['workspaces.get'])
    answer(got(workspace({ state: 'starting', desiredState: 'running' })))
    await settle()
    expect(screen()).toBe('waking')
    expect(client.holds).toBe(0)
  })
})

describe('ConnectionWatch: 4106 about the workspace (the owner changed the person’s access)', () => {
  test('role_changed: no sign-in; the platform is asked, the new role passed on, and the client reconnects', async () => {
    const editor = workspace({ state: 'running', myAccess: 'editor' })
    const { client, screen, platform, seen } = setup({ 'workspaces.get': [got(editor)] })
    client.connected()
    client.closed(4106, true, 'role_changed')
    await settle()
    expect(screen()).toBe('none')
    expect(platform.calls).toEqual(['workspaces.get'])
    expect(seen.map(ws => ws.myAccess)).toEqual(['editor'])
    // Held while asking, then released: the client's own reconnect, never destroyed
    expect(client.log).toEqual(['hold', 'release'])
    expect(client.holds).toBe(0)
  })

  test('access_removed: a 404 is the not-found page (the workspace was not deleted), with no reconnect', async () => {
    const { client, screen } = setup({ 'workspaces.get': [apiError(404, 'not_found')] })
    client.connected()
    client.closed(4106, true, 'access_removed')
    await settle()
    expect(screen()).toBe('notFound')
    expect(client.count('destroy')).toBe(1)
  })

  test('access_removed: the 403 a member of the organisation gets is the not-found page too, with no reconnect', async () => {
    const { client, screen } = setup({ 'workspaces.get': [apiError(403, 'forbidden')] })
    client.connected()
    client.closed(4106, true, 'access_removed')
    await settle()
    expect(screen()).toBe('notFound')
    expect(client.count('destroy')).toBe(1)
  })

  test('a refused upgrade (1006) or 4102 whose read answers 403 forbidden: not found (no access), never gone', async () => {
    for (const close of [{ code: 1006, opened: false }, { code: 4102, opened: true }]) {
      const { client, screen } = setup({ 'workspaces.get': [apiError(403, 'forbidden')] })
      client.connected()
      client.closed(close.code, close.opened)
      await settle()
      expect(screen()).toBe('notFound')
      expect(client.count('destroy')).toBe(1)
    }
  })

  test('access_removed for an organisation admin (manage): the not-found page', async () => {
    const { client, screen } = setup({ 'workspaces.get': [got(workspace({ state: 'running', myAccess: 'manage' }))] })
    client.connected()
    client.closed(4106, true, 'access_removed')
    await settle()
    expect(screen()).toBe('notFound')
    expect(client.count('destroy')).toBe(1)
  })

  test('any other reason, or none: the session ended, sign-in without asking', () => {
    for (const reason of ['session_revoked', 'org_suspended', undefined]) {
      const { client, screen, platform } = setup()
      client.connected()
      client.closed(4106, true, reason)
      expect(screen()).toBe('signIn')
      expect(platform.calls).toEqual([])
    }
  })
})

describe('ConnectionWatch: a refused upgrade (1006 before the socket opened)', () => {
  test('signed out (me.get 401): sign-in, without asking for the workspace', async () => {
    const { client, screen, platform } = setup({ 'me.get': [apiError(401, 'unauthenticated')] })
    client.closed(1006, false)
    await settle()
    expect(screen()).toBe('signIn')
    expect(platform.calls).toEqual(['me.get'])
    expect(client.count('destroy')).toBe(1)
  })

  test('a 404 for the workspace: the not-found page', async () => {
    const { client, screen } = setup({ 'me.get': [{}], 'workspaces.get': [apiError(404, 'not_found')] })
    client.closed(1006, false)
    await settle()
    expect(screen()).toBe('notFound')
    expect(client.count('destroy')).toBe(1)
  })

  test('access that may not connect (manage): the not-found page', async () => {
    const { client, screen } = setup({ 'me.get': [{}], 'workspaces.get': [got(workspace({ state: 'running', myAccess: 'manage' as Workspace['myAccess'] }))] })
    client.closed(undefined, false)
    await settle()
    expect(screen()).toBe('notFound')
  })

  test('deleted while open: gone', async () => {
    const { client, screen } = setup({ 'me.get': [{}], 'workspaces.get': [got(workspace({ state: 'deleted', desiredState: 'deleted' }))] })
    client.closed(1006, false)
    await settle()
    expect(screen()).toBe('gone')
  })

  test('neither (running): a counted reconnect; the 10th in a row is the error screen', async () => {
    const { client, screen, platform } = setup({ 'me.get': [{}], 'workspaces.get': [got(workspace({ state: 'running', desiredState: 'running' }))] })
    for (let i = 1; i < ERROR_AFTER_CLOSES; i++) {
      client.closed(1006, false)
      await settle()
      expect(screen()).toBe('none')
      expect(client.holds).toBe(0)
    }
    client.closed(1006, false)
    await settle()
    expect(screen()).toBe('error')
    expect(client.holds).toBe(1)
    expect(platform.calls.filter(c => c === 'workspaces.get')).toHaveLength(ERROR_AFTER_CLOSES)
  })

  test('the platform does not answer either: counted towards the error screen', async () => {
    const { client, screen } = setup({ 'me.get': [new TypeError('Failed to fetch')], 'workspaces.get': [new TypeError('Failed to fetch')] })
    for (let i = 0; i < ERROR_AFTER_CLOSES; i++) {
      client.closed(1006, false)
      await settle()
    }
    expect(screen()).toBe('error')
  })

  test('stopped: started once and waking', async () => {
    const { client, screen, platform } = setup({ 'me.get': [{}], 'workspaces.get': [got(workspace({ state: 'stopped' }))], 'workspaces.start': [got(workspace({ state: 'starting' }))] })
    client.closed(1006, false)
    await settle()
    expect(screen()).toBe('waking')
    expect(platform.calls).toEqual(['me.get', 'workspaces.get', 'workspaces.start'])
  })
})

/** WEB-05 step 5: the role comes from `workspaces.get` and is read again on every reconnect. */
describe('ConnectionWatch: the workspace again after a reconnect', () => {
  test('the first connect reads nothing; each reconnect after a close reads workspaces.get once and passes it on', async () => {
    const editor = workspace({ state: 'running', myAccess: 'editor' })
    const viewer = { ...editor, myAccess: 'viewer' as const }
    const { client, platform, seen, watch, screen } = setup({ 'workspaces.get': [got(viewer), got(editor)] })
    client.connected()
    await settle()
    expect(platform.calls).toEqual([])

    client.closed(4108)
    client.connected()
    await settle()
    expect(platform.calls).toEqual(['workspaces.get'])
    expect(seen.map(ws => ws.myAccess)).toEqual(['viewer'])
    expect(watch.getSnapshot().workspace?.myAccess).toBe('viewer')
    expect(screen()).toBe('none')

    // A connected state repeated without a close in between is not a reconnect
    client.connected()
    await settle()
    expect(platform.calls).toEqual(['workspaces.get'])

    client.closed(4108)
    client.connected()
    await settle()
    expect(platform.calls).toEqual(['workspaces.get', 'workspaces.get'])
    expect(seen.map(ws => ws.myAccess)).toEqual(['viewer', 'editor'])
  })

  test('a failed read is logged and changes no screen; a watch disposed meanwhile passes nothing on', async () => {
    let release: (value: unknown) => void = () => {}
    const late = new Promise(resolve => { release = resolve })
    const { client, platform, seen, watch, screen } = setup({ 'workspaces.get': [new Error('platform down'), late] })
    client.connected()
    client.closed(4108)
    client.connected()
    await settle()
    expect(platform.calls).toEqual(['workspaces.get'])
    expect(seen).toEqual([])
    expect(screen()).toBe('none')
    expect(client.count('destroy')).toBe(0)

    client.closed(4108)
    client.connected()
    await settle()
    watch.dispose()
    release(got(workspace({ state: 'running', myAccess: 'viewer' })))
    await settle()
    expect(platform.calls).toEqual(['workspaces.get', 'workspaces.get'])
    expect(seen).toEqual([])
  })
})

describe('ConnectionWatch: subscribe and dispose', () => {
  test('listeners hear each change; dispose unsubscribes, clears its timers and ignores later states', () => {
    const { watch, client, clock } = setup()
    let heard = 0
    const stop = watch.subscribe(() => {
      heard += 1
    })
    client.closed(4101)
    expect(heard).toBeGreaterThan(0)
    stop()
    const before = heard
    client.connected()
    expect(heard).toBe(before)
    expect(clock.pending).toBeGreaterThan(0)

    watch.dispose()
    expect(client.subscribed).toBe(false)
    expect(clock.pending).toBe(0)
    watch.retry()
    expect(client.count('reconnectNow')).toBe(0)
  })
})
