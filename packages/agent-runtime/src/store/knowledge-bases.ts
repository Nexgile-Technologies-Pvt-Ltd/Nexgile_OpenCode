/**
 * Knowledge bases (KBS-2): documents of an area that many agents search in. Version N of a base is edition N of its shelf (`./search.ts`). A change
 * brings its documents to the shelf one after the other, where they stand in no edition, and the last one opens the next version in one step.
 *
 * Whoever makes a version, or says which one answers, holds the row of the base first (`getBase` with `holds`), so versions come one after the other.
 *
 * How a base is searched is a part of its version (KBS-4). Another length of the parts needs other documents: they come to the same shelf, beside those
 * that answer and in no edition, and one step opens all of them as the next version.
 */
import type { AgeSetting } from '@nexgile/agent-spec/documents'
import type { ConditionKind, ReadingLevel, SearchWay } from '@nexgile/agent-spec/schema'
import type { JsonObject } from '../contracts/json.ts'
import { all, one, pageSize, partOf, sqlOf, type AreaTx } from './internal.ts'
import { forgetMarksOf } from './known-questions.ts'
import { dropThings, thingsOfDocuments } from './knowledge-facts.ts'
import { type BroughtBy, listDocumentsOfCase, settleSteps, stepIsRead, stepsAreGone } from './knowledge-from-runs.ts'
import { documentColumns, type RawDocument, toDocument, words } from './knowledge-rows.ts'
import { byLetters } from './order.ts'
import { saveableJson } from './saveable.ts'
import { ownIndexesAreBehind } from './outside-indexes.ts'
import { isSeenBy } from './source-readers.ts'
import { cutName, deleteDocuments, partsAreOfNow, READING, takeShelf } from './search.ts'

/** One condition of a base on the fields of its documents. Only those for which all conditions are true are found in it. */
export interface BaseCondition {
  field: string
  is: ConditionKind
  /** As somebody has written them. One of them is enough. */
  values: string[]
  /** In place of a value: the day of the search, in the time zone of the area. */
  today: boolean
  /** A document that does not have the field fits, too. */
  orEmpty: boolean
}

/** How a base is searched and how its documents are cut. What each of them does, and what it costs, stands in `../search/settings.ts`. */
export interface SearchSettings {
  /** Unless a read says it itself, as with `limit`. */
  by: SearchWay
  /** With `both`: how much the meaning counts beside the words, from 0 to 1. */
  meaning: number
  /** Parts in an answer. */
  limit: number
  /** A part that fits less than this is not given to anybody. */
  least: number
  /** `once`: a part that says the same as one above it stands behind those that say something else. */
  alike: 'keep' | 'once'
  /** A second model reads the best ones again. */
  sort: boolean
  /** A model drafts an answer, and what is like the draft is found. */
  draft: boolean
  /** US dollars for the drafts of one day. */
  draftUsd: number
  /** Newer documents count more. Null: the age of a document does not count. */
  age: AgeSetting | null
  where: BaseCondition[]
  /** Letters of a part, at the most. */
  length: number
  /** So many letters of the end of a part stand in the next one again. */
  shared: number
}
/** How the documents of a base are cut. Null: a base from before there were settings, or one whose documents have the usual parts. */
export const cutOf = (settings: Pick<SearchSettings, 'length' | 'shared'> | null): string => cutName(settings ?? { length: 1600, shared: 0 })

export interface MadeBy {
  kind: 'person' | 'access_key' | 'system'
  /** Of the person or the key, or the name of what does it by itself. */
  id: string
}

export interface BaseRow {
  id: string
  title: string
  about: string
  /** A role. */
  owner: string
  /** Roles, beside the owner. */
  editors: string[]
  searchers: string[]
  /** Names of packages, or `*`. */
  agents: string[]
  /** Names of packages whose workflows bring documents and take their own out. Nobody at the beginning. */
  writers: string[]
  needsApproval: boolean
  /** A draft that somebody tries may search in it. */
  forTests: boolean
  keepDays: number
  /** Names of groups in which it is searched as one with others (`label: service` of a connection). A label opens it for nobody. */
  labels: string[]
  /** What people ask that this base answers: beside `about`, they say for which questions it is chosen out of a group. */
  examples: string[]
  /** How much is read on the pages of its documents that are pictures. Null: as the area says. */
  reading: ReadingLevel | null
  shelf: string
  /** The last version of a base that had this name before and was deleted. 0: there was none. The numbers go on after it. */
  startsAfter: number
  /** The same as `startsAfter`: there is none yet. */
  latest: number
  inUse: number
  madeBy: MadeBy
  madeAt: Date
  changedAt: Date
  /** What its owner has heard last, in the emails with this number. */
  told: BaseNeed | null
  messageId: string | null
  /** Of its newest version, and for what is read from now on. Null: from before there were any, and it is searched as it was then. */
  settings: SearchSettings | null
}

/** What a base needs its owner for: a new version waits, the last day of the approval is near, or it is over. */
export type BaseNeed = 'waits' | 'ends' | 'over'

interface RawBase extends Omit<BaseRow, 'editors' | 'searchers' | 'agents' | 'writers' | 'labels' | 'examples' | 'madeBy' | 'settings'> {
  settings: string | null
  editors: string
  searchers: string
  agents: string
  writers: string
  labels: string
  examples: string
  madeAs: MadeBy['kind']
  maker: string
}
const settingsJson = (settings: SearchSettings | null): string | null => (settings === null ? null : saveableJson(settings))
/** The ones from before the age of a document could count say nothing of it. */
export const settingsFrom = (json: string | null): SearchSettings | null => (json === null ? null : { age: null, ...(JSON.parse(json) as Omit<SearchSettings, 'age'>) })
const toBase = ({ editors, searchers, agents, writers, labels, examples, madeAs, maker, settings, ...row }: RawBase): BaseRow => ({
  ...row, settings: settingsFrom(settings), editors: JSON.parse(editors) as string[], searchers: JSON.parse(searchers) as string[], agents: JSON.parse(agents) as string[], writers: JSON.parse(writers) as string[],
  labels: JSON.parse(labels) as string[], examples: JSON.parse(examples) as string[], madeBy: { kind: madeAs, id: maker },
})
const baseColumns = (tx: AreaTx) => partOf(tx)`
  b.id, b.title, b.about, b.owner, to_jsonb(b.editors)::text as editors, to_jsonb(b.searchers)::text as searchers, to_jsonb(b.agents)::text as agents, to_jsonb(b.writers)::text as writers, to_jsonb(b.labels)::text as labels, to_jsonb(b.examples)::text as examples, b.needs_approval as "needsApproval", b.for_tests as "forTests", b.reading,
  b.keep_days as "keepDays", b.shelf_id::text as shelf, b.starts_after as "startsAfter", b.latest, b.in_use as "inUse", b.made_as as "madeAs", b.made_by as maker, b.made_at as "madeAt", b.changed_at as "changedAt", b.told, b.message_id as "messageId", b.settings::text as settings`
const ids = (tx: AreaTx, list: readonly string[]) => partOf(tx)`array(select jsonb_array_elements_text(${JSON.stringify(list)}::text::jsonb)::uuid)`

export type BaseSettings = Pick<BaseRow, 'title' | 'about' | 'owner' | 'editors' | 'searchers' | 'agents' | 'writers' | 'needsApproval' | 'forTests' | 'keepDays' | 'labels' | 'examples' | 'reading'>

/** No package writes into a new one, and it is in no group, unless somebody says so. */
export type NewBaseSettings = Omit<BaseSettings, 'writers' | 'labels' | 'examples' | 'reading'> & Partial<Pick<BaseSettings, 'writers' | 'labels' | 'examples' | 'reading'>>

/** One after the other adds, so that nobody passes the most that an area may have. */
export async function lockBases(tx: AreaTx): Promise<void> {
  await sqlOf(tx)`select pg_advisory_xact_lock(hashtextextended(${`knowledge_bases ${tx.area}`}, 0))`
}

