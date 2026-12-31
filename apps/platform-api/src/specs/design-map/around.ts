/**
 * MAP-3: what the rest of a project says of the things on its map (known.ts puts it on the boxes): the differences between code and
 * documents, the items that somebody works on, whether the criteria are proved, and what the newest frozen release holds.
 *
 * - Read in the transaction of the person: what they may not see is not in the rows, and nothing says that something is left out. A
 *   difference comes with its number and its places alone; its page says more to whoever may read it.
 * - Each of the four stands on its own (a savepoint for each): one that cannot be read is named in `failed`, and the map is there.
 * - The criteria and the release are read only when the map shows them.
 * - Nothing is worked out here a second time: which differences wait is `waitsSql` of the differences, which criteria count is what the
 *   project's home counts, and whether one is proved is what its connections say.
 */
import { isDbUnavailable, type OrgTx } from '@nexgile/db'
import { CLOUD_RUN_ACTIVE_STATUSES, DESIGN_MAP_LIMITS, DESIGN_MAP_SHOWS, type DesignMapFact, type DesignMapShow, type ProofState } from '@nexgile/platform-client'
import { parseItemMention } from '@nexgile/spec-editor/mentions'
import { waitsForSql, waitsSql } from '../../drift/differences/store.ts'
import { ApiError } from '../../http/errors.ts'
import type { Logger } from '../../observability/logger.ts'
import { criteriaTextOf } from '../../testing/store.ts'
import { lastTelling, type LastResult } from '../connections/details.ts'
import { proofOf, testProof } from '../connections/proof.ts'
import { criterionRows } from '../home-stages.ts'
import { wordingKey } from '../rule-certainty.ts'
import type { Place, SystemMap } from './build.ts'
import { NOTHING_AROUND, type AroundAsk, type AroundDifference, type AroundItem, type AroundRelease, type AroundWork, type DocumentPlace, type MapAround } from './known.ts'
import { repositoryNames } from './read.ts'
import { ofToday } from '../past-work/today.ts'

/** Differences and items that are read: a project with more has them in their lists. */
const ROWS = 2_000
const DAY_MS = 86_400_000

export interface AroundOptions {
  show: DesignMapShow
  /** `specs.drift_differences`. */
  differences: boolean
  /** The Tests module is on, and the reader may read it. */
  tests: boolean
  /** The reader may know what agents do now; a guest of the project may not. */
  runs: boolean
  /** The reader and the people they stand in for (SGN-8). */
  me: readonly string[]
  now: number
  logger: Pick<Logger, 'warn'>
  /** Tests only: throws for what should fail. */
  beforeFact?(fact: DesignMapFact): void
}

const ids = (tx: OrgTx, values: readonly string[]) => tx.fragment`array(select v::uuid from jsonb_array_elements_text((${{ v: [...values] }}::jsonb) -> 'v') as v)`
const names = (tx: OrgTx, values: readonly string[]) => tx.fragment`array(select v from jsonb_array_elements_text((${{ v: [...values] }}::jsonb) -> 'v') as v)`

