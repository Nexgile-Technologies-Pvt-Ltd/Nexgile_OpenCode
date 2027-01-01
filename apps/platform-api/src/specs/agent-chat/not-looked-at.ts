/**
 * EAS-2 (#2276): before the first question of a chat the agent has looked in what Knowledge holds and it did not read.
 *
 * A model reads the first page of a handbook of 200 pages, says that it holds nothing about lending, and asks the person what page 150
 * says. That it should not is in its instructions (one-question.ts), and it does it anyway. So the tool looks at what was read
 * (`knowledge_reads`, TRC-8) and how often the answer searched (`spec_agent_chat_steps`): while something of Knowledge was not read whole,
 * the first question about the work takes `SEARCHES_BEFORE_ASKING` searches. The questions after it are asked at once: the person waits
 * for them, and what they rest on was looked up with the first.
 */
import type { OrgTx } from '@nexgile/db'
import { isOpenTo, knowledgeReadScopes } from '../../knowledge/authz.ts'
import { readsOf } from '../../knowledge/outline/reads.ts'
import { inScopes } from '../../knowledge/shared/rule.ts'

/** How often the answer has to search what it did not read, before it asks. */
export const SEARCHES_BEFORE_ASKING = 3
/** When the search itself does not work, nobody is kept from the question for it: after as many tries, failed ones too, the card comes. */
const TRIES_BEFORE_ASKING = SEARCHES_BEFORE_ASKING * 2

export interface NotLookedAt {
  /** Files that the answer read in part. */
  partly: Array<{ name: string; read: number; chapters: number }>
  /** Files with words in them that it did not open. */
  unopened: number
  searches: number
}

/** What the answer that is being written did not read of the Knowledge that `userId` may read for the project; null when it read or searched enough. */
export async function notLookedAt(tx: OrgTx, answer: { messageId: string; projectId: string; userId: string }): Promise<NotLookedAt | null> {
  const { messageId, projectId, userId } = answer
  const [searched] = await tx.named('specs.agent_chat.searches')<{ n: number; tries: number }>`
    select count(*) filter (where state <> 'failed')::int as n, count(*)::int as tries from spec_agent_chat_steps
    where org_id = ${tx.orgId} and message_id = ${messageId}::uuid and tool = 'search_knowledge'`
  const searches = searched!.n
  if (searches >= SEARCHES_BEFORE_ASKING || searched!.tries >= TRIES_BEFORE_ASKING) return null
  const scopes = await knowledgeReadScopes(tx, userId, projectId)
  if (!scopes.org && !scopes.projectId) return null
  const [other] = await tx.readFilesAs({ userId }, () => tx.named('specs.agent_chat.files_not_opened')<{ n: number }>`
    select count(*)::int as n from knowledge_files f
    where f.org_id = ${tx.orgId} and f.status = 'ready' and f.superseded_by is null and f.withdrawn_at is null and ${inScopes(tx, scopes, projectId)} and ${isOpenTo(tx, userId)}
      and exists (select 1 from knowledge_chunks c where c.org_id = f.org_id and c.file_id = f.id)
      and not exists (select 1 from knowledge_reads r where r.org_id = f.org_id and r.reader_id = ${messageId}::uuid and r.file_id = f.id)`)
  const unopened = other!.n
  const partly = (await readsOf(tx, { messageId })).map(({ name, read, chapters }) => ({ name, read, chapters }))
  return partly.length === 0 && unopened === 0 ? null : { partly, unopened, searches }
}

const files = (n: number) => `${n} ${n === 1 ? 'file' : 'files'}`

/** What the agent is told in place of its card. */
export function lookFirst({ partly, unopened, searches }: NotLookedAt): string {
  const left = [
    ...partly.map((f) => `"${f.name.replace(/\s+/g, ' ').slice(0, 200)}" (you read ${f.read} of its ${f.chapters} chapters)`),
    ...(unopened > 0 ? [`${partly.length > 0 ? `${files(unopened)} more` : files(unopened)} that you did not open`] : []),
  ].join(', ')
  return [
    `The person is asked only what no source says, and Knowledge holds more than you have read: ${left}.`,
    `Look there first: call search_knowledge now, ${SEARCHES_BEFORE_ASKING - searches === 1 ? 'at least once more' : `at least ${SEARCHES_BEFORE_ASKING - searches} times, all at once`}, with one or two plain words each, in the language of the files. It finds the passages that hold every word of a call.`,
    'One call for each thing that you mean to ask about in this chat, not only for this question: who does it, how long, how much, until when, what happens when something is late or missing, what is not allowed.',
    'Then take what you found, say it, and call ask_questions with what is still open. Never say that a file holds nothing about something that you did not search for.',
  ].join(' ')
}