/** False: there is one with this name. */
export async function addBase(tx: AreaTx, base: NewBaseSettings & { id: string; madeBy: MadeBy; /** Null: it is searched as a base was before there were any. */ settings: SearchSettings | null }, at: Date): Promise<boolean> {
  const sql = sqlOf(tx)
  const shelf = (await takeShelf(tx, 'base', base.id, { id: Bun.randomUUIDv7(), at }))!
  // the record keeps what was deleted, and it names versions by their numbers
  const [before] = await sql<{ last: number }>`
    select coalesce(max((details->>'version')::int), 0) as last from area_events where area_id = ${tx.area} and type = 'base.deleted' and details->>'base' = ${base.id}`
  const last = before?.last ?? 0
  const made = await sql`
    insert into knowledge_bases (area_id, id, title, about, owner, editors, searchers, agents, writers, needs_approval, for_tests, keep_days, shelf_id, starts_after, latest, in_use, made_as, made_by, made_at, changed_at, settings, labels, examples, reading)
    values (${tx.area}, ${base.id}, ${base.title}, ${base.about}, ${base.owner}, ${words(tx, base.editors)}, ${words(tx, base.searchers)}, ${words(tx, base.agents)}, ${words(tx, base.writers ?? [])}, ${base.needsApproval}, ${base.forTests}, ${base.keepDays},
      ${shelf.id}::uuid, ${last}, ${last}, ${last}, ${base.madeBy.kind}, ${base.madeBy.id}, ${at}, ${at}, ${settingsJson(base.settings)}::text::jsonb, ${words(tx, base.labels ?? [])}, ${words(tx, base.examples ?? [])}, ${base.reading ?? null})
    on conflict (area_id, id) do nothing returning id`
  return made.length > 0
}

/**
 * The base and its documents stay until the transaction ends: whoever erases one, takes one out or deletes the base holds the base (`getBase` with
 * `holds`), and waits. Whoever writes something about a document asks for this first, before any row of their own. False: the base is gone.
 */
export async function keepBase(tx: AreaTx, id: string): Promise<boolean> {
  return (await sqlOf(tx)`select 1 from knowledge_bases where area_id = ${tx.area} and id = ${id} for key share`).length > 0
}

export interface HowHeld {
  /** It stays as it is until the transaction ends. */
  holds?: boolean
  /** It and its documents stay until the transaction ends, as with `keepBase`. */
  keeps?: boolean
}
export async function getBase(tx: AreaTx, id: string, { holds = false, keeps = false }: HowHeld = {}): Promise<BaseRow | null> {
  const row = one(await sqlOf(tx)<RawBase>`select ${baseColumns(tx)} from knowledge_bases b where b.area_id = ${tx.area} and b.id = ${id} ${holds ? partOf(tx)`for update` : keeps ? partOf(tx)`for key share of b` : partOf(tx)``}`)
  return row && toBase(row)
}

/** All of these that are there, or all with this label, by their ids. */
export async function basesOfGroup(tx: AreaTx, group: { bases: readonly string[] } | { label: string }): Promise<BaseRow[]> {
  const isIn = 'label' in group ? partOf(tx)`b.labels @> ${words(tx, [group.label])}` : partOf(tx)`b.id = any(${words(tx, group.bases)})`
  return all(await sqlOf(tx)<RawBase>`select ${baseColumns(tx)} from knowledge_bases b where b.area_id = ${tx.area} and ${isIn} order by b.id`).map(toBase)
}

export interface BaseNow extends BaseRow {
  /** Of the version that answers. */
  documents: number
  parts: number
  /** Changes of which some documents are still being read, and those documents. */
  openChanges: number
  waiting: number
  /** Documents that nobody could read. */
  unreadable: number
  /** Where its documents come from: the kinds of its sources, such as `website` and `sharepoint`, `workflows` when steps of workflows have brought some, and `uploads` when people or programs have. */
  from: string[]
}

export async function listBases(tx: AreaTx, ids: readonly string[] | null = null): Promise<BaseNow[]> {
  const rows = await sqlOf(tx)<RawBase & Omit<BaseNow, keyof BaseRow | 'from'> & { kinds: string; hasUploads: boolean; hasWorkflows: boolean }>`
    select ${baseColumns(tx)}, coalesce(v.documents, 0) as documents, coalesce(v.parts, 0) as parts,
      (select count(*)::int from knowledge_changes c where c.area_id = b.area_id and c.base_id = b.id and c.ended_at is null) as "openChanges",
      (select count(*)::int from knowledge_items i where i.area_id = b.area_id and i.base_id = b.id and i.state = 'waiting') as waiting,
      (select count(distinct i.name)::int from knowledge_items i where i.area_id = b.area_id and i.base_id = b.id and i.state = 'unreadable') as unreadable,
      coalesce(s.kinds, '[]')::text as kinds,
      -- to look through all documents takes long, so only a base with sources is asked, in which somebody else has brought something once. A source that is deleted can have left its documents here
      case when coalesce(v.documents, 0) = 0 then false when s.kinds is null and not w.has then true
        else exists (select 1 from knowledge_changes c where c.area_id = b.area_id and c.base_id = b.id and c.put > 0 and not coalesce(s.ids ? substr(c.made_by, 8), false) and not (c.made_as = 'system' and c.made_by like 'workflow:%'))
          and exists (select 1 from search_documents d where d.area_id = b.area_id and d.shelf_id = b.shelf_id and d.editions @> b.in_use and not coalesce(s.ids ? (d.about->>'source'), false) and d.about#>'{kept,workflow}' is null) end as "hasUploads",
      coalesce(v.documents, 0) > 0 and w.has as "hasWorkflows"
    from knowledge_bases b left join lateral (select jsonb_agg(distinct s.kind) as kinds, jsonb_agg(s.id::text) as ids from knowledge_sources s where s.area_id = b.area_id and s.base_id = b.id) s on true
      cross join lateral (select exists (select 1 from knowledge_changes c where c.area_id = b.area_id and c.base_id = b.id and c.put > 0 and c.made_as = 'system' and c.made_by like 'workflow:%') as has) w
      left join knowledge_versions v on v.area_id = b.area_id and v.base_id = b.id and v.number = b.in_use
    where b.area_id = ${tx.area} and (${ids === null} or b.id in (select jsonb_array_elements_text(${JSON.stringify(ids ?? [])}::text::jsonb))) order by ${byLetters(tx, partOf(tx)`b.title`)}, b.id`
  return all(rows).map(({ documents, parts, openChanges, waiting, unreadable, kinds, hasUploads, hasWorkflows, ...row }) => ({
    ...toBase(row), documents, parts, openChanges, waiting, unreadable, from: [...(JSON.parse(kinds) as string[]).filter((kind) => kind !== 'website'), ...(kinds.includes('"website"') ? ['website'] : []), ...(hasWorkflows ? ['workflows'] : []), ...(hasUploads ? ['uploads'] : [])],
  }))
}

/** Whether a base names one of these roles. */
export async function hasBaseFor(tx: AreaTx, roles: readonly string[]): Promise<boolean> {
  return one(await sqlOf(tx)<{ has: boolean }>`
    select exists (select 1 from knowledge_bases where area_id = ${tx.area} and (owner = any(${words(tx, roles)}) or editors && ${words(tx, roles)} or searchers && ${words(tx, roles)})) as has`)!.has
}

export async function setBase(tx: AreaTx, id: string, base: BaseSettings, at: Date): Promise<void> {
  await sqlOf(tx)`
    update knowledge_bases set title = ${base.title}, about = ${base.about}, owner = ${base.owner}, editors = ${words(tx, base.editors)}, searchers = ${words(tx, base.searchers)}, agents = ${words(tx, base.agents)}, writers = ${words(tx, base.writers)},
      needs_approval = ${base.needsApproval}, for_tests = ${base.forTests}, keep_days = ${base.keepDays}, labels = ${words(tx, base.labels)}, examples = ${words(tx, base.examples)}, reading = ${base.reading}, changed_at = ${at}
    where area_id = ${tx.area} and id = ${id}`
}

/** Its owner hears this now, in the emails with this number. Null: there is nothing left to hear. */
export async function noteBaseTold(tx: AreaTx, id: string, told: BaseNeed | null, messageId: string | null): Promise<void> {
  await sqlOf(tx)`update knowledge_bases set told = ${told}, message_id = coalesce(${messageId}, message_id) where area_id = ${tx.area} and id = ${id}`
}

/** The base that an email is about, when it still is. */
export async function getBaseOfMessage(tx: AreaTx, messageId: string): Promise<BaseRow | null> {
  const row = one(await sqlOf(tx)<RawBase>`select ${baseColumns(tx)} from knowledge_bases b where b.area_id = ${tx.area} and b.message_id = ${messageId}`)
  return row && toBase(row)
}

/** With its documents, all versions and every file. The bytes of the files go afterwards (`listGoneFiles`). */
export async function deleteBase(tx: AreaTx, { id, shelf }: Pick<BaseRow, 'id' | 'shelf'>, at: Date): Promise<void> {
  const sql = sqlOf(tx)
  await stepsAreGone(tx, id, at)
  await letFilesGo(tx, partOf(tx)`base_id = ${id}`)
  await sql`delete from knowledge_bases where area_id = ${tx.area} and id = ${id}`
  await sql`delete from search_shelves where area_id = ${tx.area} and id = ${shelf}::uuid`
}

