/**
 * The ZAP baseline decision (WEB-10 step 12, apps/web/security/check-zap.ts).
 */
import { describe, expect, test } from 'bun:test'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { acceptedEntryProblem, decide, formatDecision, readZapAlerts, urlPatternMatches, ZapReportError, type AcceptedAlert } from '../check-zap'

const NOW = new Date('2026-12-01T12:00:00Z')

/** A traditional JSON report as zap-baseline.py -J writes it (risk codes are strings). */
function report(alerts: Array<{ pluginid: string; alertRef?: string; riskcode: string; name?: string; uris?: string[] }>) {
  return {
    '@programName': 'ZAP',
    '@version': '2.16.1',
    site: [
      {
        '@name': 'http://localhost:5180',
        alerts: alerts.map(alert => ({
          pluginid: alert.pluginid,
          alertRef: alert.alertRef ?? alert.pluginid,
          alert: alert.name ?? `Rule ${alert.pluginid}`,
          name: alert.name ?? `Rule ${alert.pluginid}`,
          riskcode: alert.riskcode,
          confidence: '2',
          riskdesc: 'x',
          instances: (alert.uris ?? ['http://localhost:5180/sign-in']).map(uri => ({ uri, method: 'GET', param: '', evidence: '' })),
          count: String((alert.uris ?? [1]).length),
        })),
      },
      { '@name': 'http://127.0.0.1:5181' },
    ],
  }
}

const entry = (overrides: Partial<AcceptedAlert> = {}): AcceptedAlert => ({
  pluginId: '10038',
  url: 'http://localhost:5180/*',
  reason: 'The policy header is set on every document; ZAP reads a redirect.',
  expires: '2027-01-15',
  ...overrides,
})

describe('readZapAlerts', () => {
  test('reads every site, string risk codes, and the instances\' addresses once each', () => {
    const alerts = readZapAlerts(report([
      { pluginid: '10020', riskcode: '2', uris: ['http://localhost:5180/sign-in', 'http://localhost:5180/sign-in', 'http://localhost:5180/'] },
      { pluginid: '10096', riskcode: '0' },
    ]))
    expect(alerts).toEqual([
      { pluginId: '10020', alertRef: '10020', name: 'Rule 10020', risk: 2, urls: ['http://localhost:5180/sign-in', 'http://localhost:5180/'] },
      { pluginId: '10096', alertRef: '10096', name: 'Rule 10096', risk: 0, urls: ['http://localhost:5180/sign-in'] },
    ])
  })

  test('refuses what is not a report, and an unknown risk code', () => {
    expect(() => readZapAlerts({})).toThrow(ZapReportError)
    expect(() => readZapAlerts(null)).toThrow('no site list')
    expect(() => readZapAlerts({ site: [{ alerts: {} }] })).toThrow('not a list')
    expect(() => readZapAlerts(report([{ pluginid: '1', riskcode: '4' }]))).toThrow('risk code "4"')
    expect(() => readZapAlerts(report([{ pluginid: '1', riskcode: 'High' }]))).toThrow('risk code')
  })
})

describe('decide', () => {
  test('an empty report passes; Informational and Low alerts are reported and pass', () => {
    expect(decide([], [], NOW).passed).toBe(true)
    const decision = decide(readZapAlerts(report([{ pluginid: '10096', riskcode: '0' }, { pluginid: '10021', riskcode: '1' }])), [], NOW)
    expect(decision.passed).toBe(true)
    expect(decision.failing).toEqual([])
  })

  test('a Medium and a High alert fail unless accepted', () => {
    const alerts = readZapAlerts(report([{ pluginid: '10038', riskcode: '2' }, { pluginid: '40012', riskcode: '3' }]))
    const decision = decide(alerts, [], NOW)
    expect(decision.passed).toBe(false)
    expect(decision.failing.map(alert => alert.pluginId)).toEqual(['10038', '40012'])

    const accepted = decide(alerts, [entry(), entry({ pluginId: '40012' })], NOW)
    expect(accepted.passed).toBe(true)
    expect(accepted.alerts.every(alert => alert.acceptedBy)).toBe(true)
  })

  test('an entry covers an alert only when the rule matches and every address matches its pattern', () => {
    const alerts = readZapAlerts(report([{ pluginid: '10038', riskcode: '2', uris: ['http://localhost:5180/sign-in', 'http://127.0.0.1:5181/frame.html'] }]))
    expect(decide(alerts, [entry()], NOW).passed).toBe(false)
    expect(decide(alerts, [entry({ pluginId: '10039', url: '*' })], NOW).passed).toBe(false)
    expect(decide(alerts, [entry({ url: 'http://*' })], NOW).passed).toBe(true)
  })

  test('an entry with an alertRef (10055-6) covers that kind of alert only; the bare rule id covers every kind', () => {
    const alerts = readZapAlerts(report([
      { pluginid: '10055', alertRef: '10055-4', riskcode: '2', name: 'CSP: Wildcard Directive' },
      { pluginid: '10055', alertRef: '10055-6', riskcode: '2', name: 'CSP: style-src unsafe-inline' },
    ]))
    const one = decide(alerts, [entry({ pluginId: '10055-6' })], NOW)
    expect(one.failing.map(alert => alert.alertRef)).toEqual(['10055-4'])
    expect(decide(alerts, [entry({ pluginId: '10055' })], NOW).passed).toBe(true)
    expect(decide(alerts, [entry({ pluginId: '10055-5' })], NOW).failing).toHaveLength(2)
    expect(formatDecision(one)).toContain('| Medium | 10055-6 | CSP: style-src unsafe-inline | 1 | accepted until 2027-01-15')
  })

  test('an entry without a reason, expired, or more than 90 days ahead fails the check even with no alert', () => {
    for (const [bad, problem] of [
      [entry({ reason: '' }), 'it gives no reason'],
      [entry({ reason: 'ok' }), 'it gives no reason'],
      [entry({ expires: '2026-11-30' }), 'it expired on 2026-11-30'],
      [entry({ expires: '2027-03-15' }), 'runs past 90 days'],
      [entry({ expires: '15/01/2027' }), 'not a YYYY-MM-DD date'],
      [entry({ pluginId: 'any' }), 'not a ZAP rule id'],
      [entry({ url: ' ' }), 'url is empty'],
    ] as const) {
      const decision = decide([], [bad], NOW)
      expect(decision.passed).toBe(false)
      expect(decision.badEntries[0]!.problem).toContain(problem)
    }
    // The last day it may hold: today plus 90 days; it holds through its own date
    expect(acceptedEntryProblem(entry({ expires: '2027-03-01' }), NOW)).toBeNull()
    expect(acceptedEntryProblem(entry({ expires: '2026-12-01' }), NOW)).toBeNull()
  })
})

