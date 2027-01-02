/**
 * SCP-3: what a change request touches, worked out from the places a person named and the suggestions it would accept
 * (docs/specs/change-requests.md#the-effect). Nothing is changed by it.
 *
 * - **Decisions**: a touched requirement's importance, value and effort (SCP-11).
 * - **Requirements**: for suggestions, the document's text with them accepted is compared with the text as it is
 *   (`compareRequirements`, as a release's comparison does); a place names its requirement or criterion itself. Each says
 *   how it stood in the frozen version the request is measured against.
 * - **Specs**: those of the touched documents, with the approved phases that have to be opened again (the document's
 *   own and every later one), and those linked to a touched feature, which are named only.
 * - **Work items, tests, demands and clauses**: those linked to a touched requirement or criterion. A document named as
 *   a whole, a design, a task list or an API contract touches everything of its spec: nothing says which part.
 *
 * What is kept with a request has the demands of every list, also of those for named people alone (SCP-2): how many it
 * touches is the same for everybody. `withoutHidden` (`store.ts`) takes out what the reader may not open; only the totals count it.
 */
import type { Db, OrgTx } from '@nexgile/db'
import { CHANGE_REQUEST_LIMITS, type ChangeEffect, type ChangeEffectRequirement, type ChangePlace, type OpenPointDocument } from '@nexgile/platform-client'
import type { SpecDocumentKind } from '@nexgile/spec-editor'
import { exactAnchorId, resolveSourceAnchor, sourceAnchorsOf, writtenAnchorId } from '@nexgile/spec-model'
import { compareRequirements, requirementItemsOf, type RequirementItem } from '@nexgile/spec-model/requirement-changes'
import type { SpecWorkflowState } from '@nexgile/spec-model/flows'
import { ApiError } from '../../http/errors.ts'
import { readLiveDocument } from '../collab/index.ts'
import { textWithAccepted } from '../requirement-sources.ts'
import { decisionOf, decisionsNow } from '../scope/decisions.ts'
import { phasesToReopen } from './phases.ts'
import { uuidArray } from './store.ts'
import { nameOrder } from '../../text-search/name-order.ts'

const L = CHANGE_REQUEST_LIMITS
const cut = (text: string, max: number) => Array.from(text).slice(0, max).join('')

// ---- one document ----

export interface DocumentTexts {
  kind: string
  /** The text as it is. */
  now: string
  /** With the request's suggestions accepted; null without any. */
  then: string | null
  /** The text of the frozen version; null when it does not hold the document, undefined without a version. */
  frozen?: string | null | undefined
}

export interface DocumentChanges {
  requirements: ChangeEffectRequirement[]
  /** The document as a whole is named, or changed where no requirement says what of it. */
  whole: boolean
  /** The IDs of requirements and criteria whose work items, tests and demands are touched; `all` for the whole document. */
  touched: 'all' | Set<string>
}

const HAS_REQUIREMENTS: ReadonlySet<string> = new Set(['requirements', 'bugfix'])

/** How each requirement of the text as it is stood in the frozen version, by its ID. */
function baselines(kind: string, now: string, frozen: string | null | undefined): (id: string) => ChangeEffectRequirement['baseline'] {
  if (frozen === undefined) return () => null
  if (frozen === null) return () => 'absent'
  if (HAS_REQUIREMENTS.has(kind)) {
    const since = new Map(compareRequirements(requirementItemsOf(frozen, kind), requirementItemsOf(now, kind)).map((c) => [c.id, c.change]))
    return (id) => {
      const change = since.get(id)
      return change === 'added' ? 'absent' : change === 'changed' ? 'changed' : 'same'
    }
  }
  if (frozen === now) return () => 'same'
  const before = new Set(sourceAnchorsOf(frozen, kind).map(exactAnchorId))
  // a heading that was there says nothing about the words below it
  return (id) => (before.has(id) ? null : 'absent')
}

