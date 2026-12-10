/**
 * What a local load run needs on OPS-01's stack (`bun run cloud:dev` with `NEXGILE_DEV_RUNNERS=provider`), made the
 * way the seeds make theirs, so a scenario runs again and again on the same data:
 *
 * - **Load people** `load-0001@load.test` … (the reserved `.test` domain): added as editors of the seeded
 *   organisations by `seedOrgsAndMembers` (infra/dev/seed/orgs-and-members.ts), then signed in through the development
 *   sign-in, which accepts any address. Staging uses the account server's load people instead (OPS-08 M2).
 * - **Runner organisations**: Acme Dev and Globex Dev, which have the fake GitHub's repositories a workspace is made
 *   from; each runs at most `PLATFORM_DEFAULT_MAX_RUNNING` (3) at once, so scale 0.05's five runners fit in the two.
 * - **Load workspaces** `load-<n>`, found or created by the organisation's owner, started, waited for until `running`,
 *   and shared with the load people that connect to them.
 * - **The model**: the load fake model (`../fake-llm/model.ts`) on a free loopback port, reached by the runners through
 *   the stack's fake model front as a `scripted-<8 hex>` model (infra/dev/fake-llm-front.ts); `workspace.ts` makes it
 *   each load workspace's default connection.
 */
import { SQL } from 'bun'
import { randomBytes } from 'node:crypto'
import { readLocalStackEnv } from '../../dr/env-file.ts'
import { seedOrgsAndMembers, type SeedPerson } from '../../dev/seed/orgs-and-members.ts'
import { call, callOk, signIn, type Session } from '../../tests/isolation/helpers/http.ts'
import type { IsolationTarget } from '../../tests/isolation/helpers/target.ts'
import { mainRepositoryOf } from '../../tests/isolation/helpers/world.ts'
import { loadScripts, startLoadModel, type LoadModel } from '../fake-llm/model.ts'

export const LOAD_DOMAIN = 'load.test'
export const loadEmail = (n: number) => `load-${String(n).padStart(4, '0')}@${LOAD_DOMAIN}`

/** The seeded organisations a local run uses, with the person who owns each. */
export const LOCAL_ORGS = [
  { slug: 'acme-dev', name: 'Acme Dev', owner: 'owner@acme.test' },
  { slug: 'globex-dev', name: 'Globex Dev', owner: 'owner@globex.test' },
] as const

export interface LocalStack {
  target: IsolationTarget
  env: Record<string, string>
}

export function localStack(env: NodeJS.ProcessEnv = process.env): LocalStack {
  const web = env.NEXGILE_LOAD_WEB_URL || `http://localhost:${env.NEXGILE_DEV_WEB_PORT || '5180'}`
  return { target: { name: 'local', web, local: true }, env: readLocalStackEnv() }
}

/** Adds `count` load people to every local organisation as editors (once; later runs add nothing). */
export async function ensureLoadPeople(stack: LocalStack, count: number, log: (line: string) => void): Promise<string[]> {
  const emails = Array.from({ length: count }, (_, i) => loadEmail(i + 1))
  const people: SeedPerson[] = emails.map((email) => ({ email, name: `Load ${email.slice(5, 9)}`, role: 'editor' }))
  const url = stack.env.DATABASE_URL
  if (!url) throw new Error('infra/.env.local has no DATABASE_URL: start the stack (bun run cloud:dev)')
  const sql = new SQL(url, { max: 1 })
  try {
    for (const org of LOCAL_ORGS) {
      const [row] = await sql`select o.id from org_slugs s join organizations o on o.id = s.org_id where s.slug = ${org.slug} and s.released_at is null and o.deleted_at is null`
      if (!row) throw new Error(`the organisation ${org.slug} does not exist: run bun run cloud:reset --yes (its seeds make it)`)
      const added = await seedOrgsAndMembers(sql, people, () => {}, org)
      if (added.users || added.memberships) log(`load people: ${added.users} new, ${added.memberships} memberships added in ${org.slug}`)
    }
  } finally {
    await sql.close()
  }
  return emails
}

/**
 * How many members each organisation has. A runner event that notifies checks every member of its organisation
 * (PLT-12's `notify()` with workspace recipients), so L9's times depend on it and its result records it.
 */
export async function membersOf(stack: LocalStack, orgIds: readonly string[]): Promise<number[]> {
  const url = stack.env.DATABASE_URL
  if (!url) throw new Error('infra/.env.local has no DATABASE_URL: start the stack (bun run cloud:dev)')
  const sql = new SQL(url, { max: 1 })
  try {
    const out: number[] = []
    for (const id of orgIds) {
      const [row] = await sql`select count(*)::int as n from memberships where org_id = ${id}`
      out.push(Number(row?.n ?? 0))
    }
    return out
  } finally {
    await sql.close()
  }
}

