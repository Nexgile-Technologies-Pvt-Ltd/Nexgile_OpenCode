import { describe, expect, test } from 'bun:test'
import { jobRunMetric, main, METRIC, parseMetricArgs, pushJobRun, type PushDeps } from '../ci-job-metric.ts'

const ENV = {
  NEXGILE_OBS_OTLP_URL: 'https://otlp.example/otlp',
  NEXGILE_OBS_OTLP_USER: '123456',
  NEXGILE_OBS_CI_TOKEN: 'glc_not-a-real-token',
  GITHUB_SHA: 'abc123',
}
const ARGS = { jobName: 'deploy-staging', conclusion: 'failure', env: 'staging' } as const
const NOW = new Date('2026-12-13T09:00:00Z')

function fakeDeps(statuses: (number | Error)[]) {
  const calls: { url: string; init: RequestInit }[] = []
  const sleeps: number[] = []
  const lines: string[] = []
  const deps: PushDeps = {
    fetch: (async (url: string, init: RequestInit) => {
      calls.push({ url: String(url), init })
      const next = statuses.shift() ?? 200
      if (next instanceof Error) throw next
      return new Response('', { status: next })
    }) as unknown as typeof fetch,
    sleep: async (ms) => {
      sleeps.push(ms)
    },
    now: () => NOW,
    log: (line) => lines.push(line),
  }
  return { deps, calls, sleeps, lines }
}

describe('parseMetricArgs', () => {
  test('takes the three options', () => {
    expect(parseMetricArgs(['--job-name', 'drift', '--conclusion', 'drift', '--env', 'production'])).toEqual({ jobName: 'drift', conclusion: 'drift', env: 'production' })
  })
  test('refuses an unknown job, conclusion, environment or option', () => {
    expect(() => parseMetricArgs(['--job-name', 'deploy', '--conclusion', 'success', '--env', 'staging'])).toThrow('--job-name must be one of')
    expect(() => parseMetricArgs(['--job-name', 'drift', '--conclusion', 'skipped', '--env', 'staging'])).toThrow('--conclusion must be one of')
    expect(() => parseMetricArgs(['--job-name', 'drift', '--conclusion', 'success', '--env', 'dev'])).toThrow('--env must be staging or production')
    expect(() => parseMetricArgs(['--job', 'drift'])).toThrow('unknown option --job')
    expect(() => parseMetricArgs(['--job-name'])).toThrow('--job-name needs a value')
  })
})

describe('jobRunMetric', () => {
  test('is a new cumulative series holding 1, labelled with the job and how it ended', () => {
    const metric = jobRunMetric(ARGS, NOW)
    expect(metric).toMatchObject({ kind: 'sum', name: METRIC, monotonic: true, unit: '1' })
    const point = (metric as { points: { attributes: Record<string, string>; value: number; startTimeUnixNano: unknown; timeUnixNano: unknown }[] }).points[0]!
    expect(point.attributes).toEqual({ job_name: 'deploy-staging', conclusion: 'failure' })
    expect(point.value).toBe(1)
    expect(point.startTimeUnixNano).toEqual(point.timeUnixNano)
  })
})

describe('pushJobRun', () => {
  test('posts OTLP JSON to the metrics path with basic auth', async () => {
    const { deps, calls, lines } = fakeDeps([200])
    expect(await pushJobRun(ARGS, ENV, deps)).toBe('pushed')
    expect(calls).toHaveLength(1)
    expect(calls[0]!.url).toBe('https://otlp.example/otlp/v1/metrics')
    const headers = calls[0]!.init.headers as Record<string, string>
    expect(headers['content-type']).toBe('application/json')
    expect(headers.authorization).toBe(`Basic ${Buffer.from('123456:glc_not-a-real-token').toString('base64')}`)
    const body = JSON.parse(String(calls[0]!.init.body))
    const resource = body.resourceMetrics[0].resource.attributes
    expect(resource).toContainEqual({ key: 'deployment.environment', value: { stringValue: 'staging' } })
    expect(resource).toContainEqual({ key: 'vcs.revision', value: { stringValue: 'abc123' } })
    const metric = body.resourceMetrics[0].scopeMetrics[0].metrics[0]
    expect(metric.name).toBe(METRIC)
    expect(metric.sum.isMonotonic).toBe(true)
    expect(metric.sum.dataPoints[0].asDouble).toBe(1)
    expect(lines.join('\n')).toContain('sent to staging')
    expect(lines.join('\n')).not.toContain('glc_not-a-real-token')
  })

  test('without a setting it sends nothing and says what it waits for, never the token', async () => {
    const { deps, calls, lines } = fakeDeps([])
    expect(await pushJobRun(ARGS, { ...ENV, NEXGILE_OBS_CI_TOKEN: ' ' }, deps)).toBe('waits')
    expect(await pushJobRun(ARGS, { NEXGILE_OBS_CI_TOKEN: 'glc_not-a-real-token' }, deps)).toBe('waits')
    expect(calls).toHaveLength(0)
    expect(lines[0]).toContain('waits for NEXGILE_OBS_CI_TOKEN in the staging GitHub environment (#580 D)')
    expect(lines[1]).toContain('waits for NEXGILE_OBS_OTLP_URL, NEXGILE_OBS_OTLP_USER')
    expect(lines.join('\n')).not.toContain('glc_not-a-real-token')
  })

  test('tries again after a 5xx, a 429 or a network error, then gives up after 3 tries', async () => {
    const ok = fakeDeps([503, 429, 200])
    expect(await pushJobRun(ARGS, ENV, ok.deps)).toBe('pushed')
    expect(ok.sleeps).toEqual([1000, 4000])

    const down = fakeDeps([new Error('connect ECONNREFUSED'), 502, 500])
    await expect(pushJobRun(ARGS, ENV, down.deps)).rejects.toThrow('did not take nexgile_ci_job_runs_total: HTTP 500')
    expect(down.calls).toHaveLength(3)
  })

  test('does not try again after a 4xx such as a refused token', async () => {
    const refused = fakeDeps([401, 200])
    await expect(pushJobRun(ARGS, ENV, refused.deps)).rejects.toThrow('HTTP 401')
    expect(refused.calls).toHaveLength(1)
  })
})

describe('main', () => {
  test('exits 2 on bad options and 0 when it only waits for settings', async () => {
    const errors: string[] = []
    const logs: string[] = []
    const origError = console.error
    const origLog = console.log
    console.error = (line: string) => errors.push(line)
    console.log = (line: string) => logs.push(line)
    try {
      expect(await main(['--job-name', 'nope'], {})).toBe(2)
      expect(errors.join('\n')).toContain('usage: bun scripts/deploy/ci-job-metric.ts')
      expect(await main(['--job-name', 'drift', '--conclusion', 'success', '--env', 'staging'], {})).toBe(0)
      expect(logs.join('\n')).toContain('not sent: waits for')
    } finally {
      console.error = origError
      console.log = origLog
    }
  })
})
