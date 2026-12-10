/**
 * OPS-04 M2: apply.ts against a fake Grafana Cloud stack (the metrics and log rulers' config API, Mimir's
 * Alertmanager, Grafana's folders, dashboards, search and annotations, Synthetic Monitoring and the query API) and a
 * fake Statuspage (statuspage/fake.ts), so the deploy job's step is checked without an account (#580 D).
 */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { resolve } from 'node:path'
import { CHECK_IMAGES } from '../apply-check.ts'
import { DASHBOARDS } from '../dashboards/build.ts'
import { deployableRuleFiles, type RuleGroup } from '../rules.ts'
import {
  applyAlertmanager,
  canonical,
  createHttp,
  dashboardFiles,
  main,
  mimirRuler,
  missingSettings,
  namespaceOf,
  parseArgs,
  redact,
  runnerAlertNames,
  syncRules,
  withRunbookLinks,
  applySynthetics,
  applyStatuspage,
  type Endpoint,
} from '../apply.ts'
import { STATUS_COMPONENTS } from '../../../scripts/launch/gate.ts'
import { COMPONENTS } from '../statuspage/components.js'
import { FakeStatuspage } from '../statuspage/fake.ts'
import { incidentTemplates } from '../statuspage/templates.ts'
import { CHECKS, PROBES } from '../synthetics/checks.ts'

/** Every check staging gets: the k6 checks, then the two certificate checks. */
const JOBS = [...CHECKS.map((c) => c.job), 'nexgile-tls-app', 'nexgile-tls-frames']

const ROOT = resolve(import.meta.dir, '..', '..', '..')
const TOKEN = 'glc_fake-access-policy-token-0001'
const GRAFANA_TOKEN = 'glsa_fake-service-account-token-0002'
const PAGE_URL = 'https://irm.example.test/integrations/v1/alertmanager/page-secret-0003/'
const TICKET_URL = 'https://irm.example.test/integrations/v1/alertmanager/ticket-secret-0004/'
const SM_TOKEN = 'sm-fake-access-token-0005'
const STAGING_ORIGIN = 'https://app.staging.example.test'
const SHA = 'a'.repeat(40)

interface Recorded {
  method: string
  path: string
  auth: string | null
  type: string | null
  body: string
}

/** One fake stack: every API apply.ts calls, in memory. */
class FakeStack {
  mimir: Record<string, RuleGroup[]> = {}
  loki: Record<string, RuleGroup[]> = {}
  alertmanager: string | null = null
  folders = new Map<string, string>()
  /** Folders the token may not see (Grafana leaves them out of the list). */
  hiddenFolders = new Set<string>()
  dashboards = new Map<string, { json: Record<string, unknown>; folderUid: string }>()
  annotations: Array<{ time: number; tags: string[]; text: string }> = []
  /** Synthetic Monitoring: its public probes and the tenant's checks. */
  probes: Array<{ id: number; name: string }> = []
  checks: Array<Record<string, unknown> & { id: number; tenantId: number; job: string }> = []
  nextCheckId = 100
  queryResult: Array<{ metric: Record<string, string>; value: [number, string] }> = []
  requests: Recorded[] = []
  /** Answers to give before the real ones, first matching path first. */
  failures: Array<{ path: RegExp; status: number; body: string; times: number }> = []
  server!: ReturnType<typeof Bun.serve>

  get url() {
    return `http://127.0.0.1:${this.server.port}`
  }