/** What was read on their pages goes at once. */
const letFilesGo = async (tx: AreaTx, which: ReturnType<ReturnType<typeof partOf>>): Promise<number> => {
  const gone = all(await sqlOf(tx)<{ id: string }>`
    update files set state = 'gone', name = '[deleted]', digest = null, data_key = null, key_id = null, finding = null where area_id = ${tx.area} and state <> 'gone' and ${which} returning id`)
  return gone.length
}

// --- Versions ---------------------------------------------------------------------------------------------------------------

export interface VersionRow {
  number: number
  /** `change`: documents came, changed or went. `back`: the content of `backTo` once more. `refused`: what answers, after the owner has refused what waited. `settings`: the same documents, searched in another way. `read_again`: what an older reading of the program had made of some of them is made again. */
  what: 'change' | 'back' | 'refused' | 'settings' | 'read_again'
  backTo: number | null
  added: number
  changed: number
  removed: number
  documents: number
  parts: number
  words: number
  /** Some of the documents that are different, for whoever reads the list. */
  named: NamedDocument[]
  madeBy: MadeBy
  madeAt: Date
  /** Null: it never answered. */
  answersFrom: Date | null
  refusedAt: Date | null
  decidedBy: string | null
  decidedAt: Date | null
  note: string | null
  /** The last day on which agents may decide by it. Null: its owner has not approved it. */
  approvedUntil: string | null
  /** Its documents were deleted, because it is too old. */
  isGone: boolean
  settings: SearchSettings | null
}

export interface NamedDocument {
  name: string
  title: string
  what: 'added' | 'changed' | 'removed'
}
/** So many of them are named. */
const NAMED = 3

interface RawVersion extends Omit<VersionRow, 'madeBy' | 'named' | 'settings'> {
  settings: string | null
  named: string
  madeAs: MadeBy['kind']
  maker: string
}
const toVersion = ({ madeAs, maker, named, settings, ...row }: RawVersion): VersionRow => ({ ...row, settings: settingsFrom(settings), named: JSON.parse(named) as NamedDocument[], madeBy: { kind: madeAs, id: maker } })
const versionColumns = (tx: AreaTx) => partOf(tx)`
  number, what, back_to as "backTo", added, changed, removed, documents, parts, words::float8 as words, named::text as named, made_as as "madeAs", made_by as maker, made_at as "madeAt", answers_from as "answersFrom", refused_at as "refusedAt",
  decided_by as "decidedBy", decided_at as "decidedAt", note, to_char(approved_until, 'YYYY-MM-DD') as "approvedUntil", is_gone as "isGone", settings::text as settings`

export async function getVersion(tx: AreaTx, base: string, number: number): Promise<VersionRow | null> {
  const row = one(await sqlOf(tx)<RawVersion>`select ${versionColumns(tx)} from knowledge_versions where area_id = ${tx.area} and base_id = ${base} and number = ${number}`)
  return row && toVersion(row)
}

/** The newest first, below `before`. */
export async function listVersions(tx: AreaTx, base: string, { before = null, limit }: { before?: number | null; limit?: number } = {}): Promise<VersionRow[]> {
  return all(await sqlOf(tx)<RawVersion>`
    select ${versionColumns(tx)} from knowledge_versions where area_id = ${tx.area} and base_id = ${base} and (${before}::int is null or number < ${before}::int) order by number desc limit ${pageSize(limit, 200, 50)}`).map(toVersion)
}

/** When each of these versions was made. One that the base does not keep any more is not there. */
export async function versionTimes(tx: AreaTx, base: string, numbers: readonly number[]): Promise<Map<number, Date>> {
  if (numbers.length === 0) return new Map()
  const rows = all(await sqlOf(tx)<{ number: number; at: Date }>`select number, made_at as at from knowledge_versions where area_id = ${tx.area} and base_id = ${base} and number = any(array(select jsonb_array_elements_text(${JSON.stringify(numbers)}::text::jsonb)::int))`)
  return new Map(rows.map(({ number, at }) => [number, at]))
}

/** The version that answered at this moment. When there was none yet, the first one that ever did. Null: none has. */
export async function versionAt(tx: AreaTx, base: string, at: Date): Promise<VersionRow | null> {
  const row = one(await sqlOf(tx)<RawVersion>`
    select ${versionColumns(tx)} from knowledge_versions where area_id = ${tx.area} and base_id = ${base} and answers_from is not null
    order by answers_from <= ${at} desc, case when answers_from <= ${at} then -number else number end limit 1`)
  return row && toVersion(row)
}

/** `versionAt` for each of these bases, in one question. A base in which no version has ever answered is not there. */
export async function versionsAt(tx: AreaTx, bases: readonly string[], at: Date): Promise<Map<string, VersionRow>> {
  if (bases.length === 0) return new Map()
  const rows = all(await sqlOf(tx)<RawVersion & { base: string }>`
    select ${versionColumns(tx)}, base_id as base from unnest(${words(tx, bases)}) a (asked) cross join lateral (
      select o.number as answered from knowledge_versions o where o.area_id = ${tx.area} and o.base_id = a.asked and o.answers_from is not null
      order by o.answers_from <= ${at} desc, case when o.answers_from <= ${at} then -o.number else o.number end limit 1) n
    join knowledge_versions on area_id = ${tx.area} and base_id = a.asked and number = n.answered`)
  return new Map(rows.map(({ base, ...row }) => [base, toVersion(row)]))
}

export interface StartOfWork {
  /** The run above all others. */
  id: string
  package: string
  startedAt: Date
}

/** When the work began to which this run belongs: a run that a step has started goes on with what the first one began with. Null: there is no such run. */
export async function startOfWork(tx: AreaTx, runId: string): Promise<StartOfWork | null> {
  return one(await sqlOf(tx)<StartOfWork>`
    with recursive up as (
      select id, parent_run_id, package, coalesce(started_at, created_at) as at from runs where area_id = ${tx.area} and id = ${runId}
      union all select r.id, r.parent_run_id, r.package, coalesce(r.started_at, r.created_at) from runs r join up on r.id = up.parent_run_id where r.area_id = ${tx.area}
    )
    select id, package, at as "startedAt" from up where parent_run_id is null`)
}

interface Decided {
  by: string
  at: Date
  note: string | null
}

/** From now on this version answers. `until`: agents may decide by it until this day. */
export async function letAnswer(tx: AreaTx, base: string, number: number, at: Date, approved: (Decided & { until: string }) | null = null): Promise<void> {
  const sql = sqlOf(tx)
  await sql`
    update knowledge_versions set answers_from = coalesce(answers_from, ${at}), decided_by = coalesce(${approved?.by ?? null}, decided_by), decided_at = coalesce(${approved?.at ?? null}::timestamptz, decided_at),
      note = coalesce(${approved?.note ?? null}, note), approved_until = coalesce(${approved?.until ?? null}::text::date, approved_until)
    where area_id = ${tx.area} and base_id = ${base} and number = ${number}`
  await sql`update knowledge_bases set in_use = greatest(in_use, ${number}::int), changed_at = ${at} where area_id = ${tx.area} and id = ${base}`
  await settleSteps(tx, base, at)
}

/** Agents do not decide by this version any more. It still answers. */
export async function withdrawApproval(tx: AreaTx, base: string, number: number, { by, at, note }: Decided): Promise<void> {
  await sqlOf(tx)`update knowledge_versions set approved_until = null, decided_by = ${by}, decided_at = ${at}, note = ${note} where area_id = ${tx.area} and base_id = ${base} and number = ${number}`
}

/** What waits for the owner never answers. How many versions that were. */
export async function refuseWaiting(tx: AreaTx, base: Pick<BaseRow, 'id' | 'inUse'>, { by, at, note }: Decided): Promise<number> {
  const refused = await sqlOf(tx)`
    update knowledge_versions set refused_at = ${at}, decided_by = ${by}, decided_at = ${at}, note = ${note}
    where area_id = ${tx.area} and base_id = ${base.id} and number > ${base.inUse} and answers_from is null and refused_at is null returning number`
  await settleSteps(tx, base.id, at)
  return refused.length
}

/**
 * The next version with the documents and the settings of an older one. `of` 0: with no document. The base has to be held. It answers only after
 * `letAnswer`. Null: the newest version has the same ones already.
 */
