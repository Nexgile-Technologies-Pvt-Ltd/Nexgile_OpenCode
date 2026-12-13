/**
 * OPS-03 step 8: the nightly drift report (drift.ts) and the job result it hands to OPS-04's alerts (ci-job-metric.ts).
 * GitHub and the OTLP gateway are fakes here; cloud-drift.yml runs them with the real plan.
 */
import { afterAll, describe, expect, it } from 'bun:test'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { issueTitle, main as driftMain, parseDriftArgs, reportDrift, summarizePlan, MAX_ROWS, type ReportContext } from '../drift.ts'
import { jobRunMetric, parseMetricArgs, pushJobRun, METRIC, type PushDeps } from '../ci-job-metric.ts'
import type { GitHubApi } from '../github-deployments.ts'

const dir = mkdtempSync(join(tmpdir(), 'nexgile-drift-'))
afterAll(() => rmSync(dir, { recursive: true, force: true }))

/** What `tofu plan -detailed-exitcode -no-color` prints for a bucket changed by hand and a rule deleted outside OpenTofu. */
const DRIFT_PLAN = `module.object_storage.aws_s3_bucket.objects: Refreshing state... [id=nexgile-staging-objects]

Note: Objects have changed outside of OpenTofu

OpenTofu detected the following changes made outside of OpenTofu since the last "tofu apply" which may have affected this plan:

  # module.network.aws_security_group_rule.egress_https has been deleted
  - resource "aws_security_group_rule" "egress_https" {
      - cidr_blocks = ["0.0.0.0/0"] -> null
    }

  # module.object_storage.aws_s3_bucket_versioning.objects has changed
  ~ resource "aws_s3_bucket_versioning" "objects" {
        id     = "nexgile-staging-objects"
      ~ versioning_configuration {
          ~ status = "Enabled" -> "Suspended"
        }
    }

Unless you have made equivalent changes to your configuration, or ignored the relevant attributes using ignore_changes, the following plan may include actions to undo or respond to these changes.

OpenTofu used the selected providers to generate the following execution plan. Resource actions are indicated with the following symbols:
  + create
  ~ update in-place

OpenTofu will perform the following actions:

  # module.network.aws_security_group_rule.egress_https will be created
  + resource "aws_security_group_rule" "egress_https" {
      + cidr_blocks = ["0.0.0.0/0"]
    }

  # module.object_storage.aws_s3_bucket_versioning.objects will be updated in-place
  ~ resource "aws_s3_bucket_versioning" "objects" {
      ~ versioning_configuration {
          ~ status = "Suspended" -> "Enabled"
        }
        # (1 unchanged attribute hidden)
    }

Plan: 1 to add, 1 to change, 0 to destroy.
`

const NO_DRIFT_PLAN = `module.network.aws_vpc.main: Refreshing state... [id=vpc-0abc]

No changes. Your infrastructure matches the configuration.
`

interface FakeIssue { number: number; title: string; state: string; pull_request?: unknown; comments: string[]; body: string; state_reason?: string }

function fakeGitHub(issues: FakeIssue[] = []): { api: GitHubApi; issues: FakeIssue[]; calls: string[] } {
  const calls: string[] = []
  const api: GitHubApi = {
    async get(path) {
      calls.push(`GET ${path}`)
      const m = /^\/repos\/acme\/nexgile\/issues\?state=open&per_page=100&page=(\d+)$/.exec(path)
      if (!m) throw new Error(`unexpected GET ${path}`)
      return m[1] === '1' ? issues.filter((i) => i.state === 'open').map(({ number, title, state, pull_request }) => ({ number, title, state, pull_request })) : []
    },
    async post(path, body) {
      calls.push(`POST ${path}`)
      const b = body as { title?: string; body: string }
      const comment = /^\/repos\/acme\/nexgile\/issues\/(\d+)\/comments$/.exec(path)
      if (comment) {
        issues.find((i) => i.number === Number(comment[1]))!.comments.push(b.body)
        return { id: 1 }
      }
      if (path === '/repos/acme/nexgile/issues') {
        const issue = { number: 900 + issues.length, title: b.title!, state: 'open', comments: [], body: b.body }
        issues.push(issue)
        return { number: issue.number }
      }
      throw new Error(`unexpected POST ${path}`)
    },
    async patch(path, body) {
      calls.push(`PATCH ${path}`)
      const m = /^\/repos\/acme\/nexgile\/issues\/(\d+)$/.exec(path)
      if (!m) throw new Error(`unexpected PATCH ${path}`)
      Object.assign(issues.find((i) => i.number === Number(m[1]))!, body)
      return {}
    },
  }
  return { api, issues, calls }
}

