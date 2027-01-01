/**
 * NXT-2: plays what several models say to one question, without a runner: each answer, each judgement and what is left go through the platform's own
 * code (`changeSeveral` of specs/several-answers/store.ts), so the page gets them with the stream of the chat as from the real work. The work itself
 * is tested with the platform (`several-answers.integration.ts`).
 */
import type { SeveralAnswerKey, SeveralAnswersReason } from '@nexgile/platform-client'
import { platformScript } from '../../support/admin.ts'

interface Said<T> { said: T | null; reason: SeveralAnswersReason | null; costUsd: number }
export interface PlayedSeveral {
  answers?: Partial<Record<SeveralAnswerKey, Said<{ headline: string; points: string[]; text: string }>>>
  judgements?: Partial<Record<SeveralAnswerKey, Said<{ places: Partial<Record<SeveralAnswerKey, number>>; why: string; wrong: Array<{ answer: SeveralAnswerKey; what: string }>; nobody: string[] }>>>
  result?: Said<{
    recommendation: string; agree: string[]; nobody: string[]; risks: string[]; lines: Partial<Record<SeveralAnswerKey, string>>
    differ: Array<{ about: string; says: Array<{ key: SeveralAnswerKey; what: string }>; why: string }>
  }>
  sources?: { list: Array<{ key: string; name: string; marker: string | null }>; leftOut: number }
  /** It is over, with these words in the chat. */
  end?: { state: 'done' | 'failed'; reason?: SeveralAnswersReason; text?: string; costUsd: number }
}

const PLAY = `
import { loadConfig } from './src/config.ts'
import { connectDatabase } from './src/database.ts'
import { notifyAnswer } from './src/specs/agent-chat/store.ts'
import { changeSeveral, heldRow } from './src/specs/several-answers/store.ts'
const [orgId, severalId, given] = process.argv.slice(-3)
const { answers, judgements, result, sources, end } = JSON.parse(given)
const db = await connectDatabase(loadConfig(process.env))
await db.withOrg(orgId, async (tx) => {
  const { row, message } = await heldRow(tx, { id: severalId })
  if (row.endedAt) throw new Error('it was over: ' + row.state + ' ' + row.reason)
  // the work itself has begun and waits for a runner: where one comes, it would begin again over what is played. A job that is over it leaves alone
  await tx.named('e2e.several.job')\`update agent_jobs set status = 'succeeded', instruction = null, selection = null, finished_at = now()
    where org_id = \${orgId} and id = \${row.agentJobId} and finished_at is null\`
  const course = { answers: { ...row.course.answers, ...answers }, judgements: { ...row.course.judgements, ...judgements }, result: result ?? row.course.result }
  const now = await changeSeveral(tx, row, { state: 'working', startedAt: row.startedAt ?? new Date(), course, ...(sources ? { sources } : {}) })
  if (!end) return
  await changeSeveral(tx, now, { state: end.state, reason: end.reason ?? null, costUsd: end.costUsd, endedAt: new Date() })
  const [done] = await tx.named('e2e.several.end')\`update spec_agent_chat_messages set status = \${end.state}, text = \${end.text ?? ''}, error_code = \${end.state === 'failed' ? 'turn_failed' : null}, finished_at = now(), seq = seq + 1
    where org_id = \${orgId} and id = \${message.id} and status = 'streaming' returning seq\`
  if (!done) throw new Error('the answer had ended')
  await notifyAnswer(tx, row.chatId, message.id, done.seq)
}, { name: 'e2e.several' })
await db.close()
`

export const playSeveral = async (orgId: string, severalId: string, what: PlayedSeveral): Promise<void> => void (await platformScript(['-e', PLAY, orgId, severalId, JSON.stringify(what)]))
