/**
 * OPS-10: the parts of the launch gate read from GitHub (issues, workflow runs and jobs, environments, branch
 * protection, deployments). Every function answers a GateResult and never throws for an answer GitHub gives: a 404 of a
 * workflow or environment that does not exist yet is "unknown", naming the issue that adds it.
 */
import { daysBetween, fail, pass, unknown, type GateContext, type GateResult, type Product } from '../types'

export interface Issue {
  number: number
  title: string
  state: 'open' | 'closed'
  labels: Array<{ name: string }>
  pull_request?: unknown
  html_url?: string
}

export interface Run {
  id: number
  run_number: number
  event: string
  status: string
  conclusion: string | null
  head_branch: string | null
  head_sha: string
  created_at: string
  run_started_at?: string
  updated_at: string
  html_url: string
}

export interface Job {
  name: string
  status: string
  conclusion: string | null
  html_url?: string
}

/** The plan ID of an issue title, `[OPS-10] …`. */
export function planId(title: string): string | null {
  return /^\[([A-Z]{2,4}-\d{2})\]/.exec(title)?.[1] ?? null
}

/** Every issue labelled `platform-plan` (open and closed; pull requests left out), and those with a plan ID by ID. */
export async function planIssues(ctx: GateContext): Promise<{ ok: true; all: Issue[]; byId: Map<string, Issue> } | { ok: false; result: GateResult }> {
  if (!ctx.github.available) return { ok: false, result: unknown(`GitHub: ${ctx.github.missing}`) }
  const answer = await ctx.github.list<Issue>('repos/{repo}/issues?labels=platform-plan&state=all')
  if (answer.status !== 200) return { ok: false, result: unknown(answered(answer.status, `the plan's issues`)) }
  const all = answer.body.filter((issue) => !issue.pull_request)
  const byId = new Map<string, Issue>()
  for (const issue of all) {
    const id = planId(issue.title)
    if (id) byId.set(id, issue)
  }
  return { ok: true, all, byId }
}

/** An issue as a row names it: its plan ID and number, or the number alone (a follow-up issue without an ID). */
const named = (issue: Issue) => (planId(issue.title) ? `${planId(issue.title)} (#${issue.number})` : `#${issue.number}`)

const labelled = (issue: Issue, name: string) => issue.labels.some((l) => l.name === name)

/** A GitHub answer that is not 200, as an "unknown" detail. */
export function answered(status: number, what: string): string {
  return status === 0 ? `GitHub cannot be reached for ${what}` : `GitHub answered ${status} for ${what}`
}

function listed(ids: string[], max = 8): string {
  return ids.length > max ? `${ids.slice(0, max).join(', ')} and ${ids.length - max} more` : ids.join(', ')
}

/** G01, S01: no open issue labelled platform-plan, priority: P0 and product: <product> but `except`. */
export async function noOpenIssues(ctx: GateContext, product: Product, priority: 'P0' | 'P1', except: string[] = []): Promise<GateResult> {
  const plan = await planIssues(ctx)
  if (!plan.ok) return plan.result
  const open = plan.all
    .filter((i) => i.state === 'open' && !except.includes(planId(i.title) ?? ''))
    .filter((i) => labelled(i, `priority: ${priority}`) && labelled(i, `product: ${product}`))
    .map(named)
    .sort()
  const what = `open ${priority} ${product} issues of the plan${except.length ? ` (other than ${except.join(', ')})` : ''}`
  return open.length === 0 ? pass(`no ${what}`, 'GitHub issues labelled platform-plan') : fail(`${open.length} ${what}: ${listed(open)}`)
}

/** GA04: every open P1 issue of the product is deferred in writing by Aryan (label `deferred` with a comment). */
export async function p1ClosedOrDeferred(ctx: GateContext): Promise<GateResult> {
  const plan = await planIssues(ctx)
  if (!plan.ok) return plan.result
  const open = plan.all
    .filter((i) => i.state === 'open' && labelled(i, 'priority: P1') && labelled(i, `product: ${ctx.product}`) && !labelled(i, 'deferred'))
    .map(named)
    .sort()
  return open.length === 0 ? pass(`every P1 ${ctx.product} issue is closed or labelled deferred`) : fail(`${open.length} open P1 ${ctx.product} issues not deferred: ${listed(open)}`)
}

