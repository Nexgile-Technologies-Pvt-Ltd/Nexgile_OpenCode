/**
 * SOU-3: what a person sees of a changed value, and what they decide about its places (docs/specs/value-changes.md).
 *
 * - A place is kept for everybody, and shown to who may open what it is on: each answer looks at the page, the test case, the work item, the
 *   comment again as its reader. The others are a number ("one more place that you may not open"), without a name.
 * - Whoever decides holds the row of the change. The writing itself is a job's (put.ts): the answer comes at once, also for 200 places.
 * - Audit entries and activity hold ids, codes and counts, never a value or a sentence.
 */
import { wholeProject, type OrgTx } from '@nexgile/db'
import { testCaseKey, VALUE_CHANGE_LIMITS, workItemKey, type ValueChange, type ValueChangeAction, type ValueChangePlace, type ValueChangeRefusal, type ValueChanges, type ValueChangeSummary } from '@nexgile/platform-client'
import { ApiError } from '../../http/errors.ts'
import { readableKnowledgeFiles } from '../../knowledge/authz.ts'
import { ofProject } from '../../knowledge/shared/rule.ts'
import { testsActionsOn } from '../../testing/authz.ts'
import { allowedSpecsActions, findLiveProject, readsCode } from '../authz.ts'
import { peopleOf } from '../parity/reads.ts'
import type { SpecsChangeActor, SpecsContext } from '../store.ts'
import { addContext } from '../work-items/context.ts'
import { createWorkItem, type WorkItemsContext } from '../work-items/service.ts'
import { uuidArray } from '../work-items/rules.ts'
import { said } from './events.ts'
import { codeQuery, hasCode } from './find.ts'
import { queuePut } from './put.ts'
import { isExample, isForPeople, isWritable, listChanges, nowOf, placesOfChanges, readChange, readPlaces, settledNow, statusOf, waitsForReading, writeChange, writePlaces, type ChangeRow, type PlaceRow } from './store.ts'

const L = VALUE_CHANGE_LIMITS
const DAY_MS = 24 * 3600_000
const refused = (reason: ValueChangeRefusal, message: string, details: Record<string, unknown> = {}) => new ApiError('conflict', message, { details: { reason, ...details } })
const iso = (at: Date | null) => at?.toISOString() ?? null

export interface ValueChangesViewer {
  userId: string
  /** The switch of the feature. */
  isOn: boolean
  testsOn: boolean
}
interface May {
  edit: boolean
  suggest: boolean
  comment: boolean
  items: boolean
  testsRead: boolean
  testsWrite: boolean
  testsComment: boolean
  code: boolean
  /** Of these passages of files (`field`) those that this person may open and that still stand there. */
  passages(places: readonly PlaceRow[]): Promise<ReadonlySet<string>>
}
async function mayOf(tx: OrgTx, projectId: string, viewer: ValueChangesViewer): Promise<May> {
  const project = await findLiveProject(tx, projectId)
  if (!project) throw new ApiError('not_found')
  const { allowed } = await allowedSpecsActions(tx, { userId: viewer.userId }, project)
  const tests = viewer.testsOn ? await testsActionsOn(tx, viewer.userId, projectId) : null
  return {
    edit: allowed.includes('document.edit'),
    suggest: allowed.includes('document.suggest'),
    comment: allowed.includes('document.comment'),
    items: allowed.includes('workItem.write'),
    testsRead: tests?.has('tests.read') ?? false,
    testsWrite: tests?.has('tests.write') ?? false,
    testsComment: tests?.has('tests.comment') ?? false,
    code: await readsCode(tx, viewer.userId, projectId),
    passages: (places) => passagesFor(tx, viewer.userId, projectId, places),
  }
}

