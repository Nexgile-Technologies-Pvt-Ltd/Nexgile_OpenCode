/**
 * SOU-3: the rows of `value_change_looks`, `value_changes` and `value_change_places` (migration value_changes). Whoever changes a change or
 * one of its places holds the row of the change.
 */
import type { OrgTx } from '@nexgile/db'
import { VALUE_CHANGE_LIMITS, type ValueChange, type ValueChangeHow, type ValueChangeKind, type ValueChangeMeaning, type ValueChangeState, type ValuePlaceFoundOn, type ValuePlaceMeans, type ValuePlaceReason, type ValuePlaceState, type ValuePlaceStays } from '@nexgile/platform-client'
import { isBetweenAt, type PlaceMark, type ValueFit } from '@nexgile/spec-model/value-places'
import type { ChangeFacts } from '@nexgile/spec-model/what-changed'
import type { SavedLine } from '../word-changes/document.ts'
import { uuidArray } from '../work-items/rules.ts'

/** What changed, as the program read it: enough to look for it again. */
export type Facts = ChangeFacts

export interface Origin {
  documentId: string
  /** The number of the criterion. */
  ref: string | null
  was: string
  now: string | null
}

export interface ChangeRow {
  id: string
  projectId: string
  kind: ValueChangeKind
  was: string
  now: string | null
  changeKey: string
  facts: Facts
  /** The page on which it changed first. */
  documentId: string
  origins: Origin[]
  how: ValueChangeHow
  decidedBy: string | null
  decidedAt: Date
  suggestionId: string | null
  fileId: string | null
  second: number | null
  state: ValueChangeState
  meaning: ValueChangeMeaning
  meaningError: string | null
  tries: number
  agentJobId: string | null
  costUsd: number
  codeLooked: boolean
  more: number
  error: string | null
  itemId: string | null
  putBy: string | null
  putAt: Date | null
  backBy: string | null
  backAt: Date | null
  createdAt: Date
}

export interface PlaceRow {
  id: string
  changeId: string
  projectId: string
  place: number
  foundOn: ValuePlaceFoundOn
  documentId: string | null
  specId: string | null
  objectId: string | null
  pageKind: string | null
  name: string
  /** Of a test case, a work item or a term: which of its texts; of a comment its id; of the code the repository. */
  field: string | null
  ref: string | null
  heading: string | null
  path: string | null
  line: number | null
  sentence: string
  at: number
  written: string
  /** The words beside it, by which it is found again. */
  mark: PlaceMark
  /** What stands there with the new one; '' when the words go. Null: only a person can say it. */
  nowText: string | null
  /** A word beside it may need another ending. */
  isGrammar: boolean
  fit: ValueFit
  means: ValuePlaceMeans
  why: string | null
  judgedBy: 'agent' | 'person' | null
  stays: ValuePlaceStays | null
  state: ValuePlaceState
  /** What a person asked for, until the job did it. */
  wanted: 'change' | 'flag' | null
  reason: ValuePlaceReason | null
  /** For going back. */
  parts: SavedPart | null
  suggestionId: string | null
  flagId: string | null
}
/** A place that was written: the words that stand there now, and the line as it was when some of it had marks of its own. */
export interface SavedPart {
  mark: PlaceMark
  line: SavedLine | null
}
/** A place before it is kept. */
export type FoundPlace = Omit<PlaceRow, 'id' | 'changeId' | 'projectId' | 'place' | 'means' | 'why' | 'judgedBy' | 'state' | 'wanted' | 'reason' | 'parts' | 'suggestionId' | 'flagId'> & {
  /** Of a sentence that an agent is asked about: the one before it in its paragraph. It is not kept. */
  before?: string
}

// ---- the text before a change ----

export interface LookRow {
  documentId: string
  projectId: string
  markdown: string
  changedBy: string | null
  atOnce: boolean
  /** The suggestions that were accepted meanwhile. */
  suggestionIds: string[]
  firstAt: Date
  lastAt: Date
}

export const nowOf = async (tx: OrgTx): Promise<Date> => (await tx.named('specs.value_changes.now')<{ at: Date }>`select clock_timestamp() as at`)[0]!.at

/** Whether somebody can still do something about it: an approved page is not changed, and a comment on it says that it has to be. */
export const isForPeople = (p: Pick<PlaceRow, 'stays'>): boolean => p.stays === null || p.stays === 'approved'
/**
 * A sentence that does not have the old value, but one between it and the new one: an example that somebody chose beside the limit, and that may be on
 * the other side of it now. Until an agent says that it no longer fits, it is nothing that a person hears of.
 */
