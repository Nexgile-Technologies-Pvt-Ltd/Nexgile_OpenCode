/**
 * What people do with the company map (CMP-1, docs/cloud/company-map.md): read it, write in it, and decide what counts.
 *
 * The rules of the states are in `@nexgile/agent-ontology/entry`, as for Studio's map of a project: only a person approves, and an approval holds for exactly the content that this person
 * saw. Here they meet the organisation:
 *
 * - Every decision is worked out first (`Outcome`) and written by `settle`, one or fifty of them, in the transaction of the request: the entries, what counts, the decisions, the version and
 *   the audit rows. So none of them is ever there without the others.
 * - Whoever writes holds the map. Of two people who decide at the same moment, the second one finds another `revision` than they read and gets 409 with the entry as it is now.
 * - What makes a text count is `settle` alone, and it takes a `SignedIn` (people.ts).
 * - What somebody may not see is not there: the same answer as for an id that nobody has.
 */
import type { OrgTx } from '@nexgile/db'
import {
  ANSWERED_BY_A_LOOK, approve, contentText, contentTextOrNull, dropDraft, freeId, idFrom, keepsAlone, markOutdated, newEntry, riskOf, sharedIds, aloneBecause, takeProposal, turnDown, type Actor, type EntryContent, type MapEntry,
} from '@nexgile/agent-ontology/entry'
import { withIds } from '@nexgile/agent-ontology/edit'
import { idProblem, OwnerSchema } from '@nexgile/agent-spec/schema'
import {
  BIDI_CONTROLS_MESSAGE, COMPANY_MAP_LIMITS as L, noBidiControls, STUDIO_MAP_LIMITS, type CompanyMapConflict, type CompanyMapCreate, type CompanyMapDecide, type CompanyMapDecided, type CompanyMapDecidedMany, type CompanyMapDecideMany, type CompanyMapDecisionKind, type CompanyMapEntry,
  type CompanyMapGraphSave, type CompanyMapGraphSaved, type CompanyMapHistory, type CompanyMapKey, type CompanyMapKind, type CompanyMapList, type CompanyMapQuery, type CompanyMapRefusal, type CompanyMapSettings, type CompanyMapSettingsChange, type CompanyMapState, type CompanyMapVersionMark,
} from '@nexgile/platform-client'
import type { z } from 'zod'
import type { AuditAction, AuditDetailsOf } from '../audit/catalogue.ts'
import type { AuditActorType, AuditSink } from '../audit/sink.ts'
import { AuthzRefusal } from '../authz/authorize.ts'
import { ApiError } from '../http/errors.ts'
import { writtenAs } from '../studio/ontology/catch-up.ts'
import { digestOf } from '../studio/ontology/store.ts'
import { earliestToday } from '../studio/ontology/view.ts'
import { EVERYTHING, mayApprove, mayWrite, openSources, seesDrafts, type OpenSources, type Viewer } from './access.ts'
import { seenRows } from './counting.ts'
import { endsOf } from './ends.ts'
import { asksOfThings, asNodes, isGroup, keyOfName, leansOn, nameOf, namesIn, objectsFor, ownNeeds, partsBehind, type Node } from './needs.ts'
import { wordsHidden } from './papers/hide.ts'
import { withoutClosedParts } from './parts.ts'
import { countPeople, isAlone, isYours, memberNamed, type SignedIn } from './people.ts'
import {
  approvalsOf, approvedBy, approvedSince, asEntry, beginWrite, countEntries, countFrom, endWrite, fromEntry, headThatCounts, idsOf, insertDecisions, isContent, itemJson, keyOfRow, listEntries, lockMap, markOf, namersOf, readEntries, readEntry, readHead, readText, readTexts,
  seenVersion, setArea, setSettings, touch, writeEntries, type CompanyEntry, type ListFilter, type ListPlace, type MapRow, type NewRow, type Write,
} from './store.ts'
import { blocksOf, entryFor, historyOf, neededHere, notThere, ownerPersonOf, problemsOf, rejectMeans, type Looking } from './view.ts'
import { warnedAmong, warnedOf } from './warnings.ts'

export interface MapEnv {
  audit: AuditSink
  now: () => number
}

/** Who does something, for the audit log: a person, or a token that works for one. */
export interface Doer {
  audit: { type: AuditActorType; id: string | null }
  meta: { requestId: string | null; ip: string | null; userAgent: string | null }
}

/** A person who writes or decides. */
export interface Decider extends Doer {
  person: SignedIn
  viewer: Viewer & { userId: string }
}

type Decide = z.output<typeof CompanyMapDecide>
type DecideMany = z.output<typeof CompanyMapDecideMany>

export const record = <A extends AuditAction>(env: MapEnv, tx: OrgTx, { audit, meta }: Doer, action: A, details: AuditDetailsOf<A>): Promise<void> =>
  env.audit.record({ orgId: tx.orgId, actor: audit, action, target: { type: 'organization', id: tx.orgId }, outcome: 'success', ...meta, details }, tx)

export const mapIsFull = (): ApiError => new ApiError('limit_reached', `The company map can have at most ${L.entries} entries. Take out some that nobody needs.`, { details: { limit: 'company_map_entries', max: L.entries } })

const SENTENCES: Partial<Record<CompanyMapRefusal, string>> = {
  changed: 'This entry says something else now.',
  taken: 'There is an entry with this id.',
  some: 'Some of these entries cannot be decided together, so none of them was.',
  not_complete: 'Something is missing in this entry.',
  you_wrote: 'You wrote this entry, or a part of it. Somebody else has to approve it.',
  more: 'There is more in this entry than you may see. Somebody who may ask all of its sources has to look at it.',
  taken_out: 'This entry was taken out.',
  not_leaving: 'Nobody wants this entry out of the map any more.',
  no_such_owner: 'Nobody in this organisation is called that.',
}
export class MapRefused extends ApiError {
  constructor(readonly reason: CompanyMapRefusal, details: CompanyMapConflict) {
    super('conflict', SENTENCES[reason] ?? 'This cannot be decided like this.', { details })
  }
}
const invalid = (path: string, message: string): ApiError => new ApiError('validation_failed', undefined, { details: [{ path: `body.${path}`, message }] })

// ── reading ──────────────────────────────────────────────────────────────────

const OPEN: readonly CompanyMapState[] = ['draft', 'tested', 'outdated']
const statesOf = (state: z.output<typeof CompanyMapQuery>['state']): readonly CompanyMapState[] => (state === 'open' ? OPEN : state === 'all' ? [...OPEN, 'approved'] : [state])

const cursorOf = ({ rank, title, kind, id }: ListPlace): string => Buffer.from(JSON.stringify([rank, title, kind, id])).toString('base64url')
function placeOf(cursor: string | undefined): ListPlace | null {
  if (cursor === undefined) return null
  try {
    const [rank, title, kind, id] = JSON.parse(Buffer.from(cursor, 'base64url').toString()) as [unknown, unknown, unknown, unknown]
    if (typeof rank === 'number' && Number.isInteger(rank) && rank >= 0 && rank <= 32_767 && [title, kind, id].every((part) => typeof part === 'string' && part.isWellFormed() && !part.includes('\0'))) return { rank, title: title as string, kind: kind as CompanyMapKind, id: id as string }
  } catch {
    // said below
  }
  throw new ApiError('validation_failed', undefined, { details: [{ path: 'query.after', message: 'is no place in this list' }] })
}

export async function lookingFor(env: MapEnv, tx: OrgTx, viewer: Viewer): Promise<Looking> {
  return { viewer, open: await openSources(tx, viewer), people: await countPeople(tx), head: await readHead(tx), now: env.now() }
}

