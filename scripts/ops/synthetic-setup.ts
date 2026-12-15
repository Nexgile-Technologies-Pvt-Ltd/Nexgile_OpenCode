#!/usr/bin/env bun
/**
 * What the synthetic checks sign in to (OPS-04 step 6): the organisation `nexgile-synthetic` and its workspace
 * `synthetic-ping`, made once per environment as the environment's synthetic person, through the public API. It is
 * idempotent: run twice, it makes them once and prints the same ids both times.
 *
 *   bun run scripts/ops/synthetic-setup.ts --env local|staging|production
 *
 * - The person: NEXGILE_SYNTHETIC_USER, JSON `{ "email": "...", "password": "..." }` (staging's `synthetic` test
 *   account of OPS-03; production's person that Aryan arranges, #580 D). Locally it may be left out: the development
 *   sign-in takes any email, and `synthetic@nexgile.test` is used.
 * - Signing in: locally the development sign-in; on staging and production OPS-03's `signIn` of
 *   scripts/deploy/staging-sign-in.ts (through the real sign-in page), as infra/tests/pentest/seed-staging.ts does.
 * - The web origin: `appUrl` of infra/deploy/environments/<env>.json with its `{VARIABLE}`s from the environment
 *   (NEXGILE_STAGING_DOMAIN, NEXGILE_PRODUCTION_DOMAIN); locally http://localhost:${NEXGILE_DEV_WEB_PORT:-5180}.
 * - Steps: accept the current legal documents (OPS-14) as the person would; the organisation (`POST /api/v1/orgs`,
 *   PLT-04) when the person has none with the slug; then the workspace (`POST /api/v1/orgs/:orgId/workspaces`, PLT-07)
 *   with the smallest resource class, on the repository NEXGILE_SYNTHETIC_REPOSITORY (`owner/name`), or the one
 *   repository the organisation's GitHub App installations give. A workspace needs a repository, so until the GitHub
 *   App is installed for the organisation (its Settings > Git, as its owner: this person) the run stops and says so.
 *
 * Exit codes: 0 both exist (their ids printed, also as NEXGILE_SYNTHETIC_ORG_ID and NEXGILE_SYNTHETIC_WORKSPACE_ID
 * lines); 3 waits for the GitHub App or the repository (what to do printed); 1 the API or the sign-in failed; 2 usage
 * or settings. It prints no cookie, password or token.
 */
import { parseArgs } from 'node:util'
import { createIdempotencyKey, createPlatformClient, paginate, type PlatformClient, type Repository, type Workspace } from '@nexgile/platform-client'
import { appUrlOf } from '../../infra/observability/synthetics/checks.ts'
import { signIn as devSignIn } from '../../infra/tests/isolation/helpers/http.ts'
import { cookieHeaderFromStorageState, loadStagingSignIn } from '../../infra/tests/pentest/seed-staging.ts'

export const ENVS = ['local', 'staging', 'production'] as const
export type SetupEnv = (typeof ENVS)[number]
export const ORG_SLUG = 'nexgile-synthetic'
export const ORG_NAME = 'Nexgile synthetic checks'
export const WORKSPACE_NAME = 'synthetic-ping'
export const RESOURCE_CLASS = 'small'
export const LOCAL_EMAIL = 'synthetic@nexgile.test'
export const CLIENT_NAME = 'synthetic-setup/1'
export const USAGE = 'usage: bun run scripts/ops/synthetic-setup.ts --env local|staging|production'

export class SetupError extends Error {
  override readonly name = 'SetupError'
  constructor(
    message: string,
    readonly exitCode: 1 | 2 | 3 = 1,
  ) {
    super(message)
  }
}

/** What the setup asks of the API, as the signed-in person (the real one is `platformApi`; the tests fake it). */
export interface SetupApi {
  orgs(): Promise<Array<{ id: string; slug: string }>>
  createOrg(body: { name: string; slug: string }): Promise<{ id: string; slug: string }>
  installations(orgId: string): Promise<Array<{ id: string; provider: string; suspended: boolean; accountLogin: string }>>
  repositories(orgId: string, installationId: string): Promise<Array<{ id: string; fullName: string }>>
  workspaces(orgId: string): Promise<Array<{ id: string; name: string; resourceClass: string }>>
  createWorkspace(orgId: string, body: { name: string; repositoryIds: string[]; resourceClass: typeof RESOURCE_CLASS }): Promise<{ id: string; name: string }>
}

export interface SetupResult {
  orgId: string
  workspaceId: string | null
  /** Set when the run stops for a person's step (exit 3). */
  waits: string | null
}

