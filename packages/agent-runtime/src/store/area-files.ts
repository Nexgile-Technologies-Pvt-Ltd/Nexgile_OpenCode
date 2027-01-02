/**
 * All files of an area in one list (FIL-7): those that came in or were written here (`files`), and those that people gave with an answer
 * (`question_files`). Here is also what deletes some of them after their case is over, and what a hold on a case keeps from every deletion.
 */
import { type KindWord, KIND_WORDS, typesOfWord } from '@nexgile/agent-spec/file-kinds'
import type { AiShare } from '@nexgile/agent-spec/ai-mark'
import { lookedForIn } from '@nexgile/agent-spec/signs'
import { CONTENT_SHAPES, type ContentKind } from '../contracts/index.ts'
import { spelled } from '../ledger/key.ts'
import { isCalled } from './called.ts'
import type { FileGiver, FileState } from './files.ts'
import { holdWorkOfCase } from './inbox.ts'
import { all, one, pageSize, partOf, sqlOf, type AreaTx } from './internal.ts'
import { isElsewhere } from './linked-files.ts'
import type { LegalHold } from './memory-seen.ts'
import { OUTSIDE } from './outside.ts'
import { keepsAllAfterRestore } from './recovery.ts'

/** What somebody looks for. Everything that is not there counts for nothing. */
export interface AreaFilesFilter {
  /** None but these. */
  ids?: readonly string[]
  /** Letters of its name, the beginning of the key of its case or of what the case is about, or letters of the name of the person who gave it. */
  search?: string
  kind?: KindWord
  /** `came`: somebody or a system brought it. `written`: an agent or a workflow made it here. */
  origin?: 'came' | 'written'
  /** It has been here since before this time. */
  before?: Date
  /** `held`: its case has to stay for a legal case. `personal`: an agent has read it, and the checks of the content found personal data in it. `bank`: the same with numbers of accounts and cards. */
  only?: 'held' | 'personal' | 'bank'
  /** The SHA-256 of its bytes: somebody has a file in their hand and asks where it is here. */
  digest?: string
  /** What a file says about itself (`AiMark.file`): every version of the one that it names, for a copy that was changed since. docs/agents/written-by-ai.md */
  mark?: string
}

/** The kinds of the checks that say something about somebody's money. */
export const BANK_KINDS = ['iban', 'card', 'bank_code'] as const satisfies readonly ContentKind[]
/** Those that say something about somebody. A key says nothing about a person, and what an area looks for itself can be anything. */
export const PERSONAL_KINDS: readonly ContentKind[] = CONTENT_SHAPES.filter((kind) => kind !== 'secret')

/** The last file of a page. */
export interface AreaFilesAfter {
  addedAt: Date
  id: string
}

export interface AreaFile {
  id: string
  /** `question`: a person gave it with an answer. */
  question: string | null
  /** `gone`: it is being deleted. */
  state: FileState
  /** Null: the name is deleted already. */
  name: string | null
  type: string
  size: number
  addedAt: Date
  givenBy: FileGiver
  /** Of an answer: the person has no account here. */
  isOutside: boolean
  field: string | null
  step: string | null
  template: string | null
  /** A picture that a model has made for an agent (FIL-6). */
  isDrawn: boolean
  /** What the file says about itself (`AiMark`): words of a model stand in it. Null: it says nothing. */
  aiWords: AiShare | null
  /** Its bytes are not here: how people call the system in which it lies. */
  staysIn: string | null
  runId: string | null
  caseId: string | null
  /** Null: there is no case, or its key is deleted. */
  caseKey: string | null
  package: string | null
  workflow: string | null
  /** Somebody tried a draft in Studio with it. */
  isTry: boolean
  /** The knowledge base that has it. */
  baseId: string | null
  baseTitle: string | null
  /** Of one that nobody has used yet: when it goes. */
  until: Date | null
  /** When the last run of its case ended. Null: there is no case, or it is not over. */
  endedAt: Date | null
  /** When its own run ended, with whose record it goes. */
  runEndedAt: Date | null
  /** For so many days its package wants it to be kept after that. */
  packageDays: number | null
  isHeld: boolean
  personal: ContentKind[]
  /** In so many other cases of the area lies a file with the same bytes. `SAME_COUNTED`: in so many or more. */
  sameElsewhere: number
}

