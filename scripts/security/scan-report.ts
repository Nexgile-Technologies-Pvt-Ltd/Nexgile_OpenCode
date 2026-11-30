/**
 * The `report` job of .github/workflows/security.yml (OPS-05 step 2): after the nightly run on `main` (or a
 * manual run on `main`), keeps one issue titled "Security scan findings" (label `security: scan`) up to date.
 *
 * - Findings, or a job that failed without writing any (its tool did not run), and no open issue: open it.
 * - An open issue and something new: rewrite its list and comment with the new entries.
 * - An open issue and some entries gone, nothing new: rewrite its list without a comment.
 * - Nothing found and every job passed: comment and close the issue.
 *
 * The issue shows only the job, the rule and the file of each finding (scripts/security/findings.ts), never
 * a secret or a matched line. The decision is the pure function `decide()`; the rest talks to GitHub.
 *
 *   GITHUB_TOKEN=… GITHUB_REPOSITORY=owner/repo SCAN_JOB_RESULTS='{"sast":{"result":"success"},…}' \
 *     bun scripts/security/scan-report.ts <findings-dir>
 *   SCAN_REPORT_DRY_RUN=1   # print what it would do, change nothing
 */

import { existsSync, readdirSync, statSync } from 'fs'
import { join } from 'path'
import { type Finding, findingKey, findingsTable, isJob, JOBS, normalise, readFindings } from './findings'

export const ISSUE_TITLE = 'Security scan findings'
export const ISSUE_LABEL = 'security: scan'
const KEYS_MARKER = 'security-scan-keys'

export type Action = 'open' | 'update' | 'edit' | 'close' | 'none'

/** Every findings file under `dir` (artifacts download into one folder per job). */
export function collectFindings(dir: string): Finding[] {
  if (!existsSync(dir)) return []
  const found: Finding[] = []
  const walk = (path: string) => {
    for (const name of readdirSync(path).sort()) {
      const child = join(path, name)
      if (statSync(child).isDirectory()) walk(child)
      else if (name.endsWith('.json')) found.push(...readFindings(child))
    }
  }
  walk(dir)
  return normalise(found)
}

/** A job that did not pass and wrote no finding is listed too: its tool did not run, so nothing was checked. */
export function withFailedJobs(findings: Finding[], results: Record<string, { result?: string }>): Finding[] {
  const extra: Finding[] = []
  for (const [job, { result }] of Object.entries(results)) {
    if (!isJob(job) || result === 'success' || result === 'skipped') continue
    if (!findings.some(f => f.job === job)) extra.push({ job, rule: `job ${result ?? 'did not finish'}`, file: '(see the run)' })
  }
  return normalise([...findings, ...extra])
}

/** The keys an earlier report wrote into the issue body, or [] when it has none. */
export function keysInBody(body: string | null | undefined): string[] {
  const match = (body ?? '').match(new RegExp(`<!-- ${KEYS_MARKER}: (\\[.*?\\]) -->`, 's'))
  if (!match) return []
  try {
    const keys = JSON.parse(match[1]!) as unknown
    return Array.isArray(keys) ? keys.filter((k): k is string => typeof k === 'string') : []
  } catch {
    return []
  }
}

export interface Decision {
  action: Action
  /** Entries not in the open issue yet. */
  fresh: Finding[]
}

export function decide(current: Finding[], openIssue: { keys: string[] } | undefined): Decision {
  const keys = new Set(current.map(findingKey))
  if (current.length === 0) return { action: openIssue ? 'close' : 'none', fresh: [] }
  if (!openIssue) return { action: 'open', fresh: current }
  const previous = new Set(openIssue.keys)
  const fresh = current.filter(f => !previous.has(findingKey(f)))
  if (fresh.length > 0) return { action: 'update', fresh }
  const same = previous.size === keys.size && [...previous].every(k => keys.has(k))
  return { action: same ? 'none' : 'edit', fresh: [] }
}

export interface RunInfo {
  url: string
  sha: string
}

export function issueBody(findings: Finding[], run: RunInfo): string {
  const counts = JOBS.map(job => [job, findings.filter(f => f.job === job).length] as const).filter(([, n]) => n > 0)
  return [
    `The security scans of \`main\` (\`.github/workflows/security.yml\`) report the entries below. Last run: ${run.url} (commit ${run.sha}).`,
    '',
    counts.map(([job, n]) => `- **${job}**: ${n}`).join('\n'),
    '',
    findingsTable(findings, 150),
    '',
    'Each finding gets one record in the private tracker and is fixed under the deadlines of `docs/security/vulnerability-management.md`, or gets an exception there. This list holds only the job, the rule and the file: read the details in the run, never copy a secret or a payload into this issue. The list is rewritten after each nightly run, and the issue closes itself after a run with no findings.',
    '',
    `<!-- ${KEYS_MARKER}: ${JSON.stringify(findings.map(findingKey))} -->`,
  ].join('\n')
}

