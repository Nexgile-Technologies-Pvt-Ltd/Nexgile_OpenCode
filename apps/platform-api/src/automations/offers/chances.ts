/**
 * SWI-1: what **Compare code and documents** would have done while it is off: a push to the main branch that changed files which pages
 * name, or on whose lines a rule rests. It is what the offer names ("Offered now because …"), and what the page Automations counts.
 *
 * A subscriber of the Git event bus (the worker), beside the one that starts the automations. For each project that has the repository
 * and compares nothing at its pushes, the pages are counted in the transaction of the event; when the host's message may not list
 * every file (`GitPush.complete`), a job (`automations.chance`) asks the host for them first. A chance is written once for each commit, however
 * often the host sends the push. It holds ids and a count, never a path. Kept for 90 days, as the runs are.
 */
import { createJobQueue, type Db, type OrgTx } from '@nexgile/db'
import type { JobRegistry } from '../../jobs/registry.ts'
import type { GitEvent, GitEventBus } from '../../modules/git/event-bus.ts'
import { PUSH_EVENTS, pushOf } from '../../modules/git/push.ts'
import type { Logger } from '../../observability/logger.ts'
import { findOpenProject, readOnlyRow } from '../../specs/authz.ts'
import { linksCovering, normaliseRepoPath } from '../../specs/design-docs/linking.ts'
import { evidenceTouching } from '../../specs/rule-evidence/touched.ts'
import { checksCodeDrift } from '../code-drift-offer.ts'
import type { AutomationsEnv } from '../service.ts'
import { listAutomations } from '../store.ts'
import { connectionOf, defaultBranchOf } from '../triggers/store.ts'
import { RUN_RETENTION_DAYS } from '../actions/retention.ts'

export const CHANCES_SUBSCRIBER = 'automations.chances'
export const CHANCE_JOB = 'automations.chance'

export interface PushChance {
  projectId: string
  /** `repositories.id`. */
  repositoryId: string
  deliveryId: string
  before: string | null
  commit: string
  /** The pages that the files name which the host's message lists; it may not list them all. */
  atLeast?: number
}

const IN_TX = createJobQueue(
  new Proxy({} as Db, {
    get() {
      throw new Error('automation chance jobs are enqueued in a transaction of the organisation only')
    },
  }),
)

/** How many pages of the project name one of the files, or rest on it. */
export async function pagesNaming(tx: OrgTx, o: { projectId: string; connectionId: string; paths: readonly string[] }): Promise<number> {
  const of = { projectId: o.projectId, repositoryId: o.connectionId }
  const pages = new Set((await linksCovering(tx, { ...of, paths: o.paths })).map((l) => l.documentId))
  for (const e of await evidenceTouching(tx, { ...of, paths: o.paths.map(normaliseRepoPath).filter((p) => p !== null) })) pages.add(e.documentId)
  return pages.size
}

async function writeChance(tx: OrgTx, c: PushChance, documents: number, at: Date): Promise<void> {
  if (documents === 0) return
  await tx.named('automations.chance_write')`
    insert into automation_chances (org_id, project_id, line, ref, at, facts)
    values (${tx.orgId}, ${c.projectId}, 'compare', ${`${c.repositoryId}:${c.commit}`}, ${at}, ${{ repositoryId: c.repositoryId, commit: c.commit, before: c.before, deliveryId: c.deliveryId, documents } as never}::jsonb)
    on conflict (org_id, project_id, line, ref) do nothing`
}

/** The projects that have the repository and do not compare its pushes. */
async function projectsWithout(tx: OrgTx, repositoryId: string): Promise<string[]> {
  const projects = await tx.named('automations.chance_projects')<{ id: string }>`
    select distinct p.id from spec_project_repositories r join spec_projects p on p.org_id = r.org_id and p.id = r.project_id and p.archived_at is null and not ${readOnlyRow(tx)}
    where r.org_id = ${tx.orgId} and r.git_repository_id = ${repositoryId} order by p.id`
  const out: string[] = []
  for (const { id } of projects) if (!(await listAutomations(tx, id, 1000)).some((a) => checksCodeDrift(a, repositoryId))) out.push(id)
  return out
}

/** One push: writes the chances it can tell by itself, and asks the host for the others. Returns the projects it is one for, or may be. */
export async function noteChances(db: Db, e: GitEvent, on: (orgId: string) => boolean, now: () => number): Promise<string[]> {
  const push = pushOf(e)
  if (!push || push.branch === null || push.change !== 'updated' || push.again || push.after === null || !e.repositoryId || !on(e.orgId)) return []
  const { repositoryId, deliveryId } = e
  const { before, after: commit, files, complete, branch } = push
  return db.withOrg(
    e.orgId,
    async (tx) => {
      if (branch !== (push.defaultBranch ?? (await defaultBranchOf(tx, repositoryId)))) return []
      const out: string[] = []
      for (const projectId of await projectsWithout(tx, repositoryId)) {
        const connectionId = await connectionOf(tx, projectId, repositoryId)
        if (!connectionId) continue
        const chance = { projectId, repositoryId, deliveryId, before, commit }
        const documents = await pagesNaming(tx, { projectId, connectionId, paths: files })
        if (!complete && before !== null) {
          await IN_TX.enqueue({ kind: CHANCE_JOB, payload: { ...chance, atLeast: documents }, dedupeKey: `automation-chance:${projectId}:${repositoryId}:${commit}`, maxAttempts: 5 }, tx)
          out.push(projectId)
          continue
        }
        await writeChance(tx, chance, documents, new Date(now()))
        if (documents > 0) out.push(projectId)
      }
      return out
    },
    { name: 'automations.chances' },
  )
}

