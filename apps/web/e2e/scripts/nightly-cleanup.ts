/**
 * The nightly run's cleanup (WEB-11 step 7): in the real test repository, closes the open pull
 * requests the run made and deletes the branches it pushed, so the repository does not grow. A
 * pull request is the run's when its head branch has the prefix (`nexgile/thread-`, the branches
 * the cloud threads push), lives in the test repository itself (never a fork's) and was opened at
 * or after the run's start; a branch is when it has the prefix and its last commit is at or after
 * the start, or it was the head of a pull request closed here. The default branch and protected
 * branches are never deleted. It then lists the repository again and fails naming anything of the
 * run that is still there.
 *
 *   NEXGILE_E2E_GITHUB_APP_ID=… NEXGILE_E2E_GITHUB_APP_PRIVATE_KEY="$(cat key.pem)" \
 *   bun apps/web/e2e/scripts/nightly-cleanup.ts --repo owner/name --since 2026-11-30T02:00:00Z \
 *     [--prefix nexgile/thread-] [--api https://api.github.com] [--dry-run]
 *
 * It signs in as the test GitHub App (an App JWT, then an installation token for that one
 * repository, which it masks in GitHub Actions' log) and never prints a token or the key.
 * Exit codes: 0 clean, 1 something of the run is left or a call failed, 2 a usage error.
 */
import { signAppJwt } from '../../../../infra/dev/fake-github/keys.ts'

export const DEFAULT_PREFIX = 'nexgile/thread-'
/** At most this many pull requests and branches are changed in one run. */
export const MAX_CHANGES = 200

export interface CleanupOptions {
  api: string
  repo: string
  since: Date
  prefix: string
  dryRun: boolean
  appId: string
  privateKey: string
  fetch?: typeof fetch
  log?: (line: string) => void
}

export interface CleanupReport {
  closedPulls: number[]
  deletedBranches: string[]
  /** What of the run is still in the repository after the cleanup. */
  left: string[]
}

interface Pull { number: number; created_at: string; head: { ref: string; repo: { full_name: string } | null } }
interface Branch { name: string; commit: { sha: string }; protected?: boolean }

export function parseRepo(repo: string): { owner: string; name: string } | undefined {
  const m = /^([A-Za-z0-9](?:[A-Za-z0-9-]{0,38}))\/([A-Za-z0-9._-]{1,100})$/.exec(repo)
  if (!m || m[2] === '.' || m[2] === '..') return undefined
  return { owner: m[1]!, name: m[2]! }
}

