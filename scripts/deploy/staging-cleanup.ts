#!/usr/bin/env bun
/**
 * Staging clean-up (OPS-03 step 8, `cloud-staging-cleanup.yml`, daily in the `staging` GitHub environment only).
 * WEB-11's `org` teardown cannot delete an organisation on staging (deletion needs a sign-in within the last 5 minutes,
 * PLT-04) and logs its id instead, so this job deletes what the runs left:
 *
 *   bun scripts/deploy/staging-cleanup.ts --base-url https://app.<staging domain> [--dry-run]
 *
 * For every entry of `NEXGILE_STAGING_TEST_USERS` (staging-sign-in.ts; `docs-review` never) it signs the person in
 * afresh with `signIn`, lists `GET /api/v1/orgs`, and deletes through `DELETE /api/v1/orgs/:orgId` with
 * `{ confirmSlug }` every organisation that person owns whose name starts with `E2E ` and whose `createdAt` is more
 * than 24 hours old, oldest first. Only the public API, so OPS-07's deletion steps run as for any customer.
 *
 * - It refuses, before any request, a base URL that is not staging's app URL (`https://app.$NEXGILE_STAGING_DOMAIN`,
 *   infra/deploy/environments/staging.json) or the local stack on this machine.
 * - At most 200 deletions per run. The API allows a person 10 deletions an hour, so a person's 429 ends that person's
 *   turn and the rest wait for the next run (counted as left, not as failed).
 * - A `reauth_required` answer (the 5 minutes ran out) signs the person in again, once.
 * - It prints a count per person, by position in the list: no names, emails or organisation names.
 * - Without the secret it prints that it waits for the staging test accounts and exits 0. A failed sign-in or deletion
 *   exits 1, which the job reports as `failure` to OPS-04's `DriftOrCleanupFailed` ticket alert (ci-job-metric.ts).
 */
import { chromium, type Browser } from '@playwright/test'
import { createPlatformClient, PlatformApiError, type PlatformClient } from '@nexgile/platform-client'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { checkBaseUrl, NEVER_SIGNED_IN, parseTestUsers, redact, signIn, SignInError, WAITS, type StorageState, type TestUser } from './staging-sign-in.ts'

export const USAGE = 'usage: bun scripts/deploy/staging-cleanup.ts --base-url <https://app.staging…> [--dry-run]'
export const NAME_PREFIX = 'E2E '
export const MIN_AGE_MS = 24 * 3600 * 1000
export const MAX_DELETIONS = 200
const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]'])
const ENVIRONMENTS_DIR = join(import.meta.dir, '..', '..', 'infra', 'deploy', 'environments')

/** `appUrl` of infra/deploy/environments/staging.json with its `{VARIABLE}`s filled (only those it needs). */
export function stagingAppUrl(env: Record<string, string | undefined>, dir = ENVIRONMENTS_DIR): URL {
  const file = join(dir, 'staging.json')
  if (!existsSync(file)) throw new Error(`${file} not found`)
  const template = (JSON.parse(readFileSync(file, 'utf8')) as { appUrl?: unknown }).appUrl
  if (typeof template !== 'string') throw new Error(`${file} has no appUrl`)
  const missing: string[] = []
  const filled = template.replace(/\{([A-Z][A-Z0-9_]*)\}/g, (_, name: string) => {
    const value = env[name]?.trim()
    if (!value) missing.push(name)
    return value ?? ''
  })
  if (missing.length) throw new Error(`staging's appUrl needs ${missing.join(', ')} (a variable of the staging GitHub environment)`)
  if (!/^https:\/\/[a-z0-9.-]+$/.test(filled)) throw new Error(`staging's appUrl ${filled.slice(0, 100)} is not https://<host>`)
  return new URL(filled)
}

export class CleanupError extends Error {}

