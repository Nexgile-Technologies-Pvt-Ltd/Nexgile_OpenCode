/**
 * OPS-10: a recorded world for the launch gate's tests. Repository files go into a temporary directory; GitHub, the
 * metrics API, the launch status and the public web app answer from recorded data through one fake `fetch`, shaped like
 * the real APIs (GitHub's REST answers, Prometheus' instant query, the status route of step 2). In `passingWorld()`
 * every row of `CHECKS` passes for both products at the `paid` stage; each test breaks one fact and checks which rows
 * change.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { FLAGS } from '../../../apps/platform-api/src/flags/registry'
import { ACCEPTED_DOCUMENTS, currentLegalVersion } from '../../../packages/platform-client/src/legal'
import { runGate, type CliArgs, type RunReport } from '../check'
import type { Job, Run, Issue } from '../checks/github'
import { CHECKS, cosign, STATUS_COMPONENTS } from '../gate'
import type { Fetch, LaunchStatus } from '../sources'
import type { Env, Product, Stage } from '../types'

export const NOW = new Date('2027-01-15T12:00:00Z')
export const REPO = 'acme/nexgile'
export const WEB_URL = 'https://app.example.test'
export const STATUS_PAGE = 'https://status.example.test'
export const METRICS_URL = 'https://metrics.example.test'
export const STATUS_URL = 'https://ops.example.test/internal/v1/ops/launch-status'
export const GITHUB_TOKEN = 'test-github-token'
export const METRICS_KEY = 'test-metrics-key'
export const OPERATOR_TOKEN = 'test-operator-token'

/** The environment variables of a run that can reach every source of the world. */
export const SOURCES_ENV = {
  GITHUB_TOKEN,
  NEXGILE_LAUNCH_METRICS_URL: METRICS_URL,
  NEXGILE_LAUNCH_METRICS_KEY: METRICS_KEY,
  NEXGILE_LAUNCH_STATUS_URL: STATUS_URL,
  NEXGILE_LAUNCH_OPERATOR_TOKEN: OPERATOR_TOKEN,
}

/** `YYYY-MM-DD` of `n` days before NOW. */
export function dayAgo(n: number): string {
  return new Date(NOW.getTime() - n * 86_400_000).toISOString().slice(0, 10)
}

function at(daysAgo: number, hour: number, minute = 0): string {
  return `${dayAgo(daysAgo)}T${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}:00Z`
}

export interface FakeRun extends Run {
  workflow: string
  jobs: Job[]
}

export interface FakeDeployment {
  id: number
  environment: string
  sha: string
  created_at: string
  url: string
  payload: unknown
}

export type MetricKey =
  | 'apiAvailability'
  | 'apiP95'
  | 'apiP99'
  | 'gatewaySuccess'
  | 'gatewayLatency'
  | 'runnerWake'
  | 'runnerCreate'
  | 'webUp'
  | 'specsPropagation'
  | 'specsMcp'
  | 'specsCollabUp'
  | 'dumpAge'
  | 'volumesOverdue'

