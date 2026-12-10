#!/usr/bin/env bun
/**
 * OPS-10 step 10: the issues of the weekly Launch check workflow (.github/workflows/launch-check.yml, docs/launch/cloud.md
 * "After launch"). It lives outside scripts/launch/, which only reads (scripts/launch/__tests__/read-only.test.ts).
 *
 *   bun scripts/launch-weekly.ts stage --product cloud|specs
 *       Prints `stage=<current stage>` and `check=<stage to check, empty while internal>` for $GITHUB_OUTPUT, from the
 *       "Current stage" line of docs/launch/<product>.md. Exits 1 when that line is missing or wrong.
 *
 *   bun scripts/launch-weekly.ts report [--reports <dir>]
 *       For each product, reads `<dir>/launch-<product>.json` (the `--json` of `launch:check --stage <current stage>`)
 *       and keeps one issue, "Launch gate: <Product> rows not passing" (label `launch: gate`): it opens it when a required
 *       row is not a pass, rewrites it while it stays open, and closes it when every required row passes again. A
 *       product at stage `internal` has nothing launched to watch. A launched product without its report (the gate job
 *       failed before writing it) counts as not passing. Then, in the first 7 days of January, April, July and October,
 *       it opens the quarter's reminder issue (label `launch: reminder`) once: HND-04's re-check of the four required
 *       MCP clients (#452) and RUN-11's terms review of the subscription sign-ins.
 *
 *   Environment of `report`: GITHUB_TOKEN and GITHUB_REPOSITORY (required); GITHUB_SERVER_URL and GITHUB_RUN_ID (the
 *   run's link in the issue); LAUNCH_WEEKLY_TODAY=YYYY-MM-DD acts as if today were that day; LAUNCH_WEEKLY_FORCE_FAILURE=1
 *   adds a failing test row to every product (the workflow_dispatch input `force_failure`: the issue opens, and the next
 *   run without it closes it again); LAUNCH_WEEKLY_DRY_RUN=1 prints what it would do and changes nothing.
 */
import { existsSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { readCurrentStage, SIGNOFF_FILES, stageToCheck, type LaunchStage } from './launch/stages'
import { PRODUCTS, type Outcome, type Product } from './launch/types'

const REPO_ROOT = resolve(import.meta.dir, '..')

export const GATE_LABEL = 'launch: gate'
export const REMINDER_LABEL = 'launch: reminder'
export const PRODUCT_NAMES: Record<Product, string> = { cloud: 'Cloud', specs: 'Specs' }
export const gateIssueTitle = (product: Product) => `Launch gate: ${PRODUCT_NAMES[product]} rows not passing`

/** A row of a `launch:check --json` report, as far as this script reads it. */
export interface ReportRow {
  id: string
  title: string
  outcome: Outcome
  detail: string
  issues: string[]
  required: boolean
}

/** What this script reads of a `launch:check --json` report. */
export interface GateReport {
  product: Product
  stage: string
  at: string
  rows: ReportRow[]
}

export const FORCED_ROW: ReportRow = {
  id: 'TEST',
  title: 'Forced failure (the workflow was run by hand with force_failure)',
  outcome: 'fail',
  detail: 'Not a real failure: it checks that the workflow opens this issue. The next run without force_failure closes it.',
  issues: ['OPS-10'],
  required: true,
}

/** The current stage of a product, from its docs/launch file. */
export function productStage(product: Product, root = REPO_ROOT): { ok: true; stage: LaunchStage } | { ok: false; problem: string } {
  const file = SIGNOFF_FILES[product]
  const path = join(root, file)
  return readCurrentStage(existsSync(path) ? readFileSync(path, 'utf8') : null, file)
}

/** The required rows that are not a pass. */
export function notPassing(report: GateReport): ReportRow[] {
  return report.rows.filter((r) => r.required && r.outcome !== 'pass')
}

/** Reads and checks a report; null when there is none, an error when it is not one of this product at this stage. */
export function readReport(path: string, product: Product, stage: string): GateReport | null {
  if (!existsSync(path)) return null
  const report = JSON.parse(readFileSync(path, 'utf8')) as GateReport
  if (report.product !== product || report.stage !== stage || !Array.isArray(report.rows)) {
    throw new Error(`${path} is not a launch:check report of ${product} at ${stage} (it says ${report.product} at ${report.stage})`)
  }
  return report
}

export type Action = 'open' | 'update' | 'close' | 'none'

export function plan(failing: readonly ReportRow[], openIssue: number | undefined): Action {
  if (failing.length > 0) return openIssue === undefined ? 'open' : 'update'
  return openIssue === undefined ? 'none' : 'close'
}

const cell = (text: string, max = 300) => {
  const flat = text.replace(/\s+/g, ' ').trim()
  return (flat.length > max ? `${flat.slice(0, max - 1)}…` : flat).replace(/\|/g, '\\|')
}
const OUTCOME_LABEL: Record<Outcome, string> = { pass: 'pass', fail: 'FAIL', unknown: 'unknown', missing: 'sign-off missing' }

export interface IssueContext {
  product: Product
  stage: string
  today: string
  runUrl?: string
  /** The gate wrote a report this run (none while the product is internal). */
  reported?: boolean
}

export function gateIssueBody(failing: readonly ReportRow[], ctx: IssueContext): string {
  const file = SIGNOFF_FILES[ctx.product]
  return [
    `The weekly launch check of Nexgile ${PRODUCT_NAMES[ctx.product]} at its current stage, \`${ctx.stage}\` (${file}), found ${failing.length} required row(s) that do not pass on ${ctx.today}.`,
    ctx.runUrl ? `Run: ${ctx.runUrl}${ctx.reported ? ` (its \`launch-${ctx.product}\` artefact holds the whole report)` : ''}.` : '',
    '',
    '| Row | Outcome | Title | Issues | Detail |',
    '|---|---|---|---|---|',
    ...failing.map((r) => `| ${r.id} | ${OUTCOME_LABEL[r.outcome]} | ${cell(r.title, 120)} | ${cell(r.issues.join(', '), 60)} | ${cell(r.detail)} |`),
    '',
    `How each row is checked is in docs/launch/checklist.md. A sign-off that ran out is done again with a new dated line in ${file} ("Sign-offs"). If the stage has to pause, follow docs/launch/cloud.md "Pausing".`,
    '',
    'The Launch check workflow rewrites this issue every Monday while it is open, and closes it when every required row passes again.',
  ].filter((line, i, all) => line !== '' || all[i - 1] !== '').join('\n')
}

export function gateCloseComment(ctx: IssueContext): string {
  return ctx.stage === 'internal'
    ? `${PRODUCT_NAMES[ctx.product]} is at stage \`internal\` on ${ctx.today}: nothing is launched, so no row is watched. Closing.`
    : `Every required row of ${PRODUCT_NAMES[ctx.product]} at stage \`${ctx.stage}\` passes on ${ctx.today}. Closing.`
}

/** The quarter's reminder issue is due in the first 7 days of January, April, July and October. */
export function reminderQuarter(today: string): string | null {
  const [year, month, day] = today.split('-').map(Number) as [number, number, number]
  if (![1, 4, 7, 10].includes(month) || day > 7) return null
  return `${year} Q${(month + 2) / 3}`
}

export const reminderTitle = (quarter: string) => `Quarterly launch reminders, ${quarter}`

export function reminderBody(quarter: string): string {
  return [
    `The launch's quarterly checks for ${quarter} (OPS-10 step 10, docs/launch/cloud.md "After launch"). Close this issue when both are done.`,
    '',
    '- [ ] **HND-04 (#452): re-verify the four required MCP clients** (Claude Code, Cursor, VS Code with the GitHub Copilot extension, Codex CLI) in their current release, and update the dated rows of "Verified setups" in docs/specs/connect-coding-agents.md. A client with no passing row in the last 90 days shows "Not verified yet".',
    '- [ ] **RUN-11: review the terms of the subscription sign-ins** in docs/cloud-providers.md, "Terms review (RUN-11 step 1)". Fill a new dated row for each provider whose terms changed; a sign-off with a verdict other than `allowed` keeps that sign-in off.',
  ].join('\n')
}

// ---------------------------------------------------------------------------
// GitHub REST API

export interface Api {
  get<T>(path: string): Promise<T>
  send<T>(method: 'POST' | 'PATCH', path: string, body: unknown): Promise<T>
}

function restApi(token: string, base = process.env.GITHUB_API_URL || 'https://api.github.com'): Api {
  const headers = { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' }
  const call = async <T>(method: string, path: string, body?: unknown): Promise<T> => {
    const response = await fetch(`${base}${path}`, {
      method,
      headers: body === undefined ? headers : { ...headers, 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
    if (!response.ok) throw new Error(`${method} ${path}: HTTP ${response.status} ${(await response.text()).slice(0, 300)}`)
    return (await response.json()) as T
  }
  return { get: (path) => call('GET', path), send: (method, path, body) => call(method, path, body) }
}

interface Issue {
  number: number
  title: string
  pull_request?: unknown
}

async function findIssue(api: Api, repo: string, label: string, title: string, state: 'open' | 'all'): Promise<number | undefined> {
  const issues = await api.get<Issue[]>(`/repos/${repo}/issues?state=${state}&labels=${encodeURIComponent(label)}&per_page=100`)
  return issues.find((i) => i.title === title && !i.pull_request)?.number
}

async function ensureLabel(api: Api, repo: string, name: string, description: string): Promise<void> {
  try {
    await api.get(`/repos/${repo}/labels/${encodeURIComponent(name)}`)
  } catch {
    await api.send('POST', `/repos/${repo}/labels`, { name, color: 'D93F0B', description })
  }
}

export interface Environment {
  token: string
  repo: string
  /** YYYY-MM-DD */
  today: string
  reportsDir: string
  runUrl?: string
  forceFailure?: boolean
  dryRun?: boolean
  root?: string
}

export interface Outcomes {
  gate: Record<Product, Action>
  reminder: 'open' | 'exists' | 'not due'
}

export async function report(env: Environment, api: Api = restApi(env.token), log: (line: string) => void = console.log): Promise<Outcomes> {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(env.today) || Number.isNaN(Date.parse(`${env.today}T00:00:00Z`))) throw new Error(`"${env.today}" is not a date (YYYY-MM-DD)`)
  // Every product's stage and report first, so a broken file changes no issue
  const products = PRODUCTS.map((product) => {
    const current = productStage(product, env.root)
    if (!current.ok) throw new Error(current.problem)
    const check = stageToCheck(current.stage)
    const file = join(env.reportsDir, `launch-${product}.json`)
    const gate = check ? readReport(file, product, check) : null
    let failing: ReportRow[] = gate ? notPassing(gate) : []
    if (check && !gate) {
      failing = [{ id: 'RUN', title: 'The gate wrote no report', outcome: 'unknown', detail: `No ${file}: the gate job of this run stopped before writing it; its log says why.`, issues: ['OPS-10'], required: true }]
    }
    if (env.forceFailure) failing = [...failing, FORCED_ROW]
    return { product, stage: current.stage, failing, reported: gate !== null }
  })

  const outcomes: Outcomes = { gate: { cloud: 'none', specs: 'none' }, reminder: 'not due' }
  for (const { product, stage, failing, reported } of products) {
    const title = gateIssueTitle(product)
    const open = await findIssue(api, env.repo, GATE_LABEL, title, 'open')
    const action = plan(failing, open)
    outcomes.gate[product] = action
    log(`${PRODUCT_NAMES[product]} at ${stage}: ${failing.length} required row(s) not passing${failing.length ? ` (${failing.map((r) => r.id).join(', ')})` : ''}; open issue: ${open ? `#${open}` : 'none'}; action: ${action}${env.dryRun ? ' (dry run)' : ''}`)
    if (env.dryRun || action === 'none') continue
    const ctx: IssueContext = { product, stage, today: env.today, runUrl: env.runUrl, reported }
    if (action === 'open') {
      await ensureLabel(api, env.repo, GATE_LABEL, 'Opened and closed by the Launch check workflow (OPS-10)')
      const created = await api.send<Issue>('POST', `/repos/${env.repo}/issues`, { title, body: gateIssueBody(failing, ctx), labels: [GATE_LABEL] })
      log(`Opened #${created.number}`)
    } else if (action === 'update') {
      await api.send('PATCH', `/repos/${env.repo}/issues/${open}`, { body: gateIssueBody(failing, ctx) })
      log(`Updated #${open}`)
    } else {
      await api.send('POST', `/repos/${env.repo}/issues/${open}/comments`, { body: gateCloseComment(ctx) })
      await api.send('PATCH', `/repos/${env.repo}/issues/${open}`, { state: 'closed', state_reason: 'completed' })
      log(`Closed #${open}`)
    }
  }

  const quarter = reminderQuarter(env.today)
  if (quarter) {
    const title = reminderTitle(quarter)
    const existing = await findIssue(api, env.repo, REMINDER_LABEL, title, 'all')
    outcomes.reminder = existing ? 'exists' : 'open'
    log(`Quarterly reminder ${quarter}: ${existing ? `#${existing} exists` : 'opening'}${env.dryRun ? ' (dry run)' : ''}`)
    if (!existing && !env.dryRun) {
      await ensureLabel(api, env.repo, REMINDER_LABEL, 'Quarterly reminders of the Launch check workflow (OPS-10)')
      const created = await api.send<Issue>('POST', `/repos/${env.repo}/issues`, { title, body: reminderBody(quarter), labels: [REMINDER_LABEL] })
      log(`Opened #${created.number}`)
    }
  }
  return outcomes
}

export async function main(argv: string[], env: Record<string, string | undefined> = process.env, log: (line: string) => void = console.log): Promise<number> {
  const [command, ...rest] = argv
  const option = (name: string): string | undefined => {
    const i = rest.indexOf(name)
    return i >= 0 ? rest[i + 1] : undefined
  }
  if (command === 'stage') {
    const product = option('--product') as Product | undefined
    if (!product || !PRODUCTS.includes(product)) {
      log(`--product must be one of ${PRODUCTS.join(', ')}`)
      return 2
    }
    const current = productStage(product)
    if (!current.ok) {
      log(current.problem)
      return 1
    }
    log(`stage=${current.stage}`)
    log(`check=${stageToCheck(current.stage) ?? ''}`)
    return 0
  }
  if (command === 'report') {
    const required = (name: string): string => {
      const value = env[name]
      if (!value) throw new Error(`${name} is not set`)
      return value
    }
    const runUrl = env.GITHUB_SERVER_URL && env.GITHUB_REPOSITORY && env.GITHUB_RUN_ID ? `${env.GITHUB_SERVER_URL}/${env.GITHUB_REPOSITORY}/actions/runs/${env.GITHUB_RUN_ID}` : undefined
    await report({
      token: required('GITHUB_TOKEN'),
      repo: required('GITHUB_REPOSITORY'),
      today: env.LAUNCH_WEEKLY_TODAY || new Date().toISOString().slice(0, 10),
      reportsDir: option('--reports') ?? '.',
      runUrl,
      forceFailure: env.LAUNCH_WEEKLY_FORCE_FAILURE === '1',
      dryRun: env.LAUNCH_WEEKLY_DRY_RUN === '1',
    }, undefined, log)
    return 0
  }
  log('usage: bun scripts/launch-weekly.ts stage --product cloud|specs | report [--reports <dir>]')
  return 2
}

if (import.meta.main) process.exit(await main(process.argv.slice(2)))