export const isExample = (p: Pick<PlaceRow, 'fit' | 'sentence' | 'at'>, facts: Facts): boolean => facts.kind === 'value' && p.fit === 'like' && isBetweenAt(p.sentence, p.at, facts.was, facts.now)
/** What an agent is asked about: what nobody can do anything about is only listed. Of a file only what means the same is told, so it is asked about, too. */
export const isAsked = (p: PlaceRow): boolean => p.means === 'waiting' && (isForPeople(p) || p.foundOn === 'file') && p.state === 'open'

/** Whether an agent still has to look for sentences that tell an old rule in other words. */
export const waitsForReading = ({ facts }: Pick<ChangeRow, 'facts'>): boolean => facts.kind === 'rule' && facts.near === 'waits'

/** Whether an agent was asked, or will be, which of its places mean the same. */
const isBeingAsked = (c: Pick<ChangeRow, 'meaning'>): boolean => c.meaning === 'waiting' || c.meaning === 'asked'
/** Whether it goes on with that by itself. */
export const isBeingRead = (c: Pick<ChangeRow, 'facts' | 'meaning'>): boolean => waitsForReading(c) && isBeingAsked(c)

const WRITTEN_ON: ReadonlySet<PlaceRow['foundOn']> = new Set(['page', 'title', 'test', 'item', 'term', 'comment'])
/** Whether a program can write it: the data of a test, a drawing and code are made anew by whoever makes them. */
export const isWritable = (p: Pick<PlaceRow, 'foundOn' | 'nowText' | 'stays'>): boolean => WRITTEN_ON.has(p.foundOn) && p.nowText !== null && p.stays === null

/** A place that a person can still do something about. */
export const isOpen = (p: PlaceRow): boolean => p.state === 'open' && isForPeople(p) && p.means !== 'other'

/** What a change is, by its places: open while one of them waits for a person, or an agent still reads. With an item the lines of code are somebody's work. */
export function statusOf(change: Pick<ChangeRow, 'facts' | 'meaning' | 'itemId'>, places: readonly PlaceRow[]): 'open' | 'changed' | 'flagged' | 'over' {
  if (isBeingRead(change)) return 'open'
  const hasItem = change.itemId !== null
  const isUnread = (p: PlaceRow) => p.means === 'waiting' && !isBeingAsked(change) && isExample(p, change.facts)
  const has = (is: (p: PlaceRow) => boolean) => places.some((p) => is(p) && !isUnread(p))
  if (has((p) => isOpen(p) && isWritable(p))) return 'open'
  if (has((p) => p.state === 'changed' || p.state === 'suggested')) return 'changed'
  if (has((p) => p.state === 'flagged')) return 'flagged'
  if (has((p) => isOpen(p) && !(hasItem && p.foundOn === 'code'))) return 'open'
  return hasItem || has((p) => p.state === 'left') ? 'flagged' : 'over'
}

/** With `lock` a change of the same page that is stored now waits, and is looked at on its own. */
export async function readLook(tx: OrgTx, documentId: string, { lock = true }: { lock?: boolean } = {}): Promise<LookRow | null> {
  const [row] = await tx.named('specs.value_changes.look_read')<LookRow>`
    select document_id as "documentId", project_id as "projectId", markdown, changed_by as "changedBy", at_once as "atOnce", suggestion_ids::text[] as "suggestionIds", first_at as "firstAt", last_at as "lastAt"
    from value_change_looks where org_id = ${tx.orgId} and document_id = ${documentId} ${lock ? tx.fragment`for update` : tx.fragment``}`
  return row ?? null
}

export async function dropLook(tx: OrgTx, documentId: string): Promise<void> {
  await tx.named('specs.value_changes.look_drop')`delete from value_change_looks where org_id = ${tx.orgId} and document_id = ${documentId}`
}

// ---- changes ----

const CHANGE = (tx: OrgTx) => tx.fragment`
  id, project_id as "projectId", kind, was, now, change_key as "changeKey", facts, document_id as "documentId", origins, how, decided_by as "decidedBy", decided_at as "decidedAt",
  suggestion_id as "suggestionId", file_id as "fileId", second, state, meaning, meaning_error as "meaningError", tries, agent_job_id as "agentJobId", cost_usd::float8 as "costUsd",
  code_looked as "codeLooked", more, error, item_id as "itemId", put_by as "putBy", put_at as "putAt", back_by as "backBy", back_at as "backAt", created_at as "createdAt"`