/** G07, S-rows: the owning issues named are all closed. */
export async function issuesClosed(ctx: GateContext, ids: string[], what: string): Promise<GateResult> {
  const plan = await planIssues(ctx)
  if (!plan.ok) return plan.result
  const unknownIds = ids.filter((id) => !plan.byId.has(id))
  const open = ids.filter((id) => plan.byId.get(id)?.state === 'open').map((id) => `${id} (#${plan.byId.get(id)!.number})`)
  if (open.length) return fail(`${what}: ${listed(open)} still open`)
  if (unknownIds.length) return unknown(`${what}: ${listed(unknownIds)} not found among the plan's issues`)
  return pass(`${what}: ${ids.join(', ')} closed`)
}

/** Completed runs of a workflow on main (newest first); null with a result when the workflow does not exist. */
export async function mainRuns(ctx: GateContext, workflow: string, query = ''): Promise<{ ok: true; runs: Run[] } | { ok: false; result: GateResult }> {
  if (!ctx.github.available) return { ok: false, result: unknown(`GitHub: ${ctx.github.missing}`) }
  const answer = await ctx.github.get<{ workflow_runs: Run[] }>(`repos/{repo}/actions/workflows/${workflow}/runs?branch=main&status=completed&per_page=100${query}`)
  if (answer.status === 404) return { ok: false, result: unknown(`${workflow} is not on main yet`) }
  if (answer.status !== 200) return { ok: false, result: unknown(answered(answer.status, `the runs of ${workflow}`)) }
  return { ok: true, runs: answer.body.workflow_runs.filter((r) => r.head_branch === 'main') }
}

/** Every job of a run: a run of Cloud CI has more than the 100 of one page. */
export async function runJobs(ctx: GateContext, run: Run): Promise<Job[] | null> {
  const answer = await ctx.github.list<Job>(`repos/{repo}/actions/runs/${run.id}/jobs`, 'jobs')
  return answer.status === 200 ? answer.body : null
}

const OK_JOB = new Set(['success'])

/** G02: the last `count` runs of cloud-ci.yml on main (pushes; cancelled runs were replaced by newer ones) passed with the named jobs. */
export async function lastRunsPassed(ctx: GateContext, workflow: string, count: number, jobs: Array<{ label: string; name: RegExp }>): Promise<GateResult> {
  const got = await mainRuns(ctx, workflow, '&event=push')
  if (!got.ok) return got.result
  const runs = got.runs.filter((r) => r.conclusion !== 'cancelled' && r.conclusion !== 'skipped').slice(0, count)
  if (runs.length < count) return fail(`only ${runs.length} completed ${workflow} runs on main, ${count} needed`)
  const problems: string[] = []
  for (const run of runs) {
    if (run.conclusion !== 'success') {
      problems.push(`run ${run.run_number} ${run.conclusion}`)
      continue
    }
    const list = await runJobs(ctx, run)
    if (!list) {
      problems.push(`run ${run.run_number}: jobs unreadable`)
      continue
    }
    for (const job of jobs) {
      const found = list.filter((j) => job.name.test(j.name))
      if (found.length === 0) problems.push(`run ${run.run_number} has no ${job.label} job`)
      else if (!found.every((j) => OK_JOB.has(j.conclusion ?? ''))) problems.push(`run ${run.run_number}: ${job.label} ${found.map((j) => j.conclusion).join(', ')}`)
    }
  }
  const range = `runs ${runs[runs.length - 1]!.run_number} to ${runs[0]!.run_number}`
  return problems.length === 0
    ? pass(`the last ${count} ${workflow} runs on main passed, with ${jobs.map((j) => j.label).join(' and ')}`, `${range}: ${runs[0]!.html_url}`)
    : fail(`${workflow} on main: ${listed(problems, 5)}`)
}

/** The newest completed (not cancelled) push run of `workflow` on main and its job named `job`: passed? */
export async function latestJobPassed(ctx: GateContext, workflow: string, job: RegExp, label: string): Promise<GateResult> {
  const got = await mainRuns(ctx, workflow, '&event=push')
  if (!got.ok) return got.result
  for (const run of got.runs.filter((r) => r.conclusion !== 'cancelled').slice(0, 20)) {
    const list = await runJobs(ctx, run)
    const all = list?.filter((j) => job.test(j.name)) ?? []
    const found = all.filter((j) => j.conclusion !== 'skipped' && j.conclusion !== 'cancelled')
    // GitHub calls a job that reached its time limit cancelled: the others of the same work do not stand for it
    if (found.length === 0 || (found.length < all.length && found.every((j) => j.conclusion === 'success'))) continue
    return found.every((j) => j.conclusion === 'success')
      ? pass(`${label} passed on main (run ${run.run_number})`, found[0]!.html_url ?? run.html_url)
      : fail(`${label} ${found.filter((j) => j.conclusion !== 'success').map((j) => j.conclusion).join(', ')} on main (run ${run.run_number})`, found[0]!.html_url ?? run.html_url)
  }
  return unknown(`${label}: no completed ${workflow} run on main has the job`)
}

