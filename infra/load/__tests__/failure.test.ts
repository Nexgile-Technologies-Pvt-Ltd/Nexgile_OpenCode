import { describe, expect, test } from 'bun:test'
import { GatewayRpc } from '../driver/gateway.ts'
import { afterClose, dropsBetween, Tab } from '../driver/tab.ts'
import { apiRecoveryMs, planL8, slowestReconnect, type Request } from '../scenarios/L8-failure.ts'

describe('L8 plan', () => {
  test('L1\'s rate and 80% of L2\'s tabs, so each workspace owner still has room', () => {
    expect(planL8(1)).toMatchObject({ ratePerSecond: 200, runners: 100, tabPeople: 200, tabs: 1600, threads: 100 })
    expect(planL8(0.05)).toMatchObject({ ratePerSecond: 10, runners: 5, tabPeople: 10, tabs: 80, threads: 5 })
    const p = planL8(1)
    expect(p.tabs / p.runners).toBeLessThanOrEqual(20 - 2)
  })
})

describe('API recovery', () => {
  const r = (start: number, end: number, failed: boolean): Request => ({ start, end, failed })
  test('from the kill to the end of the last failed request', () => {
    expect(apiRecoveryMs([r(0, 5, false), r(1_000, 1_200, true), r(4_000, 6_500, true), r(7_000, 7_010, false)], 1_000, 30_000)).toBe(5_500)
  })
  test('0 when nothing failed; failures well before the kill do not count', () => {
    expect(apiRecoveryMs([r(1_000, 1_010, false)], 1_000, 30_000)).toBe(0)
    expect(apiRecoveryMs([r(-5_000, -4_000, true)], 1_000, 30_000)).toBe(0)
  })
  test('null when failures go on into the last 10 s: not recovered', () => {
    expect(apiRecoveryMs([r(25_000, 25_100, true)], 1_000, 30_000)).toBeNull()
  })
})

describe('tabs', () => {
  test('reopen at once after 4103, after the retry for 4101 and an abnormal close, never after a protocol violation or a session end', () => {
    expect(afterClose({ code: 4103, reason: '' })).toBe('now')
    expect(afterClose({ code: 4101, reason: '' })).toBe('retry')
    expect(afterClose({ code: 1006, reason: '' })).toBe('retry')
    expect(afterClose({ code: 4102, reason: 'workspace_starting' })).toBe('retry')
    expect(afterClose({ code: 4104, reason: '' })).toBe('stop')
    expect(afterClose({ code: 4106, reason: '' })).toBe('stop')
  })

  test('the slowest reconnect of the drops in a window, null when one never came back', () => {
    const tab = new Tab({ base: 'http://x', orgId: 'o', workspaceId: 'w', cookie: '', label: 't' })
    tab.drops.push({ at: 100, close: '1006', back: 2_100, attempts: 2 }, { at: 5_000, close: '4103 runner_disconnected', back: 5_300, attempts: 1 }, { at: 9_000, close: '1006', back: null, attempts: 9 })
    expect(dropsBetween([tab], 0, 6_000).map((d) => d.ms)).toEqual([2_000, 300])
    expect(slowestReconnect(dropsBetween([tab], 0, 6_000))).toBe(2_000)
    expect(slowestReconnect(dropsBetween([tab], 0, 10_000))).toBeNull()
    expect(slowestReconnect([])).toBe(0)
  })
})

describe('a connection that nobody answers', () => {
  const ID = '00000000-0000-4000-8000-000000000001'
  const open = (port: number) => GatewayRpc.open({ base: `http://127.0.0.1:${port}`, orgId: ID, workspaceId: ID, cookie: '', timeoutMs: 30_000, openTimeoutMs: 200 }).then(() => 'open', (error: Error) => error.message)

  test('is given up after the time to open, not after the time of a call: before the upgrade and before the handshake', async () => {
    const silent = Bun.listen({ hostname: '127.0.0.1', port: 0, socket: { data() {} } })
    let closed = () => {}
    const closing = new Promise<void>((resolve) => (closed = resolve))
    const upgrades = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: (request, server) => (server.upgrade(request) ? undefined : new Response('', { status: 400 })), websocket: { message() {}, close: () => closed() } })
    try {
      const at = performance.now()
      expect(await Promise.all([open(silent.port), open(upgrades.port!)])).toEqual([expect.stringContaining('no upgrade answer'), 'no matching message in time'])
      expect(performance.now() - at).toBeLessThan(5_000)
      // and is not left open
      await closing
    } finally {
      silent.stop(true)
      await upgrades.stop(true)
    }
  })
})