/** The organisation, then the workspace: each found first, made only when missing. `say` gets one line per step. */
export async function setup(api: SetupApi, options: { repository?: string; baseUrl: string; say: (line: string) => void }): Promise<SetupResult> {
  const say = options.say
  let org = (await api.orgs()).find((o) => o.slug === ORG_SLUG)
  if (org) say(`organisation ${ORG_SLUG}: exists, ${org.id}`)
  else {
    org = await api.createOrg({ name: ORG_NAME, slug: ORG_SLUG })
    say(`organisation ${ORG_SLUG}: created, ${org.id}`)
  }
  const done = (workspaceId: string | null, waits: string | null): SetupResult => ({ orgId: org.id, workspaceId, waits })

  const existing = (await api.workspaces(org.id)).find((w) => w.name === WORKSPACE_NAME)
  if (existing) {
    say(`workspace ${WORKSPACE_NAME}: exists, ${existing.id} (resource class ${existing.resourceClass})`)
    return done(existing.id, null)
  }

  const wanted = options.repository?.trim().toLowerCase() || null
  const account = wanted?.split('/')[0] ?? null
  const installations = (await api.installations(org.id)).filter((i) => i.provider === 'github' && !i.suspended && (account === null || i.accountLogin.toLowerCase() === account))
  if (installations.length === 0) {
    return done(
      null,
      `the workspace waits for the GitHub App: sign in to ${options.baseUrl} as the synthetic person, open ${ORG_SLUG}'s Settings > Git and install the App on ${account ?? 'the GitHub account that holds the synthetic repository'}; then run this again`,
    )
  }
  const repositories = (await Promise.all(installations.map((i) => api.repositories(org.id, i.id)))).flat()
  const repository = wanted ? repositories.find((r) => r.fullName.toLowerCase() === wanted) : repositories.length === 1 ? repositories[0] : undefined
  if (!repository) {
    if (!wanted && repositories.length > 1) throw new SetupError(`the installations give ${repositories.length} repositories: name the synthetic one in NEXGILE_SYNTHETIC_REPOSITORY (owner/name)`, 2)
    return done(null, `the workspace waits for ${wanted ?? 'a repository'} in the GitHub App's repository selection on GitHub; then run this again`)
  }
  const workspace = await api.createWorkspace(org.id, { name: WORKSPACE_NAME, repositoryIds: [repository.id], resourceClass: RESOURCE_CLASS })
  say(`workspace ${WORKSPACE_NAME}: created, ${workspace.id} (resource class ${RESOURCE_CLASS}, on ${repository.fullName})`)
  return done(workspace.id, null)
}

/** The person: NEXGILE_SYNTHETIC_USER, or locally the default development address. */
export function syntheticUser(env: SetupEnv, vars: Record<string, string | undefined>): { email: string; password: string | null } {
  const raw = vars.NEXGILE_SYNTHETIC_USER?.trim()
  if (!raw) {
    if (env === 'local') return { email: LOCAL_EMAIL, password: null }
    throw new SetupError(`--env ${env} needs NEXGILE_SYNTHETIC_USER: JSON {"email": "...", "password": "..."} (the synthetic person, #580 D)`, 2)
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    throw new SetupError('NEXGILE_SYNTHETIC_USER is not JSON (expected {"email": "...", "password": "..."})', 2)
  }
  const { email, password } = (parsed ?? {}) as { email?: unknown; password?: unknown }
  if (typeof email !== 'string' || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email.trim())) throw new SetupError('NEXGILE_SYNTHETIC_USER has no usable "email"', 2)
  if (env !== 'local' && (typeof password !== 'string' || password.length === 0)) throw new SetupError('NEXGILE_SYNTHETIC_USER has no "password"', 2)
  return { email: email.trim().toLowerCase(), password: typeof password === 'string' ? password : null }
}

/** The environment's web origin: `appUrl` of its deploy settings (checks.ts's `appUrlOf`); locally the dev web port. */
export function baseUrlOf(env: SetupEnv, vars: Record<string, string | undefined>, dir?: string): string {
  if (env === 'local') {
    const port = vars.NEXGILE_DEV_WEB_PORT?.trim() || '5180'
    if (!/^\d{2,5}$/.test(port)) throw new SetupError('NEXGILE_DEV_WEB_PORT must be a port number', 2)
    return `http://localhost:${port}`
  }
  try {
    return appUrlOf(env, vars, dir)
  } catch (err) {
    throw new SetupError(err instanceof Error ? err.message : String(err), 2)
  }
}

const UNSAFE = new Set(['POST', 'PUT', 'PATCH', 'DELETE'])

/** A fetch that sends the person's cookie, and the web origin on unsafe methods, as a browser does (PLT-01). */
function cookieFetch(cookie: string, origin: string): typeof fetch {
  return (async (input: string | URL | Request, init: RequestInit = {}) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
    const headers = new Headers(init.headers)
    headers.set('cookie', cookie)
    if (UNSAFE.has((init.method ?? 'GET').toUpperCase())) headers.set('origin', origin)
    const { credentials: _credentials, ...rest } = init
    return fetch(url, { ...rest, headers, redirect: 'manual' })
  }) as typeof fetch
}

async function all<T>(items: AsyncIterable<unknown>): Promise<T[]> {
  const out: T[] = []
  for await (const item of items) out.push(item as T)
  return out
}

