/**
 * REG-1: the rows of a project's open points (`open_points`, `open_point_sides`, `open_point_links`,
 * `open_point_events`, migration 0206; docs/specs/open-points.md) and what a reader may see of them.
 *
 * - What a side says is read with the rights the reader has now on its source (`sourcesFor`, TRC-1): without them only
 *   its kind is answered. A document of the project is read by everyone who can view the project.
 * - A place of a document that a point concerns is a `requirement_sources` row (`kind` `open_point`, `ref_id` the
 *   point), so it follows the text like every source; once the point is decided the decision takes its place there
 *   (a `statement` with the same `ref_id`). Specs and whole documents are `open_point_links`.
 * - The files of an oddity (IMP-7) and the item that holds it with a test are read by oddity-rows.ts.
 * - Numbers (`OP-<n>`) are given under the project's lock (`lockProjectPoints`), which the limit and the "not twice"
 *   check use too. Points are never deleted while their project is there.
 */
import type { OrgTx } from '@nexgile/db'
import {
  isOddityKind,
  isSettledPoint,
  ODDITY_KINDS,
  OPEN_POINT_KINDS,
  OPEN_POINT_LIMITS,
  OPEN_POINT_STATES,
  openPointKey,
  openQuestionKey,
  type ListOpenPointsQuery,
  type OpenPoint,
  type OpenPointDocument,
  type OpenPointEvent,
  type OpenPointEventKind,
  type OpenPointKind,
  type OpenPointLink,
  type OpenPointSide,
  type OpenPointSideKind,
  type OpenPointState,
  type SuggestionSource,
} from '@nexgile/platform-client'
import type { z } from 'zod'
import { ApiError } from '../../http/errors.ts'
import { uuidArray } from '../../modules/storage/lifecycle.ts'
import { numberSought } from '../../text-search/like-words.ts'
import { readsCode } from '../authz.ts'
import { sayTodayOfPoints } from '../code-today/pages.ts'
import { sourcesFor, type SourceReader, type SourceRow } from '../requirement-sources.ts'
import { rulesOfNow } from '../rule-certainty.ts'
import { withoutPlace } from '../said-of-code.ts'
import { bugsOf, evidenceKeys, evidenceOf, isOtherSinceKept, isUnchanged, shownEvidence, stageOf, type RuleOfPoint } from './behaviour-rows.ts'
import { oddityStage, placeJson, placesOfPoints, testsOfPoints } from './oddity-rows.ts'
import { holdsWords } from '../../text-search/looked-for.ts'

const L = OPEN_POINT_LIMITS
const DAY_MS = 86_400_000

const nameOf = (name: string | null) => (name ? name.slice(0, 200) : null)
const iso = (d: Date) => new Date(d).toISOString()

// ---- points ----

export interface OpenPointRow extends RuleOfPoint {
  id: string
  projectId: string
  number: number
  kind: OpenPointKind
  state: OpenPointState
  title: string
  note: string | null
  assumed: string | null
  howToCheck: string | null
  ifWrong: string | null
  ownerId: string | null
  ownerName: string | null
  dueOn: string | null
  chosenSide: string | null
  reason: string | null
  decidedBy: string | null
  decidedByName: string | null
  decidedAt: Date | null
  source: SuggestionSource
  createdBy: string | null
  createdByName: string | null
  createdAt: Date
  updatedAt: Date
  /** REG-4: the newest agent job that suggests what a wrong assumption changes. */
  changesJobId: string | null
  /** RUL-4: the suggestion of the rule's new words, once the fix is in the code. */
  wordingSuggestionId: string | null
  /** IMP-7: who relies on what looks wrong, and the work item that was made to hold it with a test. */
  reliedOnBy: string | null
  testItemId: string | null
}

const COLUMNS = (tx: OrgTx) => tx.fragment`
  p.id, p.project_id as "projectId", p.number, p.kind, p.state, p.title, p.note, p.assumed, p.how_to_check as "howToCheck", p.if_wrong as "ifWrong", p.changes_job_id as "changesJobId",
  p.rule_id as "ruleId", p.rule_ref as "ruleRef", p.rule_text as "ruleText", p.rule_key as "ruleKey", p.evidence_keys as "evidenceKeys", p.verdict, p.bug_id as "bugId", p.wording_suggestion_id as "wordingSuggestionId", p.relied_on_by as "reliedOnBy", p.test_item_id as "testItemId",
  (select w.status from spec_suggestions w where w.org_id = p.org_id and w.id = p.wording_suggestion_id) as "wordingStatus", p.owner_user_id as "ownerId",
  (select u.display_name from users u where u.id = p.owner_user_id) as "ownerName", to_char(p.due_on, 'YYYY-MM-DD') as "dueOn",
  p.chosen_side as "chosenSide", p.decision, p.reason, p.decided_by as "decidedBy", (select u.display_name from users u where u.id = p.decided_by) as "decidedByName", p.decided_at as "decidedAt",
  p.source, p.created_by as "createdBy", (select u.display_name from users u where u.id = p.created_by) as "createdByName", p.created_at as "createdAt", p.updated_at as "updatedAt"`

