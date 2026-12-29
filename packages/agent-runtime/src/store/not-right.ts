/** Answers out of tables that somebody found wrong, one line for each number and table of the business map that they rested on (DAT-6, #2008). */
import { all, sqlOf, type AreaTx } from './internal.ts'
import { saveableJson } from './saveable.ts'
import type { EntryName, Told } from './sources.ts'

/** What was wrong: the number itself, the time that it is about, or which rows count. */
export const WRONG_ANSWERS = ['number', 'time', 'rows'] as const
export type WrongAnswer = (typeof WRONG_ANSWERS)[number]

export interface AskedEntry extends EntryName {
  title: string
  /** A role, or `person:` and a name. */
  owner: string
}
export interface OwnerToTell { owner: string; messageId: string }

/**
 * Keeps what a person said about the answer of a run. The lines of before go, unless they say the same: whoever has looked at one does not have to do
 * it again because a word was added. Answers with the owners who hear of it now: as long as one has not looked at an entry, they are not told twice.
 */
export async function putNotRight(tx: AreaTx, { runId, personId, wrong, entries, at }: { runId: string; personId: string; wrong: WrongAnswer; entries: readonly AskedEntry[]; at: Date }): Promise<OwnerToTell[]> {
  const sql = sqlOf(tx)
  await sql`delete from answers_not_right where area_id = ${tx.area} and run_id = ${runId} and person_id = ${personId} and wrong <> ${wrong}`
  const messages = new Map([...new Set(entries.map(({ owner }) => owner))].map((owner) => [owner, Bun.randomUUIDv7()]))
  const rows = entries.map((entry) => ({ ...entry, message: messages.get(entry.owner)! }))
  const told = all(await sql<{ owner: string }>`
    insert into answers_not_right (area_id, run_id, person_id, package, entry, title, owner, wrong, at, message_id)
    select ${tx.area}, ${runId}, ${personId}, r.package, r.entry, r.title, r.owner, ${wrong}, ${at},
      case when not exists (select 1 from answers_not_right o where o.area_id = ${tx.area} and o.package = r.package and o.entry = r.entry and o.owner = r.owner and o.seen_at is null and o.message_id is not null) then r.message end
    from jsonb_to_recordset(${saveableJson(rows)}::text::jsonb) as r (package text, entry text, title text, owner text, message text)
    on conflict do nothing returning case when message_id is not null then owner end as owner`)
  return [...new Set(told.flatMap(({ owner }) => owner ?? []))].map((owner) => ({ owner, messageId: messages.get(owner)! }))
}

/** What no owner has looked at yet, by the email that said it. Without one there was nobody to tell. */
export async function listNotRightTold(tx: AreaTx): Promise<Told[]> {
  return all(await sqlOf(tx)<Told>`
    select distinct owner, max(message_id) as "messageId" from answers_not_right where area_id = ${tx.area} and seen_at is null group by package, entry, owner order by owner, "messageId"`)
}

/** All that these emails said is in this one now. Null: nobody is there who could read it. */
export async function tellNotRightIn(tx: AreaTx, told: readonly Told[], messageId: string | null): Promise<void> {
  await sqlOf(tx)`
    update answers_not_right n set message_id = ${messageId}
    from (select package, entry, owner, max(message_id) as message from answers_not_right where area_id = ${tx.area} and seen_at is null group by package, entry, owner) o,
      jsonb_to_recordset(${saveableJson(told)}::text::jsonb) as w (owner text, "messageId" text)
    where n.area_id = ${tx.area} and n.seen_at is null and (n.package, n.entry, n.owner) = (o.package, o.entry, o.owner) and o.owner = w.owner and o.message is not distinct from w."messageId"`
}

export async function forgetNotRight(tx: AreaTx, runId: string, personId: string): Promise<void> {
  await sqlOf(tx)`delete from answers_not_right where area_id = ${tx.area} and run_id = ${runId} and person_id = ${personId}`
}

export interface NotRightRow extends AskedEntry {
  /** How many answers, by what was wrong about them. */
  times: Record<WrongAnswer, number>
  firstAt: Date
  lastAt: Date
  /** The runs that gave them, the newest first. */
  runs: string[]
}

const MOST_RUNS = 5

/** What nobody has looked at, one line for each entry: those of these owners first, then the newest. */
export async function listNotRight(tx: AreaTx, { ownersFirst = [], messageId = null, limit }: { ownersFirst?: readonly string[]; /** Only what this email is about. */ messageId?: string | null; limit: number }): Promise<NotRightRow[]> {
  const rows = all(await sqlOf(tx)<Omit<NotRightRow, 'times' | 'runs'> & { number: number; time: number; rows: number; runs: string }>`
    select package, entry, (array_agg(title order by at desc))[1] as title, owner, count(*) filter (where wrong = 'number')::int as number, count(*) filter (where wrong = 'time')::int as time, count(*) filter (where wrong = 'rows')::int as rows,
      min(at) as "firstAt", max(at) as "lastAt", to_jsonb((array_agg(run_id order by at desc, run_id))[1:${MOST_RUNS}::int])::text as runs
    from answers_not_right where area_id = ${tx.area} and seen_at is null
    group by package, entry, owner having ${messageId}::text is null or bool_or(message_id = ${messageId})
    order by owner <> all(array(select jsonb_array_elements_text(${JSON.stringify(ownersFirst)}::text::jsonb))), max(at) desc, package, entry, owner limit ${limit}`)
  return rows.map(({ number, time, rows: ofRows, runs, ...row }) => ({ ...row, times: { number, time, rows: ofRows }, runs: [...new Set(JSON.parse(runs) as string[])] }))
}

/** The owner has looked at what was said about an entry up to this moment. Answers with how many lines that were. */
export async function setNotRightSeen(tx: AreaTx, { package: name, entry, owners, upTo, personId, at }: EntryName & { owners: readonly string[]; upTo: Date; personId: string; at: Date }): Promise<number> {
  const rows = all(await sqlOf(tx)<{ run: string }>`
    update answers_not_right set seen_by = ${personId}, seen_at = ${at} where area_id = ${tx.area} and package = ${name} and entry = ${entry} and seen_at is null and date_trunc('milliseconds', at) <= ${upTo}
      and owner = any(array(select jsonb_array_elements_text(${JSON.stringify(owners)}::text::jsonb))) returning run_id as run`)
  return rows.length
}
