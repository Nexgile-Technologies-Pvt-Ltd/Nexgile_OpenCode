/**
 * SGN-6: the rows of requirements that several projects use (migration `shared_requirements`), and what a source of the kind
 * `shared` says of them.
 *
 * - How a place of use stands is worked out from its row and the one of the shared requirement (`stateOf`; the database's own
 *   `shared_requirement_places` for the places a person cannot see). Nothing is written to a place when a version is published.
 * - Locks, always in this order: the document's row, the shared requirement's row, the row of the place.
 */
import type { OrgTx } from '@nexgile/db'
import { REQUIREMENT_SOURCE_LIMITS, SHARED_REQUIREMENT_LIMITS as LIMITS, type RequirementSourceShared, type SharedCounts, type SharedTextChange, type SharedUseState } from '@nexgile/platform-client'
import { parseRequirementsMd } from '@nexgile/spec-model/ears'
import type { SpecLanguage } from '@nexgile/spec-model/ears-languages'
import { placedAs, type RequirementText } from '@nexgile/spec-model/shared-requirements'
import { memberStanding, standingIn } from '../../authz/own-roles.ts'
import { diffBlocks } from '../agent-jobs/block-diff.ts'
import { viewableProjectCondition } from '../authz.ts'
import { uuidArray } from '../work-items/rules.ts'
import { asksOfShared } from './open.ts'

export const SHARED_REQUIREMENTS_FLAG = 'specs.shared_requirements'

const cut = (text: string, max: number) => Array.from(text).slice(0, max).join('')
const sha256Hex = (text: string) => new Bun.CryptoHasher('sha256').update(text).digest('hex')

/** What the publishing project and the requirement were called when a place took the version it has. */
export interface NamedRequirement {
  key: string
  name: string
  requirementId: string
  title: string
}

/** What a source of the kind `shared` stores beside its place; `sharedId` is null of one that was imported. */
export interface UsedRequirement {
  sharedId: string | null
  version: number
  named: NamedRequirement
}

/** `PAY REQ-SEC-003: Session timeout (v2)`: the source's name, wherever only one line is shown. */
export function usedLabel({ named, version }: Pick<UsedRequirement, 'named' | 'version'>): string {
  const end = ` (v${version})`
  return `${cut(`${named.key} ${named.requirementId}: ${named.title.replace(/\s+/g, ' ').trim()}`, REQUIREMENT_SOURCE_LIMITS.labelChars - end.length)}${end}`
}

/** What two uses of the same version of the same requirement have in common. */
export const usedIdentity = (used: UsedRequirement): string => sha256Hex(JSON.stringify([used.sharedId ?? used.named, used.version]))

/** Whether two answers to "what does it say" are one: names the text that a person saw before publishing it. */
export const textDigest = (text: Pick<RequirementText, 'markdown'>): string => sha256Hex(text.markdown)

// ── the shared requirement ──────────────────────────────────────────────────

export interface SharedRow {
  id: string
  projectId: string
  documentId: string | null
  anchor: string
  anchorText: string
  anchorGoneAt: Date | null
  requirementId: string
  title: string
  version: number
  changedAt: Date
  withdrawnAt: Date | null
  withdrawnBy: string | null
  withdrawnNote: string | null
}

const SHARED_COLUMNS = (tx: OrgTx) => tx.fragment`
  q.id, q.project_id as "projectId", q.document_id as "documentId", q.anchor, q.anchor_text as "anchorText", q.anchor_gone_at as "anchorGoneAt", q.requirement_id as "requirementId", q.title, q.version,
  q.changed_at as "changedAt", q.withdrawn_at as "withdrawnAt", q.withdrawn_by as "withdrawnBy", q.withdrawn_note as "withdrawnNote"`