/**
 * One order for everybody, so that no two changes wait for each other: first the pages, then the lock of the project's numbers
 * (`lockProjectPoints`), then the points. Whoever writes a page, answers for one of its rules or reads its rules anew has the page before they
 * come to the points about it. A change that can go on from a point to a page has that page first too: the one of the point's rule
 * (`points`, or `ruleId` of a point that is still to be made), and those that it is linked to (`pages`). What makes a document or a work item of a
 * point has the project before all of them (`lockProject`): a release that is frozen has the project, then its pages.
 */
export async function holdPages(tx: OrgTx, projectId: string, of: { points?: readonly number[]; ruleId?: string | null | undefined; pages?: readonly (string | undefined)[] }): Promise<void> {
  const pages = (of.pages ?? []).flatMap((id) => (id ? [id] : []))
  await tx.named('specs.open_points.pages')`
    select 1 from spec_documents d where d.org_id = ${tx.orgId} and d.id = any(array(
      select r.document_id from open_points p join feature_rules r on r.org_id = p.org_id and r.id = p.rule_id
      where p.org_id = ${tx.orgId} and p.project_id = ${projectId} and p.number = any(array(select n::int from jsonb_array_elements_text(${[...(of.points ?? [])]}::jsonb) n))
      union select r.document_id from feature_rules r where r.org_id = ${tx.orgId} and r.id = ${of.ruleId ?? null}::uuid
      union select unnest(${uuidArray(pages)}::uuid[]))) order by d.id for no key update of d`
}

/** One point of a project by its number. `lock`: its row is held until the transaction ends, after the pages (`holdPages`). */
export async function readPoint(tx: OrgTx, projectId: string, number: number, opts: { lock?: boolean; pages?: readonly (string | undefined)[] } = {}): Promise<OpenPointRow | null> {
  if (opts.lock) await holdPages(tx, projectId, { points: [number], ...(opts.pages ? { pages: opts.pages } : {}) })
  // no key update: what only names the point (a rule's check, a test, an item) does not wait for whoever changes it
  const rows = await tx.named('specs.open_points.one')<OpenPointRow>`
    select ${COLUMNS(tx)} from open_points p where p.org_id = ${tx.orgId} and p.project_id = ${projectId} and p.number = ${number} ${opts.lock ? tx.fragment`for no key update` : tx.fragment``}`
  return rows[0] ?? null
}

/** The points that `which` picks (`p` is a row of `open_points`), oldest first. */
export async function pointRows(tx: OrgTx, which: ReturnType<OrgTx['fragment']>): Promise<OpenPointRow[]> {
  return tx.named('specs.open_points.rows')<OpenPointRow>`select ${COLUMNS(tx)} from open_points p where p.org_id = ${tx.orgId} and ${which} order by p.project_id, p.number`
}

/** Serializes what counts a project's points: their numbers, their limit and whether a pair is there already. The pages come first (`holdPages`). */
export async function lockProjectPoints(tx: OrgTx, projectId: string): Promise<{ count: number; next: number; proposed: number }> {
  await tx.named('specs.open_points.lock')`select pg_advisory_xact_lock(hashtextextended(${`open_points:${projectId}`}, 0))`
  const [row] = await tx.named('specs.open_points.next')<{ count: number; next: number; proposed: number }>`
    select count(*)::int as count, (coalesce(max(number), 0) + 1)::int as next, (count(*) filter (where state = 'proposed'))::int as proposed from open_points where org_id = ${tx.orgId} and project_id = ${projectId}`
  return row!
}

// ---- the list ----

/** The points that concern a spec (itself, one of its documents or a place in one) or a document (itself or a place in it). */
export function concernsCondition(tx: OrgTx, about: { specId?: string | null | undefined; documentId?: string | null | undefined }) {
  const specId = about.specId ?? null
  const documentId = about.documentId ?? null
  if (!specId && !documentId) return tx.fragment`true`
  const documents = tx.fragment`(select d.id from spec_documents d where d.org_id = ${tx.orgId} and d.deleted_at is null
    and (${documentId}::uuid is null or d.id = ${documentId}::uuid) and (${specId}::uuid is null or d.spec_id = ${specId}::uuid))`
  return tx.fragment`(
    exists (select 1 from open_point_links l where l.org_id = p.org_id and l.point_id = p.id
      and ((${documentId}::uuid is null and l.spec_id = ${specId}::uuid) or l.document_id in ${documents}))
    or exists (select 1 from requirement_sources r where r.org_id = p.org_id and r.ref_id = p.id and r.kind in ('open_point', 'statement')
      and r.removed_at is null and r.activated_at is not null and r.anchor_gone_at is null and r.document_id in ${documents}))`
}