/** G03: a scheduled run passed on each of the last `nights` days, with a staging and a production job. */
export async function nightlyRuns(ctx: GateContext, pathPart: RegExp, label: string, nights: number, jobs: RegExp[]): Promise<GateResult> {
  if (!ctx.github.available) return unknown(`GitHub: ${ctx.github.missing}`)
  const list = await ctx.github.get<{ workflows: Array<{ path: string; state: string }> }>('repos/{repo}/actions/workflows?per_page=100')
  if (list.status !== 200) return unknown(answered(list.status, `the workflows`))
  const workflow = list.body.workflows.find((w) => pathPart.test(w.path))
  if (!workflow) return unknown(`no workflow for ${label} on main yet`)
  const file = workflow.path.split('/').pop()!
  const got = await mainRuns(ctx, file, '&event=schedule')
  if (!got.ok) return got.result
  const missing: string[] = []
  for (let n = 0; n < nights; n++) {
    const day = new Date(ctx.now.getTime() - n * 86_400_000).toISOString().slice(0, 10)
    const runs = got.runs.filter((r) => r.created_at.slice(0, 10) === day)
    let ok = false
    // The run's own conclusion also counts jobs of other suites: only the named jobs decide
    for (const run of runs.filter((r) => r.conclusion !== 'cancelled')) {
      const js = await runJobs(ctx, run)
      if (js && jobs.every((re) => js.some((j) => re.test(j.name) && j.conclusion === 'success'))) {
        ok = true
        break
      }
    }
    // Today's run may not have started yet: count it only when one exists
    if (!ok && !(n === 0 && runs.length === 0)) missing.push(day)
  }
  return missing.length === 0 ? pass(`${label} passed every night of the last ${nights}`, file) : fail(`${label} did not pass on ${listed(missing)}`)
}

/** G04, part one: the production environment needs a reviewer (or OPS-03's promotion pull request rule). */
export async function productionReviewed(ctx: GateContext): Promise<GateResult> {
  if (!ctx.github.available) return unknown(`GitHub: ${ctx.github.missing}`)
  const env = await ctx.github.get<{ protection_rules?: Array<{ type: string; reviewers?: unknown[] }> }>('repos/{repo}/environments/production')
  if (env.status === 404) return unknown('no GitHub environment "production" yet (OPS-03 step 6)')
  if (env.status !== 200) return unknown(answered(env.status, `the production environment`))
  const reviewers = env.body.protection_rules?.find((r) => r.type === 'required_reviewers')
  if (reviewers && (reviewers.reviewers?.length ?? 0) > 0) return pass(`the production environment needs one of ${reviewers.reviewers!.length} reviewers`)
  // The fallback of OPS-03 step 6: a ruleset on main requiring two approvals for deploy/promotions/**
  const rules = await ctx.github.get<Array<{ type: string; parameters?: { required_approving_review_count?: number; require_code_owner_review?: boolean } }>>('repos/{repo}/rules/branches/main')
  if (rules.status !== 200 && rules.status !== 404) return unknown(answered(rules.status, `the rules of main`))
  const review = rules.status === 200 ? rules.body.find((r) => r.type === 'pull_request') : undefined
  if (review && (review.parameters?.required_approving_review_count ?? 0) >= 2 && review.parameters?.require_code_owner_review) {
    return pass('main needs two approvals and code-owner review, so a promotion pull request is reviewed (OPS-03 step 6 fallback)')
  }
  return fail('production has no required reviewers, and main has no ruleset requiring two approvals with code-owner review (OPS-03 step 6)')
}

/** G04, part two: a production rollback drill (cloud-rollback.yml) within 30 days, start to healthy in 10 min or less. */
export async function rollbackDrill(ctx: GateContext, withinDays: number, maxMinutes: number): Promise<GateResult> {
  const got = await mainRuns(ctx, 'cloud-rollback.yml')
  if (!got.ok) return got.result
  const recent = got.runs.filter((r) => daysBetween(r.created_at, ctx.now) <= withinDays && r.conclusion === 'success')
  for (const run of recent) {
    const jobs = await runJobs(ctx, run)
    if (!jobs?.some((j) => /production/i.test(j.name) && j.conclusion === 'success')) continue
    const minutes = (Date.parse(run.updated_at) - Date.parse(run.run_started_at ?? run.created_at)) / 60_000
    if (minutes <= maxMinutes) return pass(`production rollback in ${minutes.toFixed(1)} min on ${run.created_at.slice(0, 10)}`, run.html_url)
    return fail(`the last production rollback took ${minutes.toFixed(1)} min (at most ${maxMinutes})`, run.html_url)
  }
  return fail(`no successful production rollback in the last ${withinDays} days`)
}