export async function readShared(tx: OrgTx, id: string, lock: 'none' | 'share' | 'update' = 'none'): Promise<SharedRow | null> {
  const locked = lock === 'none' ? tx.fragment`` : lock === 'share' ? tx.fragment`for share` : tx.fragment`for update`
  const [row] = await tx.named('specs.shared.read')<SharedRow>`select ${SHARED_COLUMNS(tx)} from shared_requirements q where q.org_id = ${tx.orgId} and q.id = ${id} ${locked}`
  return row ?? null
}

/** The requirement `anchor` of a document, when it is shared already: also one that was taken out of the text and came back under its ID. */
export async function findShared(tx: OrgTx, documentId: string, anchor: string): Promise<SharedRow | null> {
  const [row] = await tx.named('specs.shared.find')<SharedRow>`
    select ${SHARED_COLUMNS(tx)} from shared_requirements q
    where q.org_id = ${tx.orgId} and q.document_id = ${documentId} and ((q.anchor_gone_at is null and q.anchor = ${anchor}) or (q.anchor_gone_at is not null and q.requirement_id = ${anchor}))
    order by q.anchor_gone_at is not null, q.created_at desc limit 1 for update`
  return row ?? null
}

export async function countShared(tx: OrgTx, projectId: string): Promise<number> {
  const [row] = await tx.named('specs.shared.count')<{ n: number }>`select count(*)::int as n from shared_requirements where org_id = ${tx.orgId} and project_id = ${projectId}`
  return row!.n
}

export interface NewVersion {
  text: RequirementText
  note: string | null
  by: string
  at: Date
}

/** Version 1 of a requirement that was not shared before; its id. */
export async function insertShared(tx: OrgTx, place: { projectId: string; documentId: string; anchor: string; anchorText: string }, version: NewVersion): Promise<string> {
  const id = Bun.randomUUIDv7()
  await tx.named('specs.shared.insert')`
    insert into shared_requirements (id, org_id, project_id, document_id, anchor, anchor_text, requirement_id, title, version, changed_at, created_at)
    values (${id}, ${tx.orgId}, ${place.projectId}, ${place.documentId}, ${place.anchor}, ${place.anchorText}, ${version.text.id}, ${version.text.title}, 1, ${version.at}, ${version.at})`
  await insertVersion(tx, id, place.projectId, 1, version)
  return id
}

/** The next version, of one that was withdrawn too: it is shared again. The caller holds the row's lock. */
export async function addVersion(tx: OrgTx, row: SharedRow, place: { anchor: string; anchorText: string }, version: NewVersion): Promise<void> {
  await tx.named('specs.shared.publish')`
    update shared_requirements set version = version + 1, requirement_id = ${version.text.id}, title = ${version.text.title}, anchor = ${place.anchor}, anchor_text = ${place.anchorText}, anchor_gone_at = null,
      changed_at = ${version.at}, withdrawn_at = null, withdrawn_by = null, withdrawn_note = null
    where org_id = ${tx.orgId} and id = ${row.id}`
  await insertVersion(tx, row.id, row.projectId, row.version + 1, version)
}

async function insertVersion(tx: OrgTx, id: string, projectId: string, version: number, { text, note, by, at }: NewVersion): Promise<void> {
  await tx.named('specs.shared.insert_version')`
    insert into shared_requirement_versions (shared_id, version, org_id, project_id, requirement_id, title, level, markdown, note, published_by, published_at)
    values (${id}, ${version}, ${tx.orgId}, ${projectId}, ${text.id}, ${text.title}, ${text.level}, ${text.markdown}, ${note}, ${by}, ${at})`
}

export async function withdrawShared(tx: OrgTx, id: string, input: { by: string; note: string | null; at: Date }): Promise<void> {
  await tx.named('specs.shared.withdraw')`
    update shared_requirements set withdrawn_at = ${input.at}, withdrawn_by = ${input.by}, withdrawn_note = ${input.note}, changed_at = ${input.at} where org_id = ${tx.orgId} and id = ${id}`
}