export async function makeVersionLike(tx: AreaTx, base: BaseRow, of: number, { what, madeBy, at }: { what: 'back' | 'refused'; madeBy: MadeBy; at: Date }): Promise<VersionRow | null> {
  const sql = sqlOf(tx)
  const next = base.latest + 1
  const closed = all(await sql<Moved>`
    update search_documents set editions = editions * int4multirange(int4range(null, ${next}::int))
    where area_id = ${tx.area} and shelf_id = ${base.shelf}::uuid and editions @> ${base.latest}::int and not editions @> ${of}::int returning name, title, parts, words`)
  const opened = all(await sql<Moved>`
    update search_documents set editions = editions + int4multirange(int4range(${next}::int, null))
    where area_id = ${tx.area} and shelf_id = ${base.shelf}::uuid and editions @> ${of}::int and not editions @> ${base.latest}::int returning name, title, parts, words`)
  const before = await getVersion(tx, base.id, of)
  const settings = before ? before.settings : base.settings
  // "refused" makes a version also when nothing is different: from it on, the next change builds on what answers
  if (closed.length + opened.length === 0 && what === 'back' && isSameSettings(settings, base.settings)) return null
  return addVersion(tx, { ...base, settings }, { what, backTo: what === 'back' ? of : null, madeBy, at }, { closed, opened })
}

/** The first version, with every document that stands on the shelf and in no version yet: for whoever has put them there itself. The base has to be held, and to have none. */
export async function openFirstVersion(tx: AreaTx, base: BaseRow, { madeBy, at }: { madeBy: MadeBy; at: Date }): Promise<VersionRow> {
  const first = base.latest + 1
  const opened = all(await sqlOf(tx)<Moved>`
    update search_documents set editions = int4multirange(int4range(${first}::int, null)), about = about || jsonb_build_object('version', ${String(first)}::text) where area_id = ${tx.area} and shelf_id = ${base.shelf}::uuid and isempty(editions)
    returning name, title, parts, words`)
  return addVersion(tx, base, { what: 'change', backTo: null, madeBy, at }, { closed: [], opened })
}

export interface Moved {
  name: string
  title: string
  parts: number
  words: number
}
/** Not the order of their fields, which PostgreSQL makes. */
const isSameSettings = (one: SearchSettings | null, other: SearchSettings | null): boolean => Bun.deepEquals(one, other)

/** `base.settings`: those of the next version. */
export async function addVersion(tx: AreaTx, base: BaseRow, { what, backTo, madeBy, at }: Pick<VersionRow, 'what' | 'backTo' | 'madeBy'> & { at: Date }, { closed, opened }: { closed: readonly Moved[]; opened: readonly Moved[] }): Promise<VersionRow> {
  const sql = sqlOf(tx)
  const number = base.latest + 1
  const names = new Set(closed.map(({ name }) => name))
  // documents that were only cut in another way say the same as before
  const isSame = what === 'settings'
  const changed = isSame ? 0 : opened.filter(({ name }) => names.has(name)).length
  const [added, removed] = isSame ? [0, 0] : [opened.length - changed, closed.length - changed]
  const isOpened = new Set(opened.map(({ name }) => name))
  const named = isSame ? [] : [
    ...opened.map(({ name, title }): NamedDocument => ({ name, title, what: names.has(name) ? 'changed' : 'added' })),
    ...closed.filter(({ name }) => !isOpened.has(name)).map(({ name, title }): NamedDocument => ({ name, title, what: 'removed' })),
  ].slice(0, NAMED)
  const sum = (field: 'parts' | 'words') => opened.reduce((n, one) => n + one[field], 0) - closed.reduce((n, one) => n + one[field], 0)
  const before = await getVersion(tx, base.id, base.latest)
  const row = one(await sql<RawVersion>`
    insert into knowledge_versions (area_id, base_id, number, what, back_to, added, changed, removed, documents, parts, words, named, made_as, made_by, made_at, settings)
    values (${tx.area}, ${base.id}, ${number}, ${what}, ${backTo}, ${added}, ${changed}, ${removed}, ${(before?.documents ?? 0) + added - removed}, ${Math.max(0, (before?.parts ?? 0) + sum('parts'))},
      ${Math.max(0, (before?.words ?? 0) + sum('words'))}, ${JSON.stringify(named)}::text::jsonb, ${madeBy.kind}, ${madeBy.id}, ${at}, ${settingsJson(base.settings)}::text::jsonb)
    returning ${versionColumns(tx)}`)!
  await sql`update knowledge_bases set latest = ${number}, changed_at = ${at}, settings = ${settingsJson(base.settings)}::text::jsonb where area_id = ${tx.area} and id = ${base.id}`
  return toVersion(row)
}

// --- Changes ----------------------------------------------------------------------------------------------------------------

/** Fields of a document as they were written: `{ "Valid from": ["2027-01-01"] }`. */
export type WrittenFields = Readonly<Record<string, readonly string[]>>

/** One document of a change. */
export type NewItem =
  | {
      what: 'put'
      /** It stays the same with a new text. */
      name: string
      title: string | null
      address: string | null
      changedOn: Date | null
      /** The day on which it was made where it comes from. Left out: what its file says of itself, else as it was. */
      madeOn?: Date | null
      /** When its file was last changed on the computer that it comes from. It counts when nothing else says when the document was changed. */
      fileChangedOn?: Date | null
      /** Of what keeps it up to date by itself. */
      source: string | null
      /** What that knows about it beside its file. */
      about?: SourceAbout | null
      /** Null: they stay as they are. `all`: whoever may search in the base. */
      readers: readonly string[] | 'all' | null
      /** What people or programs have said about it beside its text, as they wrote it. What its own head says comes to that. */
      fields: WrittenFields
      file: string
      /** The package that has brought it, and the run. Left out: a person, a program or a source has. */
      kept?: BroughtBy | null
    }
  | { what: 'remove'; name: string }

export interface ChangeRow {
  number: number
  madeBy: MadeBy
  madeAt: Date
  /** Null: some of its documents are still being read. */
  endedAt: Date | null
  /** The version that it has made. Null: not yet, or nothing was different. */
  version: number | null
  put: number
  removed: number
  same: number
  unreadable: number
  waiting: number
}
type RawChange = Omit<ChangeRow, 'madeBy'> & { madeAs: MadeBy['kind']; maker: string }
const toChange = ({ madeAs, maker, ...row }: RawChange): ChangeRow => ({ ...row, madeBy: { kind: madeAs, id: maker } })
const changeColumns = (tx: AreaTx) => partOf(tx)`
  c.number, c.made_as as "madeAs", c.made_by as maker, c.made_at as "madeAt", c.ended_at as "endedAt", c.version, c.put, c.removed, c.same, c.unreadable,
  (select count(*)::int from knowledge_items i where i.area_id = c.area_id and i.base_id = c.base_id and i.change = c.number and i.state = 'waiting') as waiting`

export interface LastSaid {
  title: string | null
  address: string | null
  /** What was said about it, without what its own head says. */
  fields: WrittenFields
  /** The number of the file with its newest text. Null: it has none. */
  file: string | null
  /** When it was changed where it comes from, and what keeps it up to date by itself. */
  changedOn: Date | null
  madeOn: Date | null
  /** Only while the file was not read yet: then it is in `changedOn`, or something else said it better. */
  fileChangedOn: Date | null
  source: string | null
  /** What that knows about it beside its file. */
  about: SourceAbout | null
  /** The package that has brought it, and the run. */
  kept: BroughtBy | null
}

/**
 * What documents are called, where their originals are, and what is known about them, as somebody has said it last: with the newest change below
 * `before` that is not in a version yet, or in the last version that had the document. A name that the base has never had is not among them.
 */