const NAMED_TYPES = KIND_WORDS.flatMap(typesOfWord)
/** Of the other cases with the same file, so many are counted: the logo of a company can lie in each of a hundred thousand cases, and the list has fifty files. */
const SAME_COUNTED = 100
const exact = (types: readonly string[]): string[] => types.filter((type) => !type.endsWith('*'))
const beginnings = (types: readonly string[]): string[] => types.filter((type) => type.endsWith('*')).map((type) => type.slice(0, -1))

/** Two tables with the same names of columns, so far as somebody can look for them. Each way of the search finds the newest of a page by itself. */
function waysTo(tx: AreaTx, filter: AreaFilesFilter, after: AreaFilesAfter | null, table: 'files' | 'answers') {
  const part = partOf(tx)
  const { ids, search, kind, origin, before, only, digest, mark } = filter
  const isOne = (types: readonly string[]) => part`(f.type = any(array(select jsonb_array_elements_text(${JSON.stringify(exact(types))}::text::jsonb))) or exists (select 1 from jsonb_array_elements_text(${JSON.stringify(beginnings(types))}::text::jsonb) b (start) where f.type ^@ b.start))`
  // as `wordOfType` says it: a type of text that has no word of its own, such as text/calendar, is a text
  const isOfKind = kind === undefined ? null : kind === 'other' ? part`not ${isOne([...NAMED_TYPES, 'text/*'])}` : kind === 'text' ? part`(${isOne(typesOfWord(kind))} or (f.type ^@ 'text/' and not ${isOne(NAMED_TYPES)}))` : isOne(typesOfWord(kind))
  const isFile = table === 'files'
  const fit = part`f.area_id = ${tx.area}
    ${ids ? part`and f.id = any(array(select jsonb_array_elements_text(${JSON.stringify(ids)}::text::jsonb)))` : part``}
    ${after ? part`and (f.added_at, f.id) < (${after.addedAt}, ${after.id})` : part``}
    ${before ? part`and f.added_at < ${before}` : part``}
    ${digest ? part`and f.digest = ${digest}` : part``}
    ${mark ? (isFile ? part`and f.ai_mark = ${mark}` : part`and false`) : part``}
    ${isOfKind ? part`and ${isOfKind}` : part``}
    ${origin === undefined ? part`` : isFile ? (origin === 'written' ? part`and f.given_as in ('agent', 'workflow')` : part`and f.given_as not in ('agent', 'workflow')`) : origin === 'written' ? part`and false` : part``}
    ${only === 'personal' ? part`and f.personal is not null` : only === 'bank' ? part`and f.personal && ${`{${BANK_KINDS.join(',')}}`}::text[]` : part``}`
  // what somebody has only put into the form of an answer belongs to nobody else yet
  const from = isFile ? part`files f` : part`question_files f join questions q on q.area_id = f.area_id and q.id = f.question_id and q.state <> 'open' join runs r on r.area_id = q.area_id and r.id = q.run_id`
  const caseOf = isFile ? part`f.case_id` : part`r.case_id`
  const held = only === 'held' ? part`and ${caseOf} = any(array(select target from legal_holds where area_id = ${tx.area} and kind = 'case' and ended_at is null))` : part``
  if (search === undefined) return [part`from ${from} where ${fit} ${held}`]
  const text = spelled(search)
  const looked = lookedForIn(search)
  const person = isFile ? part`f.given_as = 'person' and f.given_by` : part`f.person_id <> ${OUTSIDE} and f.person_id`
  return [
    part`from ${from} where ${fit} ${held} and f.search_name ~ ${looked}`,
    part`from ${from} join cases c on c.area_id = f.area_id and c.id = ${caseOf} where ${fit} ${held} and c.search_key ^@ lower(${text})`,
    isFile
      ? part`from files f join runs s on s.area_id = f.area_id and s.id = f.run_id where ${fit} ${held} and s.search_subject ^@ lower(${text})`
      : part`from ${from} where ${fit} ${held} and r.search_subject ^@ lower(${text})`,
    part`from ${from} where ${fit} ${held} and ${person} = any(array(select p.id from people p where ${isCalled(tx, search, { byAddress: false })} limit 1000))`,
  ]
}

