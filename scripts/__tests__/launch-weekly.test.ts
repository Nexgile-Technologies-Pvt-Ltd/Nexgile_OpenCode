/**
 * OPS-10 step 10: the weekly Launch check workflow (.github/workflows/launch-check.yml) and its issue script
 * (scripts/launch-weekly.ts). Each product keeps at most one "Launch gate: <Product> rows not passing" issue, opened
 * while a required row of its current stage is not a pass and closed when they all pass; a product at `internal` is not
 * watched; a forced failure opens the issue and the next run closes it; the quarter's reminder opens once.
 */
import { afterAll, describe, expect, test } from 'bun:test'
import * as yaml from 'js-yaml'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { PRODUCTS } from '../launch/types'
import { passingWorld, removeRepos, runWorld } from '../launch/__tests__/world'
import {
  FORCED_ROW, GATE_LABEL, gateIssueBody, gateIssueTitle, main, notPassing, plan, productStage, readReport, REMINDER_LABEL, reminderQuarter, reminderTitle, report,
  type Api, type GateReport, type ReportRow,
} from '../launch-weekly'

const ROOT = resolve(import.meta.dir, '..', '..')
const dirs: string[] = []
afterAll(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true })
  removeRepos()
})

/** A repository root with the two launch files at the given stages, and a folder for the reports. */
function world(stages: { cloud: string; specs: string }) {
  const root = mkdtempSync(join(tmpdir(), 'launch-weekly-'))
  dirs.push(root)
  mkdirSync(join(root, 'docs', 'launch'), { recursive: true })
  for (const product of PRODUCTS) writeFileSync(join(root, 'docs', 'launch', `${product}.md`), `# ${product}\n\nCurrent stage: ${stages[product]}\n`)
  const reports = join(root, 'reports')
  mkdirSync(reports)
  const put = (r: GateReport) => writeFileSync(join(reports, `launch-${r.product}.json`), JSON.stringify(r))
  return { root, reports, put }
}

const row = (id: string, outcome: ReportRow['outcome'], required = true, detail = `detail of ${id}`): ReportRow => ({ id, title: `Title of ${id}`, outcome, detail, issues: ['OPS-10'], required })
const gate = (rows: ReportRow[], product: GateReport['product'] = 'cloud', stage = 'closed-beta'): GateReport => ({ product, stage, at: '2027-02-01T07:17:00Z', rows })

interface FakeIssue { number: number; title: string; state: 'open' | 'closed'; labels: string[]; comments: string[]; body: string; pull_request?: object }

/** An in-memory GitHub with the endpoints the script uses. */
function fakeGitHub(seed: FakeIssue[] = []) {
  const issues: FakeIssue[] = [...seed]
  const labels = new Set<string>()
  const writes: string[] = []
  const api: Api = {
    async get<T>(path: string): Promise<T> {
      const url = new URL(`https://api.test${path}`)
      if (/\/issues$/.test(url.pathname)) {
        const state = url.searchParams.get('state')
        const label = url.searchParams.get('labels')
        return issues.filter((i) => (state === 'all' || i.state === state) && (!label || i.labels.includes(label))) as T
      }
      const labelMatch = url.pathname.match(/\/labels\/(.+)$/)
      if (labelMatch) {
        if (labels.has(decodeURIComponent(labelMatch[1]!))) return { name: labelMatch[1] } as T
        throw new Error('HTTP 404')
      }
      throw new Error(`unexpected GET ${path}`)
    },
    async send<T>(method: 'POST' | 'PATCH', path: string, body: unknown): Promise<T> {
      writes.push(`${method} ${path.replace(/^\/repos\/[^/]+\/[^/]+/, '')}`)
      const b = body as Record<string, unknown>
      if (method === 'POST' && path.endsWith('/labels')) {
        labels.add(b.name as string)
        return {} as T
      }
      if (method === 'POST' && path.endsWith('/issues')) {
        const issue: FakeIssue = { number: 100 + issues.length, title: b.title as string, state: 'open', labels: b.labels as string[], comments: [], body: b.body as string }
        issues.push(issue)
        return issue as T
      }
      const n = Number(path.match(/\/issues\/(\d+)/)?.[1])
      const issue = issues.find((i) => i.number === n)
      if (!issue) throw new Error(`no issue ${n}`)
      if (path.endsWith('/comments')) issue.comments.push(b.body as string)
      else if (method === 'PATCH') {
        if (typeof b.body === 'string') issue.body = b.body
        if (b.state === 'closed') issue.state = 'closed'
      }
      return issue as T
    },
  }
  return { api, issues, labels, writes }
}

