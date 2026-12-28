/**
 * OPS-04 step 4: every alert rule in infra/observability/alerts/*.yaml has an owner, a severity, a title and a runbook
 * with the five sections; the repository's rules pass, and each mistake the checker exists for is caught on a fixture.
 * With Docker and the `otel` profile's pinned image present, promtool checks the rules and runs their unit tests.
 */
import { afterAll, describe, expect, test } from 'bun:test'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { alertFiles, checkAlerts, headingAnchor, ISSUE_ID, promRuleFiles, readAlertFile, RUNBOOK_SECTIONS, runbookProblems } from '../../infra/observability/check-alerts.ts'
import { ALERT_NUMBERS } from '../../packages/agent-runtime/src/alerts/rule.ts'
import { readRunbooks } from '../runbooks/runbooks.ts'

const ROOT = resolve(import.meta.dir, '..', '..')

describe('the repository', () => {
  test('every alerting rule passes, and there are rules', () => {
    const files = alertFiles(ROOT)
    expect(files.length).toBeGreaterThan(0)
    expect(checkAlerts(files, ROOT)).toEqual([])
    const rules = files.flatMap((f) => readAlertFile(f).rules)
    expect(rules.length).toBeGreaterThanOrEqual(7)
    // Each paging rule's runbook is a file of its own (anchors are for tickets)
    for (const r of rules.filter((x) => x.labels.severity === 'page')) expect([r.alert, r.annotations.runbook_url!.includes('#')]).toEqual([r.alert, false])
  })

  test('every runbook but the index and the ones people start (front matter `alerts: []`, OPS-09) is named by a rule', () => {
    const named = new Set(alertFiles(ROOT).flatMap((f) => readAlertFile(f).rules.map((r) => r.annotations.runbook_url!.split('#')[0])))
    const { runbooks, problems } = readRunbooks(ROOT)
    expect(problems).toEqual([])
    for (const r of runbooks) expect([r.file, named.has(`docs/runbooks/${r.file}`)]).toEqual([r.file, r.alerts.length > 0])
  })
})

test('the rules about agents and the alerts of the Runtime itself have the same numbers (OBS-4)', () => {
  const { groups } = Bun.YAML.parse(readFileSync(join(ROOT, 'infra', 'observability', 'alerts', 'agents.yaml'), 'utf8')) as { groups: Array<{ rules: Array<{ alert?: string; expr: string; for?: string }> }> }
  const rules = groups.flatMap((group) => group.rules)
  /** The number behind the last comparison of a rule, and for how many minutes it has to hold. */
  const numbersOf = (alert: string): [limit: number, minutes: number] => {
    const { expr, for: lasts = '0m' } = rules.find((rule) => rule.alert === alert)!
    return [Number(/[<>]=? (\d+)(?: \* \d+)?\s*$/.exec(expr.trim())![1]), Number(lasts.replace('m', ''))]
  }
  const { failed, approvalMinutes, scheduleMinutes, unknownActionMinutes, queue } = ALERT_NUMBERS
  expect({ fail: numbersOf('AgentRunsFail'), waits: numbersOf('AgentApprovalWaits'), late: numbersOf('AgentScheduleLate'), unknown: numbersOf('AgentActionUnknown'), queue: numbersOf('AgentQueueLong') })
    .toEqual({ fail: [failed.atLeast, 0], waits: [approvalMinutes * 60, 0], late: [scheduleMinutes * 60, 0], unknown: [unknownActionMinutes * 60, 0], queue: [queue.runs, queue.minutes] })
  const share = rules.find(({ alert }) => alert === 'AgentRunsFail')!.expr
  expect(share).toContain(`> ${failed.percent}\n`)
  expect([...share.matchAll(/increase(\d+)h/g)].map(([, hours]) => Number(hours) * 60)).toEqual([failed.withinMinutes, failed.withinMinutes, failed.withinMinutes])
})

const RUNBOOK = RUNBOOK_SECTIONS.map((s) => `## ${s}\n\ntext\n`).join('\n')