export async function mapList(env: MapEnv, tx: OrgTx, viewer: Viewer, query: z.output<typeof CompanyMapQuery>): Promise<CompanyMapList> {
  const place = placeOf(query.after)
  const { open, people, head } = await lookingFor(env, tx, viewer)
  const filter: ListFilter = { states: statesOf(query.state), waiting: query.state === 'open' && seesDrafts(viewer), kind: query.kind ?? null, risk: query.risk ?? null, owner: query.owner ?? null, source: query.source ?? null, area: query.area ?? null, draft: query.draft === undefined ? null : { id: query.draft, group: query.group ?? null }, search: query.search }
  const { page: rows, facets: { total, states, leaving, proposed, ...facets } } = await listEntries(tx, viewer, open, filter, place, query.limit + 1)
  const page = rows.slice(0, query.limit)
  const last = rows.length > query.limit ? page.at(-1) : undefined
  const digests = await digestsOfParts(tx, viewer, open, page)
  const ends = await endsOf(tx, viewer, open, page)
  const items = page.map((row) => ({ ...itemJson({ ...row, digest: (row.kind === 'thing' ? digests.get(row.id) : undefined) ?? row.digest }, open, { isCut: row.kind === 'thing' && digests.has(row.id), isYours: (writers) => isYours(writers, viewer, people) }), ...ends.get(nameOf(row)) }))
  // what only the whole map says against one keeps it from being chosen with the others here too, as its own page says (view.ts)
  const free = items.filter(({ keeps }, at) => keeps === null && page[at]!.waits !== null)
  const against = await warnedAmong(tx, open, free.length === 0 ? [] : (await readEntries(tx, free, open)).flatMap(({ entry, removed }) => (entry.state === 'approved' || removed ? [] : [entry])), null)
  return {
    version: await seenVersion(tx, open, head), entries: items.map((item) => (against.has(nameOf(item)) ? { ...item, keeps: 'against' as const } : item)), next: last ? cursorOf(last) : null, total, states, leaving, proposed, facets,
    settings: { peopleForFinal: isAlone(people) ? 1 : head.peopleForFinal, approvers: people.approvers, alone: isAlone(people), otherTools: head.otherTools },
    may: { write: viewer.isPerson && mayWrite(viewer), approve: viewer.isPerson && mayApprove(viewer) },
    approvedByYou: seesDrafts(viewer) && viewer.userId !== null ? await approvedBy(tx, open, viewer.userId, L.page) : { total: 0, keys: [] },
  }
}

export async function mapEntry(env: MapEnv, tx: OrgTx, viewer: Viewer, key: CompanyMapKey): Promise<CompanyMapEntry> {
  const entry = await entryFor(tx, await lookingFor(env, tx, viewer), key)
  if (!entry) throw notThere()
  return entry
}

/** The decisions about an entry, the last one first: those before the one that is named. */
export async function mapHistory(tx: OrgTx, viewer: Viewer, key: CompanyMapKey, before: string | undefined): Promise<CompanyMapHistory> {
  const open = await openSources(tx, viewer)
  const { written: [row], texts: [text] } = await seenRows(tx, viewer, open, [key])
  const content = row?.entry.content ?? text?.content
  if (!content) throw notThere()
  const [cut] = await withoutClosedParts(tx, open, row ? 'entries' : 'texts', [{ kind: key.kind, content, inUse: row?.entry.inUse }])
  return historyOf(tx, open, key, cut!.more, { before, counts: !row })
}

/**
 * The things of a page of which this person sees only a part, with the digest of that part, as the page of the entry says it. The digest of the whole would be another one than there, and so tell that
 * there is more.
 */
async function digestsOfParts(tx: OrgTx, viewer: Viewer, open: OpenSources, rows: readonly CompanyMapKey[]): Promise<ReadonlyMap<string, string>> {
  const digests = new Map<string, string>()
  const things = rows.filter(({ kind }) => kind === 'thing').map(({ kind, id }) => ({ kind, id }))
  if (open.all || things.length === 0) return digests
  const { written, texts } = await seenRows(tx, viewer, open, things)
  for (const [table, contents] of [['entries', written.map(({ entry }) => entry)], ['texts', texts]] as const) {
    const cut = await withoutClosedParts(tx, open, table, contents)
    for (const { content, more } of cut) if (more) digests.set(content.id, (await digestOf(asEntry({ kind: 'thing', content } as CompanyEntry)))!)
  }
  return digests
}

export async function setMap(env: MapEnv, tx: OrgTx, act: Decider, change: CompanyMapSettingsChange): Promise<CompanyMapSettings> {
  const { peopleForFinal, otherTools } = await lockMap(tx)
  const to = { peopleForFinal: change.peopleForFinal ?? peopleForFinal, otherTools: change.otherTools ?? otherTools }
  if (to.peopleForFinal === peopleForFinal && to.otherTools === otherTools) return to
  await setSettings(tx, to)
  await record(env, tx, act, 'company_map.settings_changed', {
    ...(to.peopleForFinal !== peopleForFinal && { peopleForFinal: { from: peopleForFinal, to: to.peopleForFinal } }), ...(to.otherTools !== otherTools && { otherTools: { from: otherTools, to: to.otherTools } }),
  })
  return to
}

// ── deciding ─────────────────────────────────────────────────────────────────

/** What one decision does. Nothing of it is written yet. */
export interface Outcome {
  key: CompanyMapKey
  /** When it is another one than that of the others it is written with. */
  decision?: CompanyMapDecisionKind
  /** The entry after it. Left out: what is written stays as it is. */
  row?: NewRow
  /** What counts after it, when that changes: this text, or nothing any more (null). */
  text?: NonNullable<Parameters<typeof countFrom>[2][number]['text']> | null
  before: Pick<MapRow, 'digest' | 'revision' | 'needs'> | null
  digestAfter: string | null
  note: string
  area: string | null
  audit: (version: number | null) => Promise<void>
}

/** The map, held for a write, and somebody who decides about it. */
export interface Situation extends Looking {
  env: MapEnv
  tx: OrgTx
  act: Decider
  at: Date
  write: Write
}

export async function begin(env: MapEnv, tx: OrgTx, act: Decider): Promise<Situation> {
  const head = await lockMap(tx)
  const write = beginWrite(head, env.now())
  return { ...(await lookingFor(env, tx, act.viewer)), head, env, tx, act, at: write.at, write }
}

export const me = ({ act }: Pick<Situation, 'act'>) => ({ kind: 'person' as const, id: `person:${act.person.userId}` as const, roles: [] as string[] })

/** Writes what was decided, all of it or nothing: entries, what counts, decisions, one version when something counts that did not before, and the audit rows. */
export async function settle(person: SignedIn, now: Situation, decision: CompanyMapDecisionKind, outcomes: readonly Outcome[], note: string): Promise<number | null> {
  if (person !== now.act.person) throw new Error('somebody else decides than the one who was asked')
  return put(now, person.userId, decision, outcomes, note)
}

/** Only `settle` and `outdate` write a decision, and what `outdate` writes is never in force. */
async function put({ tx, write }: Pick<Situation, 'tx' | 'write'>, personId: string | null, decision: CompanyMapDecisionKind, outcomes: readonly Outcome[], note: string): Promise<number | null> {
  await writeEntries(tx, write, outcomes.flatMap(({ row }) => (row ? [row] : [])))
  await touch(tx, write, outcomes.filter(({ row }) => !row).map(({ key }) => key))
  await countFrom(tx, write, outcomes.flatMap(({ key, area, text }) => (text === undefined ? [] : [{ key, area, text }])))
  const version = write.isVersion ? write.version : null
  await insertDecisions(
    tx, write, outcomes.map(({ key, before, digestAfter, note: said, decision: own }) => ({ key, decision: own ?? decision, digest: before?.digest ?? digestAfter, digestAfter, revision: before?.revision ?? 1, personId, note: said })), version,
    new Map(outcomes.map(({ key, before }) => [nameOf(key), before?.needs ?? []])),
  )
  await endWrite(tx, write, { by: personId, decision, entries: outcomes.length, note })
  for (const { audit } of outcomes) await audit(version)
  return version
}

/** The refusal of a decision about one entry, with the entry as this person sees it now. */
async function refused(now: Situation, key: CompanyMapKey, details: CompanyMapConflict): Promise<MapRefused> {
  const entry = await entryFor(now.tx, now, key)
  return new MapRefused(details.reason, { ...details, ...(entry && { entry }) })
}
/** Thrown while a decision is worked out. `decide` and `decideMany` say it in their own way. */
class Refusal extends Error {
  constructor(readonly details: CompanyMapConflict) {
    super(details.reason)
  }
}
const refuse = (reason: CompanyMapRefusal, more: Omit<CompanyMapConflict, 'reason'> = {}): never => {
  throw new Refusal({ reason, ...more })
}