async function passagesFor(tx: OrgTx, userId: string, projectId: string, places: readonly PlaceRow[]): Promise<ReadonlySet<string>> {
  const files = places.filter((p) => p.foundOn === 'file')
  if (files.length === 0) return new Set()
  const readable = await readableKnowledgeFiles(tx, userId, uniq(files.map((p) => p.objectId)), { inProject: projectId })
  // a file that was read anew has other passages
  const there = await tx.named('specs.value_changes.passages')<{ id: string }>`
    select c.id::text as id from knowledge_chunks c join knowledge_files f on f.org_id = c.org_id and f.id = c.file_id and f.current_version = c.version
    where c.org_id = ${tx.orgId} and c.file_id = any(${uuidArray([...readable.keys()])}::uuid[]) and c.id::text = any(string_to_array(${uniq(files.map((p) => p.field)).join(',')}, ','))`
  return new Set(there.map((r) => r.id))
}

// ---- what a reader may see ----

interface PageSeen {
  id: string
  kind: string
  name: string | null
  title: string
  specSlug: string | null
  isClosed: boolean
}
interface Seen {
  pages: Map<string, PageSeen>
  specs: Map<string, { title: string; slug: string }>
  /** Test cases, work items, terms, threads, drawings, releases and sets of data by their ids: what people call them. */
  objects: Map<string, { name: string; key: string | null }>
  /** What is there for somebody else. */
  hidden: Set<string>
  /** The passages of files that this person may open. */
  passages: ReadonlySet<string>
}
const uniq = (ids: ReadonlyArray<string | null>): string[] => [...new Set(ids.filter((id): id is string => id !== null))]
const PAGES = (tx: OrgTx, ids: readonly string[]) => tx.fragment`
  from spec_documents d left join specs s on s.org_id = d.org_id and s.id = d.spec_id
  where d.org_id = ${tx.orgId} and d.id = any(${uuidArray([...ids])}::uuid[]) and d.deleted_at is null and s.deleted_at is null`

/** The names of tables with what a place can be on, each read by its own policies. */
async function objectsOf(tx: OrgTx, places: readonly PlaceRow[], may: May | null): Promise<Map<string, { name: string; key: string | null }>> {
  const of = (...on: Array<PlaceRow['foundOn']>) => uuidArray(uniq(places.filter((p) => on.includes(p.foundOn)).map((p) => p.objectId)))
  const tests = may === null || may.testsRead
  const rows = await tx.named('specs.value_changes.objects')<{ id: string; kind: 'test' | 'item' | 'other'; name: string; number: number | null; projectKey: string | null }>`
    select id, 'test' as kind, title as name, number, null::text as "projectKey" from test_cases where ${tests} and org_id = ${tx.orgId} and id = any(${of('test')}::uuid[]) and deleted_at is null
    union all select id, 'other', name, null, null from test_data_sets where ${tests} and org_id = ${tx.orgId} and id = any(${of('data')}::uuid[])
    union all select w.id, 'item', w.title, w.number, p.key from work_items w join spec_projects p on p.org_id = w.org_id and p.id = w.project_id where w.org_id = ${tx.orgId} and w.id = any(${of('item')}::uuid[])
    union all select id, 'other', term, null, null from spec_terms where org_id = ${tx.orgId} and id = any(${of('term')}::uuid[])
    union all select id, 'other', '', null, null from spec_comment_threads where org_id = ${tx.orgId} and id = any(${of('comment')}::uuid[])
    union all select id, 'other', title, null, null from spec_drawings where org_id = ${tx.orgId} and id = any(${of('drawing')}::uuid[])
    union all select id, 'other', name, null, null from spec_releases where org_id = ${tx.orgId} and id = any(${of('release')}::uuid[]) and deleted_at is null`
  return new Map(rows.map((r) => [r.id, { name: r.name, key: r.kind === 'test' ? testCaseKey(r.number!) : r.kind === 'item' ? workItemKey(r.projectKey!, r.number!) : null }]))
}