  start() {
    this.server = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: (req) => this.handle(req) })
  }

  reset() {
    this.mimir = {}
    this.loki = {}
    this.alertmanager = null
    this.folders.clear()
    this.hiddenFolders.clear()
    this.dashboards.clear()
    this.annotations = []
    this.probes = [
      { id: 7, name: 'Frankfurt' },
      { id: 12, name: 'London' },
      { id: 30, name: 'Mumbai' },
      { id: 41, name: 'Ohio' },
    ]
    this.checks = []
    this.nextCheckId = 100
    this.queryResult = []
    this.requests = []
    this.failures = []
  }

  writes() {
    return this.requests.filter((r) => r.method !== 'GET')
  }

  private async handle(req: Request): Promise<Response> {
    const url = new URL(req.url)
    const path = url.pathname
    const body = await req.text()
    this.requests.push({ method: req.method, path: path + url.search, auth: req.headers.get('authorization'), type: req.headers.get('content-type'), body })
    const failure = this.failures.find((f) => f.times > 0 && f.path.test(path))
    if (failure) {
      failure.times--
      return new Response(failure.body, { status: failure.status })
    }
    const auth = req.headers.get('authorization') ?? ''
    if (path.startsWith('/api/v1/check') || path.startsWith('/api/v1/probe')) {
      if (auth !== `Bearer ${SM_TOKEN}`) return Response.json({ msg: 'invalid authentication credentials' }, { status: 401 })
      return this.sm(req.method, path, body)
    }
    if (path.startsWith('/api/') && !path.startsWith('/api/v1/alerts')) {
      if (auth !== `Bearer ${GRAFANA_TOKEN}`) return new Response('{"message":"Unauthorized"}', { status: 401 })
      return this.grafana(req.method, path, url, body)
    }
    const user = path.startsWith('/loki/') ? 'loki-user' : 'mimir-user'
    if (auth !== `Basic ${Buffer.from(`${user}:${TOKEN}`).toString('base64')}`) return new Response('authentication error: invalid token', { status: 401 })
    if (path.startsWith('/prometheus/config/v1/rules')) return this.ruler(this.mimir, '/prometheus/config/v1/rules', req.method, path, body)
    if (path.startsWith('/loki/api/v1/rules')) return this.ruler(this.loki, '/loki/api/v1/rules', req.method, path, body)
    if (path === '/api/v1/alerts') {
      if (req.method === 'GET') return this.alertmanager === null ? new Response('alertmanager storage object not found', { status: 404 }) : new Response(Bun.YAML.stringify({ template_files: {}, alertmanager_config: this.alertmanager }))
      const parsed = Bun.YAML.parse(body) as { alertmanager_config: string }
      Bun.YAML.parse(parsed.alertmanager_config)
      this.alertmanager = parsed.alertmanager_config
      return new Response(null, { status: 201 })
    }
    if (path === '/prometheus/api/v1/query') {
      return Response.json({ status: 'success', data: { resultType: 'vector', result: this.queryResult } })
    }
    return new Response('not found', { status: 404 })
  }

  private ruler(store: Record<string, RuleGroup[]>, base: string, method: string, path: string, body: string): Response {
    const [ns, group] = path.slice(base.length + 1).split('/').map(decodeURIComponent)
    if (method === 'GET' && !ns) {
      return Object.keys(store).length === 0 ? new Response('no rule groups found', { status: 404 }) : new Response(Bun.YAML.stringify(store), { headers: { 'content-type': 'application/yaml' } })
    }
    if (method === 'POST' && ns && !group) {
      const parsed = Bun.YAML.parse(body) as RuleGroup
      if (!parsed?.name || !Array.isArray(parsed.rules) || parsed.rules.length === 0) return new Response('invalid rule group', { status: 400 })
      store[ns] = [...(store[ns] ?? []).filter((g) => g.name !== parsed.name), parsed]
      return new Response('{"status":"success"}', { status: 202 })
    }
    if (method === 'DELETE' && ns && group) {
      store[ns] = (store[ns] ?? []).filter((g) => g.name !== group)
      if (store[ns]!.length === 0) delete store[ns]
      return new Response(null, { status: 202 })
    }
    if (method === 'DELETE' && ns) {
      delete store[ns]
      return new Response(null, { status: 202 })
    }
    return new Response('bad request', { status: 400 })
  }

  /** Synthetic Monitoring's API, as apply.ts uses it (an add with an id, or an update without the ids, is refused). */
  private sm(method: string, path: string, body: string): Response {
    if (method === 'GET' && path === '/api/v1/probe/list') return Response.json(this.probes)
    if (method === 'GET' && path === '/api/v1/check/list') return Response.json(this.checks)
    if (method === 'POST' && path === '/api/v1/check/add') {
      const check = JSON.parse(body) as Record<string, unknown> & { job: string }
      if ('id' in check || 'tenantId' in check) return Response.json({ msg: 'id and tenantId must not be set' }, { status: 400 })
      if (this.checks.some((c) => c.job === check.job && c.target === check.target)) return Response.json({ msg: 'check already exists' }, { status: 409 })
      const stored = { ...check, id: this.nextCheckId++, tenantId: 9, created: 1, modified: 1 }
      this.checks.push(stored)
      return Response.json(stored)
    }
    if (method === 'POST' && path === '/api/v1/check/update') {
      const check = JSON.parse(body) as Record<string, unknown> & { id?: number; tenantId?: number; job: string }
      const at = this.checks.findIndex((c) => c.id === check.id)
      if (at < 0 || check.tenantId !== 9) return Response.json({ msg: 'check not found' }, { status: 404 })
      this.checks[at] = { ...check, id: check.id!, tenantId: 9, created: 1, modified: 2 }
      return Response.json(this.checks[at])
    }
    if (method === 'DELETE' && path.startsWith('/api/v1/check/delete/')) {
      const id = Number(path.slice('/api/v1/check/delete/'.length))
      if (!this.checks.some((c) => c.id === id)) return Response.json({ msg: 'check not found' }, { status: 404 })
      this.checks = this.checks.filter((c) => c.id !== id)
      return Response.json({ msg: 'check deleted', checkId: id })
    }
    return Response.json({ msg: 'not found' }, { status: 404 })
  }

  private grafana(method: string, path: string, url: URL, body: string): Response {
    if (method === 'GET' && path === '/api/folders') {
      return Response.json([...this.folders].filter(([uid]) => !this.hiddenFolders.has(uid)).map(([uid, title]) => ({ uid, title })))
    }
    if (method === 'POST' && path === '/api/folders') {
      const { uid, title } = JSON.parse(body) as { uid: string; title: string }
      if (this.folders.has(uid)) return Response.json({ message: 'a folder with the same uid already exists' }, { status: 409 })
      this.folders.set(uid, title)
      return Response.json({ uid, title })
    }
    if (method === 'POST' && path === '/api/dashboards/db') {
      const { dashboard, folderUid, overwrite } = JSON.parse(body) as { dashboard: Record<string, unknown>; folderUid: string; overwrite: boolean }
      if (!this.folders.has(folderUid)) return Response.json({ message: 'folder not found' }, { status: 400 })
      if (dashboard.id !== null) return Response.json({ message: 'dashboard not found' }, { status: 404 })
      if (this.dashboards.has(String(dashboard.uid)) && !overwrite) return Response.json({ message: 'version-mismatch' }, { status: 412 })
      this.dashboards.set(String(dashboard.uid), { json: dashboard, folderUid })
      return Response.json({ status: 'success', uid: dashboard.uid })
    }
    if (method === 'GET' && path === '/api/search') {
      const folder = url.searchParams.get('folderUIDs')
      return Response.json([...this.dashboards].filter(([, d]) => d.folderUid === folder).map(([uid, d]) => ({ uid, folderUid: d.folderUid, type: 'dash-db' })))
    }
    if (method === 'DELETE' && path.startsWith('/api/dashboards/uid/')) {
      this.dashboards.delete(decodeURIComponent(path.slice('/api/dashboards/uid/'.length)))
      return Response.json({ message: 'deleted' })
    }
    if (method === 'POST' && path === '/api/annotations') {
      this.annotations.push(JSON.parse(body) as { time: number; tags: string[]; text: string })
      return Response.json({ id: this.annotations.length, message: 'Annotation added' })
    }
    return Response.json({ message: 'not found' }, { status: 404 })
  }
}

const stack = new FakeStack()
const statuspage = new FakeStatuspage()

function settings(overrides: Record<string, string | undefined> = {}): Record<string, string | undefined> {
  return {
    NEXGILE_OBS_MIMIR_URL: stack.url,
    NEXGILE_OBS_MIMIR_USER: 'mimir-user',
    NEXGILE_OBS_LOKI_URL: stack.url,
    NEXGILE_OBS_LOKI_USER: 'loki-user',
    NEXGILE_OBS_ALERTMANAGER_URL: stack.url,
    NEXGILE_OBS_TOKEN: TOKEN,
    NEXGILE_OBS_GRAFANA_URL: stack.url,
    NEXGILE_OBS_GRAFANA_TOKEN: GRAFANA_TOKEN,
    NEXGILE_OBS_OTLP_URL: 'https://otlp.example.test/otlp',
    NEXGILE_OBS_OTLP_USER: '123456',
    NEXGILE_ALERTS_PAGE_WEBHOOK_URL: PAGE_URL,
    NEXGILE_ALERTS_TICKET_WEBHOOK_URL: TICKET_URL,
    NEXGILE_OBS_SM_URL: stack.url,
    NEXGILE_OBS_SM_TOKEN: SM_TOKEN,
    NEXGILE_STAGING_DOMAIN: 'staging.example.test',
    NEXGILE_STAGING_FRAMES_DOMAIN: 'frames-staging.example.test',
    GITHUB_SHA: SHA,
    GITHUB_REPOSITORY: 'owner/repo',
    ...overrides,
  }
}

/** Production's: its domain and the status page as well. */
function production(overrides: Record<string, string | undefined> = {}): Record<string, string | undefined> {
  return settings({
    NEXGILE_PRODUCTION_DOMAIN: 'cloud.example.test',
    NEXGILE_PRODUCTION_FRAMES_DOMAIN: 'frames.example.test',
    NEXGILE_STATUSPAGE_URL: statuspage.url,
    NEXGILE_STATUSPAGE_PAGE_ID: statuspage.pageId,
    NEXGILE_STATUSPAGE_TOKEN: statuspage.token,
    ...overrides,
  })
}