/** The points with all the words of `q` in what they say, or the one with this key or number. */
function wordsCondition(tx: OrgTx, q: string | undefined) {
  if (!q) return tx.fragment`true`
  return tx.fragment`(${holdsWords(tx, tx.fragment`concat_ws(' ', p.title, p.note, p.rule_ref, p.rule_text, p.assumed, p.how_to_check, p.if_wrong, p.decision, p.reason)`, q)}
    or p.number = ${numberSought(q, 'OP')}::int)`
}

const badCursor = () => new ApiError('validation_failed', undefined, { details: [{ path: 'query.cursor', message: 'is not a cursor of this list' }] })
const encodeCursor = (row: Pick<OpenPointRow, 'dueOn' | 'number'>) => Buffer.from(`p.${row.dueOn ?? ''}.${row.number}`, 'utf8').toString('base64url')
function decodeCursor(cursor: string | undefined): { due: string | null; number: number } | null {
  if (cursor === undefined) return null
  const text = /^[A-Za-z0-9_-]{1,60}$/.test(cursor) ? Buffer.from(cursor, 'base64url').toString('utf8') : ''
  const m = /^p\.(\d{4}-\d{2}-\d{2})?\.([1-9]\d{0,8})$/.exec(text)
  if (!m) throw badCursor()
  return { due: m[1] ?? null, number: Number(m[2]) }
}

export type OpenPointFilter = z.output<typeof ListOpenPointsQuery>

/**
 * IMP-7: whether the list of all points has the point `p` at `now`. An oddity that waits has a page of its own, and is on
 * that list once it is `oddityDays` old.
 */
export const onListOfAll = (tx: OrgTx, now: Date) =>
  tx.fragment`(p.kind <> 'oddity' or p.state not in ('open', 'proposed') or p.created_at <= ${new Date(now.getTime() - L.oddityDays * DAY_MS)})`

/**
 * A page of the project's points. Open ones: the next due date first; any others: the newest first. `me`: whose points
 * `owner=me` asks for, the reader's and those of the people they stand in for (SGN-8). What `onListOfAll` leaves out is
 * here where somebody asks for its kind, for a person's points or for those of a spec or a document.
 */
export async function listPointRows(tx: OrgTx, projectId: string, query: OpenPointFilter, me: readonly string[], now: Date): Promise<{ rows: OpenPointRow[]; nextCursor: string | null; counts: Record<OpenPointState, number> }> {
  const after = decodeCursor(query.cursor)
  const owners = query.owner === 'me' ? me : query.owner === undefined || query.owner === 'none' ? [] : [query.owner]
  const kinds = query.kind ? [query.kind] : query.view === 'oddities' ? [...ODDITY_KINDS] : [...OPEN_POINT_KINDS]
  const isAskedFor = Boolean(query.kind ?? query.view ?? query.owner ?? query.specId ?? query.documentId ?? query.chatId ?? (query.q || undefined))
  const where = tx.fragment`p.org_id = ${tx.orgId} and p.project_id = ${projectId} and p.kind = any(array(select value from jsonb_array_elements_text((${{ v: kinds }}::jsonb) -> 'v')))
    and (${isAskedFor}::boolean or ${onListOfAll(tx, now)}) and (${query.verdict ?? null}::text is null or p.verdict = ${query.verdict ?? null})
    and (${query.owner === undefined}::boolean or (${query.owner === 'none'}::boolean and p.owner_user_id is null) or p.owner_user_id = any(${uuidArray(owners)}::uuid[])) and ${concernsCondition(tx, query)}
    and (${query.chatId ?? null}::text is null or p.source_ref->>'agentChatId' = ${query.chatId ?? null}) and ${wordsCondition(tx, query.q)}`
  const byDate = query.state === 'open'
  // the last page row's place in the order: the day it is due (`infinity` for none), then the newest first
  const due = after?.due ?? 'infinity'
  const from = !after
    ? tx.fragment`true`
    : byDate
      ? tx.fragment`(coalesce(p.due_on, 'infinity'::date) > ${due}::date or (coalesce(p.due_on, 'infinity'::date) = ${due}::date and p.number < ${after.number}))`
      : tx.fragment`p.number < ${after.number}`
  const rows = await tx.named('specs.open_points.list')<OpenPointRow>`
    select ${COLUMNS(tx)} from open_points p where ${where} and (${query.state === 'all'}::boolean or p.state = ${query.state}) and ${from}
    order by ${byDate ? tx.fragment`p.due_on asc nulls last,` : tx.fragment``} p.number desc limit ${query.limit + 1}`
  const counted = await tx.named('specs.open_points.counts')<{ state: OpenPointState; n: number }>`select p.state, count(*)::int as n from open_points p where ${where} group by p.state`
  const counts = Object.fromEntries(OPEN_POINT_STATES.map((s) => [s, 0])) as Record<OpenPointState, number>
  for (const c of counted) if (Object.hasOwn(counts, c.state)) counts[c.state] = c.n
  const page = rows.slice(0, query.limit)
  const last = page[page.length - 1]
  return { rows: page, nextCursor: rows.length > query.limit && last ? encodeCursor(last) : null, counts }
}

