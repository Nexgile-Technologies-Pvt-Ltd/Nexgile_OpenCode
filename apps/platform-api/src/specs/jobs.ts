/**
 * The worker's specs jobs (SPC-01):
 * - one `specs.activity.<name>` kind per `onSpecsActivity` subscriber (activity.ts);
 * - `specs.purge`, daily: a spec deleted more than 30 days ago and a project archived more than 30 days ago are
 *   deleted for good. The foreign keys' cascades take their documents, versions, members, repositories and activity
 *   rows with them (an activity row about a spec carries its `spec_id`), and nothing of another spec or project.
 *   A project-level document (SPC-08's product and steering documents) deleted more than 30 days ago goes too, with
 *   its versions, co-editing rows and suggestions; its name is free again from then on.
 *   SCP-4: the versions a frozen release holds stay, with the files they show, in a kept document (releases/hold.ts),
 *   which goes with the first purge after no release holds it any more. An archived project takes its releases with it.
 *   SGN-11: a spec with a signature, an API contract that was signed with one, and the project of either stay as they are,
 *   deleted: what was signed is kept with its signature (signatures/keep.ts). Requests to sign go a day after they ended.
 *   KNW-3: the private areas of people who left go 30 days later (private-areas/leaving.ts), and those of an archived project with it.
 *   LRN-2: the uses of skills go after 400 days (skill-uses/keep.ts).
 *   KNW-2: what was deleted together from the knowledge more than 30 days ago goes too (knowledge/tree/deleting.ts).
 *   The stored bytes of the knowledge files that went are deleted in the same run (knowledge/stored-files.ts), and so are the
 *   notices about what went (purged-notices.ts) and the workspace in which the project's agents worked (modules/runners/agent-workspace.ts).
 *   OPS-07 owns the retention policy and may change the period (`SPECS_RETENTION_DAYS`).
 *
 * The purge finds due rows across organisations with the system role (`retention.sweep`, read only) and deletes
 * them inside each organisation (`withOrg`, the request role under row-level security), checking the date again so
 * a spec restored in between stays.
 */
import { isDbUnavailable, type Db, type OrgTx } from '@nexgile/db'
import type { JobRegistry } from '../jobs/registry.ts'
import { deleteUnnamedFiles } from '../knowledge/stored-files.ts'
import { purgeDeletions } from '../knowledge/tree/deleting.ts'
import type { RunnerServices } from '../modules/runners/index.ts'
import type { ObjectsService } from '../modules/storage/objects-service.ts'
import { deleteInParts, type InTx } from '../privacy/in-parts.ts'
import { registerSpecsActivityJobs } from './activity.ts'
import { forgetApis } from './api-callers/store.ts'
import { forgetTrees } from './design-docs/tree-store.ts'
import { forgetTakenPages } from './page-takes/store.ts'
import { catchUp } from './open-again.ts'
import { areasIn, deletePrivateArea, sweepPrivateAreas } from './private-areas/leaving.ts'
import { forgetNoticesOf, forgetProjectNotices, NOTICES_AT_ONCE } from './purged-notices.ts'
import { keepHeldVersions, stillKept } from './releases/hold.ts'
import { forgetTexts } from './restricted/held.ts'
import { forgetRequests, signedContract, signedProject, signedSpec } from './signatures/keep.ts'
import { forgetSkillUses } from './skill-uses/keep.ts'
import { SPECS_RETENTION_DAYS } from './store.ts'

export const SPECS_PURGE_JOB = 'specs.purge'
export const SPECS_PURGE_EVERY_SECONDS = 86_400
const PURGE_BATCH = 200

export interface SpecsPurged {
  /** Specs deleted for good (those of a purged project not counted). */
  specs: number
  projects: number
  /** Project-level documents deleted for good (those of a purged project not counted). */
  documents: number
  /** Documents of the two above whose versions a frozen release holds: those stay (SCP-4). */
  kept: number
  /** What could not be deleted. The next run tries again. */
  failed: Array<{ orgId: string; kind: Kind; id: string; error: unknown }>
}

type Kind = 'project' | 'spec' | 'document'
interface Due {
  kind: Kind
  id: string
}

const uuidArray = (ids: readonly string[]) => `{${ids.join(',')}}`
const idsOf = (due: readonly Due[], kind: Kind) => due.filter((d) => d.kind === kind).map((d) => d.id)

/**
 * Delete what is due on `nowMs`; see the file comment. Each project goes by itself, in parts when it has a lot (privacy/in-parts.ts, #1717);
 * specs and documents go together, `batch` at once, and in halves when that fails. So one that cannot be deleted keeps no other from it.
 */