const quiet = () => {}
const env = (root: string, reportsDir: string, today = '2027-02-01') => ({ token: 't', repo: 'o/r', today, reportsDir, root, runUrl: 'https://github.test/o/r/actions/runs/9' })

describe('the pieces', () => {
  test('the current stage of each product, from its docs/launch file; internal has nothing to check', async () => {
    for (const product of PRODUCTS) expect(productStage(product)).toEqual({ ok: true, stage: 'internal' })
    const lines: string[] = []
    expect(await main(['stage', '--product', 'cloud'], {}, (l) => lines.push(l))).toBe(0)
    expect(lines).toEqual(['stage=internal', 'check='])
    const w = world({ cloud: 'open-beta', specs: 'beta' })
    expect(productStage('cloud', w.root)).toEqual({ ok: true, stage: 'open-beta' })
    expect(productStage('specs', w.root)).toEqual({ ok: false, problem: 'docs/launch/specs.md: "beta" is not a stage (internal, closed-beta, open-beta, ga, paid)' })
    expect(await main(['stage', '--product', 'desktop'], {}, quiet)).toBe(2)
  })

  test('only required rows that are not a pass count; the plan opens, updates, closes or does nothing', () => {
    const r = gate([row('G01', 'pass'), row('G02', 'fail'), row('G03', 'unknown'), row('G04', 'missing'), row('GA01', 'fail', false)])
    expect(notPassing(r).map((x) => x.id)).toEqual(['G02', 'G03', 'G04'])
    expect(plan([row('G02', 'fail')], undefined)).toBe('open')
    expect(plan([row('G02', 'fail')], 7)).toBe('update')
    expect(plan([], 7)).toBe('close')
    expect(plan([], undefined)).toBe('none')
  })

  test('the body: one table row per failing row, pipes and new lines escaped, the run linked', () => {
    const body = gateIssueBody([row('G10', 'missing', true, 'G10 Suspension drill on staging: no line\nin docs | here')], { product: 'cloud', stage: 'closed-beta', today: '2027-02-01', runUrl: 'https://github.test/run/9', reported: true })
    expect(body).toContain('Nexgile Cloud at its current stage, `closed-beta` (docs/launch/cloud.md), found 1 required row(s) that do not pass on 2027-02-01.')
    expect(body).toContain('Run: https://github.test/run/9 (its `launch-cloud` artefact holds the whole report).')
    expect(gateIssueBody([FORCED_ROW], { product: 'cloud', stage: 'internal', today: '2027-02-01', runUrl: 'https://github.test/run/9' })).toContain('Run: https://github.test/run/9.\n')
    expect(body).toContain('| G10 | sign-off missing | Title of G10 | OPS-10 | G10 Suspension drill on staging: no line in docs \\| here |')
    expect(gateIssueTitle('specs')).toBe('Launch gate: Specs rows not passing')
  })

  test('a report must be the product\'s at the stage checked', () => {
    const w = world({ cloud: 'closed-beta', specs: 'internal' })
    w.put(gate([row('G01', 'pass')], 'cloud', 'open-beta'))
    expect(() => readReport(join(w.reports, 'launch-cloud.json'), 'cloud', 'closed-beta')).toThrow('is not a launch:check report of cloud at closed-beta (it says cloud at open-beta)')
    expect(readReport(join(w.reports, 'launch-specs.json'), 'specs', 'closed-beta')).toBeNull()
  })

  test('the quarter\'s reminder is due in the first 7 days of January, April, July and October', () => {
    expect(reminderQuarter('2027-01-04')).toBe('2027 Q1')
    expect(reminderQuarter('2027-04-07')).toBe('2027 Q2')
    expect(reminderQuarter('2027-07-01')).toBe('2027 Q3')
    expect(reminderQuarter('2027-10-05')).toBe('2027 Q4')
    for (const day of ['2027-01-08', '2027-02-01', '2027-03-01', '2027-12-06']) expect(reminderQuarter(day)).toBeNull()
  })
})