/** Those that wait, and those that were decided and whose sides do not agree yet: the ones that the project's home counts as waiting. */
async function differencesOf(tx: OrgTx, projectId: string, me: readonly string[]): Promise<AroundDifference[]> {
  const rows = await tx.named('specs.design_map.differences_known')<{ number: number; waits: boolean; isMine: boolean; itemId: string | null; places: Array<{ documentId: string | null; heading: string | null; repositoryId: string | null; repository: string | null; path: string | null }> }>`
    with n as materialized (
      select d.id, d.number, d.state, d.since, d.work_item_id, ${waitsSql(tx, projectId)} as waits, coalesce(${waitsForSql(tx, me)}, false) as mine
      from drift_differences d where d.org_id = ${tx.orgId} and d.project_id = ${projectId} and not d.before_merge and d.state in ('open', 'asked', 'code_wrong', 'text_wrong'))
    select n.number, n.waits, n.waits and n.mine as "isMine", n.work_item_id as "itemId",
      (select coalesce(jsonb_agg(jsonb_build_object('documentId', x.document_id, 'heading', x.anchor_text, 'repositoryId', x.repository_id, 'repository', r.full_name, 'path', x.path) order by x.position), '[]')
       from drift_difference_places x left join repositories r on r.org_id = x.org_id and r.id = x.repository_id
       where x.org_id = ${tx.orgId} and x.difference_id = n.id and x.gone_at is null) as places
    from n where n.waits or n.state in ('code_wrong', 'text_wrong')
    order by n.waits desc, (n.waits and n.mine) desc, n.since desc, n.number desc limit ${ROWS}`
  // the boxes name a repository the same way, also for a guest, who may not read its name
  const nameOf = rows.some((r) => r.places.some((p) => p.path !== null)) ? await repositoryNames(tx, projectId) : () => null
  return rows.map((r) => ({
    number: r.number,
    state: r.waits ? 'waits' : 'decided',
    isMine: r.isMine,
    itemId: r.itemId,
    places: r.places.flatMap((p): Array<DocumentPlace | Place> => (p.documentId !== null ? [{ documentId: p.documentId, heading: p.heading }] : p.path !== null ? [{ repository: nameOf(p.repositoryId) ?? p.repository, path: p.path }] : [])),
  }))
}

/**
 * The specs whose requirements, bug report or tasks link one of the map's documents, are linked by one, or name a component; and those that change a
 * feature with a design of its own (MAP-4). It begins at the texts of the specs: PostgreSQL, which cannot know how many links the 1,000 designs of a
 * large project have, else compared all of them with each text again (BIG-1: 5 ms, not 700).
 */
async function asksOf(tx: OrgTx, projectId: string, documents: readonly string[]): Promise<AroundAsk[]> {
  const rows = await tx.named('specs.design_map.asks')<{ spec: string; documentId: string | null; href: string | null }>`
    with texts as materialized (
      select d.id, s.slug from specs s join spec_documents d on d.org_id = s.org_id and d.spec_id = s.id
      where s.org_id = ${tx.orgId} and s.project_id = ${projectId} and s.deleted_at is null and d.kind in ('requirements', 'bugfix', 'tasks') and d.deleted_at is null
    ), designs as materialized (
      select v::uuid as id from jsonb_array_elements_text((${{ v: [...documents] }}::jsonb) -> 'v') as v
    ), out_of as materialized (
      select l.document_id, l.kind, l.target_document_id, l.href from spec_document_links l
      where l.org_id = ${tx.orgId} and l.document_id = any(array(select id from texts)) and (l.kind = 'document' or l.href like '%/design/components/%')
    ), in_to as materialized (
      select l.document_id, l.target_document_id from spec_document_links l
      where l.org_id = ${tx.orgId} and l.target_document_id = any(array(select id from texts)) and l.kind = 'document'
    )
    select distinct x.spec, x.design as "documentId", x.href
    from (
      select t.slug as spec, l.target_document_id as design, null::text as href
      from out_of l join texts t on t.id = l.document_id where l.kind = 'document' and l.target_document_id = any(array(select id from designs))
      union all
      select t.slug, l.document_id, null from in_to l join texts t on t.id = l.target_document_id where l.document_id = any(array(select id from designs))
      union all
      select t.slug, null, l.href from out_of l join texts t on t.id = l.document_id where l.href like '%/design/components/%'
    ) x
    union
    select s.slug, d.id, null from spec_documents d
      join spec_feature_links l on l.org_id = d.org_id and l.document_id = d.design_feature_id
      join specs s on s.org_id = l.org_id and s.id = l.spec_id and s.project_id = ${projectId} and s.deleted_at is null
    where d.org_id = ${tx.orgId} and d.id = any(${ids(tx, documents)}) and d.design_scope = 'feature'
    limit ${ROWS}`
  return rows.map(({ spec, documentId, href }) => {
    const mention = href === null ? null : parseItemMention(href)
    return { spec, documentId, component: mention?.kind === 'component' ? mention.ref : null }
  })
}

