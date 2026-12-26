/**
 * The goals of a project, as pages read them (SCP-14, docs/specs/goals.md): which requirements serve each, which of those
 * wait for a decision because the goal changed, which requirements serve none, and the open work that is only for dropped
 * ones.
 *
 * Nothing says "this requirement is affected" in the database: a link remembers the goal's words of the day a person said
 * that the requirement serves it, and it is affected while the goal has others, or is gone. So a goal that gets its words
 * back asks for nothing any more, and nobody has to clean up. `dropped` holds only while the requirement is "not now" on
 * the Scope board: who sorts it there again has taken it back.
 */
import type { OrgTx } from '@nexgile/db'
import { GOALS_LIMITS, type DocumentGoals, type GoalChange, type GoalCounts, type GoalLink, type GoalLinkState, type GoalRequirement, type GoalRequirements, type GoalRequirementsQuery, type GoalWork, type GoalWorkItem, type ScopeImportance, type SpecGoals } from '@nexgile/platform-client'
import { projectGoals, sameGoal } from '@nexgile/spec-model/goals'
import { sourceAnchorsOf } from '@nexgile/spec-model/source-anchors'
import type { RequirementPlaces } from '@nexgile/spec-model/source-coverage'
import { ApiError } from '../../http/errors.ts'
import { uuids } from '../demands/store.ts'
import { keyOf, openItems, titleOf, type ScopeDocument } from '../scope/board.ts'
import { scopeRows } from '../scope/rows.ts'
import { requirementsOf } from '../source-coverage.ts'
import { goalDocuments } from './follow.ts'

const L = GOALS_LIMITS

export interface GoalRow {
  id: string
  number: number
  words: string
  documentId: string | null
  isGone: boolean
}

export async function hasGoals(tx: OrgTx, projectId: string): Promise<boolean> {
  const [row] = await tx.named('specs.goals.any')<{ any: boolean }>`select exists (select 1 from project_goals where org_id = ${tx.orgId} and project_id = ${projectId} and gone_at is null) as any`
  return row!.any
}

export interface LinkRow {
  id: string
  documentId: string
  anchor: string
  text: string
  goalId: string
  status: 'proposed' | 'accepted' | 'declined'
  reason: string
  goalWords: string | null
  outcome: 'change' | 'drop' | null
  outcomeSha: string | null
  importanceBefore: ScopeImportance | 'unsorted' | null
  keptItems: string[]
  decidedByName: string | null
  decidedAt: Date | null
}

export async function readGoals(tx: OrgTx, projectId: string): Promise<Map<string, GoalRow>> {
  const rows = await tx.named('specs.goals.read')<GoalRow>`
    select id, number, words, document_id as "documentId", gone_at is not null as "isGone" from project_goals where org_id = ${tx.orgId} and project_id = ${projectId} order by number`
  return new Map(rows.map((g) => [g.id, g]))
}

/** The links of these documents to what is still in them: one for each requirement and goal, the one that says most where two stand there. */
export async function readLinks(tx: OrgTx, documentIds: readonly string[]): Promise<LinkRow[]> {
  if (documentIds.length === 0) return []
  return [
    ...(await tx.named('specs.goals.links')<LinkRow>`
      select distinct on (r.document_id, r.anchor, r.goal_id) r.id, r.document_id as "documentId", r.anchor, r.anchor_text as text, r.goal_id as "goalId", r.status, r.reason,
        r.goal_words as "goalWords", r.outcome, r.outcome_sha as "outcomeSha", r.importance_before as "importanceBefore", r.kept_items as "keptItems",
        (select left(u.display_name, 200) from users u where u.id = r.decided_by) as "decidedByName", r.decided_at as "decidedAt"
      from requirement_goals r
      where r.org_id = ${tx.orgId} and r.document_id = any(${uuids(documentIds)}::uuid[]) and r.anchor_gone_at is null
      order by r.document_id, r.anchor, r.goal_id, array_position(array['accepted', 'declined', 'proposed'], r.status), coalesce(r.decided_at, r.created_at) desc, r.id desc`),
  ]
}