/** IMP-7: how many oddities that wait the list of all points in `state` leaves out, as `listPointRows` does. */
export async function newOddities(tx: OrgTx, projectId: string, state: OpenPointFilter['state'], now: Date): Promise<number> {
  const rows = await tx.named('specs.open_points.new_oddities')<{ n: number }>`
    select count(*)::int as n from open_points p where p.org_id = ${tx.orgId} and p.project_id = ${projectId}
      and (${state === 'all'}::boolean or p.state = ${state}) and not ${onListOfAll(tx, now)}`
  return rows[0]!.n
}

// ---- sides ----

export interface SideRow {
  id: string
  pointId: string
  kind: OpenPointSideKind
  fileId: string | null
  fileVersion: number | null
  documentId: string | null
  refId: string | null
  url: string | null
  label: string | null
  headingPath: string[]
  quote: string | null
  sentences: string[]
  datedOn: string | null
  fileDate: string | null
  passageRemovedAt: Date | null
}

/** The thing a side names, as `passageOf` and the stored rows write it. */
export const sourceName = (s: { kind: OpenPointSideKind; fileId: string | null; documentId: string | null; url: string | null; refId: string | null }) => [s.kind, s.fileId ?? s.documentId ?? s.url ?? s.refId ?? ''].join(' ')

export async function sideRowsOf(tx: OrgTx, pointIds: readonly string[]): Promise<SideRow[]> {
  if (pointIds.length === 0) return []
  return tx.named('specs.open_points.sides')<SideRow>`
    select s.id, s.point_id as "pointId", s.kind, s.file_id as "fileId", s.file_version as "fileVersion", s.document_id as "documentId", s.ref_id as "refId", s.url, s.label,
      s.heading_path as "headingPath", s.quote, s.passage_keys as sentences, s.passage_removed_at as "passageRemovedAt", to_char(s.dated_on, 'YYYY-MM-DD') as "datedOn",
      (select to_char(v.uploaded_at at time zone 'UTC', 'YYYY-MM-DD') from knowledge_versions v where v.org_id = s.org_id and v.file_id = s.file_id and v.version = s.file_version) as "fileDate"
    from open_point_sides s where s.org_id = ${tx.orgId} and s.point_id = any(${uuidArray(pointIds)}::uuid[]) order by s.point_id, s.position`
}

/** The documents of the transaction's organisation by id, with what their addresses need (deleted ones are left out). */
export async function pointDocuments(tx: OrgTx, ids: readonly string[]): Promise<Map<string, OpenPointDocument & { projectId: string; specId: string | null }>> {
  const wanted = [...new Set(ids)]
  if (wanted.length === 0) return new Map()
  const rows = await tx.named('specs.open_points.documents')<{ id: string; projectId: string; specId: string | null; kind: string; name: string | null; title: string; specSlug: string | null; specTitle: string | null }>`
    select d.id, d.project_id as "projectId", d.spec_id as "specId", d.kind, d.name, d.title, s.slug as "specSlug", s.title as "specTitle"
    from spec_documents d left join specs s on s.id = d.spec_id and s.org_id = d.org_id
    where d.org_id = ${tx.orgId} and d.id = any(${uuidArray(wanted)}::uuid[]) and d.deleted_at is null and (d.spec_id is null or s.deleted_at is null)`
  return new Map(rows.map((r) => [r.id, r]))
}

/**
 * The decision document (DOC-3) that has a settled point's decision: the newest one the point concerns, as a whole or
 * in a place, that was made since it was settled. One a person wrote and linked counts as well as the one made here.
 */
