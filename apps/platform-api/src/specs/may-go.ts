/**
 * BIG-1: what of a project may go when little room is left (`specs.room.mayGo`): the features or designs that nobody wrote in,
 * whose feature or code is gone, that have the title of another one, or that nobody touched for a year. A person looks at each
 * and retires, joins or deletes it; nothing is decided here.
 *
 * A feature with others below it is an area of the product: it is named only for its title. What a guide or an agent says of the
 * list is in docs/specs/features.md, "Limits".
 */
import type { OrgTx } from '@nexgile/db'
import { MAY_GO_REASONS, ROOM_LIMITS, type MayGoList, type MayGoReason, type RoomKind } from '@nexgile/platform-client'
import type { DesignScope } from '@nexgile/spec-model/project-docs'
import { isUntouched, starterSettingsOf, type StarterSettings } from './document-facts.ts'

const DAY_MS = 86_400_000
/** Somebody who made it last week may still write in it. */
export const EMPTY_AFTER_DAYS = 30
export const QUIET_AFTER_DAYS = 365
/** A text that nobody wrote in is no longer than this: the hints of the largest starting text take 4 KB. */
const SHORT_BYTES = 16 * 1024

interface Row {
  id: string
  name: string
  title: string
  scope: DesignScope | null
  createdAt: Date
  categoryName: string | null
  startingText: string | null
  updatedAt: Date
  /** Only of a short text that nobody changed for a while, and that its facts do not call written. */
  text: string | null
  isParent: boolean
  isFeatureGone: boolean
  isCodeGone: boolean
  isQuiet: boolean
  otherId: string | null
}

/** Every text that a page starts with is one that nobody wrote in: in each language, of before and of today, and the team's own. */
const isEmpty = (kind: RoomKind, { text, categoryName, startingText, ...row }: Row, settings: StarterSettings): boolean =>
  text !== null && isUntouched({ ...row, kind, markdown: text, specType: null, designLevel: null, category: categoryName === null ? null : { name: categoryName, startingText: startingText ?? '' } }, settings)

function reasonOf(kind: RoomKind, row: Row, settings: StarterSettings): MayGoReason | null {
  if (!row.isParent && isEmpty(kind, row, settings)) return 'empty'
  if (row.isFeatureGone) return 'feature_gone'
  if (!row.isParent && row.isCodeGone) return 'code_gone'
  if (row.otherId !== null) return 'same_title'
  return !row.isParent && row.isQuiet ? 'quiet' : null
}

/** Each table is read once: joined directly, PostgreSQL went through all of the project again for each entry while its statistics did not know rows that were just written. */
export async function mayGo(tx: OrgTx, projectId: string, kind: RoomKind, now: number): Promise<MayGoList> {
  const [emptyBefore, quietBefore] = [new Date(now - EMPTY_AFTER_DAYS * DAY_MS), new Date(now - QUIET_AFTER_DAYS * DAY_MS)]
  const rows = await tx.named('specs.room.may_go')<Row>`
    with live as materialized (
      select d.*, first_value(d.id) over (partition by lower(btrim(d.title)) order by d.created_at, d.id) as first_id
      from spec_documents d
      where d.org_id = ${tx.orgId} and d.project_id = ${projectId} and d.spec_id is null and d.kind = ${kind} and d.deleted_at is null and d.retired_at is null and d.code_release_id is null
    ), linked as materialized (
      select l.document_id, l.spec_id from spec_feature_links l where l.org_id = ${tx.orgId} and l.document_id = any(array(select id from live))
    ), worked as materialized (
      select l.document_id, max(s.updated_at) as at from linked l join specs s on s.org_id = ${tx.orgId} and s.id = l.spec_id and s.deleted_at is null group by l.document_id
    ), parents as materialized (select distinct parent_id as id from live where parent_id is not null
    ), features as materialized (
      select f.id from spec_documents f where f.org_id = ${tx.orgId} and f.id = any(array(select design_feature_id from live)) and f.deleted_at is null and f.retired_at is null
    ), code as materialized (
      select k.document_id, bool_and(k.status = 'missing') as is_gone
      from spec_document_links k where k.org_id = ${tx.orgId} and k.project_id = ${projectId} and k.kind = 'code' group by k.document_id
    )
    select d.id, d.name, d.title, d.design_scope as scope, d.created_at as "createdAt", c.name as "categoryName", c.starting_text as "startingText", d.updated_at as "updatedAt",
      case when d.size_bytes < ${SHORT_BYTES} and d.updated_at < ${emptyBefore} and w.at is null and (not coalesce(d.is_written, false) or d.facts_revision is distinct from d.revision) then d.markdown end as text,
      d.id = any(array(select id from parents)) as "isParent",
      d.kind = 'system_design' and d.design_scope = 'feature' and f.id is null as "isFeatureGone",
      coalesce(code.is_gone, false) as "isCodeGone",
      d.updated_at < ${quietBefore} and coalesce(w.at < ${quietBefore}, true) as "isQuiet",
      nullif(d.first_id, d.id) as "otherId"
    from live d
      left join worked w on w.document_id = d.id
      left join code on code.document_id = d.id
      left join features f on f.id = d.design_feature_id
      left join spec_design_categories c on c.org_id = ${tx.orgId} and c.id = d.design_category_id
    order by d.updated_at, d.id`
  const settings = await starterSettingsOf(tx, projectId)
  const byId = new Map(rows.map((r) => [r.id, r]))
  const found = rows.flatMap((row) => {
    const reason = reasonOf(kind, row, settings)
    return reason === null ? [] : [{ row, reason }]
  })
  const items = found.toSorted((a, b) => MAY_GO_REASONS.indexOf(a.reason) - MAY_GO_REASONS.indexOf(b.reason)).slice(0, ROOM_LIMITS.mayGo)
  return {
    items: items.map(({ row, reason }) => {
      const other = reason === 'same_title' ? byId.get(row.otherId!) : undefined
      return { id: row.id, name: row.name, title: row.title, reason, updatedAt: row.updatedAt.toISOString(), ...(other ? { other: { id: other.id, name: other.name, title: other.title } } : {}) }
    }),
    count: found.length,
  }
}