/** The entry that somebody decides about, as they read it. Anything else is a refusal, and one that they do not see is one that is not there. */
async function seenRow(now: Situation, key: CompanyMapKey, revision: number): Promise<MapRow> {
  const { tx, open } = now
  const row = await readEntry(tx, key, open)
  // they see the text that counts, and there is a draft that is not for them
  if (!row) return (await readText(tx, key, open)) ? refuse('more') : Promise.reject(notThere())
  const [cut] = await withoutClosedParts(tx, open, 'entries', [row.entry])
  if (cut!.more) refuse('more')
  if (row.revision !== revision) refuse('changed')
  return row
}

/**
 * Nobody writes about a source that they may not ask, or names an entry that they do not see. Both are answered as what nobody has. `before`: what the entry said already. `beside`: entries
 * that are written together with it.
 */
export async function onlyOpen({ tx, open }: Pick<Looking, 'open'> & { tx: OrgTx }, kind: CompanyMapKind, content: EntryContent, before?: EntryContent, beside: readonly CompanyEntry[] = []): Promise<void> {
  const known = asNodes([...(await readEntries(tx, namesIn(kind, content), open)).map(({ entry }) => entry), ...beside])
  const had = new Set(before ? ownNeeds(kind, before, known).flatMap((condition) => condition.split('|')) : [])
  if (!open.all) for (const source of ownNeeds(kind, content, known).flatMap((condition) => condition.split('|'))) if (!open.keys.has(source) && !had.has(source)) throw invalid('content', `There is no source "${source}" that you can ask.`)
  const named = new Set(before ? namesIn(kind, before).map(nameOf) : [])
  // a thing is there for whoever may ask one of its sources, and its fields are not
  const parts = asNodes([...beside, ...(await readEntries(tx, kind === 'example' || (kind === 'number' && !open.all) ? partsBehind(kind, content, known).map(keyOfName) : [], open)).map(({ entry }) => entry)])
  const all = new Map([...known, ...parts])
  for (const key of namesIn(kind, content, kind === 'example' ? all : known)) if (!known.has(nameOf(key)) && !named.has(nameOf(key))) throw invalid('content', `The map has no ${WORDS[key.kind]} "${key.id}".`)
  const ask = open.all ? undefined : closedAsk(kind, content, known, parts)
  if (ask) throw invalid('content', ask.field === null ? `How many there are of the thing "${ask.id}" is in a source that you cannot ask.` : `The thing "${ask.id}" has no field "${ask.field}" that you can ask.`)
}
/** What a number or a query asks of a thing that lies in a table which is not among `tables`, those that somebody may ask. */
export function closedAsk(kind: CompanyMapKind, content: EntryContent, known: ReadonlyMap<string, Node>, tables: ReadonlyMap<string, Node>): ReturnType<typeof asksOfThings>[number] | undefined {
  const all = new Map([...known, ...tables])
  return asksOfThings(kind, content, all).find((ask) => !objectsFor(ask, all).every((id) => tables.has(`object/${id}`)))
}
const WORDS: Readonly<Record<CompanyMapKind, string>> = { object: 'object', link: 'link', number: 'number', example: 'example', read: 'read', rule: 'rule', action: 'action', thing: 'thing', word: 'word', match: 'match' }

/** The content that a person sent, without what only a program writes. */
function contentFrom(sent: Record<string, unknown>, id: string): EntryContent {
  const { id: _id, state: _state, approved: _approved, version: _version, source, ...fields } = sent
  const content = { id, ...fields, title: typeof fields.title === 'string' ? fields.title.trim() : '', ...(source !== undefined && source !== null && { source }) } as EntryContent
  if (content.title === '') throw invalid('content.title', 'Give the entry a name.')
  // whoever approves reads what is there, and not what such a sign turns it into
  if (!noBidiControls(JSON.stringify(content))) throw invalid('content', BIDI_CONTROLS_MESSAGE)
  if (!isContent(content)) throw invalid('content', 'This holds a value that no entry can have, such as a number with a point. Write it as a text.')
  return content
}

/** Who is responsible, as an entry has it: a person by their id, whatever address somebody typed, or a role. */
export async function ownerFrom(tx: OrgTx, owner: string): Promise<string> {
  if (!owner.startsWith('person:')) return owner.startsWith('role:') && OwnerSchema.safeParse(owner).success ? owner : refuse('no_such_owner')
  const person = await memberNamed(tx, owner)
  return person ? `person:${person.id}` : refuse('no_such_owner')
}

/** The content with its owner as an entry has it, for one that somebody typed into the text. */
async function withOwner(tx: OrgTx, content: EntryContent, before?: string): Promise<EntryContent> {
  if (typeof content.owner !== 'string' || content.owner === before) return content
  try {
    return { ...content, owner: await ownerFrom(tx, content.owner) }
  } catch (error) {
    throw error instanceof Refusal ? invalid('content.owner', SENTENCES.no_such_owner!) : error
  }
}

const mine = (row: Pick<MapRow, 'writers'>, userId: string): boolean => row.writers?.length === 1 && row.writers[0] === userId
export const wrote = (row: Pick<MapRow, 'writers'> | null, ...ids: ReadonlyArray<string | null | undefined>): string[] => [...new Set([...(row?.writers ?? []), ...ids.filter((id) => typeof id === 'string')])]
export const bare = ({ revision: _revision, digest: _digest, countsFrom: _countsFrom, needs: _needs, sources: _sources, proposed: _proposed, updatedAt: _updatedAt, ...row }: MapRow): NewRow => row

/** A changed content. Is it what was approved before the change again, that one counts on as if nothing had been. */
function rewritten(now: Situation, row: MapRow, entry: MapEntry, ...writers: ReadonlyArray<string | null | undefined>): NewRow {
  const { writers: _writers, ...rest } = bare(row)
  return { ...rest, entry: fromEntry(entry), restart: true, ...(entry.state !== 'approved' && { writers: wrote(row, now.act.person.userId, ...writers) }) }
}

const auditOf = (now: Situation, key: CompanyMapKey, action: 'company_map.entry_written' | 'company_map.entry_changed' | 'company_map.entry_given' | 'company_map.proposal_turned_down' | 'company_map.entry_stopped' | 'company_map.entry_taken_out' | 'company_map.entry_brought_back' | 'company_map.entry_wanted_out' | 'company_map.entry_kept' | 'company_map.entry_again', digest: string | null, digestAfter: string | null) =>
  (version: number | null) => record(now.env, now.tx, now.act, action, { entry: nameOf(key), digest, digestAfter, version })

export const needs = (now: Situation, right: 'company_map.write' | 'company_map.approve'): void => {
  if (right === 'company_map.write' ? !mayWrite(now.viewer) : !mayApprove(now.viewer)) throw new AuthzRefusal(right, 'role')
}

/** What an approval of this person does. It is not complete while somebody else has to approve the entry too: then what counts stays as it is. */
async function approval(now: Situation, row: MapRow, body: { seen: string; note: string }, together: number): Promise<Outcome> {
  needs(now, 'company_map.approve')
  const { tx, act, at, viewer } = now
  const { entry } = row
  const key = { kind: entry.kind, id: entry.content.id }
  if (row.removed) refuse('taken_out')
  if (body.seen !== row.digest) refuse('changed')
  const given = await approvalsOf(tx, key, row.digest, row.countsFrom)
  const problems = await problemsOf(tx, now.open, entry)
  const [block] = blocksOf(row, now, { problems, ownerPerson: await ownerPersonOf(tx, entry.content), given, more: false })
  if (block) refuse(block, block === 'not_complete' ? { problems } : {})
  const needed = neededHere(entry, now)
  const people = given.length + 1
  const audit = (version: number | null) => record(now.env, tx, act, 'company_map.entry_approved', { entry: nameOf(key), digest: row.digest, version, people, needed, together })
  const outcome = { key, before: row, digestAfter: null, note: body.note, area: row.area, audit }
  if (people < needed) return outcome
  // whoever is responsible is somebody in the map of a company, and whoever approves has the right to: the rules ask for both in one person, so this one decides for the owner
  const approved = await approve(asEntry(entry), { by: { ...me(now), roles: [entry.content.owner!] }, at: at.toISOString(), today: earliestToday(now.now), seen: body.seen, ...(body.note !== '' && { note: body.note }) })
  if (!approved.ok) throw new Error(`${nameOf(key)}: ${approved.code}`)
  const approvers = [...given.map(({ personId }) => personId), viewer.userId!]
  const { writers, ...rest } = bare(row)
  return {
    ...outcome, row: { ...rest, entry: fromEntry(approved.entry), approvers },
    text: { entry: fromEntry(approved.entry), state: 'approved', revision: row.revision + 1, approved: approved.entry.approved!, approvers, ...(writers && { writers }), ...(row.documents && { documents: row.documents }), ...(approved.entry.checks && { checks: approved.entry.checks }) },
  }
}