/** A page of the files of an area, the newest first. */
export async function listAreaFiles(tx: AreaTx, filter: AreaFilesFilter, page: { after?: AreaFilesAfter | null; limit?: number } = {}): Promise<AreaFile[]> {
  const part = partOf(tx)
  const limit = pageSize(page.limit, 1000)
  const each = [...waysTo(tx, filter, page.after ?? null, 'files'), ...waysTo(tx, filter, page.after ?? null, 'answers')]
    .map((way) => part`(select f.id, f.added_at ${way} order by f.added_at desc, f.id desc limit ${limit})`)
  const found = each.reduce((left, right) => part`${left} union ${right}`)
  const ids = all(await sqlOf(tx)<{ id: string }>`select id from (${found}) found order by added_at desc, id desc limit ${limit}`).map(({ id }) => id)
  return getAreaFiles(tx, ids)
}

/** How many files fit, and how much room they take here. It reads all of them, or their index: so ask once, and not with each page. */
export async function countAreaFiles(tx: AreaTx, filter: AreaFilesFilter): Promise<{ files: number; bytes: number }> {
  const part = partOf(tx)
  const [files, answers] = [waysTo(tx, filter, null, 'files'), waysTo(tx, filter, null, 'answers')]
  const sql = sqlOf(tx)
  if (filter.search === undefined) {
    // the few that lie elsewhere are taken off afterwards, so that the sum of all needs nothing but an index
    const counts = [...[...files, ...answers].map((way) => part`select count(*) as files, sum(f.size) as bytes ${way}`), ...files.map((way) => part`select 0 as files, -sum(f.size) as bytes ${way} and ${isElsewhere(tx)}`)].reduce((left, right) => part`${left} union all ${right}`)
    return one(await sql<{ files: number; bytes: number }>`select coalesce(sum(files), 0)::float8 as files, coalesce(sum(bytes), 0)::float8 as bytes from (${counts}) both_tables`)!
  }
  // several ways can find the same file
  const found = [...files.map((way) => part`select f.id, case when ${isElsewhere(tx)} then 0 else f.size end as size ${way}`), ...answers.map((way) => part`select f.id, f.size ${way}`)].reduce((left, right) => part`${left} union ${right}`)
  return one(await sql<{ files: number; bytes: number }>`select count(*)::float8 as files, coalesce(sum(size), 0)::float8 as bytes from (${found}) found`)!
}

interface Row extends Omit<AreaFile, 'givenBy' | 'personal'> {
  givenAs: FileGiver['kind']
  giver: string
  personal: string | null
}

