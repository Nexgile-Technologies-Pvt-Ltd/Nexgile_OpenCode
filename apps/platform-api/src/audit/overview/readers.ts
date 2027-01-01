/**
 * The programs that follow the log (`audit.follow`), and how often each one usually asks (SEE-6): one that has stopped shows under "Worth a look". Only when it
 * asked is kept, and never what it read.
 */
import type { OrgTx } from '@nexgile/db'
import { longestPause } from './unusual.ts'

/** A program that asks again at once, because there was more, says nothing about its pauses. */
const AT_ONCE_SECONDS = 10

export async function noteReader(tx: OrgTx, token: string, now: Date): Promise<void> {
  const [known] = await tx.named('audit.reader')<{ last: Date; usual: number | null }>`
    select last_at as last, usual_seconds as usual from audit_readers where org_id = ${tx.orgId} and token_id = ${token}`
  if (!known) {
    await tx.named('audit.reader_first')`insert into audit_readers (org_id, token_id, first_at, last_at) values (${tx.orgId}, ${token}, ${now}, ${now}) on conflict do nothing`
    return
  }
  const pause = (now.getTime() - known.last.getTime()) / 1000
  if (pause < AT_ONCE_SECONDS) return
  const wasAway = known.usual !== null && pause > longestPause(known.usual)
  // the usual pause follows slowly, so that one long evening does not count
  const usual = known.usual === null ? pause : wasAway ? known.usual : known.usual * 0.9 + pause * 0.1
  await tx.named('audit.reader_again')`
    update audit_readers set last_at = ${now}, calls = calls + 1, usual_seconds = ${usual},
      away_from = case when ${wasAway} then last_at else away_from end, away_until = case when ${wasAway} then ${now}::timestamptz else away_until end
    where org_id = ${tx.orgId} and token_id = ${token} and last_at < ${now}`
}