export interface VersionRow extends RequirementText {
  sharedId: string
  version: number
  note: string | null
  publishedBy: string | null
  publishedAt: Date
}

const VERSION_COLUMNS = (tx: OrgTx) => tx.fragment`v.shared_id as "sharedId", v.version, v.requirement_id as id, v.title, v.level::int as level, v.markdown, v.note, v.published_by as "publishedBy", v.published_at as "publishedAt"`

/** The versions of a requirement, the newest first. */
export async function versionsOf(tx: OrgTx, sharedId: string, limit: number): Promise<VersionRow[]> {
  return tx.named('specs.shared.versions')<VersionRow>`
    select ${VERSION_COLUMNS(tx)} from shared_requirement_versions v where v.org_id = ${tx.orgId} and v.shared_id = ${sharedId} order by v.version desc limit ${limit}`
}

export async function readVersion(tx: OrgTx, sharedId: string, version: number): Promise<VersionRow | null> {
  const [row] = await tx.named('specs.shared.version')<VersionRow>`select ${VERSION_COLUMNS(tx)} from shared_requirement_versions v where v.org_id = ${tx.orgId} and v.shared_id = ${sharedId} and v.version = ${version}`
  return row ?? null
}

/** One of the project's own list, with its last version and the document it stands in. */
export interface ListedShared extends SharedRow {
  specSlug: string | null
  specTitle: string | null
  /** Null when the document is not there: deleted, or its spec is. */
  document: string | null
  last: VersionRow
}

/** Those of a project, or the one named. Those that are shared now first, by document and place as they were shared. */
export async function listShared(tx: OrgTx, projectId: string, sharedId: string | null = null): Promise<ListedShared[]> {
  const rows = await tx.named('specs.shared.list')<SharedRow & Omit<ListedShared, 'last'> & { level: number; markdown: string; note: string | null; publishedBy: string | null; publishedAt: Date }>`
    select ${SHARED_COLUMNS(tx)}, s.slug as "specSlug", left(s.title, 4000) as "specTitle", case when d.deleted_at is null and (d.spec_id is null or s.deleted_at is null) then d.markdown end as document,
      v.level::int as level, v.markdown, v.note, v.published_by as "publishedBy", v.published_at as "publishedAt"
    from shared_requirements q join shared_requirement_versions v on v.org_id = q.org_id and v.shared_id = q.id and v.version = q.version
      left join spec_documents d on d.org_id = q.org_id and d.id = q.document_id left join specs s on s.org_id = d.org_id and s.id = d.spec_id
    where q.org_id = ${tx.orgId} and q.project_id = ${projectId} and (${sharedId}::uuid is null or q.id = ${sharedId}::uuid)
    order by q.withdrawn_at is not null, q.created_at, q.id limit ${LIMITS.perProject}`
  return rows.map(({ level, markdown, note, publishedBy, publishedAt, ...r }) => ({
    ...r,
    last: { sharedId: r.id, version: r.version, id: r.requirementId, title: r.title, level, markdown, note, publishedBy, publishedAt },
  }))
}

// ── the places of use ───────────────────────────────────────────────────────

interface Stands {
  version: number
  differentVersion: number | null
  keptOf: Date | null
}

/** How a place stands towards the requirement, as `shared_requirement_places` says it. */
export function stateOf(place: Stands, shared: Pick<SharedRow, 'version' | 'changedAt' | 'withdrawnAt'>): SharedUseState {
  if (shared.withdrawnAt) return place.keptOf?.getTime() === shared.changedAt.getTime() ? 'kept' : 'withdrawn'
  if (place.differentVersion === shared.version) return 'different'
  return place.version >= shared.version ? 'same' : 'changed'
}

