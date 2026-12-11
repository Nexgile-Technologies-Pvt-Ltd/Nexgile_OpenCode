/**
 * The status page (OPS-04 step 9, infra/observability/statuspage/): its components are the launch gate's and each
 * names alerts that exist, the updater's plan moves only what it may, the incident templates come from OPS-09's
 * texts, and the bundle apply.ts uploads is the same bytes from anywhere, with nothing in it but the page's settings.
 * With Docker and the pinned k6 image, the bundle runs in k6 against a fake Alertmanager and a fake Statuspage
 * (Statuspage is an owner item, #580 D).
 */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { STATUS_COMPONENTS } from '../../../scripts/launch/gate.ts'
import { deployableRuleFiles } from '../rules.ts'
import { bundleUpdater, checkSettings, STATUSPAGE_DIR, UPDATER_JOB, updaterCheck, withoutModuleMarkers, type UpdaterSettings } from '../statuspage/bundle.ts'
import { COMPONENTS } from '../statuspage/components.js'
import { FakeStatuspage } from '../statuspage/fake.ts'
import { runUpdater } from '../statuspage/local.ts'
import { AUTOMATED, counts, plan } from '../statuspage/plan.js'
import { COMMS_TEMPLATES, incidentTemplates } from '../statuspage/templates.ts'
import { CHECKS, smCheck } from '../synthetics/checks.ts'
import { K6_IMAGE } from '../synthetics/run-local.ts'

const ROOT = resolve(import.meta.dir, '..', '..', '..')
const RULES = deployableRuleFiles(ROOT).flatMap((f) => f.groups.flatMap((g) => g.rules)).filter((r) => typeof r.alert === 'string')
const SKIPPED = deployableRuleFiles(ROOT).flatMap((f) => f.skipped)

type Alert = { labels: Record<string, string>; status?: { state?: string; silencedBy?: string[]; inhibitedBy?: string[]; mutedBy?: string[] } }
const active = (alertname: string, labels: Record<string, string> = {}): Alert => ({ labels: { alertname, severity: 'page', ...labels }, status: { state: 'active', silencedBy: [], inhibitedBy: [], mutedBy: [] } })
const pageOf = (statuses: Record<string, string> = {}) => COMPONENTS.map((c, i) => ({ id: `c${i}`, name: c.name, status: statuses[c.name] ?? 'operational' }))

