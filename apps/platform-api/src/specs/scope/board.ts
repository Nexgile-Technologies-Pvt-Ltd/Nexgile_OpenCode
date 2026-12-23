/**
 * The Scope board (SCP-11, docs/specs/scope.md): the requirements of a spec, or of everything a planned release takes,
 * with what was decided about each, the plan, and the cut that `@nexgile/spec-model/scope` works out from both.
 */
import type { OrgTx } from '@nexgile/db'
import { SCOPE_LIMITS, type DocumentScope, type ScopeBoard, type ScopeOf, type ScopePlan, type ScopeRequirement, type ScopeSettings } from '@nexgile/platform-client'
import { normalizeCriterionId } from '@nexgile/spec-model'
import { DEFAULT_SCOPE_SETTINGS, effortDays, scopeCut, type ScopeCut, type ScopeItem } from '@nexgile/spec-model/scope'
import type { RequirementPlaces } from '@nexgile/spec-model/source-coverage'
import { ApiError } from '../../http/errors.ts'
import { uuids } from '../demands/store.ts'
import { scopeTables } from '../releases/scope.ts'
import { readRelease } from '../releases/store.ts'
import { requirementsOf } from '../source-coverage.ts'
import { getSpecRow } from '../store.ts'
import { OPEN_STATUSES } from '../work-items/rules.ts'
import { scopeRows, type ScopeRow } from './rows.ts'

const L = SCOPE_LIMITS

export const keyOf = (documentId: string, anchor: string): string => `${documentId} ${anchor}`

/** A title as answers give it. */
export const titleOf = (text: string): string => {
  const chars = Array.from(text)
  return chars.length > L.titleChars ? `${chars.slice(0, L.titleChars).join('')}…` : text
}

// ── the settings and the plan ───────────────────────────────────────────────

/** The settings as stored; what is left out, or does not read, has its default. */
export function scopeSettingsOf(raw: unknown): ScopeSettings {
  const given = (raw && typeof raw === 'object' ? raw : {}) as { days?: Partial<Record<'S' | 'M' | 'L', unknown>>; mustShare?: unknown }
  const day = (size: 'S' | 'M' | 'L') => {
    const days = given.days?.[size]
    return typeof days === 'number' && days > 0 && days <= L.effortDaysMax ? days : DEFAULT_SCOPE_SETTINGS.days[size]
  }
  const { mustShare } = given
  return { days: { S: day('S'), M: day('M'), L: day('L') }, mustShare: typeof mustShare === 'number' && mustShare >= 1 && mustShare <= 100 ? Math.round(mustShare) : DEFAULT_SCOPE_SETTINGS.mustShare }
}

export async function readScopeSettings(tx: OrgTx, projectId: string): Promise<ScopeSettings> {
  const [row] = await tx.named('specs.scope.settings')<{ settings: unknown }>`select scope_settings as settings from spec_projects where org_id = ${tx.orgId} and id = ${projectId}`
  return scopeSettingsOf(row?.settings)
}

export interface ScopeTarget {
  type: 'spec' | 'release'
  id: string
  title: string
  /** A release's own date; a spec's is in its plan. */
  date: string | null
  documents: ScopeDocument[]
}

export interface ScopeDocument {
  id: string
  revision: number
  specId: string
  specSlug: string
  specTitle: string
}

/** The requirements documents a board is of. 404 for what is not in the project; 409 `release_frozen`: what a frozen release holds is decided. */
export async function scopeTarget(tx: OrgTx, projectId: string, of: ScopeOf): Promise<ScopeTarget> {
  if ('specId' in of) {
    const spec = await getSpecRow(tx, of.specId)
    if (!spec || spec.projectId !== projectId) throw new ApiError('not_found')
    const documents = await tx.named('specs.scope.spec_document')<ScopeDocument>`
      select d.id, d.revision::float8 as revision, s.id as "specId", s.slug as "specSlug", s.title as "specTitle" from spec_documents d join specs s on s.org_id = d.org_id and s.id = d.spec_id
      where d.org_id = ${tx.orgId} and d.spec_id = ${spec.id} and d.kind = 'requirements' and d.deleted_at is null order by d.created_at limit 1`
    return { type: 'spec', id: spec.id, title: spec.title, date: null, documents }
  }
  const release = await readRelease(tx, of.releaseId)
  if (!release || release.projectId !== projectId) throw new ApiError('not_found')
  if (release.state === 'frozen') throw new ApiError('release_frozen')
  const documents = await tx.named('specs.scope.release_documents')<ScopeDocument>`
    ${scopeTables(tx, projectId, release.scope)}
    select d.id, d.revision::float8 as revision, s.id as "specId", s.slug as "specSlug", s.title as "specTitle"
    from scope_documents d join scope_specs s on s.id = d.spec_id where d.kind = 'requirements' order by s.slug collate "C", d.id`
  return { type: 'release', id: release.id, title: release.name, date: release.date, documents }
}