/** The row of a new source of the kind `shared`. The requirement is locked, so that a version that comes at the same time finds this place, or this one finds it. */
export async function insertSourceShared(tx: OrgTx, sourceId: string, projectId: string, used: UsedRequirement): Promise<void> {
  const shared = used.sharedId === null ? null : await readShared(tx, used.sharedId, 'share')
  await tx.named('specs.shared.source_new')`
    insert into requirement_source_shared (source_id, org_id, project_id, shared_id, version, named)
    values (${sourceId}, ${tx.orgId}, ${projectId}, ${shared?.id ?? null}, ${used.version}, ${used.named as unknown as Record<string, unknown>}::jsonb)`
}

/** Every place that uses these, by requirement: in projects that the reader may not open too, so it is for counting. */
export async function placesOf(tx: OrgTx, sharedIds: readonly string[]): Promise<Map<string, Array<{ sourceId: string; projectId: string; state: SharedUseState }>>> {
  if (sharedIds.length === 0) return new Map()
  const rows = await tx.named('specs.shared.places_of')<{ sharedId: string; sourceId: string; projectId: string; state: SharedUseState }>`
    select shared_id as "sharedId", source_id as "sourceId", project_id as "projectId", state from shared_requirement_places(${uuidArray([...sharedIds])}::uuid[])`
  return Map.groupBy(rows, (r) => r.sharedId)
}

export function countsOf(places: ReadonlyArray<{ projectId: string; state: SharedUseState }>): SharedCounts {
  const n = (...states: SharedUseState[]) => places.filter((p) => states.includes(p.state)).length
  return { places: places.length, projects: new Set(places.map((p) => p.projectId)).size, takenOver: n('same'), open: n('changed', 'withdrawn'), different: n('different'), kept: n('kept') }
}

export interface UseRow extends Stands {
  sourceId: string
  projectId: string
  key: string
  name: string
  documentId: string
  specSlug: string | null
  specTitle: string | null
  anchor: string
  title: string
  differentReason: string | null
  differentAt: Date | null
  differentBy: string | null
  suggested: boolean
}

/**
 * The places of use in projects the person may open: those to decide first, then by project. The uses and their requirements are
 * read once each and then put together: while the statistics do not know rows that were just written, PostgreSQL went through all
 * requirements again for each use, which took more than 15 seconds for 500 uses.
 */
export async function usesFor(tx: OrgTx, userId: string, sharedId: string, limit: number): Promise<UseRow[]> {
  const who = await memberStanding(tx, userId)
  return tx.named('specs.shared.uses')<UseRow>`
    with used as materialized (
      select * from requirement_source_shared where org_id = ${tx.orgId} and shared_id = ${sharedId}
    ), sources as materialized (
      select id, document_id, anchor, anchor_text from requirement_sources
      where org_id = ${tx.orgId} and id = any(array(select source_id from used)) and activated_at is not null and removed_at is null and anchor_gone_at is null
    ), w as materialized (
      select used.*, sources.document_id, sources.anchor, sources.anchor_text from used join sources on sources.id = used.source_id
    )
    select w.source_id as "sourceId", p.id as "projectId", p.key, left(p.name, 200) as name, w.document_id as "documentId", c.slug as "specSlug", left(c.title, 4000) as "specTitle", w.anchor, w.anchor_text as title,
      w.version, w.different_version as "differentVersion", w.kept_of as "keptOf", w.different_reason as "differentReason", w.different_at as "differentAt", left(u.display_name, 200) as "differentBy",
      (q.withdrawn_at is null or w.suggested_version is null) and exists (select 1 from spec_suggestions g where g.org_id = w.org_id and g.id = w.suggestion_id and g.status = 'pending') as suggested
    from w join shared_requirements q on q.org_id = w.org_id and q.id = w.shared_id
      join spec_documents d on d.org_id = w.org_id and d.id = w.document_id and d.deleted_at is null
      join spec_projects p on p.org_id = d.org_id and p.id = d.project_id and p.archived_at is null
      left join spec_project_members pm on pm.project_id = p.id and pm.user_id = ${userId}
      left join specs c on c.org_id = d.org_id and c.id = d.spec_id left join users u on u.id = w.different_by
    where (d.spec_id is null or c.deleted_at is null) and ${viewableProjectCondition(tx, who)}
    order by ${asksOfShared(tx)} desc, lower(p.name), p.id, c.created_at, w.source_id limit ${limit}`
}

