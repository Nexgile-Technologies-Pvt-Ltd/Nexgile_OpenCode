/**
 * Which requirements answer a demand (SCP-1). A requirement is a place of a document of the project, named as the
 * sources of a requirement name it (TRC-1): a criterion or a requirement of a spec, a criterion of a bug report, a rule
 * or a heading of a feature document. Places are read from the document's stored Markdown, whose changes the links
 * follow (`link-rows.ts`).
 *
 * The agent proposes links, each with its reason, and a person accepts or declines them; a declined one is kept, so that
 * it is not proposed again. A person links a requirement at once.
 *
 * Locks, always in this order: the documents, the list, the demands.
 */
import type { OrgTx, SqlFragment } from '@nexgile/db'
import {
  DEMAND_LIMITS,
  DEMAND_REQUIREMENT_KINDS,
  type ControlState,
  type CreateDemandLinkBody,
  type DocumentDemandList,
  type FoundRequirement,
  type FoundRequirementList,
} from '@nexgile/platform-client'
import { exactAnchorId, findQuote, isAmbiguousAnchor, kindOfAnchorId, resolveSourceAnchor, sourceAnchorsOf, writtenAnchorId, type SourceAnchor } from '@nexgile/spec-model'
import { hasPlaceholder } from '@nexgile/spec-model/placeholders'
import { ApiError } from '../../http/errors.ts'
import { eventActor, recordSpecsEvent } from '../activity.ts'
import { loadControls } from '../controls/chain.ts'
import { touchProject, type SpecsChangeActor, type SpecsContext } from '../store.ts'
import { reopenDemands } from './link-rows.ts'
import { acceptedRequirements, lockDemands, requireDemand, requireList, uuids, type ListRow } from './store.ts'

type RequirementKind = (typeof DEMAND_REQUIREMENT_KINDS)[number]

/** The places of a document that can answer a demand: its requirements and criteria, and a feature's rules and headings. */
export const requirementsOf = (markdown: string, kind: RequirementKind): SourceAnchor[] => sourceAnchorsOf(markdown, kind).filter((a) => a.kind !== 'heading' || kind === 'feature')

interface RequirementDocument {
  id: string
  kind: RequirementKind
  markdown: string
  title: string
  specSlug: string | null
  name: string | null
}

/** The live documents of a project that hold requirements. */
const documentsOf = (tx: OrgTx, projectId: string, which: SqlFragment) => tx.fragment`
  select d.id, d.kind, d.markdown, coalesce(s.title, d.title) as title, s.slug as "specSlug", d.name
  from spec_documents d left join specs s on s.org_id = d.org_id and s.id = d.spec_id
  where d.org_id = ${tx.orgId} and d.project_id = ${projectId} and d.kind = any(${`{${DEMAND_REQUIREMENT_KINDS.join(',')}}`}::text[])
    and d.deleted_at is null and d.retired_at is null and (d.spec_id is null or s.deleted_at is null) ${which}`

const placeJson = (d: RequirementDocument, a: SourceAnchor): FoundRequirement => ({
  documentId: d.id,
  documentKind: d.kind,
  title: d.title,
  specSlug: d.specSlug,
  documentName: d.name,
  anchor: exactAnchorId(a),
  text: a.text,
})

/** Documents one search reads: the newest of those that have its words. */
const SEARCHED_DOCUMENTS = 200

/**
 * The words of a search for a place. A place is found by the name it is shown with too ("Refunds: Requirements,
 * Criterion 2.2"), so the marks of that name are no part of its words.
 */
export const placeWords = (q: string): string[] => [...new Set(q.toLowerCase().split(/\s+/).map((w) => w.replace(/^[,;:]+|(?<![,;:])[,;:]+$/g, '')).filter(Boolean))].slice(0, 10)

/** What a place is called by its kind (`Requirement 2`, `Criterion 2.2`), and a rule of a feature document. */
const PLACE_KINDS = new Set(['requirement', 'criterion', 'rule'])

/**
 * The requirements of a project with all of the words in their text, their name or the title or kind of their document; the ones
 * of the document changed last come first. One of a template that nobody filled in ("WHEN <trigger> THEN …") answers no
 * demand and is left out.
 */
