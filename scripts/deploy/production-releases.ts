#!/usr/bin/env bun
/**
 * The git SHAs this repository has deployed to production (OPS-03 step 5): every GitHub deployment of the
 * `production` environment that has a `success` status, so the `migrations` job of cloud-ci.yml can confirm that
 * a `-- contract: <sha>` line names a release already in production (`migrate verify --production-releases`).
 * A superseded deployment is marked `inactive` by GitHub, so the statuses are searched, not only the latest.
 *
 *   GITHUB_TOKEN=… GITHUB_REPOSITORY=owner/name bun scripts/deploy/production-releases.ts --out releases.json
 *
 * Writes `{ "environment": "production", "releases": ["<sha>", …], "deployments": <n>, "fetchedAt": "…" }`.
 * Any API error fails the run (exit 1), so a missing permission never reads as "nothing in production". The token
 * needs `deployments: read`; it is never printed.
 */
import { writeFileSync } from 'node:fs'

export const ENVIRONMENT = 'production'
/** At most this many pages of 100 deployments are read (10,000 deployments); more fails loudly. */
export const MAX_PAGES = 100

export interface Deployment {
  id: number
  sha: string
  environment?: string
}

export interface DeploymentStatus {
  state: string
}

export type Get = (path: string) => Promise<unknown>

/** A GET against the GitHub REST API with the token; throws with the status and GitHub's message on failure. */
export function githubGet(token: string, apiUrl = 'https://api.github.com', fetchImpl: typeof fetch = fetch): Get {
  return async (path) => {
    const response = await fetchImpl(`${apiUrl}${path}`, {
      headers: { authorization: `Bearer ${token}`, accept: 'application/vnd.github+json', 'x-github-api-version': '2022-11-28', 'user-agent': 'nexgile-cloud-ci' },
    })
    if (!response.ok) {
      let message = ''
      try {
        message = ((await response.json()) as { message?: string }).message ?? ''
      } catch {
        // not JSON
      }
      throw new Error(`GET ${path} answered ${response.status}${message ? `: ${message}` : ''}`)
    }
    return response.json()
  }
}

/** Every page of a list endpoint (`per_page=100`). */
async function allPages<T>(get: Get, path: string): Promise<T[]> {
  const out: T[] = []
  for (let page = 1; page <= MAX_PAGES; page++) {
    const sep = path.includes('?') ? '&' : '?'
    const items = await get(`${path}${sep}per_page=100&page=${page}`)
    if (!Array.isArray(items)) throw new Error(`GET ${path} did not answer a list`)
    out.push(...(items as T[]))
    if (items.length < 100) return out
  }
  throw new Error(`${path}: more than ${MAX_PAGES * 100} items; raise MAX_PAGES`)
}

/** The distinct SHAs, in the order GitHub lists their deployments (newest first), with a success status. */
export async function productionReleases(get: Get, repo: string, environment = ENVIRONMENT): Promise<{ releases: string[]; deployments: number }> {
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) throw new Error(`GITHUB_REPOSITORY must be owner/name (got ${JSON.stringify(repo)})`)
  const deployments = await allPages<Deployment>(get, `/repos/${repo}/deployments?environment=${encodeURIComponent(environment)}`)
  const releases: string[] = []
  for (const deployment of deployments) {
    if (!/^[0-9a-f]{40}$/.test(deployment.sha)) throw new Error(`deployment ${deployment.id} has sha ${JSON.stringify(deployment.sha)}, not a full git sha`)
    if (releases.includes(deployment.sha)) continue
    const statuses = await allPages<DeploymentStatus>(get, `/repos/${repo}/deployments/${deployment.id}/statuses`)
    if (statuses.some((s) => s.state === 'success')) releases.push(deployment.sha)
  }
  return { releases, deployments: deployments.length }
}

export async function main(argv: string[], env: Record<string, string | undefined> = process.env, get?: Get): Promise<number> {
  const outAt = argv.indexOf('--out')
  const out = outAt >= 0 ? argv[outAt + 1] : undefined
  if (!out) {
    console.error('usage: bun scripts/deploy/production-releases.ts --out <file>  (GITHUB_TOKEN and GITHUB_REPOSITORY from the environment)')
    return 2
  }
  const token = env.GITHUB_TOKEN
  const repo = env.GITHUB_REPOSITORY ?? ''
  if (!token && !get) {
    console.error('error: GITHUB_TOKEN is not set (the job needs `permissions: deployments: read`)')
    return 1
  }
  try {
    const result = await productionReleases(get ?? githubGet(token!, env.GITHUB_API_URL || undefined), repo)
    writeFileSync(out, `${JSON.stringify({ environment: ENVIRONMENT, releases: result.releases, deployments: result.deployments, fetchedAt: new Date().toISOString() }, null, 2)}\n`)
    console.log(`${result.releases.length} release${result.releases.length === 1 ? '' : 's'} deployed to ${ENVIRONMENT} (${result.deployments} deployment${result.deployments === 1 ? '' : 's'} read), written to ${out}`)
    return 0
  } catch (err) {
    console.error(`error: ${(err as Error).message}`)
    return 1
  }
}

if (import.meta.main) process.exit(await main(process.argv.slice(2)))