/** The entry is out, and nothing of it counts. Its id stays taken. */
async function takenOut(now: Situation, row: MapRow, note: string, action: 'company_map.entry_taken_out' | null): Promise<Outcome> {
  const key = { kind: row.entry.kind, id: row.entry.content.id }
  const counted = await readText(now.tx, key)
  const { writers: _writers, ...rest } = bare(row)
  return {
    key, before: row, digestAfter: null, note, area: row.area, row: { ...rest, writers: wrote(row, ...(counted?.writers ?? [])), removed: { at: now.at.toISOString(), by: me(now) }, restart: true }, ...(counted && { text: null }),
    audit: action ? auditOf(now, key, action, row.digest, null) : (version) => record(now.env, now.tx, now.act, 'company_map.entry_rejected', { entry: nameOf(key), digest: row.digest, version, back: false }),
  }
}

async function rejected(now: Situation, row: MapRow, { means, note }: { means: 'back' | 'out'; note: string }): Promise<Outcome> {
  if (row.removed) refuse('taken_out')
  if (row.entry.state === 'approved') refuse('nothing_to_reject')
  // what the page said that it does, so that nobody takes an entry out who only wanted to turn a change down
  if (means !== rejectMeans(row)) refuse('changed')
  // whoever wrote a draft alone may take it back
  if (!mine(row, now.act.person.userId) || row.entry.state === 'outdated') needs(now, 'company_map.approve')
  if (means === 'out') return takenOut(now, row, note, null)
  const back = dropDraft(asEntry(row.entry), me(now), now.at.toISOString())
  if (!back.ok) throw new Error(back.code)
  const key = { kind: row.entry.kind, id: row.entry.content.id }
  const { writers: _writers, ...rest } = bare(row)
  return {
    key, before: row, digestAfter: await digestOf(back.entry), note, area: row.area, row: { ...rest, entry: fromEntry(back.entry), restart: true },
    audit: (version) => record(now.env, now.tx, now.act, 'company_map.entry_rejected', { entry: nameOf(key), digest: row.digest, version, back: true }),
  }
}

async function given(now: Situation, row: MapRow, owner: string, note: string): Promise<Outcome> {
  needs(now, 'company_map.write')
  if (row.removed) refuse('taken_out')
  if (owner === row.entry.content.owner) refuse('same_owner')
  const key = { kind: row.entry.kind, id: row.entry.content.id }
  const entry = writtenAs(asEntry(row.entry), { ...row.entry.content, owner }, me(now), now.at.toISOString())
  const digestAfter = await digestOf(entry)
  return { key, before: row, digestAfter, note, area: row.area, row: rewritten(now, row, entry), audit: auditOf(now, key, 'company_map.entry_given', row.digest, digestAfter) }
}

/** Whether taking it out is a decision about what counts. What nobody approved counts for nobody, and whoever writes could have written something else over it. */
export const isApproved = ({ entry }: Pick<MapRow, 'entry'>): boolean => entry.inUse !== undefined || entry.approved !== undefined

/** Who takes it out, by itself or with others. */
function mayGo(now: Situation, row: MapRow): void {
  if (row.removed) refuse('taken_out')
  needs(now, isApproved(row) ? 'company_map.approve' : 'company_map.write')
}

/** Somebody wants it out who does not decide about what counts. It waits for somebody who does, and counts as before. */
function wantedOut(now: Situation, row: MapRow, note: string): Outcome {
  const key = { kind: row.entry.kind, id: row.entry.content.id }
  return {
    key, decision: 'want_out', before: row, digestAfter: row.digest, note, area: row.area, row: { ...bare(row), leaving: { by: now.act.person.userId, at: now.at.toISOString(), note } },
    audit: auditOf(now, key, 'company_map.entry_wanted_out', row.digest, row.digest),
  }
}

function kept(now: Situation, row: MapRow, note: string): Outcome {
  // whoever decides about what counts decides about this too, also when they do not write
  if (!mayApprove(now.viewer)) needs(now, 'company_map.write')
  if (!row.leaving) refuse('not_leaving')
  const key = { kind: row.entry.kind, id: row.entry.content.id }
  const { leaving: _leaving, ...rest } = bare(row)
  return { key, before: row, digestAfter: row.digest, note, area: row.area, row: rest, audit: auditOf(now, key, 'company_map.entry_kept', row.digest, row.digest) }
}

/** Nobody gets an answer out of it from now on, and it waits for a decision. */
async function stopped(now: Situation, row: MapRow, note: string): Promise<Outcome> {
  needs(now, 'company_map.approve')
  const { entry } = row
  const key = { kind: entry.kind, id: entry.content.id }
  const counted = await readText(now.tx, key)
  if (row.removed || counted?.state !== 'approved') return refuse('nothing_to_stop')
  return outdated(now, row, counted, { by: me(now), reason: note }, auditOf(now, key, 'company_map.entry_stopped', row.digest, row.digest))
}

/** `by` is a person with the right to approve, or a program that found that a source changed: a program can stop an entry, and never approve one. */
export async function outdatedBy(row: MapRow, by: MapEntry['writtenBy'], at: string, reason: string): Promise<MapEntry | null> {
  const owners = [row.entry.content.owner, row.entry.inUse?.content.owner].filter((owner) => typeof owner === 'string')
  const stop = markOutdated(asEntry(row.entry), { by: by.kind === 'person' ? { ...by, roles: owners } : by, at, reason })
  return stop.ok ? { ...stop.entry, outdated: { ...stop.entry.outdated!, by } } : null
}

async function outdated(now: Pick<Situation, 'at'>, row: MapRow, counted: NonNullable<Awaited<ReturnType<typeof readText>>>, { by, reason }: { by: MapEntry['writtenBy']; reason: string }, audit: Outcome['audit']): Promise<Outcome> {
  const key = { kind: row.entry.kind, id: row.entry.content.id }
  const entry = await outdatedBy(row, by, now.at.toISOString(), reason)
  if (!entry) throw new Error(`${nameOf(key)} cannot be stopped`)
  return { key, before: row, digestAfter: row.digest, note: reason.slice(0, L.note), area: row.area, row: { ...bare(row), entry: fromEntry(entry), restart: true, writers: wrote(row, ...counted.writers) }, text: outdatedText(counted, entry.outdated!, row.revision + 1), audit }
}

/** An entry whose source is not as it says any more. `digest`: what counted when somebody looked, so one that was approved anew in the meantime goes on. */
export interface IsOutdated {
  key: CompanyMapKey
  digest: string
  /** What changed, in a sentence for people. */
  reason: string
}
/**
 * Stops entries because a program found that they are not right any more (the daily look at the sources, CMP-8). It is the only thing that a program changes about what counts: an entry
 * that it stops gives no answer until a person approves it again. All of them make one version. Returns those that it stopped.
 */
export async function outdate(env: MapEnv, tx: OrgTx, act: Doer, { from, entries }: { from: string; entries: readonly IsOutdated[] }): Promise<{ version: number | null; stopped: CompanyMapKey[] }> {
  const head = await lockMap(tx)
  const write = beginWrite(head, env.now())
  const now = { tx, at: write.at, write }
  const rows = new Map((await readEntries(tx, entries.map(({ key }) => key))).map((row) => [nameOf({ kind: row.entry.kind, id: row.entry.content.id }), row]))
  const texts = new Map((await readTexts(tx, EVERYTHING, { keys: entries.map(({ key }) => key) })).map((text) => [nameOf({ kind: text.kind, id: text.content.id }), text]))
  const outcomes: Outcome[] = []
  for (const { key, digest, reason } of entries) {
    const row = rows.get(nameOf(key))
    const counted = texts.get(nameOf(key))
    if (!row || counted?.state !== 'approved' || counted.digest !== digest || outcomes.some((one) => one.key.kind === key.kind && one.key.id === key.id)) continue
    outcomes.push(await outdated(now, row, counted, { by: { kind: 'program', name: from }, reason }, (version) => record(env, tx, act, 'company_map.entry_outdated', { entry: nameOf(key), digest, version, from })))
  }
  return { version: outcomes.length > 0 ? await put(now, null, 'outdated', outcomes, '') : null, stopped: outcomes.map(({ key }) => key) }
}