/** An item `i` as known.ts asks for it, with the pages that somebody put on it; one whose spec was deleted is no item any more. */
const itemColumns = (tx: OrgTx) => tx.fragment`
  i.id, s.slug as spec,
  (select coalesce(jsonb_agg(jsonb_build_object('documentId', l.document_id, 'heading', l.heading_text)), '[]') from work_item_context_links l where l.org_id = i.org_id and l.item_id = i.id and l.document_id is not null) as places`
const withSpec = (tx: OrgTx) => tx.fragment`left join specs s on s.org_id = i.org_id and s.id = i.spec_id`

/** The items that are in progress or in review, and those that an agent has. */
const workOf = (tx: OrgTx, projectId: string, runs: boolean): Promise<AroundWork[]> =>
  tx.named('specs.design_map.work')<AroundWork>`
    with running as materialized (
      select x.item, (array_agg(x.status order by x.at desc))[1] as status from (
        select r.work_item_id as item, r.status, r.created_at as at from work_item_runs r
        where r.org_id = ${tx.orgId} and r.project_id = ${projectId} and r.work_item_id is not null and r.status = any(${names(tx, CLOUD_RUN_ACTIVE_STATUSES)})
        union all
        select m.item_id, r.status, r.created_at from work_item_runs r join work_item_run_items m on m.org_id = r.org_id and m.run_id = r.id
        where r.org_id = ${tx.orgId} and r.project_id = ${projectId} and r.status = any(${names(tx, CLOUD_RUN_ACTIVE_STATUSES)})
      ) x where ${runs} group by x.item)
    select ${itemColumns(tx)}, p.key || '-' || i.number as key, left(i.title, 300) as title, i.status, running.status as run
    from work_items i join spec_projects p on p.org_id = i.org_id and p.id = i.project_id ${withSpec(tx)} left join running on running.item = i.id
    where i.org_id = ${tx.orgId} and i.project_id = ${projectId} and s.deleted_at is null
      and (i.status in ('in_progress', 'in_review') or (running.item is not null and i.status not in ('done', 'canceled')))
    order by i.status, i.number limit ${ROWS}`

/** The criteria of these specs, each with whether its tests prove it, as "Connections" says it. */
async function criteriaOf(tx: OrgTx, projectId: string, specs: readonly string[]): Promise<Map<string, Array<{ id: string; state: ProofState }>>> {
  const out = new Map<string, Array<{ id: string; state: ProofState }>>()
  if (specs.length === 0) return out
  const rows = await tx.named('specs.design_map.criteria')<{ spec: string; specId: string; id: string }>`
    select r."specSlug" as spec, r."specId", r."criterionId" as id from (${criterionRows(tx, projectId)}) r where r."specSlug" = any(${names(tx, specs)}) order by r."specSlug", r.position`
  const specIds = [...new Set(rows.map((r) => r.specId))]
  if (specIds.length === 0) return out
  const tests = await tx.named('specs.design_map.proofs')<{ specId: string; id: string; key: string | null; last: LastResult | null }>`
    select cc.spec_id as "specId", cc.criterion_id as id, cc.criterion_key as key, ${lastTelling(tx)} as last
    from test_case_criteria cc join test_cases c on c.org_id = cc.org_id and c.id = cc.case_id and c.deleted_at is null and c.status = 'active'
    where cc.org_id = ${tx.orgId} and cc.spec_id = any(${ids(tx, specIds)})`
  // a pass proves the words that the test was linked to: only where one passed is the text read
  const texts = await criteriaTextOf(tx, [...new Set(tests.flatMap((t) => (t.last?.result === 'pass' && t.last.same && t.key !== null ? [t.specId] : [])))])
  const of = Map.groupBy(tests, (t) => `${t.specId}/${t.id}`)
  for (const r of rows) {
    const states = (of.get(`${r.specId}/${r.id}`) ?? []).map((t) => {
      const now = texts.get(t.specId)?.get(t.id)
      return testProof(t.last, t.key === null || now === undefined || wordingKey(now) === t.key)
    })
    out.set(r.spec, [...(out.get(r.spec) ?? []), { id: r.id, state: proofOf(states) }])
  }
  return out
}