/** False: the same change is open already. */
export async function insertChange(tx: OrgTx, c: ChangeRow): Promise<boolean> {
  const rows = await tx.named('specs.value_changes.insert')<{ id: string }>`
    insert into value_changes (id, org_id, project_id, kind, was, now, change_key, facts, document_id, origins, how, decided_by, decided_at, suggestion_id, file_id, second, state, meaning, more, created_at, updated_at)
    values (${c.id}, ${tx.orgId}, ${c.projectId}, ${c.kind}, ${c.was}, ${c.now}, ${c.changeKey}, (${{ v: c.facts }}::jsonb) -> 'v', ${c.documentId}, (${{ v: c.origins }}::jsonb) -> 'v', ${c.how}, ${c.decidedBy}, ${c.decidedAt},
      ${c.suggestionId}, ${c.fileId}, ${c.second}, ${c.state}, ${c.meaning}, ${c.more}, ${c.createdAt}, ${c.createdAt})
    on conflict (org_id, project_id, md5(change_key)) where state in ('open', 'changing', 'going_back') do nothing returning id`
  return rows.length > 0
}

/** A change by its id; `projectId` absent: of any project (a job). */
export async function readChange(tx: OrgTx, id: string, opts: { projectId?: string; lock?: boolean } = {}): Promise<ChangeRow | null> {
  const [row] = await tx.named('specs.value_changes.read')<ChangeRow>`
    select ${CHANGE(tx)} from value_changes where org_id = ${tx.orgId} and id = ${id} and (${opts.projectId ?? null}::uuid is null or project_id = ${opts.projectId ?? null}::uuid)
    ${opts.lock ? tx.fragment`for update` : tx.fragment``}`
  return row ?? null
}

/** What one agent job is asked about: one change, or the rules that were decided together. Held, the oldest first. */
export async function changesOfJob(tx: OrgTx, agentJobId: string): Promise<ChangeRow[]> {
  return tx.named('specs.value_changes.of_job')<ChangeRow>`select ${CHANGE(tx)} from value_changes where org_id = ${tx.orgId} and agent_job_id = ${agentJobId} order by created_at, id for update`
}

/** The change, and of a rule that a meeting decided anew the others that wait for an agent in the name of the same person. Held, the oldest first. */
export async function changesToAsk(tx: OrgTx, change: ChangeRow, max: number): Promise<ChangeRow[]> {
  const isTogether = waitsForReading(change)
  return tx.named('specs.value_changes.to_ask')<ChangeRow>`
    select ${CHANGE(tx)} from value_changes
    where org_id = ${tx.orgId} and project_id = ${change.projectId} and state = 'open' and meaning = 'waiting'
      and (id = ${change.id} or (${isTogether} and kind = 'rule' and facts ->> 'near' = 'waits' and decided_by = ${change.decidedBy}::uuid))
    order by created_at, id limit ${max} for update`
}

/** Those that something goes on with, and those that ended since `since`; held, the oldest first. */
export async function recentChanges(tx: OrgTx, projectId: string, since: Date): Promise<ChangeRow[]> {
  return tx.named('specs.value_changes.recent')<ChangeRow>`
    select ${CHANGE(tx)} from value_changes where org_id = ${tx.orgId} and project_id = ${projectId} and (state in ('open', 'changing', 'going_back', 'flagged') or updated_at >= ${since}) order by created_at, id for update`
}

/** What a project's pages show: those that wait for a decision, and those that ended in the last days. `waiting`: how many wait, those that are not listed too. */
export async function listChanges(tx: OrgTx, projectId: string, documentId: string | null, since: Date): Promise<Array<ChangeRow & { waiting: number }>> {
  return tx.named('specs.value_changes.list')<ChangeRow & { waiting: number }>`
    select ${CHANGE(tx)}, (count(*) filter (where state in ('open', 'changing', 'going_back')) over ())::int as waiting from value_changes c
    where org_id = ${tx.orgId} and project_id = ${projectId} and (state in ('open', 'changing', 'going_back') or (state in ('changed', 'flagged', 'back') and updated_at >= ${since}))
      and (${documentId}::uuid is null or document_id = ${documentId}::uuid or origins @> jsonb_build_array(jsonb_build_object('documentId', ${documentId}::text)))
    order by state in ('open', 'changing', 'going_back') desc, created_at desc, id desc limit ${VALUE_CHANGE_LIMITS.listed}`
}

/**
 * The values that changed on a page and were shown to people with every place that still had the old one, whatever they decided about them. One that was
 * taken back is not among them: the places have the old value again.
 */