export async function purgeSpecs(db: Db, nowMs: number, opts: { batch?: number; rows?: number } = {}): Promise<SpecsPurged> {
  const cutoff = new Date(nowMs - SPECS_RETENTION_DAYS * 86_400_000)
  const batch = opts.batch ?? PURGE_BATCH
  const out: SpecsPurged = { specs: 0, projects: 0, documents: 0, kept: 0, failed: [] }
  const couldNot = (orgId: string, due: Due, error: unknown) => {
    // Without a database the others fail as well, each after a long wait
    if (isDbUnavailable(error) && error.reason !== 'statement_timeout') throw error
    out.failed.push({ orgId, ...due, error })
  }
  for (;;) {
    const failed = uuidArray(out.failed.map((f) => f.id))
    const due = await db.system(
      'retention.sweep',
      (tx) => tx.named('specs.purge.due')<{ org_id: string; kind: Kind; id: string }>`
        (select p.org_id, 'project' as kind, p.id from spec_projects p where p.archived_at <= ${cutoff} and not ${signedProject(tx)} and p.id <> all(${failed}::uuid[]) order by p.archived_at limit ${batch})
        union all
        (select s.org_id, 'spec' as kind, s.id from specs s join spec_projects p on p.id = s.project_id
         where s.deleted_at <= ${cutoff} and (p.archived_at is null or p.archived_at > ${cutoff}) and not ${signedSpec(tx)} and s.id <> all(${failed}::uuid[]) order by s.deleted_at limit ${batch})
        union all
        (select d.org_id, 'document' as kind, d.id from spec_documents d join spec_projects p on p.id = d.project_id
         where (d.spec_id is null or d.kind = 'contract') and d.deleted_at <= ${cutoff} and (p.archived_at is null or p.archived_at > ${cutoff}) and not ${stillKept(tx)} and not ${signedContract(tx)}
           and d.id <> all(${failed}::uuid[]) order by d.deleted_at limit ${batch})`,
      { name: 'specs.purge.due' },
    )
    if (due.length === 0) return out
    const before = out.projects + out.specs + out.documents + out.failed.length
    for (const [orgId, rows] of Map.groupBy(due, (row) => row.org_id)) {
      for (const row of rows.filter((r) => r.kind === 'project')) {
        try {
          if (await purgeProject(db, orgId, row.id, cutoff, new Date(nowMs), opts.rows)) out.projects++
        } catch (error) {
          couldNot(orgId, { kind: row.kind, id: row.id }, error)
        }
      }
      const together: Due[][] = [rows.filter((r) => r.kind !== 'project').map(({ kind, id }) => ({ kind, id }))]
      for (let some = together.pop(); some; some = together.pop()) {
        if (some.length === 0) continue
        try {
          const n = await purgeTogether(db, orgId, some, cutoff)
          out.specs += n.specs
          out.documents += n.documents
          out.kept += n.kept
        } catch (error) {
          if (some.length === 1) couldNot(orgId, some[0]!, error)
          else if (isDbUnavailable(error) && error.reason !== 'statement_timeout') throw error
          else together.push(some.slice(some.length >> 1), some.slice(0, some.length >> 1))
        }
      }
    }
    // Nothing deleted although rows were due (restored in between): stop rather than find the same rows again.
    if (out.projects + out.specs + out.documents + out.failed.length === before) return out
  }
}

class NoLongerDue extends Error {}

/** Whether the project may go, with its row held until the end of the transaction: so nobody restores it meanwhile, and after its date nobody can. */
async function isProjectDue(tx: OrgTx, id: string, cutoff: Date): Promise<boolean> {
  const due = await tx.named('specs.purge.project_due')`select 1 from spec_projects p where p.org_id = ${tx.orgId} and p.id = ${id} and p.archived_at <= ${cutoff} and not ${signedProject(tx)} for no key update`
  return due.length > 0
}

/** False when the project is no longer due: somebody restored it, or it is gone. */
async function purgeProject(db: Db, orgId: string, id: string, cutoff: Date, now: Date, rows?: number): Promise<boolean> {
  try {
    // KNW-3: they would go with its last statement, however much they have
    for (const areaId of await areasIn(db, orgId, id)) await deletePrivateArea(db, orgId, areaId, (tx) => isProjectDue(tx, id, cutoff), rows)
    const inTx: InTx<OrgTx> = (fn) =>
      db.withOrg(
        orgId,
        async (tx) => {
          if (!(await isProjectDue(tx, id, cutoff))) throw new NoLongerDue()
          return fn(tx)
        },
        { name: 'specs.purge' },
      )
    // while its documents still say which notices are about them
    while ((await inTx((tx) => forgetProjectNotices(tx, id))) === NOTICES_AT_ONCE);
    // #2546: the old system that this project replaced can be changed again once nothing says any more that it was switched off
    const freed = await inTx((tx) => tx.named('specs.purge.frees')<{ id: string }>`select distinct read_only_project_id as id from parity_closings where org_id = ${orgId} and project_id = ${id} and closed_at is not null and read_only_project_id is not null`)
    await deleteInParts<void, OrgTx>(
      inTx,
      { orgId, projectId: id },
      async (tx) => {
        await tx.named('specs.purge.projects')`delete from spec_projects p where p.org_id = ${orgId} and p.id = ${id}`
        // RPO-2.1: the kept lists of files of the repositories no other project is connected to
        await forgetTrees(tx)
        for (const old of freed) await catchUp(db, tx, old.id, now)
      },
      rows,
    )
    return true
  } catch (err) {
    if (err instanceof NoLongerDue) return false
    throw err
  }
}

