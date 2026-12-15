#!/usr/bin/env bun
/**
 * GitHub deployments of the cloud services (OPS-03 step 4.8): each deploy of a release manifest to staging or
 * production is recorded as a GitHub deployment of its git SHA, with the manifest's digests, the migrations applied
 * and the `storage.ts check` result in its payload, and a status that says how it ended. The promotion check
 * (promotion-check.ts) and the migration rules (production-releases.ts) read them back.
 *
 *   bun scripts/deploy/github-deployments.ts record --manifest <file> --environment staging|production
 *       --state success|failure [--migrations-applied <n>] [--storage-check passed|failed|skipped]
 *       [--waiting <JSON list of steps>] [--log-url <url>] [--environment-url <url>]
 *   bun scripts/deploy/github-deployments.ts current --environment staging|production [--github-output <file>]
 *       The release the environment serves now (`sha=` in the file; empty before the first deploy).
 *
 * GITHUB_TOKEN (the job's, with `deployments: write`) and GITHUB_REPOSITORY come from the environment; the token is
 * never printed.
 */
import { appendFileSync } from 'node:fs'
import { readManifest, type ReleaseManifest } from './manifest.ts'

export const API_VERSION = '2022-11-28'
export const MAX_PAGES = 100

export interface GitHubApi {
  get(path: string): Promise<unknown>
  post(path: string, body: unknown): Promise<unknown>
  /** Used by drift.ts to close its issue; the deployment calls never patch. */
  patch?(path: string, body: unknown): Promise<unknown>
}

async function failure(method: string, path: string, response: Response): Promise<Error> {
  let message = ''
  try {
    message = ((await response.json()) as { message?: string }).message ?? ''
  } catch {
    // not JSON
  }
  return new Error(`${method} ${path} answered ${response.status}${message ? `: ${message}` : ''}`)
}

/** The GitHub REST API with a token; an error names the method, path, status and GitHub's message, never the token. */
export function githubApi(token: string, apiUrl = 'https://api.github.com', fetchImpl: typeof fetch = fetch): GitHubApi {
  const headers = { authorization: `Bearer ${token}`, accept: 'application/vnd.github+json', 'x-github-api-version': API_VERSION, 'user-agent': 'nexgile-cloud-deploy' }
  return {
    async get(path) {
      const response = await fetchImpl(`${apiUrl}${path}`, { headers })
      if (!response.ok) throw await failure('GET', path, response)
      return response.json()
    },
    async post(path, body) {
      const response = await fetchImpl(`${apiUrl}${path}`, { method: 'POST', headers: { ...headers, 'content-type': 'application/json' }, body: JSON.stringify(body) })
      if (!response.ok) throw await failure('POST', path, response)
      return response.json()
    },
    async patch(path, body) {
      const response = await fetchImpl(`${apiUrl}${path}`, { method: 'PATCH', headers: { ...headers, 'content-type': 'application/json' }, body: JSON.stringify(body) })
      if (!response.ok) throw await failure('PATCH', path, response)
      return response.json()
    },
  }
}

/** Every page of a list endpoint (`per_page=100`). */
export async function allPages<T>(api: Pick<GitHubApi, 'get'>, path: string): Promise<T[]> {
  const out: T[] = []
  for (let page = 1; page <= MAX_PAGES; page++) {
    const items = await api.get(`${path}${path.includes('?') ? '&' : '?'}per_page=100&page=${page}`)
    if (!Array.isArray(items)) throw new Error(`GET ${path} did not answer a list`)
    out.push(...(items as T[]))
    if (items.length < 100) return out
  }
  throw new Error(`${path}: more than ${MAX_PAGES * 100} items`)
}

export function checkRepo(repo: string): string {
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) throw new Error(`GITHUB_REPOSITORY must be owner/name (got ${JSON.stringify(repo)})`)
  return repo
}

