/**
 * The places of the product that use entries of the company map (CMP-7, docs/cloud/company-map-versions.md, "A new place that uses the map"). Each part says here what one of its places is
 * called, who may see it, where it is, and who hears of a change. Nothing of it is kept beside the use, so a place that was renamed, closed or deleted is right the next time somebody looks.
 *
 * A part whose place is null cannot report a use yet: whoever builds it writes its row here.
 */
import type { OrgTx } from '@nexgile/db'
import type { CompanyMapKey, CompanyMapUsePart } from '@nexgile/platform-client'
import { memberAllows } from '../../authz/policy.ts'
import { isPageOpen } from '../../data-connections/pages.ts'
import { readableKnowledgeFiles } from '../../knowledge/authz.ts'
import { documentPath } from '../../specs/document-path.ts'
import { visibleProjectKeys } from '../../specs/project-requests/store.ts'
import { placeFor } from '../../modules/runners/access.ts'
import { uuidList } from '../../studio/lists.ts'
import { askerOf, openSources, type Viewer } from '../access.ts'
import { seenEntries } from '../counting.ts'
import { nameOf } from '../needs.ts'
import { goalPath } from '../watched-numbers/goal-path.ts'

export interface Place {
  title: string
  /** What more there is to say of it. */
  about: string | null
  /** In this app, behind `/o/<slug>`. Null: there is no page. */
  path: string | null
}
export interface PlacesOf {
  /**
   * Those of these places that this person may see. It runs in the transaction of the person who looks, so what the database keeps from them is left out by itself; everything else is looked at
   * here. One that is left out is counted as "others", or is gone. `using`: which of the entries that were asked for each of them uses.
   */
  seen(tx: OrgTx, viewer: Viewer & { userId: string }, ids: readonly string[], using: ReadonlyMap<string, readonly CompanyMapKey[]>): Promise<Map<string, Place>>
  /** Those that are there at all, each with the people who hear of a change. It runs for no person, in a transaction of the product. */
  there(tx: OrgTx, ids: readonly string[]): Promise<Map<string, readonly string[]>>
}

const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/
const uuids = (ids: readonly string[]): string[] => ids.filter((id) => UUID.test(id))
const enc = encodeURIComponent
type Hears = { id: string; people: Array<string | null> | null }
const hearing = (rows: readonly Hears[]): Map<string, readonly string[]> => new Map(rows.map(({ id, people }) => [id, [...new Set((people ?? []).filter((one) => one !== null))]]))

/** A project of Studio that took entries over. Row-level security shows a person only projects that are not shut to them. */
const studio: PlacesOf = {
  async seen(tx, _viewer, ids) {
    const rows = await tx.named('company_map.places.studio')<{ id: string; title: string }>`select p.id, p.title from studio_projects p where p.org_id = ${tx.orgId} and p.id = any(${uuidList(tx, uuids(ids))}) and p.deleted_at is null`
    return new Map(rows.map(({ id, title }) => [id, { title, about: null, path: `/studio/projects/${id}/map` }]))
  },
  // whoever made it, and whoever looks after who sees it
  there: async (tx, ids) => hearing(await tx.named('company_map.there.studio')<Hears>`
    select p.id, array(select p.created_by union select e.user_id from studio_project_people e where e.org_id = p.org_id and e.project_id = p.id and e.may = 'manage')::text[] as people
    from studio_projects p where p.org_id = ${tx.orgId} and p.id = any(${uuidList(tx, uuids(ids))}) and p.deleted_at is null`),
}

/** An answer that somebody kept. */
const answer: PlacesOf = {
  async seen(tx, viewer, ids) {
    if (!memberAllows(viewer.standing, 'data.ask')) return new Map()
    const rows = await tx.named('company_map.places.answers')<{ id: string; title: string }>`
      select p.id, p.title from data_pages p where p.org_id = ${tx.orgId} and p.id = any(${uuidList(tx, uuids(ids))}) and ${isPageOpen(tx, { ...askerOf(viewer), map: await openSources(tx, viewer) })}`
    return new Map(rows.map(({ id, title }) => [id, { title, about: null, path: `/agents/data/${id}` }]))
  },
  there: async (tx, ids) => hearing(await tx.named('company_map.there.answers')<Hears>`select p.id, array[p.created_by]::text[] as people from data_pages p where p.org_id = ${tx.orgId} and p.id = any(${uuidList(tx, uuids(ids))})`),
}

/** An answer that somebody gets by the clock. It is theirs alone. */
const schedule: PlacesOf = {
  async seen(tx, viewer, ids) {
    const rows = await tx.named('company_map.places.schedules')<{ id: string; title: string; pageId: string }>`
      select s.id, p.title, p.id as "pageId" from data_schedules s join data_pages p on p.org_id = s.org_id and p.id = s.page_id
      where s.org_id = ${tx.orgId} and s.id = any(${uuidList(tx, uuids(ids))}) and s.person_id = ${viewer.userId}`
    return new Map(rows.map(({ id, title, pageId }) => [id, { title, about: null, path: `/agents/data/${pageId}` }]))
  },
  there: async (tx, ids) => hearing(await tx.named('company_map.there.schedules')<Hears>`select s.id, array[s.person_id]::text[] as people from data_schedules s where s.org_id = ${tx.orgId} and s.id = any(${uuidList(tx, uuids(ids))})`),
}