/** What counted, from now on as outdated: whoever looks for it is told, and no answer is made out of it. */
export const outdatedText = (counted: NonNullable<Awaited<ReturnType<typeof readText>>>, why: NonNullable<MapEntry['outdated']>, revision: number): NonNullable<Outcome['text']> => ({
  entry: { kind: counted.kind, content: counted.content, state: 'outdated' } as CompanyEntry, state: 'outdated', revision, approved: counted.approved, writers: counted.writers, approvers: counted.approvers,
  ...(counted.documents && { documents: counted.documents }), ...(counted.checks && { checks: counted.checks }), outdated: why,
})

/** An entry that a program stopped because its source changed, or one in use whose table has another name now. */
export interface CountsAgain {
  key: CompanyMapKey
  /** Of the text that counted until then. */
  digest: string
  /** Puts the new names of tables and columns into a text. The same text: the source is as it was, or the entry is right as it is. */
  rename: (content: EntryContent) => EntryContent
  /** What the source did, in a sentence for people. */
  note: string
}
/**
 * Entries count again after a change of their source (CMP-8). One that says what it said before has the approval that it had. One with a new name of a table or a column has that of the person who
 * confirmed the name, and where several people have to approve it, it waits for them (`waiting`). All of them or none, and one version for all.
 */
export async function countAgain(env: MapEnv, tx: OrgTx, act: Decider, entries: readonly CountsAgain[]): Promise<{ version: CompanyMapVersionMark | null; counting: Array<CompanyMapKey & { digest: string }>; waiting: CompanyMapKey[] }> {
  const now = await begin(env, tx, act)
  needs(now, 'company_map.approve')
  const outcomes: Outcome[] = []
  const waiting: CompanyMapKey[] = []
  const reasons: Array<CompanyMapKey & { reason: CompanyMapRefusal }> = []
  for (const entry of entries) {
    try {
      const outcome = await again(now, entry)
      if (outcome) outcomes.push(outcome)
      if (!outcome?.text) waiting.push(entry.key)
    } catch (error) {
      if (!(error instanceof Refusal)) throw error
      reasons.push({ ...entry.key, reason: error.details.reason })
    }
  }
  if (reasons.length > 0) throw new MapRefused('some', { reason: 'some', entries: reasons.slice(0, L.together) })
  const version = outcomes.length > 0 ? await settle(act.person, now, 'again', outcomes, '') : null
  return { version: madeBy(now, version), counting: outcomes.flatMap(({ key, text, digestAfter }) => (text ? [{ ...key, digest: digestAfter! }] : [])), waiting }
}

/** Null: it has the new names already, in the draft that waits for other people. */
async function again(now: Situation, { key, digest, rename, note }: CountsAgain): Promise<Outcome | null> {
  const { tx, act, at } = now
  const row = await readEntry(tx, key, now.open)
  const counted = await readText(tx, key)
  if (!row || row.removed || counted?.digest !== digest) return refuse('changed')
  const [cut, cutDraft] = await withoutClosedParts(tx, now.open, 'entries', [counted.content, row.entry.content].map((content) => ({ kind: key.kind, content })))
  if (cut!.more || cutDraft!.more) refuse('more')
  const content = rename(counted.content)
  const isSame = contentText(content) === contentText(counted.content)
  const { outdated: _outdated, ...entry } = row.entry
  const after = { ...entry, content } as CompanyEntry
  const digestAfter = await digestOf(asEntry(after))
  const outcome = { key, before: { ...row, digest }, digestAfter, note: note.slice(0, L.note), area: row.area, audit: auditOf(now, key, 'company_map.entry_again', digest, digestAfter) }
  let [approved, approvers] = [counted.approved, counted.approvers]
  if (!isSame) {
    const problems = await problemsOf(tx, now.open, after)
    if (problems.length > 0) refuse('not_complete', { problems })
    // somebody else has to approve it too: the new name stands in it, and it waits on its page
    if (neededHere(after, now) > 1) return contentText(row.entry.content) === contentText(content) ? null : { ...outcome, row: { ...bare(row), entry: { ...row.entry, content }, restart: true } }
    const done = await approve(asEntry({ ...after, state: 'outdated' }), { by: { ...me(now), roles: [content.owner!] }, at: at.toISOString(), today: earliestToday(now.now), seen: digestAfter! })
    if (!done.ok) return refuse(done.code === 'last_day_is_over' ? 'last_day_is_over' : 'changed')
    approved = done.entry.approved!
    approvers = [act.person.userId]
  }
  // what somebody has written since stays beside it as a draft, with the new names too
  const draft = contentText(row.entry.content) === contentText(counted.content) ? null : rename(row.entry.content)
  const { writers: _writers, ...rest } = bare(row)
  const { inUse: _inUse, ...own } = entry
  return {
    ...outcome,
    row: draft
      ? { ...bare(row), entry: { ...own, content: draft, state: entry.state === 'outdated' ? 'draft' : entry.state, inUse: { content, approved } } as CompanyEntry, approvers: [...approvers], restart: true }
      : { ...rest, entry: { ...own, content, state: 'approved', approved } as CompanyEntry, approvers: [...approvers], restart: true },
    text: {
      entry: { kind: key.kind, content, state: 'approved' } as CompanyEntry, state: 'approved', revision: row.revision + 1, approved, approvers: [...approvers], ...(isSame && { writers: counted.writers }),
      ...(counted.documents && { documents: counted.documents }), ...(isSame && counted.checks && { checks: counted.checks }),
    },
  }
}

/** It is a draft again, whatever somebody approved before. Whoever brought it back has written it, as everybody who wrote it before. */
async function broughtBack(now: Situation, row: MapRow): Promise<Outcome> {
  needs(now, 'company_map.write')
  if (!row.removed) refuse('not_taken_out')
  if ((await countEntries(now.tx)) >= L.entries) throw mapIsFull()
  const key = { kind: row.entry.kind, id: row.entry.content.id }
  const { removed: _removed, approvers: _approvers, ...rest } = bare(row)
  const { approved: _approved, inUse: _inUse, outdated: _outdated, checks: _checks, ...entry } = row.entry
  return {
    key, before: row, digestAfter: row.digest, note: '', area: row.area, row: { ...rest, entry: { ...entry, state: 'draft' }, writers: wrote(row, now.act.person.userId), restart: true },
    audit: auditOf(now, key, 'company_map.entry_brought_back', null, row.digest),
  }
}

/** An object comes from its table, as long as nobody says it otherwise. Null: it names no table, or not in which source that lies. */
export function tablePlace(kind: CompanyMapKind, { table, questions }: Readonly<Record<string, unknown>>): { kind: 'database'; ref: string; place: string } | null {
  const source = kind === 'object' && isGroup(questions) ? questions.connection : undefined
  return typeof source === 'string' && source !== '' && typeof table === 'string' && table.trim() !== '' ? { kind: 'database', ref: source, place: table.trim() } : null
}
/** Where an entry comes from after a change that does not say it: from where it came before. An object that came from its table, and has another table now, comes from that one. */
function sourceAfter(kind: CompanyMapKind, before: EntryContent, sent: Readonly<Record<string, unknown>>): unknown {
  const [was, is] = [tablePlace(kind, before), tablePlace(kind, sent)]
  const { source } = before
  return was && is && isGroup(source) && source.kind === 'database' && source.ref === was.ref && source.place === was.place && (is.ref !== was.ref || is.place !== was.place) ? is : source
}

/** The whole content that somebody writes over an entry. Null: it says this already. */
async function contentAfter({ tx, open }: Situation, { entry }: MapRow, sent: Record<string, unknown>): Promise<EntryContent | null> {
  const before = entry.content
  if (sent.id !== undefined && sent.id !== before.id) throw invalid('content.id', `The id of an entry stays "${before.id}". Change its name instead.`)
  // where it comes from stays when the page does not say it, and so do words of a document that are not shown to this person
  const content = await withOwner(tx, contentFrom({ ...(before.source !== undefined && { source: sourceAfter(entry.kind, before, sent) }), ...wordsHidden(before, open.closed), ...sent }, before.id), before.owner)
  return contentText(content) === contentText(before) ? null : content
}

