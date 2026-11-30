/**
 * The weekly expiry issue of OPS-16 (docs/cloud/feature-flags.md): run by .github/workflows/flag-expiry.yml every
 * Monday on `main`.
 *
 * - Flags in src/flags/registry.ts whose `expires` has passed open one issue titled "Feature flags past their expiry"
 *   (label `flags: expired`), listing each flag, its owner and its expiry, and assigned to the owners.
 * - While that issue is open, a later run rewrites its body and adds new owners to it; it never opens a second one.
 * - When no flag is past its expiry any more (the flags were removed or their expiry moved), the run closes it.
 *
 * `plan()` is pure; the rest talks to GitHub's REST API with GITHUB_TOKEN.
 *
 *   GITHUB_TOKEN=… GITHUB_REPOSITORY=owner/repo bun apps/platform-api/scripts/flag-expiry.ts
 *   FLAG_EXPIRY_TODAY=2027-06-01   # act as if today were that day (workflow_dispatch input `today`)
 *   FLAG_EXPIRY_DRY_RUN=1          # print what it would do, change nothing
 */
import { expiredFlags, FLAGS, type FlagDefinition } from '../src/flags/registry.ts'

export const ISSUE_TITLE = 'Feature flags past their expiry'
export const ISSUE_LABEL = 'flags: expired'

export type Action = 'open' | 'update' | 'close' | 'none'

/** What to do about the expiry issue, given the expired flags and the open issue (if any). */
export function plan(expired: readonly FlagDefinition[], openIssue: number | undefined): Action {
  if (expired.length > 0) return openIssue === undefined ? 'open' : 'update'
  return openIssue === undefined ? 'none' : 'close'
}

/** The owners of the expired flags, once each, in the order of the registry. */
export function ownersOf(expired: readonly FlagDefinition[]): string[] {
  return [...new Set(expired.map((f) => f.owner))]
}

export function issueBody(expired: readonly FlagDefinition[], today: string): string {
  const rows = expired.map((f) => `| \`${f.key}\` | ${f.expires} | @${f.owner} | ${f.description.replace(/\|/g, '\\|')} |`)
  return [
    `These feature flags were past their \`expires\` date on ${today} (apps/platform-api/src/flags/registry.ts).`,
    '',
    '| Flag | Expired | Owner | What it gates |',
    '|---|---|---|---|',
    ...rows,
    '',
    'For each one, its owner either removes it (the rollout is over: delete it from `FLAGS` and `FLAG_KEYS`, its gates, its',
    '`useFlag` calls and its section of docs/runbooks/kill-switches.md) or moves `expires` with a reason, at most',
    '180 days after `created`. See docs/cloud/feature-flags.md.',
    '',
    'The Flag expiry workflow updates this issue every Monday while it is open and closes it when no flag is past its expiry.',
  ].join('\n')
}

export function closeComment(today: string): string {
  return `No feature flag is past its expiry on ${today}. Closing.`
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
    await api.send('POST', `/repos/${repo}/labels`, { name: ISSUE_LABEL, color: 'FBCA04', description: 'Opened and closed by the Flag expiry workflow (OPS-16)' })
  }
}

export interface Environment {
  token: string
  repo: string
  /** YYYY-MM-DD; the workflow passes today's date in UTC unless `today` was given by hand. */
  today: string
  dryRun?: boolean
  flags?: readonly FlagDefinition[]
}

export async function main(env: Environment, api: Api = restApi(env.token), log: (line: string) => void = console.log): Promise<Action> {
  const expired = expiredFlags(env.today, env.flags ?? FLAGS)
  const openIssue = await findOpenIssue(api, env.repo)
  const action = plan(expired, openIssue)
  log(`${expired.length} flag(s) past their expiry on ${env.today}${expired.length ? `: ${expired.map((f) => f.key).join(', ')}` : ''}; open issue: ${openIssue ? `#${openIssue}` : 'none'}; action: ${action}${env.dryRun ? ' (dry run)' : ''}`)
  if (env.dryRun || action === 'none') return action

  const body = issueBody(expired, env.today)
  // Assigned in a second call: GitHub refuses the whole issue when one assignee cannot be assigned, and ignores them here.
  const assign = (n: number) => api.send('POST', `/repos/${env.repo}/issues/${n}/assignees`, { assignees: ownersOf(expired) })
  if (action === 'open') {
    await ensureLabel(api, env.repo)
    const created = await api.send<Issue>('POST', `/repos/${env.repo}/issues`, { title: ISSUE_TITLE, body, labels: [ISSUE_LABEL] })
    await assign(created.number)
    log(`Opened #${created.number}`)
  } else if (action === 'update') {
    await api.send('PATCH', `/repos/${env.repo}/issues/${openIssue}`, { body })
    await assign(openIssue!)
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
    today: process.env.FLAG_EXPIRY_TODAY || new Date().toISOString().slice(0, 10),
    dryRun: process.env.FLAG_EXPIRY_DRY_RUN === '1',
  })
}