/** What a deployment's payload holds: enough to compare a promotion with what staging ran. */
export interface DeploymentPayload {
  manifest: Pick<ReleaseManifest, 'sha' | 'images' | 'migrations'> & { web: Record<string, { indexSha256: string }>; frames?: Record<string, { indexSha256: string }> }
  migrationsApplied: number | null
  storageCheck: 'passed' | 'failed' | 'skipped'
  /** Steps the deploy skipped because they wait for other work (deploy.ts); promotion stays blocked while any do. */
  waiting?: string[]
}

export interface Deployment {
  id: number
  sha: string
  environment: string
  payload: unknown
  created_at?: string
}

export function payloadOf(manifest: ReleaseManifest, migrationsApplied: number | null, storageCheck: DeploymentPayload['storageCheck'], waiting: string[] = []): DeploymentPayload {
  const builds = (b: Record<string, { indexSha256: string }>) => Object.fromEntries(Object.entries(b).map(([env, build]) => [env, { indexSha256: build.indexSha256 }]))
  return {
    manifest: { sha: manifest.sha, images: manifest.images, migrations: manifest.migrations, web: builds(manifest.web), ...(manifest.frames ? { frames: builds(manifest.frames) } : {}) },
    migrationsApplied,
    storageCheck,
    waiting,
  }
}

export interface RecordInput {
  repo: string
  manifest: ReleaseManifest
  environment: 'staging' | 'production'
  state: 'success' | 'failure'
  migrationsApplied?: number | null
  storageCheck?: DeploymentPayload['storageCheck']
  waiting?: string[]
  logUrl?: string
  environmentUrl?: string
}

/** Creates the deployment and its status; returns the deployment's id. */
export async function recordDeployment(api: GitHubApi, input: RecordInput): Promise<number> {
  const repo = checkRepo(input.repo)
  const deployment = (await api.post(`/repos/${repo}/deployments`, {
    ref: input.manifest.sha,
    environment: input.environment,
    auto_merge: false,
    // The deploy ran after its own checks; GitHub's commit-status gate would refuse a commit whose other checks still run
    required_contexts: [],
    payload: payloadOf(input.manifest, input.migrationsApplied ?? null, input.storageCheck ?? 'skipped', input.waiting ?? []),
    description: `Release ${input.manifest.sha.slice(0, 12)} (OPS-03)`,
    production_environment: input.environment === 'production',
    transient_environment: false,
  })) as { id?: number }
  if (typeof deployment.id !== 'number') throw new Error(`POST /repos/${repo}/deployments answered no deployment id`)
  await api.post(`/repos/${repo}/deployments/${deployment.id}/statuses`, {
    state: input.state,
    ...(input.logUrl ? { log_url: input.logUrl } : {}),
    ...(input.environmentUrl ? { environment_url: input.environmentUrl } : {}),
    description: input.state === 'success' ? 'Deployed, smoke tests passed' : 'Deploy failed',
    auto_inactive: true,
  })
  return deployment.id
}

/**
 * The newest deployment of `sha` to `environment` that ever reached `success` (a later deploy marks it `inactive`,
 * which still means it ran), or null.
 */
export async function successfulDeployment(api: Pick<GitHubApi, 'get'>, repo: string, environment: string, sha: string): Promise<Deployment | null> {
  checkRepo(repo)
  if (!/^[0-9a-f]{40}$/.test(sha)) throw new Error(`not a full git sha: ${JSON.stringify(sha)}`)
  const deployments = await allPages<Deployment>(api, `/repos/${repo}/deployments?environment=${encodeURIComponent(environment)}&sha=${sha}`)
  for (const deployment of deployments) {
    const statuses = await allPages<{ state: string }>(api, `/repos/${repo}/deployments/${deployment.id}/statuses`)
    if (statuses.some(s => s.state === 'success')) return deployment
  }
  return null
}

/**
 * The release an environment serves now: its newest deployment whose newest status is `success` (a later deploy
 * makes the earlier one `inactive`), or null before the first. The staging deploy checks its migrations forward from it.
 */