/** What of one document changes. Pure. */
export function changesOfDocument(texts: DocumentTexts, places: ReadonlyArray<Pick<ChangePlace, 'anchor' | 'change' | 'words'>>): DocumentChanges {
  const { kind, now, then } = texts
  const items = HAS_REQUIREMENTS.has(kind) ? requirementItemsOf(now, kind) : []
  const baselineOf = baselines(kind, now, texts.frozen)
  const touched = new Set<string>()
  const out = new Map<string, ChangeEffectRequirement>()
  const added: ChangeEffectRequirement[] = []
  let whole = false

  const touchAll = (r: RequirementItem) => {
    touched.add(r.id)
    for (const c of r.criteria) touched.add(c.id)
  }
  /** One requirement's entry; a second reason to change it adds its criteria, and the whole requirement takes them in. */
  const put = (r: RequirementItem, change: 'changed' | 'removed', criteria: ChangeEffectRequirement['criteria'] | null) => {
    const old = out.get(r.id)
    if (criteria === null || change === 'removed') touchAll(r)
    else {
      touched.add(r.id)
      for (const c of criteria) if (c.change !== 'added') touched.add(c.id)
    }
    const isWhole = change === 'removed' || criteria === null || (old !== undefined && old.criteria.length === 0)
    const words = new Map(r.criteria.map((c) => [c.id, c.text]))
    const said = (c: ChangeEffectRequirement['criteria'][number]) => {
      const text = c.text ?? words.get(c.id)
      return text ? { ...c, text: cut(text, L.criterionChars) } : c
    }
    const all = isWhole ? [] : [...new Map([...(old?.criteria ?? []), ...criteria.map(said)].map((c) => [`${c.change} ${c.id}`, c])).values()]
    out.set(r.id, { change: change === 'removed' || old?.change === 'removed' ? 'removed' : 'changed', anchor: cut(r.id, 200), title: cut(r.title || r.text, 1000), criteria: all.slice(0, 200), baseline: baselineOf(r.id) })
  }

  if (then !== null && then !== now) {
    const changes = compareRequirements(items, HAS_REQUIREMENTS.has(kind) ? requirementItemsOf(then, kind) : [])
    for (const c of changes) {
      if (c.change === 'renumbered') continue
      if (c.change === 'added') {
        added.push({ change: 'added', anchor: null, title: cut(c.title, 1000), criteria: [], baseline: null })
        continue
      }
      const r = items.find((i) => i.id === c.fromId)
      if (!r) continue
      const criteria = c.criteria.flatMap((x) => (x.change === 'renumbered' ? [] : [{ id: cut(x.fromId ?? x.id, 200), change: x.change, ...(x.change === 'added' && x.to ? { text: x.to } : {}) }]))
      put(r, c.change, c.change === 'removed' || c.textChanged || c.fromTitle !== null || criteria.length === 0 ? null : criteria)
    }
    // a design, a feature document, or words outside every requirement: nothing says what of it changes
    if (!HAS_REQUIREMENTS.has(kind)) whole = true
  }

  const anchors = HAS_REQUIREMENTS.has(kind) ? [] : sourceAnchorsOf(now, kind)
  for (const p of places) {
    if (p.change === 'added') {
      added.push({ change: 'added', anchor: null, title: p.words ?? '', criteria: [], baseline: null })
      continue
    }
    if (p.anchor === null) {
      whole = true
      continue
    }
    const { id } = writtenAnchorId(p.anchor)
    const r = items.find((i) => i.id === id) ?? items.find((i) => i.criteria.some((c) => c.id === id))
    if (r) {
      put(r, r.id === id ? p.change : 'changed', r.id === id ? null : [{ id, change: p.change }])
      continue
    }
    touched.add(p.anchor)
    const found = resolveSourceAnchor(p.anchor, anchors)
    // the place went since it was named: its words still say what the request is about
    out.set(p.anchor, { change: p.change, anchor: p.anchor, title: cut(found?.text ?? p.words ?? p.anchor, 1000), criteria: [], baseline: found ? baselineOf(exactAnchorId(found)) : null })
  }
  const rank = new Map(items.map((r, i) => [r.id, i]))
  const requirements = [...out.values()].sort((a, b) => (rank.get(a.anchor!) ?? items.length) - (rank.get(b.anchor!) ?? items.length))
  return { requirements: [...requirements, ...added], whole, touched: whole || kind === 'design' || kind === 'tasks' || kind === 'contract' ? 'all' : touched }
}