/** Signs everyone in, a few at a time. */
export async function signInAll(target: IsolationTarget, emails: readonly string[], concurrency = 5): Promise<Session[]> {
  const out: Session[] = new Array(emails.length)
  let next = 0
  await Promise.all(
    Array.from({ length: Math.min(concurrency, emails.length) }, async () => {
      while (next < emails.length) {
        const i = next++
        out[i] = await signIn(target, emails[i]!)
      }
    }),
  )
  return out
}

export interface OrgRef {
  id: string
  slug: string
  owner: Session
}

export async function localOrgs(target: IsolationTarget): Promise<OrgRef[]> {
  const out: OrgRef[] = []
  for (const org of LOCAL_ORGS) {
    const owner = await signIn(target, org.owner)
    const orgs = await callOk<{ items: Array<{ id: string; slug: string }> }>(target, owner, 'GET', '/api/v1/orgs')
    const found = orgs.items.find((o) => o.slug === org.slug)
    if (!found) throw new Error(`${org.owner} is not in ${org.slug}: run bun run cloud:reset --yes`)
    out.push({ id: found.id, slug: org.slug, owner })
  }
  return out
}

export interface LoadWorkspace {
  org: OrgRef
  id: string
  name: string
}

type Page<T> = { items: T[]; nextCursor: string | null }

async function listAll<T>(target: IsolationTarget, who: Session, path: string): Promise<T[]> {
  const out: T[] = []
  let cursor: string | null = null
  for (let i = 0; i < 50; i++) {
    const page: Page<T> = await callOk<Page<T>>(target, who, 'GET', `${path}${path.includes('?') ? '&' : '?'}limit=100${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`)
    out.push(...page.items)
    cursor = page.nextCursor
    if (!cursor) break
  }
  return out
}

/**
 * How many runners each organisation takes: round robin over the organisations that still have room, at most
 * `room[i]` in organisation i (its running limit less what it already runs besides the load workspaces).
 */
export function spreadOverOrgs(count: number, room: readonly number[]): number[] {
  const total = room.reduce((a, b) => a + Math.max(0, b), 0)
  if (count > total) throw new Error(`${count} runners do not fit: the organisations have room for ${total} more (each runs at most PLATFORM_DEFAULT_MAX_RUNNING, less the workspaces it already runs); stop some or lower --scale`)
  const out = room.map(() => 0)
  for (let placed = 0; placed < count; ) {
    for (let i = 0; i < room.length && placed < count; i++) {
      if (out[i]! < room[i]!) {
        out[i]!++
        placed++
      }
    }
  }
  return out
}

/** Workspace states that hold a runner (PLT-07's `holdsRunner`: should run and has not failed, or still stopping). */
const HOLDS_RUNNER = new Set(['starting', 'running', 'stopping', 'waking'])

/**
 * Finds or creates `count` load workspaces across the organisations, starts them and waits until each is running. A
 * load workspace beyond those needed is stopped first, so a run never counts against its own leftovers.
 */