/** Staging's app origin from its environment file and variables, or the local stack; anything else is refused. */
export function checkStagingBaseUrl(raw: string, env: Record<string, string | undefined>, environmentsDir?: string): URL {
  const base = checkBaseUrl(raw)
  if (LOOPBACK.has(base.hostname)) return base
  let staging: URL
  try {
    staging = stagingAppUrl(env, environmentsDir)
  } catch (err) {
    throw new CleanupError(`cannot tell staging's app URL (${err instanceof Error ? err.message : String(err)}), so ${base.host} is refused`)
  }
  if (base.origin !== staging.origin) throw new CleanupError(`refusing ${base.host}: the clean-up runs against staging only (${staging.host}) or the local stack, never production`)
  return base
}

export interface OrgItem {
  id: string
  slug: string
  name: string
  createdAt: string
  role: string
}

/** The organisations to delete: owned, named `E2E …`, created more than 24 hours ago; oldest first. */
export function deletable(items: readonly OrgItem[], now: number): { remove: OrgItem[]; young: number } {
  const e2e = items.filter(o => o.role === 'owner' && o.name.startsWith(NAME_PREFIX))
  const remove = e2e.filter(o => now - Date.parse(o.createdAt) > MIN_AGE_MS).sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt))
  return { remove, young: e2e.length - remove.length }
}

/** A fetch that sends the person's cookies of the web origin, and the origin on unsafe methods as a browser does. */
export function cookieFetch(base: URL, state: StorageState, fetchImpl: typeof fetch = fetch): typeof fetch {
  const cookie = state.cookies.filter(c => c.domain.replace(/^\./, '') === base.hostname).map(c => `${c.name}=${c.value}`).join('; ')
  return (async (input: string | URL | Request, init: RequestInit = {}) => {
    const headers = new Headers(init.headers)
    headers.set('cookie', cookie)
    const method = (init.method ?? 'GET').toUpperCase()
    if (method !== 'GET' && method !== 'HEAD') headers.set('origin', base.origin)
    return fetchImpl(input, { ...init, headers, credentials: undefined, redirect: 'manual' })
  }) as typeof fetch
}

export interface PersonResult {
  deleted: number
  left: number
  young: number
  failed: number
  rateLimited: boolean
}

export interface CleanupDeps {
  signIn(base: URL, user: TestUser): Promise<StorageState>
  client(base: URL, state: StorageState): PlatformClient
  now(): number
  log(line: string): void
}

/** One person's turn: list, then delete oldest first within the run's budget. */
export async function cleanPerson(base: URL, user: TestUser, budget: { left: number }, dryRun: boolean, deps: CleanupDeps): Promise<PersonResult> {
  let client = deps.client(base, await deps.signIn(base, user))
  const { items } = (await client.call('orgs.list', {})) as { items: OrgItem[] }
  const { remove, young } = deletable(items, deps.now())
  const result: PersonResult = { deleted: 0, left: 0, young, failed: 0, rateLimited: false }
  let signedInAgain = false
  for (let i = 0; i < remove.length; i++) {
    const org = remove[i]!
    if (budget.left <= 0 || result.rateLimited) {
      result.left = remove.length - i
      break
    }
    if (dryRun) {
      result.deleted++
      budget.left--
      continue
    }
    try {
      await client.call('orgs.delete', { params: { orgId: org.id }, body: { confirmSlug: org.slug } })
      result.deleted++
      budget.left--
    } catch (err) {
      if (err instanceof PlatformApiError && err.status === 429) {
        result.rateLimited = true
        result.left = remove.length - i
        break
      }
      if (err instanceof PlatformApiError && err.code === 'reauth_required' && !signedInAgain) {
        signedInAgain = true
        client = deps.client(base, await deps.signIn(base, user))
        i--
        continue
      }
      // gone meanwhile (another run, or the person's own clean-up): nothing left to do
      if (err instanceof PlatformApiError && err.status === 404) continue
      result.failed++
      deps.log(`  a deletion failed: ${err instanceof PlatformApiError ? `${err.status} ${err.code}` : err instanceof Error ? err.message.slice(0, 200) : String(err)}`)
    }
  }
  return result
}