/** kubectl as the deploy job runs it: what it was asked, answered with success. */
const kubectl: string[] = []
async function run(argv: string[], env = settings()) {
  const out: string[] = []
  const err: string[] = []
  const code = await main(argv, { env, log: (l) => out.push(l), error: (l) => err.push(l), backoffMs: [5, 5], now: () => 1_765_000_000_000, run: (a) => (kubectl.push(a.slice(0, 2).join(' ')), { status: 0, output: '' }) })
  return { code, out: out.join('\n'), err: err.join('\n') }
}

const FILES = deployableRuleFiles(ROOT)
const PROM_FILES = FILES.filter((f) => f.kind === 'prometheus')
const LOKI_FILES = FILES.filter((f) => f.kind === 'loki')

beforeAll(() => {
  stack.start()
  statuspage.start()
})
afterAll(() => {
  stack.server.stop(true)
  statuspage.stop()
})
beforeEach(() => {
  stack.reset()
  statuspage.reset()
  kubectl.length = 0
})

describe('apply.ts rules', () => {
  test('loads every deployable group into its ruler, one nexgile- namespace per file, with runbook links at the commit', async () => {
    const r = await run(['rules', '--env', 'staging'])
    expect(r.err).toBe('')
    expect(r.code).toBe(0)
    expect(Object.keys(stack.mimir).sort()).toEqual(PROM_FILES.map(namespaceOf).sort())
    expect(Object.keys(stack.loki).sort()).toEqual(LOKI_FILES.map(namespaceOf).sort())
    expect(Object.keys(stack.loki)).toContain('nexgile-platform-logs')
    for (const file of PROM_FILES) {
      const loaded = stack.mimir[namespaceOf(file)]!
      expect(loaded.map((g) => g.name).sort()).toEqual(file.groups.map((g) => g.name).sort())
      for (const group of file.groups) expect(canonical(loaded.find((g) => g.name === group.name))).toBe(canonical(withRunbookLinks([group], `https://github.com/owner/repo/blob/${SHA}`)[0]))
    }
    const rules = Object.values(stack.mimir).flat().flatMap((g) => g.rules)
    // the rules that are off never reach the ruler
    expect(rules.some((rule) => (rule.labels as Record<string, string> | undefined)?.enabled === 'false')).toBe(false)
    const skipped = FILES.flatMap((f) => f.skipped)
    expect(skipped.length).toBeGreaterThan(0)
    for (const name of skipped) expect(rules.some((rule) => rule.alert === name)).toBe(false)
    for (const rule of rules.filter((x) => typeof x.alert === 'string')) {
      expect((rule.annotations as Record<string, string>).runbook_url).toMatch(new RegExp(`^https://github\\.com/owner/repo/blob/${SHA}/docs/runbooks/[a-z0-9-]+\\.md(#[a-z0-9-]+)?$`))
    }
    const total = FILES.reduce((n, f) => n + f.groups.length, 0)
    expect(stack.writes()).toHaveLength(total)
    expect(stack.writes().every((w) => w.type === 'application/yaml')).toBe(true)
    expect(r.out).toContain(`metrics ruler: ${PROM_FILES.reduce((n, f) => n + f.groups.length, 0)} created, 0 changed, 0 unchanged, 0 deleted`)
  })

  test('a second run changes nothing and sends no write', async () => {
    expect((await run(['rules', '--env', 'staging'])).code).toBe(0)
    stack.requests = []
    const r = await run(['rules', '--env', 'staging'])
    expect(r.code).toBe(0)
    expect(stack.writes()).toEqual([])
    expect(r.out).toMatch(/metrics ruler: 0 created, 0 changed, \d+ unchanged, 0 deleted/)
  })

  test("deletes a stale group and a stale file's namespace, changes an edited group, and leaves other namespaces alone", async () => {
    expect((await run(['rules', '--env', 'staging'])).code).toBe(0)
    const ns = namespaceOf(PROM_FILES[0]!)
    stack.mimir[ns]!.push({ name: 'removed-group', rules: [{ alert: 'Gone', expr: 'vector(1)' }] })
    stack.mimir['nexgile-removed-file'] = [{ name: 'old', rules: [{ record: 'x:y', expr: 'vector(1)' }] }]
    stack.mimir['grafana-integrations'] = [{ name: 'theirs', rules: [{ record: 'a:b', expr: 'vector(1)' }] }]
    stack.mimir[ns]![0] = { ...stack.mimir[ns]![0]!, interval: '7m' }
    stack.requests = []
    const r = await run(['rules', '--env', 'staging'])
    expect(r.code).toBe(0)
    expect(stack.mimir[ns]!.some((g) => g.name === 'removed-group')).toBe(false)
    expect(stack.mimir['nexgile-removed-file']).toBeUndefined()
    expect(stack.mimir['grafana-integrations']).toHaveLength(1)
    expect(stack.writes().map((w) => `${w.method} ${w.path}`)).toEqual([
      `POST /prometheus/config/v1/rules/${ns}`,
      `DELETE /prometheus/config/v1/rules/${ns}/removed-group`,
      'DELETE /prometheus/config/v1/rules/nexgile-removed-file',
    ])
    expect(r.out).toContain('1 changed')
    expect(r.out).toContain('2 deleted')
  })

  test('--dry-run reads the rulers, prints what would change and writes nothing', async () => {
    const r = await run(['rules', '--env', 'staging', '--dry-run'])
    expect(r.code).toBe(0)
    expect(stack.writes()).toEqual([])
    expect(Object.keys(stack.mimir)).toEqual([])
    expect(r.out).toContain('[dry run] rules → metrics ruler')
    expect(r.out).toContain(`create ${namespaceOf(PROM_FILES[0]!)}/`)
  })

  test('without GITHUB_REPOSITORY the runbook links stay repository paths', () => {
    const group = PROM_FILES[0]!.groups[0]!
    expect(withRunbookLinks([group], null)[0]).toBe(group)
  })

  test('a ruler that refuses a group fails the run with its answer, the token cut out', async () => {
    stack.failures.push({ path: /^\/prometheus\/config\/v1\/rules\/.+/, status: 400, body: `bad group; you sent ${TOKEN}`, times: 1 })
    const r = await run(['rules', '--env', 'staging'])
    expect(r.code).toBe(1)
    expect(r.err).toContain('answered 400: bad group; you sent [redacted]')
    expect(r.err + r.out).not.toContain(TOKEN)
  })
})

