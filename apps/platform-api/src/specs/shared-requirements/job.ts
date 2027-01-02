/**
 * SGN-6: what follows a new version, a withdrawal, or an answer of one place, in the job `specs.shared_requirement.follow` of
 * the worker:
 *
 * - the documents with places to decide are told of once (`told_of`), with the notification of a changed source;
 * - each place gets the new words as a suggestion (`suggestText`), `BATCH` places a run: the next run goes on;
 * - a suggestion that nobody asked for goes once somebody decided on its place without it, or the requirement was withdrawn.
 *
 * Safe to run twice: a place that has its suggestion, or has none for a reason, is not looked at again for that version. While
 * `specs.shared_requirements` is off nothing happens; the next version, or a person who asks for the new words, makes up for it.
 * Log: `specs.shared_requirement.followed` with ids and counts.
 */
import type { SpecsNotifier } from '../../notifications/producers.ts'
import type { JobRegistry } from '../../jobs/registry.ts'
import { ofClosedProject, readOnlyRow } from '../authz.ts'
import { tellOfChanges } from '../source-changes/tell.ts'
import type { SuggestionsEnv } from '../suggestions.ts'
import { enqueueFollowUp, SHARED_REQUIREMENT_JOB } from './queue.ts'
import { readShared } from './store.ts'
import { sharedSourceRef, suggestText, takeBack } from './suggest.ts'

/** Places one run suggests at: each is a change of a live document. */
const BATCH = 40

export interface SharedRequirementJobEnv {
  /** Without a notifier: people hear of the change once, as of a changed source. */
  suggestions: SuggestionsEnv
  notifier?: SpecsNotifier | undefined
  enabled: (orgId: string) => boolean
}

export async function followShared(env: SharedRequirementJobEnv, orgId: string, sharedId: string): Promise<void> {
  const { suggestions } = env
  if (!env.enabled(orgId)) return
  const found = await suggestions.db.withOrg(
    orgId,
    async (tx) => {
      const shared = await readShared(tx, sharedId, 'share')
      if (!shared) return null
      const told = await tellOfChanges(tx, { events: suggestions.events, ...(env.notifier ? { notifier: env.notifier } : {}), now: suggestions.now }, { sharedId })
      const decided = await tx.named('specs.shared.decided')<{ id: string; author: string | null }>`
        select g.id, g.author_user_id as author from requirement_source_shared w join spec_suggestions g on g.org_id = w.org_id and g.id = w.suggestion_id and g.status = 'pending'
          join requirement_sources r on r.org_id = w.org_id and r.id = w.source_id and r.removed_at is null join spec_documents d on d.org_id = r.org_id and d.id = r.document_id
        where w.org_id = ${tx.orgId} and w.shared_id = ${sharedId} and g.source = 'automation' and g.source_key = ${`automation:${sharedSourceRef(sharedId)}`}
          and case when ${shared.withdrawnAt === null} then w.version >= ${shared.version} or w.different_version = ${shared.version} else w.suggested_version is not null end and not ${ofClosedProject(tx, tx.fragment`d.org_id`, tx.fragment`d.project_id`)} order by g.id limit ${BATCH}`
      const places = shared.withdrawnAt
        ? []
        : await tx.named('specs.shared.to_suggest')<{ id: string }>`
            select w.source_id as id from requirement_source_shared w join requirement_sources r on r.org_id = w.org_id and r.id = w.source_id and r.activated_at is not null and r.removed_at is null and r.anchor_gone_at is null
              join spec_documents d on d.org_id = r.org_id and d.id = r.document_id and d.deleted_at is null join spec_projects p on p.org_id = d.org_id and p.id = d.project_id and p.archived_at is null and not ${readOnlyRow(tx)}
              left join specs s on s.org_id = d.org_id and s.id = d.spec_id
            where w.org_id = ${tx.orgId} and w.shared_id = ${sharedId} and (d.spec_id is null or s.deleted_at is null) and w.version < ${shared.version}
              and w.different_version is distinct from ${shared.version} and w.suggested_version is distinct from ${shared.version} order by w.source_id limit ${BATCH + 1}`
      return { shared, told, decided, places: places.map((p) => p.id) }
    },
    { name: 'specs.shared.follow' },
  )
  if (!found) return
  for (const waiting of found.decided) await takeBack(suggestions, orgId, waiting)
  const counts = { suggested: 0, settled: 0, left: 0 }
  const failed: unknown[] = []
  for (const id of found.places.slice(0, BATCH)) {
    try {
      const made = await suggestText(suggestions, orgId, id, null)
      counts['waits' in made ? 'suggested' : 'settled' in made ? 'settled' : 'left']++
    } catch (err) {
      // the other places do not wait for a document that cannot be written now
      failed.push(err)
    }
  }
  suggestions.logger.info('Places of a shared requirement followed', { event: 'specs.shared_requirement.followed', shared_requirement_id: sharedId, version: found.shared.version, told: found.told, withdrawn: found.decided.length, ...counts, failed: failed.length })
  if (found.places.length > BATCH || found.decided.length === BATCH) await suggestions.db.withOrg(orgId, (tx) => enqueueFollowUp(tx, sharedId, suggestions.now() + 1), { name: 'specs.shared.follow_next' })
  if (failed.length > 0) throw failed[0]
}

export function registerSharedRequirementJobs(registry: JobRegistry, env: () => SharedRequirementJobEnv): void {
  if (registry.has(SHARED_REQUIREMENT_JOB)) return
  registry.register(SHARED_REQUIREMENT_JOB, {
    samplePayload: { sharedId: '00000000-0000-4000-8000-000000000001' },
    async handler(payload, ctx) {
      if (ctx.orgId && typeof payload.sharedId === 'string') await followShared(env(), ctx.orgId, payload.sharedId)
    },
  })
}
