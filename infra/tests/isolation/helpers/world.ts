/**
 * The two organisations the suites work with (OPS-12 step 1), found or made through the public API so the same code
 * can run against staging (M3): Acme Dev and Globex Dev from the seeds (`orgs-and-members`, `isolation-fixtures`), a
 * workspace, a spec project with a spec, (locally, PLT-17's development script) a stored object, and a file transfer
 * into the workspace (WEB-14) in each. Made once per suite file and reused across runs (the workspace and the project
 * are found by name, the transfer is kept in `infra/.data/isolation/transfers.json` for its one-day life, since each
 * open one counts toward WEB-14's four in flight per person), so a run never piles up.
 */
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { platformApiWithheld } from '../../../../scripts/cloud-dev/services.ts'
import { readLocalStackEnv } from '../../../dr/env-file.ts'
import { routeTable, skipCase } from './cases.ts'
import { call, callOk, signIn, type Session } from './http.ts'
import { DATA_DIR, isolationTarget, REPO_ROOT, type IsolationTarget } from './target.ts'

export interface StoredObject {
  id: string
  key: string
  /** A signed download link valid 5 minutes. */
  url: string
}

export interface OrgSide {
  id: string
  slug: string
  name: string
  owner: Session
  member: Session
  viewer: Session
  repositories: Array<{ id: string; fullName: string }>
  /** Null when the platform has no runner provider (503 `runner_provider_not_configured`). */
  workspaceId: string | null
  project: { id: string; key: string; name: string }
  spec: { id: string; slug: string; title: string; documentIds: string[] }
  /** Null against staging until an upload route exists. */
  object: StoredObject | null
  /** A file transfer into the workspace (WEB-14), made by the owner; null without a running workspace or the route. */
  transfer: { id: string; objectId: string } | null
}

export interface World {
  target: IsolationTarget
  routes: Set<string>
  acme: OrgSide
  globex: OrgSide
}

const PEOPLE = {
  acme: { slug: 'acme-dev', owner: 'owner@acme.test', member: 'editor@acme.test', viewer: 'viewer@acme.test', projectKey: 'ISOA' },
  globex: { slug: 'globex-dev', owner: 'owner@globex.test', member: 'member@globex.test', viewer: 'viewer@globex.test', projectKey: 'ISOG' },
} as const

type Page<T> = { items: T[]; nextCursor: string | null }

/** Every item of a paged list route. */
export async function listAll<T>(target: IsolationTarget, who: Session, path: string): Promise<T[]> {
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

/** A `dev_demo` object of the organisation, made by PLT-17's development script (local only). */
export function demoObject(target: IsolationTarget, slug: string): StoredObject | null {
  if (!target.local) return null
  // platform-api's environment as cloud:dev gives it (references resolved, PLATFORM_* settings it does not read left out)
  const env = readLocalStackEnv()
  for (const key of platformApiWithheld(REPO_ROOT, env)) delete env[key]
  const r = spawnSync('bun', ['scripts/storage.ts', 'demo', '--org', slug], { cwd: join(REPO_ROOT, 'apps', 'platform-api'), env: { PATH: process.env.PATH ?? '', HOME: process.env.HOME ?? '', ...env }, encoding: 'utf8', timeout: 60_000 })
  const out = r.stdout ?? ''
  const id = /^object (\S+) ready$/m.exec(out)?.[1]
  const key = /^key (\S+)$/m.exec(out)?.[1]
  const url = /^download (\S+)$/m.exec(out)?.[1]
  if (r.status !== 0 || !id || !key || !url) throw new Error(`storage.ts demo --org ${slug} failed (exit ${r.status}): ${(r.stderr || out).trim().slice(0, 300)}`)
  return { id, key, url }
}

export const TRANSFERS_FILE = join(DATA_DIR, 'isolation', 'transfers.json')
/** The file each transfer announces (it is never uploaded: the transfer stays `awaiting_upload`). */
const TRANSFER_TEXT = 'isolation transfer (OPS-12)\n'

type TransferCache = Record<string, { workspaceId: string; id: string; objectId: string }>

function readTransfers(file: string): TransferCache {
  try {
    return existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as TransferCache) : {}
  } catch {
    return {}
  }
}