describe('apply.ts alertmanager', () => {
  test('sets the routing with both webhook addresses, then finds it unchanged', async () => {
    const r = await run(['alertmanager', '--env', 'production'])
    expect(r.code).toBe(0)
    expect(r.out).toBe('alertmanager: configuration changed')
    const config = Bun.YAML.parse(stack.alertmanager!) as { receivers: Array<{ name: string; webhook_configs?: Array<{ url: string }> }> }
    const urls = config.receivers.flatMap((x) => x.webhook_configs ?? []).map((w) => w.url)
    expect(urls).toContain(PAGE_URL)
    expect(urls).toContain(TICKET_URL)
    expect(r.out + r.err).not.toContain('secret-000')
    stack.requests = []
    const again = await run(['alertmanager', '--env', 'production'])
    expect(again.out).toBe('alertmanager: configuration unchanged')
    expect(stack.writes()).toEqual([])
  })

  test('refuses a plain http webhook address before any request, without printing it', async () => {
    const r = await run(['alertmanager', '--env', 'production'], settings({ NEXGILE_ALERTS_PAGE_WEBHOOK_URL: 'http://irm.example.test/page-secret-0005' }))
    expect(r.code).toBe(2)
    expect(r.err).toContain("the page receiver's address: plain http is only for a loopback address")
    expect(r.err).not.toContain('page-secret-0005')
    expect(stack.requests).toEqual([])
  })

  test('the dry run compares and writes nothing', async () => {
    const r = await run(['alertmanager', '--env', 'production', '--dry-run'])
    expect(r.code).toBe(0)
    expect(r.out).toBe('[dry run] alertmanager: configuration changed')
    expect(stack.alertmanager).toBeNull()
  })

  test('a configuration with any characters travels as one value', async () => {
    const http = createHttp({ backoffMs: [] })
    const endpoint: Endpoint = { url: stack.url, user: 'mimir-user', token: TOKEN, auth: 'basic' }
    const config = 'route:\n  receiver: x # "quoted" $1 $& \\n\nreceivers:\n  - name: x\n'
    expect(await applyAlertmanager(http, endpoint, config)).toBe('changed')
    expect(stack.alertmanager).toBe(config)
  })
})

describe('apply.ts dashboards and the deploy marker', () => {
  test('creates the folder once and every dashboard in it, then overwrites them', async () => {
    const r = await run(['dashboards', '--env', 'staging'])
    expect(r.code).toBe(0)
    expect([...stack.folders]).toEqual([['nexgile', 'Nexgile']])
    expect([...stack.dashboards.keys()].sort()).toEqual(DASHBOARDS.map((d) => d.uid).sort())
    for (const d of dashboardFiles()) expect(stack.dashboards.get(d.uid)!.json).toEqual({ ...d.json, id: null })
    const posts = stack.writes().filter((w) => w.path === '/api/dashboards/db').map((w) => JSON.parse(w.body) as { overwrite: boolean; folderUid: string; message: string })
    expect(posts.every((p) => p.overwrite && p.folderUid === 'nexgile' && p.message === `OPS-04 deploy of ${SHA.slice(0, 12)} to staging`)).toBe(true)
    expect(r.out).toContain(`dashboards: folder created, ${DASHBOARDS.length} applied, 0 deleted`)
    stack.requests = []
    const again = await run(['dashboards', '--env', 'staging'])
    expect(again.code).toBe(0)
    expect(stack.writes().filter((w) => w.path === '/api/folders')).toEqual([])
    expect(again.out).toContain(`dashboards: folder exists, ${DASHBOARDS.length} applied, 0 deleted`)
  })

  test("deletes a nexgile- dashboard that left the repository, never someone else's", async () => {
    expect((await run(['dashboards', '--env', 'staging'])).code).toBe(0)
    stack.dashboards.set('nexgile-retired', { json: { uid: 'nexgile-retired' }, folderUid: 'nexgile' })
    stack.dashboards.set('team-notes', { json: { uid: 'team-notes' }, folderUid: 'nexgile' })
    const r = await run(['dashboards', '--env', 'staging'])
    expect(r.code).toBe(0)
    expect(stack.dashboards.has('nexgile-retired')).toBe(false)
    expect(stack.dashboards.has('team-notes')).toBe(true)
  })

  test('a folder the token cannot see is named, not overwritten', async () => {
    stack.folders.set('nexgile', 'Nexgile')
    stack.hiddenFolders.add('nexgile')
    const r = await run(['dashboards', '--env', 'staging'])
    expect(r.code).toBe(1)
    expect(r.err).toContain('the folder nexgile exists but this token cannot see it')
    expect(stack.writes().filter((w) => w.path === '/api/dashboards/db')).toEqual([])
  })

  test('the marker carries the deploy tag, the environment and the release', async () => {
    const r = await run(['annotate-deploy', '--env', 'production'])
    expect(r.code).toBe(0)
    expect(stack.annotations).toEqual([{ time: 1_765_000_000_000, tags: ['deploy', 'production'], text: `Deploy of ${SHA.slice(0, 12)} to production` }])
    // every dashboard's annotation query matches it
    for (const d of dashboardFiles()) {
      const list = (d.json.annotations as { list: Array<{ target?: { tags?: string[] } }> }).list
      expect(list.some((a) => a.target?.tags?.every((t) => stack.annotations[0]!.tags.includes(t)))).toBe(true)
    }
  })

  test('the release comes from --manifest when given', async () => {
    const dir = await Bun.$`mktemp -d`.text()
    const file = `${dir.trim()}/m.json`
    await Bun.write(file, JSON.stringify({ sha: 'b'.repeat(40) }))
    expect((await run(['annotate-deploy', '--env', 'staging', '--manifest', file])).code).toBe(0)
    expect(stack.annotations[0]!.text).toBe(`Deploy of ${'b'.repeat(12)} to staging`)
    await Bun.write(file, JSON.stringify({ sha: 'nope' }))
    const bad = await run(['annotate-deploy', '--env', 'staging', '--manifest', file])
    expect(bad.code).toBe(2)
    expect(bad.err).toContain('has no 40-character sha')
  })

  test('a wrong Grafana token fails with 401 and never prints the token', async () => {
    const r = await run(['dashboards', '--env', 'staging'], settings({ NEXGILE_OBS_GRAFANA_TOKEN: 'glsa_wrong-token-0006' }))
    expect(r.code).toBe(1)
    expect(r.err).toContain('answered 401')
    expect(r.err + r.out).not.toContain('glsa_wrong-token-0006')
  })
})