const ctx: ReportContext = { env: 'staging', runUrl: 'https://github.com/acme/nexgile/actions/runs/1', sha: '0123456789abcdef0123', date: '2026-12-13' }

describe('summarizePlan', () => {
  it('reads the summary and the resources, apart from what changed outside OpenTofu, and no attribute value', () => {
    const plan = summarizePlan(DRIFT_PLAN)
    expect(plan.summary).toBe('Plan: 1 to add, 1 to change, 0 to destroy.')
    expect(plan.changes).toEqual([
      { address: 'module.network.aws_security_group_rule.egress_https', action: 'will be created' },
      { address: 'module.object_storage.aws_s3_bucket_versioning.objects', action: 'will be updated in-place' },
    ])
    expect(plan.outside).toEqual([
      { address: 'module.network.aws_security_group_rule.egress_https', action: 'has been deleted' },
      { address: 'module.object_storage.aws_s3_bucket_versioning.objects', action: 'has changed' },
    ])
    expect(JSON.stringify(plan)).not.toContain('Suspended')
    expect(JSON.stringify(plan)).not.toContain('0.0.0.0')
  })

  it('reads a plan with colours, replacements and output changes only', () => {
    const coloured = '\u001b[1m  # aws_db_instance.main\u001b[0m must be \u001b[1m\u001b[31mreplaced\u001b[0m\nPlan: 1 to add, 0 to change, 1 to destroy.\n'
    expect(summarizePlan(coloured).changes).toEqual([{ address: 'aws_db_instance.main', action: 'must be replaced' }])
    expect(summarizePlan('Changes to Outputs:\n  ~ cluster_endpoint = "a" -> "b"\n').summary).toBe('Changes to Outputs:')
    expect(summarizePlan(NO_DRIFT_PLAN)).toEqual({ summary: 'No changes. Your infrastructure matches the configuration.', changes: [], outside: [] })
  })
})

describe('reportDrift', () => {
  it('opens "Infrastructure drift in <env>" on exit 2, with the plan summary and resources only', async () => {
    const gh = fakeGitHub([{ number: 5, title: 'Infrastructure drift in production', state: 'open', comments: [], body: '' }])
    const outcome = await reportDrift(gh.api, 'acme/nexgile', 2, DRIFT_PLAN, ctx)
    expect(outcome).toEqual({ conclusion: 'drift', issue: 901, opened: true })
    const issue = gh.issues.find((i) => i.number === 901)!
    expect(issue.title).toBe('Infrastructure drift in staging')
    expect(issue.body).toContain('**staging** no longer matches `infra/tofu/envs/staging`')
    expect(issue.body).toContain('**Plan:** Plan: 1 to add, 1 to change, 0 to destroy.')
    expect(issue.body).toContain('| `module.object_storage.aws_s3_bucket_versioning.objects` | will be updated in-place |')
    expect(issue.body).toContain('| `module.network.aws_security_group_rule.egress_https` | has been deleted |')
    expect(issue.body).toContain('[the run](https://github.com/acme/nexgile/actions/runs/1)')
    expect(issue.body).toContain('docs/runbooks/deploy-and-rollback.md')
    expect(issue.body).not.toContain('Suspended')
    // production's issue is another environment's: untouched
    expect(gh.issues[0]!.comments).toEqual([])
  })

  it('comments on the open issue the next night instead of opening another', async () => {
    const gh = fakeGitHub([
      { number: 3, title: 'Infrastructure drift in staging', state: 'open', pull_request: {}, comments: [], body: '' },
      { number: 7, title: 'Infrastructure drift in staging', state: 'open', comments: [], body: 'first night' },
    ])
    expect(await reportDrift(gh.api, 'acme/nexgile', 2, DRIFT_PLAN, ctx)).toEqual({ conclusion: 'drift', issue: 7, opened: false })
    expect(gh.issues).toHaveLength(2)
    expect(gh.issues[1]!.comments[0]).toStartWith('Still drifting on 2026-12-13')
    expect(gh.issues[1]!.comments[0]).toContain('will be created')
    // a pull request with the same title is never taken for the issue
    expect(gh.issues[0]!.comments).toEqual([])
  })

  it('closes the open issue on the first night without drift, and does nothing when none is open', async () => {
    const gh = fakeGitHub([{ number: 7, title: 'Infrastructure drift in staging', state: 'open', comments: [], body: '' }])
    expect(await reportDrift(gh.api, 'acme/nexgile', 0, NO_DRIFT_PLAN, ctx)).toEqual({ conclusion: 'success', closed: 7 })
    expect(gh.issues[0]!.state).toBe('closed')
    expect(gh.issues[0]!.state_reason).toBe('completed')
    expect(gh.issues[0]!.comments[0]).toContain('No drift in the plan of 2026-12-13')
    const quiet = fakeGitHub()
    expect(await reportDrift(quiet.api, 'acme/nexgile', 0, NO_DRIFT_PLAN, ctx)).toEqual({ conclusion: 'success', closed: null })
    expect(quiet.calls.filter((c) => !c.startsWith('GET'))).toEqual([])
  })

  it('leaves every issue alone when the plan itself failed', async () => {
    const gh = fakeGitHub([{ number: 7, title: 'Infrastructure drift in staging', state: 'open', comments: [], body: '' }])
    expect(await reportDrift(gh.api, 'acme/nexgile', 1, 'Error: No valid credential sources found', ctx)).toEqual({ conclusion: 'failure' })
    expect(gh.calls).toEqual([])
  })

  it('lists at most MAX_ROWS resources and says how many more there are', async () => {
    const many = Array.from({ length: MAX_ROWS + 5 }, (_, i) => `  # aws_route53_record.r${i} will be updated in-place`).join('\n') + '\nPlan: 0 to add, 105 to change, 0 to destroy.\n'
    const gh = fakeGitHub()
    await reportDrift(gh.api, 'acme/nexgile', 2, many, ctx)
    expect(gh.issues[0]!.body).toContain('| … | 5 more in the run\'s log |')
    expect(gh.issues[0]!.body).not.toContain(`r${MAX_ROWS}\``)
  })
})

