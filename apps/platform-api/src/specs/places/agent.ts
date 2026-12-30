/**
 * RPL-7: what somebody in one place can do today, as an agent reads it (`list_live_features`): each feature of the project with
 * its state there, which system counts for it, and the rules of that side. So "Can a customer in France pay by invoice?" is
 * answered with the rule of the old system while the feature is not live in France, and with the new rule for Germany,
 * where it is. The features of the old system that no feature of the new one stands for come after them.
 *
 * - `counts` says which side: `new` where the feature is live, `both` in a pilot, `old` where it is not live and an old
 *   system has it, `none` where nothing does.
 * - The words of the old rules are only for somebody who may read the old project (`rules: null` for another).
 * - Names of places are only for people with a role of their own on the project; the caller resolves the place.
 * - A place that is called as one of the project's variants (SCP-10) gets the new rules as they hold for that one. For another,
 *   each rule comes with its marks. A person who does not see the names gets the marks too: the rules would tell the place.
 *   The old rules go by the variants of the old project in the same way.
 */
import type { OrgTx } from '@nexgile/db'
import { SPECS_MCP_LIMITS } from '@nexgile/platform-client/mcp-tools'
import { NOT_YET, usedIn, type PlaceCell, type PlaceState } from '@nexgile/spec-model/places'
import type { ProjectVariants, Variant } from '@nexgile/spec-model/variant-marks'
import { featureRulesFor, hasVariantMarks } from '@nexgile/spec-model/variant-view'
import { syncProjectRules } from '../feature-rules.ts'
import { likePattern } from '../../automations/test-runs.ts'
import { viewerOf } from '../parity/reads.ts'
import { readPlans, syncPlan } from '../parity/sync.ts'
import { HOLDS } from '../rule-certainty.ts'
import { projectVariants, variantCalled } from '../variants/store.ts'
import { uuidArray } from '../work-items/rules.ts'
import { cellsOf, placeFeatures } from './service.ts'
import { readPlaces, readStates, readWord, statesInPlace, type PlaceRow } from './store.ts'

export interface AgentRule {
  ref: string | null
  text: string
}
export interface AgentRules {
  /** Null: this person may not read them. */
  rules: AgentRule[] | null
  /** Rules past the limit of one answer. */
  more: number
}
export interface AgentFeature {
  /** The feature document; null for a feature that only the old system has. */
  name: string | null
  title: string
  state: PlaceState
  since: string | null
  counts: 'new' | 'both' | 'old' | 'none'
  /** Its rules in the new system: with `counts` new and both. */
  now: AgentRules | null
  /** What the old system has in its place: with `counts` old and both. */
  old: Array<{ name: string; system: string; variant: Variant | null } & AgentRules>
}

const cut = (s: string, max: number) => ([...s].length > max ? `${[...s].slice(0, max - 1).join('')}…` : s)
const LIMITS = SPECS_MCP_LIMITS
const words = (query: string | undefined) => (query ?? '').normalize('NFC').split(/\s+/u).filter(Boolean).slice(0, 20)

interface OldItem {
  itemId: string
  planId: string
  name: string
  system: string
  /** The old project and the feature's document there; null once it is gone. */
  oldProjectId: string | null
  documentId: string | null
  /** The features of the project that stand for it. */
  features: string[]
}

/** The features of the old systems, in the order of the plans; somebody dropped a feature: nothing stands for it. */
async function oldItems(tx: OrgTx, projectId: string, planIds: readonly string[]): Promise<OldItem[]> {
  if (planIds.length === 0) return []
  return tx.named('specs.places.agent_old')<OldItem>`
    select i.id as "itemId", i.plan_id as "planId", i.old_name as name, p.old_project_name as system, p.old_project_id as "oldProjectId", i.old_feature_id as "documentId",
      coalesce((select array_agg(distinct t.feature_id::text) from parity_targets t where t.org_id = i.org_id and t.item_id = i.id and t.rule_id is null and t.feature_id is not null and t.gone is null and i.state <> 'dropped'), '{}') as features
    from parity_items i join parity_plans p on p.org_id = i.org_id and p.id = i.plan_id
    where i.org_id = ${tx.orgId} and i.project_id = ${projectId} and i.plan_id = any(${uuidArray(planIds)}::uuid[]) and i.level = 'feature' and i.old_name is not null and i.old_gone is null
    order by p.created_at, p.id, i.position, i.id`
}

