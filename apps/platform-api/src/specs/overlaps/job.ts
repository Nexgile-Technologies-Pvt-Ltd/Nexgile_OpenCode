/**
 * Looks for open specs that change the same as one that changed (IMP-6), in a job after the change
 * (`onSpecsActivity('overlaps')`), so that saving never waits for it: reads the files of its design again when that is
 * what changed, compares it with every other open spec (three queries, whatever their number), and keeps a row for each
 * pair it finds the first time. The authors are told once for a pair, once more when a shared area becomes a conflict,
 * and once when a wording changed after an agreement (people.ts). A pair that shares nothing any more is left as it is:
 * what is shown is worked out when it is read (store.ts).
 *
 * The jobs of one organisation look one after the other (an advisory lock), so two changes at once tell of a pair once.
 */
import type { Db, OrgTx } from '@nexgile/db'
import type { SpecsNotifier } from '../../notifications/producers.ts'
import type { Logger } from '../../observability/logger.ts'
import { onSpecsActivity, recordSpecsEvent, type SpecsActivityEntry, type SpecsEventContext } from '../activity.ts'
import { readDesignFiles } from './files.ts'
import { tellAuthors, type FoundOverlap } from './people.ts'
import { levelOf, openSpecs, pairsOf, sharedWith } from './store.ts'

export const OVERLAPS_FLAG = 'specs.overlaps'
export const OVERLAPS_SUBSCRIBER = 'overlaps'

/** A work item opens a finished spec again when it is made, restored, moved to it or taken back from done; other changes of it say nothing. */
const ITEM_VERBS = ['specs.work_item.created', 'specs.work_item.updated', 'specs.work_item.restored']
const REPOSITORY_VERBS = ['specs.repository.connected', 'specs.repository.disconnected']
export const OVERLAP_VERBS: readonly string[] = [
  'specs.rule_change.created',
  'specs.rule_change.updated',
  'specs.rule_change.deleted',
  'specs.spec.features_changed',
  'specs.spec.created',
  'specs.spec.restored',
  'specs.feature.join_taken_back',
  'specs.document.changed',
  'specs.phase.reopened',
  'specs.phase.approval_withdrawn',
  ...ITEM_VERBS,
  ...REPOSITORY_VERBS,
]

/** Designs from before this was there that one job reads; the next job reads the rest. */
const UNREAD_DESIGNS = 200

export interface OverlapsEnv {
  db: Db
  /** The audit sink and the counter of subscriber jobs, for the events that tell open pages to read again. */
  events: SpecsEventContext
  notifier: SpecsNotifier
  logger: Logger
  now: () => number
  enabled: (orgId: string) => boolean
}

const lockOrg = (tx: OrgTx) => tx.named('specs.overlaps.lock')`select pg_advisory_xact_lock(hashtextextended(${`specs.overlaps:${tx.orgId}`}, 0))`

/** Compares the spec with the others and keeps what is new; the pairs that somebody is to hear of. */
export async function lookAgain(tx: OrgTx, env: Pick<OverlapsEnv, 'notifier' | 'events'>, specId: string, actorId: string | null, at: Date): Promise<FoundOverlap[]> {
  const shared = await sharedWith(tx, specId)
  if (shared.size === 0) return []
  const specs = await openSpecs(tx, [specId, ...shared.keys()])
  const spec = specs.get(specId)
  if (!spec) return []
  const known = new Map((await pairsOf(tx, specId, { lock: true })).map((p) => [p.otherId, p]))
  const found: FoundOverlap[] = []
  const add: Array<{ id: string; other: string; level: string }> = []
  const raised: string[] = []
  const reworded: string[] = []
  const settled: string[] = []
  for (const [otherId, what] of shared) {
    const other = specs.get(otherId)
    if (!other) continue
    const pair = known.get(otherId)
    const level = levelOf(what)
    if (!pair) {
      const id = Bun.randomUUIDv7()
      add.push({ id, other: otherId, level })
      found.push({ pairId: id, other, news: level, isNew: true })
      continue
    }
    const isStale = pair.agreedKey !== null && pair.agreedKey !== what.key
    if (level === 'conflict' && pair.level === 'area') {
      raised.push(pair.id)
      if (isStale) reworded.push(pair.id)
      found.push({ pairId: pair.id, other, news: 'conflict', isNew: false })
    } else if (isStale && level === 'conflict' && !pair.reopenedAt) {
      reworded.push(pair.id)
      found.push({ pairId: pair.id, other, news: 'reworded', isNew: false })
    } else if (pair.reopenedAt && !isStale) {
      // the wordings are again the ones that were agreed on
      settled.push(pair.id)
    }
  }
  if (add.length > 0) {
    await tx.named('specs.overlaps.found')`
      insert into spec_overlaps (id, org_id, spec_a, spec_b, level, found_at)
      select f.id, ${tx.orgId}, least(${specId}::uuid, f.other), greatest(${specId}::uuid, f.other), f.level, ${at}
      from jsonb_to_recordset((${{ found: add }}::jsonb) -> 'found') as f(id uuid, other uuid, level text)`
  }
  if (raised.length + reworded.length + settled.length > 0) {
    await tx.named('specs.overlaps.note')`
      update spec_overlaps set
        level = case when id = any(array(select v::uuid from jsonb_array_elements_text((${{ ids: raised }}::jsonb) -> 'ids') v)) then 'conflict' else level end,
        reopened_at = case when id = any(array(select v::uuid from jsonb_array_elements_text((${{ ids: reworded }}::jsonb) -> 'ids') v)) then ${at}
                           when id = any(array(select v::uuid from jsonb_array_elements_text((${{ ids: settled }}::jsonb) -> 'ids') v)) then null else reopened_at end
      where org_id = ${tx.orgId} and id = any(array(select v::uuid from jsonb_array_elements_text((${{ ids: [...raised, ...reworded, ...settled] }}::jsonb) -> 'ids') v))`
  }
  await tellAuthors(tx, env.notifier, { spec, found, actorId, at })
  // the pages of both read again: one event for the project, and one for each spec of another project
  const count = (of: readonly FoundOverlap[]) => ({ conflicts: of.filter((f) => f.news !== 'area').length, areas: of.filter((f) => f.news === 'area').length })
  const news = [{ spec, of: found }, ...found.filter((f) => f.other.projectId !== spec.projectId).map((f) => ({ spec: f.other, of: [f] }))]
  for (const n of found.length > 0 ? news : []) {
    await recordSpecsEvent(tx, env.events, {
      projectId: n.spec.projectId,
      verb: 'specs.overlap.found',
      objectType: 'spec',
      objectId: n.spec.id,
      specId: n.spec.id,
      source: 'system',
      data: { project_id: n.spec.projectId, ...count(n.of) },
    })
  }
  return found
}