/** These files, in this order. One that is not there is left out. */
export async function getAreaFiles(tx: AreaTx, ids: readonly string[]): Promise<AreaFile[]> {
  if (ids.length === 0) return []
  const sql = sqlOf(tx)
  const rows = await sql<Row>`
    with wanted as materialized (select id, place from jsonb_array_elements_text(${JSON.stringify(ids)}::text::jsonb) with ordinality as w (id, place)), found as materialized (
      select w.place, f.id, null as question, f.state, f.name, f.type, f.size, f.digest, f.added_at, f.given_as, f.given_by, false as is_outside, f.field, f.step, f.template, f.drawn is not null as is_drawn, f.ai_words, f.run_id, f.case_id, f.base_id, f.until, f.personal
      from wanted w join files f on f.area_id = ${tx.area} and f.id = w.id
      union all
      select w.place, f.id, f.question_id, f.state, f.name, f.type, f.size, f.digest, f.added_at, 'person', f.person_id, f.outside_id is not null, f.field, null, null, false, null, q.run_id, r.case_id, null, null, f.personal
      from wanted w join question_files f on f.area_id = ${tx.area} and f.id = w.id join questions q on q.area_id = f.area_id and q.id = f.question_id join runs r on r.area_id = q.area_id and r.id = q.run_id
    )
    select f.id, f.question, f.state, case when f.name <> '[deleted]' or f.state <> 'gone' then f.name end as name, f.type, f.size::float8 as size, f.added_at as "addedAt", f.given_as as "givenAs", f.given_by as giver, f.is_outside as "isOutside",
      f.field, f.step, f.template, f.is_drawn as "isDrawn", f.ai_words as "aiWords", (select k.title from linked_files k where k.area_id = ${tx.area} and k.file_id = f.id and k.stays) as "staysIn", f.run_id as "runId", f.case_id as "caseId", case when c.data_key_destroyed_at is null then c.key end as "caseKey", r.package, r.workflow, coalesce(c.is_try, false) as "isTry", f.base_id as "baseId", b.title as "baseTitle",
      f.until, ends.at as "endedAt", r.ended_at as "runEndedAt", l.keep_files_days as "packageDays", f.case_id is not null and case_is_held(${tx.area}, f.case_id) as "isHeld", to_jsonb(f.personal)::text as personal, twins.count::int as "sameElsewhere"
    from found f
      left join runs r on r.area_id = ${tx.area} and r.id = f.run_id
      left join releases l on l.area_id = ${tx.area} and l.id = r.release_id
      left join cases c on c.area_id = ${tx.area} and c.id = f.case_id
      left join knowledge_bases b on b.area_id = ${tx.area} and b.id = f.base_id
      left join lateral (select case when bool_and(o.ended_at is not null) then max(o.ended_at) end as at from runs o where o.area_id = ${tx.area} and o.case_id = f.case_id) ends on true
      left join lateral (select count(*) as count from (select distinct t.case_id from files t where t.area_id = ${tx.area} and t.digest = f.digest and t.case_id is distinct from f.case_id and t.case_id is not null and t.state <> 'gone' limit ${SAME_COUNTED}) others) twins on true
    order by f.place`
  return all(rows).map(({ givenAs, giver, personal, ...row }) => ({ ...row, givenBy: { kind: givenAs, id: giver }, personal: personal === null ? [] : (JSON.parse(personal) as ContentKind[]) }))
}

/** Notes what the checks of the content found in a file, beside what they found before. */
export async function noteFoundInFile(tx: AreaTx, id: string, kinds: readonly ContentKind[]): Promise<void> {
  if (kinds.length === 0) return
  const sql = sqlOf(tx)
  const found = JSON.stringify(kinds)
  await sql`
    update files set personal = array(select distinct k from unnest(coalesce(personal, '{}') || array(select jsonb_array_elements_text(${found}::text::jsonb))) k order by k)
    where area_id = ${tx.area} and id = ${id} and state <> 'gone' and not coalesce(personal, '{}') @> array(select jsonb_array_elements_text(${found}::text::jsonb))`
  await sql`
    update question_files set personal = array(select distinct k from unnest(coalesce(personal, '{}') || array(select jsonb_array_elements_text(${found}::text::jsonb))) k order by k)
    where area_id = ${tx.area} and id = ${id} and state <> 'gone' and not coalesce(personal, '{}') @> array(select jsonb_array_elements_text(${found}::text::jsonb))`
}

// ── deleting ─────────────────────────────────────────────────────────────────

/**
 * Whether files of this case may be deleted now. `open`: a run is not over, or nobody knows yet what became of an action. `forgotten`: its data or
 * the record of its last run is gone, and its files with it. `endedAt`: the end of its last run. The transaction then holds the case and its runs, so
 * nothing of it begins meanwhile, and nobody puts a hold on it.
 */
export async function holdCaseToDelete(tx: AreaTx, caseId: string): Promise<{ state: 'free' | 'open' | 'held' | 'try' | 'forgotten'; endedAt: Date | null }> {
  const sql = sqlOf(tx)
  // in the order in which everybody takes them who deletes something of a case: `forgetCase`. Nothing is held when a run is not over, and then it is open, also when that run ends in this moment
  const isOver = await holdWorkOfCase(tx, caseId)
  if (isOver) {
    await sql`select id from runs where area_id = ${tx.area} and case_id = ${caseId} order by id for update`
    await sql`select id from cases where area_id = ${tx.area} and id = ${caseId} for update`
  }
  const row = one(await sql<{ isForgotten: boolean; isTry: boolean; isHeld: boolean; isOpen: boolean; endedAt: Date | null }>`
    select data_key_destroyed_at is not null as "isForgotten", is_try as "isTry", case_is_held(area_id, id) as "isHeld", (select max(ended_at) from runs r where r.area_id = c.area_id and r.case_id = c.id) as "endedAt",
      exists (select 1 from runs r where r.area_id = c.area_id and r.case_id = c.id and r.ended_at is null)
        or exists (select 1 from runs r join action_attempts a on a.area_id = r.area_id and a.run_id = r.id where r.area_id = c.area_id and r.case_id = c.id and a.ended_at is null) as "isOpen"
    from cases c where area_id = ${tx.area} and id = ${caseId}`)
  const state = !row || row.isForgotten ? 'forgotten' : row.isHeld ? 'held' : row.isTry ? 'try' : row.isOpen || !isOver ? 'open' : 'free'
  return { state, endedAt: row?.endedAt ?? null }
}