/** What a link says today; null for one that was declined. */
export function stateOf(link: Pick<LinkRow, 'status' | 'outcome' | 'goalWords'>, goal: Pick<GoalRow, 'words' | 'isGone'>, importance: ScopeImportance | null): GoalLinkState | null {
  if (link.status === 'declined') return null
  if (link.status === 'proposed') return 'proposed'
  if (link.outcome === 'drop' && importance === 'not_now') return 'dropped'
  if (link.outcome === 'change') return 'change'
  return goal.isGone || !sameGoal(link.goalWords ?? '', goal.words) ? 'open' : 'serves'
}

/** The requirements documents of the project's live specs, in the order of their slugs. */
export const requirementDocuments = (tx: OrgTx, projectId: string) => tx.named('specs.goals.requirement_documents')<ScopeDocument>`
  select d.id, d.revision::float8 as revision, s.id as "specId", s.slug as "specSlug", s.title as "specTitle"
  from spec_documents d join specs s on s.org_id = d.org_id and s.id = d.spec_id and s.deleted_at is null
  where d.org_id = ${tx.orgId} and d.project_id = ${projectId} and d.kind = 'requirements' and d.deleted_at is null order by s.slug collate "C", d.id`

export interface LinkNow extends LinkRow {
  goal: GoalRow
  state: GoalLinkState
}

export interface RequirementNow {
  key: string
  document: ScopeDocument
  requirement: RequirementPlaces
  importance: ScopeImportance | null
  /** What a person or the agent said; a declined one is in `declined`. */
  links: LinkNow[]
  declined: LinkRow[]
}

export interface GoalsNow {
  goals: Map<string, GoalRow>
  documents: ScopeDocument[]
  places: Map<string, readonly RequirementPlaces[]>
  requirements: RequirementNow[]
}

/** A requirement is dropped as a whole: nobody is asked about it for another goal that changed, before or after. */
function asDropped(links: LinkNow[]): LinkNow[] {
  const dropped = links.find((l) => l.state === 'dropped')
  if (!dropped) return links
  return links.map((l) => (l.state === 'open' || l.state === 'change' ? { ...l, state: 'dropped', importanceBefore: dropped.importanceBefore } : l))
}

/** Every requirement of these documents with its goals. */
export async function requirementsNow(tx: OrgTx, goals: Map<string, GoalRow>, documents: ScopeDocument[]): Promise<GoalsNow> {
  const ids = documents.map((d) => d.id)
  const places = await requirementsOf(tx, documents)
  const links = Map.groupBy(await readLinks(tx, ids), (l) => keyOf(l.documentId, l.anchor))
  const importance = new Map((await scopeRows(tx, ids)).map((r) => [keyOf(r.documentId, r.anchor), r.importance]))
  const requirements = documents.flatMap((document) =>
    (places.get(document.id) ?? []).map((requirement): RequirementNow => {
      const key = keyOf(document.id, requirement.id)
      const own: RequirementNow = { key, document, requirement, importance: importance.get(key) ?? null, links: [], declined: [] }
      for (const link of links.get(key) ?? []) {
        const goal = goals.get(link.goalId)
        if (!goal) continue
        const state = stateOf(link, goal, own.importance)
        if (state === null) own.declined.push(link)
        // what was proposed for a goal that is gone waits for nobody
        else if (state !== 'proposed' || !goal.isGone) own.links.push({ ...link, goal, state })
      }
      own.links = asDropped(own.links).sort((a, b) => a.goal.number - b.goal.number)
      return own
    }),
  )
  return { goals, documents, places, requirements }
}

export const goalsNow = async (tx: OrgTx, projectId: string): Promise<GoalsNow> => requirementsNow(tx, await readGoals(tx, projectId), await requirementDocuments(tx, projectId))

const isLinked = (r: RequirementNow) => r.links.some((l) => l.state !== 'proposed')

// ── the page ────────────────────────────────────────────────────────────────