describe('L5 soak', () => {
  test('30% of L1, L2 and L3, at most 8 tabs a person', async () => {
    const { planL5 } = await import('../scenarios/L5-soak.ts')
    expect(planL5(1)).toMatchObject({ ratePerSecond: 60, runners: 30, tabs: 600, tabPeople: 75, turnEverySeconds: 30 })
    expect(planL5(0.05)).toMatchObject({ ratePerSecond: 3, runners: 2, tabs: 30, tabPeople: 4 })
  })

  test('warm-up is the first hour, or a quarter of a shorter run; averages over 10 minutes at 24 h', async () => {
    const { soakWindows } = await import('../scenarios/L5-soak.ts')
    expect(soakWindows(86_400_000)).toEqual({ warmupMs: 3_600_000, averageMs: 600_000 })
    expect(soakWindows(1_800_000)).toEqual({ warmupMs: 450_000, averageMs: 120_000 })
  })

  test('growth compares the average after the warm-up with the average at the end', async () => {
    const { growth } = await import('../scenarios/L5-soak.ts')
    const samples = Array.from({ length: 100 }, (_, i) => ({ at: i * 1000, value: i < 50 ? 100 : 112 }))
    expect(growth(samples, 10_000, 99_000, 10_000)).toBeCloseTo(0.12, 5)
    expect(growth([], 0, 10, 5)).toBeNull()
  })

  test('the trend is the least-squares slope after the warm-up, an hour', async () => {
    const { slopePerHour } = await import('../scenarios/L5-soak.ts')
    // 2 units a minute after the warm-up, with a garbage collector's swing of 10 either side
    const samples = Array.from({ length: 120 }, (_, i) => ({ at: i * 15_000, value: (i < 20 ? 0 : 2 * (i * 15_000) / 60_000) + (i % 2 ? 10 : -10) }))
    const slope = slopePerHour(samples, 300_000)!
    expect(Math.abs(slope - 120)).toBeLessThan(3)
    expect(slopePerHour(samples.slice(0, 2), 0)).toBeNull()
  })

  test('a runner\'s memory is the sum of its processes\' resident memory, not the page cache docker stats counts', async () => {
    const { parseTopRss } = await import('../driver/containers.ts')
    expect(parseTopRss('PID                 RSS\n532                 50220\n32667               290240\n')).toBe((50220 + 290240) * 1024)
    expect(parseTopRss('PID RSS\n')).toBeNull()
    expect(parseTopRss('PID COMMAND\n1 tini\n')).toBeNull()
  })
})

describe('the soak ruler', () => {
  test('counts SLO alerts only: the alerting rules with an slo label', async () => {
    const { sloAlertNames, rulerConfig } = await import('../driver/ruler.ts')
    const names = sloAlertNames()
    expect(names).toContain('ApiAvailabilityBudgetBurnFast')
    expect(names).not.toContain('ApiServerErrors')
    const config = rulerConfig('127.0.0.1:4101')
    expect(config).toContain('job_name: nexgile-platform-api')
    expect(config).toContain('credentials_file: /etc/ruler/token')
    expect(config).not.toMatch(/credentials: /)
  })

  test('an alert that was firing at any point of the window counts once', async () => {
    const { firedSloAlerts } = await import('../driver/ruler.ts')
    let asked = ''
    const fake = (async (url: string) => {
      asked = new URL(url).searchParams.get('query') ?? ''
      return new Response(JSON.stringify({ data: { result: [{ metric: { alertname: 'ApiLatencyP95' } }] } }))
    }) as unknown as typeof fetch
    expect(await firedSloAlerts('http://r', { start: new Date(0), end: new Date(60_000) }, fake)).toEqual(['ApiLatencyP95'])
    expect(asked).toContain('ALERTS{alertstate="firing", slo!=""}')
  })
})
