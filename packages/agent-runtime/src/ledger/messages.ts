/**
 * What goes out to one person, counted over all agents of an area (docs/agents/messages-to-one.md). Who asks how many there were and who adds one do it under
 * one lock, so ten at the same moment are not ten that each see nothing.
 */
import type { MessagesSent, MessagesUse, MessageTo } from '../contracts/index.ts'
import { addMessagesTo, type AreaTx, hasAnswered, lockMessagesTo, messagesTo } from '../store/index.ts'
import type { RequestOf } from './parts.ts'

/** What was there before, for the one who has got the most, when this one is too much for them. Null: it can go out. `own`: a claim of the same request that did not leave yet is not one of before. */
export async function tooManyBefore(tx: AreaTx, { to, most, withinMs }: MessagesUse, now: Date, own: RequestOf | null): Promise<MessagesSent | null> {
  if (most === null) return null
  const since = new Date(now.getTime() - withinMs)
  let worst: MessagesSent | null = null
  for (const one of to) {
    if (await isAnswer(tx, one, own)) continue
    const from = await messagesTo(tx, { prints: one.known, since, own })
    const count = from.reduce((sum, { count: of }) => sum + of, 0)
    if (count >= most && count > (worst?.count ?? 0)) worst = { count, from }
  }
  return worst
}

/** Whoever has written gets one answer from the run that began with it, whatever else they have got. */
const isAnswer = async (tx: AreaTx, { known, answers }: MessageTo, own: RequestOf | null): Promise<boolean> => answers !== null && !(await hasAnswered(tx, { prints: known, answers, own }))

/** Adds this one, and gives what was there before when that is too much. Then the caller has to end the transaction without a change. */
export async function addMessages(tx: AreaTx, attemptId: string, use: MessagesUse, now: Date, own: RequestOf): Promise<MessagesSent | null> {
  await lockMessagesTo(tx, use.to.flatMap(({ known }) => known))
  const before = await tooManyBefore(tx, use, now, own)
  if (before) return before
  for (const one of use.to) await addMessagesTo(tx, { attemptId, prints: one.kept, answers: (await isAnswer(tx, one, own)) ? one.answers : null, at: now })
  return null
}