describe('apply.ts synthetics', () => {
  const smEndpoint = (): Endpoint => ({ url: stack.url, token: SM_TOKEN, auth: 'bearer' })
  const wanted = { checks: CHECKS, probes: PROBES, baseUrl: STAGING_ORIGIN, env: 'staging' as const }

  test("adds every check with the environment's origin written in, from the named probes; a second run changes nothing", async () => {
    const r = await run(['synthetics', '--env', 'staging'])
    expect(r.err).toBe('')
    expect(r.code).toBe(0)
    expect(r.out).toContain(`synthetics → ${STAGING_ORIGIN}`)
    expect(r.out).toContain('synthetics: 5 added, 0 updated, 0 unchanged, 0 deleted')
    expect(stack.checks.map((c) => [c.job, c.target, c.frequency, c.probes])).toEqual([
      ['nexgile-web', `${STAGING_ORIGIN}/`, 60_000, [7, 12, 30]],
      ['nexgile-api', `${STAGING_ORIGIN}/api/v1/orgs`, 60_000, [7, 12, 30]],
      ['nexgile-workspace', `${STAGING_ORIGIN}/api/v1/auth/sign-in`, 60_000, [7, 12, 30]],
      ['nexgile-tls-app', `${STAGING_ORIGIN}/`, 300_000, [7, 12, 30]],
      ['nexgile-tls-frames', 'https://frames.frames-staging.example.test/frame.html', 300_000, [7, 12, 30]],
    ])
    const browser = (stack.checks[2]!.settings as { browser: { script: string } }).browser.script
    expect(Buffer.from(browser, 'base64').toString('utf8')).toContain(`'${STAGING_ORIGIN}'`)
    // The certificate checks are HTTP checks: no script, https required, no redirect followed
    for (const c of stack.checks.slice(3)) expect(c.settings).toEqual({ http: { method: 'GET', ipVersion: 'V4', noFollowRedirects: true, failIfNotSSL: true } })
    expect(r.out).toContain('add check nexgile-tls-frames (http, every 300 s from Frankfurt, London, Mumbai)')
    expect(stack.requests.every((q) => q.auth === `Bearer ${SM_TOKEN}`)).toBe(true)
    stack.requests = []
    const again = await run(['synthetics', '--env', 'staging'])
    expect(again.out).toContain('synthetics: 0 added, 0 updated, 5 unchanged, 0 deleted')
    expect(stack.writes()).toEqual([])
  })

  test("a certificate check whose HTTP settings drifted is updated; flags Synthetic Monitoring leaves out when false are no change", async () => {
    await run(['synthetics', '--env', 'staging'])
    const tls = stack.checks.find((c) => c.job === 'nexgile-tls-app')!
    tls.settings = { http: { method: 'GET', ipVersion: 'V4', noFollowRedirects: true } }
    const frames = stack.checks.find((c) => c.job === 'nexgile-tls-frames')!
    frames.settings = { http: { method: 'GET', ipVersion: 'V4', noFollowRedirects: true, failIfNotSSL: true, failIfSSL: false, validStatusCodes: [], headers: [] } }
    stack.requests = []
    const r = await run(['synthetics', '--env', 'staging'])
    expect(r.out).toContain('synthetics: 0 added, 1 updated, 4 unchanged, 0 deleted')
    const update = stack.writes().find((w) => w.path === '/api/v1/check/update')!
    expect(JSON.parse(update.body)).toMatchObject({ id: tls.id, job: 'nexgile-tls-app', settings: { http: { failIfNotSSL: true } } })
  })

  test("updates a check that drifted with its ids, deletes a nexgile- check that left the repository, never another's", async () => {
    await run(['synthetics', '--env', 'staging'])
    const web = stack.checks.find((c) => c.job === 'nexgile-web')!
    web.frequency = 300_000
    web.probes = [41]
    stack.checks.push({ id: 900, tenantId: 9, job: 'nexgile-old-check', target: 'https://x.test' }, { id: 901, tenantId: 9, job: 'someone-elses', target: 'https://y.test' })
    stack.requests = []
    const r = await run(['synthetics', '--env', 'staging'])
    expect(r.code).toBe(0)
    expect(r.out).toContain('synthetics: 0 added, 1 updated, 4 unchanged, 1 deleted')
    expect(r.out).toContain('delete check nexgile-old-check (no longer in the repository)')
    const update = stack.writes().find((w) => w.path === '/api/v1/check/update')!
    expect(JSON.parse(update.body)).toMatchObject({ id: web.id, tenantId: 9, job: 'nexgile-web', frequency: 60_000, probes: [7, 12, 30] })
    expect(stack.checks.map((c) => c.job).sort()).toEqual(['nexgile-api', 'nexgile-tls-app', 'nexgile-tls-frames', 'nexgile-web', 'nexgile-workspace', 'someone-elses'])
  })

  test('fields Synthetic Monitoring adds to a stored check, and the order of its probes and labels, are no change', async () => {
    await run(['synthetics', '--env', 'staging'])
    for (const c of stack.checks) {
      const settings = c.settings as Record<string, Record<string, unknown>>
      for (const kind of Object.keys(settings)) settings[kind] = { ...settings[kind], scriptVersion: 2 }
      c.probes = [...(c.probes as number[])].reverse()
      c.labels = [...(c.labels as unknown[])].reverse()
      c.basicMetricsOnly = true
    }
    const r = await run(['synthetics', '--env', 'staging'])
    expect(r.out).toContain('synthetics: 0 added, 0 updated, 5 unchanged, 0 deleted')
  })

  test('the origin changes every target and script (a new domain); the frames domain only its certificate check', async () => {
    await run(['synthetics', '--env', 'staging'])
    const r = await run(['synthetics', '--env', 'staging'], settings({ NEXGILE_STAGING_DOMAIN: 'new.example.test' }))
    expect(r.out).toContain('synthetics: 0 added, 4 updated, 1 unchanged, 0 deleted')
    expect(stack.checks.filter((c) => c.job !== 'nexgile-tls-frames').every((c) => String(c.target).startsWith('https://app.new.example.test/'))).toBe(true)
    const frames = await run(['synthetics', '--env', 'staging'], settings({ NEXGILE_STAGING_DOMAIN: 'new.example.test', NEXGILE_STAGING_FRAMES_DOMAIN: 'other.example.test' }))
    expect(frames.out).toContain('synthetics: 0 added, 1 updated, 4 unchanged, 0 deleted')
    expect(stack.checks.find((c) => c.job === 'nexgile-tls-frames')!.target).toBe('https://frames.other.example.test/frame.html')
  })

  test('an unknown probe stops the run before any write, naming the probes there are', async () => {
    stack.probes = stack.probes.filter((p) => p.name !== 'Mumbai')
    const r = await run(['synthetics', '--env', 'staging'])
    expect(r.code).toBe(1)
    expect(r.err).toContain('Synthetic Monitoring has no probe named Mumbai (it has Frankfurt, London, Ohio)')
    expect(stack.writes()).toEqual([])
  })

  test("without the environment's domain it stops before any request; the dry run writes nothing", async () => {
    const r = await run(['synthetics', '--env', 'staging'], settings({ NEXGILE_STAGING_DOMAIN: undefined }))
    expect(r.code).toBe(2)
    expect(r.err).toContain('needs NEXGILE_STAGING_DOMAIN')
    expect(stack.requests).toEqual([])
    const allRun = await run(['all', '--env', 'staging'], settings({ NEXGILE_STAGING_DOMAIN: undefined }))
    expect(allRun.code).toBe(2)
    const noFrames = await run(['synthetics', '--env', 'staging'], settings({ NEXGILE_STAGING_FRAMES_DOMAIN: undefined }))
    expect(noFrames.code).toBe(2)
    expect(noFrames.err).toContain('the staging frames origin needs NEXGILE_STAGING_FRAMES_DOMAIN')
    expect(stack.requests).toEqual([])
    expect(kubectl).toEqual([])
    const dry = await run(['synthetics', '--env', 'staging', '--dry-run'])
    expect(dry.code).toBe(0)
    expect(dry.out).toContain('[dry run]   synthetics: 5 added, 0 updated, 0 unchanged, 0 deleted')
    expect(stack.writes()).toEqual([])
  })

  test('a wrong token fails with 401 and is never printed', async () => {
    const r = await run(['synthetics', '--env', 'staging'], settings({ NEXGILE_OBS_SM_TOKEN: 'sm-wrong-token-0006' }))
    expect(r.code).toBe(1)
    expect(r.err).toContain('GET /api/v1/probe/list answered 401')
    expect(r.out + r.err).not.toContain('sm-wrong-token-0006')
  })

  test('applySynthetics keeps one check per job: a second check of a job is deleted', async () => {
    const http = createHttp({ backoffMs: [] })
    await applySynthetics(http, smEndpoint(), wanted)
    const web = stack.checks.find((c) => c.job === 'nexgile-web')!
    stack.checks.push({ ...web, id: 950 })
    const s = await applySynthetics(http, smEndpoint(), wanted)
    expect(s).toEqual({ added: [], updated: [], unchanged: ['nexgile-web', 'nexgile-api', 'nexgile-workspace'], deleted: ['nexgile-web'] })
    expect(stack.checks.filter((c) => c.job === 'nexgile-web').map((c) => c.id)).toEqual([web.id])
  })
})

