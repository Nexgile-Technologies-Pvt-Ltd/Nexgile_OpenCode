/**
 * What somebody has written of a danger: "the lamp has burnt my daughter's hand" (#2215, docs/agents/danger-in-a-letter.md). Found by a program, and open until a
 * person looks after it or says that it is none, and before others until it is done. The sentences and the sender lie encrypted with the key of the case, and go with it.
 */
import type { Danger } from '@nexgile/agent-spec/danger'
import { all, type AreaTx, one, pageSize, partOf, sqlOf } from './internal.ts'
import { type LetterFile, letterFile, letterFileOf, type RawLetterFile } from './letter-files.ts'
import type { CameBy } from './person-requests.ts'

export const DANGER_STATES = ['open', 'looked_after', 'done', 'none'] as const
export type DangerState = (typeof DANGER_STATES)[number]

export interface DangerReportRow {
  id: string
  kinds: Danger[]
  cameAt: Date
  cameBy: Extract<CameBy, 'email' | 'page'>
  caseId: string
  runId: string
  /** Null: the data of its case is deleted. */
  said: Uint8Array | null
  state: DangerState
  /** What whoever looks after it has done, encrypted in the same way. */
  note: Uint8Array | null
  decidedBy: string | null
  decidedAt: Date | null
  foundAt: Date
  /** Of its run. */
  package: string
  workflow: string
  /** In whose name that run works. Null: nobody's. */
  forPerson: string | null
  /** The attached file in which the letter stands. Null: the words of the mail or the form itself say it. */
  file: LetterFile | null
}
type Raw = Omit<DangerReportRow, 'file'> & RawLetterFile
const rowOf = ({ inFile, fileName, ...row }: Raw): DangerReportRow => ({ ...row, file: letterFile({ inFile, fileName }), said: row.said && new Uint8Array(row.said), note: row.note && new Uint8Array(row.note) })
const columns = (tx: AreaTx) => partOf(tx)`
  d.id::text as id, d.kinds, d.came_at as "cameAt", d.came_by as "cameBy", d.case_id as "caseId", d.run_id as "runId", d.said, d.state, d.note, d.decided_by as "decidedBy", d.decided_at as "decidedAt", d.found_at as "foundAt",
  r.package, r.workflow, (select s.for_person from starts s where s.area_id = d.area_id and s.run_id = d.run_id) as "forPerson", ${letterFileOf(tx, 'd')}`
const withRuns = (tx: AreaTx) => partOf(tx)`danger_reports d join runs r on r.area_id = d.area_id and r.id = d.run_id`
const listOf = (tx: AreaTx, all: readonly string[]) => partOf(tx)`array(select jsonb_array_elements_text(${JSON.stringify(all)}::text::jsonb))`

/** Which work has the letter before it. */
export interface DangerPlace {
  runId: string
  caseId: string
  /** The answer of a system in which the letter stood. Left out: the run began with it, or it was said in a conversation. */
  readIn?: string
  /** Where letters of others stood beside it: digests of who wrote this one and of its numbers, and the same of the others. Left out: whatever rests on it is about it. */
  among?: { names: readonly string[]; others: readonly string[] } | null
}
export interface NewDangerReport extends Pick<DangerReportRow, 'id' | 'kinds' | 'cameAt' | 'cameBy' | 'foundAt'> {
  said: Uint8Array
  /** Digests of whoever has written it, the one of the current key first. Empty: the letter does not say. */
  senders: readonly string[]
  /** The same of its sentences. */
  words: readonly string[]
  place: DangerPlace
  /** The number of the file in which the letter stands. `mail`: where the mail was read with which it came, and who has sent it: what that one says already is no second report. */
  file?: { id: string; mail?: { runId: string; readIn: string; senders: readonly string[] } }
}

/** In an attached letter often stands once more what its mail says, in other words. Among the mails of many people only the one of whoever has sent the letter is that mail. */
function withMail(tx: AreaTx, kinds: readonly string[], mail: NonNullable<NewDangerReport['file']>['mail']): ReturnType<ReturnType<typeof partOf>> {
  const part = partOf(tx)
  if (!mail) return part``
  const { runId, readIn, senders } = mail
  return part`or (state in ('open', 'looked_after') and kinds @> ${listOf(tx, kinds)} and (sender = any(${listOf(tx, senders)}) or (${readIn === ''} and (sender is null or ${senders.length === 0})))
    and exists (select 1 from danger_places p where p.area_id = d.area_id and p.report = d.id and p.run_id = ${runId} and p.read_in = ${readIn}))`
}