export async function readPlan(tx: OrgTx, target: Pick<ScopeTarget, 'type' | 'id' | 'date'>): Promise<ScopePlan> {
  const [row] = await tx.named('specs.scope.plan')<ScopePlan>`
    select capacity_days::float8 as "capacityDays", until_date::text as until from scope_plans
    where org_id = ${tx.orgId} and ${target.type === 'spec' ? tx.fragment`spec_id = ${target.id}` : tx.fragment`release_id = ${target.id}`}`
  return { capacityDays: row?.capacityDays ?? null, until: target.type === 'release' ? target.date : (row?.until ?? null) }
}

// ── the requirements ────────────────────────────────────────────────────────

export interface NeededPlace {
  rowId: string
  documentId: string
  anchor: string
  text: string
  importance: ScopeRequirement['importance']
  specTitle: string
}

/** What the requirements of these rows need, of what is still there, by row. */
async function neededBy(tx: OrgTx, rowIds: readonly string[]): Promise<Map<string, NeededPlace[]>> {
  if (rowIds.length === 0) return new Map()
  const rows = await tx.named('specs.scope.needs')<NeededPlace & { of: string }>`
    select n.requirement_id as of, t.id as "rowId", t.document_id as "documentId", t.anchor, t.anchor_text as text, t.importance, s.title as "specTitle"
    from requirement_needs n join requirement_scope t on t.org_id = n.org_id and t.id = n.needs_id
      join spec_documents d on d.org_id = t.org_id and d.id = t.document_id and d.deleted_at is null
      join specs s on s.org_id = d.org_id and s.id = d.spec_id and s.deleted_at is null
    where n.org_id = ${tx.orgId} and n.requirement_id = any(${uuids(rowIds)}::uuid[]) and t.anchor_gone_at is null order by n.created_at, t.id`
  const out = new Map<string, NeededPlace[]>()
  for (const { of, ...place } of rows) out.set(of, [...(out.get(of) ?? []), place])
  return out
}

/** The open work items of these specs that name a requirement of its document, or a criterion of one: the keys of those, by item. */
export async function openItems(tx: OrgTx, documents: readonly ScopeDocument[], requirements: ReadonlyMap<string, readonly RequirementPlaces[]>): Promise<Map<string, string[]>> {
  const out = new Map<string, string[]>()
  if (documents.length === 0) return out
  const rows = await tx.named('specs.scope.items')<{ id: string; specId: string; ids: string[] }>`
    select id, spec_id as "specId", requirement_ids as ids from work_items
    where org_id = ${tx.orgId} and spec_id = any(${uuids(documents.map((d) => d.specId))}::uuid[]) and cardinality(requirement_ids) > 0 and status = any(${`{${OPEN_STATUSES.join(',')}}`}::text[])`
  const bySpec = new Map(documents.map((d) => [d.specId, { document: d, of: new Map((requirements.get(d.id) ?? []).flatMap((r) => r.places.map((p) => [p, r.id] as const))) }]))
  for (const row of rows) {
    const { document, of } = bySpec.get(row.specId)!
    const prefix = `${document.specSlug}:`
    const named = new Set(row.ids.flatMap((id) => of.get(normalizeCriterionId(id.startsWith(prefix) ? id.slice(prefix.length) : id)) ?? []))
    if (named.size > 0) out.set(row.id, [...named].map((anchor) => keyOf(document.id, anchor)))
  }
  return out
}

const isEmpty = (row: ScopeRow) => row.importance === null && row.value === null && row.effort === null && row.saidBy === null

export interface ReadRequirements {
  requirements: ScopeRequirement[]
  /** The row of a requirement, by its key; none while nobody said anything. */
  rows: Map<string, ScopeRow>
  needed: Map<string, NeededPlace[]>
}