function purgeTogether(db: Db, orgId: string, due: readonly Due[], cutoff: Date): Promise<Pick<SpecsPurged, 'specs' | 'documents' | 'kept'>> {
  const ids = { specs: idsOf(due, 'spec'), documents: idsOf(due, 'document') }
  return db.withOrg(
    orgId,
    async (tx) => {
      const kept = await keepHeldVersions(tx, ids, cutoff)
      await forgetNoticesOf(tx, ids, cutoff)
      const specs = ids.specs.length
        ? await tx.named('specs.purge.specs')`delete from specs s where s.org_id = ${orgId} and s.id = any(${uuidArray(ids.specs)}::uuid[]) and s.deleted_at <= ${cutoff} and not ${signedSpec(tx)} returning s.id`
        : []
      const documents = ids.documents.length
        ? await tx.named('specs.purge.documents')`delete from spec_documents d where d.org_id = ${orgId} and d.id = any(${uuidArray(ids.documents)}::uuid[]) and (d.spec_id is null or d.kind = 'contract') and d.deleted_at <= ${cutoff} and not ${signedContract(tx)} returning d.id`
        : []
      // DPH-7: how to take a join back, once its spec is gone; that its address leads to the feature stays
      if (specs.length > 0) {
        await tx.named('specs.purge.join_rows')`
          delete from feature_join_rows r using feature_joins j where r.org_id = ${orgId} and j.org_id = r.org_id and j.id = r.join_id and j.spec_id is null`
      }
      // BIG-3: how it was taken over from the agent
      if (specs.length + documents.length > 0) await forgetTakenPages(tx)
      // IMP-4: who calls an API, once no contract describes it any more
      if (specs.length + documents.length > 0) await forgetApis(tx)
      return { specs: specs.length, documents: documents.length, kept }
    },
    // KNW-3: a page that its person deleted, or published, in their private area too
    { name: 'specs.purge', privateAreas: 'platform' },
  )
}

/** The specs jobs of the worker role: the subscribers' kinds and `specs.purge`. `objects`: where the bytes of knowledge files are; `runners`: the workspaces of the projects' agents. */
export function registerSpecsJobs(registry: JobRegistry, deps: { objects?: Pick<ObjectsService, 'delete'>; runners?: Pick<RunnerServices, 'retireWorkspacesOfGoneProjects'> } = {}): void {
  registerSpecsActivityJobs(registry)
  if (!registry.has(SPECS_PURGE_JOB)) {
    registry.register(SPECS_PURGE_JOB, {
      samplePayload: {},
      schedule: { everySeconds: SPECS_PURGE_EVERY_SECONDS },
      maxAttempts: 3,
      async handler(_payload, ctx) {
        const areas = await sweepPrivateAreas(ctx.db, ctx.now().getTime())
        const purged = await purgeSpecs(ctx.db, ctx.now().getTime())
        const deletions = await purgeDeletions(ctx.db, ctx.now().getTime())
        const files = deps.objects ? await deleteUnnamedFiles(ctx.db, deps.objects, ctx.now().getTime()) : 0
        const workspaces = (await deps.runners?.retireWorkspacesOfGoneProjects(new Date(ctx.now().getTime() - SPECS_RETENTION_DAYS * 86_400_000))) ?? 0
        await forgetRequests(ctx.db, ctx.now().getTime())
        // TRC-9: texts from restricted files that nobody decided on, and what programs were given
        await forgetTexts(ctx.db, ctx.now().getTime())
        await forgetSkillUses(ctx.db, ctx.now().getTime())
        ctx.log.info('Specs purge done', { event: 'specs.purge', specs_deleted: purged.specs, projects_deleted: purged.projects, documents_deleted: purged.documents, documents_kept: purged.kept, private_areas_left: areas.left, private_areas_deleted: areas.deleted, knowledge_deletions: deletions.purged, files_deleted: files, workspaces_deleted: workspaces, failed: purged.failed.length + areas.failed.length + deletions.failed.length })
        const failed = [...areas.failed, ...purged.failed, ...deletions.failed]
        for (const { orgId, kind, id, error } of failed) ctx.log.warn(`A deleted ${kind} could not be deleted for good`, { event: 'specs.purge.failed', org_id: orgId, kind, id, err: error })
        if (failed.length > 0) throw new Error(`${failed.length} projects, specs and documents could not be deleted for good`, { cause: failed[0]!.error })
      },
    })
  }
}