async function seenBy(tx: OrgTx, may: May, places: readonly PlaceRow[], documentIds: readonly string[]): Promise<Seen> {
  const pageIds = uniq([...documentIds, ...places.map((p) => p.documentId)])
  const specIds = uniq(places.filter((p) => p.foundOn === 'title').map((p) => p.specId))
  const pages = await tx.named('specs.value_changes.pages_seen')<PageSeen>`
    select d.id, d.kind, d.name, coalesce(s.title, d.title) as title, s.slug as "specSlug", (d.lock = 'approved' or s.finished_at is not null or d.retired_at is not null) as "isClosed" ${PAGES(tx, pageIds)}`
  const specs = await tx.named('specs.value_changes.specs_seen')<{ id: string; title: string; slug: string }>`select id, title, slug from specs where org_id = ${tx.orgId} and id = any(${uuidArray(specIds)}::uuid[]) and deleted_at is null`
  const objects = await objectsOf(tx, places, may)
  const out: Seen = { pages: new Map(pages.map((p) => [p.id, p])), specs: new Map(specs.map((s) => [s.id, s])), objects, hidden: new Set(), passages: await may.passages(places) }
  const missing = [...pageIds.filter((id) => !out.pages.has(id)), ...specIds.filter((id) => !out.specs.has(id)), ...uniq(places.filter((p) => p.foundOn !== 'code' && p.foundOn !== 'file').map((p) => p.objectId)).filter((id) => !objects.has(id))]
  if (missing.length === 0) return out
  // what is gone is no place any more; what is there for others is counted
  await wholeProject(tx, async () => {
    const away = new Set(missing)
    const there = await tx.named('specs.value_changes.others')<{ id: string }>`select d.id ${PAGES(tx, missing)} union all select id from specs where org_id = ${tx.orgId} and id = any(${uuidArray(missing)}::uuid[]) and deleted_at is null`
    out.hidden = new Set([...there.map((r) => r.id), ...[...(await objectsOf(tx, places, null)).keys()].filter((id) => away.has(id))])
  })
  return out
}
type Sight = 'shown' | 'hidden' | 'gone'
function sightOf(p: PlaceRow, seen: Seen, may: May): Sight {
  if (p.foundOn === 'code') return may.code ? 'shown' : 'hidden'
  // of a file that somebody may not open not even the number is told: it says nothing that waits for anybody
  if (p.foundOn === 'file') return p.field !== null && seen.passages.has(p.field) ? 'shown' : 'gone'
  const needs: Array<[string | null, ReadonlyMap<string, unknown>]> = [
    // the page that a drawing or a comment is on, and the page itself; a name of a change has its pages, too
    [p.foundOn === 'title' && p.specId ? null : p.documentId, seen.pages],
    [p.foundOn === 'title' ? p.specId : null, seen.specs],
    [p.objectId, seen.objects],
  ]
  let sight: Sight = 'shown'
  for (const [id, map] of needs) {
    if (id === null || map.has(id)) continue
    if (!seen.hidden.has(id)) return 'gone'
    sight = 'hidden'
  }
  return sight
}

// ---- JSON ----

/** Nobody could say it: then the places are not sure, and nothing waits for an answer. */
const meansOf = (c: Pick<ChangeRow, 'meaning'>, p: Pick<PlaceRow, 'means'>) => (p.means === 'waiting' && (c.meaning === 'silent' || c.meaning === 'said') ? 'unsure' : p.means)
const isOpenFor = (p: PlaceRow) => p.state === 'open' && isForPeople(p)

/** What a person hears of: not an example that no agent has read yet. */
const readOnly = (change: ChangeRow, places: readonly PlaceRow[]): PlaceRow[] => places.filter((p) => p.means !== 'waiting' || !isExample(p, change.facts))