// ---- all of it ----

export interface EffectEnv {
  db: Pick<Db, 'withOrg'>
  now: () => number
  readLiveDocument?: typeof readLiveDocument
}

export interface EffectInput {
  places: readonly ChangePlace[]
  suggestionIds: readonly string[]
  /** The frozen version; null: none. */
  releaseId: string | null
}

interface TouchedDocument {
  id: string
  kind: string
  name: string | null
  title: string
  markdown: string
  specId: string | null
  specSlug: string | null
  specTitle: string | null
  workflow: SpecWorkflowState | null
}

interface Gathered {
  documents: TouchedDocument[]
  pending: Map<string, string[]>
  release: { name: string; frozenAt: Date } | null
  frozen: Map<string, string>
}

async function gather(tx: OrgTx, projectId: string, input: EffectInput): Promise<Gathered> {
  const suggestions = await tx.named('specs.change_requests.effect_suggestions')<{ id: string; documentId: string }>`
    select id, document_id as "documentId" from spec_suggestions
    where org_id = ${tx.orgId} and project_id = ${projectId} and id = any(${uuidArray(input.suggestionIds)}::uuid[]) and status = 'pending' order by created_at, id`
  const pending = new Map([...Map.groupBy(suggestions, (s) => s.documentId)].map(([id, list]) => [id, list.map((s) => s.id)]))
  const ids = uuidArray([...new Set([...input.places.map((p) => p.documentId), ...pending.keys()])])
  const documents = await tx.named('specs.change_requests.effect_documents')<TouchedDocument>`
    select d.id, d.kind, d.name, left(d.title, 1000) as title, d.markdown, d.spec_id as "specId", s.slug as "specSlug", left(s.title, 1000) as "specTitle", s.workflow
    from spec_documents d left join specs s on s.org_id = d.org_id and s.id = d.spec_id
    where d.org_id = ${tx.orgId} and d.project_id = ${projectId} and d.id = any(${ids}::uuid[]) and d.deleted_at is null and (d.spec_id is null or s.deleted_at is null)
    order by d.spec_id is null, s.slug collate "C", array_position(array['requirements', 'bugfix', 'design', 'contract', 'tasks'], d.kind), ${nameOrder(tx, tx.fragment`d.title`)}, d.id`
  const [release] = input.releaseId
    ? await tx.named('specs.change_requests.effect_release')<{ name: string; frozenAt: Date }>`
        select name, frozen_at as "frozenAt" from spec_releases where org_id = ${tx.orgId} and project_id = ${projectId} and id = ${input.releaseId} and state = 'frozen' and deleted_at is null`
    : []
  const held = release
    ? await tx.named('specs.change_requests.effect_frozen')<{ id: string; markdown: string }>`
        select d.document_id as id, v.markdown from spec_release_documents d join spec_document_versions v on v.org_id = d.org_id and v.id = d.version_id
        where d.org_id = ${tx.orgId} and d.release_id = ${input.releaseId} and d.document_id = any(${ids}::uuid[])`
    : []
  return { documents, pending, release: release ?? null, frozen: new Map(held.map((h) => [h.id, h.markdown])) }
}

/** Items of the touched specs, and demands of the touched documents: everything of one, or what names a touched ID. */
interface TouchedPart {
  id: string
  all: boolean
  ids: string[]
}

const partsJson = (parts: readonly TouchedPart[]) => ({ v: parts })