/** A prefix that names the run's branches only: at least 4 characters, ending in `-` or `/`. */
export function prefixProblem(prefix: string): string | undefined {
  if (prefix.length < 4) return 'the branch prefix must have at least 4 characters'
  if (!/[-/]$/.test(prefix)) return 'the branch prefix must end in - or /'
  if (/\s|\.\.|^\//.test(prefix)) return 'the branch prefix is not a branch name prefix'
  return undefined
}

class GitHubClient {
  private token = ''
  constructor(private readonly options: CleanupOptions) {}

  private get fetcher(): typeof fetch {
    return this.options.fetch ?? fetch
  }

  async call<T>(method: string, path: string, auth: 'app' | 'installation', body?: unknown): Promise<{ data: T; next?: string }> {
    const url = path.startsWith('http') ? path : `${this.options.api}${path}`
    // A next-page link elsewhere would get the token
    if (new URL(url).origin !== new URL(this.options.api).origin) throw new Error(`refusing to send the token to ${new URL(url).origin}`)
    const authorization = auth === 'app' ? `Bearer ${signAppJwt(this.options.privateKey, { iss: this.options.appId })}` : `Bearer ${this.token}`
    const response = await this.fetcher(url, {
      method,
      headers: { accept: 'application/vnd.github+json', 'x-github-api-version': '2022-11-28', 'user-agent': 'nexgile-web-e2e-nightly-cleanup', authorization, ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal: AbortSignal.timeout(30_000),
    })
    if (!response.ok) {
      const text = (await response.text()).slice(0, 300)
      let message = text
      try { message = (JSON.parse(text) as { message?: string }).message ?? text } catch { /* not JSON */ }
      throw new Error(`${method} ${new URL(url).pathname} answered ${response.status}: ${message}`)
    }
    const next = /<([^>]+)>;\s*rel="next"/.exec(response.headers.get('link') ?? '')?.[1]
    const data = (response.status === 204 ? undefined : await response.json()) as T
    return { data, next }
  }

  async all<T>(path: string): Promise<T[]> {
    const out: T[] = []
    let url: string | undefined = path
    for (let page = 0; url && page < 50; page++) {
      const { data, next }: { data: T[]; next?: string } = await this.call<T[]>('GET', url, 'installation')
      out.push(...data)
      url = next
    }
    return out
  }

  async signIn(owner: string, name: string): Promise<void> {
    const { data: installation } = await this.call<{ id: number }>('GET', `/repos/${owner}/${name}/installation`, 'app')
    const { data } = await this.call<{ token: string }>('POST', `/app/installations/${installation.id}/access_tokens`, 'app', { repositories: [name] })
    this.token = data.token
    if (process.env.GITHUB_ACTIONS === 'true') console.log(`::add-mask::${data.token}`)
  }
}

export async function cleanup(options: CleanupOptions): Promise<CleanupReport> {
  const log = options.log ?? (line => console.log(line))
  const repo = parseRepo(options.repo)
  if (!repo) throw new Error(`not a repository name: ${options.repo}`)
  const problem = prefixProblem(options.prefix)
  if (problem) throw new Error(problem)
  const since = options.since.getTime()
  const gh = new GitHubClient(options)
  await gh.signIn(repo.owner, repo.name)
  const base = `/repos/${repo.owner}/${repo.name}`
  const fullName = `${repo.owner}/${repo.name}`.toLowerCase()
  const { data: info } = await gh.call<{ default_branch: string }>('GET', base, 'installation')

  const ofRun = (p: Pull) => p.head.ref.startsWith(options.prefix) && p.head.repo?.full_name.toLowerCase() === fullName && Date.parse(p.created_at) >= since
  const runPulls = async () => (await gh.all<Pull>(`${base}/pulls?state=open&per_page=100`)).filter(ofRun)
  const commitTime = async (sha: string) => {
    const { data } = await gh.call<{ commit: { committer: { date: string } | null; author: { date: string } | null } }>('GET', `${base}/commits/${sha}`, 'installation')
    return Date.parse(data.commit.committer?.date ?? data.commit.author?.date ?? '')
  }
  const runBranches = async (closedHeads: Set<string>) => {
    const out: Branch[] = []
    for (const b of await gh.all<Branch>(`${base}/branches?per_page=100`)) {
      if (!b.name.startsWith(options.prefix) || b.name === info.default_branch || b.protected) continue
      if (closedHeads.has(b.name) || (await commitTime(b.commit.sha)) >= since) out.push(b)
    }
    return out
  }

  const report: CleanupReport = { closedPulls: [], deletedBranches: [], left: [] }
  const pulls = await runPulls()
  const heads = new Set(pulls.map(p => p.head.ref))
  const branches = await runBranches(heads)
  if (pulls.length + branches.length > MAX_CHANGES) throw new Error(`${pulls.length} pull requests and ${branches.length} branches match: more than ${MAX_CHANGES}, so nothing was changed (check --since and --prefix)`)
  for (const p of pulls) {
    log(`${options.dryRun ? 'Would close' : 'Closing'} pull request #${p.number} (${p.head.ref}, opened ${p.created_at})`)
    if (!options.dryRun) await gh.call('PATCH', `${base}/pulls/${p.number}`, 'installation', { state: 'closed' })
    report.closedPulls.push(p.number)
  }
  for (const b of branches) {
    log(`${options.dryRun ? 'Would delete' : 'Deleting'} branch ${b.name}`)
    if (!options.dryRun) await gh.call('DELETE', `${base}/git/refs/heads/${b.name.split('/').map(encodeURIComponent).join('/')}`, 'installation')
    report.deletedBranches.push(b.name)
  }
  if (!options.dryRun) {
    for (const p of await runPulls()) report.left.push(`pull request #${p.number} (${p.head.ref})`)
    for (const b of await runBranches(new Set())) report.left.push(`branch ${b.name}`)
  }
  log(`${options.dryRun ? 'Dry run: would close' : 'Closed'} ${report.closedPulls.length} pull request(s) and ${options.dryRun ? 'delete' : 'deleted'} ${report.deletedBranches.length} branch(es) in ${options.repo} made since ${options.since.toISOString()}.`)
  return report
}

export function parseCleanupArgs(argv: readonly string[], env: Record<string, string | undefined>): Omit<CleanupOptions, 'fetch' | 'log'> | string {
  let repo = ''
  let since = ''
  let prefix = DEFAULT_PREFIX
  let api = 'https://api.github.com'
  let dryRun = false
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!
    const value = () => {
      const v = argv[++i]
      if (v === undefined || v.startsWith('--')) throw new Error(`${a} needs a value`)
      return v
    }
    try {
      if (a === '--repo') repo = value()
      else if (a === '--since') since = value()
      else if (a === '--prefix') prefix = value()
      else if (a === '--api') api = value().replace(/\/+$/, '')
      else if (a === '--dry-run') dryRun = true
      else return `unknown argument ${a}`
    } catch (error) {
      return (error as Error).message
    }
  }
  if (!parseRepo(repo)) return '--repo owner/name is needed'
  const sinceDate = new Date(since)
  if (!since || Number.isNaN(sinceDate.getTime())) return '--since needs a date and time (ISO 8601)'
  const problem = prefixProblem(prefix)
  if (problem) return problem
  if (!/^https?:\/\/[^/\s]+/.test(api)) return '--api must be an http(s) address'
  const appId = env.NEXGILE_E2E_GITHUB_APP_ID ?? ''
  const privateKey = env.NEXGILE_E2E_GITHUB_APP_PRIVATE_KEY ?? ''
  if (!appId || !privateKey) return 'NEXGILE_E2E_GITHUB_APP_ID and NEXGILE_E2E_GITHUB_APP_PRIVATE_KEY must be set'
  return { api, repo, since: sinceDate, prefix, dryRun, appId, privateKey }
}

async function main(argv: string[]): Promise<number> {
  const options = parseCleanupArgs(argv, process.env)
  if (typeof options === 'string') {
    console.error(`nightly-cleanup: ${options}`)
    return 2
  }
  try {
    const report = await cleanup(options)
    if (report.left.length > 0) {
      console.error(`Still in ${options.repo} after the cleanup:\n${report.left.map(l => `  - ${l}`).join('\n')}`)
      return 1
    }
    return 0
  } catch (error) {
    console.error(`nightly-cleanup: ${(error as Error).message}`)
    return 1
  }
}

if (import.meta.main) process.exit(await main(process.argv.slice(2)))