// ── what a source says ──────────────────────────────────────────────────────

const languageOf = (markdown: string): SpecLanguage => parseRequirementsMd(markdown).language ?? 'en'

/** What two texts of a requirement say differently, line by line; its ID and the level of its headings are no difference. */
export function textChanges(was: RequirementText, now: RequirementText): SharedTextChange[] {
  const language = languageOf(now.markdown)
  const lines = (r: RequirementText) => placedAs(r, { id: now.id, level: now.level, language }).split('\n').map((line) => line.trimEnd())
  const [a, b] = [lines(was), lines(now)]
  const said = (part: readonly string[]) => cut(part.join('\n').trim(), LIMITS.changeChars)
  return diffBlocks(a, b)
    .map((h) => ({ was: said(a.slice(h.baseFrom, h.baseTo)), now: said(b.slice(h.replyFrom, h.replyTo)) }))
    .filter((c) => c.was !== c.now)
    .slice(0, LIMITS.changes)
}

/** What these sources say of the requirement each came from. With `shown` false (the kill switch, or a past version) no newer one is told of. */
export async function sharedOf(tx: OrgTx, userId: string, sourceIds: readonly string[], shown: boolean): Promise<Map<string, RequirementSourceShared>> {
  if (sourceIds.length === 0) return new Map()
  // a guest is no member (SGN-10): the publishing project is one they may not open
  const me = await standingIn(tx, userId)
  const viewable = me ? viewableProjectCondition(tx, me) : tx.fragment`false`
  const rows = await tx.named('specs.shared.of_sources')<
    Stands & {
      id: string
      sharedId: string | null
      named: NamedRequirement
      differentReason: string | null
      differentAt: Date | null
      differentBy: string | null
      suggestionId: string | null
      suggestedVersion: number | null
      nowVersion: number | null
      changedAt: Date
      withdrawnAt: Date | null
      withdrawnNote: string | null
      projectId: string | null
      key: string | null
      name: string | null
    }
  >`
    select w.source_id as id, w.shared_id as "sharedId", w.version, w.named, w.different_version as "differentVersion", w.kept_of as "keptOf", w.different_reason as "differentReason", w.different_at as "differentAt",
      left(u.display_name, 200) as "differentBy", g.id as "suggestionId", w.suggested_version as "suggestedVersion", q.version as "nowVersion", q.changed_at as "changedAt", q.withdrawn_at as "withdrawnAt", q.withdrawn_note as "withdrawnNote",
      p.id as "projectId", p.key, left(p.name, 200) as name
    from requirement_source_shared w left join shared_requirements q on q.org_id = w.org_id and q.id = w.shared_id left join users u on u.id = w.different_by
      left join spec_suggestions g on g.org_id = w.org_id and g.id = w.suggestion_id and g.status = 'pending'
      left join (select p.id, p.key, p.name from spec_projects p left join spec_project_members pm on pm.project_id = p.id and pm.user_id = ${userId}
        where p.org_id = ${tx.orgId} and p.archived_at is null and ${viewable}) p on p.id = q.project_id
    where w.org_id = ${tx.orgId} and w.source_id = any(${uuidArray([...sourceIds])}::uuid[])`
  const out = new Map<string, RequirementSourceShared>()
  for (const r of rows) {
    const shared = shown && r.nowVersion !== null ? { version: r.nowVersion, changedAt: r.changedAt, withdrawnAt: r.withdrawnAt } : null
    const state = shared ? stateOf(r, shared) : 'same'
    const newer = shared && (state === 'changed' || (state === 'different' && r.version < shared.version)) ? await readVersion(tx, r.sharedId!, shared.version) : null
    const has = newer && (await readVersion(tx, r.sharedId!, r.version))
    out.set(r.id, {
      sharedId: r.sharedId,
      project: { id: r.projectId, key: r.key ?? r.named.key, name: r.name ?? r.named.name },
      requirementId: r.named.requirementId,
      title: r.named.title,
      version: r.version,
      state,
      now: newer && { version: newer.version, note: newer.note, changes: has ? textChanges(has, newer) : [] },
      changedAt: shared && state !== 'same' ? shared.changedAt.toISOString() : null,
      different: shared && r.differentReason !== null ? { reason: r.differentReason, at: r.differentAt!.toISOString(), by: r.differentBy } : null,
      withdrawnNote: state === 'withdrawn' || state === 'kept' ? r.withdrawnNote : null,
      // the words of a version that was withdrawn since are no answer to "keep it or drop it"
      suggestionId: state === 'withdrawn' && r.suggestedVersion !== null ? null : r.suggestionId,
    })
  }
  return out
}