/** What pressing "Change" does for this person at this place. */
function wayOf(p: PlaceRow, change: ChangeRow, seen: Seen, may: May): ValueChangePlace['way'] {
  if (!isWritable(p) || p.state === 'changed' || p.state === 'suggested') return null
  const page = p.documentId ? seen.pages.get(p.documentId) : undefined
  if (page?.isClosed) return null
  const flag = may.comment ? 'flag' : null
  switch (p.foundOn) {
    case 'page':
      return may.edit && change.kind !== 'rule' ? 'change' : may.suggest && p.field !== 'code' ? 'suggest' : flag
    case 'title':
      return may.edit ? 'change' : page ? flag : null
    case 'test':
      return may.testsWrite ? 'change' : may.testsComment ? 'flag' : null
    case 'item':
      return may.items ? 'change' : flag
    case 'term':
      return may.edit ? 'change' : null
    default:
      return may.comment ? 'change' : null
  }
}

function placeJson(p: PlaceRow, change: ChangeRow, seen: Seen, may: May): ValueChangePlace {
  const page = p.documentId ? seen.pages.get(p.documentId) : undefined
  const spec = p.foundOn === 'title' && p.specId ? seen.specs.get(p.specId) : undefined
  const object = p.objectId && p.foundOn !== 'code' ? seen.objects.get(p.objectId) : undefined
  const isOnPage = p.foundOn === 'page' || p.foundOn === 'title' || p.foundOn === 'comment'
  return {
    id: p.id,
    foundOn: p.foundOn,
    pageKind: page?.kind ?? p.pageKind,
    name: (p.foundOn === 'release' ? p.name : isOnPage ? (spec?.title ?? page?.title) : object?.name) || p.name,
    ref: p.ref,
    heading: p.heading,
    documentId: p.documentId,
    page: page ? { kind: page.kind, name: page.name, specSlug: page.specSlug } : null,
    objectId: p.foundOn === 'code' ? null : p.objectId,
    objectKey: object?.key ?? null,
    field: p.field,
    path: p.path,
    line: p.line,
    sentence: p.sentence,
    at: p.at,
    written: p.written,
    nowText: p.nowText,
    isNear: p.fit === 'near',
    isExample: isExample(p, change.facts),
    means: meansOf(change, p),
    why: p.why,
    judgedBy: p.judgedBy,
    // one that was approved since is as closed as one that was approved before
    stays: p.stays ?? (page?.isClosed && p.state === 'open' && isOnPage && p.foundOn !== 'comment' ? 'approved' : null),
    isWritable: isWritable(p),
    way: wayOf(p, change, seen, may),
    state: p.state,
    reason: p.reason,
    suggestionId: p.suggestionId,
    flagId: p.foundOn === 'comment' ? null : p.flagId,
  }
}

function countsOf(places: readonly ValueChangePlace[], hasItemToMake: boolean): ValueChangeSummary['counts'] {
  const texts = places.filter((p) => p.foundOn !== 'code' && p.foundOn !== 'release' && p.foundOn !== 'file')
  const open = texts.filter((p) => p.state === 'open' && isForPeople(p) && p.means !== 'other')
  const code = hasItemToMake ? places.filter((p) => p.foundOn === 'code' && p.means === 'same').length : 0
  const n = (state: ValueChangePlace['state']) => texts.filter((p) => p.state === state).length
  return { places: texts.length, open: open.length, same: open.filter((p) => p.means === 'same').length, changed: n('changed'), suggested: n('suggested'), flagged: n('flagged'), code }
}

interface Shown {
  summary: ValueChangeSummary
  places: ValueChangePlace[]
  hidden: number
}
type MeetingOf = (fileId: string | null) => { name: string; day: string | null } | null
type PersonOf = Awaited<ReturnType<typeof peopleOf>>
const personJson = (p: { id: string; name: string | null } | null) => p && { id: p.id, name: p.name ?? '' }