export async function currentDeployment(api: Pick<GitHubApi, 'get'>, repo: string, environment: string): Promise<Deployment | null> {
  checkRepo(repo)
  const deployments = await allPages<Deployment>(api, `/repos/${repo}/deployments?environment=${encodeURIComponent(environment)}`)
  for (const deployment of deployments) {
    const statuses = await allPages<{ state: string }>(api, `/repos/${repo}/deployments/${deployment.id}/statuses`)
    if (statuses[0]?.state === 'success') return deployment
  }
  return null
}

export async function main(argv: string[], env: Record<string, string | undefined> = process.env, api?: GitHubApi, out: (line: string) => void = console.log): Promise<number> {
  const [command, ...rest] = argv
  const flags: Record<string, string> = {}
  for (let i = 0; i < rest.length; i += 2) {
    const flag = rest[i]!
    const value = rest[i + 1]
    if (!flag.startsWith('--') || value === undefined) {
      console.error(`error: ${flag} needs a value`)
      return 2
    }
    flags[flag.slice(2)] = value
  }
  if (command === 'current' && flags.environment) {
    try {
      if (!api && !env.GITHUB_TOKEN) throw new Error('GITHUB_TOKEN is not set (the job needs `permissions: deployments: read`)')
      const found = await currentDeployment(api ?? githubApi(env.GITHUB_TOKEN!, env.GITHUB_API_URL || undefined), env.GITHUB_REPOSITORY ?? '', flags.environment)
      out(found ? `${flags.environment} serves ${found.sha} (deployment ${found.id})` : `${flags.environment} has no successful deployment yet`)
      if (flags['github-output']) appendFileSync(flags['github-output'], `sha=${found?.sha ?? ''}\n`)
      return 0
    } catch (error) {
      console.error(`error: ${(error as Error).message}`)
      return 1
    }
  }
  if (command !== 'record' || !flags.manifest || !flags.environment || !flags.state) {
    console.error('usage: bun scripts/deploy/github-deployments.ts current --environment staging|production [--github-output <file>]')
    console.error('       bun scripts/deploy/github-deployments.ts record --manifest <file> --environment staging|production --state success|failure [--migrations-applied <n>] [--storage-check passed|failed|skipped] [--waiting <JSON list of steps>] [--log-url <url>] [--environment-url <url>]')
    return 2
  }
  try {
    if (flags.environment !== 'staging' && flags.environment !== 'production') throw new Error('--environment must be staging or production')
    if (flags.state !== 'success' && flags.state !== 'failure') throw new Error('--state must be success or failure')
    const storageCheck = flags['storage-check'] ?? 'skipped'
    if (!['passed', 'failed', 'skipped'].includes(storageCheck)) throw new Error('--storage-check must be passed, failed or skipped')
    const applied = flags['migrations-applied'] === undefined ? null : Number(flags['migrations-applied'])
    if (applied !== null && (!Number.isInteger(applied) || applied < 0)) throw new Error('--migrations-applied must be a whole number')
    const waiting = flags.waiting === undefined ? [] : (JSON.parse(flags.waiting) as unknown)
    if (!Array.isArray(waiting) || !waiting.every(w => typeof w === 'string')) throw new Error('--waiting must be a JSON list of step names')
    if (!api && !env.GITHUB_TOKEN) throw new Error('GITHUB_TOKEN is not set (the job needs `permissions: deployments: write`)')
    const manifest = readManifest(flags.manifest)
    const id = await recordDeployment(api ?? githubApi(env.GITHUB_TOKEN!, env.GITHUB_API_URL || undefined), {
      repo: env.GITHUB_REPOSITORY ?? '',
      manifest,
      environment: flags.environment,
      state: flags.state,
      migrationsApplied: applied,
      storageCheck: storageCheck as DeploymentPayload['storageCheck'],
      waiting: waiting as string[],
      logUrl: flags['log-url'],
      environmentUrl: flags['environment-url'],
    })
    out(`Deployment ${id}: ${manifest.sha} to ${flags.environment}, ${flags.state}`)
    return 0
  } catch (error) {
    console.error(`error: ${(error as Error).message}`)
    return 1
  }
}

if (import.meta.main) process.exit(await main(process.argv.slice(2)))