/** The requirement that a source is of, held before the source itself, as whoever publishes a new version has it. Null when it is gone. */
export async function lockSharedOf(tx: OrgTx, sourceId: string): Promise<SharedRow | null> {
  const [of] = await tx.named('specs.shared.place_of')<{ sharedId: string | null }>`select shared_id as "sharedId" from requirement_source_shared where org_id = ${tx.orgId} and source_id = ${sourceId}`
  return of?.sharedId ? readShared(tx, of.sharedId, 'share') : null
}

/** A place with its requirement, both locked: what an answer is written to. Null when the requirement or the place is gone. */
export async function lockPlace(tx: OrgTx, sourceId: string): Promise<{ place: Stands & { differentBy: string | null }; shared: SharedRow } | null> {
  const shared = await lockSharedOf(tx, sourceId)
  if (!shared) return null
  const [place] = await tx.named('specs.shared.place_lock')<Stands & { differentBy: string | null }>`
    select version, different_version as "differentVersion", different_by::text as "differentBy", kept_of as "keptOf" from requirement_source_shared where org_id = ${tx.orgId} and source_id = ${sourceId} for update`
  return place ? { place, shared } : null
}

/** The place has the words of the last version: written there by hand, or by a suggestion that came another way. */
export async function takeVersion(tx: OrgTx, sourceId: string, shared: SharedRow): Promise<void> {
  const [row] = await tx.named('specs.shared.take')<{ named: NamedRequirement }>`
    update requirement_source_shared set version = ${shared.version}, named = named || ${{ requirementId: shared.requirementId, title: shared.title }}::jsonb,
      different_version = null, different_reason = null, different_by = null, different_at = null, kept_of = null
    where org_id = ${tx.orgId} and source_id = ${sourceId} returning named`
  if (!row) return
  const used = { sharedId: shared.id, version: shared.version, named: row.named }
  await tx.named('specs.shared.take_label')`update requirement_sources set label = ${usedLabel(used)}, quote_sha256 = ${usedIdentity(used)} where org_id = ${tx.orgId} and id = ${sourceId}`
}

/**
 * "The text here says it already", or of a withdrawn one "it stays": the entry closes. `again`: the publishing project did
 * something since the person looked; `as_it_was`: there is nothing to say, or somebody said it already.
 */
export async function confirmShared(tx: OrgTx, sourceId: string, changedAt: Date): Promise<{ said: 'taken' | 'again' | 'as_it_was'; sharedId: string | null }> {
  const found = await lockPlace(tx, sourceId)
  if (!found) return { said: 'as_it_was', sharedId: null }
  const { place, shared } = found
  const state = stateOf(place, shared)
  if (state === 'same' || state === 'kept') return { said: 'as_it_was', sharedId: shared.id }
  if (shared.changedAt.getTime() !== changedAt.getTime()) return { said: 'again', sharedId: shared.id }
  if (state === 'withdrawn') await tx.named('specs.shared.keep')`update requirement_source_shared set kept_of = ${shared.changedAt} where org_id = ${tx.orgId} and source_id = ${sourceId}`
  else await takeVersion(tx, sourceId, shared)
  return { said: 'taken', sharedId: shared.id }
}