export async function lastOf(tx: AreaTx, base: Pick<BaseRow, 'id' | 'shelf'>, names: readonly string[], before: number | null = null): Promise<Map<string, LastSaid>> {
  if (names.length === 0) return new Map()
  const rows = all(await sqlOf(tx)<Omit<LastSaid, 'fields' | 'changedOn' | 'madeOn' | 'fileChangedOn' | 'about' | 'kept'> & { name: string; fields: string | null; changedOn: string | null; madeOn: string | null; fileChangedOn: string | null; about: string | null; kept: string | null }>`
    select n.name, coalesce(i.title, d.title) as title, case when i.change is null then d.address else i.address end as address, coalesce(i.fields, d.fields)::text as fields, coalesce(f.file, d.file) as file,
      coalesce(to_jsonb(f.changed_on)#>>'{}', case when f.file is null then d.changed end) as "changedOn", coalesce(to_jsonb(f.made_on)#>>'{}', d.made) as "madeOn", to_jsonb(f.file_changed_on)#>>'{}' as "fileChangedOn", coalesce(f.source, case when f.file is null then d.source end) as source,
      (case when f.file is null then d.page else f.about end)::text as about, (case when f.file is null then d.kept else f.kept end)::text as kept
    from jsonb_array_elements_text(${JSON.stringify(names)}::text::jsonb) n (name)
    left join lateral (
      select i.change, i.title, i.address, i.fields from knowledge_items i
      where i.area_id = ${tx.area} and i.base_id = ${base.id} and i.name = n.name and i.what = 'put' and (${before}::int is null or i.change < ${before}::int) order by i.change desc limit 1) i on true
    left join lateral (
      select i.file_id as file, i.changed_on, i.made_on, i.file_changed_on, i.source, i.about, i.kept from knowledge_items i
      where i.area_id = ${tx.area} and i.base_id = ${base.id} and i.name = n.name and i.state in ('waiting', 'read') and (${before}::int is null or i.change < ${before}::int) order by i.change desc limit 1) f on true
    left join lateral (
      select d.title, d.about->>'address' as address, d.about->'set' as fields, d.about->>'file' as file, d.about->>'changedAt' as changed, d.about->>'madeAt' as made, d.about->>'source' as source, d.about->'page' as page, d.about->'kept' as kept from search_documents d
      where d.area_id = ${tx.area} and d.shelf_id = ${base.shelf}::uuid and d.name = n.name and not isempty(d.editions) order by upper_inf(d.editions) desc, d.id desc limit 1) d on true
    where i.change is not null or d.title is not null`)
  return new Map(rows.map(({ name, fields, changedOn, madeOn, fileChangedOn, about, kept, ...said }) => [name, { ...said, fileChangedOn: fileChangedOn === null ? null : new Date(fileChangedOn), about: about === null ? null : (JSON.parse(about) as SourceAbout), kept: kept === null ? null : (JSON.parse(kept) as BroughtBy), changedOn: changedOn === null ? null : new Date(changedOn), madeOn: madeOn === null ? null : new Date(madeOn), fields: fields === null ? {} : (JSON.parse(fields) as WrittenFields) }]))
}

const FILES_AT_ONCE = 5_000
/**
 * Its files belong to the base from now on. Null: one of the files is not there any more, or belongs to something else. No name twice. `known`: files
 * that belong to these documents already, because only what is said about them is different now.
 */
export async function addChange(tx: AreaTx, base: string, madeBy: MadeBy, items: readonly NewItem[], at: Date, known: ReadonlySet<string> = new Set()): Promise<number | null> {
  const sql = sqlOf(tx)
  const files = items.flatMap((item) => (item.what === 'put' && !known.has(item.file) ? [item.file] : []))
  // a source brings tens of thousands at once. `any` of an array is fast also while the database knows nothing of the table yet: joined with a list, 10,000 took it 14 seconds
  for (let from = 0; from < files.length; from += FILES_AT_ONCE) {
    const some = files.slice(from, from + FILES_AT_ONCE)
    const taken = await sql`
      update files set base_id = ${base}, until = null where area_id = ${tx.area} and id = any(${words(tx, some)}) and run_id is null and base_id is null and state in ('waiting', 'ready') returning id`
    if (taken.length !== some.length) return null
  }
  const number = await beginChange(tx, base, madeBy, at)
  if (number === null) return null
  const rows = items.map((item) => {
    const row = { id: Bun.randomUUIDv7(), name: item.name, what: item.what, state: item.what === 'put' ? 'waiting' : 'remove' }
    if (item.what === 'remove') return row
    const { title, address, source, file, readers, changedOn, madeOn = null, fileChangedOn = null, fields, about = null, kept = null } = item
    return { ...row, title, address, source, file, fields, about, kept, changed: changedOn?.toISOString() ?? null, made: madeOn?.toISOString() ?? null, ofFile: fileChangedOn?.toISOString() ?? null, says: readers !== null, readers: readers === 'all' ? null : readers }
  })
  await sql`
    insert into knowledge_items (area_id, id, base_id, change, name, what, title, address, changed_on, made_on, file_changed_on, source, readers, says_readers, file_id, state, beside, added_at, fields, about, kept)
    select ${tx.area}, r.id, ${base}, ${number}, r.name, r.what, r.title, r.address, r.changed, r.made, r."ofFile", r.source, case when jsonb_typeof(r.readers) = 'array' then array(select jsonb_array_elements_text(r.readers)) end, coalesce(r.says, false), r.file, r.state, ${items.length}, ${at}, r.fields, r.about, r.kept
    from jsonb_to_recordset(${saveableJson(rows)}::text::jsonb) as r (fields jsonb, about jsonb, kept jsonb, id uuid, name text, what text, state text, title text, address text, source text, file text, changed timestamptz, made timestamptz, "ofFile" timestamptz, says boolean, readers jsonb)`
  return number
}

/** The number of the next change. Null: there is no such base. */
export async function beginChange(tx: AreaTx, base: string, madeBy: MadeBy, at: Date): Promise<number | null> {
  const sql = sqlOf(tx)
  const next = one(await sql<{ number: number }>`update knowledge_bases set changes = changes + 1 where area_id = ${tx.area} and id = ${base} returning changes as number`)
  if (!next) return null
  await sql`insert into knowledge_changes (area_id, base_id, number, made_as, made_by, made_at) values (${tx.area}, ${base}, ${next.number}, ${madeBy.kind}, ${madeBy.id}, ${at})`
  return next.number
}

export async function getChange(tx: AreaTx, base: string, number: number): Promise<ChangeRow | null> {
  const row = one(await sqlOf(tx)<RawChange>`select ${changeColumns(tx)} from knowledge_changes c where c.area_id = ${tx.area} and c.base_id = ${base} and c.number = ${number}`)
  return row && toChange(row)
}

/** The newest first, below `before`. */
export async function listChanges(tx: AreaTx, base: string, { before = null, limit }: { before?: number | null; limit?: number } = {}): Promise<ChangeRow[]> {
  return all(await sqlOf(tx)<RawChange>`
    select ${changeColumns(tx)} from knowledge_changes c where c.area_id = ${tx.area} and c.base_id = ${base} and (${before}::int is null or c.number < ${before}::int)
    order by c.number desc limit ${pageSize(limit, 200, 50)}`).map(toChange)
}

export interface ItemRow {
  id: string
  base: string
  change: number
  name: string
  title: string | null
  address: string | null
  changedOn: Date | null
  madeOn: Date | null
  fileChangedOn: Date | null
  source: string | null
  readers: string[] | null
  /** Null: from before documents had fields. */
  fields: WrittenFields | null
  about: SourceAbout | null
  kept: BroughtBy | null
  file: string
  /** With this one. More than one: a program has ended while it read this document. */
  tries: number
  /** Its text is found, and its pages that are pictures are recognised now. */
  pictures: boolean
}
type RawItem = Omit<ItemRow, 'readers' | 'fields' | 'about' | 'kept'> & { readers: string | null; fields: string | null; about: string | null; kept: string | null }
const toItem = ({ readers, fields, about, kept, ...row }: RawItem): ItemRow => ({ ...row, about: about === null ? null : (JSON.parse(about) as SourceAbout), kept: kept === null ? null : (JSON.parse(kept) as BroughtBy), fields: fields === null ? null : (JSON.parse(fields) as WrittenFields), readers: readers === null ? null : (JSON.parse(readers) as string[]) })
const itemColumns = (tx: AreaTx) => partOf(tx)`
  i.id::text as id, i.base_id as base, i.change, i.name, i.title, i.address, i.changed_on as "changedOn", i.made_on as "madeOn", i.file_changed_on as "fileChangedOn", i.source, to_jsonb(i.readers)::text as readers, i.fields::text as fields, i.about::text as about, i.kept::text as kept, i.file_id as file, i.tries, i.pictures`

/**
 * The next document that nobody has read, for `holder` until `until`: those of a small change first. What a program held when it ended comes again after that.
 * `pictures`: of those whose pages have to be recognised, which stand in a line of their own.
 */
export async function takeItem(tx: AreaTx, holder: string, now: Date, until: Date, { pictures = false } = {}): Promise<ItemRow | null> {
  const sql = sqlOf(tx)
  const next = one(await sql<{ id: string }>`
    select id::text as id from knowledge_items where area_id = ${tx.area} and state = 'waiting' and pictures = ${pictures} and (held_until is null or held_until <= ${now}) order by beside, added_at, id limit 1 for update skip locked`)
  if (!next) return null
  const row = one(await sql<RawItem>`
    update knowledge_items i set held_by = ${holder}, held_until = ${until}, tries = tries + 1 where i.area_id = ${tx.area} and i.id = ${next.id}::uuid returning ${itemColumns(tx)}`)
  return row && toItem(row)
}

