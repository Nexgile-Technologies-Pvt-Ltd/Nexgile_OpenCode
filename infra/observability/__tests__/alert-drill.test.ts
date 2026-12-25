/**
 * OPS-04 M2: what the ruler loads (rules.ts), the Alertmanager routing and its receivers (alertmanager/), and the
 * drill's scenario (drill/scenario.ts) that makes every page rule true at once. The drill itself needs Docker and runs
 * for a few minutes (`bun run infra/observability/drill/drill.ts`); these tests check its inputs without it. With
 * Docker and the drill's pinned Alertmanager image present, amtool checks the rendered configuration and its routes.
 */
import { afterAll, describe, expect, test } from 'bun:test'
import { spawnSync } from 'node:child_process'
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { ALERTMANAGER_TEMPLATE, receiverUrlProblem, renderAlertmanagerConfig } from '../alertmanager/config.ts'
import { alertFiles, readAlertFile } from '../check-alerts.ts'
import { IMAGES, inBusinessHoursIst } from '../drill/drill.ts'
import { DRILL_LOG_LINES, DRILL_SERIES, exposition } from '../drill/scenario.ts'
import { deployableRuleFiles, deployableRules, durationSeconds, ruleFileYaml } from '../rules.ts'

const ROOT = resolve(import.meta.dir, '..', '..', '..')

interface Rule {
  alert?: string
  record?: string
  for?: string
  labels?: Record<string, string>
}

const deployed = deployableRuleFiles(ROOT)
const deployedRules = deployed.flatMap((f) => f.groups.flatMap((g) => g.rules as Rule[]).map((rule) => ({ file: f, rule })))
const pageRules = deployedRules.filter(({ rule }) => rule.alert && rule.labels?.severity === 'page')