describe('the checker, on fixtures', () => {
  const root = mkdtempSync(join(tmpdir(), 'runbook-links-'))
  afterAll(() => rmSync(root, { recursive: true, force: true }))
  mkdirSync(join(root, 'docs', 'runbooks'), { recursive: true })
  mkdirSync(join(root, 'alerts'))
  writeFileSync(join(root, 'docs', 'runbooks', 'good.md'), `# Good\n\n${RUNBOOK}\n### Disk full\n\ntext\n`)
  writeFileSync(join(root, 'docs', 'runbooks', 'thin.md'), '# Thin\n\n## What it means\n\n## Mitigations\n\n## Dashboard\n')

  const rule = (alert: string, extra: { labels?: Record<string, string>; annotations?: Record<string, string> } = {}) => ({
    alert,
    expr: 'vector(1) > 0',
    labels: { severity: 'page', owner: 'OPS-04', ...extra.labels },
    annotations: { title: 'T', summary: 'S.', runbook_url: 'docs/runbooks/good.md', ...extra.annotations },
  })
  const write = (name: string, rules: unknown[]) => {
    const path = join(root, 'alerts', name)
    writeFileSync(path, JSON.stringify({ groups: [{ name: name.replace('.yaml', ''), rules: [{ record: 'x:y:rate5m', expr: 'vector(1)' }, ...rules] }] }))
    return path
  }
  const problemsOf = (path: string) => checkAlerts([path], root).map((p) => `${p.alert ?? '-'}: ${p.problem}`)

  test('a good rule passes, with an anchor to a heading too', () => {
    expect(problemsOf(write('good.yaml', [rule('Good'), rule('GoodTicket', { labels: { severity: 'ticket' }, annotations: { runbook_url: 'docs/runbooks/good.md#disk-full' } })]))).toEqual([])
  })

  test('the runbook link: missing, a missing file, outside docs/runbooks, an absolute URL, a missing anchor', () => {
    const path = write('links.yaml', [
      rule('NoUrl', { annotations: { runbook_url: '' } }),
      rule('Missing', { annotations: { runbook_url: 'docs/runbooks/nope.md' } }),
      rule('Outside', { annotations: { runbook_url: 'docs/cloud/slo.md' } }),
      rule('Absolute', { annotations: { runbook_url: 'https://github.com/x/y/blob/main/docs/runbooks/good.md' } }),
      rule('Anchor', { annotations: { runbook_url: 'docs/runbooks/good.md#no-such-heading' } }),
    ])
    expect(problemsOf(path)).toEqual([
      'NoUrl: no runbook_url',
      'Missing: runbook docs/runbooks/nope.md does not exist',
      'Outside: runbook_url "docs/cloud/slo.md" is not docs/runbooks/<name>.md',
      'Absolute: runbook_url "https://github.com/x/y/blob/main/docs/runbooks/good.md" is not docs/runbooks/<name>.md',
      'Anchor: runbook docs/runbooks/good.md#no-such-heading has no heading for #no-such-heading',
    ])
  })

  test('a runbook without the five sections, or with them out of order', () => {
    expect(problemsOf(write('thin.yaml', [rule('Thin', { annotations: { runbook_url: 'docs/runbooks/thin.md' } })]))).toEqual([
      'Thin: runbook docs/runbooks/thin.md has no "## First 5 minutes" section',
      'Thin: runbook docs/runbooks/thin.md "## Mitigations" is out of order',
      'Thin: runbook docs/runbooks/thin.md has no "## When to escalate" section',
    ])
  })

  test('owner, severity, title and summary', () => {
    const path = write('labels.yaml', [
      rule('NoOwner', { labels: { owner: '' } }),
      rule('BadOwner', { labels: { owner: 'platform team' } }),
      rule('BadSeverity', { labels: { severity: 'critical' } }),
      { ...rule('NoTitle'), annotations: { summary: 'S.', runbook_url: 'docs/runbooks/good.md' } },
    ])
    expect(problemsOf(path)).toEqual([
      'NoOwner: no owner label',
      'BadOwner: owner "platform team" is not an issue id such as PLT-01',
      'BadSeverity: severity is "critical" (page or ticket)',
      'NoTitle: no title annotation',
    ])
  })

  test('a rule turned off names the issue that turns it on, and may name a runbook that does not exist yet', () => {
    const path = write('off.yaml', [
      rule('Waits', { labels: { enabled: 'false', waits_for: 'PLT-12' }, annotations: { runbook_url: 'docs/runbooks/email-outbox.md' } }),
      rule('NoWaits', { labels: { enabled: 'false' }, annotations: { runbook_url: 'docs/runbooks/email-outbox.md' } }),
      rule('Weird', { labels: { enabled: 'yes' } }),
    ])
    expect(problemsOf(path)).toEqual([
      'NoWaits: turned off without waits_for naming the issue that turns it on',
      'Weird: enabled is "yes" (only "false" is a value; leave it out for a rule that is on)',
    ])
  })

  test('an alert another system raises (delivered_by) is turned off; waits_for is then optional, and must be an issue id', () => {
    const path = write('elsewhere.yaml', [
      rule('Tracker', { labels: { enabled: 'false', delivered_by: 'sentry' }, annotations: { runbook_url: 'docs/runbooks/not-yet.md' } }),
      rule('CloudWaits', { labels: { enabled: 'false', delivered_by: 'cloudwatch', waits_for: 'OPS-02' } }),
      rule('Loaded', { labels: { delivered_by: 'sentry' } }),
      rule('Pager', { labels: { enabled: 'false', delivered_by: 'pagerduty' } }),
      rule('BadWaits', { labels: { enabled: 'false', waits_for: 'soon' } }),
    ])
    expect(problemsOf(path)).toEqual([
      'Loaded: delivered_by another system but not turned off (the ruler would load it)',
      'Pager: delivered_by is "pagerduty" (sentry or cloudwatch)',
      'BadWaits: waits_for "soon" is not an issue id such as PLT-01',
    ])
  })

  test('a name used twice, across files', () => {
    const a = write('dup-a.yaml', [rule('Twice')])
    const b = write('dup-b.yaml', [rule('Twice')])
    expect(checkAlerts([a, b], root).map((p) => `${p.file} ${p.alert}: ${p.problem}`)).toEqual(['dup-b.yaml Twice: alert name also used in dup-a.yaml'])
  })

  test('a range of a __name__ regex, in an alerting or a recording rule (it fails once two of the metrics share labels)', () => {
    const path = join(root, 'alerts', 'names.yaml')
    writeFileSync(
      path,
      JSON.stringify({
        groups: [
          {
            name: 'names',
            rules: [
              { record: 'x:sent:rate5m', expr: 'sum(rate({__name__=~"otelcol_exporter_sent_.*"}[5m]))' },
              { ...rule('ByName'), expr: 'sum by (__name__) (increase({ job="c", __name__ =~ "a_(b|c)_total" } [1h])) > 0' },
              { ...rule('Last'), expr: 'last_over_time({__name__=~"a_.*"}[5m]) > 0' },
              { ...rule('OneByOne'), expr: '(sum(rate(a_total[5m])) or vector(0)) + (sum(rate(b_total[5m])) or vector(0)) > 0' },
              { ...rule('Instant'), expr: 'count({__name__=~"a_.*"}) > 0' },
            ],
          },
        ],
      }),
    )
    const why = "which fails once two of its metrics have the same labels: take each metric's range on its own"
    expect(problemsOf(path)).toEqual([
      `x:sent:rate5m: takes a range of {__name__=~"otelcol_exporter_sent_.*"}, ${why}`,
      `ByName: takes a range of { job="c", __name__ =~ "a_(b|c)_total" }, ${why}`,
    ])
  })

  test('a file that is not YAML, an empty file, a group without rules, a rule that is neither kind', () => {
    const bad = join(root, 'alerts', 'bad.yaml')
    writeFileSync(bad, 'groups: [\n  - name: x\n    rules: : :\n')
    const empty = join(root, 'alerts', 'empty.yaml')
    writeFileSync(empty, '')
    const odd = join(root, 'alerts', 'odd.yaml')
    writeFileSync(odd, JSON.stringify({ groups: [{ name: 'g1' }, { name: 'g2', rules: [{ expr: 'up' }] }] }))
    const problems = checkAlerts([bad, empty, odd], root).map((p) => `${p.file}: ${p.problem}`)
    expect(problems[0]).toStartWith('bad.yaml: not YAML')
    expect(problems.slice(1)).toEqual(['empty.yaml: no rule groups', 'odd.yaml: group g1 has no rules', 'odd.yaml: a rule of group g2 is neither a recording nor an alerting rule'])
  })

  test('an owner is an issue id: two digits in the first plan, as many as it needs in the later ones', () => {
    for (const id of ['PLT-01', 'OPS-16', 'SRC-5', 'SRC-19', 'DRD-1']) expect([id, ISSUE_ID.test(id)]).toEqual([id, true])
    for (const id of ['PLT-1', 'OPS-160', 'SRC-05', 'SRC-0', 'SRC-190', 'SRC', 'src-5', 'SRC-5.2', 'someone']) expect([id, ISSUE_ID.test(id)]).toEqual([id, false])
  })

  test('runbookProblems and headingAnchor', () => {
    expect(runbookProblems(RUNBOOK)).toEqual([])
    expect(headingAnchor('First 5 minutes')).toBe('first-5-minutes')
    expect(headingAnchor('Disk full (90%)')).toBe('disk-full-90')
  })
})

