/**
 * OPS-09 step 5: the monthly runbook review, run by .github/workflows/runbook-review.yml on `main`.
 *
 * - Runbooks of `docs/runbooks/` whose `last_reviewed` (front matter, runbooks.ts) is more than 90 days old open one
 *   issue titled "Runbooks due for review" (label `runbooks: review due`), listing each runbook, its owner and its
 *   last review.
 * - While that issue is open, a later run rewrites its body; it never opens a second one.
 * - When no runbook is due any more (each was reviewed and its date moved), the run closes it.
 *
 * `plan()` and `issueBody()` are pure; `main()` talks to GitHub's REST API with GITHUB_TOKEN.
 *
 *   GITHUB_TOKEN=… GITHUB_REPOSITORY=owner/repo bun scripts/runbooks/review-due.ts
 *   RUNBOOK_REVIEW_TODAY=2027-04-01   # act as if today were that day (workflow_dispatch input `today`)
 *   RUNBOOK_REVIEW_DRY_RUN=1          # print what it would do, change nothing
 */
import { resolve } from 'node:path'
import { dueForReview, readRunbooks, REVIEW_DAYS, type Runbook } from './runbooks.ts'

export const ISSUE_TITLE = 'Runbooks due for review'
export const ISSUE_LABEL = 'runbooks: review due'

export type Action = 'open' | 'update' | 'close' | 'none'

/** What to do about the review issue, given the runbooks due and the open issue (if any). */
export function plan(due: readonly Runbook[], openIssue: number | undefined): Action {
  if (due.length > 0) return openIssue === undefined ? 'open' : 'update'
  return openIssue === undefined ? 'none' : 'close'
}

/** The issue's text; each runbook links to its file on `main` of `repo` (`owner/name`). */
export function issueBody(due: readonly Runbook[], today: string, repo: string, server = 'https://github.com'): string {
  return [
    `These runbooks were last reviewed more than ${REVIEW_DAYS} days before ${today} (\`last_reviewed\` in their front matter).`,
    '',
    '| Runbook | Owner | Last reviewed |',
    '|---|---|---|',
    ...due.map((r) => `| [${r.file}](${server}/${repo}/blob/main/docs/runbooks/${r.file}) | ${r.owner} | ${r.lastReviewed} |`),
    '',
    "For each one, the owner's developer (or whoever is on call) reads it against the system as it is today: every",
    'command, query, dashboard and link still works and still says what it does. Fix what is wrong, then set',
    "`last_reviewed` to the day of the review in the runbook's front matter and in the index (docs/runbooks/README.md),",
    'in the same commit. See docs/runbooks/README.md, "Reviews".',
    '',
    'The Runbook review workflow updates this issue on the first day of each month while it is open, and closes it when',
    'no runbook is due.',
  ].join('\n')
}

export function closeComment(today: string): string {
  return `No runbook is due for review on ${today}. Closing.`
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

export async function findOpenIssue(api: Api, repo: string): Promise<number | undefined> {
  const issues = await api.get<Issue[]>(`/repos/${repo}/issues?state=open&labels=${encodeURIComponent(ISSUE_LABEL)}&per_page=100`)
  return issues.find((i) => i.title === ISSUE_TITLE && !i.pull_request)?.number
}

async function ensureLabel(api: Api, repo: string): Promise<void> {
  try {
    await api.get(`/repos/${repo}/labels/${encodeURIComponent(ISSUE_LABEL)}`)
  } catch {
    await api.send('POST', `/repos/${repo}/labels`, { name: ISSUE_LABEL, color: 'FBCA04', description: 'Opened and closed by the Runbook review workflow (OPS-09)' })
  }
}

export interface Environment {
  token: string
  repo: string
  /** YYYY-MM-DD; the workflow passes today's date in UTC unless `today` was given by hand. */
  today: string
  dryRun?: boolean
  /** The repository's root (the one this script is in unless a test gives another). */
  root?: string
}

export async function main(env: Environment, api: Api = restApi(env.token), log: (line: string) => void = console.log): Promise<Action> {
  const { runbooks, problems } = readRunbooks(env.root ?? resolve(import.meta.dir, '..', '..'))
  // A runbook without valid front matter cannot be dated; the Runbook index test fails on it in CI
  for (const problem of problems) log(`skipped: ${problem}`)
  const due = dueForReview(runbooks, env.today)
  const openIssue = await findOpenIssue(api, env.repo)
  const action = plan(due, openIssue)
  log(`${due.length} of ${runbooks.length} runbook(s) due for review on ${env.today}${due.length ? `: ${due.map((r) => r.file).join(', ')}` : ''}; open issue: ${openIssue ? `#${openIssue}` : 'none'}; action: ${action}${env.dryRun ? ' (dry run)' : ''}`)
  if (env.dryRun || action === 'none') return action

  const body = issueBody(due, env.today, env.repo, process.env.GITHUB_SERVER_URL || undefined)
  if (action === 'open') {
    await ensureLabel(api, env.repo)
    const created = await api.send<Issue>('POST', `/repos/${env.repo}/issues`, { title: ISSUE_TITLE, body, labels: [ISSUE_LABEL] })
    log(`Opened #${created.number}`)
  } else if (action === 'update') {
    await api.send('PATCH', `/repos/${env.repo}/issues/${openIssue}`, { body })
    log(`Updated #${openIssue}`)
  } else {
    await api.send('POST', `/repos/${env.repo}/issues/${openIssue}/comments`, { body: closeComment(env.today) })
    await api.send('PATCH', `/repos/${env.repo}/issues/${openIssue}`, { state: 'closed', state_reason: 'completed' })
    log(`Closed #${openIssue}`)
  }
  return action
}

if (import.meta.main) {
  const required = (name: string): string => {
    const value = process.env[name]
    if (!value) throw new Error(`${name} is not set`)
    return value
  }
  await main({
    token: required('GITHUB_TOKEN'),
    repo: required('GITHUB_REPOSITORY'),
    today: process.env.RUNBOOK_REVIEW_TODAY || new Date().toISOString().slice(0, 10),
    dryRun: process.env.RUNBOOK_REVIEW_DRY_RUN === '1',
  })
}