describe('drift.ts as a command', () => {
  it('needs the environment, the exit code and the plan', () => {
    expect(() => parseDriftArgs(['--env', 'dev', '--exit-code', '2', '--plan', 'p'])).toThrow('--env must be staging or production')
    expect(() => parseDriftArgs(['--env', 'staging', '--exit-code', 'two', '--plan', 'p'])).toThrow('--exit-code')
    expect(() => parseDriftArgs(['--env', 'staging', '--exit-code', '2'])).toThrow('--plan')
    expect(parseDriftArgs(['--env', 'production', '--exit-code', '0', '--plan', 'p', '--run-url', 'u'])).toEqual({ env: 'production', exitCode: 0, plan: 'p', runUrl: 'u', githubOutput: null })
  })

  it('a failed plan writes conclusion=failure and exits 1 without calling GitHub', async () => {
    const out = join(dir, 'out-failure.txt')
    writeFileSync(out, '')
    expect(await driftMain(['--env', 'staging', '--exit-code', '1', '--plan', join(dir, 'missing.txt'), '--github-output', out], {})).toBe(1)
    expect(readFileSync(out, 'utf8')).toBe('conclusion=failure\n')
  })

  it('drift writes conclusion=drift and exits 1; no drift writes conclusion=success and exits 0 (against a fake API)', async () => {
    const issues: Array<{ number: number; title: string; state: string }> = []
    const server = Bun.serve({
      port: 0,
      async fetch(req) {
        const url = new URL(req.url)
        if (req.headers.get('authorization') !== 'Bearer fake-token') return new Response('{}', { status: 401 })
        if (req.method === 'GET' && url.pathname === '/repos/acme/nexgile/issues') return Response.json(url.searchParams.get('page') === '1' ? issues.filter((i) => i.state === 'open') : [])
        if (req.method === 'POST' && url.pathname === '/repos/acme/nexgile/issues') {
          const body = (await req.json()) as { title: string }
          issues.push({ number: 41, title: body.title, state: 'open' })
          return Response.json({ number: 41 }, { status: 201 })
        }
        if (req.method === 'POST' && url.pathname === '/repos/acme/nexgile/issues/41/comments') return Response.json({ id: 1 }, { status: 201 })
        if (req.method === 'PATCH' && url.pathname === '/repos/acme/nexgile/issues/41') {
          issues[0]!.state = 'closed'
          return Response.json({})
        }
        return new Response('{}', { status: 404 })
      },
    })
    try {
      const env = { GITHUB_TOKEN: 'fake-token', GITHUB_REPOSITORY: 'acme/nexgile', GITHUB_API_URL: `http://127.0.0.1:${server.port}`, GITHUB_SHA: ctx.sha }
      const plan = join(dir, 'plan.txt')
      writeFileSync(plan, DRIFT_PLAN)
      const out = join(dir, 'out.txt')
      writeFileSync(out, '')
      expect(await driftMain(['--env', 'staging', '--exit-code', '2', '--plan', plan, '--github-output', out], env)).toBe(1)
      expect(issues).toEqual([{ number: 41, title: issueTitle('staging'), state: 'open' }])
      writeFileSync(plan, NO_DRIFT_PLAN)
      expect(await driftMain(['--env', 'staging', '--exit-code', '0', '--plan', plan, '--github-output', out], env)).toBe(0)
      expect(issues[0]!.state).toBe('closed')
      expect(readFileSync(out, 'utf8')).toBe('conclusion=drift\nconclusion=success\n')
    } finally {
      server.stop(true)
    }
  })
})