export async function main(argv: string[], env: Record<string, string | undefined> = process.env, overrides: Partial<CleanupDeps> & { launch?: () => Promise<Browser>; environmentsDir?: string } = {}): Promise<number> {
  const log = overrides.log ?? ((line: string) => console.log(line))
  let baseUrl = ''
  let dryRun = false
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i]!
    if (flag === '--dry-run') dryRun = true
    else if (flag === '--base-url' && argv[i + 1] !== undefined) baseUrl = argv[++i]!
    else {
      console.error(`error: unknown option ${flag.slice(0, 40)}\n${USAGE}`)
      return 2
    }
  }
  let base: URL
  try {
    if (!baseUrl) throw new CleanupError('--base-url is required')
    base = checkStagingBaseUrl(baseUrl, env, overrides.environmentsDir)
  } catch (err) {
    console.error(`error: ${err instanceof Error ? err.message : String(err)}\n${USAGE}`)
    return 2
  }
  const raw = env.NEXGILE_STAGING_TEST_USERS?.trim()
  if (!raw) {
    log(`Staging clean-up ${WAITS}`)
    return 0
  }
  let users: TestUser[]
  try {
    users = parseTestUsers(raw)
  } catch (err) {
    console.error(`error: ${err instanceof Error ? err.message : String(err)}`)
    return 1
  }
  if (env.GITHUB_ACTIONS === 'true') for (const u of users) log(`::add-mask::${u.password}`)
  const secrets = users.map(u => u.password)
  const browser = overrides.signIn ? null : await (overrides.launch ?? (() => chromium.launch()))()
  const deps: CleanupDeps = {
    signIn: overrides.signIn ?? ((b, user) => signIn(b.origin, user, { browser: browser! })),
    client: overrides.client ?? ((b, state) => createPlatformClient({ baseUrl: b.origin, auth: { type: 'cookie' }, fetch: cookieFetch(b, state), timeoutMs: 30_000 })),
    now: overrides.now ?? (() => Date.now()),
    log,
  }
  const budget = { left: MAX_DELETIONS }
  const people = users.filter(u => !NEVER_SIGNED_IN.has(u.name))
  let deleted = 0
  let problems = 0
  log(`Staging clean-up of ${base.host}${dryRun ? ' (dry run: nothing is deleted)' : ''}: organisations named "${NAME_PREFIX}…" older than 24 hours, at most ${MAX_DELETIONS}`)
  try {
    for (const [i, user] of people.entries()) {
      const who = `person ${i + 1} of ${people.length}`
      try {
        const r = await cleanPerson(base, user, budget, dryRun, deps)
        deleted += r.deleted
        problems += r.failed
        log(`${who}: ${r.deleted} ${dryRun ? 'would be deleted' : 'deleted'}, ${r.young} younger than 24 hours, ${r.left} left for the next run${r.rateLimited ? ' (the API allows 10 deletions an hour)' : ''}${r.failed ? `, ${r.failed} failed` : ''}`)
      } catch (err) {
        problems++
        const message = err instanceof PlatformApiError ? `${err.status} ${err.code}` : err instanceof SignInError || err instanceof Error ? err.message : String(err)
        log(`${who}: not cleaned: ${redact(message, secrets).slice(0, 300)}`)
      }
    }
  } finally {
    await browser?.close()
  }
  log(`${deleted} organisations ${dryRun ? 'would be deleted' : 'deleted'}${budget.left <= 0 ? ` (the run's limit of ${MAX_DELETIONS}; the rest wait for the next run)` : ''}`)
  if (problems) {
    console.error(`error: ${problems} problem${problems === 1 ? '' : 's'} (see above)`)
    return 1
  }
  return 0
}

if (import.meta.main) process.exit(await main(process.argv.slice(2)))
