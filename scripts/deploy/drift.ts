#!/usr/bin/env bun
/**
 * The nightly drift check (OPS-03 step 8): `cloud-drift.yml` runs `tofu plan -detailed-exitcode` on staging and
 * production with each environment's read-only role (ci-access's `drift` role, OPS-02) and hands the exit code and the
 * plan's text to this script:
 *
 *   bun scripts/deploy/drift.ts --env staging|production --exit-code <0|1|2> --plan <plan.txt>
 *       [--run-url <url>] [--github-output <file>]
 *
 * - 2 (the cloud differs from infra/tofu): opens the issue "Infrastructure drift in <env>", or comments on it when it is
 *   still open, with the plan's summary line and each resource it would change (addresses and actions only, never an
 *   attribute value); writes `conclusion=drift`; exits 1, so a night with drift never counts as passed (OPS-10's G03).
 * - 0 (no drift): comments on that issue, if open, and closes it; writes `conclusion=success`; exits 0.
 * - anything else (the plan itself failed): writes `conclusion=failure`; exits 1. The issue is left as it is.
 *
 * The job's last step reports the conclusion with ci-job-metric.ts, which OPS-04's `DriftOrCleanupFailed` ticket alert
 * reads. GITHUB_TOKEN (the job's, `issues: write`) and GITHUB_REPOSITORY come from the environment; the token is never
 * printed. Fixing drift means applying the code or changing it, never leaving it (docs/cloud/infrastructure.md;
 * docs/runbooks/deploy-and-rollback.md "Infrastructure drift").
 */
import { appendFileSync, readFileSync } from 'node:fs'
import { allPages, checkRepo, githubApi, type GitHubApi } from './github-deployments.ts'

export const ENVS = ['staging', 'production'] as const
export type DriftEnv = (typeof ENVS)[number]
/** At most this many resources are listed in the issue; the run's log has the whole plan. */
export const MAX_ROWS = 100
export const USAGE = 'usage: bun scripts/deploy/drift.ts --env staging|production --exit-code <0|1|2> --plan <plan.txt> [--run-url <url>] [--github-output <file>]'

export function issueTitle(env: DriftEnv): string {
  return `Infrastructure drift in ${env}`
}

export interface PlanChange {
  address: string
  action: string
}

export interface PlanSummary {
  /** `Plan: 1 to add, 2 to change, 0 to destroy.`, or the plan's other last line (`Changes to Outputs:` …), or ''. */
  summary: string
  /** What the plan would do: `# <address> will be …` / `must be replaced`. */
  changes: PlanChange[]
  /** What changed outside OpenTofu since the last apply: `# <address> has changed` / `has been deleted`. */
  outside: PlanChange[]
}