/** A number that somebody watches (USE-6). It is theirs alone. */
const watch: PlacesOf = {
  async seen(tx, viewer, ids) {
    const rows = await tx.named('company_map.places.watches')<{ id: string; numberId: string }>`
      select w.id, w.number_id as "numberId" from company_map_number_watches w where w.org_id = ${tx.orgId} and w.id = any(${uuidList(tx, uuids(ids))}) and w.person_id = ${viewer.userId}`
    const numbers = [...new Set(rows.map(({ numberId }) => numberId))]
    const titles = new Map(numbers.length === 0 ? [] : (await seenEntries(tx, viewer, numbers.map((id) => ({ kind: 'number', id })))).map(({ id, title }) => [id, title]))
    return new Map(rows.flatMap(({ id, numberId }) => (titles.has(numberId) ? [[id, { title: titles.get(numberId)!, about: null, path: `/map/entries?entry=${enc(`number/${numberId}`)}` }] as const] : [])))
  },
  there: async (tx, ids) => hearing(await tx.named('company_map.there.watches')<Hears>`select w.id, array[w.person_id]::text[] as people from company_map_number_watches w where w.org_id = ${tx.orgId} and w.id = any(${uuidList(tx, uuids(ids))})`),
}

/** A goal of a workstream that the number measures, or something beside it that must not get worse (USE-6). Whoever may be in its workspace sees it. */
const goal: PlacesOf = {
  async seen(tx, viewer, ids) {
    const rows = await tx.named('company_map.places.goals')<{ id: string; title: string; workspaceId: string; slug: string }>`
      select g.id, left(g.workstream, 300) as title, g.workspace_id as "workspaceId", g.slug from company_map_number_goals g where g.org_id = ${tx.orgId} and g.id = any(${uuidList(tx, uuids(ids))})`
    const places = new Map<string, boolean>()
    for (const { workspaceId } of rows) if (!places.has(workspaceId)) places.set(workspaceId, (await placeFor(tx, workspaceId, viewer.userId)) !== null)
    return new Map(rows.flatMap(({ id, title, ...at }) => (places.get(at.workspaceId) ? [[id, { title, about: null, path: goalPath(at) }] as const] : [])))
  },
  there: async (tx, ids) => hearing(await tx.named('company_map.there.goals')<Hears>`
    select g.id, array[g.person_id]::text[] as people from company_map_number_goals g join workspaces w on w.id = g.workspace_id
    where g.org_id = ${tx.orgId} and g.id = any(${uuidList(tx, uuids(ids))}) and w.desired_state <> 'deleted' and w.state not in ('deleting', 'deleted')`),
}

const automation: PlacesOf = {
  async seen(tx, { userId }, ids) {
    const rows = await tx.named('company_map.places.automations')<{ id: string; title: string; projectId: string }>`select a.id, a.name as title, a.project_id as "projectId" from automations a where a.org_id = ${tx.orgId} and a.id = any(${uuidList(tx, uuids(ids))})`
    const keys = await visibleProjectKeys(tx, userId, rows.map(({ projectId }) => projectId))
    return new Map(rows.flatMap(({ id, title, projectId }) => (keys.has(projectId) ? [[id, { title, about: keys.get(projectId)!, path: `/specs/${enc(keys.get(projectId)!)}/automations/${id}` }] as const] : [])))
  },
  there: async (tx, ids) => hearing(await tx.named('company_map.there.automations')<Hears>`select a.id, array[a.run_as_user_id, a.updated_by]::text[] as people from automations a where a.org_id = ${tx.orgId} and a.id = any(${uuidList(tx, uuids(ids))})`),
}

/** A word of Specs that means an entry. Those of the organisation are for everybody in it. */
const term: PlacesOf = {
  async seen(tx, { userId }, ids) {
    const rows = await tx.named('company_map.places.terms')<{ id: string; title: string; projectId: string | null }>`select t.id, t.term as title, t.project_id as "projectId" from spec_terms t where t.org_id = ${tx.orgId} and t.id = any(${uuidList(tx, uuids(ids))})`
    const keys = await visibleProjectKeys(tx, userId, rows.map(({ projectId }) => projectId))
    return new Map(rows.flatMap(({ id, title, projectId }) => {
      const key = projectId === null ? null : keys.get(projectId)
      return key === undefined ? [] : [[id, { title, about: key, path: key === null ? null : `/specs/${enc(key)}/settings/terms` }] as const]
    }))
  },
  there: async (tx, ids) => hearing(await tx.named('company_map.there.terms')<Hears>`select t.id, array[coalesce(t.owner_user_id, t.created_by)]::text[] as people from spec_terms t where t.org_id = ${tx.orgId} and t.id = any(${uuidList(tx, uuids(ids))})`),
}