/**
 * The org's file transfer into `workspaceId`: the one kept from an earlier run while its owner still reads it and it
 * has not expired, else a new one (the caller checks that the route exists); null while the workspace is not running.
 */
export async function ensureTransfer(target: IsolationTarget, owner: Session, orgId: string, slug: string, workspaceId: string, file = TRANSFERS_FILE): Promise<{ id: string; objectId: string } | null> {
  const base = `/api/v1/orgs/${orgId}/workspaces/${workspaceId}/file-transfers`
  const cache = readTransfers(file)
  const kept = cache[slug]
  if (kept && kept.workspaceId === workspaceId) {
    const got = await call(target, owner, 'GET', `${base}/${kept.id}`)
    const state = (got.json as { transfer?: { state?: string }; state?: string } | null)
    if (got.status === 200 && (state?.transfer?.state ?? state?.state) !== 'expired') return { id: kept.id, objectId: kept.objectId }
  }
  const sha256 = createHash('sha256').update(TRANSFER_TEXT).digest('hex')
  const made = await call(target, owner, 'POST', base, { fileName: 'isolation.txt', contentType: 'text/plain', sizeBytes: Buffer.byteLength(TRANSFER_TEXT), sha256 })
  // A transfer needs the workspace running (409 workspace_not_running): with no runner the org has none
  if (made.status === 409 && made.text.includes('workspace_not_running')) return null
  if (made.status !== 201 && made.status !== 200) throw new Error(`creating a file transfer in ${slug}'s workspace answered ${made.status}: ${made.text.slice(0, 200)}`)
  const body = made.json as { transfer: { id: string }; objectId: string }
  cache[slug] = { workspaceId, id: body.transfer.id, objectId: body.objectId }
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, `${JSON.stringify(cache, null, 2)}\n`)
  chmodSync(file, 0o600)
  return { id: body.transfer.id, objectId: body.objectId }
}

async function side(target: IsolationTarget, which: keyof typeof PEOPLE): Promise<OrgSide> {
  const p = PEOPLE[which]
  const [owner, member, viewer] = await Promise.all([signIn(target, p.owner), signIn(target, p.member), signIn(target, p.viewer)])
  const orgs = await callOk<{ items: Array<{ id: string; slug: string; name: string }> }>(target, owner, 'GET', '/api/v1/orgs')
  const org = orgs.items.find((o) => o.slug === p.slug)
  if (!org) throw new Error(`${p.owner} is not in ${p.slug}: run the isolation-fixtures seed (bun run cloud:reset --yes)`)
  const base = `/api/v1/orgs/${org.id}`
  const repositories = (await listAll<{ id: string; fullName: string }>(target, owner, `${base}/repositories`)).map((r) => ({ id: r.id, fullName: r.fullName }))
  if (repositories.length === 0) throw new Error(`${p.slug} has no repository: its installation is not attached (isolation-fixtures seed)`)

  const wsName = `isolation-${which}`
  let workspaceId: string | null = (await listAll<{ id: string; name: string }>(target, owner, `${base}/workspaces`)).find((w) => w.name === wsName)?.id ?? null
  if (!workspaceId) {
    const created = await call(target, owner, 'POST', `${base}/workspaces`, { name: wsName, repositoryIds: [repositories[0]!.id] })
    if (created.status === 201) workspaceId = (created.json as { workspace: { id: string } }).workspace.id
    else if (created.status !== 503) throw new Error(`creating ${wsName} answered ${created.status}: ${created.text.slice(0, 200)}`)
  }

  let project = (await listAll<{ id: string; key: string; name: string }>(target, owner, `${base}/spec-projects`)).find((x) => x.key === p.projectKey)
  if (!project) {
    project = await callOk<{ id: string; key: string; name: string }>(target, owner, 'POST', `${base}/spec-projects`, { name: `Isolation ${org.name}`, key: p.projectKey, visibility: 'organisation' }, 201)
  }
  let spec = (await listAll<{ id: string; slug: string; title: string }>(target, owner, `${base}/spec-projects/${project.id}/specs`))[0]
  if (!spec) {
    const made = await callOk<{ spec?: { id: string; slug: string; title: string }; id?: string; slug?: string; title?: string }>(target, owner, 'POST', `${base}/spec-projects/${project.id}/specs`, { name: `Isolation canary spec ${org.name}`, type: 'feature' }, 201)
    spec = made.spec ?? { id: made.id!, slug: made.slug!, title: made.title! }
  }
  const full = await callOk<{ id: string; slug: string; title: string; documents: Array<{ id: string }> }>(target, owner, 'GET', `${base}/specs/${spec.id}`)

  return {
    id: org.id,
    slug: org.slug,
    name: org.name,
    owner,
    member,
    viewer,
    repositories,
    workspaceId,
    project: { id: project.id, key: project.key, name: project.name },
    spec: { id: full.id, slug: full.slug, title: full.title, documentIds: full.documents.map((d) => d.id) },
    object: demoObject(target, org.slug),
    transfer: workspaceId && routeTable().has('POST /api/v1/orgs/:orgId/workspaces/:workspaceId/file-transfers') ? await ensureTransfer(target, owner, org.id, org.slug, workspaceId) : null,
  }
}