async function changed(now: Situation, row: MapRow, content: EntryContent, note: string): Promise<Outcome> {
  const key = { kind: row.entry.kind, id: content.id }
  const entry = writtenAs(asEntry(row.entry), content, me(now), now.at.toISOString())
  const digestAfter = await digestOf(entry)
  return { key, before: row, digestAfter, note, area: row.area, row: rewritten(now, row, entry), audit: auditOf(now, key, 'company_map.entry_changed', row.digest, digestAfter) }
}

/** What a decision about one entry does. Null: the entry says this already, and nothing is decided. */
async function outcomeOf(now: Situation, row: MapRow, body: Decide): Promise<Outcome | null> {
  const { tx, at } = now
  const key = { kind: row.entry.kind, id: row.entry.content.id }
  switch (body.decision) {
    case 'approve': return approval(now, row, body, 1)
    case 'reject': return rejected(now, row, body)
    case 'give': return given(now, row, await ownerFrom(tx, body.owner), body.note)
    case 'stop': return stopped(now, row, body.note)
    case 'bring_back': return broughtBack(now, row)
    case 'take_out': {
      mayGo(now, row)
      return takenOut(now, row, body.note, 'company_map.entry_taken_out')
    }
    case 'want_out': {
      needs(now, 'company_map.write')
      if (row.removed) refuse('taken_out')
      if (!isApproved(row)) return { ...(await takenOut(now, row, body.note, 'company_map.entry_taken_out')), decision: 'take_out' }
      return row.leaving ? null : wantedOut(now, row, body.note)
    }
    case 'keep': return kept(now, row, body.note)
    case 'change': {
      needs(now, 'company_map.write')
      if (row.removed) refuse('taken_out')
      const content = await contentAfter(now, row, body.content)
      if (!content) return null
      await onlyOpen(now, key.kind, content, row.entry.content)
      return changed(now, row, content, body.note)
    }
    case 'take': case 'turn_down': {
      needs(now, 'company_map.write')
      if (row.removed) refuse('taken_out')
      const proposal = (await entryFor(tx, now, key))?.proposals.find(({ digest }) => digest === body.proposal)
      if (!proposal) refuse('no_such_proposal')
      if (body.decision === 'turn_down') {
        return { key, before: row, digestAfter: row.digest, note: body.note, area: row.area, row: { ...bare(row), entry: fromEntry(turnDown(asEntry(row.entry), body.proposal)) }, audit: auditOf(now, key, 'company_map.proposal_turned_down', row.digest, row.digest) }
      }
      const taken = takenOver(asEntry(row.entry), body.proposal, me(now), at.toISOString())
      if (!taken) return refuse('no_such_proposal')
      const digestAfter = await digestOf(taken)
      const from = row.given?.[body.proposal]
      return { key, before: row, digestAfter, note: '', area: row.area, row: { ...rewritten(now, row, taken, row.putBy?.[body.proposal], ...(from?.writers ?? [])), ...(from && { from }) }, audit: auditOf(now, key, 'company_map.entry_changed', row.digest, digestAfter) }
    }
    case 'area': throw new Error('the area is no part of the text')
  }
}

/** Somebody takes over what waits beside an entry. When it says what counts, that goes on as if nothing had been, as when they write it by hand. Null: nothing of this kind waits. */
export function takenOver(entry: MapEntry, digest: string, by: Actor, at: string): MapEntry | null {
  const taken = takeProposal(entry, digest, by, at)
  return taken?.inUse && contentTextOrNull(taken.content) === contentTextOrNull(taken.inUse.content) ? writtenAs(taken, taken.content, by, at) : taken
}

/** The area of these entries. It is no part of what they say, so nobody has to approve it, and whoever has one of them open can still decide. */
async function toArea(now: Situation, rows: readonly MapRow[], area: string | null): Promise<void> {
  needs(now, 'company_map.write')
  const others = rows.filter((row) => row.area !== area)
  if (others.length === 0) return
  const { tx, write, act, env } = now
  const keys = others.map(({ entry }) => ({ kind: entry.kind, id: entry.content.id }))
  await setArea(tx, write, keys, area)
  await insertDecisions(tx, write, others.map((row, index) => ({ key: keys[index]!, decision: 'area', digest: row.digest, revision: row.revision, personId: act.person.userId, note: area ?? '' })), null)
  await endWrite(tx, write, { by: act.person.userId, decision: 'area', entries: keys.length, note: '' })
  for (const key of keys) await record(env, tx, act, 'company_map.entry_area_changed', { entry: nameOf(key) })
}

/** Entries that go to other areas, for somebody who brought in files that say so (files/bring-in.ts). */
export async function putInAreas(env: MapEnv, tx: OrgTx, act: Decider, areas: ReadonlyMap<string, readonly CompanyMapKey[]>): Promise<void> {
  for (const [area, keys] of areas) {
    const now = await begin(env, tx, act)
    await toArea(now, await readEntries(tx, keys, now.open), area)
  }
}

/** Marks the moment in which somebody has approved very many entries in a very short time. Each burst is marked once. */
async function markFast({ env, tx, act, at }: Situation, added: number): Promise<void> {
  const { fastApprovals, fastSeconds } = STUDIO_MAP_LIMITS
  const count = await approvedSince(tx, act.person.userId, new Date(at.getTime() - fastSeconds * 1_000))
  if (count >= fastApprovals && count - added < fastApprovals) await record(env, tx, act, 'company_map.approved_fast', { count, seconds: fastSeconds })
}

const madeBy = ({ open, at }: Situation, version: number | null): CompanyMapVersionMark | null => (version === null ? null : markOf(open, { version, at }))

const answer = async (now: Situation, key: CompanyMapKey, version: number | null): Promise<CompanyMapDecided> => {
  // a person who writes sees what they wrote
  const entry = await entryFor(now.tx, now, key)
  if (!entry) throw notThere()
  return { entry, version: madeBy(now, version) }
}

export async function decide(env: MapEnv, tx: OrgTx, act: Decider, key: CompanyMapKey, body: Decide): Promise<CompanyMapDecided> {
  // whoever does neither reads what counts, and is not told what else there is
  if (!seesDrafts(act.viewer)) throw new AuthzRefusal('company_map.write', 'role')
  const now = await begin(env, tx, act)
  try {
    const row = await seenRow(now, key, body.revision)
    if (body.decision === 'area') {
      if (row.removed) refuse('taken_out')
      await toArea(now, [row], body.area)
      return await answer(now, key, null)
    }
    const outcome = await outcomeOf(now, row, body)
    if (!outcome) return await answer(now, key, null)
    const version = await settle(act.person, now, body.decision, [outcome], outcome.note)
    if (body.decision === 'approve') await markFast(now, 1)
    return await answer(now, key, version)
  } catch (error) {
    if (error instanceof Refusal) throw await refused(now, key, error.details)
    throw error
  }
}

/**
 * Several entries with one click: all of them or none, and one version for all. What can do much harm, what something speaks against, and what a machine is not sure of is approved one by one
 * (`keepsAlone`, `warnedOf`). Of a thing with what belongs to it the thing itself is the one that the person has open (`lead`): what is asked there and what is unsure there they have read.
 */
