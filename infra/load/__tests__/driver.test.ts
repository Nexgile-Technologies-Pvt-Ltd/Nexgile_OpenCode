/**
 * OPS-08's driver, without a stack: the open-loop pacing (no coordinated omission), the request mix, percentiles,
 * how runners spread over organisations and connections over people within PLT-08's limits, and each scenario's plan
 * at beta scale (the issue's numbers) and at the local scale 0.05.
 */
import { describe, expect, it } from 'bun:test'
import { NOTIFICATION_TYPES_PUBLIC, NotificationPreferences } from '@nexgile/platform-client'
import { spreadOverOrgs } from '../driver/local.ts'
import { trustedCheckout } from '../driver/workspace.ts'
import { paced, pickWeighted } from '../driver/pace.ts'
import { Samples, Tally } from '../driver/stats.ts'
import { L1_MIX, L1_WRITE, planL1 } from '../scenarios/L1-api.ts'
import { assignConnections, planL2 } from '../scenarios/L2-gateway.ts'
import { messageText, planL3 } from '../scenarios/L3-runners.ts'

/** A clock that only moves when the pacer sleeps. */
function fakeClock() {
  let t = 0
  return { now: () => t, sleep: async (ms: number) => void (t += ms), advance: (ms: number) => void (t += ms) }
}

describe('pacing', () => {
  it('starts work on schedule whether or not earlier work answered (open loop)', async () => {
    const clock = fakeClock()
    const startedAt: number[] = []
    // Work still running does not hold back the next start: one every 100 ms
    const out = await paced({ ratePerSecond: 10, durationMs: 2_000, maxInFlight: 100, now: clock.now, sleep: clock.sleep }, async () => {
      startedAt.push(clock.now())
      await Bun.sleep(1)
    })
    expect(out.started).toBe(20)
    expect(out.skipped).toBe(0)
    expect(startedAt.slice(0, 4)).toEqual([0, 100, 200, 300])
  })

  it('skips and counts starts beyond maxInFlight instead of sending fewer quietly', async () => {
    const clock = fakeClock()
    const pending: Array<() => void> = []
    const run = paced({ ratePerSecond: 10, durationMs: 1_000, maxInFlight: 3, now: clock.now, sleep: clock.sleep }, () => new Promise<void>((resolve) => pending.push(resolve)))
    // Let the pacer reach the end of its schedule, then answer everything
    for (let i = 0; i < 50 && pending.length < 3; i++) await Bun.sleep(0)
    await Bun.sleep(10)
    for (const r of pending) r()
    const out = await run
    expect(out).toMatchObject({ started: 3, skipped: 7 })
  })

  it('stops starting work once its signal aborts, however long the duration', async () => {
    const clock = fakeClock()
    const stop = new AbortController()
    const out = await paced({ ratePerSecond: 10, durationMs: 3_600_000, maxInFlight: 100, signal: stop.signal, now: clock.now, sleep: clock.sleep }, async (i) => {
      if (i === 24) stop.abort()
    })
    expect(out.started).toBe(25)
    expect(out.achievedPerSecond).toBe(10.42)
  })

  it('refuses a rate or duration that is not positive', async () => {
    await expect(paced({ ratePerSecond: 0, durationMs: 1000, maxInFlight: 1 }, async () => {})).rejects.toThrow('must be positive')
  })

  it('picks 70/20/10 within a point over many draws', () => {
    const tally = new Tally()
    for (let i = 0; i < 20_000; i++) tally.add(pickWeighted(L1_MIX, (i + 0.5) / 20_000))
    expect([tally.get('list'), tally.get('detail'), tally.get('write')]).toEqual([14_000, 4_000, 2_000])
    expect(pickWeighted(L1_MIX, 0.999_999)).toBe('write')
  })
})

describe('samples', () => {
  it('nearest-rank percentiles, NaN without samples, non-numbers left out', () => {
    const s = new Samples()
    for (let i = 1; i <= 100; i++) s.add(i)
    s.add(Number.NaN)
    expect(s.summary()).toEqual({ count: 100, p50: 50, p95: 95, p99: 99, max: 100 })
    expect(new Samples().summary().p95).toBeNaN()
  })

  it('tallies keep three examples of each kind', () => {
    const t = new Tally()
    for (let i = 0; i < 5; i++) t.add('HTTP 500', `call ${i}`)
    expect(t.notes()).toEqual(['HTTP 500: 5 (e.g. call 0; call 1; call 2)'])
  })
})

describe('the plans', () => {
  it("are the issue's numbers at beta scale", () => {
    expect(planL1(1).ratePerSecond).toBe(200)
    expect(planL2(1)).toEqual({ runners: 100, people: 200, connections: 2000, organisations: 10, rpcPerSecondEach: 1 })
    expect(planL3(1)).toEqual({ runners: 100, turnEverySeconds: 30 })
    expect(planL2(5).connections).toBe(10_000)
  })

  it('and a twentieth locally (scale 0.05): 10 requests/s, 100 connections to 5 runners from 10 people, 5 runners', () => {
    expect(planL1(0.05)).toMatchObject({ ratePerSecond: 10, people: 5 })
    expect(planL2(0.05)).toEqual({ runners: 5, people: 10, connections: 100, organisations: 1, rpcPerSecondEach: 1 })
    expect(planL3(0.05).runners).toBe(5)
  })
})

