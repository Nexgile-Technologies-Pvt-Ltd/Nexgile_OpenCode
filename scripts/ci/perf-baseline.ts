/**
 * Finds the `main` run whose trend report the current run compares with (DSK-10, docs/quality.md
 * "Trend report"). Used by the `perf-report` job of .github/workflows/test.yml:
 *
 *   bun scripts/ci/perf-baseline.ts --artifact perf-ubuntu-latest [--branch main]
 *
 * The baseline is the newest run of `--branch` that still has the artifact: the `perf-report` job
 * uploads `perf-<os>` only after its report succeeded, so a run with the artifact is a run whose
 * numbers were measured and reported. The current run (`GITHUB_RUN_ID`), runs from forks (whose
 * branch may also be called `main`) and expired artifacts are skipped.
 *
 * Writes `run-id=<id>` (empty when there is none) and `reason=<why not>` to `$GITHUB_OUTPUT`, and
 * always exits 0: no baseline is a notice in the report, never a failed job. Needs `GITHUB_TOKEN`
 * with `actions: read`, `GITHUB_REPOSITORY` and `GITHUB_API_URL` (set on every Actions runner).
 */
import { appendFileSync } from 'node:fs'

export interface ArtifactListing {
  id: number
  name: string
  expired: boolean
  created_at: string | null
  workflow_run?: {
    id?: number | null
    repository_id?: number | null
    head_repository_id?: number | null
    head_branch?: string | null
    head_sha?: string | null
  } | null
}

export type BaselinePick = { runId: number; artifactId: number; headSha: string | null; createdAt: string | null } | { runId: null; reason: string }

/** The newest usable artifact of `branch` among `artifacts` (GET /repos/{repo}/actions/artifacts?name=...). */
export function pickBaselineRun(artifacts: ArtifactListing[], options: { name: string; branch: string; currentRunId: number | null }): BaselinePick {
  const named = artifacts.filter(a => a.name === options.name)
  if (named.length === 0) return { runId: null, reason: `no run has uploaded ${options.name} yet (or every one has been deleted)` }
  const live = named.filter(a => !a.expired)
  if (live.length === 0) return { runId: null, reason: `every ${options.name} artifact has expired (they are kept 14 days)` }
  const usable = live.filter(a => {
    const run = a.workflow_run
    if (!run || typeof run.id !== 'number') return false
    if (run.head_branch !== options.branch) return false
    if (run.id === options.currentRunId) return false
    // A pull request from a fork's own `main` branch has head_branch "main" too.
    if (run.head_repository_id != null && run.repository_id != null && run.head_repository_id !== run.repository_id) return false
    return true
  })
  if (usable.length === 0) return { runId: null, reason: `no ${options.branch} run has a ${options.name} artifact that has not expired` }
  const newest = usable.reduce((best, a) => (Date.parse(a.created_at ?? '') > Date.parse(best.created_at ?? '') ? a : best))
  return { runId: newest.workflow_run!.id!, artifactId: newest.id, headSha: newest.workflow_run!.head_sha ?? null, createdAt: newest.created_at }
}

/** Lists the repository's artifacts called `name` (newest first, up to 100: enough for 14 days of runs). */
async function listArtifacts(name: string): Promise<ArtifactListing[]> {
  const api = process.env.GITHUB_API_URL || 'https://api.github.com'
  const repo = process.env.GITHUB_REPOSITORY
  const token = process.env.GITHUB_TOKEN
  if (!repo) throw new Error('GITHUB_REPOSITORY is not set')
  if (!token) throw new Error('GITHUB_TOKEN is not set')
  const url = `${api}/repos/${repo}/actions/artifacts?name=${encodeURIComponent(name)}&per_page=100`
  const response = await fetch(url, {
    headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' },
    signal: AbortSignal.timeout(60_000),
  })
  if (!response.ok) throw new Error(`GitHub answered ${response.status} ${response.statusText} for the artifact list`)
  const body = (await response.json()) as { artifacts?: ArtifactListing[] }
  return Array.isArray(body.artifacts) ? body.artifacts : []
}

export function parseBaselineArgs(argv: string[]): { artifact: string; branch: string } {
  const out = { artifact: '', branch: 'main' }
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!
    const [flag, inline] = arg.includes('=') ? [arg.slice(0, arg.indexOf('=')), arg.slice(arg.indexOf('=') + 1)] : [arg, undefined]
    const value = inline ?? argv[++i]
    if (value === undefined) throw new Error(`${flag} needs a value`)
    if (flag === '--artifact') out.artifact = value
    else if (flag === '--branch') out.branch = value
    else throw new Error(`unknown argument ${arg}`)
  }
  if (!out.artifact) throw new Error('give --artifact <name>')
  return out
}

async function main(): Promise<void> {
  const output = (key: string, value: string) => {
    const line = `${key}=${value.replace(/[\r\n]+/g, ' ')}\n`
    if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, line)
    process.stdout.write(line)
  }
  let pick: BaselinePick
  try {
    const args = parseBaselineArgs(process.argv.slice(2))
    const currentRunId = Number(process.env.GITHUB_RUN_ID) || null
    pick = pickBaselineRun(await listArtifacts(args.artifact), { name: args.artifact, branch: args.branch, currentRunId })
  } catch (error) {
    pick = { runId: null, reason: `the baseline could not be looked up (${(error as Error).message})` }
  }
  if (pick.runId === null) {
    output('run-id', '')
    output('reason', pick.reason)
  } else {
    output('run-id', String(pick.runId))
    output('reason', '')
    console.log(`Baseline: run ${pick.runId} (${pick.headSha ?? 'unknown commit'}, artifact from ${pick.createdAt ?? 'unknown time'})`)
  }
}

if (import.meta.main) await main()