const ANSI = /\u001b\[[0-9;]*m/g
const RESOURCE_LINE = /^\s*# (\S+) ((?:will|must|has|is|has been|will be) .+)$/

/** Reads `tofu plan -no-color` output: its summary and the resources it names, without attribute values. */
export function summarizePlan(text: string): PlanSummary {
  const lines = text.replace(ANSI, '').split(/\r?\n/)
  const changes: PlanChange[] = []
  const outside: PlanChange[] = []
  let summary = ''
  let inOutside = false
  for (const line of lines) {
    if (/^Note: Objects have changed outside of (OpenTofu|Terraform)/.test(line)) inOutside = true
    else if (/^(OpenTofu|Terraform) (used the selected providers|will perform the following actions)/.test(line)) inOutside = false
    const plan = /^(Plan: \d+ to add, \d+ to change, \d+ to destroy\.?|Changes to Outputs:|No changes\..*)$/.exec(line.trim())
    if (plan && (!summary || plan[1]!.startsWith('Plan:'))) summary = plan[1]!
    const m = RESOURCE_LINE.exec(line)
    if (!m) continue
    const change = { address: m[1]!, action: m[2]!.replace(/\s+$/, '') }
    if (inOutside || /^has (changed|been deleted)/.test(change.action)) outside.push(change)
    else changes.push(change)
  }
  return { summary, changes, outside }
}

function table(rows: PlanChange[]): string[] {
  const shown = rows.slice(0, MAX_ROWS)
  const out = ['| Resource | Change |', '|---|---|', ...shown.map((r) => `| \`${r.address.replaceAll('|', '\\|')}\` | ${r.action.replaceAll('|', '\\|')} |`)]
  if (rows.length > shown.length) out.push(`| … | ${rows.length - shown.length} more in the run's log |`)
  return out
}

export interface ReportContext {
  env: DriftEnv
  runUrl: string
  sha: string
  date: string
}

/** The plan's part of the issue and of each comment. */
export function planSection(plan: PlanSummary): string {
  const out = [`**Plan:** ${plan.summary || 'the plan printed no summary line; see the run\'s log'}`]
  if (plan.changes.length) out.push('', 'What applying the code would do:', '', ...table(plan.changes))
  if (plan.outside.length) out.push('', 'Changed outside OpenTofu since the last apply:', '', ...table(plan.outside))
  return out.join('\n')
}

export function issueBody(plan: PlanSummary, ctx: ReportContext): string {
  return [
    `OPS-03's nightly drift check found that **${ctx.env}** no longer matches \`infra/tofu/envs/${ctx.env}\`: \`tofu plan -detailed-exitcode\` exited 2.`,
    '',
    `Plan of ${ctx.date}, commit \`${ctx.sha.slice(0, 12)}\`${ctx.runUrl ? `, [the run](${ctx.runUrl})` : ''}.`,
    '',
    planSection(plan),
    '',
    'Fix it by applying the code, or by changing the code to what the cloud should be, never by leaving it (`docs/cloud/infrastructure.md`). What to do first: `docs/runbooks/deploy-and-rollback.md`, "Infrastructure drift".',
    '',
    'Each night the drift is still there adds a comment here, and the first night without drift closes this issue.',
  ].join('\n')
}

export function stillDriftingComment(plan: PlanSummary, ctx: ReportContext): string {
  return [`Still drifting on ${ctx.date} (commit \`${ctx.sha.slice(0, 12)}\`${ctx.runUrl ? `, [the run](${ctx.runUrl})` : ''}).`, '', planSection(plan)].join('\n')
}

export function noDriftComment(ctx: ReportContext): string {
  return `No drift in the plan of ${ctx.date} (commit \`${ctx.sha.slice(0, 12)}\`${ctx.runUrl ? `, [the run](${ctx.runUrl})` : ''}): ${ctx.env} matches \`infra/tofu/envs/${ctx.env}\` again. Closing.`
}

interface IssueRow {
  number: number
  title: string
  state: string
  pull_request?: unknown
}

/** The open issue with this title, if any (pull requests are left out). */
export async function findOpenIssue(api: GitHubApi, repo: string, title: string): Promise<number | null> {
  const issues = await allPages<IssueRow>(api, `/repos/${repo}/issues?state=open`)
  return issues.find((i) => !i.pull_request && i.title === title)?.number ?? null
}

export type DriftOutcome =
  | { conclusion: 'drift'; issue: number; opened: boolean }
  | { conclusion: 'success'; closed: number | null }
  | { conclusion: 'failure' }

export async function reportDrift(api: GitHubApi, repo: string, exitCode: number, planText: string, ctx: ReportContext): Promise<DriftOutcome> {
  if (exitCode !== 0 && exitCode !== 2) return { conclusion: 'failure' }
  const title = issueTitle(ctx.env)
  const open = await findOpenIssue(api, repo, title)
  if (exitCode === 0) {
    if (open === null) return { conclusion: 'success', closed: null }
    if (!api.patch) throw new Error('the GitHub client cannot close issues')
    await api.post(`/repos/${repo}/issues/${open}/comments`, { body: noDriftComment(ctx) })
    await api.patch(`/repos/${repo}/issues/${open}`, { state: 'closed', state_reason: 'completed' })
    return { conclusion: 'success', closed: open }
  }
  const plan = summarizePlan(planText)
  if (open !== null) {
    await api.post(`/repos/${repo}/issues/${open}/comments`, { body: stillDriftingComment(plan, ctx) })
    return { conclusion: 'drift', issue: open, opened: false }
  }
  const created = (await api.post(`/repos/${repo}/issues`, { title, body: issueBody(plan, ctx) })) as { number?: number }
  if (typeof created.number !== 'number') throw new Error('POST /issues did not answer an issue number')
  return { conclusion: 'drift', issue: created.number, opened: true }
}

export interface DriftArgs {
  env: DriftEnv
  exitCode: number
  plan: string
  runUrl: string
  githubOutput: string | null
}

export function parseDriftArgs(argv: readonly string[]): DriftArgs {
  const values = new Map<string, string>()
  const known = ['--env', '--exit-code', '--plan', '--run-url', '--github-output']
  for (let i = 0; i < argv.length; i += 2) {
    const flag = argv[i]!
    if (!known.includes(flag)) throw new Error(`unknown option ${flag.slice(0, 40)}`)
    const value = argv[i + 1]
    if (value === undefined) throw new Error(`${flag} needs a value`)
    values.set(flag, value)
  }
  const env = values.get('--env')
  if (!ENVS.includes(env as DriftEnv)) throw new Error('--env must be staging or production')
  const code = values.get('--exit-code') ?? ''
  if (!/^\d{1,3}$/.test(code)) throw new Error('--exit-code must be the plan\'s exit code (0, 1 or 2)')
  const plan = values.get('--plan')
  if (!plan) throw new Error('--plan <file> is required')
  return { env: env as DriftEnv, exitCode: Number(code), plan, runUrl: values.get('--run-url') ?? '', githubOutput: values.get('--github-output') ?? null }
}

export async function main(argv: string[], env: Record<string, string | undefined> = process.env): Promise<number> {
  let args: DriftArgs
  try {
    args = parseDriftArgs(argv)
  } catch (err) {
    console.error(`error: ${err instanceof Error ? err.message : String(err)}\n${USAGE}`)
    return 2
  }
  const write = (conclusion: string) => { if (args.githubOutput) appendFileSync(args.githubOutput, `conclusion=${conclusion}\n`) }
  if (args.exitCode !== 0 && args.exitCode !== 2) {
    write('failure')
    console.error(`::error title=Drift check::tofu plan for ${args.env} failed (exit ${args.exitCode}); the plan's log says why. No drift issue was changed.`)
    return 1
  }
  const token = env.GITHUB_TOKEN
  if (!token) {
    write('failure')
    console.error('error: GITHUB_TOKEN is not set')
    return 1
  }
  let planText = ''
  try {
    planText = readFileSync(args.plan, 'utf8')
  } catch {
    if (args.exitCode === 2) {
      write('failure')
      console.error(`error: cannot read the plan ${args.plan}`)
      return 1
    }
  }
  const repo = checkRepo(env.GITHUB_REPOSITORY ?? '')
  const ctx: ReportContext = { env: args.env, runUrl: args.runUrl, sha: env.GITHUB_SHA ?? '', date: new Date().toISOString().slice(0, 10) }
  try {
    const outcome = await reportDrift(githubApi(token, env.GITHUB_API_URL || undefined), repo, args.exitCode, planText, ctx)
    write(outcome.conclusion)
    if (outcome.conclusion === 'drift') {
      const plan = summarizePlan(planText)
      console.error(`::error title=Infrastructure drift in ${args.env}::${plan.summary || 'see the plan above'} (issue #${outcome.issue}${outcome.opened ? ', opened' : ', commented'})`)
      return 1
    }
    console.log(outcome.conclusion === 'success' && outcome.closed !== null ? `No drift in ${args.env}; issue #${outcome.closed} closed` : `No drift in ${args.env}`)
    return 0
  } catch (err) {
    write('failure')
    console.error(`error: ${err instanceof Error ? err.message : String(err)}`)
    return 1
  }
}

if (import.meta.main) process.exit(await main(process.argv.slice(2)))