/** G06, part one: the security.yml jobs are required checks on main. */
export async function requiredChecks(ctx: GateContext, contexts: string[]): Promise<GateResult> {
  if (!ctx.github.available) return unknown(`GitHub: ${ctx.github.missing}`)
  const protection = await ctx.github.get<{ contexts?: string[]; checks?: Array<{ context: string }> }>('repos/{repo}/branches/main/protection/required_status_checks')
  const required = new Set<string>(protection.status === 200 ? [...(protection.body.contexts ?? []), ...(protection.body.checks ?? []).map((c) => c.context)] : [])
  // Rulesets count too
  const rules = await ctx.github.get<Array<{ type: string; parameters?: { required_status_checks?: Array<{ context: string }> } }>>('repos/{repo}/rules/branches/main')
  if (rules.status === 200) for (const r of rules.body) if (r.type === 'required_status_checks') for (const c of r.parameters?.required_status_checks ?? []) required.add(c.context)
  // 404: not protected; 403: the plan has no protection for a private repository. Anything else is no answer.
  const unanswered = [protection, rules].find((a) => ![200, 403, 404].includes(a.status))
  if (unanswered) return unknown(answered(unanswered.status, 'the required checks of main'))
  if (protection.status !== 200 && rules.status !== 200) {
    return fail(`main has no branch protection or ruleset (GitHub answered ${protection.status}; on a private repository this needs GitHub Pro, Team or Enterprise Cloud, FND-02)`)
  }
  const missing = contexts.filter((c) => !required.has(c) && ![...required].some((r) => r.endsWith(` / ${c}`) || r === c.split(' / ').pop()))
  return missing.length === 0 ? pass(`${contexts.length} security checks are required on main`) : fail(`not required on main: ${listed(missing)}`)
}

/** The latest deployment of an environment and its payload (OPS-03 step 4.8: manifest and the storage check). */
export async function latestDeployment(ctx: GateContext, environment: string): Promise<{ ok: true; sha: string; payload: Record<string, unknown>; url: string; createdAt: string } | { ok: false; result: GateResult }> {
  if (!ctx.github.available) return { ok: false, result: unknown(`GitHub: ${ctx.github.missing}`) }
  const answer = await ctx.github.get<Array<{ id: number; sha: string; payload: unknown; created_at: string; url: string }>>(`repos/{repo}/deployments?environment=${environment}&per_page=1`)
  if (answer.status !== 200) return { ok: false, result: unknown(answered(answer.status, `the ${environment} deployments`)) }
  const deployment = answer.body[0]
  if (!deployment) return { ok: false, result: unknown(`no ${environment} deployment recorded yet (OPS-03 step 4)`) }
  const payload = typeof deployment.payload === 'string' ? safeJson(deployment.payload) : deployment.payload
  return { ok: true, sha: deployment.sha, payload: (payload ?? {}) as Record<string, unknown>, url: deployment.url, createdAt: deployment.created_at }
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}

/** The jobs of the cloud-ci.yml run that built `sha` (images, scans), for G05. */
export async function buildOf(ctx: GateContext, sha: string, job: RegExp, label: string): Promise<GateResult> {
  const answer = await ctx.github.get<{ workflow_runs: Run[] }>(`repos/{repo}/actions/workflows/cloud-ci.yml/runs?head_sha=${sha}&per_page=20`)
  if (answer.status !== 200) return unknown(answered(answer.status, `the cloud-ci.yml runs of ${sha.slice(0, 9)}`))
  for (const run of answer.body.workflow_runs.filter((r) => r.status === 'completed')) {
    const jobs = await runJobs(ctx, run)
    const found = jobs?.filter((j) => job.test(j.name)) ?? []
    if (found.length === 0) continue
    return found.every((j) => j.conclusion === 'success') ? pass(`${label} passed for ${sha.slice(0, 9)}`, run.html_url) : fail(`${label} ${found.map((j) => j.conclusion).join(', ')} for ${sha.slice(0, 9)}`, run.html_url)
  }
  return unknown(`no completed cloud-ci.yml run of ${sha.slice(0, 9)} has ${label}`)
}