describe('report against a fake GitHub', () => {
  test('a failing row opens one labelled issue; later runs rewrite it; when all pass it is closed', async () => {
    const w = world({ cloud: 'closed-beta', specs: 'internal' })
    const gh = fakeGitHub()
    w.put(gate([row('G01', 'pass'), row('G10', 'missing'), row('G12', 'fail')]))
    expect((await report(env(w.root, w.reports), gh.api, quiet)).gate).toEqual({ cloud: 'open', specs: 'none' })
    expect(gh.issues).toHaveLength(1)
    expect(gh.issues[0]).toMatchObject({ title: 'Launch gate: Cloud rows not passing', labels: [GATE_LABEL], state: 'open' })
    expect(gh.issues[0]!.body).toContain('| G10 | sign-off missing |')
    expect(gh.issues[0]!.body).toContain('| G12 | FAIL |')
    expect(gh.issues[0]!.body).toContain('Run: https://github.test/o/r/actions/runs/9 (its `launch-cloud` artefact holds the whole report).')
    expect(gh.issues[0]!.body).not.toContain('| G01 |')
    expect(gh.writes).toEqual(['POST /labels', 'POST /issues'])

    w.put(gate([row('G01', 'pass'), row('G10', 'pass'), row('G12', 'fail')]))
    expect((await report(env(w.root, w.reports, '2027-02-08'), gh.api, quiet)).gate.cloud).toBe('update')
    expect(gh.issues).toHaveLength(1)
    expect(gh.issues[0]!.body).not.toContain('| G10 |')
    expect(gh.issues[0]!.body).toContain('on 2027-02-08')

    w.put(gate([row('G01', 'pass'), row('G10', 'pass'), row('G12', 'pass')]))
    expect((await report(env(w.root, w.reports, '2027-02-15'), gh.api, quiet)).gate.cloud).toBe('close')
    expect(gh.issues[0]).toMatchObject({ state: 'closed', comments: ['Every required row of Cloud at stage `closed-beta` passes on 2027-02-15. Closing.'] })
    expect((await report(env(w.root, w.reports, '2027-02-22'), gh.api, quiet)).gate.cloud).toBe('none')
    expect(gh.issues).toHaveLength(1)
  })

  test('a launched product without its report counts as not passing; a pull request with the title is not the issue', async () => {
    const w = world({ cloud: 'internal', specs: 'closed-beta' })
    const pr = { number: 5, title: 'Launch gate: Specs rows not passing', state: 'open' as const, labels: [GATE_LABEL], comments: [], body: '', pull_request: {} }
    const gh = fakeGitHub([pr])
    expect((await report(env(w.root, w.reports), gh.api, quiet)).gate).toEqual({ cloud: 'none', specs: 'open' })
    expect(gh.issues.map((i) => i.number)).toEqual([5, 101])
    expect(gh.issues[1]!.body).toContain('| RUN | unknown | The gate wrote no report |')
    expect(gh.issues[1]!.body).toContain('Run: https://github.test/o/r/actions/runs/9.\n')
  })

  test('a wrong report or a broken stage line changes no issue', async () => {
    const w = world({ cloud: 'closed-beta', specs: 'internal' })
    w.put(gate([row('G01', 'fail')], 'cloud', 'ga'))
    const gh = fakeGitHub()
    await expect(report(env(w.root, w.reports), gh.api, quiet)).rejects.toThrow('not a launch:check report of cloud at closed-beta')
    const broken = world({ cloud: 'closed-beta', specs: 'later' })
    await expect(report(env(broken.root, broken.reports), gh.api, quiet)).rejects.toThrow('"later" is not a stage')
    await expect(report({ ...env(broken.root, broken.reports), today: '2027-13-01' }, gh.api, quiet)).rejects.toThrow('not a date')
    expect(gh.writes).toEqual([])
  })

  test('on this repository (both internal): a forced failure opens an issue per product; the next run closes them', async () => {
    const gh = fakeGitHub()
    const reports = mkdtempSync(join(tmpdir(), 'launch-weekly-reports-'))
    dirs.push(reports)
    const here = { token: 't', repo: 'o/r', today: '2026-12-07', reportsDir: reports }
    expect((await report({ ...here, forceFailure: true }, gh.api, quiet)).gate).toEqual({ cloud: 'open', specs: 'open' })
    expect(gh.issues.map((i) => i.title)).toEqual(['Launch gate: Cloud rows not passing', 'Launch gate: Specs rows not passing'])
    expect(gh.issues[0]!.body).toContain(`| TEST | FAIL | ${FORCED_ROW.title} |`)
    expect(gh.issues[0]!.body).toContain('at its current stage, `internal`')
    expect((await report({ ...here, today: '2026-12-14' }, gh.api, quiet)).gate).toEqual({ cloud: 'close', specs: 'close' })
    expect(gh.issues.map((i) => i.state)).toEqual(['closed', 'closed'])
    expect(gh.issues[0]!.comments).toEqual(['Cloud is at stage `internal` on 2026-12-14: nothing is launched, so no row is watched. Closing.'])
  })

  test('the quarter\'s reminder opens once, with HND-04 and RUN-11; a dry run writes nothing', async () => {
    const w = world({ cloud: 'internal', specs: 'internal' })
    const gh = fakeGitHub()
    const lines: string[] = []
    expect((await report({ ...env(w.root, w.reports, '2027-01-04'), dryRun: true }, gh.api, (l) => lines.push(l))).reminder).toBe('open')
    expect(gh.writes).toEqual([])
    expect(lines).toEqual([
      'Cloud at internal: 0 required row(s) not passing; open issue: none; action: none (dry run)',
      'Specs at internal: 0 required row(s) not passing; open issue: none; action: none (dry run)',
      'Quarterly reminder 2027 Q1: opening (dry run)',
    ])
    expect((await report(env(w.root, w.reports, '2027-01-04'), gh.api, quiet)).reminder).toBe('open')
    expect(gh.issues).toHaveLength(1)
    expect(gh.issues[0]).toMatchObject({ title: reminderTitle('2027 Q1'), labels: [REMINDER_LABEL] })
    expect(gh.issues[0]!.body).toContain('HND-04 (#452): re-verify the four required MCP clients')
    expect(gh.issues[0]!.body).toContain('RUN-11: review the terms of the subscription sign-ins')
    gh.issues[0]!.state = 'closed'
    expect((await report(env(w.root, w.reports, '2027-01-05'), gh.api, quiet)).reminder).toBe('exists')
    expect((await report(env(w.root, w.reports, '2027-01-11'), gh.api, quiet)).reminder).toBe('not due')
    expect(gh.issues).toHaveLength(1)
  })

  test('the report launch:check writes: a passing world opens nothing, an open P0 issue opens the issue', async () => {
    const w = world({ cloud: 'closed-beta', specs: 'internal' })
    const passing = await runWorld(passingWorld(), { product: 'cloud', stage: 'closed-beta' })
    w.put(JSON.parse(JSON.stringify(passing.report)))
    const gh = fakeGitHub()
    expect((await report(env(w.root, w.reports), gh.api, quiet)).gate.cloud).toBe('none')
    const failingWorld = passingWorld()
    failingWorld.issues.push({ number: 430, title: '[PLT-20] Something', state: 'open', labels: [{ name: 'platform-plan' }, { name: 'priority: P0' }, { name: 'product: cloud' }] })
    const failing = await runWorld(failingWorld, { product: 'cloud', stage: 'closed-beta' })
    w.put(JSON.parse(JSON.stringify(failing.report)))
    expect((await report(env(w.root, w.reports), gh.api, quiet)).gate.cloud).toBe('open')
    const ids = failing.report.rows.filter((r) => r.required && r.outcome !== 'pass').map((r) => r.id)
    expect(ids).toContain('G01')
    for (const id of ids) expect(gh.issues[0]!.body).toContain(`| ${id} |`)
  })
})

