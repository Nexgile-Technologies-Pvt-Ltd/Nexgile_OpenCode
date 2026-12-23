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
 *   OPS-07 owns the retention policy and may change the period (`SPECS_RETENTION_DAYS`).
 *
 * The purge finds due rows across organisations with the system role (`retention.sweep`, read only) and deletes
 * them inside each organisation (`withOrg`, the request role under row-level security), checking the date again so
 * a spec restored in between stays.
 */
import type { Db } from '@nexgile/db'
import type { JobRegistry } from '../jobs/registry.ts'
import { registerSpecsActivityJobs } from './activity.ts'
import { forgetApis } from './api-callers/store.ts'
import { forgetTrees } from './design-docs/tree-store.ts'
import { keepHeldVersions, stillKept } from './releases/hold.ts'
import { forgetTexts } from './restricted/held.ts'
import { forgetRequests, signedContract, signedProject, signedSpec } from './signatures/keep.ts'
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
}

const uuidArray = (ids: readonly string[]) => `{${ids.join(',')}}`

/** Delete what is due on `nowMs`, in batches of `batch` rows; see the file comment. */
export async function purgeSpecs(db: Db, nowMs: number, opts: { batch?: number } = {}): Promise<SpecsPurged> {
  const cutoff = new Date(nowMs - SPECS_RETENTION_DAYS * 86_400_000)
  const batch = opts.batch ?? PURGE_BATCH
  const out: SpecsPurged = { specs: 0, projects: 0, documents: 0, kept: 0 }
  for (;;) {
    const due = await db.system(
      'retention.sweep',
      (tx) => tx.named('specs.purge.due')<{ org_id: string; kind: 'project' | 'spec' | 'document'; id: string }>`
        (select p.org_id, 'project' as kind, p.id from spec_projects p where p.archived_at <= ${cutoff} and not ${signedProject(tx)} order by p.archived_at limit ${batch})
        union all
        (select s.org_id, 'spec' as kind, s.id from specs s join spec_projects p on p.id = s.project_id
         where s.deleted_at <= ${cutoff} and (p.archived_at is null or p.archived_at > ${cutoff}) and not ${signedSpec(tx)} order by s.deleted_at limit ${batch})
        union all
        (select d.org_id, 'document' as kind, d.id from spec_documents d join spec_projects p on p.id = d.project_id
         where (d.spec_id is null or d.kind = 'contract') and d.deleted_at <= ${cutoff} and (p.archived_at is null or p.archived_at > ${cutoff}) and not ${stillKept(tx)} and not ${signedContract(tx)} order by d.deleted_at limit ${batch})`,
      { name: 'specs.purge.due' },
    )
    if (due.length === 0) return out
    const byOrg = new Map<string, { projects: string[]; specs: string[]; documents: string[] }>()
    for (const row of due) {
      const entry = byOrg.get(row.org_id) ?? { projects: [], specs: [], documents: [] }
      ;(row.kind === 'project' ? entry.projects : row.kind === 'spec' ? entry.specs : entry.documents).push(row.id)
      byOrg.set(row.org_id, entry)
    }
    let deleted = 0
    for (const [orgId, ids] of byOrg) {
      const n = await db.withOrg(
        orgId,
        async (tx) => {
          const projects = ids.projects.length
            ? await tx.named('specs.purge.projects')`delete from spec_projects p where p.org_id = ${orgId} and p.id = any(${uuidArray(ids.projects)}::uuid[]) and p.archived_at <= ${cutoff} and not ${signedProject(tx)} returning p.id`
            : []
          // RPO-2.1: the kept lists of files of the repositories no other project is connected to
          if (projects.length > 0) await forgetTrees(tx)
          const kept = ids.specs.length + ids.documents.length > 0 ? await keepHeldVersions(tx, ids, cutoff) : 0
          const specs = ids.specs.length
            ? await tx.named('specs.purge.specs')`delete from specs s where s.org_id = ${orgId} and s.id = any(${uuidArray(ids.specs)}::uuid[]) and s.deleted_at <= ${cutoff} and not ${signedSpec(tx)} returning s.id`
            : []
          const documents = ids.documents.length
            ? await tx.named('specs.purge.documents')`delete from spec_documents d where d.org_id = ${orgId} and d.id = any(${uuidArray(ids.documents)}::uuid[]) and (d.spec_id is null or d.kind = 'contract') and d.deleted_at <= ${cutoff} and not ${signedContract(tx)} returning d.id`
            : []
          // IMP-4: who calls an API, once no contract describes it any more
          if (specs.length + documents.length > 0) await forgetApis(tx)
          return { projects: projects.length, specs: specs.length, documents: documents.length, kept }
        },
        { name: 'specs.purge' },
      )
      out.projects += n.projects
      out.specs += n.specs
      out.documents += n.documents
      out.kept += n.kept
      deleted += n.projects + n.specs + n.documents
    }
    // Nothing deleted although rows were due (restored in between): stop rather than find the same rows again.
    if (deleted === 0) return out
  }
}

/** The specs jobs of the worker role: the subscribers' kinds and `specs.purge`. */
export function registerSpecsJobs(registry: JobRegistry): void {
  registerSpecsActivityJobs(registry)
  if (!registry.has(SPECS_PURGE_JOB)) {
    registry.register(SPECS_PURGE_JOB, {
      samplePayload: {},
      schedule: { everySeconds: SPECS_PURGE_EVERY_SECONDS },
      maxAttempts: 3,
      async handler(_payload, ctx) {
        const purged = await purgeSpecs(ctx.db, ctx.now().getTime())
        await forgetRequests(ctx.db, ctx.now().getTime())
        // TRC-9: texts from restricted files that nobody decided on, and what programs were given
        await forgetTexts(ctx.db, ctx.now().getTime())
        ctx.log.info('Specs purge done', { event: 'specs.purge', specs_deleted: purged.specs, projects_deleted: purged.projects, documents_deleted: purged.documents, documents_kept: purged.kept })
      },
    })
  }
}