function shownOf(change: ChangeRow, rows: readonly PlaceRow[], seen: Seen, may: May, personOf: PersonOf, meetingOf: MeetingOf): Shown | null {
  const origins = change.origins.filter((o) => seen.pages.has(o.documentId))
  const [origin] = origins
  // nobody hears of a change on a page that they may not open
  if (!origin) return null
  const documentId = seen.pages.has(change.documentId) ? change.documentId : origin.documentId
  const known = readOnly(change, rows)
  const sight = known.map((p) => sightOf(p, seen, may))
  const places = known.filter((_, i) => sight[i] === 'shown').map((p) => placeJson(p, change, seen, may))
  const meeting = meetingOf(change.fileId)
  return {
    places,
    hidden: sight.filter((s) => s === 'hidden').length,
    summary: {
      id: change.id,
      kind: change.kind,
      was: change.was,
      now: change.now,
      state: change.state,
      documentId,
      documentTitle: seen.pages.get(documentId)!.title,
      origins,
      how: change.how === 'meeting' && !meeting ? 'suggestion' : change.how,
      decidedBy: personJson(personOf(change.decidedBy)),
      decidedAt: change.decidedAt.toISOString(),
      meeting: meeting && { fileId: change.fileId!, name: meeting.name, day: meeting.day, second: change.second },
      createdAt: change.createdAt.toISOString(),
      counts: countsOf(places, may.items && change.itemId === null),
    },
  }
}

/** The meetings that this reader may open, by the ids of their files. */
async function meetingsOf(tx: OrgTx, projectId: string, changes: readonly ChangeRow[]): Promise<MeetingOf> {
  const ids = uniq(changes.map((c) => c.fileId))
  const rows = ids.length === 0 ? [] : await tx.named('specs.value_changes.meetings')<{ id: string; name: string; day: string | null }>`
    select f.id, left(f.name, 300) as name, f.valid_from::text as day from knowledge_files f where f.org_id = ${tx.orgId} and f.id = any(${uuidArray(ids)}::uuid[]) and f.status <> 'deleted' and ${ofProject(tx, projectId)}`
  const byId = new Map(rows.map((r) => [r.id, r]))
  return (id) => (id === null ? null : (byId.get(id) ?? null))
}

export async function changesOfProject(tx: OrgTx, projectId: string, documentId: string | null, viewer: ValueChangesViewer): Promise<ValueChanges> {
  const may = await mayOf(tx, projectId, viewer)
  const rows = await listChanges(tx, projectId, documentId, new Date((await nowOf(tx)).getTime() - L.days * DAY_MS))
  const places = await settledNow(tx, await placesOfChanges(tx, rows.map((c) => c.id)))
  const seen = await seenBy(tx, may, places, rows.flatMap((c) => [c.documentId, ...c.origins.map((o) => o.documentId)]))
  const people = await peopleOf(tx, rows.map((c) => c.decidedBy))
  const meetings = await meetingsOf(tx, projectId, rows)
  const of = Map.groupBy(places, (p) => p.changeId)
  const more = rows.length < L.listed ? 0 : rows[0]!.waiting - rows.filter((c) => ['open', 'changing', 'going_back'].includes(c.state)).length
  // one without a place is still looked for in the code
  return { ...(more > 0 ? { more } : {}), changes: rows.flatMap((c) => (readOnly(c, of.get(c.id) ?? []).length === 0 ? [] : (shownOf(c, of.get(c.id)!, seen, may, people, meetings)?.summary ?? []))) }
}

/** A change for its reader, with the lines of code as they are: `withCode` leaves out those that the reader may not open at the Git host. */
export interface ReadChange {
  json: ValueChange
  /** The repository of each line of code, by the place. */
  repositories: ReadonlyMap<string, string | null>
}