test('patterns: * is any run of characters, the rest is literal, the whole address', () => {
  expect(urlPatternMatches('http://localhost:5180/*', 'http://localhost:5180/assets/a.js')).toBe(true)
  expect(urlPatternMatches('http://localhost:5180/sign-in', 'http://localhost:5180/sign-in?x=1')).toBe(false)
  expect(urlPatternMatches('http://localhost:5180/a.b', 'http://localhost:5180/aXb')).toBe(false)
  expect(urlPatternMatches('*/robots.txt', 'http://localhost:5180/robots.txt')).toBe(true)
})

test('the summary names each alert, its risk and the decision', () => {
  const alerts = readZapAlerts(report([{ pluginid: '10038', riskcode: '2', name: 'CSP | header' }, { pluginid: '10021', riskcode: '1' }]))
  const text = formatDecision(decide(alerts, [], NOW))
  expect(text).toContain('## ZAP baseline: failed')
  expect(text).toContain('| Medium | 10038 | CSP \\| header | 1 | **fails the check** |')
  expect(text).toContain('| Low | 10021 | Rule 10021 | 1 | reported |')
  expect(formatDecision(decide([], [], NOW))).toContain('No alerts.')
})

describe('the command', () => {
  const dir = mkdtempSync(join(tmpdir(), 'check-zap-'))
  const run = (args: string[]) => {
    const result = Bun.spawnSync(['bun', join(import.meta.dir, '..', 'check-zap.ts'), ...args], { env: { ...process.env, GITHUB_STEP_SUMMARY: '' } })
    return { code: result.exitCode, out: result.stdout.toString(), err: result.stderr.toString() }
  }

  test('exits 0 on a clean report with the committed accepted list, which is valid', () => {
    writeFileSync(join(dir, 'clean.json'), JSON.stringify(report([{ pluginid: '10096', riskcode: '0' }])))
    const result = run([join(dir, 'clean.json')])
    expect(result.code).toBe(0)
    const committed = JSON.parse(readFileSync(join(import.meta.dir, '..', 'zap-accepted.json'), 'utf8')) as { accepted: AcceptedAlert[] }
    expect(decide([], committed.accepted).badEntries).toEqual([])
  })

  test('the committed list accepts the two policy choices ZAP flags on the built app, and nothing else', () => {
    // What zap-baseline.py reports for `cloud:dev --web=dist` (img-src https:, style-src 'unsafe-inline')
    const scan = report([
      { pluginid: '10055', alertRef: '10055-4', riskcode: '2', name: 'CSP: Wildcard Directive', uris: ['http://localhost:5180/'] },
      { pluginid: '10055', alertRef: '10055-6', riskcode: '2', name: 'CSP: style-src unsafe-inline', uris: ['http://localhost:5180/', 'http://localhost:5180/sign-in'] },
      { pluginid: '10109', riskcode: '0', name: 'Modern Web Application' },
    ])
    writeFileSync(join(dir, 'policy.json'), JSON.stringify(scan))
    expect(run([join(dir, 'policy.json')]).code).toBe(0)
    // Another CSP finding (script-src 'unsafe-inline', 10055-5) is not covered
    writeFileSync(join(dir, 'script.json'), JSON.stringify(report([{ pluginid: '10055', alertRef: '10055-5', riskcode: '2', uris: ['http://localhost:5180/'] }])))
    expect(run([join(dir, 'script.json')]).code).toBe(1)
  })

  test('exits 1 on a High alert, 2 on a file that is not a report or a missing argument', () => {
    writeFileSync(join(dir, 'high.json'), JSON.stringify(report([{ pluginid: '40012', riskcode: '3' }])))
    expect(run([join(dir, 'high.json')]).code).toBe(1)
    writeFileSync(join(dir, 'not.json'), '{"x":1}')
    expect(run([join(dir, 'not.json')]).code).toBe(2)
    expect(run([]).code).toBe(2)
  })
})