/** `isNew`: a person has to look at it. `isWithPeople`: they have it, and nobody has said that it is none. The same letter in another case, or read once more, is no second one. */
export async function addDangerReport(tx: AreaTx, { id, kinds, cameAt, cameBy, foundAt, said, senders, words, place, file }: NewDangerReport): Promise<{ isNew: boolean; isWithPeople: boolean }> {
  const sql = sqlOf(tx)
  // two runs that are given the same letter at one time find each other
  await sql`select pg_advisory_xact_lock(hashtextextended(${`danger ${tx.area} ${words.at(-1)!}`}, 0))`
  const same = one(await sql<{ id: string; state: DangerState }>`
    select id::text as id, state from danger_reports d where area_id = ${tx.area} and ((words = any(${listOf(tx, words)}) and (sender = any(${listOf(tx, senders)}) or (case_id = ${place.caseId} and (sender is null or ${senders.length === 0})))) ${withMail(tx, kinds, file?.mail)})
    order by came_at, id limit 1 for update`)
  if (same) await sql`update danger_reports set came_at = least(came_at, ${cameAt}::timestamptz), sender = coalesce(sender, ${senders[0] ?? null}) where area_id = ${tx.area} and id = ${same.id}::uuid and (came_at > ${cameAt} or (sender is null and ${senders.length > 0}))`
  else {
    await sql`
      insert into danger_reports (area_id, id, kinds, came_at, came_by, sender, words, case_id, run_id, said, found_at, in_file)
      values (${tx.area}, ${id}::uuid, ${listOf(tx, kinds)}, ${cameAt}, ${cameBy}, ${senders[0] ?? null}, ${words[0]!}, ${place.caseId}, ${place.runId}, ${said}, ${foundAt}, ${file?.id ?? null})`
  }
  await sql`
    insert into danger_places (area_id, report, run_id, case_id, read_in, names, others) values (${tx.area}, ${same?.id ?? id}::uuid, ${place.runId}, ${place.caseId}, ${place.readIn ?? ''}, ${place.among ? listOf(tx, place.among.names) : null}, ${place.among ? listOf(tx, place.among.others) : null})
    on conflict (area_id, report, run_id, read_in) do nothing`
  return { isNew: !same, isWithPeople: same?.state !== 'none' }
}

/** A new run answers the same message in place of this one. */
export async function giveDangerReportsTo(tx: AreaTx, { from, to }: { from: string; to: string }): Promise<void> {
  const sql = sqlOf(tx)
  await sql`insert into danger_places (area_id, report, run_id, case_id, read_in) select area_id, report, ${to}, case_id, '' from danger_places where area_id = ${tx.area} and run_id = ${from} and read_in = '' on conflict do nothing`
  await sql`update danger_reports set run_id = ${to} where area_id = ${tx.area} and run_id = ${from}`
}

export interface DangerNear { id: string; kinds: Danger[] }
/**
 * What this work has of it before it, until somebody says that it is done or none: in what its run, or a run above it or before it, was given or has read, and in
 * what was said before in its case. `readIn`: of what was read, only these answers. Where letters of others stood beside it, `names` says whom and what this
 * work is about.
 */
export async function listDangerNear(tx: AreaTx, { runId, caseId, readIn = null, names }: { runId: string; caseId: string; readIn?: readonly string[] | null; names: readonly string[] }): Promise<DangerNear[]> {
  const part = partOf(tx)
  return all(await sqlOf(tx)<DangerNear>`
    with recursive above as (
      select id, parent_run_id, repeats_run_id from runs where area_id = ${tx.area} and id = ${runId}
      union select r.id, r.parent_run_id, r.repeats_run_id from runs r join above a on r.area_id = ${tx.area} and r.id in (a.parent_run_id, a.repeats_run_id))
    select d.id::text as id, d.kinds from danger_reports d where d.area_id = ${tx.area} and d.state in ('open', 'looked_after') and exists (
      select 1 from danger_places p where p.area_id = ${tx.area} and p.report = d.id
        and ((p.read_in = '' and p.case_id = ${caseId}) or (p.run_id in (select id from above) ${readIn === null ? part`` : part`and (p.read_in = '' or p.read_in = any(${listOf(tx, readIn)}))`}))
        and (p.names is null or p.names && ${listOf(tx, names)} or not p.others && ${listOf(tx, names)}))
    order by d.came_at, d.id limit 20`)
}