export async function decisionDocumentOf(tx: OrgTx, point: Pick<OpenPointRow, 'id' | 'projectId' | 'state' | 'decidedAt'>): Promise<OpenPointDocument | null> {
  if (!isSettledPoint(point.state) || !point.decidedAt) return null
  const [row] = await tx.named('specs.open_points.decision_document')<{ id: string }>`
    select d.id from spec_documents d
    where d.org_id = ${tx.orgId} and d.project_id = ${point.projectId} and d.kind = 'system_design' and d.design_scope = 'decision' and d.deleted_at is null and d.created_at >= ${point.decidedAt}
      and (exists (select 1 from open_point_links l where l.org_id = d.org_id and l.point_id = ${point.id} and l.document_id = d.id)
        or exists (select 1 from requirement_sources r where r.org_id = d.org_id and r.ref_id = ${point.id} and r.document_id = d.id and r.kind in ('open_point', 'statement') and r.removed_at is null and r.activated_at is not null))
    order by d.created_at desc, d.id desc limit 1`
  const document = row ? (await pointDocuments(tx, [row.id])).get(row.id) : undefined
  return document ? documentJson(document) : null
}

const documentJson = (d: OpenPointDocument): OpenPointDocument => ({ id: d.id, kind: d.kind, name: d.name, title: d.title, specSlug: d.specSlug, specTitle: d.specTitle })

/** Each point's sides as this reader may see them; `seesCode`: whether that is the project's code too. */
async function sidesFor(tx: OrgTx, reader: SourceReader, projectId: string, rows: readonly SideRow[], seesCode: boolean): Promise<Map<string, OpenPointSide[]>> {
  const out = new Map<string, OpenPointSide[]>()
  const documents = await pointDocuments(tx, rows.flatMap((r) => (r.documentId ? [r.documentId] : [])))
  const named = rows.filter((r): r is SideRow & { kind: Exclude<OpenPointSideKind, 'document' | 'code'> } => r.kind !== 'document' && r.kind !== 'code')
  const sources = await sourcesFor(tx, reader, projectId, projectId, named.map((r) => asSource(r, projectId)))
  const sourceOf = new Map(sources.map((s) => [s.id, s]))
  for (const r of rows) {
    const nothing: Omit<OpenPointSide, 'id' | 'kind' | 'readable'> = { says: null, name: null, fileId: null, fileVersion: null, fileCurrentVersion: null, fileState: null, passageRemovedAt: null, refId: null, url: null, headingPath: null, document: null, date: null }
    let side: OpenPointSide = { id: r.id, kind: r.kind, readable: false, ...nothing }
    if (r.kind === 'document') {
      const document = r.documentId ? documents.get(r.documentId) : undefined
      side = { ...side, readable: true, says: r.quote, name: document?.title ?? r.label, headingPath: r.headingPath, document: document ? documentJson(document) : null, date: r.datedOn }
    } else if (r.kind === 'code') {
      // a member who reads the points of a project reads the lines behind its rules too
      if (seesCode) side = { ...side, readable: true, says: r.quote, name: r.label, url: r.url }
    } else {
      const s = sourceOf.get(r.id)
      if (s?.readable) {
        side = {
          ...side,
          readable: true,
          // a comment's words are read now; other sources keep the words of the day they were named
          says: r.kind === 'comment' ? s.quote : seesCode || r.quote === null ? r.quote : withoutPlace(r.quote),
          name: s.name,
          fileId: s.fileId,
          fileVersion: s.fileVersion,
          fileCurrentVersion: s.fileCurrentVersion,
          fileState: s.fileState,
          passageRemovedAt: s.passageRemovedAt,
          refId: s.refId,
          url: s.url,
          headingPath: s.headingPath,
          date: r.datedOn ?? r.fileDate,
          ...(s.atSource ? { atSource: s.atSource } : {}),
          ...(s.comment ? { comment: s.comment } : {}),
        }
      }
    }
    out.set(r.pointId, [...(out.get(r.pointId) ?? []), side])
  }
  return out
}

/** A side as TRC-1's reader of sources takes a row: it checks the reader's right on what is named. */
function asSource(r: SideRow & { kind: Exclude<OpenPointSideKind, 'document' | 'code'> }, projectId: string): SourceRow {
  const at = new Date(0)
  return {
    id: r.id,
    projectId,
    documentId: r.pointId,
    anchor: '',
    anchorText: '',
    anchorGoneAt: null,
    kind: r.kind,
    fileId: r.fileId,
    fileVersion: r.fileVersion,
    missingFileId: null,
    refId: r.refId,
    url: r.url,
    label: r.label,
    headingPath: r.headingPath,
    quote: r.quote,
    origin: 'named',
    suggestionId: null,
    textChanged: false,
    source: 'person',
    sourceRef: null,
    createdBy: null,
    createdByName: null,
    createdAt: at,
    saidAt: null,
    saidByName: null,
    activatedAt: at,
    removedAt: null,
    confirmedAt: null,
    confirmedBy: null,
    confirmedByName: null,
    confirmNote: null,
    passageRemovedAt: r.passageRemovedAt,
  }
}

// ---- what a point concerns ----