/** Which recorded value answers a query: the first pattern the PromQL matches (the order matters). */
const METRIC_QUERIES: Array<[MetricKey, RegExp]> = [
  ['specsMcp', /route=~"mcp/],
  ['apiAvailability', /^1 - \(\(\(sum\(increase\(http_requests_total\{/],
  ['apiP95', /^histogram_quantile\(0\.95, sum by \(le\) \(rate\(http_request_duration_seconds_bucket\{/],
  ['apiP99', /^histogram_quantile\(0\.99, sum by \(le\) \(rate\(http_request_duration_seconds_bucket\{/],
  ['gatewaySuccess', /gateway_upgrades_total\{outcome="accepted"\}/],
  ['gatewayLatency', /gateway_relay_latency_seconds_bucket/],
  ['runnerWake', /runner_wake_seconds_bucket/],
  ['runnerCreate', /runner_start_seconds_bucket/],
  ['webUp', /avg_over_time\(nexgile_synthetic_web_up\[/],
  ['specsPropagation', /specs_collab_propagation_seconds_bucket/],
  ['specsCollabUp', /avg_over_time\(nexgile_synthetic_specs_collab_up\[/],
  ['dumpAge', /^time\(\) - max\(backup_last_success_timestamp\{kind="dump"\}\)$/],
  ['volumesOverdue', /^max\(backup_volumes_overdue\)$/],
]

export interface WebPage {
  status: number
  type: string
  body: string
}

export interface World {
  /** Repository files by path */
  files: Record<string, string>
  issues: Issue[]
  workflows: Array<{ id: number; name: string; path: string; state: string }>
  runs: FakeRun[]
  environment: { status: number; body: unknown }
  protection: { status: number; body: unknown }
  rules: { status: number; body: unknown }
  deployments: FakeDeployment[]
  metrics: Record<MetricKey, number | null>
  /** Public pages by absolute URL */
  web: Record<string, WebPage>
  status: LaunchStatus
  cosign: { available: boolean; bad: string[] }
}

/** The sha of the cloud-ci.yml push run `i` days old (`i` = 0 is the newest). */
export const shaOf = (i: number) => (i + 1).toString(16).padStart(2, '0').repeat(20)
const DEPLOYED = shaOf(1)
const DIGEST = (c: string) => `sha256:${c.repeat(64)}`

export const CI_JOBS = ['unit', ...[1, 2, 3, 4].map((s) => `unit-runner (${s}/4)`), ...[1, 2, 3, 4].map((s) => `stack (${s}/4)`), 'images (platform-api)', 'images (cloud-runner)', 'licenses', 'web', 'migrations', 'web-e2e / Web end-to-end, development runner (Chromium, Firefox, WebKit)', ...['chromium', 'firefox', 'webkit'].flatMap((b) => [1, 2, 3, 4].map((s) => `web-e2e / Web end-to-end, stack (${b} ${s}/4)`)), 'web-e2e / Web security (built app, ZAP)']

let runIds = 9000

function run(workflow: string, options: { event: string; at: string; conclusion?: string; minutes?: number; sha?: string; branch?: string; number: number; jobs: Array<[string, string]> }): FakeRun {
  const id = ++runIds
  const conclusion = options.conclusion ?? 'success'
  return {
    id,
    workflow,
    run_number: options.number,
    event: options.event,
    status: 'completed',
    conclusion,
    head_branch: options.branch ?? 'main',
    head_sha: options.sha ?? shaOf(id),
    created_at: options.at,
    run_started_at: options.at,
    updated_at: new Date(Date.parse(options.at) + (options.minutes ?? 20) * 60_000).toISOString(),
    html_url: `https://github.com/${REPO}/actions/runs/${id}`,
    jobs: options.jobs.map(([name, c]) => ({ name, status: 'completed', conclusion: c, html_url: `https://github.com/${REPO}/actions/runs/${id}/job/${name.length}` })),
  }
}

function issue(number: number, id: string, state: 'open' | 'closed', labels: string[], title = 'a plan issue'): Issue {
  return { number, title: `[${id}] ${title}`, state, labels: ['platform-plan', ...labels].map((name) => ({ name })), html_url: `https://github.com/${REPO}/issues/${number}` }
}

/** Every sign-off line a product's file needs, ticked, dated 5 days ago, with a link. */
function signoffLines(product: Product): string[] {
  return CHECKS.filter((c) => c.products.includes(product)).flatMap((c) =>
    (c.signoffs ?? []).map((s) => `- [x] ${c.id} ${s.label} (checked by Aryan, ${dayAgo(5)}, https://drive.example.test/private/${c.id.toLowerCase()})`),
  )
}

const legalText = (title: string, extra = '') => `---\ntitle: ${title}\nversion: 2027-01-01\ndraft: false\n---\n\n## What this covers\n\nText.\n${extra}`

function repositoryFiles(): Record<string, string> {
  const adr = (n: number, d: string, status = 'Accepted') => [`docs/adr/${String(n).padStart(4, '0')}-decision-${d.toLowerCase()}.md`, `# ${String(n).padStart(4, '0')}. Decision ${d}\n\n- Status: ${status}\n- Date: 2026-12-01\n- Decision: ${d}\n- Decided by: Aryan (owner)\n`]
  return {
    'SECURITY.md': '# Security policy\n\n## Reporting\n\n### Scope\n\nThis policy applies to:\n- Nexgile Cloud, the hosted service\n- Nexgile Specs\n- The desktop application\n\n### Out of Scope\n\n- Denial of service\n',
    'docs/security/threat-model.md': [
      '# Threat model',
      '',
      '| # | Threat | Components | Mitigation (owner) | Test (owner) | Launch |',
      '|---|---|---|---|---|---|',
      "| T1 | Another organisation's data through the API | C2, C5 | one RBAC check per endpoint (PLT-04), row-level security (PLT-02) | route-wide isolation suite (PLT-04) | blocking |",
      '| T2 | Escape from a runner | C4 | separate kernel per tenant (RUN-09) | break-out suite (RUN-09) | blocking |',
      '| T3 | Phishing of an owner | C1 | passkeys (PLT-99) | none | not blocking (after launch) |',
      '',
    ].join('\n'),
    'docs/security/pentest.md': [
      '# Penetration test',
      '',
      '## Record',
      '',
      '- Firm: Example Security Ltd',
      `- Retest letter date: ${dayAgo(10)}`,
      `- Specs retest letter date: ${dayAgo(7)}`,
      '- Next full test due: 2027-12-01',
      '',
      '## Findings',
      '',
      '| | Critical | High | Medium | Low |',
      '|---|---|---|---|---|',
      '| Found | 1 | 3 | 5 | 8 |',
      '| Open after the retest | 0 | 0 | 2 | 4 |',
      '',
    ].join('\n'),
    'docs/launch/cloud.md': ['# Cloud launch', '', 'Current stage: internal', '', '## Sign-offs', '', ...signoffLines('cloud'), ''].join('\n'),
    'docs/launch/specs.md': ['# Specs launch', '', 'Current stage: internal', '', '## Sign-offs', '', ...signoffLines('specs'), ''].join('\n'),
    'docs/launch/beta-onboarding.md': '# Beta onboarding\n\n## Getting started\n',
    'infra/observability/alerts/api.yaml': [
      'groups:',
      '  - name: api',
      '    rules:',
      '      - alert: ApiAvailability',
      '        expr: nexgile:api_errors:ratio_rate1h > (14.4 * 0.005)',
      '        for: 2m',
      '        labels: { severity: page, owner: OPS-04 }',
      '        annotations:',
      '          runbook_url: docs/runbooks/api.md',
      '      - alert: ApiLatency',
      '        expr: |',
      '          histogram_quantile(0.95, sum by (le) (rate(http_request_duration_seconds_bucket[5m])))',
      '            > 0.3',
      '        labels:',
      '          severity: ticket',
      '        annotations:',
      '          runbook_url: docs/runbooks/api.md',
      '',
    ].join('\n'),
    'infra/observability/alerts/email.yaml': [
      'groups:',
      '  - name: email',
      '    rules:',
      '      - alert: EmailOutboxBacklog',
      '        expr: max(email_outbox_pending) > 100',
      '        labels:',
      '          severity: page',
      '          owner: PLT-12',
      '        annotations:',
      '          runbook_url: docs/runbooks/email.md',
      '      - alert: EmailFailures',
      '        expr: >-',
      '          sum(rate(emails_sent_total{outcome="failed"}[15m]))',
      '            / sum(rate(emails_sent_total[15m])) > 0.05',
      '        labels: { severity: ticket }',
      '        annotations:',
      '          runbook_url: docs/runbooks/email.md',
      '',
    ].join('\n'),
    'docs/runbooks/api.md': '# API\n',
    'docs/runbooks/email.md': '# Email\n',
    'docs/runbooks/security-incident.md': '# Security incident\n',
    'docs/runbooks/data-breach.md': '# Data breach\n\nNotify the supervisory authority within 72 hours.\n',
    'docs/runbooks/game-days.md': ['# Game days', '', '| Date | Scenario | Outcome |', '|---|---|---|', `| ${dayAgo(150)} | Database failover | met |`, `| ${dayAgo(56)} | Gateway loss | met |`, ''].join('\n'),
    'docs/runbooks/dr-drill-log.md': [
      '# Drill log',
      '',
      '| Date | Scenario | Environment | RPO | RTO | Result |',
      '|---|---|---|---|---|---|',
      `| ${dayAgo(11)} | Production database restore | production | 4 min | 38 min | met |`,
      `| ${dayAgo(9)} | Volume restore | production | 3 h | 12 min | met |`,
      `| ${dayAgo(8)} | Object restore | production | none | 9 min | met |`,
      `| ${dayAgo(66)} | Region game day | staging | 10 min | 3 h | met |`,
      '',
    ].join('\n'),
    ...Object.fromEntries([adr(1, 'D1', 'Proposed'), adr(2, 'D2'), adr(4, 'D4'), adr(6, 'D6'), adr(7, 'D7'), adr(9, 'D9'), adr(10, 'D10')]),
    'docs/cloud/capacity-and-cost.md': [
      '# Capacity and cost',
      '',
      '## Local results',
      '',
      '| Scenario (local, 0.05) | Run | Result | Measured |',
      '|---|---|---|---|',
      '| L1 API | 120 s | failed | p95 2 s |',
      '',
      '## Launch-scale results',
      '',
      '| Scenario (launch scale) | Date | Run | Result | Measured |',
      '|---|---|---|---|---|',
      ...['L1 API', 'L2 Sign-in', 'L3 Tasks', 'L4 Gateway', 'L5 Runners', 'L6 Co-editing', 'L7 MCP', 'L8 Webhooks', 'L9 Exports'].map((s, i) => `| ${s} | ${dayAgo(20 + i)} | 30 min | passed | within targets |`),
      `| GA full scale | ${dayAgo(15)} | 2 h | passed | within targets |`,
      '',
    ].join('\n'),
    'apps/web/src/legal/terms.md': legalText('Terms of service', '\n## Your account\n\nText.\n'),
    'apps/web/src/legal/acceptable-use.md': legalText('Acceptable use'),
    'apps/web/src/legal/privacy.md': legalText('Privacy policy'),
    'apps/web/src/legal/dpa.md': legalText('Data processing agreement'),
    'apps/web/src/legal/subprocessors.md': legalText('Subprocessors'),
    'apps/web/src/legal/cookies.md': legalText('Cookies'),
    'infra/tests/isolation/storage.isolation.ts': '// object storage cases\n',
    'infra/tests/isolation/routes.isolation.ts': '// route cases\n',
  }
}

function manifest(sha: string) {
  const publicEnv = { NEXGILE_WEB_PUBLIC_STATUS_URL: STATUS_PAGE, NEXGILE_WEB_PUBLIC_RELEASE: sha }
  return {
    sha,
    createdAt: at(1, 11),
    images: { 'platform-api': `ghcr.io/acme/platform-api@${DIGEST('a')}`, 'cloud-runner': `ghcr.io/acme/cloud-runner@${DIGEST('b')}` },
    web: { staging: { prefix: `web/${sha}`, indexSha256: 'c'.repeat(64), publicEnv }, production: { prefix: `web/${sha}`, indexSha256: 'c'.repeat(64), publicEnv } },
    migrations: ['0042_legal_acceptances.sql'],
    sbom: { 'platform-api': 'sbom/platform-api.spdx.json', 'cloud-runner': 'sbom/cloud-runner.spdx.json' },
  }
}

/** A world in which every row of `CHECKS` passes, for both products, at every stage. */
export function passingWorld(): World {
  runIds = 9000
  const runs: FakeRun[] = []
  // cloud-ci.yml: a run cancelled by a newer push, 12 passing pushes, and a failing run on another branch
  runs.push(run('cloud-ci.yml', { event: 'push', at: at(0, 11), conclusion: 'cancelled', number: 513, sha: 'f'.repeat(40), jobs: CI_JOBS.map((j) => [j, 'cancelled']) }))
  for (let i = 0; i < 12; i++) runs.push(run('cloud-ci.yml', { event: 'push', at: at(i, 9), number: 512 - i, sha: shaOf(i), jobs: CI_JOBS.map((j) => [j, 'success']) }))
  runs.push(run('cloud-ci.yml', { event: 'push', at: at(0, 10), conclusion: 'failure', number: 400, branch: 'feature/x', jobs: [['stack', 'failure']] }))
  for (let n = 0; n < 14; n++) {
    runs.push(run('cloud-drift.yml', { event: 'schedule', at: at(n, 3), number: 300 - n, jobs: [['drift (staging)', 'success'], ['drift (production)', 'success']] }))
    runs.push(run('isolation-nightly.yml', { event: 'schedule', at: at(n, 2), number: 200 - n, jobs: [['isolation (staging)', 'success'], ['specs (staging)', 'success']] }))
  }
  runs.push(run('cloud-rollback.yml', { event: 'workflow_dispatch', at: at(5, 10), minutes: 7, number: 12, jobs: [['rollback (staging)', 'success'], ['rollback (production)', 'success']] }))
  runs.push(run('cloud-rollback.yml', { event: 'workflow_dispatch', at: at(45, 10), minutes: 30, number: 11, jobs: [['rollback (production)', 'success']] }))

  const issues: Issue[] = [
    issue(422, 'OPS-10', 'open', ['priority: P0', 'product: cloud', 'product: specs'], 'Production launch gate'),
    issue(401, 'PLT-02', 'closed', ['priority: P0', 'product: cloud']),
    issue(402, 'PLT-04', 'closed', ['priority: P0', 'product: cloud']),
    issue(403, 'RUN-09', 'closed', ['priority: P0', 'product: cloud']),
    issue(404, 'PLT-99', 'open', ['priority: P2', 'product: cloud'], 'Passkeys'),
    issue(405, 'OPS-09', 'closed', ['priority: P1', 'product: cloud', 'product: specs']),
    issue(406, 'PLT-11', 'closed', ['priority: P1', 'product: cloud']),
    issue(407, 'PLT-16', 'closed', ['priority: P1', 'product: cloud']),
    issue(408, 'WEB-18', 'closed', ['priority: P1', 'product: cloud']),
    issue(409, 'SPC-07', 'open', ['priority: P1', 'product: specs', 'deferred'], 'Deferred by Aryan'),
    issue(410, 'WEB-30', 'open', ['priority: P2', 'product: cloud']),
    issue(411, 'SPC-02', 'closed', ['priority: P0', 'product: specs']),
    { number: 412, title: '[OPS-10] M1 pull request', state: 'open', labels: [{ name: 'platform-plan' }, { name: 'priority: P0' }, { name: 'product: cloud' }], pull_request: {} },
    { number: 413, title: 'A follow-up without a plan id', state: 'open', labels: [{ name: 'platform-plan' }, { name: 'priority: P2' }, { name: 'product: cloud' }] },
  ]

  return {
    files: repositoryFiles(),
    issues,
    workflows: ['cloud-ci.yml', 'cloud-rollback.yml', 'cloud-drift.yml', 'isolation-nightly.yml', 'security.yml'].map((f, i) => ({ id: 100 + i, name: f.replace('.yml', ''), path: `.github/workflows/${f}`, state: 'active' })),
    runs,
    environment: { status: 200, body: { name: 'production', protection_rules: [{ id: 1, type: 'wait_timer', wait_timer: 0 }, { id: 2, type: 'required_reviewers', reviewers: [{ type: 'User', reviewer: { login: 'owner' } }] }] } },
    protection: { status: 200, body: { strict: true, contexts: ['sast', 'custom-rules', 'dependencies', 'unit'], checks: [{ context: 'sast' }, { context: 'custom-rules' }, { context: 'dependencies' }, { context: 'unit' }] } },
    rules: { status: 200, body: [{ type: 'required_status_checks', parameters: { required_status_checks: [{ context: 'security / secrets' }, { context: 'workflows' }] } }] },
    deployments: [
      { id: 77, environment: 'production', sha: DEPLOYED, created_at: at(1, 12), url: `https://api.github.com/repos/${REPO}/deployments/77`, payload: { manifest: manifest(DEPLOYED), storageCheck: { ok: true } } },
      { id: 76, environment: 'staging', sha: DEPLOYED, created_at: at(1, 11), url: `https://api.github.com/repos/${REPO}/deployments/76`, payload: JSON.stringify({ manifest: manifest(DEPLOYED), storageCheck: { ok: true } }) },
      { id: 70, environment: 'production', sha: shaOf(6), created_at: at(6, 12), url: `https://api.github.com/repos/${REPO}/deployments/70`, payload: { manifest: manifest(shaOf(6)), storageCheck: { ok: false, detail: 'an older deploy' } } },
    ],
    metrics: {
      apiAvailability: 0.9996,
      apiP95: 0.12,
      apiP99: 0.4,
      gatewaySuccess: 0.9995,
      gatewayLatency: 0.01,
      runnerWake: 12,
      runnerCreate: 40,
      webUp: 0.9999,
      specsPropagation: 0.1,
      specsMcp: 0.9995,
      specsCollabUp: 0.9995,
      dumpAge: 3600,
      volumesOverdue: 0,
    },
    web: {
      ...Object.fromEntries(['terms', 'acceptable-use', 'privacy', 'subprocessors', 'cookies', 'dpa', 'notices'].map((p) => [`${WEB_URL}/legal/${p}`, { status: 200, type: 'text/html; charset=utf-8', body: '<!doctype html><div id="root"></div>' }])),
      [`${WEB_URL}/NOTICE.txt`]: { status: 200, type: 'text/plain', body: 'Nexgile Code\n\nThis product includes software developed by Craft Docs Ltd. (Craft Agents).\n' },
      [`${WEB_URL}/.well-known/security.txt`]: { status: 200, type: 'text/plain', body: 'Contact: mailto:security@example.test\nExpires: 2027-06-30T00:00:00.000Z\nPolicy: https://example.test/security\n' },
      [STATUS_PAGE]: { status: 200, type: 'text/html', body: `<html><body>${STATUS_COMPONENTS.map((c) => `<li>${c}: Operational</li>`).join('')}</body></html>` },
    },
    status: {
      env: 'production',
      release: DEPLOYED,
      flags: FLAGS.map((f) => ({ key: f.key, enabled: f.killSwitch, killSwitch: f.killSwitch })),
      betaAllowlist: true,
      maxRunningRunners: 20,
      externalOrgs: 3,
      externalUsers: 9,
      abuseDetectorLastRunAt: new Date(NOW.getTime() - 5 * 60_000).toISOString(),
      retentionJobLastRunAt: new Date(NOW.getTime() - 30 * 60_000).toISOString(),
      legalVersions: Object.fromEntries(ACCEPTED_DOCUMENTS.map((d) => [d, currentLegalVersion(d).version])),
      emailProvider: 'smtp',
    },
    cosign: { available: true, bad: [] },
  }
}

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
}

function github(world: World, url: URL, headers: Headers): Response {
  if (headers.get('authorization') !== `Bearer ${GITHUB_TOKEN}`) return json(401, { message: 'Bad credentials' })
  const prefix = `/repos/${REPO}/`
  if (!url.pathname.startsWith(prefix)) return json(404, { message: 'Not Found' })
  const path = url.pathname.slice(prefix.length)
  const q = url.searchParams
  const perPage = Number(q.get('per_page') ?? 30)
  const page = Number(q.get('page') ?? 1)
  const paged = <T>(list: T[]) => list.slice((page - 1) * perPage, page * perPage)
  if (path === 'issues') {
    let list = world.issues
    if (q.get('state') !== 'all') list = list.filter((i) => i.state === (q.get('state') ?? 'open'))
    for (const label of (q.get('labels') ?? '').split(',').filter(Boolean)) list = list.filter((i) => i.labels.some((l) => l.name === label))
    return json(200, paged(list))
  }
  if (path === 'actions/workflows') return json(200, { total_count: world.workflows.length, workflows: world.workflows })
  let m = /^actions\/workflows\/([^/]+)\/runs$/.exec(path)
  if (m) {
    const file = m[1]!
    if (!world.workflows.some((w) => w.path.endsWith(`/${file}`))) return json(404, { message: 'Not Found' })
    let list = world.runs.filter((r) => r.workflow === file)
    if (q.get('branch')) list = list.filter((r) => r.head_branch === q.get('branch'))
    if (q.get('status')) list = list.filter((r) => r.status === q.get('status') || r.conclusion === q.get('status'))
    if (q.get('event')) list = list.filter((r) => r.event === q.get('event'))
    if (q.get('head_sha')) list = list.filter((r) => r.head_sha === q.get('head_sha'))
    list = [...list].sort((a, b) => (a.created_at < b.created_at ? 1 : -1))
    return json(200, { total_count: list.length, workflow_runs: paged(list).map(({ jobs: _jobs, workflow: _workflow, ...r }) => r) })
  }
  m = /^actions\/runs\/(\d+)\/jobs$/.exec(path)
  if (m) {
    const found = world.runs.find((r) => r.id === Number(m![1]))
    return found ? json(200, { total_count: found.jobs.length, jobs: paged(found.jobs) }) : json(404, { message: 'Not Found' })
  }
  if (path === 'environments/production') return json(world.environment.status, world.environment.body)
  if (path === 'rules/branches/main') return json(world.rules.status, world.rules.body)
  if (path === 'branches/main/protection/required_status_checks') return json(world.protection.status, world.protection.body)
  if (path === 'deployments') {
    const list = world.deployments.filter((d) => !q.get('environment') || d.environment === q.get('environment')).sort((a, b) => (a.created_at < b.created_at ? 1 : -1))
    return json(200, paged(list))
  }
  return json(404, { message: 'Not Found' })
}

function metrics(world: World, url: URL, headers: Headers): Response {
  if (headers.get('authorization') !== `Bearer ${METRICS_KEY}`) return json(401, { status: 'error', error: 'unauthorized' })
  if (url.pathname !== '/api/v1/query') return json(404, { status: 'error', error: 'not found' })
  const query = url.searchParams.get('query') ?? ''
  if (Number(url.searchParams.get('time')) !== NOW.getTime() / 1000) return json(400, { status: 'error', error: 'unexpected time' })
  if (query.includes('$W') || (query.includes('[') && !/\[(14d|30d)\]/.test(query))) return json(400, { status: 'error', error: `unexpected window in ${query}` })
  const key = METRIC_QUERIES.find(([, re]) => re.test(query))?.[0]
  if (!key) return json(400, { status: 'error', errorType: 'bad_data', error: `no recorded answer for ${query}` })
  const value = world.metrics[key]
  return json(200, { status: 'success', data: { resultType: 'vector', result: value === null ? [] : [{ metric: {}, value: [NOW.getTime() / 1000, String(value)] }] } })
}

function status(world: World, headers: Headers): Response {
  if (headers.get('authorization') !== `Bearer ${OPERATOR_TOKEN}`) return json(401, { type: 'about:blank', title: 'Unauthorized', status: 401 })
  if (!/^[a-z0-9][a-z0-9._-]{0,63}$/.test(headers.get('x-nexgile-operator') ?? '')) return json(400, { type: 'about:blank', title: 'Bad Request', status: 400 })
  return json(200, world.status)
}

export interface FetchCall {
  url: string
  method: string
  authorization: string | null
}

/** The world's fake `fetch`; every call is recorded in `calls`. */
export function fakeFetch(world: World, calls: FetchCall[] = []): Fetch {
  return async (input, init) => {
    calls.push({ url: input, method: init?.method ?? 'GET', authorization: new Headers(init?.headers).get('authorization') })
    if ((init?.method ?? 'GET') !== 'GET') return json(405, { message: 'the recorded world only answers GET' })
    const url = new URL(input)
    const headers = new Headers(init?.headers)
    if (url.origin === 'https://api.github.com') return github(world, url, headers)
    if (url.origin === METRICS_URL) return metrics(world, url, headers)
    if (url.href === STATUS_URL) return status(world, headers)
    const page = world.web[url.href] ?? world.web[url.href.replace(/\/$/, '')]
    if (page) return new Response(page.body, { status: page.status, headers: { 'content-type': page.type } })
    return new Response('Not Found', { status: 404, headers: { 'content-type': 'text/plain' } })
  }
}

/** A `fetch` for a machine without network: every request fails as an unreachable host does. */
export const offlineFetch: Fetch = async (input) => {
  throw new TypeError(`Unable to connect. Is the computer able to access the url? (${new URL(input).host})`)
}

const roots: string[] = []

/** Writes the world's repository files into a new temporary directory. */
export function writeRepo(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), 'nexgile-launch-'))
  roots.push(root)
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true })
    writeFileSync(join(root, path), text)
  }
  return root
}

/** Removes every directory `writeRepo` made (afterAll). */
export function removeRepos(): void {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
}

/** Puts the world's cosign answers in place of the real binary; returns the function that restores it. */
export function stubCosign(world: World): () => void {
  const original = { available: cosign.available, verify: cosign.verify }
  cosign.available = () => world.cosign.available
  cosign.verify = (ref) => !world.cosign.bad.includes(ref)
  return () => Object.assign(cosign, original)
}

export interface WorldRun {
  report: RunReport
  calls: FetchCall[]
  root: string
}

/** One `launch:check` run against the world, as `check.ts` makes it (environment variables, fetch, repository). */
export async function runWorld(world: World, options: { product?: Product; stage?: Stage; env?: Env; sources?: Record<string, string>; webUrl?: string | null } = {}): Promise<WorldRun> {
  const root = writeRepo(world.files)
  const calls: FetchCall[] = []
  const restore = stubCosign(world)
  try {
    const args: CliArgs = { product: options.product ?? 'cloud', stage: options.stage ?? 'paid', env: options.env ?? 'production', repo: REPO, writeDocs: false, ...(options.webUrl === null ? {} : { webUrl: options.webUrl ?? WEB_URL }) }
    const report = await runGate({ args, env: options.sources ?? SOURCES_ENV, repoRoot: root, now: NOW, fetch: fakeFetch(world, calls) })
    return { report, calls, root }
  } finally {
    restore()
  }
}

/** The row outcomes of a report, by id. */
export function outcomes(report: RunReport): Record<string, string> {
  return Object.fromEntries(report.rows.map((r) => [r.id, r.outcome]))
}
