/** What people asked about pull requests, in the database (PRQ-5; the migration `pull_request_own_reviews` says what a row means). */
import type { OrgTx } from '@nexgile/db'
import type { PullRequestExplanationProblem, PullRequestPlace, PullRequestShown } from '@nexgile/platform-client'
import type { Spent } from '../explain/store.ts'
import type { Mine } from '../review/store.ts'
import { kept } from '../store.ts'

export interface KeptAnswer {
  text: string
  places: PullRequestShown[]
  /** Files that were read for it besides the change. */
  read: string[]
}

export interface QuestionRow {
  id: string
  pullRequestId: string
  userId: string
  headSha: string
  question: string
  place: PullRequestPlace | null
  state: 'waiting' | 'writing' | 'written' | 'failed'
  problem: PullRequestExplanationProblem | null
  answer: KeptAnswer | null
  model: string | null
  tries: number
  heldUntil: Date | null
  askedAt: Date
  answeredAt: Date | null
}

const columns = (tx: OrgTx) => tx.fragment`
  id, pull_request_id as "pullRequestId", user_id as "userId", head_sha as "headSha", question, place, state, problem, answer, model, tries, held_until as "heldUntil", asked_at as "askedAt", answered_at as "answeredAt"`
const isMine = (tx: OrgTx, { pullRequestId, userId }: Mine) => tx.fragment`org_id = ${tx.orgId} and pull_request_id = ${pullRequestId} and user_id = ${userId}`

/** The newest ones, the oldest of them first. */
export async function questionsOf(tx: OrgTx, mine: Mine, limit: number): Promise<QuestionRow[]> {
  const rows = await tx.named('pull_requests.questions')<QuestionRow>`select ${columns(tx)} from pull_request_questions where ${isMine(tx, mine)} order by asked_at desc, id desc limit ${limit}`
  return rows.map((r) => ({ ...r })).reverse()
}

/** Answers the row of this id, which may have been there; null: it is somebody else's. The oldest ones go when there are more than `keep`. */
export async function addQuestion(tx: OrgTx, mine: Mine, q: Pick<QuestionRow, 'id' | 'headSha' | 'question' | 'place'>, keep: number, at: Date): Promise<{ row: QuestionRow; isNew: boolean } | null> {
  const added = await tx.named('pull_requests.question_add')`
    insert into pull_request_questions (id, org_id, pull_request_id, user_id, head_sha, question, place, state, asked_at)
    values (${q.id}, ${tx.orgId}, ${mine.pullRequestId}, ${mine.userId}, ${q.headSha}, ${kept(q.question, 4_000)}, ${q.place}::jsonb, 'waiting', ${at}) on conflict (id) do nothing`
  const [row] = await tx.named('pull_requests.question')<QuestionRow>`select ${columns(tx)} from pull_request_questions where ${isMine(tx, mine)} and id = ${q.id}`
  if (!row) return null
  const isNew = (added.count ?? 0) > 0
  if (isNew) {
    await tx.named('pull_requests.questions_trim')`
      delete from pull_request_questions where ${isMine(tx, mine)} and state in ('written', 'failed')
        and id in (select id from pull_request_questions where ${isMine(tx, mine)} order by asked_at desc, id desc offset ${keep})`
  }
  return { row: { ...row }, isNew }
}

export interface HeldQuestion extends QuestionRow {
  repositoryId: string
  number: number
}

/** Takes it for this program; null: it is over, or another one has it. */
export async function holdQuestion(tx: OrgTx, id: string, at: Date, until: Date): Promise<HeldQuestion | null> {
  const [row] = await tx.named('pull_requests.question_hold')<HeldQuestion>`
    with held as (
      update pull_request_questions set state = 'writing', held_until = ${until}, tries = tries + 1
      where org_id = ${tx.orgId} and id = ${id} and (state = 'waiting' or (state = 'writing' and held_until < ${at})) returning ${columns(tx)}
    ) select h.*, p.repository_id as "repositoryId", p.number from held h join pull_requests p on p.org_id = ${tx.orgId} and p.id = h."pullRequestId"`
  return row ? { ...row } : null
}

type Hold = Pick<HeldQuestion, 'id' | 'tries'>
const isHeld = (tx: OrgTx, { id, tries }: Hold) => tx.fragment`org_id = ${tx.orgId} and id = ${id} and state = 'writing' and tries = ${tries}`

/** False: another program has it by now, or the person is gone. */
export const holdOn = async (tx: OrgTx, held: Hold, until: Date): Promise<boolean> => ((await tx.named('pull_requests.question_hold_on')`update pull_request_questions set held_until = ${until} where ${isHeld(tx, held)}`).count ?? 0) > 0

export async function saveAnswer(tx: OrgTx, held: Hold, answer: KeptAnswer, model: string, spent: Spent, at: Date): Promise<void> {
  const safe: KeptAnswer = { ...answer, text: kept(answer.text, 12_000) }
  await tx.named('pull_requests.question_save')`
    update pull_request_questions set state = 'written', held_until = null, answer = ${safe}::jsonb, model = left(${model}, 200), answered_at = ${at},
      tokens_in = tokens_in + ${spent.tokensIn}, tokens_out = tokens_out + ${spent.tokensOut}, cost_usd = cost_usd + ${spent.usd} where ${isHeld(tx, held)}`
}

/** `problem` null: it waits for its next try. */
export async function letQuestionGo(tx: OrgTx, held: Hold, problem: PullRequestExplanationProblem | null, spent: Spent): Promise<boolean> {
  return ((await tx.named('pull_requests.question_let_go')`
    update pull_request_questions set state = case when ${problem}::text is null then 'waiting' else 'failed' end, problem = ${problem}, held_until = null,
      tokens_in = tokens_in + ${spent.tokensIn}, tokens_out = tokens_out + ${spent.tokensOut}, cost_usd = cost_usd + ${spent.usd} where ${isHeld(tx, held)}`).count ?? 0) > 0
}