export async function linksFor(tx: OrgTx, pointIds: readonly string[]): Promise<Map<string, OpenPointLink[]>> {
  const out = new Map<string, OpenPointLink[]>()
  if (pointIds.length === 0) return out
  const ids = uuidArray(pointIds)
  const whole = await tx.named('specs.open_points.links')<{ id: string; pointId: string; specId: string | null; slug: string | null; title: string | null; documentId: string | null }>`
    select l.id, l.point_id as "pointId", s.id as "specId", s.slug, s.title, l.document_id as "documentId"
    from open_point_links l left join specs s on s.id = l.spec_id and s.org_id = l.org_id and s.deleted_at is null
    where l.org_id = ${tx.orgId} and l.point_id = any(${ids}::uuid[]) order by l.created_at, l.id`
  const places = await tx.named('specs.open_points.places')<{ id: string; pointId: string; documentId: string; anchor: string; text: string; gone: boolean }>`
    select id, ref_id as "pointId", document_id as "documentId", anchor, anchor_text as text, anchor_gone_at is not null as gone from requirement_sources
    where org_id = ${tx.orgId} and ref_id = any(${ids}::uuid[]) and kind in ('open_point', 'statement') and removed_at is null and activated_at is not null order by created_at, id`
  const documents = await pointDocuments(tx, [...whole.flatMap((l) => (l.documentId ? [l.documentId] : [])), ...places.map((p) => p.documentId)])
  const add = (pointId: string, link: OpenPointLink) => {
    const links = out.get(pointId) ?? []
    if (links.length < L.links) out.set(pointId, [...links, link])
  }
  for (const l of whole) {
    const document = l.documentId ? documents.get(l.documentId) : undefined
    if (l.specId) add(l.pointId, { id: l.id, kind: 'spec', spec: { id: l.specId, slug: l.slug!, title: l.title! }, document: null, anchor: null, anchorText: null, anchorGone: false })
    // what was deleted since is not listed, and comes back with it
    else if (document) add(l.pointId, { id: l.id, kind: 'document', spec: null, document: documentJson(document), anchor: null, anchorText: null, anchorGone: false })
  }
  for (const p of places) {
    const document = documents.get(p.documentId)
    if (document) add(p.pointId, { id: p.id, kind: 'place', spec: null, document: documentJson(document), anchor: p.anchor, anchorText: p.text, anchorGone: p.gone })
  }
  return out
}

// ---- history ----

/** What happened to a point, oldest first (the newest lines of a very long one). */
async function historyOf(tx: OrgTx, pointId: string): Promise<OpenPointEvent[]> {
  const rows = await tx.named('specs.open_points.history')<Omit<OpenPointEvent, 'at'> & { at: Date }>`
    select e.id, e.event, e.created_by as "by", b.display_name as "byName", e.source, e.created_at as at, e.body, e.reason, e.side_id as "sideId",
      e.person_id as "personId", w.display_name as "personName", to_char(e.due_on, 'YYYY-MM-DD') as "dueOn"
    from open_point_events e left join users b on b.id = e.created_by left join users w on w.id = e.person_id
    where e.org_id = ${tx.orgId} and e.point_id = ${pointId} order by e.created_at desc, e.id desc limit ${L.events}`
  return rows.reverse().map((r) => ({ ...r, byName: nameOf(r.byName), personName: nameOf(r.personName), at: iso(r.at) }))
}

/** Lines of the history that name files of the code. */
const OF_CODE: ReadonlySet<OpenPointEventKind> = new Set<OpenPointEventKind>(['edited', 'code_gone', 'code_changed'])

/** The history as this reader may see it: who reads no code of the project reads that something was edited or moved, not where. */
export async function historyFor(tx: OrgTx, reader: SourceReader, point: Pick<OpenPointRow, 'id' | 'projectId' | 'kind'>): Promise<OpenPointEvent[]> {
  const lines = await historyOf(tx, point.id)
  if (point.kind !== 'oddity' || !lines.some((l) => OF_CODE.has(l.event)) || (await readsCode(tx, reader.userId, point.projectId))) return lines
  return lines.map((l) => (OF_CODE.has(l.event) ? { ...l, body: null } : l))
}

export interface NewEvent {
  event: OpenPointEventKind
  body?: string | null | undefined
  reason?: string | null | undefined
  sideId?: string | null | undefined
  personId?: string | null | undefined
  dueOn?: string | null | undefined
}

export async function insertEvent(tx: OrgTx, point: Pick<OpenPointRow, 'id' | 'projectId'>, by: { userId: string | null; source: SuggestionSource | 'system' }, e: NewEvent, now: Date): Promise<void> {
  await tx.named('specs.open_points.event')`
    insert into open_point_events (id, org_id, project_id, point_id, event, body, reason, side_id, person_id, due_on, source, created_by, created_at)
    values (${Bun.randomUUIDv7()}, ${tx.orgId}, ${point.projectId}, ${point.id}, ${e.event}, ${e.body ?? null}, ${e.reason ?? null}, ${e.sideId ?? null}::uuid, ${e.personId ?? null}::uuid,
            ${e.dueOn ?? null}::date, ${by.source}, ${by.userId}::uuid, ${now})`
}