export async function valuesShownOn(tx: OrgTx, projectId: string, documentId: string): Promise<Array<{ was: string; now: string | null }>> {
  return tx.named('specs.value_changes.shown')<{ was: string; now: string | null }>`
    select was, now from value_changes
    where org_id = ${tx.orgId} and project_id = ${projectId} and kind = 'value' and state <> 'back' and (document_id = ${documentId} or origins @> jsonb_build_array(jsonb_build_object('documentId', ${documentId}::text)))
    order by created_at desc, id desc limit ${VALUE_CHANGE_LIMITS.listed}`
}

export async function writeChange(tx: OrgTx, c: ChangeRow, at: Date): Promise<void> {
  await tx.named('specs.value_changes.write')`
    update value_changes set was = ${c.was}, now = ${c.now}, change_key = ${c.changeKey}, facts = (${{ v: c.facts }}::jsonb) -> 'v', document_id = ${c.documentId}, origins = (${{ v: c.origins }}::jsonb) -> 'v',
      state = ${c.state}, meaning = ${c.meaning}, meaning_error = ${c.meaningError}, tries = ${c.tries}, agent_job_id = ${c.agentJobId}, cost_usd = ${c.costUsd}, code_looked = ${c.codeLooked}, more = ${c.more},
      error = ${c.error}, item_id = ${c.itemId}, put_by = ${c.putBy}, put_at = ${c.putAt}, back_by = ${c.backBy}, back_at = ${c.backAt}, updated_at = ${at}
    where org_id = ${tx.orgId} and id = ${c.id}`
}

// ---- places ----

const PLACE = (tx: OrgTx) => tx.fragment`
  id, change_id as "changeId", project_id as "projectId", place, found_on as "foundOn", document_id as "documentId", spec_id as "specId", object_id as "objectId", page_kind as "pageKind", name, field, ref, heading,
  path, line, sentence, at, written, mark, now_text as "nowText", is_grammar as "isGrammar", fit, means, why, judged_by as "judgedBy", stays, state, wanted, reason, parts, suggestion_id as "suggestionId", flag_id as "flagId"`

export async function readPlaces(tx: OrgTx, changeId: string): Promise<PlaceRow[]> {
  return tx.named('specs.value_changes.places')<PlaceRow>`select ${PLACE(tx)} from value_change_places where org_id = ${tx.orgId} and change_id = ${changeId} order by place`
}

/** Of several changes, in one question. */
export async function placesOfChanges(tx: OrgTx, changeIds: readonly string[]): Promise<PlaceRow[]> {
  if (changeIds.length === 0) return []
  return tx.named('specs.value_changes.places_of')<PlaceRow>`select ${PLACE(tx)} from value_change_places where org_id = ${tx.orgId} and change_id = any(${uuidArray([...changeIds])}::uuid[]) order by change_id, place`
}

/** What became since of the suggestions and the comments that were left: somebody took the new words, or said no. */
export async function settledNow(tx: OrgTx, places: readonly PlaceRow[]): Promise<PlaceRow[]> {
  const ids = (of: (p: PlaceRow) => string | null) => uuidArray([...new Set(places.map(of).filter((id): id is string => id !== null))])
  const rows = await tx.named('specs.value_changes.settled')<{ id: string; isTaken: boolean }>`
    select id, status = 'accepted' as "isTaken" from spec_suggestions where org_id = ${tx.orgId} and id = any(${ids((p) => (p.state === 'suggested' ? p.suggestionId : null))}::uuid[]) and status <> 'pending'
    union all select id, settled_by is not null from spec_comment_threads where org_id = ${tx.orgId} and id = any(${ids((p) => (p.state === 'flagged' ? p.flagId : null))}::uuid[]) and status <> 'open'`
  if (rows.length === 0) return [...places]
  const settled = new Map(rows.map((r) => [r.id, r.isTaken]))
  return places.map((p) => {
    const isTaken = p.state === 'suggested' ? settled.get(p.suggestionId!) : p.state === 'flagged' ? settled.get(p.flagId!) : undefined
    return isTaken === undefined ? p : isTaken ? { ...p, state: 'changed' } : { ...p, state: 'left', reason: 'declined' }
  })
}