type ChangeRow = Omit<GoalChange, 'at' | 'reasonAt'> & { goalId: string; at: Date; reasonAt: Date | null }
const changeJson = ({ goalId: _, at, reasonAt, ...c }: ChangeRow): GoalChange => ({ ...c, at: at.toISOString(), reasonAt: reasonAt?.toISOString() ?? null })

/** The newest changes of each goal, or the one named. */
export async function readChanges(tx: OrgTx, projectId: string, changeId?: string): Promise<Map<string, GoalChange[]>> {
  const rows = await tx.named('specs.goals.changes')<ChangeRow>`
    select x.id, x.goal_id as "goalId", x.was, x.now, left(u.display_name, 200) as "byName", x.changed_at as at, x.reason, left(v.display_name, 200) as "reasonByName", x.reason_at as "reasonAt"
    from (select c.*, row_number() over (partition by c.goal_id order by c.created_at desc, c.id desc) as nth from goal_changes c
          where c.org_id = ${tx.orgId} and c.project_id = ${projectId} and (${changeId ?? null}::uuid is null or c.id = ${changeId ?? null}::uuid)) x
      left join users u on u.id = x.changed_by left join users v on v.id = x.reason_by
    where x.nth <= ${L.changes} order by x.created_at desc, x.id desc`
  const out = new Map<string, GoalChange[]>()
  for (const row of rows) out.set(row.goalId, [...(out.get(row.goalId) ?? []), changeJson(row)])
  return out
}

export async function goalsPage(tx: OrgTx, projectId: string, enabled: boolean): Promise<SpecGoals> {
  const goals = await readGoals(tx, projectId)
  if (goals.size === 0) return { enabled, goals: [], requirements: 0, withoutGoal: 0, open: 0, proposed: 0, change: 0, dropped: 0, work: 0 }
  const now = await requirementsNow(tx, goals, await requirementDocuments(tx, projectId))
  const written = await goalDocuments(tx, projectId)
  const titles = new Map(written.map((d) => [d.id, d]))
  const places = new Map(projectGoals(written).map((g) => [g.number, g]))
  const changes = await readChanges(tx, projectId)
  const counts = new Map<string, GoalCounts>([...goals.keys()].map((id) => [id, { serves: 0, open: 0, change: 0, dropped: 0, proposed: 0 }]))
  for (const r of now.requirements) for (const l of r.links) counts.get(l.goalId)![l.state]++
  const { items } = await droppedWork(tx, now)
  const having = (state: GoalLinkState) => now.requirements.filter((r) => r.links.some((l) => l.state === state)).length
  return {
    enabled,
    goals: [...goals.values()].map((g) => {
      const at = places.get(g.number)
      const document = !g.isGone && at ? titles.get(at.documentId) : undefined
      return {
        id: g.id,
        number: g.number,
        words: g.words,
        isGone: g.isGone,
        document: document ? { id: document.id, name: document.name, title: document.title, line: at!.line } : null,
        isRepeated: at?.isRepeated ?? false,
        counts: counts.get(g.id)!,
        changes: changes.get(g.id) ?? [],
      }
    }),
    requirements: now.requirements.length,
    withoutGoal: now.requirements.filter((r) => !isLinked(r)).length,
    open: having('open'),
    proposed: having('proposed'),
    change: having('change'),
    dropped: having('dropped'),
    work: items.size,
  }
}

// ── the lists ───────────────────────────────────────────────────────────────

/** The text of the requirements of these documents, by key. */
export async function requirementBodies(tx: OrgTx, documentIds: readonly string[]): Promise<Map<string, string>> {
  const ids = [...new Set(documentIds)]
  if (ids.length === 0) return new Map()
  const rows = await tx.named('specs.goals.texts')<{ id: string; markdown: string }>`select id, markdown from spec_documents where org_id = ${tx.orgId} and id = any(${uuids(ids)}::uuid[])`
  const out = new Map<string, string>()
  for (const { id, markdown } of rows) {
    const lines = markdown.split('\n')
    for (const a of sourceAnchorsOf(markdown, 'requirements')) if (a.kind === 'requirement') out.set(keyOf(id, a.id), lines.slice(a.line - 1, a.endLine).join('\n').trim())
  }
  return out
}