export interface DeletedFile {
  id: string
  runId: string
  name: string
  size: number
  /** It went because this one was deleted: it is a PDF that was made of it. */
  with: string | null
}

/**
 * Deletes files of one case, with the PDFs that were made of them, and gives those that were still there. From now on nobody can open them. The rows stay until the bytes are
 * gone (`forgetGoneFiles`), and what was read on their pages goes at once. The caller holds the case (`holdCaseToDelete`).
 */
export async function dropFilesOfCase(tx: AreaTx, caseId: string, ids: readonly string[]): Promise<DeletedFile[]> {
  const sql = sqlOf(tx)
  const files = all(await sql<DeletedFile>`
    with recursive of_these as (
      select f.id, null::text as "with" from files f where f.area_id = ${tx.area} and f.id = any(array(select jsonb_array_elements_text(${JSON.stringify(ids)}::text::jsonb)))
      union
      select p.id, t.id from of_these t join files p on p.area_id = ${tx.area} and p.made_from = t.id
    ), once as (select id, min("with") filter (where id <> all(array(select jsonb_array_elements_text(${JSON.stringify(ids)}::text::jsonb)))) as "with" from of_these group by id)
    update files f set state = 'gone', digest = null, data_key = null, key_id = null, finding = null, personal = null from once o
    where f.area_id = ${tx.area} and f.id = o.id and f.case_id = ${caseId} and f.state <> 'gone'
    returning f.id, f.run_id as "runId", f.name, f.size::float8 as size, o."with"`)
  const answers = all(await sql<DeletedFile>`
    update question_files f set state = 'gone', personal = null from questions q join runs r on r.area_id = q.area_id and r.id = q.run_id
    where f.area_id = ${tx.area} and f.id = any(array(select jsonb_array_elements_text(${JSON.stringify(ids)}::text::jsonb))) and q.area_id = f.area_id and q.id = f.question_id and r.case_id = ${caseId} and f.state <> 'gone'
    returning f.id, q.run_id as "runId", f.name, f.size::float8 as size, null::text as "with"`)
  const gone = [...files, ...answers].sort((a, b) => (a.runId === b.runId ? (a.id < b.id ? -1 : 1) : a.runId < b.runId ? -1 : 1))
  if (gone.length === 0) return []
  await sql`delete from file_links where area_id = ${tx.area} and file_id = any(array(select jsonb_array_elements_text(${JSON.stringify(gone.map(({ id }) => id))}::text::jsonb)))`
  // what went to a worker and came back from it stays there for an hour
  await sql`delete from worker_calls where area_id = ${tx.area} and run_id = any(array(select id from runs where area_id = ${tx.area} and case_id = ${caseId}))`
  return gone
}

/** The runs of a case, of which the engine keeps what their steps gave: the text of a file too. */
export async function listRunsOfCase(tx: AreaTx, caseId: string): Promise<Array<{ runId: string; releaseDigest: string; isRecordThere: boolean }>> {
  return all(await sqlOf(tx)<{ runId: string; releaseDigest: string; isRecordThere: boolean }>`
    select r.id as "runId", l.digest as "releaseDigest", r.record_deleted_by is null as "isRecordThere" from runs r join releases l on l.area_id = r.area_id and l.id = r.release_id
    where r.area_id = ${tx.area} and r.case_id = ${caseId} order by r.id`)
}

/** For how many days after the end of a case its files stay now, and from which moment on another time holds. Null days: as long as the record. */
export interface FileTime {
  days: number | null
  next: { days: number; from: Date } | null
}