export async function changeJson(tx: OrgTx, change: ChangeRow, viewer: ValueChangesViewer): Promise<ReadChange> {
  const may = await mayOf(tx, change.projectId, viewer)
  const rows = await settledNow(tx, await readPlaces(tx, change.id))
  const seen = await seenBy(tx, may, rows, [change.documentId, ...change.origins.map((o) => o.documentId)])
  const people = await peopleOf(tx, [change.decidedBy, change.putBy, change.backBy])
  const shown = shownOf(change, rows, seen, may, people, await meetingsOf(tx, change.projectId, [change]))
  if (!shown) throw new ApiError('not_found')
  const { places } = shown
  const isRead = !waitsForReading(change) || change.meaning === 'silent' || change.meaning === 'said'
  const isWhole = isRead && (change.codeLooked || codeQuery(change) === null || !(await hasCode(tx, change.projectId)))
  const [item] = change.itemId ? await tx.named('specs.value_changes.made_item')<{ number: number; projectKey: string }>`select w.number, p.key as "projectKey" from work_items w join spec_projects p on p.org_id = w.org_id and p.id = w.project_id where w.org_id = ${tx.orgId} and w.id = ${change.itemId}` : []
  const proposed = proposedItem(change, places)
  const isBusy = change.state === 'changing' || change.state === 'going_back'
  const left = places.filter((p) => (p.state === 'open' || p.state === 'flagged' || p.state === 'left' || p.state === 'kept') && p.stays === null)
  const allowed: ValueChangeAction[] = []
  if (viewer.isOn && !isBusy) {
    if (may.suggest && left.some((p) => p.way !== null)) allowed.push('change')
    const open = places.filter((p) => p.state === 'open' && isForPeople(p))
    if (may.comment && open.some((p) => p.foundOn !== 'code')) allowed.push('flag')
    if (may.suggest && open.some((p) => p.means !== 'other')) allowed.push('other')
    if (may.items && proposed && !item) allowed.push('item')
  }
  if (!isBusy && may.suggest && places.some(canGoBack)) allowed.push('back')
  return {
    repositories: new Map(rows.filter((p) => p.foundOn === 'code').map((p) => [p.id, p.objectId])),
    json: {
      ...shown.summary,
      meaning: change.meaning,
      meaningError: change.meaningError,
      isWhole,
      places,
      hidden: shown.hidden,
      more: change.more,
      item: proposed && { ...proposed, itemId: item ? change.itemId : null, itemKey: item ? workItemKey(item.projectKey, item.number) : null },
      error: change.error,
      putAt: iso(change.putAt),
      putBy: personJson(people(change.putBy)),
      backAt: iso(change.backAt),
      backBy: personJson(people(change.backBy)),
      costUsd: may.edit ? change.costUsd : null,
      allowed,
    },
  }
}

const canGoBack = (p: Pick<ValueChangePlace, 'state'>): boolean => p.state === 'changed' || p.state === 'suggested' || p.state === 'flagged'

/** Leaves out the lines of repositories that a person may not open at the Git host (BRN-4); null: they may open all of them. */
export function withCode({ json, repositories }: ReadChange, readable: ReadonlySet<string> | null): ValueChange {
  if (readable === null) return json
  const places = json.places.filter((p) => p.foundOn !== 'code' || (repositories.get(p.id) != null && readable.has(repositories.get(p.id)!.toLowerCase())))
  if (places.length === json.places.length) return json
  const proposed = json.item && proposedItem(json, places)
  return { ...json, places, hidden: json.hidden + json.places.length - places.length, item: proposed && { ...proposed, itemId: json.item!.itemId, itemKey: json.item!.itemKey }, allowed: json.allowed.filter((a) => a !== 'item' || proposed !== null) }
}

const words = (text: string, max: number): string => {
  const one = [...text.replace(/\s+/g, ' ').trim()]
  return one.length <= max ? one.join('') : `${one.slice(0, max - 1).join('')}…`
}
const quoted = (text: string, max = 120): string => `“${words(text, max)}”`
/** The work item for the lines of code that mean the same; null when there is none. */
function proposedItem(change: Pick<ChangeRow, 'kind' | 'was' | 'now'>, places: readonly ValueChangePlace[]): Omit<NonNullable<ValueChange['item']>, 'itemId' | 'itemKey'> | null {
  const lines = places.filter((p) => p.foundOn === 'code' && p.means === 'same')
  if (lines.length === 0) return null
  return {
    title: change.now === null ? `Take out of the code: ${quoted(change.was)}` : `Change in the code: ${quoted(change.was, 60)} is ${quoted(change.now, 60)} now`,
    lines: lines.slice(0, L.codeLines).map((p) => ({ repository: p.name, path: p.path!, line: p.line!, text: p.sentence.trim() })),
  }
}