/** SHA-256 of these texts: whether a requirement was changed since a person asked for it. */
export const requirementTexts = async (tx: OrgTx, documentIds: readonly string[]): Promise<Map<string, string>> =>
  new Map([...(await requirementBodies(tx, documentIds))].map(([key, text]) => [key, new Bun.CryptoHasher('sha256').update(text).digest('hex')]))

const linkJson = (l: LinkNow, key: string, texts: ReadonlyMap<string, string>): GoalLink => ({
  id: l.id,
  goalId: l.goalId,
  number: l.goal.number,
  state: l.state,
  isGone: l.goal.isGone,
  reason: l.reason,
  decided: l.decidedAt ? { byName: l.decidedByName, at: l.decidedAt.toISOString() } : null,
  isTextChanged: l.state === 'change' && texts.has(key) && texts.get(key) !== l.outcomeSha,
})

export async function listRequirements(tx: OrgTx, projectId: string, query: GoalRequirementsQuery): Promise<GoalRequirements> {
  const now = await goalsNow(tx, projectId)
  if (query.goalId && !now.goals.has(query.goalId)) throw new ApiError('not_found')
  // without goals every requirement serves none, and nobody asked
  if (now.goals.size === 0) return { items: [], total: 0 }
  const { view } = query
  const isWanted = (r: RequirementNow) => (view === 'without' ? !isLinked(r) : r.links.some((l) => l.state === view && (!query.goalId || l.goalId === query.goalId)))
  const all = now.requirements.filter((r) => (!query.specId || r.document.specId === query.specId) && isWanted(r))
  const shown = all.slice(0, L.listed)
  const texts = await requirementTexts(tx, shown.filter((r) => r.links.some((l) => l.state === 'change')).map((r) => r.document.id))
  const items = await itemsByRequirement(tx, now, shown)
  return {
    total: all.length,
    items: shown.map((r): GoalRequirement => {
      const own = items.get(r.key) ?? []
      return {
        key: r.key,
        documentId: r.document.id,
        specId: r.document.specId,
        specSlug: r.document.specSlug,
        specTitle: r.document.specTitle,
        anchor: r.requirement.id,
        title: titleOf(r.requirement.title),
        importance: r.importance,
        links: r.links.map((l) => linkJson(l, r.key, texts)),
        openItems: own.length,
        items: own.slice(0, L.itemsPerRequirement).map(({ id, key, title }) => ({ id, key, title: titleOf(title) })),
      }
    }),
  }
}

type ItemRow = Omit<GoalWorkItem, 'requirements'>

const readItems = async (tx: OrgTx, ids: readonly string[]): Promise<Map<string, ItemRow>> => {
  if (ids.length === 0) return new Map()
  const rows = await tx.named('specs.goals.items')<ItemRow>`
    select w.id, p.key || '-' || w.number as key, w.title, w.status, st.name as "statusName", left(u.display_name, 200) as "assigneeName", w.version
    from work_items w join spec_projects p on p.org_id = w.org_id and p.id = w.project_id left join spec_work_item_statuses st on st.org_id = w.org_id and st.id = w.status_id left join users u on u.id = w.assignee_user_id
    where w.org_id = ${tx.orgId} and w.id = any(${uuids(ids)}::uuid[]) order by w.number`
  return new Map(rows.map((r) => [r.id, r]))
}

async function itemsByRequirement(tx: OrgTx, now: GoalsNow, shown: readonly RequirementNow[]): Promise<Map<string, ItemRow[]>> {
  const wanted = new Set(shown.map((r) => r.key))
  const documents = [...new Map(shown.map((r) => [r.document.id, r.document])).values()]
  const of = [...(await openItems(tx, documents, now.places))].filter(([, keys]) => keys.some((k) => wanted.has(k)))
  const rows = await readItems(tx, of.map(([id]) => id))
  const keysOf = new Map(of)
  const out = new Map<string, ItemRow[]>()
  for (const row of rows.values()) for (const key of keysOf.get(row.id)!) out.set(key, [...(out.get(key) ?? []), row])
  return out
}