// ---- answers ----

/** Points as this reader may see them, in the order given. */
export async function pointsFor(tx: OrgTx, reader: SourceReader, projectId: string, rows: readonly OpenPointRow[]): Promise<OpenPoint[]> {
  const ids = rows.map((r) => r.id)
  // the code is for the members of the project: its guest (SGN-10) reads that there is a place in it, not which
  const seesCode = await readsCode(tx, reader.userId, projectId)
  const sides = await sidesFor(tx, reader, projectId, await sideRowsOf(tx, ids), seesCode)
  const links = await linksFor(tx, ids)
  const rules = await rulesFor(tx, rows)
  await sayTodayOfPoints(tx, reader.userId, projectId, rules.values())
  const places = await placesOfPoints(tx, rows.flatMap((r) => (r.kind === 'oddity' ? [r.id] : [])))
  const tests = await testsOfPoints(tx, rows.filter((r) => isOddityKind(r.kind)))
  const nothing = { rule: null, verdict: null, fix: null }
  /** The point's places in the code, or that there are some. */
  const inCode = (r: OpenPointRow) => {
    const code = (places.get(r.id) ?? []).map(placeJson)
    const about = rules.get(r.id) ?? nothing
    if (seesCode) return { ...about, code }
    const hides = code.length > 0 || (about.rule?.evidence.length ?? 0) > 0
    return { ...about, rule: about.rule && { ...about.rule, evidence: [] }, code: [], ...(hides ? { hidesCode: true as const } : {}) }
  }
  return rows.map((r) => ({
    id: r.id,
    projectId: r.projectId,
    number: r.number,
    key: openPointKey(r.number),
    kind: r.kind,
    state: r.state,
    title: r.title,
    note: r.note,
    assumed: r.assumed,
    howToCheck: r.howToCheck,
    ifWrong: r.ifWrong,
    ...inCode(r),
    reliedOnBy: r.reliedOnBy,
    test: tests.get(r.id) ?? null,
    ownerId: r.ownerId,
    ownerName: nameOf(r.ownerName),
    dueOn: r.dueOn,
    decision: r.decidedAt ? { sideId: r.chosenSide, decision: r.decision, reason: r.reason, by: r.decidedBy, byName: nameOf(r.decidedByName), at: iso(r.decidedAt) } : null,
    sides: sides.get(r.id) ?? [],
    links: links.get(r.id) ?? [],
    source: r.source,
    createdBy: r.createdBy,
    createdByName: nameOf(r.createdByName),
    createdAt: iso(r.createdAt),
    updatedAt: iso(r.updatedAt),
  }))
}

/** RUL-4: the features whose rules these points are about. */
export async function documentsOfRules(tx: OrgTx, rows: ReadonlyArray<Pick<OpenPointRow, 'ruleId'>>): Promise<string[]> {
  return [...new Set([...(await rulesOfNow(tx, rows.flatMap((r) => (r.ruleId ? [r.ruleId] : [])))).values()].map((r) => r.documentId))]
}

/** RUL-4: the rule of each point that has one, as its document has it now, what was said of it and what a fix waits for (of an oddity as well, IMP-7). */
export async function rulesFor(tx: OrgTx, rows: ReadonlyArray<RuleOfPoint & Pick<OpenPointRow, 'id' | 'kind'>>): Promise<Map<string, Pick<OpenPoint, 'rule' | 'verdict' | 'fix'>>> {
  const out = new Map<string, Pick<OpenPoint, 'rule' | 'verdict' | 'fix'>>()
  const mine = rows.filter((r) => isOddityKind(r.kind))
  if (mine.length === 0) return out
  const rules = await rulesOfNow(tx, mine.flatMap((r) => (r.ruleId ? [r.ruleId] : [])))
  const evidence = await evidenceOf(tx, [...rules.values()])
  const documents = await pointDocuments(tx, [...rules.values()].map((r) => r.documentId))
  const bugs = await bugsOf(tx, mine.flatMap((r) => (r.verdict === 'fix' && r.bugId ? [r.bugId] : [])))
  for (const r of mine) {
    if (r.kind === 'oddity') {
      const bug = (r.verdict === 'fix' && r.bugId && bugs.get(r.bugId)) || null
      out.set(r.id, { rule: null, verdict: r.verdict, fix: r.verdict === 'fix' ? { stage: oddityStage(bug), bug } : null })
      continue
    }
    const rule = (r.ruleId && rules.get(r.ruleId)) || null
    const code = rule ? evidence.get(rule.id) : undefined
    const keys = evidenceKeys(code ?? [])
    const document = rule ? documents.get(rule.documentId) : undefined
    // a document that was deleted has no rules any more
    const there = rule !== null && !rule.gone && document !== undefined
    const bug = (r.verdict === 'fix' && r.bugId && bugs.get(r.bugId)) || null
    out.set(r.id, {
      rule: {
        id: rule?.id ?? null,
        ref: rule?.ref ?? r.ruleRef,
        text: r.ruleText ?? '',
        now: there ? rule.text : null,
        document: document ? documentJson(document) : null,
        evidence: there ? shownEvidence(code) : [],
        changed: there ? (r.verdict === 'keep' ? isOtherSinceKept(r, rule, keys) : !isUnchanged(r, rule, keys)) : false,
      },
      verdict: r.verdict,
      fix: r.verdict === 'fix' ? { stage: stageOf(r, there ? rule : null, keys, bug), bug } : null,
    })
  }
  return out
}