/** Which features and old items hold every word: in the name, or in a rule this person may read. */
async function matching(tx: OrgTx, projectId: string, readable: readonly string[], query: string | undefined): Promise<{ docs: Set<string>; items: Set<string> } | null> {
  const patterns = words(query).map((w) => likePattern(w)!)
  if (patterns.length === 0) return null
  const all = { v: patterns }
  const docs = await tx.named('specs.places.agent_docs')<{ id: string }>`
    select d.id from spec_documents d where d.org_id = ${tx.orgId} and d.project_id = ${projectId} and d.kind = 'feature' and d.spec_id is null and d.deleted_at is null and d.retired_at is null
      and not exists (select 1 from jsonb_array_elements_text((${all}::jsonb) -> 'v') w(p) where not (d.title ilike w.p or d.name ilike w.p
        or exists (select 1 from feature_rules r where r.org_id = d.org_id and r.document_id = d.id and r.gone_at is null and (r.text ilike w.p or r.ref ilike w.p))))`
  const items = await tx.named('specs.places.agent_items')<{ id: string }>`
    select i.id from parity_items i where i.org_id = ${tx.orgId} and i.project_id = ${projectId} and i.level = 'feature' and i.old_name is not null and i.old_gone is null
      and not exists (select 1 from jsonb_array_elements_text((${all}::jsonb) -> 'v') w(p) where not (i.old_name ilike w.p
        or (i.plan_id = any(${uuidArray(readable)}::uuid[]) and exists (select 1 from parity_items r where r.org_id = i.org_id and r.parent_id = i.id and r.level = 'rule' and r.old_gone is null and (r.old_text ilike w.p or r.old_ref ilike w.p)))))`
  return { docs: new Set(docs.map((d) => d.id)), items: new Set(items.map((i) => i.id)) }
}

type RuleRow = AgentRule & { of: string; n: number }
const collected = (rows: readonly RuleRow[]): Map<string, AgentRules> =>
  new Map([...Map.groupBy(rows, (r) => r.of)].map(([of, list]) => [of, { rules: list.map((r) => ({ ref: r.ref, text: cut(r.text, LIMITS.placeRuleChars) })), more: list[0]!.n - list.length }]))
const NONE: AgentRules = { rules: [], more: 0 }

/** The rules of the documents that have marks: for one variant, or each with what its marks say. */
async function markedRules(tx: OrgTx, documentIds: readonly string[], variants: ProjectVariants, variant: Variant | null): Promise<Map<string, AgentRules>> {
  if (variants.length === 0 || documentIds.length === 0) return new Map()
  const docs = await tx.named('specs.places.agent_marked')<{ id: string; markdown: string }>`
    select id, markdown from spec_documents where org_id = ${tx.orgId} and id = any(${uuidArray(documentIds)}::uuid[]) and markdown ~* '(^|\n)[ \t]*([-*+][ \t]+)?[_*](vari|val|wert)'`
  return new Map(
    docs.filter((d) => hasVariantMarks(d.markdown)).map((d) => {
      const rules = featureRulesFor(d.markdown, variants, variant ? [variant.code] : [])
      const said = rules.slice(0, LIMITS.placeRules).map(({ ref, text, marks }) => {
        const more = marks === null ? '' : ` (${cut(marks, LIMITS.placeRuleChars / 2)})`
        return { ref, text: `${cut(text, LIMITS.placeRuleChars - more.length)}${more}` }
      })
      return [d.id, { rules: said, more: rules.length - said.length }]
    }),
  )
}