describe('apply.ts statuspage (production only)', () => {
  const pagePath = () => `/v1/pages/${statuspage.pageId}`

  test('turns email subscriptions on, adds the seven components and the four incident templates; a second run writes nothing', async () => {
    const r = await run(['statuspage', '--env', 'production'], production())
    expect(r.err).toBe('')
    expect(r.code).toBe(0)
    expect(statuspage.settings).toMatchObject({ allow_page_subscribers: true, allow_email_subscribers: true })
    expect(statuspage.components.map((c) => [c.name, c.description, c.status, c.showcase])).toEqual(COMPONENTS.map((c) => [c.name, c.description, 'operational', true]))
    expect(statuspage.components.map((c) => c.name)).toEqual(STATUS_COMPONENTS)
    expect(statuspage.templates.map((t) => [t.name, t.title, t.body, t.update_status, t.should_tweet, t.should_send_notifications])).toEqual(
      incidentTemplates().map((t) => [t.name, t.title, t.body, t.update_status, false, true]),
    )
    expect(statuspage.requests.every((x) => x.auth === `OAuth ${statuspage.token}`)).toBe(true)
    expect(statuspage.writes().every((x) => x.type === 'application/json')).toBe(true)
    expect(r.out).toContain('statuspage: email subscriptions changed; components 7 added, 0 described, 0 unchanged; templates 4 added, 0 differ')
    expect(r.out + r.err).not.toContain(statuspage.token)

    statuspage.requests = []
    const again = await run(['statuspage', '--env', 'production'], production())
    expect(again.code).toBe(0)
    expect(statuspage.writes()).toEqual([])
    expect(statuspage.requests.map((x) => x.path)).toEqual([pagePath(), `${pagePath()}/components`, `${pagePath()}/incident_templates`])
    expect(again.out).toContain('statuspage: email subscriptions unchanged; components 0 added, 0 described, 7 unchanged; templates 0 added, 0 differ')
  })

  test("keeps people's components and every status, describes a changed one, and reports a differing template without touching it", async () => {
    statuspage.settings.allow_page_subscribers = true
    statuspage.settings.allow_email_subscribers = true
    statuspage.addComponent('Web app', { description: 'An older text.', status: 'partial_outage' })
    statuspage.addComponent('Billing', { status: 'major_outage' })
    statuspage.addComponent('Sign-in', { group: true })
    const resolved = incidentTemplates().find((t) => t.name === 'Resolved')!
    statuspage.templates.push({ id: 'tp1', name: 'Resolved', title: resolved.title, body: 'Fixed.', update_status: 'resolved', should_tweet: false, should_send_notifications: true, group_id: null, components: [] })
    const r = await run(['statuspage', '--env', 'production'], production())
    expect(r.code).toBe(0)
    const web = statuspage.writes().filter((w) => w.method === 'PATCH')
    expect(web.map((w) => JSON.parse(w.body))).toEqual([{ component: { description: COMPONENTS[0]!.description } }])
    expect(statuspage.named('Web app').status).toBe('partial_outage')
    expect(statuspage.named('Billing').status).toBe('major_outage')
    expect(statuspage.components.filter((c) => c.name === 'Sign-in').map((c) => c.group)).toEqual([true, false])
    expect(statuspage.templates.find((t) => t.id === 'tp1')!.body).toBe('Fixed.')
    expect(statuspage.templates.map((t) => t.name).sort()).toEqual(['Incident start', 'Incident update', 'Planned maintenance', 'Resolved'])
    expect(r.out).toContain('incident template Resolved differs from docs/runbooks/comms-templates.md')
    expect(r.out).toContain("components 6 added, 1 described, 0 unchanged, 1 of people's left (Billing); templates 3 added, 1 differ")
  })

  test('two components of one name stop the run before anything is written', async () => {
    statuspage.addComponent('API')
    statuspage.addComponent('API')
    const r = await run(['statuspage', '--env', 'production'], production())
    expect(r.code).toBe(1)
    expect(r.err).toContain('the page has 2 components named "API": delete all but one in Statuspage')
    expect(statuspage.writes()).toEqual([])
  })

  test('the dry run says what it would do and writes nothing', async () => {
    const r = await run(['statuspage', '--env', 'production', '--dry-run'], production())
    expect(r.code).toBe(0)
    expect(r.out).toContain('[dry run] statuspage → page')
    expect(r.out).toContain('  add component MCP endpoint')
    expect(r.out).toContain('  add incident template Planned maintenance')
    expect(statuspage.writes()).toEqual([])
  })

  test('staging has none; the page id and key are needed; only an https API is used; a wrong key is never printed', async () => {
    const staging = await run(['statuspage', '--env', 'staging'], production())
    expect(staging.code).toBe(2)
    expect(staging.err).toContain('only production has a status page')
    const missing = await run(['statuspage', '--env', 'production'], production({ NEXGILE_STATUSPAGE_PAGE_ID: undefined, NEXGILE_STATUSPAGE_TOKEN: '' }))
    expect(missing.code).toBe(2)
    expect(missing.err).toContain('needs NEXGILE_STATUSPAGE_PAGE_ID, NEXGILE_STATUSPAGE_TOKEN')
    const plain = await run(['statuspage', '--env', 'production'], production({ NEXGILE_STATUSPAGE_URL: 'http://api.statuspage.example.test/v1' }))
    expect(plain.code).toBe(2)
    expect(plain.err).toContain('NEXGILE_STATUSPAGE_URL must be an https URL')
    expect(statuspage.requests).toEqual([])
    const wrong = await run(['statuspage', '--env', 'production'], production({ NEXGILE_STATUSPAGE_TOKEN: 'statuspage-wrong-key-0008' }))
    expect(wrong.code).toBe(1)
    expect(wrong.err).toContain(`GET /pages/${statuspage.pageId} answered 401`)
    expect(wrong.out + wrong.err).not.toContain('statuspage-wrong-key-0008')
  })

  test("Statuspage's rate limit (420) is waited out", async () => {
    statuspage.failures.push({ method: 'GET', path: /\/components$/, status: 420, times: 2 })
    const r = await run(['statuspage', '--env', 'production'], production())
    expect(r.code).toBe(0)
    expect(statuspage.requests.filter((x) => x.method === 'GET' && x.path.endsWith('/components'))).toHaveLength(3)
    expect(statuspage.components).toHaveLength(7)
  })

  test('applyStatuspage changes no status, even a component the updater would', async () => {
    for (const c of COMPONENTS) statuspage.addComponent(c.name, { description: c.description, status: 'degraded_performance' })
    const http = createHttp({ backoffMs: [] })
    const s = await applyStatuspage(http, { url: statuspage.url, token: statuspage.token, auth: 'oauth' }, { pageId: statuspage.pageId, components: COMPONENTS, templates: [] })
    expect(s.unchanged).toEqual(STATUS_COMPONENTS)
    expect(statuspage.writes().map((w) => w.path)).toEqual([pagePath()])
    expect(Object.values(statuspage.statuses())).toEqual(STATUS_COMPONENTS.map(() => 'degraded_performance'))
  })
})