/** Every requirement of these documents, in their order, with what stands beside it. */
export async function readRequirements(tx: OrgTx, documents: readonly ScopeDocument[], settings: ScopeSettings): Promise<ReadRequirements> {
  const places = await requirementsOf(tx, documents)
  const rows = new Map((await scopeRows(tx, documents.map((d) => d.id))).map((r) => [keyOf(r.documentId, r.anchor), r]))
  const needed = await neededBy(tx, [...rows.values()].map((r) => r.id))
  const items = new Map<string, number>()
  for (const keys of (await openItems(tx, documents, places)).values()) for (const key of keys) items.set(key, (items.get(key) ?? 0) + 1)
  const requirements = documents.flatMap((d) =>
    (places.get(d.id) ?? []).map((r): ScopeRequirement => {
      const key = keyOf(d.id, r.id)
      const row = rows.get(key)
      const effort = row?.effort ?? null
      return {
        key,
        documentId: d.id,
        specId: d.specId,
        anchor: r.id,
        title: titleOf(r.title),
        importance: row?.importance ?? null,
        value: row?.value ?? null,
        effort,
        days: effort ? effortDays({ size: 'size' in effort ? effort.size : null, days: 'days' in effort ? effort.days : null }, settings) : null,
        saidBy: row?.saidBy ?? null,
        decided: row && !isEmpty(row) ? { byName: row.decidedByName, at: row.decidedAt.toISOString() } : null,
        cutFrom: row?.cutFrom ?? null,
        needs: (row ? (needed.get(row.id) ?? []) : []).map((n) => keyOf(n.documentId, n.anchor)).slice(0, L.needs),
        openItems: items.get(key) ?? 0,
      }
    }),
  )
  return { requirements, rows, needed }
}

const itemOf = (r: ScopeRequirement): ScopeItem => ({ key: r.key, importance: r.importance, value: r.value, days: r.days, needs: r.needs })

export interface ReadBoard {
  board: ScopeBoard
  items: ScopeItem[]
  cut: ScopeCut
  rows: ReadRequirements['rows']
}

export async function readBoard(tx: OrgTx, projectId: string, of: ScopeOf | ScopeTarget, enabled: boolean): Promise<ReadBoard> {
  const target = 'type' in of ? of : await scopeTarget(tx, projectId, of)
  const settings = await readScopeSettings(tx, projectId)
  const { requirements, rows, needed } = await readRequirements(tx, target.documents, settings)
  if (requirements.length > L.requirements) {
    const [limit, max] = ['requirements_per_scope', L.requirements]
    throw new ApiError('limit_reached', `The limit ${limit} (${max}) is reached.`, { details: { limit, max } })
  }
  const plan = await readPlan(tx, target)
  const items = requirements.map(itemOf)
  const cut = scopeCut(items, plan.capacityDays)
  const here = new Set(requirements.map((r) => r.key))
  const elsewhere = new Map([...needed.values()].flat().flatMap((n) => {
    const key = keyOf(n.documentId, n.anchor)
    return here.has(key) ? [] : [[key, { key, documentId: n.documentId, specTitle: n.specTitle, anchor: n.anchor, title: titleOf(n.text), importance: n.importance }] as const]
  }))
  const board: ScopeBoard = {
    enabled,
    of: { type: target.type, id: target.id, title: target.title },
    specs: target.documents.map((d) => ({ id: d.specId, slug: d.specSlug, title: d.specTitle })),
    requirements,
    elsewhere: [...elsewhere.values()],
    plan,
    settings,
    cut,
    digest: new Bun.CryptoHasher('sha256').update(JSON.stringify([plan.capacityDays, items])).digest('hex'),
  }
  return { board, items, cut, rows }
}

/** What was decided about the requirements of the spec that a document is of: its marks, its checks and the task lines without a work item ask. */
export async function documentScope(tx: OrgTx, documentId: string, enabled: boolean): Promise<DocumentScope> {
  const [document] = await tx.named('specs.scope.document')<Omit<ScopeDocument, 'id' | 'revision'> & { projectId: string; id: string | null; revision: number | null }>`
    select r.id, r.revision::float8 as revision, d.project_id as "projectId", s.id as "specId", s.slug as "specSlug", s.title as "specTitle"
    from spec_documents d join specs s on s.org_id = d.org_id and s.id = d.spec_id and s.deleted_at is null
      left join lateral (select x.id, x.revision from spec_documents x where x.org_id = d.org_id and x.spec_id = d.spec_id and x.kind = 'requirements' and x.deleted_at is null order by x.created_at limit 1) r on true
    where d.org_id = ${tx.orgId} and d.id = ${documentId} and d.deleted_at is null`
  if (!document) throw new ApiError('not_found')
  const settings = await readScopeSettings(tx, document.projectId)
  const { id, revision, specSlug } = document
  // a bug report has none
  if (id === null || revision === null) return { enabled, specSlug, settings, items: [] }
  const { requirements } = await readRequirements(tx, [{ ...document, id, revision }], settings)
  return { enabled, specSlug, settings, items: requirements.filter((r) => r.decided !== null || r.needs.length > 0).slice(0, L.requirements) }
}