// ── the work that nobody needs any more ─────────────────────────────────────

/** The open work items that are only for dropped requirements and that nobody keeps, with the keys of those; and how many are for others too. */
export async function droppedWork(tx: OrgTx, now: GoalsNow): Promise<{ items: Map<string, string[]>; shared: number }> {
  const dropped = new Map(now.requirements.flatMap((r) => (r.links.some((l) => l.state === 'dropped') ? [[r.key, r] as const] : [])))
  if (dropped.size === 0) return { items: new Map(), shared: 0 }
  const kept = new Set([...dropped.values()].flatMap((r) => r.links.filter((l) => l.state === 'dropped').flatMap((l) => l.keptItems)))
  const documents = [...new Map([...dropped.values()].map((r) => [r.document.id, r.document])).values()]
  const items = new Map<string, string[]>()
  let shared = 0
  for (const [id, keys] of await openItems(tx, documents, now.places)) {
    const own = keys.filter((k) => dropped.has(k))
    if (own.length === 0) continue
    if (own.length < keys.length) shared++
    else if (!kept.has(id)) items.set(id, own)
  }
  return { items, shared }
}

export async function workPage(tx: OrgTx, projectId: string): Promise<GoalWork> {
  const now = await goalsNow(tx, projectId)
  const { items, shared } = await droppedWork(tx, now)
  const byKey = new Map(now.requirements.map((r) => [r.key, r]))
  const rows = [...(await readItems(tx, [...items.keys()])).values()]
  return {
    total: rows.length,
    shared,
    items: rows.slice(0, L.work).map((row) => ({
      ...row,
      title: titleOf(row.title),
      requirements: items.get(row.id)!.map((key) => {
        const { document, requirement } = byKey.get(key)!
        return { documentId: document.id, specSlug: document.specSlug, specTitle: document.specTitle, anchor: requirement.id, title: titleOf(requirement.title) }
      }),
    })),
  }
}

// ── beside a document ───────────────────────────────────────────────────────

/** The project's goals, and for a requirements document those that each of its requirements serves. */
export async function documentGoals(tx: OrgTx, documentId: string, enabled: boolean): Promise<DocumentGoals & { projectId: string }> {
  const [document] = await tx.named('specs.goals.document')<ScopeDocument & { projectId: string; kind: string }>`
    select d.project_id as "projectId", d.kind, d.id, d.revision::float8 as revision, s.id as "specId", s.slug as "specSlug", s.title as "specTitle"
    from spec_documents d left join specs s on s.org_id = d.org_id and s.id = d.spec_id where d.org_id = ${tx.orgId} and d.id = ${documentId} and d.deleted_at is null`
  if (!document) throw new ApiError('not_found')
  const { projectId, kind, ...own } = document
  const goals = await readGoals(tx, projectId)
  if (!enabled || goals.size === 0) return { projectId, enabled, goals: [], items: [] }
  // a product document says how many requirements wait because of it
  const isRequirements = kind === 'requirements'
  const now = await requirementsNow(tx, goals, isRequirements ? [own] : await requirementDocuments(tx, projectId))
  const open = Map.groupBy(now.requirements.flatMap((r) => r.links.filter((l) => l.state === 'open')), (l) => l.goalId)
  const linked = isRequirements ? now.requirements.filter((r) => r.links.length > 0) : []
  const texts = await requirementTexts(tx, linked.some((r) => r.links.some((l) => l.state === 'change')) ? [own.id] : [])
  return {
    projectId,
    enabled,
    goals: [...goals.values()].map((g) => ({ id: g.id, number: g.number, words: g.words, isGone: g.isGone, isHere: g.documentId === documentId, open: open.get(g.id)?.length ?? 0 })),
    items: linked.map((r) => ({ anchor: r.requirement.id, title: titleOf(r.requirement.title), links: r.links.map((l) => linkJson(l, r.key, texts)) })),
  }
}