describe('the components', () => {
  test("are the launch gate's seven, in its order, each described without the word project", () => {
    expect(COMPONENTS.map((c) => c.name)).toEqual(STATUS_COMPONENTS)
    for (const c of COMPONENTS) {
      expect(c.description.length).toBeGreaterThan(10)
      expect(c.description).not.toMatch(/project/i)
    }
    expect(COMPONENTS.filter((c) => c.alerts.length === 0).map((c) => c.name)).toEqual(['Git integration'])
  })

  test('every alert they name follows what customers feel now: its shortest window and its `for` are at most 15 minutes', () => {
    const seconds = (d: string) => Number(d.slice(0, -1)) * { s: 1, m: 60, h: 3600, d: 86_400 }[d.slice(-1) as 's' | 'm' | 'h' | 'd']
    for (const c of COMPONENTS) {
      for (const a of c.alerts) {
        for (const rule of RULES.filter((r) => r.alert === a.alertname)) {
          // ranges, and the windows recording rules name (`:ratio_rate5m`, `:synthetic_failures:5m`)
          const windows = [...String(rule.expr).matchAll(/(?:\[|_rate|:)(\d+[smhd])\b/g)].map((m) => seconds(m[1]!))
          const shortest = windows.length ? Math.min(...windows) : 0
          const forSeconds = typeof rule.for === 'string' ? seconds(rule.for) : 0
          expect({ alert: a.alertname, shortest: shortest <= 900, for: forSeconds <= 900 }).toEqual({ alert: a.alertname, shortest: true, for: true })
        }
      }
    }
    const slow = RULES.filter((r) => /BudgetBurnSlow$/.test(String(r.alert))).map((r) => String(r.alert))
    expect(slow.length).toBeGreaterThan(3)
    for (const name of slow) expect(COMPONENTS.flatMap((c) => c.alerts.map((a) => a.alertname))).not.toContain(name)
  })

  test('every alert they name is an enabled rule of the deploy, named once, never one about a single organisation or workspace', () => {
    const seen = new Set<string>()
    for (const c of COMPONENTS) {
      for (const a of c.alerts) {
        expect({ component: c.name, alert: a.alertname, enabled: RULES.some((r) => r.alert === a.alertname) }).toEqual({ component: c.name, alert: a.alertname, enabled: true })
        expect(SKIPPED).not.toContain(a.alertname)
        const key = `${a.alertname}${JSON.stringify(a.labels ?? {})}`
        expect(seen.has(key)).toBe(false)
        seen.add(key)
        for (const name of Object.keys(a.labels ?? {})) expect(['job']).toContain(name)
        for (const rule of RULES.filter((r) => r.alert === a.alertname)) {
          const expr = String(rule.expr)
          expect(/by \([^)]*\b(org_id|organisation|workspace_id)\b/.test(expr)).toBe(false)
        }
      }
    }
  })

  test("each customer check moves exactly one component; the updater's own failures move none", () => {
    for (const check of CHECKS) {
      const moved = COMPONENTS.filter((c) => c.alerts.some((a) => a.alertname === 'SyntheticCheckFailing' && a.labels?.job === check.job))
      expect({ job: check.job, components: moved.length }).toEqual({ job: check.job, components: 1 })
    }
    const named = COMPONENTS.flatMap((c) => c.alerts.filter((a) => a.alertname === 'SyntheticCheckFailing').map((a) => a.labels?.job))
    expect(named.every((job) => CHECKS.some((c) => c.job === job))).toBe(true)
    expect(named).not.toContain(UPDATER_JOB)
    expect(COMPONENTS.flatMap((c) => c.alerts.map((a) => a.alertname))).not.toContain('StatusPageUpdaterFailing')
  })
})

describe('plan', () => {
  test('a firing alert turns its component degraded, naming it; none turns it back; an unchanged one is no change', () => {
    const p = plan({
      components: COMPONENTS,
      alerts: [active('SyntheticCheckFailing', { job: 'nexgile-web' }), active('WebAppAvailabilityBudgetBurnFast'), active('SyntheticCheckFailing', { job: 'nexgile-web', instance: 'b' })],
      page: pageOf({ 'MCP endpoint': 'degraded_performance', API: 'operational' }),
      held: [],
    })
    expect(p.updates).toEqual([
      { id: 'c0', name: 'Web app', from: 'operational', to: 'degraded_performance', because: ['SyntheticCheckFailing', 'WebAppAvailabilityBudgetBurnFast'] },
      { id: 'c6', name: 'MCP endpoint', from: 'degraded_performance', to: 'operational', because: [] },
    ])
    expect(p.left).toEqual([])
    expect(p.missing).toEqual([])
    expect(plan({ components: COMPONENTS, alerts: [], page: pageOf(), held: [] }).updates).toEqual([])
  })

  test("a label of the component's rule must match: the API check failing leaves the web app alone", () => {
    const p = plan({ components: COMPONENTS, alerts: [active('SyntheticCheckFailing', { job: 'nexgile-api' })], page: pageOf(), held: [] })
    expect(p.updates.map((u) => [u.name, u.to])).toEqual([['API', 'degraded_performance']])
    expect(plan({ components: COMPONENTS, alerts: [active('SyntheticCheckFailing')], page: pageOf(), held: [] }).updates).toEqual([])
    expect(plan({ components: COMPONENTS, alerts: [active('SomethingElse', { job: 'nexgile-web' })], page: pageOf(), held: [] }).updates).toEqual([])
  })

  test('silenced, inhibited and unprocessed alerts do not count; one held for business hours does', () => {
    const silenced = { ...active('SignInFailuresHigh'), status: { state: 'suppressed', silencedBy: ['s1'], inhibitedBy: [] } }
    const inhibited = { ...active('ApiLatencyP95'), status: { state: 'suppressed', silencedBy: [], inhibitedBy: ['i1'] } }
    const unprocessed = { ...active('RunnerCloneFailures'), status: { state: 'unprocessed', silencedBy: [], inhibitedBy: [] } }
    const muted = { ...active('SpecsMcpToolFailures'), status: { state: 'suppressed', silencedBy: [], inhibitedBy: [], mutedBy: ['outside-on-call-hours'] } }
    const bare = { labels: { alertname: 'SpecsCollabBufferHigh' } }
    expect([silenced, inhibited, unprocessed, muted, bare].map(counts)).toEqual([false, false, false, true, true])
    const p = plan({ components: COMPONENTS, alerts: [silenced, inhibited, unprocessed, muted, bare], page: pageOf(), held: [] })
    expect(p.updates.map((u) => u.name)).toEqual(['Specs editing', 'MCP endpoint'])
  })

  test("a person's status is never changed, and neither is a component an open incident or maintenance names", () => {
    expect(AUTOMATED).toEqual(['operational', 'degraded_performance'])
    for (const status of ['partial_outage', 'major_outage', 'under_maintenance']) {
      const p = plan({ components: COMPONENTS, alerts: [active('SyntheticCheckFailing', { job: 'nexgile-web' })], page: pageOf({ 'Web app': status, API: status }), held: [] })
      expect(p.updates).toEqual([])
      expect(p.left).toEqual([
        { name: 'Web app', status, why: 'set by a person' },
        { name: 'API', status, why: 'set by a person' },
      ])
    }
    const p = plan({
      components: COMPONENTS,
      alerts: [active('SyntheticCheckFailing', { job: 'nexgile-workspace' }), active('SignInFailuresHigh')],
      page: pageOf({ 'Specs editing': 'degraded_performance' }),
      held: [{ components: [{ id: 'c3' }] }, { components: [{ id: 'c5' }] }, {}],
    })
    expect(p.updates.map((u) => u.name)).toEqual(['Sign-in'])
    expect(p.left).toEqual([
      { name: 'Agent tasks', status: 'operational', why: 'named by an open incident or maintenance' },
      { name: 'Specs editing', status: 'degraded_performance', why: 'named by an open incident or maintenance' },
    ])
  })

  test('a component with no alert (Git integration) is left as people set it', () => {
    for (const status of ['degraded_performance', 'operational']) {
      const p = plan({ components: COMPONENTS, alerts: [active('RunnerCloneFailures')], page: pageOf({ 'Git integration': status }), held: [] })
      expect(p).toEqual({ updates: [], left: [], missing: [] })
    }
    expect(plan({ components: COMPONENTS, alerts: [], page: pageOf().filter((c) => c.name !== 'Git integration'), held: [] }).missing).toEqual(['Git integration'])
  })

  test('a component the page lacks, or has twice, is missing; groups and components of people are ignored', () => {
    const page = [
      ...pageOf().filter((c) => c.name !== 'Sign-in'),
      { id: 'dup', name: 'API', status: 'operational' },
      { id: 'g1', name: 'Sign-in', status: 'operational', group: true },
      { id: 'x1', name: 'Billing', status: 'major_outage' },
    ]
    const p = plan({ components: COMPONENTS, alerts: [active('SignInFailuresHigh'), active('ApiLatencyP95')], page, held: [] })
    expect(p.missing).toEqual(['Sign-in', 'API'])
    expect(p.updates).toEqual([])
  })
})

describe('the incident templates', () => {
  test("are comms-templates.md's four status page texts, with the parts to fill in kept and the Markdown marks gone", () => {
    const t = incidentTemplates()
    expect(t.map((x) => [x.name, x.update_status])).toEqual([
      ['Incident start', 'investigating'],
      ['Incident update', 'identified'],
      ['Resolved', 'resolved'],
      ['Planned maintenance', 'scheduled'],
    ])
    expect(t[0]!.title).toBe('<Feature> is not working')
    expect(t[3]!.title).toBe('Planned maintenance: <what will not work>')
    expect(t[0]!.body).toStartWith('We are investigating a problem with <what customers notice> in Nexgile Cloud')
    for (const x of t) {
      expect(x.body).not.toMatch(/[`*]|^>|\n/)
      expect(x.body).toMatch(/<[^>]+>/)
      expect(x.body.length).toBeLessThan(2000)
    }
    expect(t.map((x) => x.body).join(' ')).not.toMatch(/Hello,|Subject:/)
  })

  test('a runbook without a title, a section or its quoted text is refused, naming what is missing', () => {
    const dir = mkdtempSync(join(tmpdir(), 'statuspage-templates-'))
    const text = readFileSync(COMMS_TEMPLATES, 'utf8')
    const cases: Array<[string, RegExp]> = [
      [text.replace(/\*\*Title:\*\*[^\n]*\n/, ''), /"Incident start" has no \*\*Title:\*\* line/],
      [text.replace('## Resolved', '## Fixed'), /has no "## Resolved" section/],
      [text.replace(/## Incident update\n\n(>[^\n]*\n)+/, '## Incident update\n\nNothing yet.\n'), /"Incident update" has no quoted text/],
    ]
    try {
      for (const [body, error] of cases) {
        const file = join(dir, 'comms.md')
        writeFileSync(file, body)
        expect(() => incidentTemplates(file)).toThrow(error)
      }
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

const SETTINGS: UpdaterSettings = { api: 'https://api.statuspage.io/v1', pageId: 'kctbh9vrtdwd', alertsUrl: 'https://alertmanager-prod-gb-south-1.grafana.net/alertmanager/api/v2/alerts', alertsUser: '1234567' }

describe('the bundle', () => {
  test("Bun's module markers go, from any folder (spaces, another drive); the code's own comments stay", () => {
    const code = 'var a = 1;\n// see plan.js\n'
    for (const marker of ['plan.js', 'infra/observability/statuspage/plan.js', '../home/user/a folder with spaces/repo/infra/observability/statuspage/plan.js', '../../D:/a b/Nexgile_OpenCode/infra/observability/statuspage/components.js']) {
      expect(withoutModuleMarkers(`// ${marker}\n${code}`)).toBe(code)
    }
  })

  test('the same settings give the same bytes from any working directory; only the settings are written in', async () => {
    const here = process.cwd()
    const a = await bundleUpdater(SETTINGS)
    let b: string
    try {
      process.chdir(tmpdir())
      b = await bundleUpdater(SETTINGS)
    } finally {
      process.chdir(here)
    }
    expect(b).toBe(a)
    expect(a).not.toContain('__NEXGILE_STATUSPAGE__')
    expect(a).toContain(JSON.stringify(SETTINGS.pageId))
    expect(a).toContain(JSON.stringify(SETTINGS.alertsUrl))
    expect(a).not.toMatch(/^\/\/ .*\.js$/m)
    expect(a).not.toContain(STATUSPAGE_DIR)
    const imports = [...a.matchAll(/^import .* from ["']([^"']+)["'];?$/gm)].map((m) => m[1])
    expect(imports.sort()).toEqual(['k6', 'k6/encoding', 'k6/http', 'k6/secrets'])
    // plan.js and components.js are in it
    expect(a).toContain('named by an open incident or maintenance')
    expect(a).toContain('SpecsMcpToolFailures')
    expect(await bundleUpdater({ ...SETTINGS, pageId: 'otherpage01' })).not.toBe(a)
  })

  test('refuses settings that are not what their names say', () => {
    expect(() => checkSettings(SETTINGS)).not.toThrow()
    const bad: Array<[Partial<UpdaterSettings>, RegExp]> = [
      [{ api: 'http://api.statuspage.io/v1' }, /Statuspage API .* not an https URL/],
      [{ api: "https://a.test/v1'+x" }, /Statuspage API/],
      [{ api: 'https://user:pw@a.test/v1' }, /Statuspage API/],
      [{ pageId: 'abc' }, /page id/],
      [{ pageId: 'abc/../x1' }, /page id/],
      [{ alertsUrl: 'https://am.example.test/api/v1/alerts' }, /Alertmanager URL/],
      [{ alertsUrl: 'http://am.example.test/alertmanager/api/v2/alerts' }, /Alertmanager URL/],
      [{ alertsUser: 'a b' }, /Alertmanager user/],
      [{ alertsUser: '' }, /Alertmanager user .* is required/],
    ]
    for (const [change, error] of bad) expect(() => checkSettings({ ...SETTINGS, ...change })).toThrow(error)
    expect(() => checkSettings({ ...SETTINGS, alertsUser: '' }, { local: true })).not.toThrow()
    expect(() => checkSettings({ ...SETTINGS, api: 'http://127.0.0.1:4010/v1', alertsUrl: 'http://localhost:9093/api/v2/alerts' })).not.toThrow()
  })

  test("is production's check nexgile-statuspage: every 60 s, the page as its target, the bundle as its script", async () => {
    const source = await bundleUpdater(SETTINGS)
    const check = updaterCheck(source, SETTINGS)
    expect(check).toMatchObject({ job: 'nexgile-statuspage', kind: 'scripted', frequencyMs: 60_000, timeoutMs: 30_000, target: 'https://api.statuspage.io/v1/pages/kctbh9vrtdwd' })
    expect(CHECKS.map((c) => c.job)).not.toContain(check.job)
    const body = smCheck(check, { baseUrl: 'https://app.cloud.nexgile.com', env: 'production', probeIds: [3, 1] })
    expect(body.target).toBe(check.target!)
    expect(Buffer.from((body.settings as { scripted: { script: string } }).scripted.script, 'base64').toString('utf8')).toBe(source)
  })
})

const k6 = spawnSync('docker', ['image', 'inspect', K6_IMAGE], { encoding: 'utf8' }).status === 0
if (!k6) console.log(`[statuspage] Docker or ${K6_IMAGE} is not here: skipping the updater's k6 runs`)

describe.if(k6)('the bundled updater in k6, against a fake Alertmanager and a fake Statuspage', () => {
  const AM_TOKEN = 'glc_fake-alerts-read-token-0007'
  const page = new FakeStatuspage()
  let alerts: Alert[] = []
  let amStatus = 200
  const amRequests: Array<string | null> = []
  let am: ReturnType<typeof Bun.serve>
  let settings: UpdaterSettings

  beforeAll(() => {
    page.start()
    am = Bun.serve({
      hostname: '127.0.0.1',
      port: 0,
      fetch(req) {
        amRequests.push(req.headers.get('authorization'))
        if (new URL(req.url).pathname !== '/alertmanager/api/v2/alerts') return new Response('not found', { status: 404 })
        if (req.headers.get('authorization') !== `Basic ${btoa(`1234567:${AM_TOKEN}`)}`) return new Response('authentication error: invalid token', { status: 401 })
        return amStatus === 200 ? Response.json(alerts) : new Response('busy', { status: amStatus })
      },
    })
    settings = { api: page.url, pageId: page.pageId, alertsUrl: `http://127.0.0.1:${am.port}/alertmanager/api/v2/alerts`, alertsUser: '1234567' }
  })
  afterAll(() => {
    page.stop()
    am.stop(true)
  })
  beforeEach(() => {
    page.reset()
    for (const c of COMPONENTS) page.addComponent(c.name, { description: c.description })
    alerts = []
    amStatus = 200
    amRequests.length = 0
  })

  const run = async (tokens = { statuspage: page.token, alerts: AM_TOKEN }, s = settings) => {
    const r = await runUpdater(await bundleUpdater(s, { local: s.alertsUser === '' }), tokens)
    expect(r.output).not.toContain(page.token)
    expect(r.output).not.toContain(AM_TOKEN)
    return r
  }
  const patches = () => page.writes().map((w) => [w.method, page.components.find((c) => w.path.endsWith(`/components/${c.id}`))?.name, (JSON.parse(w.body) as { component: { status: string } }).component.status])

  test('moves what the alerts say, leaves what people hold, and a second run changes nothing', async () => {
    alerts = [
      active('SyntheticCheckFailing', { job: 'nexgile-web', instance: 'https://app.cloud.nexgile.com' }),
      { ...active('SignInFailuresHigh'), status: { state: 'suppressed', silencedBy: ['a-silence'], inhibitedBy: [] } },
      active('ApiLatencyP95'),
      active('SyntheticCheckFailing', { job: 'nexgile-workspace' }),
      active('TenantSomethingElse'),
    ]
    page.named('API').status = 'partial_outage'
    page.named('MCP endpoint').status = 'degraded_performance'
    page.openIncident('Starting workspaces is not working', ['Agent tasks'])
    page.named('Specs editing').status = 'degraded_performance'
    page.openIncident('Database upgrade', ['Specs editing'], 'maintenance')
    page.addComponent('Billing', { status: 'major_outage' })

    const first = await run()
    expect(first.exit).toBe(0)
    expect(patches()).toEqual([
      ['PATCH', 'Web app', 'degraded_performance'],
      ['PATCH', 'MCP endpoint', 'operational'],
    ])
    expect(page.statuses()).toEqual({
      'Web app': 'degraded_performance',
      'Sign-in': 'operational',
      API: 'partial_outage',
      'Agent tasks': 'operational',
      'Git integration': 'operational',
      'Specs editing': 'degraded_performance',
      'MCP endpoint': 'operational',
      Billing: 'major_outage',
    })
    expect(first.lines).toContain('Web app: operational -> degraded_performance (SyntheticCheckFailing)')
    expect(first.lines).toContain('MCP endpoint: degraded_performance -> operational')
    expect(first.lines).toContain('left API partial_outage: set by a person')
    expect(first.lines).toContain('left Agent tasks operational: named by an open incident or maintenance')
    expect(first.lines).toContain('left Specs editing degraded_performance: named by an open incident or maintenance')
    expect(amRequests).toEqual([`Basic ${btoa(`1234567:${AM_TOKEN}`)}`])
    expect(page.requests.every((r) => r.auth === `OAuth ${page.token}`)).toBe(true)
    expect(page.writes().every((w) => w.type === 'application/json')).toBe(true)

    page.requests = []
    const second = await run()
    expect(second.exit).toBe(0)
    expect(page.writes()).toEqual([])
    expect(page.requests.map((r) => r.path.slice(`/v1/pages/${page.pageId}`.length))).toEqual(['/components', '/incidents/unresolved', '/incidents/active_maintenance'])
  }, 60_000)

  test('when Alertmanager cannot be read, nothing on the page is read or changed and the run fails', async () => {
    page.named('Web app').status = 'degraded_performance'
    const wrong = await run({ statuspage: page.token, alerts: 'not-the-token' })
    expect(wrong.exit).toBe(99)
    expect(wrong.lines).toContain('Alertmanager answered 401')
    amStatus = 503
    const busy = await run()
    expect(busy.exit).toBe(99)
    expect(busy.lines).toContain('Alertmanager answered 503')
    expect(page.requests).toEqual([])
    expect(page.named('Web app').status).toBe('degraded_performance')
  }, 60_000)

  test("a page that cannot be read, a wrong key or Statuspage's rate limit changes nothing and fails the run", async () => {
    alerts = [active('SyntheticCheckFailing', { job: 'nexgile-web' })]
    const wrong = await run({ statuspage: 'not-the-key', alerts: AM_TOKEN })
    expect(wrong.exit).toBe(99)
    expect(wrong.lines).toContain('Statuspage components answered 401')
    page.failures = [{ method: 'GET', path: /\/incidents\/unresolved$/, status: 420, times: 1 }]
    const limited = await run()
    expect(limited.exit).toBe(99)
    expect(limited.lines).toContain('Statuspage unresolved incidents answered 420')
    expect(page.writes()).toEqual([])
    expect(page.named('Web app').status).toBe('operational')
  }, 60_000)

  test('a component missing from the page, or a change refused, fails the run after the other changes', async () => {
    alerts = [active('SyntheticCheckFailing', { job: 'nexgile-web' }), active('SignInFailuresHigh')]
    page.components = page.components.filter((c) => c.name !== 'Git integration')
    page.failures = [{ method: 'PATCH', path: new RegExp(`/components/${page.named('Sign-in').id}$`), status: 422, times: 1 }]
    const r = await run()
    expect(r.exit).toBe(99)
    expect(page.named('Web app').status).toBe('degraded_performance')
    expect(page.named('Sign-in').status).toBe('operational')
    expect(r.lines).toContain('Sign-in: Statuspage answered 422 to degraded_performance')
    expect(r.lines.some((l) => l.includes('the page has no component Git integration (run apply.ts statuspage)'))).toBe(true)
  }, 60_000)

  test('without an Alertmanager user (the local stand-in) it sends no credentials and needs no second secret', async () => {
    const open = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: (req) => (req.headers.get('authorization') ? new Response('unexpected credentials', { status: 400 }) : Response.json([active('SpecsMcpToolFailures')])) })
    try {
      const r = await run({ statuspage: page.token } as { statuspage: string; alerts: string }, { ...settings, alertsUrl: `http://127.0.0.1:${open.port}/api/v2/alerts`, alertsUser: '' })
      expect(r.exit).toBe(0)
      expect(page.named('MCP endpoint').status).toBe('degraded_performance')
    } finally {
      open.stop(true)
    }
  }, 60_000)
})