/** The old rules that have marks, by their documents, and the variant of each old project that the place is called as. */
async function markedOldRules(tx: OrgTx, items: readonly OldItem[], placeName: string | null): Promise<{ rules: Map<string, AgentRules>; variants: Map<string, Variant | null> }> {
  const [rules, variants] = [new Map<string, AgentRules>(), new Map<string, Variant | null>()]
  for (const [projectId, mine] of Map.groupBy(items, (i) => i.oldProjectId)) {
    if (projectId === null) continue
    const { dimensions } = await projectVariants(tx, projectId)
    const variant = placeName === null ? null : variantCalled(dimensions, placeName)
    variants.set(projectId, variant)
    for (const [id, found] of await markedRules(tx, mine.flatMap((i) => i.documentId ?? []), dimensions, variant)) rules.set(id, found)
  }
  return { rules, variants }
}

/** Which system counts in a place where the feature has this state; `old`: whether an old one has it. */
export const countsIn = (state: PlaceState, old: boolean): 'new' | 'both' | 'old' | 'none' => (usedIn(state) === 'old' && !old ? 'none' : usedIn(state))

/** One page of what holds in `place`, features with every word of `query` only. */
export async function featuresInPlace(
  tx: OrgTx,
  projectId: string,
  place: PlaceRow,
  actor: { userId: string; scopes?: readonly string[] },
  { query, feature, offset, limit, at, variants, named }: { query?: string; feature?: string; offset: number; limit: number; at: Date; variants: ProjectVariants; named: boolean },
): Promise<{ features: AgentFeature[]; variant: Variant | null; total: number; next: number | null }> {
  await syncProjectRules(tx, projectId, at)
  const readable = new Set<string>()
  const plans: string[] = []
  for (const { id } of await readPlans(tx, projectId)) {
    const plan = (await syncPlan(tx, projectId, id, at))!
    plans.push(id)
    if ((await viewerOf(tx, plan, actor, false)).old) readable.add(id)
  }
  const old = await oldItems(tx, projectId, plans)
  const found = await matching(tx, projectId, [...readable], query)
  const stand = new Map<string, OldItem[]>()
  for (const item of old) for (const f of item.features) stand.set(f, [...(stand.get(f) ?? []), item])
  const here = await placeFeatures(tx, projectId)
  const wanted = feature === undefined ? here : here.filter((f) => sameFeature(f, feature))
  const live = new Set(here.map((f) => f.id))
  const list = [
    ...wanted.filter((f) => !found || found.docs.has(f.id) || (stand.get(f.id) ?? []).some((i) => found.items.has(i.itemId))).map((f) => ({ f, item: null })),
    ...(feature === undefined ? old.filter((i) => !i.features.some((id) => live.has(id)) && (!found || found.items.has(i.itemId))).map((item) => ({ f: null, item })) : []),
  ]
  const page = list.slice(offset, offset + limit)
  const cells = await statesInPlace(tx, place.id, page.flatMap(({ f }) => f?.id ?? []))
  const shown = page.map(({ f, item }) => {
    const cell: PlaceCell = f ? (cells.get(f.id) ?? NOT_YET) : NOT_YET
    const partners = f ? (stand.get(f.id) ?? []) : [item!]
    const side = usedIn(cell.state)
    return { f, cell, side, partners: side === 'new' ? [] : partners.slice(0, LIMITS.placeOldFeatures), counts: countsIn(cell.state, partners.length > 0) }
  })
  const newOnes = shown.flatMap(({ f, side }) => (f && side !== 'old' ? [f.id] : []))
  const newRules = collected(
    newOnes.length === 0
      ? []
      : await tx.named('specs.places.agent_rules')<RuleRow>`
          select "of", ref, text, n::int as n from (
            select document_id as "of", ref, text, position, count(*) over (partition by document_id) as n, row_number() over (partition by document_id order by position, id) as k
            from feature_rules where org_id = ${tx.orgId} and document_id = any(${uuidArray(newOnes)}::uuid[]) and gone_at is null and ${HOLDS(tx, tx.fragment`feature_rules`)}) r
          where k <= ${LIMITS.placeRules} order by "of", k`,
  )
  const variant = named ? variantCalled(variants, place.name) : null
  for (const [id, rules] of await markedRules(tx, newOnes, variants, variant)) newRules.set(id, rules)
  const oldItemsRead = shown.flatMap(({ partners }) => partners.filter((p) => readable.has(p.planId)))
  const oldOnes = oldItemsRead.map((p) => p.itemId)
  const oldRules = collected(
    oldOnes.length === 0
      ? []
      : await tx.named('specs.places.agent_old_rules')<RuleRow>`
          select "of", ref, text, n::int as n from (
            select parent_id as "of", old_ref as ref, old_text as text, count(*) over (partition by parent_id) as n, row_number() over (partition by parent_id order by position, id) as k
            from parity_items where org_id = ${tx.orgId} and parent_id = any(${uuidArray(oldOnes)}::uuid[]) and level = 'rule' and old_text is not null and old_gone is null) r
          where k <= ${LIMITS.placeRules} order by "of", k`,
  )
  const oldMarked = await markedOldRules(tx, oldItemsRead, named ? place.name : null)
  const oldOf = (p: OldItem) => {
    if (!readable.has(p.planId)) return { variant: null, rules: null, more: 0 }
    return { variant: (p.oldProjectId && oldMarked.variants.get(p.oldProjectId)) || null, ...((p.documentId && oldMarked.rules.get(p.documentId)) || oldRules.get(p.itemId) || NONE) }
  }
  return {
    features: shown.map(({ f, cell, side, partners, counts }) => ({
      name: f?.name ?? null,
      title: f?.title ?? partners[0]!.name,
      state: cell.state,
      since: cell.since,
      counts,
      now: f && side !== 'old' ? (newRules.get(f.id) ?? NONE) : null,
      old: partners.map((p) => ({ name: p.name, system: p.system, ...oldOf(p) })),
    })),
    variant,
    total: list.length,
    next: offset + limit < list.length ? offset + limit : null,
  }
}