/** A file of Knowledge that names a thing of the map. */
const document: PlacesOf = {
  async seen(tx, { userId }, ids) {
    const files = await readableKnowledgeFiles(tx, userId, uuids(ids))
    const keys = await visibleProjectKeys(tx, userId, [...files.values()].map(({ projectId }) => projectId))
    return new Map([...files.values()].map(({ id, name, projectId }) => {
      const key = projectId === null ? null : (keys.get(projectId) ?? null)
      return [id, { title: name, about: key, path: key === null ? `/specs/knowledge/file/${id}` : `/specs/${enc(key)}/knowledge/${id}` }] as const
    }))
  },
  // one that nobody who looks may open is counted, without a word of it; those of somebody's private area are not even that
  there: (tx, ids) => tx.readFilesAs('platform', async () => hearing(await tx.named('company_map.there.documents')<Hears>`select f.id, '{}'::text[] as people from knowledge_files f where f.org_id = ${tx.orgId} and f.id = any(${uuidList(tx, uuids(ids))}) and f.status <> 'deleted'`)),
}

/** A token with which another program asks. Its own person sees it, and whoever looks after the tokens of the organisation. */
const program: PlacesOf = {
  async seen(tx, { userId, standing }, ids) {
    const rows = await tx.named('company_map.places.programs')<{ id: string; title: string }>`
      select t.id, t.name as title from api_tokens t where t.org_id = ${tx.orgId} and t.id = any(${uuidList(tx, uuids(ids))}) and t.revoked_at is null and (t.user_id = ${userId} or (t.kind = 'service' and ${memberAllows(standing, 'api_token.service.manage')}))`
    return new Map(rows.map(({ id, title }) => [id, { title, about: null, path: '/settings/api-tokens' }]))
  },
  there: async (tx, ids) => hearing(await tx.named('company_map.there.programs')<Hears>`select t.id, array[coalesce(t.user_id, t.created_by)]::text[] as people from api_tokens t where t.org_id = ${tx.orgId} and t.id = any(${uuidList(tx, uuids(ids))}) and t.revoked_at is null`),
}

const REQUIREMENTS_SHOWN = 6
interface RequirementRow { id: string; title: string; projectId: string; kind: string; name: string | null; specSlug: string | null; entries: Record<string, string[]> }
/** A document of Specs with a word of the map in it (USE-5), with the requirements in which it stands. */
const requirement: PlacesOf = {
  async seen(tx, { userId }, ids, using) {
    const rows = await tx.named('company_map.places.requirements')<RequirementRow>`
      select d.id, coalesce(s.title, d.title) as title, d.project_id as "projectId", d.kind, d.name, s.slug as "specSlug", coalesce(r.entries, '{}'::jsonb) as entries
      from spec_documents d left join specs s on s.org_id = d.org_id and s.id = d.spec_id left join spec_map_reads r on r.org_id = d.org_id and r.document_id = d.id
      where d.org_id = ${tx.orgId} and d.id = any(${uuidList(tx, uuids(ids))}) and d.deleted_at is null and d.retired_at is null and s.deleted_at is null`
    const keys = await visibleProjectKeys(tx, userId, rows.map(({ projectId }) => projectId))
    return new Map(rows.flatMap(({ id, title, projectId, kind, name, specSlug, entries }) => {
      const key = keys.get(projectId)
      if (key === undefined) return []
      const numbers = [...new Set((using.get(id) ?? []).flatMap((entry) => entries[nameOf(entry)] ?? []))]
      const more = numbers.length - REQUIREMENTS_SHOWN
      const about = [key, ...(numbers.length > 0 ? [`${numbers.slice(0, REQUIREMENTS_SHOWN).join(', ')}${more > 0 ? ` +${more}` : ''}`] : [])].join(' · ')
      return [[id, { title, about, path: documentPath(key, { id, kind, name, specSlug }) }] as const]
    }))
  },
  // whoever wrote in it last, or began it
  there: async (tx, ids) => hearing(await tx.named('company_map.there.requirements')<Hears>`
    select d.id, array[coalesce(d.authors_since_version[cardinality(d.authors_since_version)], (select v.created_by from spec_document_versions v where v.org_id = d.org_id and v.document_id = d.id and v.created_by is not null order by v.created_at desc, v.id desc limit 1), s.created_by)]::text[] as people
    from spec_documents d left join specs s on s.org_id = d.org_id and s.id = d.spec_id join spec_projects p on p.org_id = d.org_id and p.id = d.project_id
    where d.org_id = ${tx.orgId} and d.id = any(${uuidList(tx, uuids(ids))}) and d.deleted_at is null and d.retired_at is null and s.deleted_at is null and p.archived_at is null`),
}

/** `map` is no row: which entry names another one stands in the map itself (uses.ts). */
export const PLACES: Readonly<Record<Exclude<CompanyMapUsePart, 'map'>, PlacesOf | null>> = { studio, answer, schedule, automation, term, document, program, goal, watch, requirement }
/** The parts that can report a use. */
export type UsingPart = Exclude<CompanyMapUsePart, 'map'>