export async function searchRequirements(tx: OrgTx, projectId: string, q: string): Promise<FoundRequirementList> {
  const words = placeWords(q)
  const like = (word: string) => `%${word.replace(/[\\%_]/g, '\\$&')}%`
  let has = tx.fragment``
  // a criterion's number is counted, not written, and neither is what it is called, so only the documents' own words choose them
  for (const word of words.filter((w) => !/^[\d.]+$/.test(w) && !PLACE_KINDS.has(w))) has = tx.fragment`${has} and (d.markdown ilike ${like(word)} or concat_ws(' ', coalesce(s.title, d.title), d.kind) ilike ${like(word)})`
  const documents = await tx.named('specs.demands.requirement_search')<RequirementDocument>`${documentsOf(tx, projectId, has)} order by d.updated_at desc, d.id limit ${SEARCHED_DOCUMENTS + 1}`
  const max = DEMAND_LIMITS.foundRequirements
  const items: FoundRequirement[] = []
  for (const d of documents.slice(0, SEARCHED_DOCUMENTS)) {
    const title = `${d.title} ${d.kind}`.toLowerCase()
    for (const a of requirementsOf(d.markdown, d.kind)) {
      const called = a.kind === 'requirement' && d.kind === 'feature' ? 'rule' : a.kind
      const own = `${called} ${a.id}\n${a.text}`.toLowerCase()
      if (!words.every((w) => own.includes(w) || title.includes(w)) || hasPlaceholder(a.text)) continue
      if (items.length === max) return { items, isMore: true }
      items.push(placeJson(d, a))
    }
  }
  return { items, isMore: documents.length > SEARCHED_DOCUMENTS }
}

/** Whether the words of a place are one sentence: a criterion's or a rule's are, a requirement's or a heading's are its title. */
const isSentence = (a: SourceAnchor, kind: RequirementKind): boolean => a.kind === 'criterion' || (a.kind === 'requirement' && kind === 'feature')