const imageOf = () => (Bun.YAML.parse(readFileSync(join(ROOT, 'infra', 'compose.yaml'), 'utf8')) as { services: { otel: { image: string } } }).services.otel.image
const promtool = spawnSync('docker', ['image', 'inspect', imageOf()], { encoding: 'utf8' }).status === 0
if (!promtool) console.log(`[runbook-links] Docker or ${imageOf()} is not here: skipping promtool check rules and test rules`)

describe.if(promtool)('promtool (from the otel profile image)', () => {
  const run = (args: string[]) =>
    spawnSync('docker', ['run', '--rm', '-v', `${join(ROOT, 'infra', 'observability', 'alerts')}:/alerts:ro`, '-w', '/alerts/tests', '--entrypoint', '/otel-lgtm/prometheus/promtool', imageOf(), ...args], { encoding: 'utf8', timeout: 120_000 })

  test('check rules: every file is valid', () => {
    // the PromQL files only: the log rules (alerts/logs/) are LogQL, which the alert drill checks against Loki
    const r = run(['check', 'rules', ...promRuleFiles(ROOT).map((f) => `/alerts/${f.split('/').pop()}`)])
    expect([r.status, r.stdout.includes('SUCCESS'), r.stderr.trim()]).toEqual([0, true, ''])
  }, 130_000)

  test('test rules: the alerts fire, and stay quiet, as their unit tests say', () => {
    const tests = readdirSync(join(ROOT, 'infra', 'observability', 'alerts', 'tests')).filter((f) => f.endsWith('.yaml'))
    expect(tests.length).toBeGreaterThan(0)
    const r = run(['test', 'rules', ...tests])
    expect([r.status, `${r.stdout}${r.stderr}`.includes('FAILED')]).toEqual([0, false])
  }, 130_000)
})