describe('apply.ts synthetics in production: the status page updater', () => {
  test("adds nexgile-statuspage beside the other checks, its script the bundle with production's page and Alertmanager; a second run changes nothing", async () => {
    stack.probes = stack.probes.filter((p) => p.name !== 'Ohio')
    const r = await run(['synthetics', '--env', 'production'], production())
    expect(r.err).toBe('')
    expect(r.code).toBe(0)
    expect(stack.checks.map((c) => c.job)).toEqual([...JOBS, 'nexgile-statuspage'])
    const updater = stack.checks.find((c) => c.job === 'nexgile-statuspage')!
    expect(updater.target).toBe(`${statuspage.url}/pages/${statuspage.pageId}`)
    expect(updater.frequency).toBe(60_000)
    expect(updater.labels).toEqual([
      { name: 'env', value: 'production' },
      { name: 'owner', value: 'OPS-04' },
    ])
    const script = Buffer.from((updater.settings as { scripted: { script: string } }).scripted.script, 'base64').toString('utf8')
    expect(script).toContain(JSON.stringify(`${stack.url}/alertmanager/api/v2/alerts`))
    expect(script).toContain('"mimir-user"')
    expect(script).toContain(JSON.stringify(statuspage.pageId))
    for (const secret of [TOKEN, SM_TOKEN, statuspage.token, GRAFANA_TOKEN]) expect(script + r.out).not.toContain(secret)
    for (const c of CHECKS) expect(stack.checks.find((x) => x.job === c.job)!.target).toBe(`https://app.cloud.example.test${c.path}`)
    expect(stack.checks.find((x) => x.job === 'nexgile-tls-frames')!.target).toBe('https://frames.frames.example.test/frame.html')

    stack.requests = []
    const again = await run(['synthetics', '--env', 'production'], production())
    expect(again.code).toBe(0)
    expect(stack.writes()).toEqual([])
    expect(again.out).toContain('0 added, 0 updated, 6 unchanged, 0 deleted')
  })

  test("staging uploads no updater; production's needs the page id and Alertmanager, checked before any request", async () => {
    expect(missingSettings('synthetics', { NEXGILE_OBS_SM_URL: 'https://sm', NEXGILE_OBS_SM_TOKEN: 't' }, 'production')).toEqual(['NEXGILE_STATUSPAGE_PAGE_ID', 'NEXGILE_OBS_ALERTMANAGER_URL', 'NEXGILE_OBS_MIMIR_USER'])
    expect(missingSettings('synthetics', { NEXGILE_OBS_SM_URL: 'https://sm', NEXGILE_OBS_SM_TOKEN: 't' }, 'staging')).toEqual([])
    const r = await run(['synthetics', '--env', 'production'], production({ NEXGILE_STATUSPAGE_PAGE_ID: undefined }))
    expect(r.code).toBe(2)
    expect(r.err).toContain('needs NEXGILE_STATUSPAGE_PAGE_ID')
    const bad = await run(['synthetics', '--env', 'production'], production({ NEXGILE_STATUSPAGE_PAGE_ID: 'x/../y' }))
    expect(bad.code).toBe(2)
    expect(bad.err).toContain('the Statuspage page id is not one')
    expect(stack.requests).toEqual([])
    const staging = await run(['synthetics', '--env', 'staging'], production())
    expect(staging.code).toBe(0)
    expect(stack.checks.map((c) => c.job)).toEqual(JOBS)
  })

  test('production all: the status page after the dashboards and before the synthetic checks; it needs every setting of both', async () => {
    const r = await run(['all', '--env', 'production'], production())
    expect(r.err).toBe('')
    expect(r.code).toBe(0)
    const steps = r.out.split('\n').filter((l) => /^\S+ → /.test(l)).map((l) => l.split(' ')[0])
    expect(steps).toEqual(['collector', 'rules', 'rules', 'dashboards', 'statuspage', 'synthetics'])
    expect(statuspage.components).toHaveLength(7)
    expect(stack.checks).toHaveLength(6)
    const needs = missingSettings('all', {}, 'production')
    expect(needs).toHaveLength(16)
    expect(needs).toEqual(expect.arrayContaining(['NEXGILE_STATUSPAGE_PAGE_ID', 'NEXGILE_STATUSPAGE_TOKEN']))
    for (const secret of [TOKEN, GRAFANA_TOKEN, PAGE_URL, TICKET_URL, SM_TOKEN, statuspage.token]) expect(r.out + r.err).not.toContain(secret)
  })
})