export async function decideMany(env: MapEnv, tx: OrgTx, act: Decider, body: DecideMany): Promise<CompanyMapDecidedMany> {
  // what is taken out asks for one right or for the other, whatever it is taken out with (`mayGo`)
  if (!seesDrafts(act.viewer)) throw new AuthzRefusal('company_map.write', 'role')
  const now = await begin(env, tx, act)
  if (body.decision !== 'take_out') needs(now, body.decision === 'give' || body.decision === 'area' ? 'company_map.write' : 'company_map.approve')
  const keys = body.entries.map(({ kind, id }) => ({ kind, id }))
  let owner = ''
  try {
    if (body.decision === 'give') owner = await ownerFrom(tx, body.owner)
  } catch (error) {
    if (error instanceof Refusal) throw new MapRefused(error.details.reason, error.details)
    throw error
  }
  const lead = body.decision === 'approve' && body.lead ? nameOf(body.lead) : null
  const reasons: Array<CompanyMapKey & { reason: CompanyMapRefusal }> = []
  const rows: MapRow[] = []
  const outcomes: Outcome[] = []
  for (const [index, entry] of body.entries.entries()) {
    try {
      const row = await seenRow(now, keys[index]!, entry.revision)
      if (body.decision === 'area') {
        if (row.removed) refuse('taken_out')
        rows.push(row)
      } else if (body.decision === 'approve') {
        const keeps = row.entry.state === 'approved' || row.removed ? null : keepsAlone(asEntry(row.entry))
        const isLead = keys.length > 1 && nameOf(keys[index]!) === lead
        if (keeps !== null && !(ANSWERED_BY_A_LOOK.has(keeps) && isLead)) refuse('alone')
        // what only the whole map says against it, such as another entry with its name: whoever has it open has read it
        if (!isLead && row.entry.state !== 'approved' && !row.removed && (await warnedOf(tx, now.open, row.entry)).length > 0) refuse('alone')
        outcomes.push(await approval(now, row, { seen: body.entries[index]!.seen, note: body.note }, keys.length))
      } else if (body.decision === 'give') outcomes.push(await given(now, row, owner, body.note))
      else if (body.decision === 'reject') outcomes.push(await rejected(now, row, { means: body.entries[index]!.means, note: body.note }))
      else {
        mayGo(now, row)
        outcomes.push(await takenOut(now, row, body.note, 'company_map.entry_taken_out'))
      }
    } catch (error) {
      if (error instanceof Refusal) reasons.push({ ...keys[index]!, reason: error.details.reason })
      else if (error instanceof ApiError && error.code === 'not_found') reasons.push({ ...keys[index]!, reason: 'not_there' })
      else throw error
    }
  }
  if (reasons.length > 0) throw new MapRefused('some', { reason: 'some', entries: reasons })
  if (body.decision === 'area') {
    await toArea(now, rows, body.area)
    return { decided: keys, version: null }
  }
  const version = await settle(act.person, now, body.decision, outcomes, body.note)
  if (body.decision === 'approve') await markFast(now, outcomes.length)
  return { decided: keys, version: madeBy(now, version) }
}

/** Whoever says which id an entry gets has it, also beside a table or a thing with the same one: where that is in the way of questions it is said at the thing (view.ts). Two tools of an agent never share one. */
const asTool = (kind: CompanyMapKind): readonly CompanyMapKind[] => (kind === 'read' || kind === 'action' ? sharedIds(kind) : [kind])

/** An entry by hand. It is a draft: somebody else approves it. */
export async function createEntry(env: MapEnv, tx: OrgTx, act: Decider, { kind, content: sent, area = null, note }: z.output<typeof CompanyMapCreate>): Promise<CompanyMapDecided> {
  const now = await begin(env, tx, act)
  if ((await countEntries(tx)) >= L.entries) throw mapIsFull()
  const title = typeof sent.title === 'string' ? sent.title.trim() : ''
  if (sent.id !== undefined) {
    const problem = typeof sent.id === 'string' ? idProblem(sent.id) : 'An id is a text.'
    if (problem) throw invalid('content.id', problem)
  }
  const wanted = typeof sent.id === 'string' ? sent.id : idFrom(title, kind as Parameters<typeof idFrom>[1])
  let content = await newContent(now, kind, sent, wanted)
  const there = await entryFor(tx, now, { kind, id: wanted })
  if (there) throw new MapRefused('taken', { reason: 'taken', entry: there })
  // an id that is taken by something that they do not see is not told: they get the next one
  const id = freeId(wanted, await idsOf(tx, typeof sent.id === 'string' ? asTool(kind) : sharedIds(kind), wanted.slice(0, 59).replace(/-+$/, '')))
  content = { ...content, id }
  await onlyOpen(now, kind, content)
  const version = await settle(act.person, now, 'write', [await made(now, kind, content, area, note)], note)
  return answer(now, { kind, id }, version)
}

async function newContent({ tx, act, env }: Situation, kind: CompanyMapKind, sent: Record<string, unknown>, id: string): Promise<EntryContent> {
  const own = `person:${act.person.userId}`
  const content = contentFrom(sent, id)
  return {
    ...(await withOwner(tx, { ...content, owner: content.owner ?? own })),
    // what somebody writes by hand comes from them, unless they say where they read it, or it is a table
    source: content.source ?? tablePlace(kind, content) ?? { kind: 'person', ref: own }, valid: content.valid ?? { from: new Date(env.now()).toISOString().slice(0, 10), until: null },
  } as EntryContent
}

async function made(now: Situation, kind: CompanyMapKind, content: EntryContent, area: string | null, note: string): Promise<Outcome> {
  const entry = fromEntry(newEntry(kind as MapEntry['kind'], content, me(now), now.at.toISOString()))
  const digest = await digestOf(asEntry(entry))
  const key = { kind, id: content.id }
  return { key, decision: 'write', before: null, digestAfter: digest, note, area, row: { entry, area, restart: true, writers: [now.act.person.userId] }, audit: auditOf(now, key, 'company_map.entry_written', null, digest) }
}

// ── everything that somebody changed in the graph, at once (GRF-2) ───────────

type Save = z.output<typeof CompanyMapGraphSave>
type SaveOf<Do extends Save['entries'][number]['do']> = Extract<Save['entries'][number], { do: Do }> & { place: number }
type Reason = CompanyMapKey & { reason: CompanyMapRefusal }
const keyIn = ({ kind, id }: CompanyMapKey): CompanyMapKey => ({ kind, id })

/** What is wrong with one of several entries names its place in the list. */
async function inPlace<T>(place: number, work: Promise<T>): Promise<T> {
  return work.catch((error: unknown) => {
    const { details } = (error instanceof ApiError && error.code === 'validation_failed' ? error : { details: null }) as { details: Array<{ path: string; message: string }> | null }
    throw Array.isArray(details) ? new ApiError('validation_failed', undefined, { details: details.map(({ path, message }) => ({ path: path.replace(/^body\./, `body.entries.${place}.`), message })) }) : error
  })
}

/** The entries as somebody read them, with what stops them from writing over one of them: the same as `seenRow`, for many. */
async function seenTogether({ tx, open }: Situation, wanted: ReadonlyArray<CompanyMapKey & { revision: number }>): Promise<{ rows: Map<string, MapRow>; reasons: Reason[] }> {
  const rows = new Map((await readEntries(tx, wanted.map(keyIn), open)).map((row) => [nameOf(keyOfRow(row)), row]))
  const all = [...rows.values()]
  const cut = await withoutClosedParts(tx, open, 'entries', all.map(({ entry }) => entry))
  const isCut = new Set(all.filter((_, index) => cut[index]!.more))
  const counting = new Set((await readTexts(tx, open, { keys: wanted.filter((key) => !rows.has(nameOf(key))).map(keyIn) })).map(({ kind, content }) => nameOf({ kind, id: content.id })))
  const reasons = wanted.flatMap((key): Reason[] => {
    const row = rows.get(nameOf(key))
    const reason = !row ? (counting.has(nameOf(key)) ? 'more' : 'not_there') : isCut.has(row) ? 'more' : row.removed ? 'taken_out' : row.revision !== key.revision ? 'changed' : null
    return reason ? [{ ...keyIn(key), reason }] : []
  })
  return { rows, reasons }
}

/** The ids that new entries get. One that somebody sees is taken; one that is taken by something that they do not see is not told, and they get the next one. */
async function idsFor({ tx, open }: Situation, made: readonly SaveOf<'make'>[]): Promise<{ ids: Map<string, string>; reasons: Reason[] }> {
  const keys = made.map(keyIn)
  const there = new Set([...(await readEntries(tx, keys, open)).map(({ entry }) => ({ kind: entry.kind, id: entry.content.id })), ...(await readTexts(tx, open, { keys })).map(({ kind, content }) => ({ kind, id: content.id }))].map(nameOf))
  const ids = new Map<string, string>()
  const given = made.map(({ kind, id }) => nameOf({ kind, id }))
  for (const { kind, id, place } of made) {
    const problem = idProblem(id)
    if (problem) throw new ApiError('validation_failed', undefined, { details: [{ path: `body.entries.${place}.id`, message: problem }] })
    const taken = await idsOf(tx, asTool(kind), id.slice(0, 59).replace(/-+$/, ''))
    if (!taken.has(id)) continue
    const others = given.filter((name) => name.startsWith(`${kind}/`)).map((name) => name.slice(kind.length + 1))
    const free = freeId(id, new Set([...taken, ...others, ...ids.values()]))
    ids.set(nameOf({ kind, id }), free)
  }
  return { ids, reasons: keys.filter((key) => there.has(nameOf(key))).map((key) => ({ ...key, reason: 'taken' })) }
}