describe('rules.ts: what a ruler loads', () => {
  test('durationSeconds reads Prometheus durations', () => {
    expect(durationSeconds('30s')).toBe(30)
    expect(durationSeconds('15m')).toBe(900)
    expect(durationSeconds('1h30m')).toBe(5400)
    expect(durationSeconds('2d')).toBe(172_800)
    expect(durationSeconds('500ms')).toBe(0.5)
    expect(() => durationSeconds('')).toThrow()
    expect(() => durationSeconds('15 minutes')).toThrow()
  })

  test('no rule that is off is loaded, and every rule left out is off in its file', () => {
    expect(deployedRules.filter(({ rule }) => String(rule.labels?.enabled) === 'false')).toEqual([])
    const off = new Set<string>()
    for (const path of alertFiles(ROOT)) {
      for (const rule of readAlertFile(path).rules) {
        if (rule.alert && String(rule.labels?.enabled) === 'false') off.add(rule.alert)
      }
    }
    expect(deployed.flatMap((f) => f.skipped).sort()).toEqual([...off].sort())
  })

  test('every other alerting rule is loaded, log rules by the log ruler', () => {
    const loaded = new Set(deployedRules.map(({ rule }) => rule.alert).filter(Boolean))
    for (const path of alertFiles(ROOT)) {
      for (const rule of readAlertFile(path).rules) {
        if (rule.alert && String(rule.labels?.enabled) !== 'false') expect(loaded.has(rule.alert)).toBe(true)
      }
    }
    expect(deployed.filter((f) => f.kind === 'loki').every((f) => f.name.startsWith('logs/'))).toBe(true)
    expect(deployed.some((f) => f.kind === 'loki')).toBe(true)
  })

  test('the drill caps `for` and sets the evaluation interval; the deploy leaves both alone', () => {
    const dir = mkdtempSync(join(tmpdir(), 'ops04-rules-'))
    try {
      const path = join(dir, 'x.yaml')
      writeFileSync(path, `groups:
  - name: x
    rules:
      - record: x:sum
        expr: sum(x)
      - alert: Long
        expr: x > 1
        for: 1h
        labels: { severity: page }
      - alert: Short
        expr: x > 1
        for: 30s
        labels: { severity: page }
      - alert: Off
        expr: x > 1
        labels: { severity: page, enabled: "false", waits_for: OPS-02 }
  - name: all-off
    rules:
      - alert: AlsoOff
        expr: y > 1
        labels: { severity: ticket, enabled: "false", delivered_by: sentry }
`)
      const asDeployed = deployableRules(path, 'prometheus')
      expect(asDeployed.skipped).toEqual(['Off', 'AlsoOff'])
      expect(asDeployed.groups.map((g) => g.name)).toEqual(['x'])
      expect(asDeployed.groups[0]!.interval).toBeUndefined()
      expect((asDeployed.groups[0]!.rules as Rule[]).map((r) => r.for)).toEqual([undefined, '1h', '30s'])

      const drill = deployableRules(path, 'prometheus', { forCapSeconds: 60, groupInterval: '10s' })
      expect(drill.groups[0]!.interval).toBe('10s')
      expect((drill.groups[0]!.rules as Rule[]).map((r) => r.for)).toEqual([undefined, '60s', '30s'])

      const yaml = ruleFileYaml(drill)
      expect(yaml.startsWith('# Generated from infra/observability/alerts/x.yaml')).toBe(true)
      expect(Bun.YAML.parse(yaml)).toEqual({ groups: drill.groups })
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe('alertmanager: routing and receivers', () => {
  test('a receiver must be https, or plain http on a loopback address', () => {
    expect(receiverUrlProblem('https://irm.example.test/integrations/v1/alertmanager/abc/')).toBeNull()
    expect(receiverUrlProblem('http://127.0.0.1:19092/page')).toBeNull()
    expect(receiverUrlProblem('http://localhost:19092/page')).toBeNull()
    expect(receiverUrlProblem('http://[::1]:19092/page')).toBeNull()
    expect(receiverUrlProblem('http://irm.example.test/page')).toBe('plain http is only for a loopback address')
    expect(receiverUrlProblem('ftp://irm.example.test/page')).toBe('ftp: is not http(s)')
    expect(receiverUrlProblem('not a url')).toBe('not a URL')
  })

  test('rendering fills both receivers, keeps every character of an address, and refuses a bad one', () => {
    const pageUrl = 'https://irm.example.test/a?b=$&c="d"'
    const ticketUrl = 'https://irm.example.test/t$1'
    const config = Bun.YAML.parse(renderAlertmanagerConfig({ pageUrl, ticketUrl })) as {
      receivers: Array<{ name: string; webhook_configs?: Array<{ url: string }> }>
    }
    const url = (name: string) => config.receivers.find((r) => r.name === name)?.webhook_configs?.[0]?.url
    expect(url('page')).toBe(pageUrl)
    expect(url('ticket')).toBe(ticketUrl)
    expect(config.receivers.find((r) => r.name === 'blackhole')?.webhook_configs).toBeUndefined()
    expect(() => renderAlertmanagerConfig({ pageUrl: 'http://irm.example.test/page', ticketUrl })).toThrow("the page receiver's address: plain http is only for a loopback address")
    expect(() => renderAlertmanagerConfig({ pageUrl, ticketUrl: 'nope' })).toThrow("the ticket receiver's address: not a URL")
  })

  test('the routes: off to nobody, pages at once (business-hours ones held outside 09:00 to 21:00 IST), tickets grouped', () => {
    const doc = Bun.YAML.parse(renderAlertmanagerConfig({ pageUrl: 'https://p.example.test/', ticketUrl: 'https://t.example.test/' })) as {
      route: { receiver: string; routes: Array<{ receiver: string; matchers: string[]; active_time_intervals?: string[]; group_by?: string[] }> }
      time_intervals: Array<{ name: string; time_intervals: Array<{ times: Array<{ start_time: string; end_time: string }>; location: string }> }>
      inhibit_rules: Array<{ source_matchers: string[]; target_matchers: string[]; equal: string[] }>
    }
    expect(doc.route.receiver).toBe('ticket')
    expect(doc.route.routes.map((r) => [r.receiver, r.matchers])).toEqual([
      ['blackhole', ['enabled="false"']],
      ['page', ['severity="page"', 'hours="business"']],
      ['page', ['severity="page"']],
      ['ticket', ['severity="ticket"']],
    ])
    expect(doc.route.routes[1]!.active_time_intervals).toEqual(['business-hours-ist'])
    expect(doc.route.routes[2]!.active_time_intervals).toBeUndefined()
    expect(doc.route.routes[2]!.group_by).toEqual(['...'])
    expect(doc.time_intervals).toEqual([{ name: 'business-hours-ist', time_intervals: [{ times: [{ start_time: '09:00', end_time: '21:00' }], location: 'Asia/Kolkata' }] }])
    expect(doc.inhibit_rules[0]!.equal).toEqual(['slo'])
  })

  test('every rule that pages in business hours only is a page rule, and the hours label has one value', () => {
    const business = deployedRules.filter(({ rule }) => rule.labels?.hours !== undefined)
    expect(business.length).toBeGreaterThan(0)
    for (const { rule } of business) {
      expect(rule.labels?.hours).toBe('business')
      expect(rule.labels?.severity).toBe('page')
    }
  })

  test('the drill knows when IST business hours are', () => {
    expect(inBusinessHoursIst(new Date('2026-12-10T03:29:00Z'))).toBe(false) // 08:59 IST
    expect(inBusinessHoursIst(new Date('2026-12-10T03:30:00Z'))).toBe(true) // 09:00 IST
    expect(inBusinessHoursIst(new Date('2026-12-10T15:29:00Z'))).toBe(true) // 20:59 IST
    expect(inBusinessHoursIst(new Date('2026-12-10T15:30:00Z'))).toBe(false) // 21:00 IST
    expect(inBusinessHoursIst(new Date('2026-12-10T20:00:00Z'))).toBe(false) // 01:30 IST the next day
  })
})

describe('drill/scenario.ts: one outage that trips every page rule', () => {
  test('every page rule that is loaded is named by a series or a log line, and every name is such a rule', () => {
    const promPages = pageRules.filter(({ file }) => file.kind === 'prometheus').map(({ rule }) => rule.alert!).sort()
    const lokiPages = pageRules.filter(({ file }) => file.kind === 'loki').map(({ rule }) => rule.alert!).sort()
    expect(promPages.length).toBeGreaterThan(30)
    expect([...new Set(DRILL_SERIES.flatMap((s) => s.pages))].sort()).toEqual(promPages)
    const logRules = new Set(deployedRules.filter(({ file }) => file.kind === 'loki').map(({ rule }) => rule.alert))
    for (const name of lokiPages) expect(DRILL_LOG_LINES.some((l) => l.rule === name)).toBe(true)
    for (const line of DRILL_LOG_LINES) expect(logRules.has(line.rule)).toBe(true)
  })

  test('the exposition: counters grow per minute, gauges hold, one TYPE line a family', () => {
    const at = (seconds: number) => new Map(exposition(seconds).split('\n').filter((l) => l && !l.startsWith('#')).map((l) => {
      const i = l.lastIndexOf(' ')
      return [l.slice(0, i), Number(l.slice(i + 1))] as const
    }))
    const [zero, oneMinute, twoMinutes] = [at(0), at(60), at(120)]
    expect(oneMinute.size).toBe(DRILL_SERIES.length)
    for (const s of DRILL_SERIES) {
      const key = [...oneMinute.keys()].find((k) => k.startsWith(`${s.name}{`) && Object.entries(s.labels).every(([n, v]) => k.includes(`${n}="${v}"`)))
      expect(key).toBeDefined()
      if (s.kind === 'counter') {
        expect(zero.get(key!)).toBe(0)
        expect(oneMinute.get(key!)).toBeCloseTo(s.value)
        expect(twoMinutes.get(key!)).toBeCloseTo(2 * s.value)
      } else {
        expect(zero.get(key!)).toBe(s.value)
        expect(twoMinutes.get(key!)).toBe(s.value)
      }
    }
    const gone = DRILL_SERIES.filter((s) => s.goneAfter !== undefined).map((s) => s.name)
    expect(gone).toEqual(['nexgile_runs_open'])
    expect([...at(180).keys()].some((key) => key.startsWith('nexgile_runs_open'))).toBe(false)
    expect(at(180).size).toBe(DRILL_SERIES.length - 1)
    const types = exposition(60).split('\n').filter((l) => l.startsWith('# TYPE '))
    expect(new Set(types).size).toBe(types.length)
    expect(types.some((l) => /_(bucket|count) /.test(l))).toBe(false)
  })

  test('a histogram\'s buckets never fall as `le` grows, and end at its count', () => {
    const families = new Map<string, DrillSeriesLike[]>()
    for (const s of DRILL_SERIES.filter((x) => x.name.endsWith('_bucket'))) {
      const { le, ...rest } = s.labels
      const key = `${s.name}${JSON.stringify(rest)}`
      families.set(key, [...(families.get(key) ?? []), { le: le!, value: s.value }])
    }
    expect(families.size).toBeGreaterThan(0)
    for (const buckets of families.values()) {
      const values = buckets.map((b) => b.value)
      expect(values).toEqual([...values].sort((a, b) => a - b))
      expect(buckets[buckets.length - 1]!.le).toBe('+Inf')
    }
  })

  test('the drill runs pinned images', () => {
    for (const image of Object.values(IMAGES)) expect(image).toMatch(/@sha256:[0-9a-f]{64}$/)
  })
})

interface DrillSeriesLike {
  le: string
  value: number
}

const amtool = spawnSync('docker', ['image', 'inspect', IMAGES.alertmanager], { encoding: 'utf8' }).status === 0
if (!amtool) console.log(`[alert-drill] Docker or ${IMAGES.alertmanager.split('@')[0]} is not here: skipping amtool check-config`)

describe.if(amtool)('amtool (from the drill\'s Alertmanager image)', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ops04-am-'))
  writeFileSync(join(dir, 'alertmanager.yaml'), renderAlertmanagerConfig({ pageUrl: 'https://page.example.test/', ticketUrl: 'https://ticket.example.test/' }))
  // the image runs as nobody, and mkdtemp makes the folder its owner's only
  chmodSync(dir, 0o755)
  chmodSync(join(dir, 'alertmanager.yaml'), 0o644)
  const run = (...args: string[]) =>
    spawnSync('docker', ['run', '--rm', '-v', `${dir}:/am:ro`, '--entrypoint', '/bin/amtool', IMAGES.alertmanager, ...args], { encoding: 'utf8', timeout: 60_000 })

  test('check-config accepts the rendered configuration', () => {
    const out = run('check-config', '/am/alertmanager.yaml')
    expect(`${out.stdout}${out.stderr}`).toContain('SUCCESS')
    expect(out.status).toBe(0)
  })

  test('routes test sends each kind of alert to its receiver', () => {
    const route = (...labels: string[]) => run('config', 'routes', 'test', '--config.file=/am/alertmanager.yaml', ...labels).stdout.trim()
    expect(route('alertname=X', 'severity=page')).toBe('page')
    expect(route('alertname=X', 'severity=page', 'hours=business')).toBe('page')
    expect(route('alertname=X', 'severity=ticket')).toBe('ticket')
    expect(route('alertname=X', 'severity=page', 'enabled=false')).toBe('blackhole')
  })

  afterAll(() => rmSync(dir, { recursive: true, force: true }))
})

test('the template has one placeholder for each receiver', () => {
  const template = readFileSync(ALERTMANAGER_TEMPLATE, 'utf8')
  expect(template.match(/__PAGE_WEBHOOK_URL__/g)?.length).toBe(1)
  expect(template.match(/__TICKET_WEBHOOK_URL__/g)?.length).toBe(1)
})
