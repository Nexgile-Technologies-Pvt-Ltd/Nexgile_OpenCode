/**
 * Which runs have read a document, and in which version (docs/agents/knowledge-bases.md, "Something in a document was wrong"). Triggers write it beside each read (migration 0325). Nothing of
 * a name is in here: a document is known by a digest.
 */
import { createHash } from 'node:crypto'
import type { SqlFragment } from '@nexgile/db/src/sql-tag.ts'
import { all, type AreaTx, partOf, sqlOf } from './internal.ts'
import { FINAL_RUN_STATES } from './runs.ts'

/** Something that runs have read. */
export interface ReadOf {
  /** The numbers that their systems give them, as in `SeenPage.page`: one of these. */
  documents: readonly string[]
  /** In one of these versions, as the system counts. Left out: no matter in which. */
  versions?: readonly string[]
}

const markOf = (document: string): string => createHash('sha256').update(document).digest('hex')
const listOf = (tx: AreaTx, values: readonly string[]): SqlFragment => partOf(tx)`array(select jsonb_array_elements_text(${JSON.stringify(values)}::text::jsonb))`

/** Of the rows `x` of `documents_read`: those of these documents. */
export function isReadOf(tx: AreaTx, { documents, versions }: ReadOf): SqlFragment {
  const part = partOf(tx)
  return part`(x.document = any(${listOf(tx, documents.map(markOf))}) ${versions === undefined ? part`` : part`and x.version = any(${listOf(tx, versions.map((version) => version.slice(0, 200)))})`})`
}

/**
 * A question for the `id` of each run on which these documents may have had an effect, because what one run has read counts for others too (`runFamily`):
 *
 * - whoever has read them
 * - a run that repeats one of these and took over the step that had read them
 * - the runs that have started one of these, up to the first one
 * - the later answers of the same conversation, which have the earlier ones before them
 */
export function touchedBy(tx: AreaTx, read: ReadOf): SqlFragment {
  const part = partOf(tx)
  return part`
    with recursive reads as materialized (
      select x.run_id as id, min(x.at) as at from documents_read x where x.area_id = ${tx.area} and ${isReadOf(tx, read)} group by x.run_id
    ), repeats as (
      select id, id as first from reads
      union select r.id, p.first from repeats p join runs r on r.area_id = ${tx.area} and r.repeats_run_id = p.id
    ), took as (
      select id from reads
      union select p.id from repeats p join reads o on o.id = p.first where p.id <> p.first
        and exists (select 1 from run_steps s where s.area_id = ${tx.area} and s.run_id = p.id and s.taken_from = o.id and o.at between s.started_at and coalesce(s.ended_at, 'infinity'))
    ), above as (
      select r.id, r.parent_run_id, r.case_id, r.workflow, r.created_at from took t join runs r on r.area_id = ${tx.area} and r.id = t.id
      union select r.id, r.parent_run_id, r.case_id, r.workflow, r.created_at from above a join runs r on r.area_id = ${tx.area} and r.id = a.parent_run_id where a.parent_run_id is not null
    )
    select id from above
    union select r.id from above a join runs r on r.area_id = ${tx.area} and r.case_id = a.case_id and r.parent_run_id is null and r.workflow ^@ 'chat:' and r.created_at > a.created_at
      where a.parent_run_id is null and a.workflow ^@ 'chat:'`
}

/** How often one version of a document was read. */
export interface ReadsOfVersion {
  version: string
  runs: number
  /** Of them: not over yet. */
  open: number
  first: Date
  last: Date
}

/** In which versions runs have read this document, the one that was read last first. Tries and tests are not among them. */
export async function listReadsOf(tx: AreaTx, document: string): Promise<ReadsOfVersion[]> {
  return all(await sqlOf(tx)<ReadsOfVersion>`
    select x.version, count(*)::int as runs, count(*) filter (where r.state <> all(string_to_array(${FINAL_RUN_STATES.join(',')}, ',')))::int as open, min(x.at) as first, max(x.at) as last
    from documents_read x join runs r on r.area_id = x.area_id and r.id = x.run_id where x.area_id = ${tx.area} and ${isReadOf(tx, { documents: [document] })}
    group by x.version order by last desc, x.version`)
}