// ---- what a person decides ----

export async function changeOf(tx: OrgTx, projectId: string, id: string, opts: { lock?: boolean } = {}): Promise<ChangeRow> {
  const change = await readChange(tx, id, { projectId, ...opts })
  if (!change) throw new ApiError('not_found')
  return change
}

interface Decided {
  change: ChangeRow
  places: PlaceRow[]
  named: PlaceRow[]
  at: Date
}
/** The change, held, with the places that a person names: each one that they may see. */
async function toDecide(tx: OrgTx, viewer: ValueChangesViewer, projectId: string, id: string, placeIds: readonly string[]): Promise<Decided> {
  const change = await changeOf(tx, projectId, id, { lock: true })
  if (change.state === 'changing' || change.state === 'going_back') throw refused('change_state', 'The pages are being written now.', { state: change.state })
  const may = await mayOf(tx, projectId, viewer)
  const places = await settledNow(tx, await readPlaces(tx, id))
  const seen = await seenBy(tx, may, places, [change.documentId, ...change.origins.map((o) => o.documentId)])
  if (!change.origins.some((o) => seen.pages.has(o.documentId))) throw new ApiError('not_found')
  const shown = new Map(readOnly(change, places).filter((p) => sightOf(p, seen, may) === 'shown').map((p) => [p.id, p]))
  const named = placeIds.map((placeId, i) => {
    const place = shown.get(placeId.toLowerCase())
    if (!place) throw new ApiError('validation_failed', undefined, { details: [{ path: `body.placeIds.${i}`, message: 'is not a place of this change' }] })
    return place
  })
  return { change, places, named: [...new Set(named)], at: await nowOf(tx) }
}

/** The same change may have been made again since this one ended: that one is the question now. */
async function requireOnly(tx: OrgTx, change: ChangeRow): Promise<void> {
  if (change.state === 'open') return
  const [other] = await tx.named('specs.value_changes.other_open')<{ id: string }>`
    select id from value_changes where org_id = ${tx.orgId} and project_id = ${change.projectId} and md5(change_key) = md5(${change.changeKey}) and id <> ${change.id} and state in ('open', 'changing', 'going_back')`
  if (other) throw refused('change_state', 'The same change is open once more.', { state: change.state, changeId: other.id })
}

/** Writes the new value into the places that a person ticked, or leaves them with a flag. The job does it, as this person. */
export async function putIn(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, viewer: ValueChangesViewer, projectId: string, id: string, placeIds: readonly string[], wanted: 'change' | 'flag'): Promise<ChangeRow> {
  const { change, named, at } = await toDecide(tx, viewer, projectId, id, placeIds)
  const isLeft = (p: PlaceRow) => (wanted === 'change' ? isWritable(p) && p.state !== 'changed' && p.state !== 'suggested' : isOpenFor(p))
  const rows = named.filter(isLeft)
  if (rows.length === 0) throw refused('nothing_to_change', wanted === 'change' ? 'These places cannot be changed from here.' : 'These places have been seen to.')
  await requireOnly(tx, change)
  // who ticks a place says that it means the same
  await writePlaces(tx, rows.map((p) => ({ ...p, wanted, reason: null, state: 'open' as const, ...(p.means === 'same' || wanted === 'flag' ? {} : { means: 'same' as const, why: null, judgedBy: 'person' as const }) })), at)
  const next: ChangeRow = { ...change, state: 'changing', error: null, putBy: actor.userId, putAt: at }
  await writeChange(tx, next, at)
  await queuePut(tx, id)
  await said(tx, ctx, actor, next, 'changing', { places: rows.length })
  return next
}