describe('apply.ts all', () => {
  test('the collector, rules, Alertmanager, dashboards, synthetic checks and the marker in that order', async () => {
    const r = await run(['all', '--env', 'staging'])
    expect(r.err).toBe('')
    expect(r.code).toBe(0)
    expect(kubectl).toEqual(['kubectl apply', 'kubectl rollout'])
    expect(r.out.split('\n')[0]).toBe('collector → nexgile-observability')
    const order = stack.writes().map((w) =>
      w.path.startsWith('/prometheus/') ? 'mimir' : w.path.startsWith('/loki/') ? 'loki' : w.path === '/api/v1/alerts' ? 'alertmanager' : w.path === '/api/annotations' ? 'marker' : w.path.startsWith('/api/v1/check') ? 'synthetics' : 'grafana',
    )
    expect([...new Set(order)]).toEqual(['mimir', 'loki', 'alertmanager', 'grafana', 'synthetics', 'marker'])
    expect(stack.annotations).toHaveLength(1)
    expect(stack.checks.map((c) => c.job)).toEqual(JOBS)
    for (const secret of [TOKEN, GRAFANA_TOKEN, PAGE_URL, TICKET_URL, SM_TOKEN]) expect(r.out + r.err).not.toContain(secret)
  })

  test('names every missing setting and sends nothing', async () => {
    const r = await run(['all', '--env', 'staging'], settings({ NEXGILE_OBS_LOKI_URL: undefined, NEXGILE_OBS_GRAFANA_TOKEN: ' ' }))
    expect(r.code).toBe(2)
    expect(r.err).toContain('needs NEXGILE_OBS_LOKI_URL, NEXGILE_OBS_GRAFANA_TOKEN')
    expect(stack.requests).toEqual([])
  })

  test('the marker needs the release', async () => {
    const r = await run(['all', '--env', 'staging'], settings({ GITHUB_SHA: undefined }))
    expect(r.code).toBe(2)
    expect(r.err).toContain('--manifest <file> or GITHUB_SHA')
  })

  test('a busy backend is retried; a refusal is not', async () => {
    stack.failures.push({ path: /^\/api\/annotations$/, status: 503, body: 'try later', times: 2 })
    expect((await run(['annotate-deploy', '--env', 'staging'])).code).toBe(0)
    expect(stack.requests.filter((x) => x.path === '/api/annotations')).toHaveLength(3)
    stack.reset()
    stack.failures.push({ path: /^\/api\/annotations$/, status: 503, body: 'down', times: 5 })
    const down = await run(['annotate-deploy', '--env', 'staging'])
    expect(down.code).toBe(1)
    expect(down.err).toContain('POST /api/annotations: 503 down')
    expect(stack.requests.filter((x) => x.path === '/api/annotations')).toHaveLength(3)
    stack.reset()
    stack.failures.push({ path: /^\/api\/annotations$/, status: 400, body: 'bad', times: 5 })
    expect((await run(['annotate-deploy', '--env', 'staging'])).code).toBe(1)
    expect(stack.requests.filter((x) => x.path === '/api/annotations')).toHaveLength(1)
  })
})

describe('apply.ts runner-alerts (the gate of deploy.ts runner-promote)', () => {
  test('passes when no runner alert fired, and asks for every runner alert over the window', async () => {
    const names = runnerAlertNames(FILES)
    const r = await run(['runner-alerts', '--env', 'staging'])
    expect(r.code).toBe(0)
    expect(r.out).toBe(`None of the ${names.length} runner alerts fired in staging in the last 24h.`)
    const q = new URL(`http://x${stack.requests[0]!.path}`).searchParams
    expect(q.get('query')).toBe(`max by (alertname) (max_over_time(ALERTS{alertstate="firing", alertname=~"${names.join('|')}"}[24h]))`)
    expect(q.get('time')).toBe('1765000000')
    // every rule of the two runner files that is on, whichever service measures it, and nothing else
    expect(names).toContain('RunnerSandboxUnavailable')
    expect(names).toContain('RunnerWakeP95')
    expect(names).toContain('RunnerSilent')
    const expected = PROM_FILES.filter((f) => f.name === 'runners.yaml' || f.name === 'slo-runners.yaml').flatMap((f) => f.groups.flatMap((g) => g.rules.map((x) => x.alert))).filter((x) => typeof x === 'string')
    expect(names).toEqual([...new Set(expected as string[])].sort())
  })

  test('fails naming the alerts that fired', async () => {
    stack.queryResult = [
      { metric: { alertname: 'RunnerWakeFailures' }, value: [0, '1'] },
      { metric: { alertname: 'RunnerCreateSlow' }, value: [0, '1'] },
    ]
    const r = await run(['runner-alerts', '--env', 'production', '--since', '36h'])
    expect(r.code).toBe(1)
    expect(r.out).toBe('2 runner alerts fired in production in the last 36h: RunnerCreateSlow, RunnerWakeFailures')
    expect(stack.requests[0]!.path).toContain(encodeURIComponent('[36h]'))
  })
})

describe('apply.ts arguments and helpers', () => {
  test('refuses unknown commands, environments, flags and durations', () => {
    expect(parseArgs([])).toContain('the command is one of')
    expect(parseArgs(['rules'])).toBe('--env staging|production is required')
    expect(parseArgs(['rules', '--env', 'dev'])).toBe('--env staging|production is required')
    expect(parseArgs(['rules', '--env', 'staging', '--force'])).toBe('unknown argument --force')
    expect(parseArgs(['runner-alerts', '--env', 'staging', '--since', 'a day'])).toContain('is not a duration')
    expect(parseArgs(['all', '--env', 'production', '--dry-run'])).toEqual({ command: 'all', env: 'production', since: '24h', dryRun: true })
  })

  test('each command needs only its own settings', () => {
    expect(missingSettings('annotate-deploy', { NEXGILE_OBS_GRAFANA_URL: 'https://g', NEXGILE_OBS_GRAFANA_TOKEN: 't' })).toEqual([])
    expect(missingSettings('runner-alerts', {})).toEqual(['NEXGILE_OBS_MIMIR_URL', 'NEXGILE_OBS_MIMIR_USER', 'NEXGILE_OBS_TOKEN'])
    expect(missingSettings('all', {})).toHaveLength(14)
    expect(missingSettings('synthetics', {})).toEqual(['NEXGILE_OBS_SM_URL', 'NEXGILE_OBS_SM_TOKEN'])
    expect(missingSettings('collector', {})).toEqual(['NEXGILE_OBS_OTLP_URL', 'NEXGILE_OBS_OTLP_USER'])
  })

  test('canonical ignores key order and empty values, not content', () => {
    expect(canonical({ b: 1, a: { d: [1, 2], c: null } })).toBe(canonical({ a: { d: [1, 2] }, b: 1 }))
    expect(canonical({ a: [1, 2] })).not.toBe(canonical({ a: [2, 1] }))
  })

  test('redact cuts every occurrence', () => {
    expect(redact('x tok y tok', ['tok'])).toBe('x [redacted] y [redacted]')
  })

  test('the dry run guard refuses a write even if a caller forgets to skip it', async () => {
    const http = createHttp({ dryRun: true, backoffMs: [] })
    await expect(syncRules(http, mimirRuler({ url: stack.url, user: 'mimir-user', token: TOKEN, auth: 'basic' }), PROM_FILES.slice(0, 1))).rejects.toThrow('dry run: POST')
    expect(stack.writes()).toEqual([])
  })

  test("the local check's images are pinned by digest", () => {
    for (const image of Object.values(CHECK_IMAGES)) expect(image).toMatch(/^[a-z0-9./-]+:[\w.-]+@sha256:[0-9a-f]{64}$/)
  })

  test('the command line runs it end to end', async () => {
    const proc = Bun.spawn(['bun', resolve(import.meta.dir, '..', 'apply.ts'), 'annotate-deploy', '--env', 'staging'], { env: { PATH: process.env.PATH, ...settings() } as Record<string, string>, stdout: 'pipe', stderr: 'pipe' })
    const [out, code] = await Promise.all([new Response(proc.stdout).text(), proc.exited])
    expect(code).toBe(0)
    expect(out.trim()).toBe(`deploy marker: "Deploy of ${SHA.slice(0, 12)} to staging" tagged deploy, staging`)
    expect(stack.annotations).toHaveLength(1)
  })
})