/**
 * Saves everything that somebody changed in the graph, all of it or nothing. What they write is a draft, as when they write it in the form; what they may approve themselves counts at once.
 *
 * What counts goes out only when nothing that counts names it any more. Until somebody has approved the texts that go on without it, it waits for a decision: otherwise a join would take
 * the one thing away while every link that counts still leads to it.
 */
export async function saveTogether(env: MapEnv, tx: OrgTx, act: Decider, { entries, approve: atOnce, note }: Save): Promise<CompanyMapGraphSaved> {
  const now = await begin(env, tx, act)
  needs(now, 'company_map.write')
  const placed = entries.map((entry, place) => ({ ...entry, place }))
  const [fresh, others, going] = [placed.filter((one) => one.do === 'make'), placed.filter((one) => one.do === 'change'), placed.filter((one) => one.do === 'take_out')]
  if (fresh.length > 0 && (await countEntries(tx)) + fresh.length > L.entries) throw mapIsFull()
  const { rows, reasons } = await seenTogether(now, [...others, ...going])
  const { ids, reasons: taken } = await idsFor(now, fresh)
  const goes = new Set(going.map(nameOf))
  reasons.push(...taken, ...(await namedStill(now, goes, new Set(placed.map(nameOf)))))
  if (reasons.length > 0) throw new MapRefused('some', { reason: 'some', entries: reasons.slice(0, L.saved) })

  const sent = (one: SaveOf<'make'> | SaveOf<'change'>): Record<string, unknown> => withIds(one, ids) as Record<string, unknown>
  const written: Array<{ place: number; kind: CompanyMapKind; content: EntryContent; row?: MapRow; area?: string | null }> = []
  const same: CompanyMapKey[] = []
  for (const one of fresh) written.push({ place: one.place, kind: one.kind, area: one.area ?? null, content: await inPlace(one.place, newContent(now, one.kind, sent(one), ids.get(nameOf(one)) ?? one.id)) })
  for (const one of others) {
    const row = rows.get(nameOf(one))!
    const content = await inPlace(one.place, contentAfter(now, row, sent(one)))
    if (content) written.push({ place: one.place, kind: one.kind, content, row })
    else same.push(keyIn(one))
  }
  const beside = written.map(({ kind, content }) => ({ kind, content }) as CompanyEntry)
  for (const { place, kind, content, row } of written) {
    await inPlace(place, onlyOpen(now, kind, content, row?.entry.content, beside))
    const gone = kind === 'example' ? undefined : namesIn(kind, content).find((key) => goes.has(nameOf(key)))
    if (gone) throw new ApiError('validation_failed', undefined, { details: [{ path: `body.entries.${place}.content`, message: `It names the ${WORDS[gone.kind]} "${gone.id}", which goes out with the same save.` }] })
  }
  const first = await Promise.all(written.map(({ kind, content, row, area = null }) => (row ? changed(now, row, content, note) : made(now, kind, content, area, note))))
  if (first.length > 0) await settle(act.person, now, 'change', first, note)

  const became = new Map<string, { became: CompanyMapGraphSaved['entries'][number]['became']; why: CompanyMapRefusal | null }>(first.map(({ key }) => [nameOf(key), { became: 'draft', why: null }]))
  for (const key of same) became.set(nameOf(key), { became: 'same', why: null })
  const version = await countTogether(now, { keys: atOnce ? first.map(({ key }) => key) : [], going: going.map(keyIn), isOne: entries.length === 1, note }, became)
  const after = new Map((await readEntries(tx, [...became.keys()].map(keyOfName))).map((row) => [nameOf(keyOfRow(row)), row.revision]))
  return {
    version, waits: (await headThatCounts(tx)).waits,
    entries: placed.map((one) => {
      const key = { kind: one.kind, id: ids.get(nameOf(one)) ?? one.id }
      return { ...key, was: key.id === one.id ? null : one.id, ...became.get(nameOf(key))!, revision: after.get(nameOf(key))! }
    }),
  }
}

/** The entries that name something which goes out, and that somebody added or changed after the person looked: they are not among what is saved. */
async function namedStill({ tx, open }: Situation, goes: ReadonlySet<string>, saved: ReadonlySet<string>): Promise<Reason[]> {
  const namers = (await namersOf(tx, open, 'entries', [...goes])).map(({ key }) => key).filter((key) => key.kind !== 'example' && !saved.has(nameOf(key)))
  // the text that counted before can name it, and then the draft already goes on without it
  return (await readEntries(tx, namers, open)).filter(({ entry }) => namesIn(entry.kind, entry.content).some((key) => goes.has(nameOf(key)))).map((row) => ({ ...keyOfRow(row), reason: 'named' }))
}

/** What of a save counts at once: the approvals of somebody who is alone, and what goes out. Says what became of each. */
async function countTogether(before: Situation, { keys, going, isOne, note }: { keys: readonly CompanyMapKey[]; going: readonly CompanyMapKey[]; isOne: boolean; note: string }, became: Map<string, { became: CompanyMapGraphSaved['entries'][number]['became']; why: CompanyMapRefusal | null }>): Promise<CompanyMapVersionMark | null> {
  if (keys.length + going.length === 0) return null
  const { env, tx, act } = before
  const now = await begin(env, tx, act)
  const rows = new Map((await readEntries(tx, [...keys, ...going])).map((row) => [nameOf(keyOfRow(row)), row]))
  const outcomes: Outcome[] = []
  /** What these say from now on, for everybody. */
  const counting = new Map<string, EntryContent>()
  for (const key of keys) {
    const row = rows.get(nameOf(key))!
    try {
      if (!mayApprove(now.viewer)) refuse('no_right')
      // what can do much harm, and what somebody guessed, is approved by itself and not with one press for everything
      if (!isOne && (aloneBecause(asEntry(row.entry)) !== null || riskOf(asEntry(row.entry)) === 'high')) refuse('alone')
      const outcome = await approval(now, row, { seen: row.digest, note }, keys.length)
      outcomes.push({ ...outcome, decision: 'approve' })
      if (outcome.text) { counting.set(nameOf(key), outcome.text.entry.content); became.set(nameOf(key), { became: 'counts', why: null }) }
    } catch (error) {
      if (!(error instanceof Refusal)) throw error
      became.set(nameOf(key), { became: 'draft', why: error.details.reason })
    }
  }
  const approvals = outcomes.length
  const waits = mayApprove(now.viewer) ? await stillNeeded(now, going.filter((key) => isApproved(rows.get(nameOf(key))!)), counting, became) : new Set(going.map(nameOf))
  for (const key of going) {
    const row = rows.get(nameOf(key))!
    const isWaiting = isApproved(row) && waits.has(nameOf(key))
    became.set(nameOf(key), { became: isWaiting ? 'leaving' : 'out', why: null })
    if (!isWaiting) outcomes.push({ ...(await takenOut(now, row, note, 'company_map.entry_taken_out')), decision: 'take_out' })
    else if (!row.leaving) outcomes.push(wantedOut(now, row, note))
  }
  if (outcomes.length === 0) return null
  const version = await settle(act.person, now, approvals > 0 ? 'approve' : 'take_out', outcomes, note)
  if (approvals > 0) await markFast(now, approvals)
  return madeBy(now, version)
}

/** Those of them that something names which counts from now on. One that stays keeps what it names itself. */
async function stillNeeded({ tx, open }: Situation, going: readonly CompanyMapKey[], counting: ReadonlyMap<string, EntryContent>, written: { has(name: string): boolean }): Promise<Set<string>> {
  const goes = new Set(going.map(nameOf))
  // an object that only has the currency of an amount there goes on without it, when this step has written how
  const namers = (await namersOf(tx, open, 'texts', [...goes])).filter(({ key }) => key.kind !== 'example' && (key.kind !== 'object' || goes.has(nameOf(key)) || written.has(nameOf(key)))).map(({ key, names }) => ({ name: nameOf(key), names: counting.has(nameOf(key)) ? [namesIn, leansOn].flatMap((of) => of(key.kind, counting.get(nameOf(key))!)).map(nameOf) : names }))
  const stays = new Set<string>()
  for (let more = true; more;) {
    more = false
    for (const { name, names } of namers) if (!goes.has(name) || stays.has(name)) for (const one of names) if (goes.has(one) && !stays.has(one)) { stays.add(one); more = true }
  }
  return stays
}