/** `automations.chance`: the host says which files the push changed. While it cannot, what its message listed counts: nothing is claimed that nobody knows. */
export async function runChanceJob(env: Pick<AutomationsEnv, 'pushedPaths' | 'now'>, db: Db, orgId: string, c: PushChance, at: Date): Promise<'written' | 'none'> {
  const connectionId = await db.withOrg(orgId, async (tx) => ((await findOpenProject(tx, c.projectId)) ? connectionOf(tx, c.projectId, c.repositoryId) : null), { name: 'automations.chance_connection' })
  if (!connectionId) return 'none'
  const paths = env.pushedPaths && c.before !== null ? await env.pushedPaths(orgId, { projectId: c.projectId, connectionId, before: c.before, after: c.commit }) : null
  return db.withOrg(
    orgId,
    async (tx) => {
      const documents = paths === null ? (c.atLeast ?? 0) : await pagesNaming(tx, { projectId: c.projectId, connectionId, paths })
      await writeChance(tx, c, documents, at)
      return documents > 0 ? 'written' : 'none'
    },
    { name: 'automations.chance' },
  )
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const COMMIT = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/
const uuid = (v: unknown): string | null => (typeof v === 'string' && UUID.test(v) ? v : null)
const commitOf = (v: unknown): string | null => (typeof v === 'string' && COMMIT.test(v) ? v : null)

export function registerChanceJob(registry: JobRegistry, envOf: () => Pick<AutomationsEnv, 'pushedPaths'>): void {
  if (registry.has(CHANCE_JOB)) return
  registry.register(CHANCE_JOB, {
    samplePayload: {
      projectId: '01a2273d-97a2-7000-9e62-918f72541c90',
      repositoryId: '01a2273d-97a2-7000-9e62-918f72541c98',
      deliveryId: '72d3162e-cc78-11e3-81ab-4c9367dc0958',
      before: '6113728f27ae82c7b1a177c8d03f9e96e0adf246',
      commit: '0d1a26e67d8f5eaf1f6ba5c57fc3c7d91ac0fd1c',
      atLeast: 2,
    },
    maxAttempts: 5,
    async handler(payload, ctx) {
      const [projectId, repositoryId, commit] = [uuid(payload.projectId), uuid(payload.repositoryId), commitOf(payload.commit)]
      if (!ctx.orgId || !projectId || !repositoryId || !commit || typeof payload.deliveryId !== 'string') throw new Error(`${CHANCE_JOB} needs the job's organisation, projectId, repositoryId, commit and deliveryId`)
      const atLeast = typeof payload.atLeast === 'number' && Number.isInteger(payload.atLeast) && payload.atLeast > 0 ? payload.atLeast : 0
      const chance = { projectId, repositoryId, commit, before: commitOf(payload.before), deliveryId: payload.deliveryId.slice(0, 100), atLeast }
      await runChanceJob({ ...envOf(), now: () => ctx.now().getTime() }, ctx.db, ctx.orgId, chance, ctx.now())
    },
  })
}

const registered = new WeakMap<GitEventBus, () => void>()

/** Subscribes to the bus (worker role); a second time on the same bus replaces the first. Returns the function that removes it. */
export function registerChances(o: { bus: GitEventBus; db: Db; logger: Logger; on: (orgId: string) => boolean; now: () => number }): () => void {
  registered.get(o.bus)?.()
  const off = o.bus.subscribe(CHANCES_SUBSCRIBER, { events: PUSH_EVENTS }, async (e) => {
    const projects = await noteChances(o.db, e, o.on, o.now)
    if (projects.length > 0) o.logger.info('A push is one that pages could be compared with', { event: 'automations.chance', org_id: e.orgId, repository_id: e.repositoryId, delivery_id: e.deliveryId, projects: projects.length })
  })
  let removed = false
  const remove = () => {
    if (removed) return
    removed = true
    off()
    if (registered.get(o.bus) === remove) registered.delete(o.bus)
  }
  registered.set(o.bus, remove)
  return remove
}

const BATCH = 500

/** Deletes the chances of more than 90 days ago; returns how many. */
export async function sweepChances(db: Db, nowMs: number): Promise<number> {
  const cutoff = new Date(nowMs - RUN_RETENTION_DAYS * 86_400_000)
  let deleted = 0
  for (;;) {
    const orgs = await db.system(
      'retention.sweep',
      (tx) => tx.named('automations.chances_due')<{ org_id: string }>`select distinct org_id from (select org_id from automation_chances where at < ${cutoff} order by at limit ${BATCH}) due`,
      { name: 'automations.chances_due' },
    )
    let round = 0
    for (const { org_id } of orgs) {
      const rows = await db.withOrg(org_id, (tx) => tx.named('automations.chances_delete')`delete from automation_chances where org_id = ${tx.orgId} and at < ${cutoff} returning ref`, { name: 'automations.chances_delete' })
      round += rows.length
    }
    deleted += round
    if (round === 0) return deleted
  }
}