/** The specs of the project whose design was never read, or (`all`) every one with a design. */
function designsOf(tx: OrgTx, projectId: string, all: boolean): Promise<Array<{ id: string }>> {
  return tx.named('specs.overlaps.designs')<{ id: string }>`
    select s.id from specs s
    where s.org_id = ${tx.orgId} and s.project_id = ${projectId} and s.deleted_at is null and (${all} or s.design_files_at is null)
      and exists (select 1 from spec_documents d where d.org_id = s.org_id and d.spec_id = s.id and d.kind = 'design' and d.deleted_at is null)
    order by s.updated_at desc, s.id ${all ? tx.fragment`` : tx.fragment`limit ${UNREAD_DESIGNS}`}`
}

/** What a change is about: the spec, and whether its design is to be read again; null when it says nothing about overlaps. */
async function specOf(tx: OrgTx, entry: SpecsActivityEntry): Promise<{ id: string; projectId: string; isDesign: boolean } | null> {
  if (entry.verb === 'specs.work_item.updated') {
    const { fields, statusFrom } = entry.data as { fields?: unknown; statusFrom?: unknown }
    if (statusFrom !== 'done' && statusFrom !== 'canceled' && !(Array.isArray(fields) && fields.includes('spec'))) return null
  }
  const documentId = entry.verb === 'specs.document.changed' ? entry.objectId : null
  const [row] = await tx.named('specs.overlaps.changed')<{ id: string; projectId: string; kind: string | null }>`
    select s.id, s.project_id as "projectId", d.kind
    from specs s left join spec_documents d on d.org_id = s.org_id and d.id = ${documentId}::uuid
    where s.org_id = ${tx.orgId} and s.id = ${entry.specId ?? null}::uuid and s.deleted_at is null`
  return row ? { id: row.id, projectId: row.projectId, isDesign: row.kind === 'design' } : null
}

export async function onOverlapActivity(env: OverlapsEnv, entry: SpecsActivityEntry): Promise<void> {
  if (!env.enabled(entry.orgId)) return
  const at = () => new Date(env.now())
  if (REPOSITORY_VERBS.includes(entry.verb)) {
    // the same paths may be in another repository now, or in one that another project has too
    const specs = await env.db.withOrg(entry.orgId, (tx) => designsOf(tx, entry.projectId, true), { name: 'specs.overlaps.designs' })
    for (const { id } of specs) {
      await env.db.withOrg(
        entry.orgId,
        async (tx) => {
          await lockOrg(tx)
          if (await readDesignFiles(tx, { id, projectId: entry.projectId }, at())) await lookAgain(tx, env, id, entry.actorUserId, at())
        },
        { name: 'specs.overlaps.read_again' },
      )
    }
    return
  }
  const found = await env.db.withOrg(
    entry.orgId,
    async (tx) => {
      const spec = await specOf(tx, entry)
      if (!spec) return null
      await lockOrg(tx)
      if (spec.isDesign) await readDesignFiles(tx, spec, at())
      for (const { id } of await designsOf(tx, spec.projectId, false)) await readDesignFiles(tx, { id, projectId: spec.projectId }, at())
      return lookAgain(tx, env, spec.id, entry.actorUserId, at())
    },
    { name: 'specs.overlaps.look' },
  )
  if (found && found.length > 0) {
    env.logger.info('Open specs that change the same were found', {
      event: 'specs.overlaps.found',
      org_id: entry.orgId,
      spec_id: entry.specId ?? undefined,
      conflicts: found.filter((f) => f.news === 'conflict').length,
      areas: found.filter((f) => f.news === 'area').length,
      reworded: found.filter((f) => f.news === 'reworded').length,
    })
  }
}

/** Registers the subscriber (API and worker roles: both record the activity that queues its job). Returns what removes it. */
export function startOverlaps(env: OverlapsEnv): () => void {
  return onSpecsActivity(OVERLAPS_SUBSCRIBER, OVERLAP_VERBS, (entry) => onOverlapActivity(env, entry))
}