/** The places of a page that wait with an open comment of an earlier change to the same value. */
export async function openFlags(tx: OrgTx, projectId: string, changeKey: string): Promise<PlaceRow[]> {
  return tx.named('specs.value_changes.open_flags')<PlaceRow>`
    select ${PLACE(tx)} from value_change_places where org_id = ${tx.orgId} and project_id = ${projectId} and state = 'flagged'
      and change_id in (select c.id from value_changes c where c.org_id = ${tx.orgId} and c.project_id = ${projectId} and md5(c.change_key) = md5(${changeKey}))
      and flag_id in (select t.id from spec_comment_threads t where t.org_id = ${tx.orgId} and t.status = 'open')`
}

export async function insertPlaces(tx: OrgTx, rows: readonly PlaceRow[], at: Date): Promise<void> {
  if (rows.length === 0) return
  await tx.named('specs.value_changes.insert_places')`
    insert into value_change_places (id, org_id, project_id, change_id, place, found_on, document_id, spec_id, object_id, page_kind, name, field, ref, heading, path, line, sentence, at, written, mark, now_text, is_grammar, fit, means, why,
      judged_by, stays, state, wanted, reason, parts, suggestion_id, flag_id, created_at, updated_at)
    select p.id, ${tx.orgId}, p."projectId", p."changeId", p.place, p."foundOn", p."documentId", p."specId", p."objectId", p."pageKind", p.name, p.field, p.ref, p.heading, p.path, p.line, p.sentence, p.at, p.written, p.mark, p."nowText",
      p."isGrammar", p.fit, p.means, p.why, p."judgedBy", p.stays, p.state, p.wanted, p.reason, nullif(p.parts, 'null'::jsonb), p."suggestionId", p."flagId", ${at}, ${at}
    from jsonb_to_recordset((${{ v: rows }}::jsonb) -> 'v') as p(id uuid, "projectId" uuid, "changeId" uuid, place int, "foundOn" text, "documentId" uuid, "specId" uuid, "objectId" uuid, "pageKind" text, name text, field text, ref text,
      heading text, path text, line int, sentence text, at int, written text, mark jsonb, "nowText" text, "isGrammar" boolean, fit text, means text, why text, "judgedBy" text, stays text, state text, wanted text, reason text, parts jsonb,
      "suggestionId" uuid, "flagId" uuid)`
}

/** Days that a change is kept after something last happened to it: then nobody goes back. */
const KEPT_DAYS = 90
export async function forgetOldChanges(tx: OrgTx, projectId: string): Promise<void> {
  await tx.named('specs.value_changes.forget')`
    delete from value_changes where org_id = ${tx.orgId} and project_id = ${projectId} and state not in ('changing', 'going_back') and updated_at < clock_timestamp() - make_interval(days => ${KEPT_DAYS})`
}

/** Writes what changed of places: what they mean, what they have to say, and what became of them. */
export async function writePlaces(tx: OrgTx, rows: readonly PlaceRow[], at: Date): Promise<void> {
  if (rows.length === 0) return
  await tx.named('specs.value_changes.write_places')`
    update value_change_places p set means = n.means, why = n.why, judged_by = n."judgedBy", now_text = n."nowText", state = n.state, wanted = n.wanted, reason = n.reason, parts = nullif(n.parts, 'null'::jsonb), suggestion_id = n."suggestionId", flag_id = n."flagId", updated_at = ${at}
    from jsonb_to_recordset((${{ v: rows.map(({ id, means, why, judgedBy, nowText, state, wanted, reason, parts, suggestionId, flagId }) => ({ id, means, why, judgedBy, nowText, state, wanted, reason, parts, suggestionId, flagId })) }}::jsonb) -> 'v')
      as n(id uuid, means text, why text, "judgedBy" text, "nowText" text, state text, wanted text, reason text, parts jsonb, "suggestionId" uuid, "flagId" uuid)
    where p.org_id = ${tx.orgId} and p.id = n.id`
}

export async function dropPlaces(tx: OrgTx, ids: readonly string[]): Promise<void> {
  if (ids.length > 0) await tx.named('specs.value_changes.drop_places')`delete from value_change_places where org_id = ${tx.orgId} and id = any(${uuidArray([...ids])}::uuid[])`
}

export type PlaceCounts = ValueChange['counts']

/** The rows of places that a change begins with. */
export const placeRows = (change: Pick<ChangeRow, 'id' | 'projectId'>, found: readonly FoundPlace[], from = 1): PlaceRow[] =>
  found.map((p, i) => ({ ...p, id: Bun.randomUUIDv7(), changeId: change.id, projectId: change.projectId, place: from + i, means: 'waiting', why: null, judgedBy: null, state: 'open', wanted: null, reason: null, parts: null, suggestionId: null, flagId: null }))
