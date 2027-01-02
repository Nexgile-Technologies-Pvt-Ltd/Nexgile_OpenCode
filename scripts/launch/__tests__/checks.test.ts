/**
 * OPS-10: every check of the launch gate against recorded answers (world.ts). In the passing world every row passes for
 * both products; each break changes one fact the way it goes wrong in practice and must turn exactly the rows that read
 * it, with a detail naming what is wrong. Without a source, every row that reads it is "unknown", never "pass".
 */
import { afterAll, describe, expect, test } from 'bun:test'
import { CHECKS, STACK_JOB } from '../gate'
import type { RunReport } from '../check'
import type { Outcome, Product } from '../types'
import { dayAgo, METRICS_URL, offlineFetch, outcomes, passingWorld, REPO, removeRepos, runWorld, SOURCES_ENV, STATUS_URL, writeRepo, type World } from './world'
import { runGate } from '../check'

afterAll(removeRepos)

const PRODUCTS: Product[] = ['cloud', 'specs']

function edit(world: World, path: string, change: (text: string) => string): void {
  const before = world.files[path]
  if (before === undefined) throw new Error(`the world has no ${path}`)
  const after = change(before)
  if (after === before) throw new Error(`the edit of ${path} changed nothing`)
  world.files[path] = after
}

function issueOf(world: World, id: string) {
  const found = world.issues.find((i) => i.title.startsWith(`[${id}]`))
  if (!found) throw new Error(`the world has no ${id}`)
  return found
}

function mainPushes(world: World) {
  return world.runs.filter((r) => r.workflow === 'cloud-ci.yml' && r.event === 'push' && r.head_branch === 'main' && r.conclusion !== 'cancelled').sort((a, b) => (a.created_at < b.created_at ? 1 : -1))
}

function nightly(world: World, workflow: string, night: number) {
  const found = world.runs.find((r) => r.workflow === workflow && r.created_at.startsWith(dayAgo(night)))
  if (!found) throw new Error(`no ${workflow} run ${night} nights ago`)
  return found
}

function signoff(world: World, product: Product, label: string, change: (line: string) => string): void {
  edit(world, `docs/launch/${product}.md`, (text) => text.split('\n').map((l) => (l.includes(` ${label} (checked by`) ? change(l) : l)).join('\n'))
}

function productionDeployment(world: World) {
  return world.deployments.find((d) => d.id === 77)! as { payload: { manifest: { images: Record<string, string>; web: Record<string, { publicEnv: Record<string, string> }> }; storageCheck: { ok: boolean; detail?: string } } }
}

interface Break {
  row: string
  what: string
  mutate(world: World): void
  /** The broken row's outcome (default fail) */
  outcome?: Outcome
  /** The detail of the broken row */
  detail: RegExp
  /** Other rows the same fact turns, per product */
  also?: Partial<Record<Product, string[]>>
  /** The products in which the row breaks, when not every product it belongs to (a Cloud-only issue, a Cloud SLO) */
  only?: Product[]
}