/** The places say something else: nobody is asked about them again. */
export async function meanOther(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, viewer: ValueChangesViewer, projectId: string, id: string, placeIds: readonly string[]): Promise<ChangeRow> {
  const { change, places, named, at } = await toDecide(tx, viewer, projectId, id, placeIds)
  const rows = named.filter((p) => isOpenFor(p) && p.means !== 'other').map((p): PlaceRow => ({ ...p, means: 'other', why: null, judgedBy: 'person' }))
  if (rows.length === 0) throw refused('nothing_to_change', 'These places have been seen to.')
  await writePlaces(tx, rows, at)
  const now = new Map(rows.map((p) => [p.id, p]))
  const all = places.map((p) => now.get(p.id) ?? p)
  const next: ChangeRow = { ...change, state: change.state === 'open' ? statusOf(change, all) : change.state }
  await writeChange(tx, next, at)
  await said(tx, ctx, actor, next, 'decided', { other: rows.length })
  return next
}

/** Everything that was written for this change goes back. */
export async function goBack(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, viewer: ValueChangesViewer, projectId: string, id: string): Promise<ChangeRow> {
  const { change, places, at } = await toDecide(tx, viewer, projectId, id, [])
  const written = places.filter(canGoBack)
  if (written.length === 0) throw refused('change_state', 'Nothing was written that could go back.', { state: change.state })
  await requireOnly(tx, change)
  const next: ChangeRow = { ...change, state: 'going_back', error: null, backBy: actor.userId, backAt: at }
  await writeChange(tx, next, at)
  await queuePut(tx, id)
  await said(tx, ctx, actor, next, 'going_back', { places: written.length })
  return next
}

/** The work item for the code, with the file and the line: agents and people change code, and no page of this service does. */
export async function makeItem(tx: OrgTx, ctx: SpecsContext, items: WorkItemsContext, actor: SpecsChangeActor & { userId: string }, viewer: ValueChangesViewer, projectId: string, id: string, readable: ReadonlySet<string> | null): Promise<ChangeRow> {
  const change = await changeOf(tx, projectId, id, { lock: true })
  const { places, item, origins, documentId } = withCode(await changeJson(tx, change, viewer), readable)
  if (item?.itemId) throw refused('item_exists', 'The work item is there already.', { itemId: item.itemId })
  if (!item) throw refused('nothing_to_change', 'No line of code is known that has the old value.')
  const origin = origins.at(-1)!
  const all = places.filter((p) => p.foundOn === 'code' && p.means === 'same').length
  const purpose = [
    change.now === null ? `This rule was taken back: ${quoted(change.was, 400)}` : `The project says ${quoted(change.now, 400)} now, and no longer ${quoted(change.was, 400)}.`,
    `The code still has it in ${all === 1 ? 'one line' : `${all} lines`}:`,
    ...item.lines.map((l) => `- ${l.repository}: ${l.path}, line ${l.line}: ${words(l.text, 200)}`),
    ...(all > item.lines.length ? [`- and ${all - item.lines.length} more`] : []),
  ].join('\n')
  const acceptance = change.now === null ? ['The code no longer does what the rule said.'] : [words(origin.now ?? change.now, 1000)]
  const by = { userId: actor.userId, source: 'person' as const, ...(actor.meta ? { meta: actor.meta } : {}) }
  const row = await createWorkItem(tx, items, by, projectId, { title: words(item.title, 300), description: { purpose, acceptance, outOfScope: '' } })
  await addContext(tx, items, { audit: ctx.audit }, by, row.id, { kind: 'document', targetId: documentId }, { knowledgeEnabled: false })
  const next: ChangeRow = { ...change, itemId: row.id, state: change.state === 'open' ? statusOf({ ...change, itemId: row.id }, await readPlaces(tx, id)) : change.state }
  await writeChange(tx, next, await nowOf(tx))
  await said(tx, ctx, actor, next, 'item_made', { places: all })
  return next
}