/** The newest frozen release of the whole project, with the texts that these documents had in it, and the items that were finished since. */
async function releaseOf(tx: OrgTx, projectId: string, documents: readonly string[]): Promise<AroundRelease | null> {
  const [release] = await tx.named('specs.design_map.release')<{ id: string; name: string; at: Date }>`
    select id, name, frozen_at as at from spec_releases
    where org_id = ${tx.orgId} and project_id = ${projectId} and state = 'frozen' and deleted_at is null and scope ->> 'type' = 'project'
    order by frozen_at desc, id desc limit 1`
  if (!release) return null
  const held = await tx.named('specs.design_map.held')<{ id: string; text: string | null }>`
    select h.document_id as id, case when v.markdown_sha256 <> d.markdown_sha256 then v.markdown end as text
    from spec_release_documents h join spec_document_versions v on v.id = h.version_id and v.org_id = h.org_id join spec_documents d on d.org_id = h.org_id and d.id = h.document_id
    where h.org_id = ${tx.orgId} and h.release_id = ${release.id} and h.document_id = any(${ids(tx, documents)})`
  const done = await tx.named('specs.design_map.done')<AroundItem & { places: DocumentPlace[] }>`
    with was as materialized (
      select (e ->> 'id')::uuid as id from spec_release_records r cross join lateral jsonb_array_elements(r.entries) e
      where r.org_id = ${tx.orgId} and r.release_id = ${release.id} and r.section = 'workItems' and e ->> 'status' = 'done')
    select ${itemColumns(tx)} from work_items i ${withSpec(tx)}
    where i.org_id = ${tx.orgId} and i.project_id = ${projectId} and i.status = 'done' and s.deleted_at is null and i.id not in (select id from was) and ${ofToday(tx, 'i')}
    order by i.number desc limit ${ROWS}`
  return { ...release, held: new Map(held.map((h) => [h.id, h.text])), done }
}

export async function readAround(tx: OrgTx, projectId: string, map: SystemMap, o: AroundOptions): Promise<MapAround> {
  const failed = new Set<DesignMapFact>()
  const one = async <T>(fact: DesignMapFact, without: T, read: () => Promise<T>): Promise<T> => {
    await tx.named('specs.design_map.fact_begin')`savepoint design_map_fact`
    try {
      o.beforeFact?.(fact)
      const value = await read()
      await tx.named('specs.design_map.fact_end')`release savepoint design_map_fact`
      return value
    } catch (err) {
      // without a database there is no map either; a statement that took too long is this one's own
      if (err instanceof ApiError || (isDbUnavailable(err) && err.reason !== 'statement_timeout')) throw err
      await tx.named('specs.design_map.fact_undo')`rollback to savepoint design_map_fact`
      failed.add(fact)
      o.logger.warn('What a map shows of the project could not be read', { event: 'specs.design_map.fact_failed', fact, project_id: projectId, err })
      return without
    }
  }
  const documents = map.input.documents.map((d) => d.id)
  const shows = DESIGN_MAP_SHOWS.filter((s) => s !== 'tests' || o.tests)
  if (documents.length === 0) return { ...NOTHING_AROUND, shows }
  let asked: AroundAsk[] | null = null
  const asks = async () => (asked ??= await asksOf(tx, projectId, documents))

  const differences = o.differences ? await one('differences', [], () => differencesOf(tx, projectId, o.me)) : []
  const work = await one('work', [], async () => {
    await asks()
    return workOf(tx, projectId, o.runs)
  })
  const criteria =
    o.show === 'tests' && o.tests
      ? await one('tests', null, async () => {
          const specs = new Set([...map.input.documents.flatMap((d) => (d.scope === null && d.spec !== null ? [d.spec] : [])), ...(await asks()).map((a) => a.spec)])
          return criteriaOf(tx, projectId, [...specs])
        })
      : null
  const release =
    o.show === 'changes'
      ? await one('changes', null, async () => {
          await asks()
          return releaseOf(tx, projectId, documents)
        })
      : null
  return { differences, asks: asked ?? [], work, criteria, release, shows, failed, checkedAfter: new Date(o.now - DESIGN_MAP_LIMITS.checkedDays * DAY_MS) }
}