describe('ci-job-metric', () => {
  const deps = (responses: number[]): PushDeps & { sent: Array<{ url: string; init: RequestInit }>; lines: string[] } => {
    const sent: Array<{ url: string; init: RequestInit }> = []
    const lines: string[] = []
    return {
      sent,
      lines,
      fetch: (async (url: string, init: RequestInit) => {
        sent.push({ url, init })
        return new Response('{}', { status: responses.shift() ?? 200 })
      }) as unknown as typeof fetch,
      sleep: async () => {},
      now: () => new Date('2026-12-13T04:00:00Z'),
      log: (line) => lines.push(line),
    }
  }
  const settings = { NEXGILE_OBS_OTLP_URL: 'https://otlp.example/otlp/', NEXGILE_OBS_OTLP_USER: '12345', NEXGILE_OBS_CI_TOKEN: 'glc_secret_token', GITHUB_SHA: 'abc' }

  it('reads the job, its conclusion and the environment', () => {
    expect(parseMetricArgs(['--job-name', 'drift', '--conclusion', 'drift', '--env', 'production'])).toEqual({ jobName: 'drift', conclusion: 'drift', env: 'production' })
    expect(() => parseMetricArgs(['--job-name', 'deploy', '--conclusion', 'success', '--env', 'staging'])).toThrow('--job-name')
    expect(() => parseMetricArgs(['--job-name', 'drift', '--conclusion', 'skipped', '--env', 'staging'])).toThrow('--conclusion')
  })

  it('is one counter point holding 1, labelled as the alerts select it', () => {
    const m = jobRunMetric({ jobName: 'deploy-staging', conclusion: 'failure', env: 'staging' }, new Date('2026-12-13T04:00:00Z'))
    expect(m).toMatchObject({ kind: 'sum', name: METRIC, monotonic: true, temporality: 2 })
    expect(m.points).toEqual([{ attributes: { job_name: 'deploy-staging', conclusion: 'failure' }, value: 1, startTimeUnixNano: BigInt(Date.parse('2026-12-13T04:00:00Z')) * 1_000_000n, timeUnixNano: BigInt(Date.parse('2026-12-13T04:00:00Z')) * 1_000_000n }])
  })

  it('pushes OTLP JSON to the gateway with basic auth and never prints the token', async () => {
    const d = deps([200])
    expect(await pushJobRun({ jobName: 'drift', conclusion: 'drift', env: 'staging' }, settings, d)).toBe('pushed')
    expect(d.sent).toHaveLength(1)
    expect(d.sent[0]!.url).toBe('https://otlp.example/otlp/v1/metrics')
    expect((d.sent[0]!.init.headers as Record<string, string>).authorization).toBe(`Basic ${Buffer.from('12345:glc_secret_token').toString('base64')}`)
    const body = JSON.parse(String(d.sent[0]!.init.body))
    const metric = body.resourceMetrics[0].scopeMetrics[0].metrics[0]
    expect(metric.name).toBe(METRIC)
    expect(metric.sum.dataPoints[0].attributes).toEqual(expect.arrayContaining([{ key: 'job_name', value: { stringValue: 'drift' } }, { key: 'conclusion', value: { stringValue: 'drift' } }]))
    expect(d.lines.join('\n')).not.toContain('glc_secret_token')
  })

  it('tries 3 times on a server error, and gives up at once on a refusal', async () => {
    const retried = deps([503, 502, 200])
    expect(await pushJobRun({ jobName: 'drift', conclusion: 'success', env: 'staging' }, settings, retried)).toBe('pushed')
    expect(retried.sent).toHaveLength(3)
    const refused = deps([401])
    await expect(pushJobRun({ jobName: 'drift', conclusion: 'success', env: 'staging' }, settings, refused)).rejects.toThrow('HTTP 401')
    expect(refused.sent).toHaveLength(1)
  })

  it('without its settings it says what it waits for and sends nothing', async () => {
    const d = deps([])
    expect(await pushJobRun({ jobName: 'deploy-production', conclusion: 'success', env: 'production' }, { NEXGILE_OBS_OTLP_URL: 'https://otlp.example' }, d)).toBe('waits')
    expect(d.sent).toEqual([])
    expect(d.lines[0]).toContain('waits for NEXGILE_OBS_OTLP_USER, NEXGILE_OBS_CI_TOKEN in the production GitHub environment (#580 D)')
  })
})