let built: Promise<World> | null = null

/** The world of this suite file (made on first use). */
export function world(): Promise<World> {
  built ??= (async () => {
    const target = isolationTarget()
    const routes = routeTable()
    const [acme, globex] = await Promise.all([side(target, 'acme'), side(target, 'globex')])
    return { target, routes, acme, globex }
  })()
  return built
}

/** `org`'s workspace id; skips the running case when the platform has no runner provider (no workspace was made). */
export function workspaceOf(org: OrgSide): string {
  if (!org.workspaceId) skipCase(`the platform has no runner provider, so ${org.name} has no workspace (503 runner_provider_not_configured)`)
  return org.workspaceId
}

/**
 * `org`'s workspace id when a runner answers it (state `running`); skips the running case otherwise. The local stack's
 * host runner mode starts no runner for a workspace, so these cases run with `NEXGILE_DEV_RUNNERS=provider` (OPS-12 M2).
 */
export async function runningWorkspace(w: World, org: OrgSide): Promise<string> {
  const id = workspaceOf(org)
  const ws = await callOk<{ workspace: { state: string } }>(w.target, org.owner, 'GET', `/api/v1/orgs/${org.id}/workspaces/${id}`)
  if (ws.workspace.state !== 'running') skipCase(`needs a running runner: ${org.name}'s workspace is ${ws.workspace.state} (NEXGILE_DEV_RUNNERS=provider and bun run runner:image, OPS-12 M2)`)
  return id
}

/** Values of `org` that must never appear in an answer to the other organisation (ids, names, emails, keys). */
export function secretsOf(org: OrgSide): string[] {
  const values = [
    org.id, org.slug, org.name,
    ...[org.owner, org.member, org.viewer].flatMap((s) => [s.email, s.userId]),
    ...org.repositories.flatMap((r) => [r.id, r.fullName]),
    ...(org.workspaceId ? [org.workspaceId] : []),
    org.project.id, org.project.name,
    org.spec.id, org.spec.title, ...org.spec.documentIds,
    ...(org.object ? [org.object.id, org.object.key] : []),
    ...(org.transfer ? [org.transfer.id, org.transfer.objectId] : []),
  ]
  // Short values (a 4-letter key) would match by chance; every value here is an id, an email or a name
  return [...new Set(values.filter((v) => v.length >= 8))]
}

/** The values of `secrets` that occur in `text`. */
export function leaked(text: string, secrets: readonly string[]): string[] {
  const lower = text.toLowerCase()
  return secrets.filter((s) => lower.includes(s.toLowerCase()))
}