/** The real API, as the person of `cookie`, after accepting the current legal documents (OPS-14) as they would. */
export async function platformApi(baseUrl: string, cookie: string): Promise<SetupApi> {
  const c: PlatformClient = createPlatformClient({ baseUrl, auth: { type: 'cookie' }, fetch: cookieFetch(cookie, new URL(baseUrl).origin), clientName: CLIENT_NAME, timeoutMs: 30_000 })
  const legal = await c.call('legal.required', {})
  if (legal.required.length > 0) {
    c.setCsrfToken(legal.csrfToken)
    await c.call('legal.accept', { body: legal.required.map(({ document, version }) => ({ document, version })) })
  }
  const me = await c.call('me.get', {})
  c.setCsrfToken(me.csrfToken)
  return {
    orgs: async () => (await c.call('orgs.list', {})).items.map(({ id, slug }) => ({ id, slug })),
    createOrg: async (body) => {
      const { org } = await c.call('orgs.create', { body }, { idempotencyKey: createIdempotencyKey() })
      return { id: org.id, slug: org.slug }
    },
    installations: async (orgId) => (await c.call('git.installations.list', { params: { orgId } })).items,
    repositories: async (orgId, installationId) => (await all<Repository>(paginate(c, 'repositories.list', { params: { orgId }, query: { installationId, limit: 100 } }))).map(({ id, fullName }) => ({ id, fullName })),
    workspaces: async (orgId) => (await all<Workspace>(paginate(c, 'workspaces.list', { params: { orgId }, query: { limit: 100 } }))).map(({ id, name, resourceClass }) => ({ id, name, resourceClass })),
    createWorkspace: async (orgId, body) => {
      const { workspace } = await c.call('workspaces.create', { params: { orgId }, body }, { idempotencyKey: createIdempotencyKey() })
      return { id: workspace.id, name: workspace.name }
    },
  }
}

export interface MainIo {
  env: Record<string, string | undefined>
  out: (line: string) => void
  err: (line: string) => void
  /** The person's `Cookie` header; the default signs in as the environment requires. */
  signIn?: (env: SetupEnv, baseUrl: string, person: { email: string; password: string | null }) => Promise<string>
  api?: (baseUrl: string, cookie: string) => Promise<SetupApi>
}

async function defaultSignIn(env: SetupEnv, baseUrl: string, person: { email: string; password: string | null }): Promise<string> {
  if (env === 'local') return (await devSignIn({ name: 'local', web: baseUrl, local: true }, person.email)).cookie
  let signIn: Awaited<ReturnType<typeof loadStagingSignIn>>
  try {
    signIn = await loadStagingSignIn()
  } catch (err) {
    throw new SetupError(err instanceof Error ? err.message : String(err), 2)
  }
  let state: unknown
  try {
    state = await signIn(baseUrl, { email: person.email, password: person.password ?? '' })
  } catch (err) {
    // Not the error's text: a sign-in library may put the form's values in it
    throw new SetupError(`${person.email} could not sign in on ${baseUrl} (${err instanceof Error ? err.name : 'error'}); check the account on the account server`)
  }
  return cookieHeaderFromStorageState(state, baseUrl)
}

export async function main(argv: string[], io: MainIo): Promise<number> {
  let env: SetupEnv
  try {
    const { values } = parseArgs({ args: argv, options: { env: { type: 'string' } }, strict: true, allowPositionals: false })
    if (!values.env || !(ENVS as readonly string[]).includes(values.env)) throw new Error('--env is required')
    env = values.env as SetupEnv
  } catch {
    io.err(USAGE)
    return 2
  }
  try {
    const person = syntheticUser(env, io.env)
    const baseUrl = baseUrlOf(env, io.env)
    io.out(`synthetic setup on ${env} (${baseUrl}) as ${person.email}`)
    const cookie = await (io.signIn ?? defaultSignIn)(env, baseUrl, person)
    const api = await (io.api ?? platformApi)(baseUrl, cookie)
    const result = await setup(api, { baseUrl, say: io.out, ...(io.env.NEXGILE_SYNTHETIC_REPOSITORY ? { repository: io.env.NEXGILE_SYNTHETIC_REPOSITORY } : {}) })
    io.out(`NEXGILE_SYNTHETIC_ORG_ID=${result.orgId}`)
    if (result.waits) {
      io.out(result.waits)
      return 3
    }
    io.out(`NEXGILE_SYNTHETIC_WORKSPACE_ID=${result.workspaceId}`)
    return 0
  } catch (err) {
    if (err instanceof SetupError) {
      io.err(`synthetic-setup: ${err.message}`)
      return err.exitCode
    }
    // Not a sign-in library's message (it may hold the form's values): the API's errors carry codes only
    const what = err instanceof Error ? (err.name === 'PlatformApiError' ? err.message : err.name) : 'error'
    io.err(`synthetic-setup: ${what}`)
    return 1
  }
}

if (import.meta.main) process.exit(await main(process.argv.slice(2), { env: process.env, out: (l) => console.log(l), err: (l) => console.error(l) }))