async function linked(tx: OrgTx, projectId: string, specs: readonly TouchedPart[], documents: readonly TouchedPart[]) {
  const parts = (list: readonly TouchedPart[]) => tx.fragment`jsonb_to_recordset((${partsJson(list)}::jsonb) -> 'v') as t(id uuid, "all" boolean, ids jsonb)`
  const workItems = await tx.named('specs.change_requests.effect_work_items')<ChangeEffect['workItems'][number]>`
    select w.id, w.spec_id as "specId", w.number, w.title, w.status from ${parts(specs)} join work_items w on w.org_id = ${tx.orgId} and w.spec_id = t.id
    where w.project_id = ${projectId} and w.status <> 'canceled' and (t."all" or exists (select 1 from unnest(w.requirement_ids) r (id) where t.ids ? r.id)) order by w.number`
  const tests = await tx.named('specs.change_requests.effect_tests')<ChangeEffect['tests'][number]>`
    select c.id, min(x.spec_id::text)::uuid as "specId", c.number, c.title
    from ${parts(specs)} join test_case_criteria x on x.org_id = ${tx.orgId} and x.spec_id = t.id join test_cases c on c.org_id = x.org_id and c.id = x.case_id and c.deleted_at is null
    where c.project_id = ${projectId} and (t."all" or t.ids ? x.criterion_id) group by c.id, c.number, c.title order by c.number`
  const demands = await tx.named('specs.change_requests.effect_demands')<ChangeEffect['demands'][number]>`
    select distinct on (l.id, d.position, d.id) d.id, r.document_id as "documentId", l.id as "listId", l.name as "listName", l.kind, d.number, left(d.body, 300) as text
    from ${parts(documents)} join demand_requirements r on r.org_id = ${tx.orgId} and r.document_id = t.id and r.status = 'accepted' and r.anchor_gone_at is null
    join demands d on d.org_id = r.org_id and d.id = r.demand_id and d.status = 'listed' join demand_list_heads(${projectId}) l on l.id = d.list_id
    where r.project_id = ${projectId} and (t."all" or t.ids ? r.anchor) order by l.id, d.position, d.id, r.document_id`
  return { workItems, tests, demands }
}