/** What the record of the area says about it, the newest first: everything of the last week, and the last one before. */
export async function listFileDays(tx: AreaTx, since: Date): Promise<Array<{ days: number | null; at: Date }>> {
  return all(await sqlOf(tx)<{ days: number | null; at: Date }>`
    (select (details ->> 'days')::int as days, at, number from area_events where area_id = ${tx.area} and type = 'files.days_set' and at > ${since} order by number desc limit 1000)
    union all
    (select (details ->> 'days')::int, at, number from area_events where area_id = ${tx.area} and type = 'files.days_set' and at <= ${since} order by number desc limit 1)
    order by number desc`).map(({ days, at }) => ({ days, at }))
}

/**
 * Cases with files whose time is over, the oldest files first, with those files. `areaDays`: what the area says; a package can only ask for less. Not
 * those of cases that are open, held or tries.
 */
export async function listFilesPastTime(tx: AreaTx, { now, areaDays, limit = 100 }: { now: Date; areaDays: number | null; limit?: number }): Promise<Array<{ caseId: string; days: number; files: string[] }>> {
  const sql = sqlOf(tx)
  const least = one(await sql<{ days: number | null }>`select least(min(keep_files_days), ${areaDays}::int) as days from releases where area_id = ${tx.area} and (keep_files_days is not null or ${areaDays}::int is not null)`)?.days ?? areaDays
  if (least === null || (await keepsAllAfterRestore(tx))) return []
  // no file is younger than the end of its case, so of a young one nobody has to ask more
  const before = new Date(now.getTime() - least * DAY_MS)
  const part = partOf(tx)
  const isOver = part`least(l.keep_files_days, ${areaDays}::int) is not null and not c.is_try and c.data_key_destroyed_at is null and not case_is_held(c.area_id, c.id)
      and not exists (select 1 from runs o where o.area_id = c.area_id and o.case_id = c.id and (o.ended_at is null or o.ended_at > ${now}::timestamptz - least(l.keep_files_days, ${areaDays}::int) * interval '24 hours'))
      and not exists (select 1 from runs o join action_attempts a on a.area_id = o.area_id and a.run_id = o.id where o.area_id = c.area_id and o.case_id = c.id and a.ended_at is null)`
  const rows = await sql<{ caseId: string; days: number; files: string }>`
    select "caseId", min(days)::int as days, jsonb_agg(id order by id)::text as files from (
      (select f.id, c.id as "caseId", least(l.keep_files_days, ${areaDays}::int) as days, f.added_at
        from files f join runs r on r.area_id = f.area_id and r.id = f.run_id join releases l on l.area_id = r.area_id and l.id = r.release_id join cases c on c.area_id = f.area_id and c.id = f.case_id
        where f.area_id = ${tx.area} and f.added_at < ${before} and f.state <> 'gone' and ${isOver} order by f.added_at limit 1000)
      union all
      (select f.id, c.id, least(l.keep_files_days, ${areaDays}::int), f.added_at
        from question_files f join questions q on q.area_id = f.area_id and q.id = f.question_id join runs r on r.area_id = q.area_id and r.id = q.run_id join releases l on l.area_id = r.area_id and l.id = r.release_id join cases c on c.area_id = r.area_id and c.id = r.case_id
        where f.area_id = ${tx.area} and f.added_at < ${before} and f.state <> 'gone' and ${isOver} order by f.added_at limit 1000)
    ) due group by "caseId" order by min(added_at), "caseId" limit ${pageSize(limit, 1000)}`
  return all(rows).map(({ files, ...row }) => ({ ...row, files: JSON.parse(files) as string[] }))
}
const DAY_MS = 86_400_000

/** Files with an answer whose bytes have to go, after the file `after`. `isShared`: another file of the same run has the same bytes, and is still there. */
export async function listGoneAnswerFiles(tx: AreaTx, page: { after?: string; limit?: number } = {}): Promise<Array<{ id: string; runId: string; digest: string; isShared: boolean }>> {
  return all(await sqlOf(tx)<{ id: string; runId: string; digest: string; isShared: boolean }>`
    select f.id, q.run_id as "runId", f.digest, exists (
      select 1 from questions p join question_files o on o.area_id = p.area_id and o.question_id = p.id where p.area_id = q.area_id and p.run_id = q.run_id and o.digest = f.digest and o.state <> 'gone') as "isShared"
    from question_files f join questions q on q.area_id = f.area_id and q.id = f.question_id where f.area_id = ${tx.area} and f.state = 'gone' and f.id > ${page.after ?? ''} order by f.id limit ${pageSize(page.limit, 1000, 200)}`)
}