describe('the workflow', () => {
  type Step = { name?: string; uses?: string; run?: string; if?: string; env?: Record<string, string>; with?: Record<string, unknown> }
  type Job = { permissions: Record<string, string>; steps: Step[]; needs?: string; if?: string; strategy?: { matrix: { product: string[] } } }
  const workflow = yaml.load(readFileSync(join(ROOT, '.github/workflows/launch-check.yml'), 'utf8')) as {
    on: { schedule: { cron: string }[]; workflow_dispatch: { inputs: Record<string, unknown> } }
    permissions: Record<string, string>
    jobs: { gate: Job; report: Job }
  }

  test('runs on Mondays and by hand; only the report job may write, and only issues', () => {
    expect(workflow.on.schedule).toHaveLength(1)
    expect(workflow.on.schedule[0]!.cron.split(' ')[4]).toBe('1')
    expect(Object.keys(workflow.on).sort()).toEqual(['schedule', 'workflow_dispatch'])
    expect(Object.keys(workflow.on.workflow_dispatch.inputs).sort()).toEqual(['force_failure', 'today'])
    expect(workflow.permissions).toEqual({ contents: 'read' })
    expect(Object.values(workflow.jobs.gate.permissions)).toEqual(['read', 'read', 'read', 'read'])
    expect(workflow.jobs.report.permissions).toEqual({ contents: 'read', issues: 'write' })
    expect(workflow.jobs.report.needs).toBe('gate')
    expect(workflow.jobs.report.if).toBe('${{ !cancelled() }}')
  })

  test('the gate runs launch:check at the current stage of each product against production, and keeps its report', () => {
    expect(workflow.jobs.gate.strategy!.matrix.product).toEqual([...PRODUCTS])
    const steps = workflow.jobs.gate.steps
    expect(steps.find((s) => s.run?.includes('launch-weekly.ts stage'))?.run).toContain('$GITHUB_OUTPUT')
    const run = steps.find((s) => s.run?.includes('launch:check'))!
    expect(run.if).toBe("steps.stage.outputs.check != ''")
    expect(run.run).toContain('--stage "$STAGE" --env production')
    expect(run.run).toContain('--json "launch-$PRODUCT.json"')
    expect(run.env!.GITHUB_TOKEN).toBe('${{ secrets.NEXGILE_LAUNCH_GITHUB_TOKEN || github.token }}')
    expect(steps.find((s) => s.uses?.startsWith('actions/upload-artifact@'))?.with?.name).toBe('launch-${{ matrix.product }}')
    for (const job of Object.values(workflow.jobs)) expect(job.steps.find((s) => s.run?.startsWith('bun install'))?.run).toContain('--ignore-scripts')
  })

  test('only the last step of the report job gets the issue-writing token', () => {
    const steps = Object.values(workflow.jobs).flatMap((j) => j.steps)
    const withToken = steps.filter((s) => JSON.stringify(s).includes('secrets.GITHUB_TOKEN'))
    expect(withToken).toHaveLength(1)
    expect(withToken[0]!.run).toBe('bun scripts/launch-weekly.ts report --reports launch-reports')
    expect(workflow.jobs.report.steps.at(-1)).toBe(withToken[0]!)
  })
})
