/** The summary of a workstream in its channel (AUT-8), at its time each day or week: what it says is worked out in `summary.ts`. No workspace is started for it, and no AI model asked. */
import type { Db, OrgTx } from '@nexgile/db'
import { nextCronTime } from '@nexgile/shared/automations/cron-next'
import { isOpenOrg } from '../../../authz/halted.ts'
import type { ChatEnv } from '../env.ts'
import { enqueueLives, enqueueSend } from '../queue.ts'
import { changeMessage, namesOf, readRoom } from '../store.ts'
import { showsOf, withoutCode } from '../words.ts'
import { linkOfHome } from './news.ts'
import { baselineAt } from './runner.ts'
import { beginConversation, heldOf, type HomeRow, messagesOfHome, noteHome, placeIn, readHome, wantIn } from './store.ts'
import { summaryOf } from './summary.ts'
import { reportWords, type WorkstreamContents } from './words.ts'

/** When the next summary comes, by the clock of the channel, also where that clock changes. */
export function nextSummaryAt({ every, day, at, timeZone }: Pick<HomeRow, 'every' | 'day' | 'at' | 'timeZone'>, after: Date): Date {
  const [hour, minute] = at.split(':').map(Number)
  return nextCronTime(`${minute} ${hour} * * ${every === 'day' ? '*' : day}`, timeZone, after)!
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
export const namesIn = (tx: OrgTx, { work }: Pick<HomeRow, 'work'>): Promise<Map<string, string>> =>
  namesOf(tx, [...new Set(Object.values(work.threads).flatMap(({ worksFor }) => (worksFor && UUID.test(worksFor) ? [worksFor] : [])))])

/** True: something was said. While the switches are off its time goes by. */
export async function sayReport(tx: OrgTx, env: Pick<ChatEnv, 'now' | 'publicUrl'>, id: string, isOn = true): Promise<boolean> {
  const at = new Date(env.now())
  const h = await readHome(tx, id, { lock: true })
  if (!h || h.nextAt > at) return false
  const nextAt = nextSummaryAt(h, at)
  const held = isOn ? await heldOf(tx, h) : 'off'
  if (!h.now || !h.last) {
    await noteHome(tx, id, { nextAt }, at)
    if (held === null) await enqueueLives(tx, h, at, true)
    return false
  }
  const summary = held ? null : summaryOf({ now: h.now, work: h.work, last: h.last, at, timeZone: h.timeZone, names: await namesIn(tx, h) })
  if (!summary) {
    await noteHome(tx, id, { nextAt }, at)
    return false
  }
  const room = await readRoom(tx, h.roomId)
  const c = await beginConversation(tx, h, null, at)
  // the chat program was away: of the summaries that nobody has seen, the newest is enough
  for (const m of await messagesOfHome(tx, id, 'report')) if (!m.isSaid) await changeMessage(tx, m.id, { ...m.content, isOld: true }, at)
  await wantIn(tx, c, { slot: 'report', kind: 'report', content: { id: c.id, summary, link: linkOfHome(h, env.publicUrl) } satisfies WorkstreamContents['report'] }, at)
  const report = { id: c.id, at: at.toISOString(), text: reportWords(summary, showsOf(room), { withoutCode }).slice(0, 10_000).toWellFormed() }
  await noteHome(tx, id, { nextAt, last: { ...baselineAt(h.now, at), report } }, at)
  await enqueueSend(tx, { programId: h.programId, place: placeIn(c) })
  await enqueueLives(tx, h, at)
  return true
}

const AT_ONCE = 200
/** The summaries whose time has come. Two processes that look at the same moment say each once: the row is locked, and has its next time when the second one looks. */
export async function reportsDue(db: Db, env: Pick<ChatEnv, 'now' | 'publicUrl' | 'workstreams' | 'logger'>): Promise<number> {
  const due = await db.system(
    'cowork_chat.due', (tx) => tx.named('cowork_chat.reports_due')<{ id: string; orgId: string }>`select id, org_id as "orgId" from cowork_chat_homes where next_at <= ${new Date(env.now())} and ${isOpenOrg(tx, tx.fragment`org_id`)} order by next_at, id limit ${AT_ONCE}`, { name: 'cowork_chat.reports_due' },
  )
  let said = 0
  for (const { id, orgId } of due) {
    try {
      if (await db.withOrg(orgId, (tx) => sayReport(tx, env, id, env.workstreams(orgId)), { name: 'cowork_chat.report' })) said++
    } catch (error) {
      // one workstream keeps no other from its summary, and nothing of what the clock does after them; the next minute tries it again
      env.logger.error('The summary of a workstream could not be said', { event: 'cowork_chat.report_failed', org_id: orgId, home_id: id, err: error })
    }
  }
  return said
}