const levelOf = (line: string | undefined): number => /^ {0,3}(#{1,6})(?=\s|$)/.exec(line ?? '')?.[1]!.length ?? 0

/** What stands at a place: a requirement with its criteria, or a heading with everything under it. */
function wordsUnder(markdown: string, places: readonly SourceAnchor[], a: SourceAnchor): string {
  const lines = markdown.split('\n')
  if (a.kind !== 'heading') return lines.slice(a.line - 1, a.endLine).join('\n')
  const level = levelOf(lines[a.line - 1])
  const next = places.find((p) => p.kind === 'heading' && p.line > a.line && levelOf(lines[p.line - 1]) <= level)
  return lines.slice(a.line - 1, next ? next.line - 1 : undefined).join('\n')
}

/**
 * The sentence that led the agent to a place, in the document's own words, so that an invented one is never shown: null
 * where the place is a sentence itself.
 */
export function sentenceOf(markdown: string, kind: RequirementKind, place: SourceAnchor, quote: string | undefined): { quote: string | null } | { problem: 'quote_missing' | 'quote_not_found' } {
  if (isSentence(place, kind)) return { quote: null }
  if (quote === undefined) return { problem: 'quote_missing' }
  const found = findQuote([{ headingPath: [], text: wordsUnder(markdown, sourceAnchorsOf(markdown, kind), place) }], quote)
  // words of Markdown between the marks may make the passage a little longer than the quote
  return typeof found === 'string' || found.exact.length > DEMAND_LIMITS.quoteChars ? { problem: 'quote_not_found' } : { quote: found.exact }
}

/** Why a proposed requirement is not taken. */
export const LINK_PROBLEMS = ['demand_not_found', 'document_not_found', 'place_not_found', 'place_repeated', 'quote_missing', 'quote_not_found', 'full'] as const
export type LinkProblem = (typeof LINK_PROBLEMS)[number]
export interface NamedLink {
  demandId: string
  documentId: string
  /** The place as its author names it (`resolveSourceAnchor`). */
  anchor: string
  reason: string
  /** The agent's: the sentence of the place that led to it (`sentenceOf`). */
  quote?: string | undefined
}
export interface LinkResult {
  /** `exists`: it is linked or proposed already. `declined`: a person said no before. */
  result: 'added' | 'exists' | 'declined' | 'refused'
  problem: LinkProblem | null
}

interface StoredLink {
  id: string
  demandId: string
  documentId: string
  anchor: string
  status: 'proposed' | 'accepted' | 'declined'
}

/**
 * Links each demand to the place named for it: `accepted` when a person does it, else `proposed`. A person's link takes
 * the place of a proposed or a declined one.
 */
async function linkAll(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, list: ListRow, named: readonly NamedLink[], by: 'agent' | 'person'): Promise<LinkResult[]> {
  const documents = await tx.named('specs.demands.link_documents')<RequirementDocument>`
    ${documentsOf(tx, list.projectId, tx.fragment`and d.id = any(${uuids(named.map((l) => l.documentId))}::uuid[])`)} order by d.id for no key update of d`
  const documentOf = new Map(documents.map((d) => [d.id, d]))
  const places = new Map(documents.map((d) => [d.id, requirementsOf(d.markdown, d.kind)]))
  const demands = new Set((await lockDemands(tx, list, named.map((l) => l.demandId))).filter((d) => d.status === 'listed' || d.status === 'found').map((d) => d.id))
  const links = await tx.named('specs.demands.links_of')<StoredLink>`
    select id, demand_id as "demandId", document_id as "documentId", anchor, status from demand_requirements
    where org_id = ${tx.orgId} and project_id = ${list.projectId} and demand_id = any(${uuids(demands)}::uuid[]) and anchor_gone_at is null`
  const at = new Date(ctx.now())
  const status = by === 'person' ? 'accepted' : 'proposed'
  const added: Array<{ id: string; demand: string; document: string; anchor: string; text: string; reason: string; quote: string | null }> = []
  const taken: string[] = []
  const results = named.map(({ demandId, documentId, anchor, reason, quote }): LinkResult => {
    const refused = (problem: LinkProblem): LinkResult => ({ result: 'refused', problem })
    if (!demands.has(demandId)) return refused('demand_not_found')
    const of = places.get(documentId)
    if (!of) return refused('document_not_found')
    const place = resolveSourceAnchor(anchor, of)
    if (!place) return refused('place_not_found')
    if (isAmbiguousAnchor(anchor, place)) return refused('place_repeated')
    const own = links.filter((l) => l.demandId === demandId)
    const same = own.find((l) => l.documentId === documentId && l.anchor === place.id)
    if (same && (same.status === 'accepted' || by === 'agent')) return { result: same.status === 'declined' ? 'declined' : 'exists', problem: null }
    const { markdown, kind } = documentOf.get(documentId)!
    const sentence = by === 'person' ? { quote: null } : sentenceOf(markdown, kind, place, quote)
    if ('problem' in sentence) return refused(sentence.problem)
    if (same?.status !== 'proposed' && own.filter((l) => l.status !== 'declined').length >= DEMAND_LIMITS.linksPerDemand) return refused('full')
    if (same) {
      same.status = status
      taken.push(same.id)
    } else {
      const id = Bun.randomUUIDv7()
      links.push({ id, demandId, documentId, anchor: place.id, status })
      added.push({ id, demand: demandId, document: documentId, anchor: place.id, text: place.text, reason, quote: sentence.quote })
    }
    return { result: 'added', problem: null }
  })
  const decided = by === 'person' ? at : null
  if (added.length > 0) {
    await tx.named('specs.demands.insert_links')`
      insert into demand_requirements (id, org_id, project_id, demand_id, document_id, anchor, anchor_text, status, reason, quote, source, created_by, decided_by, decided_at, created_at)
      select r.id, ${tx.orgId}, ${list.projectId}, r.demand, r.document, r.anchor, r.text, ${status}, r.reason, r.quote, ${by}, ${actor.userId}, ${decided && actor.userId}::uuid, ${decided}::timestamptz, ${at}
      from jsonb_to_recordset((${{ v: added }}::jsonb) -> 'v') as r(id uuid, demand uuid, document uuid, anchor text, text text, reason text, quote text)`
  }
  if (taken.length > 0) await setStatus(tx, actor, taken, 'accepted', at)
  return results
}

const setStatus = (tx: OrgTx, actor: SpecsChangeActor, ids: readonly string[], status: 'accepted' | 'declined', at: Date) => tx.named('specs.demands.decide_links')`
  update demand_requirements set status = ${status}, decided_by = ${actor.userId}, decided_at = ${at} where org_id = ${tx.orgId} and id = any(${uuids(ids)}::uuid[])`

function limitReached(ctx: SpecsContext): ApiError {
  const [limit, max] = ['requirements_per_demand' as const, DEMAND_LIMITS.linksPerDemand]
  ctx.onLimit?.(limit)
  return new ApiError('limit_reached', `The limit ${limit} (${max}) is reached.`, { details: { limit, max } })
}

/** A person says that a requirement answers a demand. Doing it twice changes nothing. */
export async function linkRequirement(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string, listId: string, demandId: string, body: CreateDemandLinkBody): Promise<void> {
  const list = await requireList(tx, projectId, listId)
  const [link] = await linkAll(tx, ctx, actor, list, [{ demandId, ...body, reason: '' }], 'person')
  if (link!.problem === 'full') throw limitReached(ctx)
  if (link!.problem === 'demand_not_found') throw new ApiError('not_found')
  if (link!.problem !== null) {
    const isDocument = link!.problem === 'document_not_found'
    throw new ApiError('validation_failed', isDocument ? 'The project has no such document with requirements.' : 'The document has no such requirement (any more), or several with this number.', {
      details: [{ path: isDocument ? 'documentId' : 'anchor', code: 'custom', message: 'is not one requirement of the project' }],
    })
  }
  if (link!.result !== 'added') return
  await recordSpecsEvent(tx, ctx, {
    projectId,
    objectType: 'demand',
    objectId: demandId,
    ...eventActor(actor),
    meta: actor.meta,
    verb: 'specs.demand.requirement_linked',
    data: { project_id: projectId, list_id: listId, document_id: body.documentId },
  })
  await touchProject(tx, projectId, new Date(ctx.now()))
}

/**
 * Takes a requirement away from a demand. A demand that was met by it alone is open again: `met` needs a requirement or a
 * reason. A proposed one is declined.
 */
export async function unlinkRequirement(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string, listId: string, demandId: string, linkId: string): Promise<void> {
  const list = await requireList(tx, projectId, listId)
  const demand = await requireDemand(tx, list, demandId)
  const [link] = await tx.named('specs.demands.link_get')<{ status: StoredLink['status']; documentId: string; anchor: string; text: string }>`
    select status, document_id as "documentId", anchor, anchor_text as text from demand_requirements
    where org_id = ${tx.orgId} and project_id = ${projectId} and demand_id = ${demandId} and id = ${linkId} and status <> 'declined'`
  if (!link) throw new ApiError('not_found')
  const at = new Date(ctx.now())
  if (link.status === 'proposed') await setStatus(tx, actor, [linkId], 'declined', at)
  else await tx.named('specs.demands.unlink')`delete from demand_requirements where org_id = ${tx.orgId} and id = ${linkId}`
  if (link.status === 'accepted' && (demand.reason ?? '') === '' && !(await acceptedRequirements(tx, projectId, [demandId])).has(demandId)) {
    await reopenDemands(tx, [{ projectId, demandId, anchor: link.anchor, text: link.text }], ['met'])
  }
  await recordSpecsEvent(tx, ctx, {
    projectId,
    objectType: 'demand',
    objectId: demandId,
    ...eventActor(actor),
    meta: actor.meta,
    verb: 'specs.demand.requirement_unlinked',
    data: { project_id: projectId, list_id: listId, document_id: link.documentId },
  })
  await touchProject(tx, projectId, at)
}

/** The agent proposes requirements for demands; each waits for a person. The caller recorded who may do it. */
export async function proposeRequirements(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, list: ListRow, named: readonly NamedLink[]): Promise<LinkResult[]> {
  const results = await linkAll(tx, ctx, actor, list, named, 'agent')
  const proposed = results.filter((r) => r.result === 'added').length
  if (results.some((r) => r.problem === 'full')) ctx.onLimit?.('requirements_per_demand')
  if (proposed === 0) return results
  await recordSpecsEvent(tx, ctx, {
    projectId: list.projectId,
    objectType: 'demand_list',
    objectId: list.id,
    ...eventActor(actor),
    meta: actor.meta,
    verb: 'specs.demands.requirements_proposed',
    data: { project_id: list.projectId, proposed },
  })
  return results
}

/** The places of documents that can answer a demand, by document: what a refused proposal can name instead. */
export async function requirementPlaces(tx: OrgTx, projectId: string, documentIds: readonly string[]): Promise<Map<string, string[]>> {
  const documents = await tx.named('specs.demands.places_of')<RequirementDocument>`${documentsOf(tx, projectId, tx.fragment`and d.id = any(${uuids(documentIds)}::uuid[])`)}`
  return new Map(documents.map((d) => [d.id, requirementsOf(d.markdown, d.kind).map(exactAnchorId)]))
}

/** Accepts or declines proposed requirements. One that somebody decided meanwhile, or that is gone, is skipped. */
export async function decideRequirements(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string, listId: string, decision: 'accept' | 'decline', ids: readonly string[]): Promise<{ decided: number; skipped: number }> {
  const list = await requireList(tx, projectId, listId)
  const wanted = [...new Set(ids)]
  const waiting = (which: SqlFragment) => tx.named('specs.demands.waiting_links')<{ id: string; demandId: string }>`
    select r.id, r.demand_id as "demandId" from demand_requirements r join demands d on d.org_id = r.org_id and d.id = r.demand_id
    where r.org_id = ${tx.orgId} and r.project_id = ${projectId} and d.list_id = ${listId} and r.id = any(${uuids(wanted)}::uuid[]) and r.status = 'proposed' and r.anchor_gone_at is null ${which}`
  await lockDemands(tx, list, (await waiting(tx.fragment``)).map((l) => l.demandId))
  const links = await waiting(tx.fragment`for update of r`)
  const at = new Date(ctx.now())
  if (links.length > 0) {
    await setStatus(tx, actor, links.map((l) => l.id), decision === 'accept' ? 'accepted' : 'declined', at)
    await recordSpecsEvent(tx, ctx, {
      projectId,
      objectType: 'demand_list',
      objectId: listId,
      ...eventActor(actor),
      meta: actor.meta,
      verb: 'specs.demands.requirements_decided',
      data: { project_id: projectId, decision, requirements: links.length },
    })
    await touchProject(tx, projectId, at)
  }
  return { decided: links.length, skipped: wanted.length - links.length }
}

/**
 * The demands that the places of a document answer, in the order of the lists; proposed ones too. `today`: the controls of
 * a regulation have the state that is worked out for them (SCP-7); null while that is turned off.
 */
export async function documentDemands(tx: OrgTx, documentId: string, today: string | null): Promise<DocumentDemandList> {
  const max = DEMAND_LIMITS.shortTextChars
  const rows = await tx.named('specs.demands.of_document')<Omit<DocumentDemandList['items'][number], 'control'> & { isLonger: boolean; projectId: string; isRegulation: boolean }>`
    select r.anchor, r.anchor_text as "anchorText", r.status, d.id as "demandId", l.id as "listId", l.name as "listName", d.number, left(d.body, ${max}::int) as text, length(d.body) > ${max}::int as "isLonger",
      coalesce(a.state, 'open') as state, r.project_id as "projectId", l.kind = 'regulation' as "isRegulation"
    from demand_requirements r
    join demands d on d.org_id = r.org_id and d.id = r.demand_id and d.status = 'listed'
    join demand_lists l on l.org_id = d.org_id and l.id = d.list_id
    left join demand_answers a on a.org_id = r.org_id and a.project_id = r.project_id and a.demand_id = r.demand_id
    where r.org_id = ${tx.orgId} and r.document_id = ${documentId} and r.status <> 'declined' and r.anchor_gone_at is null
    order by l.created_at, l.id, d.position, d.id, r.id limit 1000`
  // the text keeps its source, also for who may not open it: that there is one, and of which kind
  const limited = await tx.named('specs.demands.of_document_limited')<DocumentDemandList['limited'][number]>`
    select distinct r.anchor, r.anchor_text as "anchorText", l.kind from demand_requirements r
    join demands d on d.org_id = r.org_id and d.id = r.demand_id and d.status = 'listed'
    join demand_list_heads((select project_id from spec_documents where org_id = ${tx.orgId} and id = ${documentId})) l on l.id = d.list_id and l.is_hidden
    where r.org_id = ${tx.orgId} and r.document_id = ${documentId} and r.status = 'accepted' and r.anchor_gone_at is null
    order by 1, 3 limit 1000`
  const controls = new Map<string, ControlState>()
  for (const [listId, of] of Map.groupBy(today === null ? [] : rows.filter((r) => r.isRegulation), (r) => r.listId)) {
    const found = await loadControls(tx, { listId, projectIds: [of[0]!.projectId], demandIds: of.map((d) => d.demandId) }, today!)
    for (const c of found.get(of[0]!.projectId)!.values()) controls.set(c.demandId, c.state)
  }
  return { items: rows.map(({ isLonger, projectId: _, isRegulation: __, ...d }) => ({ ...d, text: isLonger ? `${d.text}…` : d.text, control: controls.get(d.demandId) ?? null })), limited: [...limited] }
}

/** How a requirement is written in a file for the customer: `Checkout 1.2`, or its heading. */
export const requirementName = (r: { title: string; anchor: string; text: string }): string => (kindOfAnchorId(r.anchor) === 'heading' ? `${r.title}: ${r.text}` : `${r.title} ${writtenAnchorId(r.anchor).id}`)