export function freshComment(fresh: Finding[], run: RunInfo): string {
  return [`New since the last report (${run.url}, commit ${run.sha}):`, '', findingsTable(fresh, 100)].join('\n')
}

export function closeComment(run: RunInfo): string {
  return `The run ${run.url} (commit ${run.sha}) found nothing and every scan job passed. Closing.`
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
  return { get: path => call('GET', path), send: (method, path, body) => call(method, path, body) }
}

interface Issue {
  number: number
  title: string
  body?: string | null
  pull_request?: unknown
}

export async function findOpenIssue(api: Api, repo: string): Promise<Issue | undefined> {
  const issues = await api.get<Issue[]>(`/repos/${repo}/issues?state=open&labels=${encodeURIComponent(ISSUE_LABEL)}&per_page=100`)
  return issues.find(i => i.title === ISSUE_TITLE && !i.pull_request)
}

async function ensureLabel(api: Api, repo: string): Promise<void> {
  try {
    await api.get(`/repos/${repo}/labels/${encodeURIComponent(ISSUE_LABEL)}`)
  } catch {
    await api.send('POST', `/repos/${repo}/labels`, { name: ISSUE_LABEL, color: 'B60205', description: 'Opened and updated by the nightly security scans (OPS-05)' })
  }
}

export interface Environment {
  repo: string
  findingsDir: string
  jobResults: Record<string, { result?: string }>
  run: RunInfo
  dryRun?: boolean
  print?: (line: string) => void
}

export async function main(env: Environment, api: Api): Promise<Action> {
  const print = env.print ?? console.log
  const current = withFailedJobs(collectFindings(env.findingsDir), env.jobResults)
  const issue = await findOpenIssue(api, env.repo)
  const { action, fresh } = decide(current, issue ? { keys: keysInBody(issue.body) } : undefined)
  print(`${current.length} entries; open issue: ${issue ? `#${issue.number}` : 'none'}; action: ${action}${env.dryRun ? ' (dry run)' : ''}`)
  if (env.dryRun || action === 'none') return action

  if (action === 'open') {
    await ensureLabel(api, env.repo)
    const created = await api.send<Issue>('POST', `/repos/${env.repo}/issues`, { title: ISSUE_TITLE, body: issueBody(current, env.run), labels: [ISSUE_LABEL] })
    print(`Opened #${created.number}`)
  } else if (action === 'update' || action === 'edit') {
    await api.send('PATCH', `/repos/${env.repo}/issues/${issue!.number}`, { body: issueBody(current, env.run) })
    if (action === 'update') await api.send('POST', `/repos/${env.repo}/issues/${issue!.number}/comments`, { body: freshComment(fresh, env.run) })
    print(`Updated #${issue!.number}${action === 'update' ? ` with ${fresh.length} new` : ''}`)
  } else if (action === 'close') {
    await api.send('POST', `/repos/${env.repo}/issues/${issue!.number}/comments`, { body: closeComment(env.run) })
    await api.send('PATCH', `/repos/${env.repo}/issues/${issue!.number}`, { state: 'closed', state_reason: 'completed' })
    print(`Closed #${issue!.number}`)
  }
  return action
}

if (import.meta.main) {
  const required = (name: string): string => {
    const value = process.env[name]
    if (!value) throw new Error(`${name} is not set`)
    return value
  }
  const repo = required('GITHUB_REPOSITORY')
  const findingsDir = process.argv[2]
  if (!findingsDir) throw new Error('usage: bun scripts/security/scan-report.ts <findings-dir>')
  await main(
    {
      repo,
      findingsDir,
      jobResults: JSON.parse(required('SCAN_JOB_RESULTS')) as Record<string, { result?: string }>,
      run: { url: `${process.env.GITHUB_SERVER_URL ?? 'https://github.com'}/${repo}/actions/runs/${process.env.GITHUB_RUN_ID ?? ''}`, sha: process.env.GITHUB_SHA ?? '' },
      dryRun: process.env.SCAN_REPORT_DRY_RUN === '1',
    },
    restApi(required('GITHUB_TOKEN')),
  )
}