/** After its bytes have gone. */
export async function forgetAnswerFile(tx: AreaTx, id: string): Promise<void> {
  await sqlOf(tx)`delete from question_files where area_id = ${tx.area} and id = ${id} and state = 'gone'`
}

// ── holds ────────────────────────────────────────────────────────────────────

/** A hold on a case or on what an agent remembers, with what it is on in words. */
export interface ListedHold extends LegalHold {
  /** The key of the case. Null: it is deleted, or this is a memory: whom that is about can be a value that the area hides. */
  about: string | null
  /** The newest run of the case. */
  runId: string | null
  package: string | null
  /** How many files it keeps. */
  files: number
}

/** The holds that stand now, the newest first. */
export async function listLegalHolds(tx: AreaTx, page: { limit?: number } = {}): Promise<ListedHold[]> {
  return all(await sqlOf(tx)<ListedHold>`
    select h.id, h.kind, h.target, h.reason, h.person, h.at, case when c.data_key_destroyed_at is null then c.key end as about, c.run_id as "runId", coalesce(c.package, nullif(m.package, '')) as package, (
        (select count(*) from files f where f.area_id = h.area_id and f.case_id = c.id and f.state <> 'gone')
        + (select count(*) from runs r join questions q on q.area_id = r.area_id and q.run_id = r.id join question_files f on f.area_id = q.area_id and f.question_id = q.id where r.area_id = h.area_id and r.case_id = c.id and f.state <> 'gone')
      )::int as files
    from legal_holds h left join cases c on h.kind = 'case' and c.area_id = h.area_id and c.id = h.target left join agent_memories m on h.kind = 'memory' and m.area_id = h.area_id and m.id = h.target
    where h.area_id = ${tx.area} and h.ended_at is null order by h.at desc, h.id desc limit ${pageSize(page.limit, 1000, 200)}`)
}

/** A hold that stands now, by its number. The transaction holds it. */
export async function holdLegalHold(tx: AreaTx, id: string): Promise<LegalHold | null> {
  return one(await sqlOf(tx)<LegalHold>`select id, kind, target, reason, person, at from legal_holds where area_id = ${tx.area} and id = ${id} and ended_at is null for update`)
}

/** The case to be held. The transaction has its row, so whoever deletes something of it comes before or after. Null: there is none, or its data is gone, or it is a try, which goes after 30 days. */
export async function takeCaseToHold(tx: AreaTx, caseId: string): Promise<{ key: string; package: string } | null> {
  return one(await sqlOf(tx)<{ key: string; package: string }>`select key, package from cases where area_id = ${tx.area} and id = ${caseId} and data_key_destroyed_at is null and not is_try for update`)
}

/** Whether nothing of this case may be deleted. */
export async function isCaseHeld(tx: AreaTx, caseId: string): Promise<boolean> {
  return one(await sqlOf(tx)<{ is: boolean }>`select case_is_held(${tx.area}, ${caseId}) as is`)!.is
}

/** The names of the files that a held case keeps, the oldest first. */
export async function namesOfHeldFiles(tx: AreaTx, caseId: string, limit?: number): Promise<string[]> {
  const rows = await sqlOf(tx)<{ name: string }>`
    select name from (
      select f.name, f.added_at, f.id from files f where f.area_id = ${tx.area} and f.case_id = ${caseId} and f.state <> 'gone'
      union all
      select f.name, f.added_at, f.id from runs r join questions q on q.area_id = r.area_id and q.run_id = r.id join question_files f on f.area_id = q.area_id and f.question_id = q.id where r.area_id = ${tx.area} and r.case_id = ${caseId} and f.state <> 'gone'
    ) both_tables order by added_at, id limit ${pageSize(limit, 1000, 100)}`
  return rows.map(({ name }) => name)
}