export interface DangerReportsAsked {
  state: DangerState
  /** Behind this one: of those that are open the oldest letter stands in front, of the others the newest. */
  after?: { at: Date; id: string } | null
  limit?: number
}
export async function listDangerReports(tx: AreaTx, { state, after = null, limit }: DangerReportsAsked): Promise<DangerReportRow[]> {
  const part = partOf(tx)
  const isOpen = state === 'open'
  const behind = after === null ? part`` : isOpen ? part`and (d.came_at, d.id) > (${after.at}::timestamptz, ${after.id}::text::uuid)` : part`and (d.came_at, d.id) < (${after.at}::timestamptz, ${after.id}::text::uuid)`
  return all(await sqlOf(tx)<Raw>`
    select ${columns(tx)} from ${withRuns(tx)} where d.area_id = ${tx.area} and d.state = ${state} ${behind}
    order by ${isOpen ? part`d.came_at, d.id` : part`d.came_at desc, d.id desc`} limit ${pageSize(limit, 201)}`).map(rowOf)
}

export async function listDangerReportsOf(tx: AreaTx, ids: readonly string[]): Promise<DangerReportRow[]> {
  if (ids.length === 0) return []
  return all(await sqlOf(tx)<Raw>`select ${columns(tx)} from ${withRuns(tx)} where d.area_id = ${tx.area} and d.id::text = any(${listOf(tx, ids)}) order by d.came_at, d.id`).map(rowOf)
}

export async function countOpenDangers(tx: AreaTx): Promise<number> {
  return one(await sqlOf(tx)<{ open: number }>`select count(*)::int as open from danger_reports where area_id = ${tx.area} and state = 'open'`)!.open
}

export async function getDangerReport(tx: AreaTx, id: string, { hold = false }: { hold?: boolean } = {}): Promise<DangerReportRow | null> {
  const part = partOf(tx)
  const found = one(await sqlOf(tx)<Raw>`select ${columns(tx)} from ${withRuns(tx)} where d.area_id = ${tx.area} and d.id = ${id}::uuid ${hold ? part`for no key update of d` : part``}`)
  return found && rowOf(found)
}

/** The caller holds the row. */
export async function decideDangerReport(tx: AreaTx, id: string, { state, note, by }: { state: DangerState; note: Uint8Array | null; by: string }, at: Date): Promise<void> {
  const isOpen = state === 'open'
  await sqlOf(tx)`update danger_reports set state = ${state}, note = ${note}, decided_by = ${isOpen ? null : by}, decided_at = ${isOpen ? null : at} where area_id = ${tx.area} and id = ${id}::uuid`
}

/** Those that are done or none, and somebody has said so (`decided`) before then: by now no letter of that time is read once more. And those that nobody can read any more, after a longer time. Gives how many went. */
export async function deleteOldDangerReports(tx: AreaTx, { decided, gone }: { decided: Date; gone: Date }): Promise<number> {
  return (await sqlOf(tx)`delete from danger_reports where area_id = ${tx.area} and ((state in ('done', 'none') and decided_at < ${decided}) or (said is null and found_at < ${gone})) returning id`).length
}

export interface DangerNotReadRow { package: string; reason: string; by: string; at: Date }
/** Packages whose letters are not read for it. */
export async function listDangerNotRead(tx: AreaTx): Promise<DangerNotReadRow[]> {
  return all(await sqlOf(tx)<DangerNotReadRow>`select package, reason, by_person as by, at from danger_not_read where area_id = ${tx.area} order by package`)
}
export async function isDangerRead(tx: AreaTx, pkg: string): Promise<boolean> {
  return one(await sqlOf(tx)`select 1 from danger_not_read where area_id = ${tx.area} and package = ${pkg}`) === null
}
/** False: it was so already. */
export async function leaveOutOfDanger(tx: AreaTx, { package: pkg, reason, by, at }: DangerNotReadRow): Promise<boolean> {
  return (await sqlOf(tx)`insert into danger_not_read (area_id, package, reason, by_person, at) values (${tx.area}, ${pkg}, ${reason}, ${by}, ${at}) on conflict do nothing returning package`).length > 0
}
export async function readForDangerAgain(tx: AreaTx, pkg: string): Promise<boolean> {
  return (await sqlOf(tx)`delete from danger_not_read where area_id = ${tx.area} and package = ${pkg} returning package`).length > 0
}