/** False: another program has it now, or it was taken out. Then nothing of what was read may be written. */
export async function holdItem(tx: AreaTx, id: string, holder: string, until: Date): Promise<boolean> {
  return (await sqlOf(tx)`update knowledge_items set held_until = ${until} where area_id = ${tx.area} and id = ${id}::uuid and held_by = ${holder} and state = 'waiting' returning id`).length > 0
}

/** Gives back what this program holds. `counts`: it was no attempt, because the program ends or somebody pressed Stop. */
export async function letGoItems(tx: AreaTx, holder: string, id: string | null = null, until: Date | null = null): Promise<void> {
  await sqlOf(tx)`
    update knowledge_items set held_by = null, held_until = ${until}, tries = greatest(0, tries - 1) where area_id = ${tx.area} and held_by = ${holder} and state = 'waiting' and (${id}::uuid is null or id = ${id}::uuid)`
}

/** It has pages that are pictures, so it waits in the other line. Coming here was no attempt. */
export async function itemHasPictures(tx: AreaTx, id: string, holder: string): Promise<void> {
  await sqlOf(tx)`
    update knowledge_items set pictures = true, held_by = null, held_until = null, tries = greatest(0, tries - 1) where area_id = ${tx.area} and id = ${id}::uuid and held_by = ${holder} and state = 'waiting'`
}

/**
 * Nobody can read it before more is found on its pages, which can take until the next day. So it goes on in a change of its own, and the others of its change
 * answer without it. One that a run has brought stays with the others of its step, because the step has one result.
 */
export async function itemWaitsBehind(tx: AreaTx, { id, base, change, name, source, kept }: Pick<ItemRow, 'id' | 'base' | 'change' | 'name' | 'source' | 'kept'>, holder: string, until: Date, at: Date): Promise<void> {
  const sql = sqlOf(tx)
  const isAlone = one(await sql`select 1 from knowledge_items where area_id = ${tx.area} and base_id = ${base} and change = ${change} and id <> ${id}::uuid limit 1`) === null
  const own = isAlone || kept !== null ? null : await beginChange(tx, base, (await getChange(tx, base, change))!.madeBy, at)
  const moved = await sql`
    update knowledge_items set change = ${own ?? change}, behind = true, held_by = null, held_until = ${until}, tries = greatest(0, tries - 1) where area_id = ${tx.area} and id = ${id}::uuid and held_by = ${holder} and state = 'waiting' returning id`
  if (moved.length > 0 && own !== null && source !== null) await sql`update knowledge_source_pages set change = ${own} where area_id = ${tx.area} and source_id = case when ${source}::text ~ '^[0-9a-f-]{36}$' then ${source}::text::uuid end and address = ${name} and change = ${change}`
}

/** A page of it is recognised and kept, so the attempts begin anew. False: another program has it now, or it was taken out. */
export async function itemWentOn(tx: AreaTx, id: string, holder: string): Promise<boolean> {
  return (await sqlOf(tx)`update knowledge_items set tries = 1 where area_id = ${tx.area} and id = ${id}::uuid and held_by = ${holder} and state = 'waiting' returning id`).length > 0
}

/** Its text stands on the shelf as this document. */
export async function itemRead(tx: AreaTx, id: string, document: string): Promise<void> {
  await sqlOf(tx)`update knowledge_items set state = 'read', document_id = ${document}::uuid, held_by = null, held_until = null where area_id = ${tx.area} and id = ${id}::uuid`
}

/** Nobody can read it, for this reason. Its file goes. */
export async function itemUnreadable(tx: AreaTx, base: Pick<BaseRow, 'id' | 'shelf'>, { id, name, file }: Pick<ItemRow, 'id' | 'name' | 'file'>, why: string): Promise<void> {
  await sqlOf(tx)`update knowledge_items set state = 'unreadable', why = ${why}, held_by = null, held_until = null where area_id = ${tx.area} and id = ${id}::uuid`
  await forgetFiles(tx, base, [{ name, file }])
}

/** Bases with a change of which every document is read, or that takes documents out. */
export async function listBasesToFinish(tx: AreaTx): Promise<string[]> {
  return all(await sqlOf(tx)<{ base: string }>`
    select distinct c.base_id as base from knowledge_changes c where c.area_id = ${tx.area} and c.ended_at is null
      and not exists (select 1 from knowledge_items i where i.area_id = c.area_id and i.base_id = c.base_id and i.change = c.number and i.state = 'waiting') order by 1`).map(({ base }) => base)
}

/** The oldest change that can end now. One waits for an older one that has a document with the same name: the one that came later wins. The base has to be held. */
async function nextToFinish(tx: AreaTx, base: string): Promise<RawChange | null> {
  return one(await sqlOf(tx)<RawChange>`
    select ${changeColumns(tx)} from knowledge_changes c where c.area_id = ${tx.area} and c.base_id = ${base} and c.ended_at is null
      and not exists (select 1 from knowledge_items i where i.area_id = c.area_id and i.base_id = c.base_id and i.change = c.number and i.state = 'waiting')
      -- from each document of the older ones by the index of the names: right after thousands came, PostgreSQL would compare all with all
      and not exists (
        select 1 from knowledge_changes b cross join lateral (select o.name from knowledge_items o where o.area_id = b.area_id and o.base_id = b.base_id and o.change = b.number and not o.behind offset 0) o
          cross join lateral (select 1 from knowledge_items i where i.area_id = b.area_id and i.base_id = b.base_id and i.name = o.name and i.change = c.number limit 1) i
        where b.area_id = c.area_id and b.base_id = c.base_id and b.number < c.number and b.ended_at is null)
    order by c.number limit 1`)
}

export interface EndedChange {
  change: ChangeRow
  /** Null: nothing was different. */
  version: VersionRow | null
}

interface ItemOnShelf {
  name: string
  state: 'read' | 'unreadable' | 'remove'
  /** Why nobody could read it. */
  why: string | null
  saysReaders: boolean
  readers: string | null
  file: string | null
  /** Its new text, and the one that stands there under this name until now. */
  document: string | null
  before: string | null
  isSame: boolean
  /** The one that stands there was read with an older reading. */
  isBehind: boolean
}