// ---- assumptions (REG-4) ----

/** The project's assumptions by their question, the newest of several; the project's points are locked by the caller. */
export async function assumptionsByQuestion(tx: OrgTx, projectId: string): Promise<Map<string, { number: number; state: OpenPointState }>> {
  const rows = await tx.named('specs.open_points.assumption_titles')<{ number: number; state: OpenPointState; title: string }>`
    select number, state, title from open_points where org_id = ${tx.orgId} and project_id = ${projectId} and kind = 'assumption' order by number`
  return new Map(rows.map((r) => [openQuestionKey(r.title), { number: r.number, state: r.state }]))
}

/** The assumptions that the agent proposed in a chat, whatever became of them since. */
export async function assumptionsOfChat(tx: OrgTx, projectId: string, chatId: string): Promise<Array<{ number: number; state: OpenPointState; title: string }>> {
  return await tx.named('specs.open_points.assumptions_of_chat')<{ number: number; state: OpenPointState; title: string }>`
    select number, state, title from open_points
    where org_id = ${tx.orgId} and project_id = ${projectId} and kind = 'assumption' and source_ref->>'agentChatId' = ${chatId} order by number`
}

/** Who wrote the spec that a point concerns: the first of the specs and documents linked to it. Null without one, and when the author's account is gone. */
export async function specAuthorOf(tx: OrgTx, pointId: string): Promise<string | null> {
  const [row] = await tx.named('specs.open_points.spec_author')<{ userId: string }>`
    select s.created_by as "userId" from (
      select l.created_at as at, l.id, coalesce(l.spec_id, d.spec_id) as spec_id from open_point_links l
        left join spec_documents d on d.org_id = l.org_id and d.id = l.document_id where l.org_id = ${tx.orgId} and l.point_id = ${pointId}
      union all
      select r.created_at, r.id, d.spec_id from requirement_sources r join spec_documents d on d.org_id = r.org_id and d.id = r.document_id
        where r.org_id = ${tx.orgId} and r.ref_id = ${pointId} and r.kind in ('open_point', 'statement') and r.removed_at is null
    ) of join specs s on s.org_id = ${tx.orgId} and s.id = of.spec_id and s.deleted_at is null
    where s.created_by is not null order by of.at, of.id limit 1`
  return row?.userId ?? null
}

// ---- approvals ----

/**
 * The open points of these kinds that concern a spec: `n` in all, and the first ones by their due date (REG-1.3's dialog and refusal; REG-4's
 * assumptions, which block only where the policy says so). With `state`, those that an agent proposed and nobody accepted yet.
 */
export async function openPointsOfSpec(tx: OrgTx, specId: string, kinds: readonly OpenPointKind[], limit: number, state: 'open' | 'proposed' = 'open'): Promise<{ n: number; items: Array<{ number: number; title: string }> }> {
  const [spec] = await tx.named('specs.open_points.spec')<{ projectId: string }>`select project_id as "projectId" from specs where org_id = ${tx.orgId} and id = ${specId}`
  if (!spec) return { n: 0, items: [] }
  const rows = await tx.named('specs.open_points.of_spec')<{ number: number; title: string; n: number }>`
    select p.number, p.title, count(*) over ()::int as n from open_points p
    where p.org_id = ${tx.orgId} and p.project_id = ${spec.projectId} and p.state = ${state} and p.kind = any(array(select value from jsonb_array_elements_text((${{ v: [...kinds] }}::jsonb) -> 'v'))) and ${concernsCondition(tx, { specId })}
    order by p.due_on asc nulls last, p.number desc limit ${limit}`
  return { n: rows[0]?.n ?? 0, items: rows.map((r) => ({ number: r.number, title: r.title })) }
}