const folded = (s: string) => s.normalize('NFC').trim().toLowerCase()
export const sameFeature = (f: { id: string; name: string; title: string }, wanted: string): boolean => f.id === folded(wanted) || f.name === folded(wanted) || folded(f.title) === folded(wanted)

export interface AgentPlace {
  id: string
  name: string | null
  group: string | null
  /** Features that are live and in pilot there. */
  live: number
  pilot: number
  /** With one feature: its state there. */
  state: PlaceState | null
  since: string | null
}

/** The places of the project with how much is live in each, or with the state of one feature. */
export async function placesForAgent(tx: OrgTx, projectId: string, named: boolean, feature?: string): Promise<{ word: string | null; rows: PlaceRow[]; places: AgentPlace[]; features: number; feature: { name: string; title: string } | null }> {
  const rows = await readPlaces(tx, projectId)
  const features = await placeFeatures(tx, projectId)
  const one = feature === undefined ? null : (features.find((f) => sameFeature(f, feature)) ?? null)
  const states = await readStates(tx, projectId)
  const cellOf = cellsOf(states)
  const here = new Set(features.map((f) => f.id))
  const count = new Map<string, number>()
  for (const s of states) if (here.has(s.documentId)) for (const p of s.places) count.set(`${s.state} ${p}`, (count.get(`${s.state} ${p}`) ?? 0) + 1)
  return {
    word: await readWord(tx, projectId),
    rows,
    features: features.length,
    feature: one && { name: one.name, title: one.title },
    places: rows.map((p) => {
      const cell = one && cellOf(one.id, p.id)
      return { id: p.id, name: named ? p.name : null, group: named ? p.group : null, live: count.get(`live ${p.id}`) ?? 0, pilot: count.get(`pilot ${p.id}`) ?? 0, state: cell?.state ?? null, since: cell?.since ?? null }
    }),
  }
}

/** The place somebody named by its id or, when they may see the names, its name; else the places of the group with that name. */
export function placeNamed(rows: readonly PlaceRow[], wanted: string, named: boolean): { place: PlaceRow } | { place: null; group: PlaceRow[] } {
  const w = folded(wanted)
  const found = rows.find((p) => p.id === w) ?? (named ? rows.find((p) => folded(p.name) === w) : undefined)
  if (found) return { place: found }
  return { place: null, group: named ? rows.filter((p) => p.group !== null && folded(p.group) === w) : [] }
}