export async function ensureRunningWorkspaces(target: IsolationTarget, orgs: readonly OrgRef[], count: number, perOrg: number, log: (line: string) => void, timeoutMs = 300_000): Promise<LoadWorkspace[]> {
  const listed: Array<Array<{ id: string; name: string; state: string }>> = []
  const room: number[] = []
  for (const org of orgs) {
    const all = await listAll<{ id: string; name: string; state: string }>(target, org.owner, `/api/v1/orgs/${org.id}/workspaces`)
    listed.push(all)
    room.push(perOrg - all.filter((w) => !/^load-\d+$/.test(w.name) && HOLDS_RUNNER.has(w.state)).length)
  }
  const spread = spreadOverOrgs(count, room)
  const workspaces: LoadWorkspace[] = []
  for (const [i, org] of orgs.entries()) {
    const base = `/api/v1/orgs/${org.id}`
    const existing = listed[i]!
    // Leftover load workspaces past this run's share hold places the run needs
    for (const w of existing.filter((x) => /^load-\d+$/.test(x.name) && Number(x.name.slice(5)) > spread[i]! && HOLDS_RUNNER.has(x.state))) {
      await call(target, org.owner, 'POST', `${base}/workspaces/${w.id}/stop`)
      log(`stopped ${org.slug}/${w.name} (not part of this run)`)
    }
    const repositories = await listAll<{ id: string; fullName: string }>(target, org.owner, `${base}/repositories`)
    if (repositories.length === 0) throw new Error(`${org.slug} has no repository (its GitHub installation seed did not run)`)
    for (let n = 1; n <= spread[i]!; n++) {
      const name = `load-${n}`
      let ws = existing.find((w) => w.name === name)
      if (!ws) {
        const made = await callOk<{ workspace: { id: string; name: string; state: string } }>(target, org.owner, 'POST', `${base}/workspaces`, { name, repositoryIds: [mainRepositoryOf(repositories)!.id] }, 201)
        ws = made.workspace
        log(`created ${org.slug}/${name}`)
      }
      workspaces.push({ org, id: ws.id, name })
    }
  }
  const deadline = Date.now() + timeoutMs
  for (const ws of workspaces) {
    const path = `/api/v1/orgs/${ws.org.id}/workspaces/${ws.id}`
    for (let started = false; ; ) {
      const { workspace } = await callOk<{ workspace: { state: string; failureReason?: string | null } }>(target, ws.org.owner, 'GET', path)
      if (workspace.state === 'running') break
      if (workspace.state === 'failed') throw new Error(`${ws.org.slug}/${ws.name} failed${workspace.failureReason ? ` (${workspace.failureReason})` : ''}: see bun run cloud:status and the runner image (bun run runner:image)`)
      if ((workspace.state === 'stopped' || workspace.state === 'stopping') && !started) {
        const s = await call(target, ws.org.owner, 'POST', `${path}/start`)
        if (s.status >= 400 && s.status !== 409) throw new Error(`starting ${ws.org.slug}/${ws.name} answered ${s.status}: ${s.text.slice(0, 200)}`)
        started = true
      }
      if (Date.now() > deadline) throw new Error(`${ws.org.slug}/${ws.name} is still ${workspace.state} after ${timeoutMs / 1000} s`)
      await Bun.sleep(2_000)
    }
  }
  return workspaces
}

/** Gives `people` editor access to `ws` (the owner made it; a workspace is its creator's until shared). */
export async function shareWorkspace(target: IsolationTarget, ws: LoadWorkspace, people: readonly Session[]): Promise<void> {
  for (const p of people) {
    const a = await call(target, ws.org.owner, 'PUT', `/api/v1/orgs/${ws.org.id}/workspaces/${ws.id}/access/${p.userId}`, { role: 'editor' })
    if (a.status >= 400) throw new Error(`sharing ${ws.org.slug}/${ws.name} with ${p.email} answered ${a.status}: ${a.text.slice(0, 200)}`)
  }
}

export async function stopWorkspaces(target: IsolationTarget, workspaces: readonly LoadWorkspace[]): Promise<void> {
  for (const ws of workspaces) await call(target, ws.org.owner, 'POST', `/api/v1/orgs/${ws.org.id}/workspaces/${ws.id}/stop`)
}

export interface LocalModel {
  model: LoadModel
  /** The model id the runners use (`scripted-<8 hex>`, forwarded by the front to `model`). */
  modelId: string
  /** The base URL the runner containers use. */
  runnerBaseUrl: string
  close(): Promise<void>
}

export interface FrontRoute {
  /** The model id the runners use (`scripted-<8 hex>`), forwarded by the front to the model. */
  modelId: string
  /** The base URL the runner containers use. */
  runnerBaseUrl: string
  remove(): Promise<void>
}

/** Registers a model served on this machine at `baseUrl` with the stack's fake model front, which the runners reach. */
export async function routeThroughFront(stack: LocalStack, baseUrl: string): Promise<FrontRoute> {
  const port = stack.env.NEXGILE_DEV_LLM_PORT || '4120'
  const front = `http://127.0.0.1:${port}`
  const modelId = `scripted-${randomBytes(4).toString('hex')}`
  const r = await fetch(`${front}/_dev/upstreams`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ model: modelId, baseUrl }) })
  if (!r.ok) throw new Error(`the stack's fake model at ${front} refused the load model (${r.status}): is fake-llm running? (bun run cloud:status)`)
  return {
    modelId,
    runnerBaseUrl: `http://host.docker.internal:${port}/v1`,
    remove: async () => void (await fetch(`${front}/_dev/upstreams/${modelId}`, { method: 'DELETE' }).catch(() => {})),
  }
}

/** Starts the load fake model and registers it with the stack's fake model front. */
export async function startLocalModel(stack: LocalStack, turnSeconds: readonly [number, number]): Promise<LocalModel> {
  const model = startLoadModel({ scripts: loadScripts(), turnSeconds })
  let route: FrontRoute
  try {
    route = await routeThroughFront(stack, model.baseUrl)
  } catch (error) {
    await model.close()
    throw error
  }
  return {
    model,
    modelId: route.modelId,
    runnerBaseUrl: route.runnerBaseUrl,
    close: async () => {
      await route.remove()
      await model.close()
    },
  }
}