/** Ends the next change of which every document is read, in one step: its documents are in the next version. Null: there is none. The base has to be held. */
export async function finishChange(tx: AreaTx, base: BaseRow, at: Date): Promise<EndedChange | null> {
  const sql = sqlOf(tx)
  await readAgain(tx, base)
  const change = await nextToFinish(tx, base.id)
  if (!change) return null
  const next = base.latest + 1
  const onShelf = partOf(tx)`area_id = ${tx.area} and shelf_id = ${base.shelf}::uuid`

  const aboutIt = partOf(tx)`jsonb_build_array(d.about->'address', coalesce(d.about->'fields', '{}'), coalesce(d.about->'set', '{}'), d.about->'source', d.about#>'{page,mark}')`
  // each document is looked up by itself: right after thousands came, PostgreSQL believes that the shelf is empty, and would go through all of it for each one
  const items = all(await sql<ItemOnShelf>`
    select i.name, i.state, i.why, i.says_readers as "saysReaders", to_jsonb(i.readers)::text as readers, i.file_id as file, n.id::text as document, o.id::text as before,
      coalesce(o.digest = n.digest and o.title = n.title and o.said is not distinct from n.said and o.cut = n.cut and (i.made_on is null or o.made is not distinct from i.made_on), false) as "isSame",
      coalesce(o.reading < n.reading and n.reading = ${READING}, false) as "isBehind"
    from knowledge_items i
    left join lateral (select d.id, d.digest, d.title, d.cut, d.reading, ${aboutIt} as said from search_documents d where d.area_id = i.area_id and d.id = i.document_id limit 1) n on i.state = 'read'
    left join lateral (
      select d.id, d.digest, d.title, d.cut, d.reading, (d.about->>'madeAt')::timestamptz as made, ${aboutIt} as said from search_documents d
      where d.area_id = i.area_id and d.shelf_id = ${base.shelf}::uuid and d.name = i.name and d.editions @> ${base.latest}::int limit 1) o on true
    where i.area_id = ${tx.area} and i.base_id = ${base.id} and i.change = ${change.number}`)
  const read = items.flatMap(({ document, ...item }) => (item.state === 'read' && document !== null ? [{ ...item, document }] : []))

  // who may read a document is so for all of its versions, from now on. Nobody said it: as before, also for one that was taken out and comes back
  const said = Map.groupBy(items.filter(({ state, saysReaders }) => saysReaders && state !== 'remove'), ({ readers }) => readers)
  for (const [readers, those] of said) {
    const now = readers === null ? partOf(tx)`null::text[]` : words(tx, JSON.parse(readers) as string[])
    await sql`update search_documents set readers = ${now} where ${onShelf} and name = any(${words(tx, those.map(({ name }) => name))}) and readers is distinct from ${now}`
  }
  if (said.size > 0) await ownIndexesAreBehind(tx, base.shelf)
  const unsaid = read.filter(({ saysReaders }) => !saysReaders).map(({ document }) => document)
  if (unsaid.length > 0)
    await sql`
      update search_documents d set readers = (
        select l.readers from search_documents l where l.area_id = d.area_id and l.shelf_id = d.shelf_id and l.name = d.name and not isempty(l.editions) order by upper_inf(l.editions) desc, l.id desc limit 1)
      where d.area_id = ${tx.area} and d.id = any(${ids(tx, unsaid)})`

  // the same text under the same name is nothing new
  const same = read.filter(({ isSame }) => isSame)
  await partsAreOfNow(tx, same.flatMap(({ before, isBehind }) => (before !== null && isBehind ? [before] : [])))
  await deleteDocuments(tx, same.map(({ document }) => document))
  const fresh = read.filter(({ isSame }) => !isSame)
  const old = [...fresh, ...items.filter(({ state }) => state === 'remove')].flatMap(({ before }) => (before === null ? [] : [before]))

  const closed = all(await sql<Moved>`
    update search_documents set editions = editions * int4multirange(int4range(null, ${next}::int)) where area_id = ${tx.area} and id = any(${ids(tx, old)}) returning name, title, parts, words`)
  const opened = all(await sql<Moved>`
    update search_documents set editions = int4multirange(int4range(${next}::int, null)), about = about || jsonb_build_object('version', ${String(next)}::text)
    where area_id = ${tx.area} and id = any(${ids(tx, fresh.map(({ document }) => document))}) returning name, title, parts, words`)
  const version = closed.length + opened.length === 0 ? null : await addVersion(tx, base, { what: 'change', backTo: null, madeBy: toChange(change).madeBy, at }, { closed, opened })

  await sql`
    update knowledge_changes set ended_at = ${at}, version = ${version?.number ?? null}, put = ${items.filter(({ state }) => state !== 'remove').length}, unreadable = ${items.filter(({ state }) => state === 'unreadable').length},
      same = ${same.length}, removed = ${version?.removed ?? 0}
    where area_id = ${tx.area} and base_id = ${base.id} and number = ${change.number}`
  // one that nobody could read stands in the list until it comes again or is taken out. The older ones are found by the index of the names, one after another
  const older = all(await sql<{ name: string; file: string | null }>`
    delete from knowledge_items where area_id = ${tx.area} and id = any(array(
      select o.id from knowledge_items i
        cross join lateral (select o.id from knowledge_items o where o.area_id = i.area_id and o.base_id = i.base_id and o.name = i.name and o.change < i.change offset 0) o
      where i.area_id = ${tx.area} and i.base_id = ${base.id} and i.change = ${change.number})) returning name, case when state = 'waiting' then file_id end as file`)
  await sql`delete from knowledge_items where area_id = ${tx.area} and base_id = ${base.id} and change = ${change.number} and state <> 'unreadable'`
  await forgetFiles(tx, base, [...same, ...older])
  await stepIsRead(tx, base.id, change.number, { version: version?.number ?? null, unreadable: items.flatMap(({ name, state, why }) => (state === 'unreadable' ? [{ name, why: why! }] : [])) })
  await settleSteps(tx, base.id, at)
  return { change: (await getChange(tx, base.id, change.number))!, version }
}

/** Changes that wait to end with a text that was cut as it was before, because there are other settings since: these documents are read once more. */
async function readAgain(tx: AreaTx, base: BaseRow): Promise<void> {
  const others = all(await sqlOf(tx)<{ item: string; document: string }>`
    select i.id::text as item, d.id::text as document from knowledge_items i cross join lateral (select d.id, d.cut from search_documents d where d.area_id = i.area_id and d.id = i.document_id limit 1) d
    where i.area_id = ${tx.area} and i.base_id = ${base.id} and i.state = 'read' and d.cut <> ${cutOf(base.settings)}`)
  if (others.length === 0) return
  await sqlOf(tx)`update knowledge_items set state = 'waiting', document_id = null, tries = 0 where area_id = ${tx.area} and id = any(${ids(tx, others.map(({ item }) => item))})`
  await deleteDocuments(tx, others.map(({ document }) => document))
}

/**
 * Files of documents that are gone. One stays that still has a document or waits to be read: a document that was cut in another way, or that only got
 * other fields, has the file of the one before. All of these have its name.
 */
async function forgetFiles(tx: AreaTx, base: Pick<BaseRow, 'id' | 'shelf'>, files: ReadonlyArray<{ name: string; file: string | null }>): Promise<void> {
  const those = files.flatMap(({ name, file }) => (file === null ? [] : [{ name, file }]))
  if (those.length === 0) return
  // two looks into an index for each file, whatever PostgreSQL believes about the size of the shelf
  const unused = all(await sqlOf(tx)<{ file: string }>`
    select k.file from jsonb_to_recordset(${JSON.stringify(those)}::text::jsonb) as k (name text, file text)
    where (select d.id from search_documents d where d.area_id = ${tx.area} and d.shelf_id = ${base.shelf}::uuid and d.name = k.name and d.about->>'file' = k.file limit 1) is null
      and (select i.id from knowledge_items i where i.area_id = ${tx.area} and i.base_id = ${base.id} and i.name = k.name and i.file_id = k.file and i.state in ('waiting', 'read') limit 1) is null`)
  if (unused.length > 0) await letFilesGo(tx, partOf(tx)`id = any(${words(tx, unused.map(({ file }) => file))})`)
}

export interface UnreadableRow {
  name: string
  title: string | null
  why: string
  change: number
  at: Date
  /** An older text of the same document is there, and is found as before. */
  isThere: boolean
}

/** The documents that nobody could read, by their names. */
export async function listUnreadable(tx: AreaTx, { id, shelf, latest }: Pick<BaseRow, 'id' | 'shelf' | 'latest'>, { after = null, limit, readerThere = null }: { after?: string | null; limit?: number; /** One that has the rights of another system only when this one may read it there. */ readerThere?: readonly string[] | null } = {}): Promise<UnreadableRow[]> {
  return all(await sqlOf(tx)<UnreadableRow>`
    select i.name, i.title, i.why, i.change, i.at, exists (select 1 from search_documents d where d.area_id = ${tx.area} and d.shelf_id = ${shelf}::uuid and d.name = i.name and d.editions @> ${latest}::int) as "isThere"
    from (
      select distinct on (name) name, title, why, change, added_at as at from knowledge_items
      where area_id = ${tx.area} and base_id = ${id} and state = 'unreadable' and (${after}::text is null or name > ${after}::text) ${readerThere === null ? partOf(tx)`` : partOf(tx)`and ${isSeenBy(tx, partOf(tx)`readers`, readerThere)}`} order by name, change desc limit ${pageSize(limit, 200, 50)}) i
    order by i.name`)
}

/** Somebody has read that these could not be read. Null: all of them. What stands in the base stays as it is. */
export async function forgetUnreadable(tx: AreaTx, base: string, name: string | null): Promise<void> {
  await sqlOf(tx)`delete from knowledge_items where area_id = ${tx.area} and base_id = ${base} and state = 'unreadable' and (${name}::text is null or name = ${name}::text)`
}

// --- Documents --------------------------------------------------------------------------------------------------------------

/** What an answer names of a document of a base, as it lies beside its parts (`search_documents.about`). */
export type AboutBaseDocument = SaidOfDocument & {
  /** When it was made where it comes from. Left out: nobody has said it, and neither has its file. */
  madeAt?: string
  /** Of what keeps it up to date by itself. Left out: a person or a program has brought it. */
  page?: SourceAbout
  /** The workflow that has brought this text. Left out: a person, a program or a source has. */
  kept?: BroughtBy
  /**
   * What a program has recognised in its pictures (KBS-10). `pages`: how many, and `on` names them for a PDF. `certainty`: how sure it was, from 0 to 100.
   * Left out: nothing.
   */
  recognised?: { pages: number; on: number[]; words: number; unsure: number; certainty: number }
}
interface SaidOfDocument extends JsonObject {
  /** Where a person finds the original. Null: nobody said it. */
  address: string | null
  /** When it was changed where it comes from. */
  changedAt: string | null
  /** The version of the base in which this text came. */
  version: string
  notes: string[]
  /** The same in codes, for people in their own language (`NoteCode`). Null: it was read before there were any, or its area reads files in the simple way. */
  noticed: Array<{ code: string; count: number }> | null
  /** Something of its file is not in its text. */
  isInPart: boolean
  /** The number of its file. Null: it came without one. */
  file: string | null
  type: string
  bytes: number
  source: string | null
  /** Everything that is known about it beside its text, as it was written. */
  fields: Record<string, string[]>
  /** Those of them that somebody has said, and not its own head. */
  set: Record<string, string[]>
}

