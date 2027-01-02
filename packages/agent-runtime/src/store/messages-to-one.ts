/**
 * What agents send to one person, counted over everything in an area (docs/agents/messages-to-one.md). Each line belongs to an attempt and ends with it: what
 * failed is not counted, so nothing has to be put right when the state of an attempt changes. Who it was stands here only as a print.
 */
import { type AreaTx, sqlOf } from './internal.ts'

/** What somebody got since then: from which packages, and how much from each. */
export interface MessagesFrom {
  package: string
  count: number
}

/** Until the transaction ends, nobody else counts for one of them. Always in the same order, so that two that write to the same two people never wait for each other. */
export async function lockMessagesTo(tx: AreaTx, prints: readonly string[]): Promise<void> {
  await sqlOf(tx)`
    select pg_advisory_xact_lock(key) from (
      select distinct hashtextextended(${`messages_to_one/${tx.area}/`} || print, 0) as key from jsonb_array_elements_text(${JSON.stringify(prints)}::text::jsonb) asked (print) order by key
    ) keys`
}

export async function addMessagesTo(tx: AreaTx, { attemptId, prints, answers, at }: { attemptId: string; prints: readonly string[]; answers: string | null; at: Date }): Promise<void> {
  await sqlOf(tx)`
    insert into messages_to_one (area_id, attempt_id, print, answers, at)
    select ${tx.area}, ${attemptId}, asked.print, ${answers}, ${at} from jsonb_array_elements_text(${JSON.stringify(prints)}::text::jsonb) asked (print)
    on conflict do nothing`
}

/** `own`: a claim of the same request that did not leave yet is not one of before. What has failed for certain did not go out. */
export async function messagesTo(tx: AreaTx, { prints, since, own }: { prints: readonly string[]; since: Date; own: { runId: string; requestKey: string } | null }): Promise<MessagesFrom[]> {
  return sqlOf(tx)<MessagesFrom>`
    select r.package, count(*)::int as count
    from (select distinct m.attempt_id from messages_to_one m
          where m.area_id = ${tx.area} and m.print = any (array(select jsonb_array_elements_text(${JSON.stringify(prints)}::text::jsonb))) and m.at > ${since} and m.answers is null) sent
      join action_attempts a on a.area_id = ${tx.area} and a.id = sent.attempt_id
      join runs r on r.area_id = a.area_id and r.id = a.run_id
    where (a.state <> 'failed' or a.contradiction is not null)
      and (a.run_id, a.request_key) is distinct from (${own?.runId ?? null}::text, ${own?.requestKey ?? null}::text)
    group by r.package order by count(*) desc, r.package`
}

/** Whether somebody has had their answer from this run already. */
export async function hasAnswered(tx: AreaTx, { prints, answers, own }: { prints: readonly string[]; answers: string; own: { runId: string; requestKey: string } | null }): Promise<boolean> {
  const [row] = await sqlOf(tx)<{ has: boolean }>`
    select exists (
      select 1 from messages_to_one m join action_attempts a on a.area_id = m.area_id and a.id = m.attempt_id
      where m.area_id = ${tx.area} and m.print = any (array(select jsonb_array_elements_text(${JSON.stringify(prints)}::text::jsonb))) and m.answers = ${answers}
        and (a.state <> 'failed' or a.contradiction is not null)
        and (a.run_id, a.request_key) is distinct from (${own?.runId ?? null}::text, ${own?.requestKey ?? null}::text)) as has`
  return row!.has
}

export async function deleteOldMessagesToOne(tx: AreaTx, before: Date): Promise<void> {
  await sqlOf(tx)`delete from messages_to_one where area_id = ${tx.area} and at < ${before}`
}