const BREAKS: Break[] = [
  {
    row: 'G01', what: 'an open P0 Cloud issue of the plan', detail: /1 open P0 cloud issues of the plan \(other than OPS-10\): PLT-20 \(#430\)/,
    mutate: (w) => w.issues.push({ number: 430, title: '[PLT-20] Something', state: 'open', labels: [{ name: 'platform-plan' }, { name: 'priority: P0' }, { name: 'product: cloud' }] }),
  },
  {
    row: 'G01', what: 'an open P0 Cloud follow-up issue without a plan id', detail: /#413/,
    mutate: (w) => (issueOf(w, 'OPS-10') && (w.issues.find((i) => i.number === 413)!.labels = [{ name: 'platform-plan' }, { name: 'priority: P0' }, { name: 'product: cloud' }])),
  },
  {
    row: 'G02', what: 'the fifth newest Cloud CI run on main failed', detail: /cloud-ci\.yml on main: run 508 failure/,
    mutate: (w) => (mainPushes(w)[4]!.conclusion = 'failure'),
  },
  {
    row: 'G02', what: 'a run on main without the WEB-11 end-to-end job', detail: /run 505 has no WEB-11 end-to-end job/,
    mutate: (w) => {
      const run = mainPushes(w)[7]!
      run.jobs = run.jobs.filter((j) => !/Web end-to-end/.test(j.name))
    },
  },
  {
    row: 'G02', what: 'a run on main whose end-to-end job after the hundredth failed', detail: /run 505: WEB-11 end-to-end .*failure/,
    mutate: (w) => {
      const passed = Array.from({ length: 100 }, (_, i) => ({ name: `web-e2e / Web end-to-end, stack (chromium ${i + 1}/101)`, conclusion: 'success' }))
      mainPushes(w)[7]!.jobs = [{ name: 'stack', conclusion: 'success' }, ...passed, { name: 'web-e2e / Web end-to-end, stack (chromium 101/101)', conclusion: 'failure' }]
    },
  },
  {
    row: 'G03', what: 'no drift run three nights ago', detail: new RegExp(`the drift check did not pass on ${dayAgo(3)}`),
    mutate: (w) => (w.runs = w.runs.filter((r) => !(r.workflow === 'cloud-drift.yml' && r.created_at.startsWith(dayAgo(3))))),
  },
  {
    row: 'G03', what: "a drift run whose production job failed", detail: new RegExp(dayAgo(6)),
    mutate: (w) => (nightly(w, 'cloud-drift.yml', 6).jobs[1]!.conclusion = 'failure'),
  },
  {
    row: 'G04', what: 'the production rollback drill took 15 minutes', detail: /the last production rollback took 15\.0 min \(at most 10\)/,
    mutate: (w) => {
      const drill = w.runs.find((r) => r.workflow === 'cloud-rollback.yml' && r.run_number === 12)!
      drill.updated_at = new Date(Date.parse(drill.run_started_at!) + 15 * 60_000).toISOString()
    },
  },
  {
    row: 'G04', what: 'production needs no reviewer and main has no review rule', detail: /production has no required reviewers/,
    mutate: (w) => (w.environment.body = { name: 'production', protection_rules: [] }),
  },
  {
    row: 'G05', what: 'an image deployed by tag', detail: /platform-api is not deployed by digest: ghcr\.io\/acme\/platform-api:latest/,
    mutate: (w) => (productionDeployment(w).payload.manifest.images['platform-api'] = 'ghcr.io/acme/platform-api:latest'),
  },
  {
    row: 'G05', what: "an image whose signature does not verify", detail: /cloud-runner: cosign verify failed/,
    mutate: (w) => w.cosign.bad.push(productionDeployment(w).payload.manifest.images['cloud-runner']!),
  },
  {
    row: 'G05', what: 'cosign is not installed', outcome: 'unknown', detail: /cosign is not installed here/,
    mutate: (w) => (w.cosign.available = false),
  },
  {
    row: 'G05', what: "the deployed build's image scan failed", detail: /the image jobs .* failure for 020202020/,
    mutate: (w) => (mainPushes(w)[1]!.jobs.find((j) => j.name === 'images (cloud-runner)')!.conclusion = 'failure'),
  },
  {
    row: 'G06', what: 'security.txt expired', detail: /Expires is 2027-01-01/,
    mutate: (w) => (w.web['https://app.example.test/.well-known/security.txt']!.body = 'Contact: mailto:security@example.test\nExpires: 2027-01-01T00:00:00.000Z\n'),
  },
  {
    row: 'G06', what: 'the secrets scan is not required on main', detail: /not required on main: secrets/,
    mutate: (w) => (w.rules.body = [{ type: 'required_status_checks', parameters: { required_status_checks: [{ context: 'workflows' }] } }]),
  },
  {
    row: 'G06', what: "SECURITY.md's scope leaves out Specs", detail: /does not name the hosted products/,
    mutate: (w) => edit(w, 'SECURITY.md', (t) => t.replace('- Nexgile Specs\n', '')),
  },
  {
    row: 'G07', what: 'an owner of a launch-blocking threat reopened', detail: /the owners of 2 launch-blocking threats: PLT-02 \(#401\) still open/,
    mutate: (w) => (issueOf(w, 'PLT-02').state = 'open'),
    also: { cloud: ['G01'] },
  },
  {
    row: 'G08', what: 'a high finding still open after the retest', detail: /0 critical and 1 high findings open/,
    also: { specs: ['S05'] },
    mutate: (w) => edit(w, 'docs/security/pentest.md', (t) => t.replace('| Open after the retest | 0 | 0 |', '| Open after the retest | 0 | 1 |')),
  },
  {
    row: 'G08', what: 'a retest letter older than 90 days before the beta', detail: /the retest letter is dated .*, 100 days ago/,
    mutate: (w) => edit(w, 'docs/security/pentest.md', (t) => t.replace(`- Retest letter date: ${dayAgo(10)}`, `- Retest letter date: ${dayAgo(100)}`)),
  },
  {
    row: 'G08', what: 'after the beta began, the next full test is overdue', detail: /the next full test was due on 2027-01-01/,
    also: { specs: ['S05'] },
    mutate: (w) => {
      edit(w, 'docs/security/pentest.md', (t) => t.replace('- Next full test due: 2027-12-01', '- Next full test due: 2027-01-01'))
      for (const p of PRODUCTS) edit(w, `docs/launch/${p}.md`, (t) => t.replace('Current stage: internal', 'Current stage: closed-beta (since 2026-12-01)'))
    },
  },
  {
    row: 'G09', what: 'the staging isolation job failed five nights ago', detail: new RegExp(`the staging isolation suites did not pass on ${dayAgo(5)}`),
    mutate: (w) => (nightly(w, 'isolation-nightly.yml', 5).jobs[0]!.conclusion = 'failure'),
  },
  {
    row: 'G10', what: 'no runner cap', detail: /PLATFORM_MAX_RUNNING_RUNNERS is not set/,
    mutate: (w) => (w.status.maxRunningRunners = null),
  },
  {
    row: 'G10', what: 'the abuse detector stopped', detail: /the abuse detector last ran 45 min ago \(at most 15\)/,
    mutate: (w) => (w.status.abuseDetectorLastRunAt = new Date(Date.parse('2027-01-15T12:00:00Z') - 45 * 60_000).toISOString()),
  },
  {
    row: 'G10', what: 'the suspension drill is older than 30 days', outcome: 'missing', detail: /Suspension drill on staging" missing: dated .*, 40 days ago \(at most 30\)/,
    mutate: (w) => PRODUCTS.forEach((p) => signoff(w, p, 'Suspension drill on staging', (l) => l.replace(dayAgo(5), dayAgo(40)))),
  },
  {
    row: 'G11', what: 'API availability under the beta target', detail: /API availability 99\.00% \(target ≥ 99\.50%\)/,
    mutate: (w) => (w.metrics.apiAvailability = 0.99),
    also: { cloud: ['GA01'] },
  },
  {
    row: 'G11', what: 'no runner wake data', outcome: 'unknown', detail: /Runner wake p95: no data over 14 days \(PLT-07\)/,
    mutate: (w) => (w.metrics.runnerWake = null),
    also: { cloud: ['GA01'] },
  },
  {
    row: 'G12', what: "a paging rule's runbook is missing", detail: /ApiAvailability: docs\/runbooks\/api\.md does not exist/,
    mutate: (w) => delete w.files['docs/runbooks/api.md'],
  },
  {
    row: 'G12', what: 'no game day in 90 days', detail: /the last game day was on .*, 120 days ago/,
    mutate: (w) => edit(w, 'docs/runbooks/game-days.md', (t) => t.replace(dayAgo(56), dayAgo(120))),
  },
  {
    row: 'G13', what: 'the status page leaves out the MCP endpoint', detail: /the status page does not list MCP endpoint/,
    mutate: (w) => (w.web['https://status.example.test']!.body = w.web['https://status.example.test']!.body.replace('<li>MCP endpoint: Operational</li>', '')),
  },
  {
    row: 'G13', what: 'the deployed web build links no status page', detail: /the production web build has no NEXGILE_WEB_PUBLIC_STATUS_URL/,
    mutate: (w) => (productionDeployment(w).payload.manifest.web = { production: { publicEnv: { NEXGILE_WEB_PUBLIC_STATUS_URL: '' } } }),
  },
  {
    row: 'G14', what: 'the volume restore drill is 40 days old', detail: /the last volume restore drill was on .*, 40 days ago \(at most 30, OPS-06\)/,
    mutate: (w) => edit(w, 'docs/runbooks/dr-drill-log.md', (t) => t.replace(`| ${dayAgo(9)} | Volume restore`, `| ${dayAgo(40)} | Volume restore`)),
  },
  {
    row: 'G14', what: 'the last production database drill missed its target', detail: /did not meet its target: missed \(RTO 3 h\)/,
    mutate: (w) => edit(w, 'docs/runbooks/dr-drill-log.md', (t) => t.replace('| 38 min | met |', '| 3 h | missed (RTO 3 h) |')),
  },
  {
    row: 'G14', what: 'the last dump is 30 hours old', detail: /last dump 30\.0 h ago \(at most 26\)/,
    mutate: (w) => (w.metrics.dumpAge = 30 * 3600),
  },
  {
    row: 'G15', what: 'the breach runbook still waits on counsel', detail: /the notification deadlines are not yet confirmed by counsel/,
    mutate: (w) => edit(w, 'docs/runbooks/data-breach.md', (t) => `${t}\nThe notification deadlines not yet confirmed by counsel.\n`),
  },
  {
    row: 'G15', what: "a stack job failed on main's newest run", detail: /Cloud CI's stack jobs .* failure on main \(run 512\)/,
    mutate: (w) => (mainPushes(w)[0]!.jobs.find((j) => j.name === 'stack (2/4)')!.conclusion = 'failure'),
    also: { cloud: ['G02'], specs: ['G02'] },
  },
  {
    row: 'G16', what: 'the privacy policy is still a draft', detail: /still drafts .*: privacy/,
    mutate: (w) => edit(w, 'apps/web/src/legal/privacy.md', (t) => t.replace('draft: false', 'draft: true')),
  },
  {
    row: 'G16', what: 'the service asks for an older terms version', detail: /legal versions differ: terms 2020-01-01/,
    mutate: (w) => (w.status.legalVersions = { ...w.status.legalVersions, terms: '2020-01-01' }),
  },
  {
    row: 'G16', what: 'NOTICE.txt is missing', detail: /\/NOTICE\.txt 404/,
    mutate: (w) => delete w.web['https://app.example.test/NOTICE.txt'],
  },
  {
    row: 'G17', what: 'L4 failed at launch scale', detail: /L4 failed \(p95 1\.4 s\)/,
    mutate: (w) => edit(w, 'docs/cloud/capacity-and-cost.md', (t) => t.replace(/(\| L4 Gateway \| [\d-]+ \| 30 min \| )passed/, '$1failed (p95 1.4 s)')),
  },
  {
    row: 'G17', what: 'budget alerts not signed off', outcome: 'missing', detail: /"G17 Budget alerts active" missing: no line/,
    mutate: (w) => PRODUCTS.forEach((p) => edit(w, `docs/launch/${p}.md`, (t) => t.split('\n').filter((l) => !l.includes('G17 Budget alerts active')).join('\n'))),
  },
  {
    row: 'G18', what: 'a kill switch missing in the environment', detail: /kill switches missing: /,
    mutate: (w) => (w.status.flags = w.status.flags.filter((f, i) => !(f.killSwitch && i === w.status.flags.findIndex((g) => g.killSwitch)))),
  },
  {
    row: 'G19', what: 'the support mailbox test not ticked', outcome: 'missing', detail: /Beta support mailbox answered a test message" missing: not ticked/,
    mutate: (w) => PRODUCTS.forEach((p) => signoff(w, p, 'Beta support mailbox answered a test message', (l) => l.replace('- [x]', '- [ ]'))),
  },
  {
    row: 'G20', what: "D9's ADR still Proposed", detail: /not accepted: D9 Proposed/,
    mutate: (w) => edit(w, 'docs/adr/0009-decision-d9.md', (t) => t.replace('Status: Accepted', 'Status: Proposed')),
  },
  {
    row: 'G21', what: "the deployment's storage check failed", detail: /storage\.ts check failed: bucket versioning is off/,
    mutate: (w) => (productionDeployment(w).payload.storageCheck = { ok: false, detail: 'bucket versioning is off' }),
  },
  {
    row: 'G21', what: 'no object restore drill', detail: /logs no object restore drill/,
    mutate: (w) => edit(w, 'docs/runbooks/dr-drill-log.md', (t) => t.split('\n').filter((l) => !l.includes('Object restore')).join('\n')),
  },
  {
    row: 'G22', what: 'email goes to the log', detail: /email provider is "log"/,
    mutate: (w) => (w.status.emailProvider = 'log'),
  },
  {
    row: 'G22', what: 'no alert on email failures', detail: /no alert rule for Email failures \(OPS-04\)/,
    mutate: (w) => edit(w, 'infra/observability/alerts/email.yaml', (t) => t.replaceAll('emails_sent_total', 'emails_total')),
  },
  {
    row: 'S01', what: 'an open P0 Specs issue', detail: /SPC-02 \(#411\)/,
    mutate: (w) => (issueOf(w, 'SPC-02').state = 'open'),
  },
  {
    row: 'S02', what: 'edit propagation over 500 ms', detail: /Specs edit propagation p95 800 ms \(target ≤ 500 ms\)/,
    mutate: (w) => (w.metrics.specsPropagation = 0.8),
    also: { specs: ['GA01'] },
  },
  {
    row: 'S03', what: 'the staging Specs job failed five nights ago', detail: new RegExp(`the staging Specs suite did not pass on ${dayAgo(5)}`),
    mutate: (w) => (nightly(w, 'isolation-nightly.yml', 5).jobs[1]!.conclusion = 'failure'),
  },
  {
    row: 'S04', what: 'L7 never ran at launch scale', detail: /L7 not run/,
    mutate: (w) => edit(w, 'docs/cloud/capacity-and-cost.md', (t) => t.split('\n').filter((l) => !l.startsWith('| L7 ')).join('\n')),
  },
  {
    row: 'S05', what: 'no Specs retest letter', detail: /Specs retest letter date: not set/,
    mutate: (w) => edit(w, 'docs/security/pentest.md', (t) => t.replace(/- Specs retest letter date: .*/, '- Specs retest letter date: not set')),
  },
  {
    row: 'S06', what: 'OPS-09 reopened', detail: /OPS-09 \(#405\) still open/,
    mutate: (w) => (issueOf(w, 'OPS-09').state = 'open'),
    also: { cloud: ['GA03', 'GA04'], specs: ['GA03', 'GA04'] },
  },
  {
    row: 'P01', what: 'PLT-16 reopened', detail: /metering and billing: PLT-16 \(#407\) still open/,
    mutate: (w) => (issueOf(w, 'PLT-16').state = 'open'),
    also: { cloud: ['GA04'] },
  },
  {
    row: 'P02', what: "counsel's sign-off of the paid terms missing", outcome: 'missing', detail: /no line in docs\/launch\//,
    mutate: (w) => PRODUCTS.forEach((p) => edit(w, `docs/launch/${p}.md`, (t) => t.split('\n').filter((l) => !l.includes('- [x] P02 ')).join('\n'))),
  },
  {
    row: 'P03', what: 'the invoicing sign-off has no link', outcome: 'missing', detail: /no link to the record/,
    mutate: (w) => PRODUCTS.forEach((p) => signoff(w, p, 'Aryan confirmed invoicing and tax handling', (l) => l.replace(/, https:\/\/[^)]+\)/, ')'))),
  },
  {
    row: 'P04', what: 'WEB-18 reopened', detail: /WEB-18 \(#408\) still open/,
    mutate: (w) => (issueOf(w, 'WEB-18').state = 'open'),
    also: { cloud: ['GA04'] },
  },
  {
    row: 'GA01', what: 'runner create p95 over the GA target (within the beta one)', detail: /Runner create p95 70\.0 s \(target ≤ 60\.0 s\)/, only: ['cloud'],
    mutate: (w) => (w.metrics.runnerCreate = 70),
  },
  {
    row: 'GA02', what: 'the GA scenario failed', detail: /GA failed at 900 organisations/,
    mutate: (w) => edit(w, 'docs/cloud/capacity-and-cost.md', (t) => t.replace(/(\| GA full scale \| [\d-]+ \| 2 h \| )passed/, '$1failed at 900 organisations')),
  },
  {
    row: 'GA03', what: 'the support sign-off is 45 days old', outcome: 'missing', detail: /dated .*, 45 days ago \(at most 30\)/,
    mutate: (w) => PRODUCTS.forEach((p) => signoff(w, p, 'Support met its GA response targets for 90 percent of tickets over 30 days', (l) => l.replace(dayAgo(5), dayAgo(45)))),
  },
  {
    row: 'GA04', what: 'an open P1 Cloud issue not deferred', detail: /1 open P1 cloud issues not deferred: WEB-31 \(#431\)/, only: ['cloud'],
    mutate: (w) => w.issues.push({ number: 431, title: '[WEB-31] Something', state: 'open', labels: [{ name: 'platform-plan' }, { name: 'priority: P1' }, { name: 'product: cloud' }] }),
  },
  {
    row: 'GA05', what: 'the region game day is 100 days old', detail: /the last region game day was on .*, 100 days ago/,
    mutate: (w) => edit(w, 'docs/runbooks/dr-drill-log.md', (t) => t.replace(`| ${dayAgo(66)} | Region game day`, `| ${dayAgo(100)} | Region game day`)),
  },
  {
    row: 'GA06', what: 'the rota sign-off has a date in the future', outcome: 'missing', detail: /in the future/,
    mutate: (w) => PRODUCTS.forEach((p) => signoff(w, p, 'On-call rota has at least 3 people', (l) => l.replace(dayAgo(5), '2027-02-01'))),
  },
  {
    row: 'GA07', what: 'the terms still have a beta section', detail: /terms\.md still has "Beta terms"/,
    mutate: (w) => edit(w, 'apps/web/src/legal/terms.md', (t) => `${t}\n## Beta terms\n\nThe service is a beta.\n`),
  },
]

const baseline: Record<Product, RunReport> = {} as Record<Product, RunReport>

describe('the passing world', () => {
  for (const product of PRODUCTS) {
    test(`every ${product} row passes at the paid stage, with evidence`, async () => {
      const { report } = await runWorld(passingWorld(), { product, stage: 'paid' })
      baseline[product] = report
      const notPassing = report.rows.filter((r) => r.outcome !== 'pass').map((r) => `${r.id} ${r.outcome}: ${r.detail}`)
      expect(notPassing).toEqual([])
      expect(report.rows.map((r) => r.id)).toEqual(CHECKS.filter((c) => c.products.includes(product)).map((c) => c.id))
      expect(report.summary).toMatchObject({ required: report.rows.length, pass: report.rows.length })
      expect(report.open).toBe(true)
      for (const row of report.rows) expect(row.detail.length).toBeGreaterThan(0)
    })
  }

  test('at the closed beta the GA and paid rows run but are not required', async () => {
    const { report } = await runWorld(passingWorld(), { product: 'cloud', stage: 'closed-beta' })
    expect(report.rows.filter((r) => r.required).map((r) => r.id)).toEqual(CHECKS.filter((c) => /^G\d/.test(c.id)).map((c) => c.id))
    expect(report.summary.required).toBe(22)
    expect(report.open).toBe(true)
    const specs = await runWorld(passingWorld(), { product: 'specs', stage: 'closed-beta' })
    expect(specs.report.rows.filter((r) => r.required).map((r) => r.id)).toEqual([...CHECKS.filter((c) => /^G(0[2-9]|1\d|2[0-2])$/.test(c.id)).map((c) => c.id), 'S01', 'S02', 'S03', 'S04', 'S05', 'S06'])
  })

  test('a failing row that is not required at the stage leaves the gate open', async () => {
    const world = passingWorld()
    issueOf(world, 'PLT-16').state = 'open'
    const { report } = await runWorld(world, { product: 'cloud', stage: 'open-beta' })
    expect(outcomes(report).P01).toBe('fail')
    expect(report.rows.find((r) => r.id === 'P01')!.required).toBe(false)
    expect(report.open).toBe(true)
  })
})

describe('one broken fact turns only the rows that read it', () => {
  for (const b of BREAKS) {
    test(`${b.row}: ${b.what}`, async () => {
      for (const product of PRODUCTS) {
        const world = passingWorld()
        b.mutate(world)
        const { report } = await runWorld(world, { product, stage: 'paid' })
        const changed = report.rows.filter((r) => r.outcome !== 'pass').map((r) => r.id).sort()
        const inProduct = CHECKS.some((c) => c.id === b.row && c.products.includes(product)) && (!b.only || b.only.includes(product))
        const expected = [...(inProduct ? [b.row] : []), ...(b.also?.[product] ?? [])].sort()
        expect({ product, changed }).toEqual({ product, changed: expected })
        if (inProduct) {
          const row = report.rows.find((r) => r.id === b.row)!
          expect({ product, outcome: row.outcome }).toEqual({ product, outcome: b.outcome ?? 'fail' })
          expect(row.detail).toMatch(b.detail)
        }
        expect(report.open).toBe(expected.length === 0)
      }
    })
  }

  test('every check has at least one break', () => {
    const broken = new Set(BREAKS.map((b) => b.row))
    expect(CHECKS.map((c) => c.id).filter((id) => !broken.has(id))).toEqual([])
  })
})

describe('without a source nothing passes on its account', () => {
  // The rows whose automatic part reads GitHub, the metrics, the launch status or the web app
  const NETWORK = ['G01', 'G02', 'G03', 'G04', 'G05', 'G06', 'G07', 'G09', 'G10', 'G11', 'G13', 'G14', 'G15', 'G16', 'G18', 'G21', 'G22', 'S01', 'S02', 'S03', 'S06', 'P01', 'P04', 'GA01', 'GA03', 'GA04']

  test('with no token, key, status or web address, every row that reads them is unknown and says which source is missing', async () => {
    for (const product of PRODUCTS) {
      const world = passingWorld()
      const root = writeRepo(world.files)
      const report = await runGate({ args: { product, stage: 'paid', env: 'staging', repo: REPO, writeDocs: false }, env: {}, repoRoot: root, now: new Date('2027-01-15T12:00:00Z'), fetch: offlineFetch })
      const unknownRows = report.rows.filter((r) => r.outcome === 'unknown').map((r) => r.id)
      expect(unknownRows).toEqual(NETWORK.filter((id) => report.rows.some((r) => r.id === id)))
      for (const row of report.rows.filter((r) => r.outcome === 'unknown')) {
        expect(row.detail).toMatch(/GITHUB_TOKEN|NEXGILE_LAUNCH_METRICS_URL|launch status: no launch status|--web-url|cannot be reached/)
      }
      expect(report.open).toBe(false)
      expect(report.sources).toMatchObject({ github: expect.stringContaining('GITHUB_TOKEN'), metrics: expect.stringContaining('NEXGILE_LAUNCH_METRICS_URL'), web: expect.stringContaining('--web-url') })
    }
  })

  test('with every host unreachable (credentials set), the same rows are unknown, never pass', async () => {
    const world = passingWorld()
    const root = writeRepo(world.files)
    const report = await runGate({ args: { product: 'cloud', stage: 'paid', env: 'production', repo: REPO, webUrl: 'https://app.example.test', writeDocs: false }, env: SOURCES_ENV, repoRoot: root, now: new Date('2027-01-15T12:00:00Z'), fetch: offlineFetch })
    const byId = outcomes(report)
    for (const id of NETWORK.filter((i) => i in byId)) expect({ id, outcome: byId[id] }).toEqual({ id, outcome: 'unknown' })
    expect(report.sources.status).toMatch(new RegExp(`${STATUS_URL.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')} cannot be reached`))
    expect(report.rows.find((r) => r.id === 'G11')!.detail).toMatch(/Unable to connect/)
    expect(report.requests.some((r) => r.url.startsWith(METRICS_URL))).toBe(true)
  })

  test('an empty repository and no source: every automatic row unknown, the manual ones missing, 0 passing', async () => {
    const root = writeRepo({})
    const report = await runGate({ args: { product: 'specs', stage: 'paid', env: 'staging', repo: REPO, writeDocs: false }, env: {}, repoRoot: root, now: new Date('2027-01-15T12:00:00Z'), fetch: offlineFetch })
    for (const row of report.rows) {
      const check = CHECKS.find((c) => c.id === row.id)!
      expect({ id: row.id, outcome: row.outcome }).toEqual({ id: row.id, outcome: check.run ? 'unknown' : 'missing' })
    }
    expect(report.summary.pass).toBe(0)
    expect(report.open).toBe(false)
  })

  test("on this repository's own files with no source, no row that reads a source passes", async () => {
    const report = await runGate({ args: { product: 'specs', stage: 'paid', env: 'staging', writeDocs: false }, env: {}, now: new Date('2027-01-15T12:00:00Z'), fetch: offlineFetch })
    const byId = outcomes(report)
    for (const id of NETWORK) expect({ id, outcome: byId[id] }).not.toEqual({ id, outcome: 'pass' })
    expect(report.open).toBe(false)
  })

  test('a status answer of the wrong shape is not a status', async () => {
    const world = passingWorld()
    delete (world.status as unknown as Record<string, unknown>).emailProvider
    const { report } = await runWorld(world, { product: 'cloud', stage: 'paid' })
    expect(report.sources.status).toMatch(/missing emailProvider/)
    expect(outcomes(report).G22).toBe('unknown')
    expect(outcomes(report).G10).toBe('unknown')
  })

  test("the status is read with the route's schema: a field it does not have or a negative count is not a status", async () => {
    const extra = passingWorld()
    ;(extra.status as unknown as Record<string, unknown>).ownerEmails = ['someone@example.test']
    expect((await runWorld(extra, { product: 'cloud', stage: 'paid' })).report.sources.status).toMatch(/Unrecognized key: "ownerEmails"/)
    const negative = passingWorld()
    negative.status.externalOrgs = -1
    const { report } = await runWorld(negative, { product: 'cloud', stage: 'paid' })
    expect(report.sources.status).toMatch(/externalOrgs: Too small/)
    expect(outcomes(report).G18).toBe('unknown')
  })

  test('GitHub answering 401 makes its rows unknown, naming the answer', async () => {
    const { report } = await runWorld(passingWorld(), { product: 'cloud', stage: 'paid', sources: { ...SOURCES_ENV, GITHUB_TOKEN: 'wrong' } })
    expect(report.rows.find((r) => r.id === 'G01')!).toMatchObject({ outcome: 'unknown', detail: "GitHub answered 401 for the plan's issues" })
    expect(report.rows.find((r) => r.id === 'G05')!.outcome).toBe('unknown')
  })

  test('a workflow that is not on main yet is unknown, not a failure', async () => {
    const world = passingWorld()
    world.workflows = world.workflows.filter((w) => !/drift|rollback/.test(w.path))
    const { report } = await runWorld(world, { product: 'cloud', stage: 'paid' })
    expect(report.rows.find((r) => r.id === 'G03')!).toMatchObject({ outcome: 'unknown', detail: 'no workflow for the drift check on main yet' })
    expect(report.rows.find((r) => r.id === 'G04')!).toMatchObject({ outcome: 'unknown', detail: expect.stringContaining('cloud-rollback.yml is not on main yet') })
  })

  test('the local stack has no status page', async () => {
    const { report } = await runWorld(passingWorld(), { product: 'cloud', stage: 'closed-beta', env: 'local' })
    expect(report.rows.find((r) => r.id === 'G13')!).toMatchObject({ outcome: 'unknown', detail: 'the local stack has no status page (staging and production only)' })
  })
})

describe('what the rows read', () => {
  test('beta SLOs over 14 days, GA SLOs over 30, at the time of the run', async () => {
    const { report } = await runWorld(passingWorld(), { product: 'cloud', stage: 'paid' })
    const queries = report.requests.filter((r) => r.source === 'metrics').map((r) => new URL(r.url).searchParams.get('query')!)
    expect(queries.filter((q) => q.includes('[14d]')).length).toBe(8)
    expect(queries.filter((q) => q.includes('[30d]')).length).toBe(8)
    for (const r of report.requests.filter((x) => x.source === 'metrics')) expect(new URL(r.url).searchParams.get('time')).toBe(String(new Date('2027-01-15T12:00:00Z').getTime() / 1000))
  })

  test('the closed beta allows a runner cap of 20 at most, the open beta more', async () => {
    const world = passingWorld()
    world.status.maxRunningRunners = 50
    expect(outcomes((await runWorld(world, { product: 'cloud', stage: 'closed-beta' })).report).G10).toBe('fail')
    expect(outcomes((await runWorld(world, { product: 'cloud', stage: 'open-beta' })).report).G10).toBe('pass')
  })

  test('the beta allow-list must be on in the beta stages only', async () => {
    const world = passingWorld()
    world.status.betaAllowlist = false
    expect(outcomes((await runWorld(world, { product: 'cloud', stage: 'open-beta' })).report).G18).toBe('fail')
    expect(outcomes((await runWorld(world, { product: 'cloud', stage: 'ga' })).report).G18).toBe('pass')
  })

  test('the stack job is found whole and divided, and no other job is taken for it', () => {
    const names = ['stack', 'stack (1/4)', 'stack (4/4)', 'web-e2e / Web end-to-end, stack (chromium 1/4)', 'stack-other']
    expect(names.filter((name) => STACK_JOB.test(name))).toEqual(['stack', 'stack (1/4)', 'stack (4/4)'])
  })

  test('G15 takes no stack jobs for passed of which one reached its time limit, which GitHub calls cancelled', async () => {
    const world = passingWorld()
    for (const run of mainPushes(world)) run.jobs.find((j) => j.name === 'stack (3/4)')!.conclusion = 'cancelled'
    const { report } = await runWorld(world, { product: 'cloud', stage: 'closed-beta' })
    const row = report.rows.find((r) => r.id === 'G15')!
    expect([row.outcome, row.detail]).toEqual(['unknown', expect.stringContaining('no completed cloud-ci.yml run on main has the job')])
  })

  test('G04 also accepts the ruleset fallback of OPS-03 step 6', async () => {
    const world = passingWorld()
    world.environment = { status: 200, body: { name: 'production', protection_rules: [] } }
    world.rules.body = [...(world.rules.body as unknown[]), { type: 'pull_request', parameters: { required_approving_review_count: 2, require_code_owner_review: true } }]
    const row = (await runWorld(world, { product: 'cloud', stage: 'paid' })).report.rows.find((r) => r.id === 'G04')!
    expect(row.outcome).toBe('pass')
    expect(row.detail).toMatch(/two approvals and code-owner review/)
  })

  test('G06 fails when main has neither branch protection nor a ruleset', async () => {
    const world = passingWorld()
    world.protection = { status: 404, body: { message: 'Branch not protected' } }
    world.rules = { status: 404, body: { message: 'Not Found' } }
    const row = (await runWorld(world, { product: 'cloud', stage: 'paid' })).report.rows.find((r) => r.id === 'G06')!
    expect(row).toMatchObject({ outcome: 'fail' })
    expect(row.detail).toMatch(/main has no branch protection or ruleset \(GitHub answered 404/)
  })

  test("G05 and G21 read the latest production deployment, not an older one", async () => {
    const world = passingWorld()
    world.deployments = world.deployments.filter((d) => d.id !== 77)
    const { report } = await runWorld(world, { product: 'cloud', stage: 'paid' })
    expect(report.rows.find((r) => r.id === 'G21')!.detail).toMatch(/storage\.ts check failed: an older deploy/)
  })
})