export async function setDifferent(tx: OrgTx, sourceId: string, input: { version: number; reason: string; by: string; at: Date }): Promise<void> {
  await tx.named('specs.shared.different')`
    update requirement_source_shared set different_version = ${input.version}, different_reason = ${input.reason}, different_by = ${input.by}, different_at = ${input.at} where org_id = ${tx.orgId} and source_id = ${sourceId}`
}

// ── to choose from ──────────────────────────────────────────────────────────

export interface AvailableRow {
  id: string
  projectId: string
  key: string
  name: string
  requirementId: string
  title: string
  version: number
  publishedAt: Date
  text: string
  usedAt: string | null
}

const likePattern = (words: string) => `%${words.replace(/[\\%_]/g, '\\$&')}%`

/** The requirements that a document of `projectId` can take: of projects the person may open, those of the project's programmes first. */
export async function availableFor(tx: OrgTx, userId: string, input: { projectId: string; documentId: string; query: string; limit: number }): Promise<{ items: AvailableRow[]; total: number }> {
  const who = await memberStanding(tx, userId)
  const words = input.query.split(/\s+/).filter(Boolean).slice(0, 8).map(likePattern)
  const matches = words.reduce((all, word) => tx.fragment`${all} and (p.key || ' ' || p.name || ' ' || q.requirement_id || ' ' || q.title || ' ' || v.markdown) ilike ${word}`, tx.fragment`true`)
  const rows = await tx.named('specs.shared.available')<AvailableRow & { total: number }>`
    select q.id, p.id as "projectId", p.key, left(p.name, 200) as name, q.requirement_id as "requirementId", q.title, q.version, v.published_at as "publishedAt", v.markdown as text,
      (select r.anchor from requirement_source_shared w join requirement_sources r on r.org_id = w.org_id and r.id = w.source_id and r.removed_at is null and r.anchor_gone_at is null
        where w.org_id = q.org_id and w.shared_id = q.id and r.document_id = ${input.documentId} order by r.id limit 1) as "usedAt",
      (count(*) over ())::int as total
    from shared_requirements q join shared_requirement_versions v on v.org_id = q.org_id and v.shared_id = q.id and v.version = q.version
      join spec_projects p on p.org_id = q.org_id and p.id = q.project_id and p.archived_at is null
      left join spec_project_members pm on pm.project_id = p.id and pm.user_id = ${userId}
    where q.org_id = ${tx.orgId} and q.withdrawn_at is null and q.project_id <> ${input.projectId} and ${viewableProjectCondition(tx, who)} and ${matches}
    order by exists (select 1 from programme_projects g where g.org_id = q.org_id and g.programme_id = q.project_id and g.project_id = ${input.projectId}) desc, lower(p.name), p.id, q.created_at, q.id limit ${input.limit}`
  return { items: rows.map(({ total: _, ...r }) => r), total: rows[0]?.total ?? 0 }
}

/** Whether the person may put this one into a document of `projectId`: 404 otherwise, as for one that is not there. */
export async function mayTake(tx: OrgTx, userId: string, sharedId: string, projectId: string): Promise<{ key: string; name: string } | null> {
  const who = await memberStanding(tx, userId)
  const [row] = await tx.named('specs.shared.may_take')<{ key: string; name: string }>`
    select p.key, left(p.name, 200) as name from shared_requirements q join spec_projects p on p.org_id = q.org_id and p.id = q.project_id and p.archived_at is null
      left join spec_project_members pm on pm.project_id = p.id and pm.user_id = ${userId}
    where q.org_id = ${tx.orgId} and q.id = ${sharedId} and q.project_id <> ${projectId} and ${viewableProjectCondition(tx, who)}`
  return row ?? null
}