/** The effect of a request on the project as it is now. Reads the live documents, so it runs outside the caller's transaction. */
export async function workOutEffect(env: EffectEnv, orgId: string, userId: string, projectId: string, input: EffectInput): Promise<ChangeEffect> {
  const scope = { userId, name: 'specs.change_requests.effect' }
  const found = await env.db.withOrg(orgId, (tx) => gather(tx, projectId, input), scope)
  const read = env.readLiveDocument ?? readLiveDocument
  const changes = new Map<string, DocumentChanges>()
  const documents: TouchedDocument[] = []
  for (const d of found.documents) {
    const accept = found.pending.get(d.id) ?? []
    let texts: { now: string; then: string | null } | null = { now: d.markdown, then: null }
    if (accept.length > 0) {
      try {
        texts = await read(orgId, d.id, ({ doc, adapter, kind }) => ({ now: adapter.toMarkdown(doc, kind), then: textWithAccepted(doc, adapter, kind as SpecDocumentKind, accept) }))
      } catch (error) {
        // deleted between the two reads: it is not part of the effect any more
        if (!(error instanceof ApiError && error.code === 'not_found')) throw error
        texts = null
      }
    }
    if (!texts) continue
    documents.push(d)
    const frozen = found.release ? (found.frozen.get(d.id) ?? null) : undefined
    changes.set(d.id, changesOfDocument({ kind: d.kind, ...texts, frozen }, input.places.filter((p) => p.documentId === d.id)))
  }
  const bySpec = Map.groupBy(documents.filter((d) => d.specId !== null), (d) => d.specId!)
  const touchedSpecs = [...bySpec].map(([id, docs]): TouchedPart => {
    const all = docs.some((d) => changes.get(d.id)!.touched === 'all')
    return { id, all, ids: all ? [] : [...new Set(docs.flatMap((d) => [...(changes.get(d.id)!.touched as Set<string>)]))] }
  })
  const touchedDocuments = documents.map((d): TouchedPart => {
    const { touched } = changes.get(d.id)!
    return { id: d.id, all: touched === 'all', ids: touched === 'all' ? [] : [...touched] }
  })
  const { parts, features, decided } = await env.db.withOrg(
    orgId,
    async (tx) => ({
      parts: await linked(tx, projectId, touchedSpecs, touchedDocuments),
      features: await tx.named('specs.change_requests.effect_features')<{ id: string; slug: string; title: string }>`
        select distinct s.id, s.slug, left(s.title, 1000) as title from spec_feature_links l join specs s on s.org_id = l.org_id and s.id = l.spec_id and s.deleted_at is null
        where l.org_id = ${tx.orgId} and l.document_id = any(${uuidArray(documents.filter((d) => d.specId === null).map((d) => d.id))}::uuid[]) order by s.slug`,
      decided: new Map((await decisionsNow(tx, documents.filter((d) => d.kind === 'requirements').map((d) => d.id))).map((d) => [`${d.documentId} ${d.anchor}`, decisionOf(d)])),
    }),
    scope,
  )
  const specs: ChangeEffect['specs'] = [
    ...[...bySpec].map(([id, docs]) => ({ id, slug: docs[0]!.specSlug!, title: docs[0]!.specTitle!, phases: docs[0]!.workflow ? phasesToReopen(docs[0]!.workflow, docs.map((d) => d.kind)) : [], because: 'document' as const })),
    ...features.filter((s) => !bySpec.has(s.id)).map((s) => ({ ...s, phases: [], because: 'feature' as const })),
  ]
  const requirements = [...changes.values()].flatMap((c) => c.requirements)
  const count = (change: string) => requirements.filter((r) => r.change === change).length
  let room: number = L.effectEntries
  let words: number = L.criteriaChars
  const withinWords = (r: ChangeEffectRequirement): ChangeEffectRequirement => ({
    ...r,
    criteria: r.criteria.map(({ text, ...c }) => (text !== undefined && (words -= text.length) >= 0 ? { ...c, text } : c)),
  })
  return {
    at: new Date(env.now()).toISOString(),
    baseline: found.release ? { name: found.release.name, frozenAt: new Date(found.release.frozenAt).toISOString() } : null,
    documents: documents.slice(0, L.effectEntries).map((d) => {
      const c = changes.get(d.id)!
      const listed = c.requirements.slice(0, room).map((r) => {
        const decision = r.anchor === null ? undefined : decided.get(`${d.id} ${r.anchor}`)
        return withinWords(decision ? { ...r, decision } : r)
      })
      room -= listed.length
      const document: OpenPointDocument = { id: d.id, kind: d.kind, name: d.name, title: d.title, specSlug: d.specSlug, specTitle: d.specTitle }
      return { document, specId: d.specId, whole: c.whole, requirements: listed }
    }),
    specs: specs.slice(0, L.effectEntries),
    workItems: parts.workItems.slice(0, L.effectEntries),
    tests: parts.tests.slice(0, L.effectEntries),
    demands: parts.demands.slice(0, L.effectEntries),
    totals: {
      changed: count('changed'),
      added: count('added'),
      removed: count('removed'),
      specs: specs.length,
      reopened: specs.filter((s) => s.phases.length > 0).length,
      workItems: parts.workItems.length,
      tests: parts.tests.length,
      demands: parts.demands.length,
      clauses: parts.demands.filter((d) => d.kind === 'contract').length,
    },
  }
}

/** What two effects are compared by: what is touched, not when it was worked out, nor titles and states that moved on.
 * What people decided about a touched requirement (SCP-11) counts: it says what the change is worth and takes. */
export function effectSignature(e: ChangeEffect): string {
  return JSON.stringify([
    e.documents.map((d) => [d.document.id, d.whole, d.requirements.map((r) => [r.change, r.anchor, r.criteria.map((c) => [c.change, c.id]), r.anchor === null ? r.title : null, r.decision ?? null])]),
    e.specs.map((s) => [s.id, s.phases]),
    e.workItems.map((w) => w.id),
    e.tests.map((t) => t.id),
    e.demands.map((d) => d.id),
    e.totals,
  ])
}