describe('spreading the load', () => {
  it('puts runners round robin in organisations, within the room each has left', () => {
    expect(spreadOverOrgs(5, [3, 3])).toEqual([3, 2])
    expect(spreadOverOrgs(1, [3, 3])).toEqual([1, 0])
    // Acme already runs one workspace of its own: Globex takes the rest
    expect(spreadOverOrgs(5, [2, 3])).toEqual([2, 3])
    expect(spreadOverOrgs(2, [0, 3])).toEqual([0, 2])
    expect(() => spreadOverOrgs(6, [2, 3])).toThrow('the organisations have room for 5 more')
    expect(() => spreadOverOrgs(1, [-1, 0])).toThrow('room for 0 more')
  })

  it("gives each person 10 connections to one workspace and each workspace 20 (PLT-08's limits)", () => {
    const a = assignConnections(planL2(0.05), { perUser: 10, perWorkspace: 20 })
    expect(a).toHaveLength(10)
    expect(a.every((x) => x.connections === 10)).toBe(true)
    const perWorkspace = new Map<number, number>()
    for (const x of a) perWorkspace.set(x.workspace, (perWorkspace.get(x.workspace) ?? 0) + x.connections)
    expect([...perWorkspace.values()]).toEqual([20, 20, 20, 20, 20])
    expect(() => assignConnections(planL2(0.05), { perUser: 5, perWorkspace: 20 })).toThrow('exceed the gateway\'s 5')
    expect(() => assignConnections(planL2(0.05), { perUser: 10, perWorkspace: 10 })).toThrow('exceed the gateway\'s 10')
  })
})

describe('session messages', () => {
  it('reads a message text from a string, a text field or content parts', () => {
    expect(messageText({ content: 'a' })).toBe('a')
    expect(messageText({ text: 'b' })).toBe('b')
    expect(messageText({ content: [{ type: 'text', text: 'c' }, 'd'] })).toBe('cd')
    expect(messageText(null)).toBe('')
  })
})

describe('inside a workspace', () => {
  /** A stand-in for the gateway connection: answers by channel and records the calls. */
  function fakeRpc(answers: Record<string, (...args: unknown[]) => unknown>) {
    const calls: Array<[string, unknown[]]> = []
    return {
      calls,
      invoke: async <T>(channel: string, ...args: unknown[]): Promise<T> => {
        calls.push([channel, args])
        const answer = answers[channel]
        if (!answer) throw new Error(`unexpected ${channel}`)
        return answer(...args) as T
      },
    }
  }

  it('waits for the checkout to be cloned, then trusts it at the HEAD its summary shows', async () => {
    let polls = 0
    const rpc = fakeRpc({
      'cloud-workspace:get-status': () => ({ repositories: [{ nameWithOwner: 'acme-dev/hello-world', path: '/data/workspace/acme-dev/hello-world', state: ++polls < 3 ? 'cloning' : 'ready', trusted: null }] }),
      'cloud-workspace:get-trust-summary': () => ({ headSha: 'abc123' }),
      'cloud-workspace:trust-repository': () => ({}),
    })
    expect(await trustedCheckout(rpc, 5_000, 1)).toBe('/data/workspace/acme-dev/hello-world')
    expect(rpc.calls.filter(([c]) => c !== 'cloud-workspace:get-status')).toEqual([
      ['cloud-workspace:get-trust-summary', ['/data/workspace/acme-dev/hello-world']],
      ['cloud-workspace:trust-repository', ['/data/workspace/acme-dev/hello-world', 'abc123']],
    ])
  })

  it('leaves a trusted checkout as it is, and gives up naming the states when nothing is cloned in time', async () => {
    const trusted = fakeRpc({ 'cloud-workspace:get-status': () => ({ repositories: [{ nameWithOwner: 'a/b', path: '/p', state: 'ready', trusted: { headSha: 'x' } }] }) })
    expect(await trustedCheckout(trusted, 1_000, 1)).toBe('/p')
    expect(trusted.calls.map(([c]) => c)).toEqual(['cloud-workspace:get-status'])
    const never = fakeRpc({ 'cloud-workspace:get-status': () => ({ repositories: [{ nameWithOwner: 'a/b', path: '/p', state: 'failed', trusted: null }] }) })
    await expect(trustedCheckout(never, 20, 5)).rejects.toThrow('no repository of the workspace is cloned after 0.02 s ([["a/b","failed"]])')
  })
})

describe("L1's write", () => {
  it("is a valid preferences body that sets member.joined in the app to its catalogue default, so it changes nothing", () => {
    expect(NotificationPreferences.safeParse(L1_WRITE).success).toBe(true)
    const entry = NOTIFICATION_TYPES_PUBLIC.find((t) => t.type === L1_WRITE.items[0].type)
    expect(entry?.defaults.inApp).toBe(L1_WRITE.items[0].enabled)
    expect(L1_WRITE.items[0].channel).toBe('in_app')
  })
})