/** What a source knows about a document beside its file: it has made this file out of a page. */
export interface SourceAbout extends JsonObject {
  /** Of everything that makes the document. The next reading brings it again only when this is another one. */
  mark: string
  /** What of the page is not in the text, as in `AboutBaseDocument`. */
  notes: string[]
  noticed: Array<{ code: string; count: number }>
  /** By the place of a part, the name in the page that leads to it (`address#name`). */
  anchors: Record<string, string>
  /** What looks like an order to a model (`OrderMark`). */
  marks: string[]
}

export interface BaseDocumentRow {
  id: string
  name: string
  title: string
  about: AboutBaseDocument
  parts: number
  words: number
  /** `role:hr`, `person:<id>`. Null: whoever may search in the base. */
  readers: string[] | null
}

/** One document as it is in a version. Null: it is not there, or this reader may not read it. */
export async function getBaseDocument(tx: AreaTx, shelf: string, { name, edition, reader = null }: { name: string; edition: number; reader?: readonly string[] | null }): Promise<BaseDocumentRow | null> {
  const row = one(await sqlOf(tx)<RawDocument>`
    select ${documentColumns(tx)} from search_documents d
    where d.area_id = ${tx.area} and d.shelf_id = ${shelf}::uuid and d.name = ${name} and d.editions @> ${edition}::int and (${reader === null} or d.readers is null or d.readers && ${words(tx, reader ?? [])})`)
  return row && toDocument(row)
}

/**
 * The document of a base that is made of this file, and in which version somebody opens it: in the one that answers, or else in the newest of the others.
 * `mayChange`: also in one that has never answered. `name`: as it was found before; without it, all documents of the base are looked through. Null: it is in none.
 */
export async function documentOfFile(
  tx: AreaTx, base: Pick<BaseRow, 'id' | 'shelf' | 'inUse' | 'startsAfter'>, file: string, { name = null, mayChange }: { name?: string | null; mayChange: boolean },
): Promise<{ name: string; edition: number } | null> {
  return one(await sqlOf(tx)<{ name: string; edition: number }>`
    select d.name, v.number as edition from search_documents d
    join knowledge_versions v on v.area_id = d.area_id and v.base_id = ${base.id} and d.editions @> v.number and v.number > ${base.startsAfter} and not v.is_gone and (${mayChange}::boolean or v.answers_from is not null)
    where d.area_id = ${tx.area} and d.shelf_id = ${base.shelf}::uuid and (${name}::text is null or d.name = ${name}::text) and d.about->>'file' = ${file}
    order by v.number = ${base.inUse} desc, v.number desc limit 1`)
}

/** Who may read this document from now on, in every version. False: there is none with this name. */
export async function setReaders(tx: AreaTx, shelf: string, name: string, readers: readonly string[] | null): Promise<boolean> {
  await ownIndexesAreBehind(tx, shelf)
  return (await sqlOf(tx)`
    update search_documents set readers = ${readers === null ? partOf(tx)`null` : words(tx, readers)} where area_id = ${tx.area} and shelf_id = ${shelf}::uuid and name = ${name} returning id`).length > 0
}

/**
 * Every version in which this document stood is left without it, also the one that answers, and nothing names it any more. `ofCase`: only the texts that a
 * case has brought. How many texts of it there were, with those that nobody has read yet, or could read.
 */
export async function eraseDocument(tx: AreaTx, base: Pick<BaseRow, 'id' | 'shelf'>, name: string, { ofCase = null }: { ofCase?: string | null } = {}): Promise<number> {
  const sql = sqlOf(tx)
  const isIts = (kept: ReturnType<ReturnType<typeof partOf>>) => partOf(tx)`(${ofCase}::text is null or ${kept} = ${ofCase}::text)`
  const gone = all(await sql<{ id: string; file: string | null }>`
    select id::text as id, about->>'file' as file from search_documents where area_id = ${tx.area} and shelf_id = ${base.shelf}::uuid and name = ${name} and ${isIts(partOf(tx)`about#>>'{kept,case}'`)}`)
  await sql`
    update knowledge_versions v set documents = v.documents - 1, parts = v.parts - d.parts, words = v.words - d.words
    from search_documents d where d.area_id = ${tx.area} and d.shelf_id = ${base.shelf}::uuid and d.name = ${name} and v.area_id = d.area_id and v.base_id = ${base.id} and d.editions @> v.number and ${isIts(partOf(tx)`d.about#>>'{kept,case}'`)}`
  const named = await thingsOfDocuments(tx, gone.map(({ id }) => id))
  await deleteDocuments(tx, gone.map(({ id }) => id))
  if (named.length > 0) await dropThings(tx, base.id, named)
  await ownIndexesAreBehind(tx, base.shelf)
  const brought = all(await sql<{ file: string | null; state: string }>`delete from knowledge_items where area_id = ${tx.area} and base_id = ${base.id} and name = ${name} and what = 'put' and ${isIts(partOf(tx)`kept->>'case'`)} returning file_id as file, state`)
  await forgetFiles(tx, base, [...gone, ...brought].map(({ file }) => ({ name, file })))
  // a text of somebody else has the same name, and is still there
  const isLeft = ofCase !== null && (await sql`select 1 from search_documents where area_id = ${tx.area} and shelf_id = ${base.shelf}::uuid and name = ${name} limit 1`).length > 0
  if (!isLeft) await sql`
    update knowledge_versions v set named = coalesce((select jsonb_agg(n) from jsonb_array_elements(v.named) n where n->>'name' <> ${name}), '[]')
    where area_id = ${tx.area} and base_id = ${base.id} and named @> ${JSON.stringify([{ name }])}::text::jsonb`
  // of those that were read already there is a document, too
  return gone.length + brought.filter(({ state }) => state !== 'read').length
}

/** Takes every text that a case has brought out of the bases, also out of the versions of before. Of each base, how many. */
export async function eraseDocumentsOfCase(tx: AreaTx, caseId: string, at: Date): Promise<Array<{ base: string; texts: number }>> {
  const erased: Array<{ base: string; texts: number }> = []
  const documents = Map.groupBy(await listDocumentsOfCase(tx, caseId, MOST_OF_CASE), ({ base }) => base)
  for (const [id, all] of [...documents].toSorted(([a], [b]) => (a < b ? -1 : 1))) {
    const base = await getBase(tx, id, { holds: true })
    if (!base) continue
    let texts = 0
    for (const { name } of all) {
      texts += await eraseDocument(tx, base, name, { ofCase: caseId })
      // the marks have its text
      await forgetMarksOf(tx, id, name, at)
    }
    if (texts > 0) erased.push({ base: id, texts })
  }
  return erased
}
/** More than all cases have. */
const MOST_OF_CASE = 1_000_000

/** When the oldest run began that is still open. Null: none is. */
export async function startOfOldestRun(tx: AreaTx): Promise<Date | null> {
  return one(await sqlOf(tx)<{ at: Date | null }>`select min(started_at) as at from runs where area_id = ${tx.area} and ended_at is null`)?.at ?? null
}

/**
 * Versions that stopped answering before `since`, and that no open run began with (`oldestRun`), lose the documents that no younger version has.
 * The base has to be held. How many versions.
 */
export async function forgetOldVersions(tx: AreaTx, base: BaseRow, since: Date, oldestRun: Date | null): Promise<number> {
  const sql = sqlOf(tx)
  let first = base.inUse
  for (const at of oldestRun ? [since, oldestRun] : [since]) first = Math.min(first, (await versionAt(tx, base.id, at))?.number ?? 0)
  const old = await sql`
    update knowledge_versions set is_gone = true where area_id = ${tx.area} and base_id = ${base.id} and number < ${first} and not is_gone returning number`
  if (old.length === 0) return 0
  const gone = all(await sql<{ id: string; name: string; file: string | null }>`
    select id::text as id, name, about->>'file' as file from search_documents
    where area_id = ${tx.area} and shelf_id = ${base.shelf}::uuid and not isempty(editions) and not editions && int4multirange(int4range(${first}::int, null))`)
  await deleteDocuments(tx, gone.map(({ id }) => id))
  await ownIndexesAreBehind(tx, base.shelf)
  await forgetFiles(tx, base, gone)
  return old.length
}
