/** The explanations of pull requests in the database (PRQ-4; the migration `pull_request_explanations` says what a row means). */
import type { OrgTx } from '@nexgile/db'
import type { PullRequestExplanationProblem } from '@nexgile/platform-client'
import type { Explained } from './answer.ts'

export interface ExplanationRow {
  id: string
  pullRequestId: string
  headSha: string
  state: 'waiting' | 'writing' | 'written' | 'failed'
  problem: PullRequestExplanationProblem | null
  content: Explained | null
  model: string | null
  tries: number
  heldUntil: Date | null
  askedBy: string | null
  askedAt: Date
  writtenAt: Date | null
}

const columns = (tx: OrgTx) => tx.fragment`
  id, pull_request_id as "pullRequestId", head_sha as "headSha", state, problem, content, model, tries, held_until as "heldUntil", asked_by as "askedBy", asked_at as "askedAt", written_at as "writtenAt"`

/** That of this commit, and the newest one of another commit that has words. */
export async function explanationsOf(tx: OrgTx, pullRequestId: string, head: string): Promise<{ here: ExplanationRow | null; before: ExplanationRow | null }> {
  const rows = await tx.named('pull_requests.explanations')<ExplanationRow>`
    (select ${columns(tx)} from pull_request_explanations where org_id = ${tx.orgId} and pull_request_id = ${pullRequestId} and head_sha = ${head})
    union all
    (select ${columns(tx)} from pull_request_explanations where org_id = ${tx.orgId} and pull_request_id = ${pullRequestId} and head_sha <> ${head} and written_at is not null order by written_at desc limit 1)`
  return { here: rows.find((r) => r.headSha === head) ?? null, before: rows.find((r) => r.headSha !== head) ?? null }
}

/** Whoever asks first has it written; everybody else gets what is there. `isAgain`: one that is over begins anew, and its words stay until the next are there. */
export async function askFor(tx: OrgTx, pullRequestId: string, head: string, by: { userId: string; isAgain: boolean; at: Date }): Promise<{ id: string; isAsked: boolean }> {
  const [asked] = await tx.named('pull_requests.explanation_ask')<{ id: string }>`
    insert into pull_request_explanations as e (id, org_id, pull_request_id, head_sha, state, asked_by, asked_at)
    values (${Bun.randomUUIDv7()}, ${tx.orgId}, ${pullRequestId}, ${head}, 'waiting', ${by.userId}, ${by.at})
    on conflict (org_id, pull_request_id, head_sha) do update set state = 'waiting', problem = null, tries = 0, held_until = null, asked_by = excluded.asked_by, asked_at = excluded.asked_at
      where ${by.isAgain}::boolean and e.state in ('written', 'failed')
    returning id`
  if (asked) return { id: asked.id, isAsked: true }
  const [there] = await tx.named('pull_requests.explanation_ask')<{ id: string }>`
    select id from pull_request_explanations where org_id = ${tx.orgId} and pull_request_id = ${pullRequestId} and head_sha = ${head}`
  return { id: there!.id, isAsked: false }
}

export interface HeldExplanation extends ExplanationRow {
  heldUntil: Date
  repositoryId: string
  number: number
}

/** Takes it for this program; null: it is over, or another one has it. */
export async function holdExplanation(tx: OrgTx, id: string, at: Date, until: Date): Promise<HeldExplanation | null> {
  const [row] = await tx.named('pull_requests.explanation_hold')<HeldExplanation>`
    with held as (
      update pull_request_explanations set state = 'writing', held_until = ${until}, tries = tries + 1
      where org_id = ${tx.orgId} and id = ${id} and (state = 'waiting' or (state = 'writing' and held_until < ${at})) returning ${columns(tx)}
    ) select h.*, p.repository_id as "repositoryId", p.number from held h join pull_requests p on p.org_id = ${tx.orgId} and p.id = h."pullRequestId"`
  return row ? { ...row } : null
}

/** What was spent is counted also when nothing came of it. */
export interface Spent {
  tokensIn: number
  tokensOut: number
  usd: number
}

/** Only for whoever still holds it. The one before goes: its words are in this one, or not true any more. */
export async function saveExplanation(tx: OrgTx, held: Pick<HeldExplanation, 'id' | 'heldUntil' | 'pullRequestId' | 'askedAt'>, content: Explained, model: string, spent: Spent, at: Date): Promise<boolean> {
  const saved = await tx.named('pull_requests.explanation_save')`
    update pull_request_explanations set state = 'written', held_until = null, content = ${content}::jsonb, model = left(${model}, 200), written_at = ${at},
      tokens_in = tokens_in + ${spent.tokensIn}, tokens_out = tokens_out + ${spent.tokensOut}, cost_usd = cost_usd + ${spent.usd}
    where org_id = ${tx.orgId} and id = ${held.id} and state = 'writing' and held_until = ${held.heldUntil}`
  if (saved.count === 0) return false
  await tx.named('pull_requests.explanation_save')`delete from pull_request_explanations where org_id = ${tx.orgId} and pull_request_id = ${held.pullRequestId} and id <> ${held.id} and state in ('written', 'failed') and asked_at <= ${held.askedAt}`
  return true
}

/** `problem` null: it waits for its next try. */
export async function letExplanationGo(tx: OrgTx, held: Pick<HeldExplanation, 'id' | 'heldUntil'>, problem: PullRequestExplanationProblem | null, spent: Spent): Promise<void> {
  await tx.named('pull_requests.explanation_let_go')`
    update pull_request_explanations set state = case when ${problem}::text is null then 'waiting' else 'failed' end, problem = ${problem}, held_until = null,
      tokens_in = tokens_in + ${spent.tokensIn}, tokens_out = tokens_out + ${spent.tokensOut}, cost_usd = cost_usd + ${spent.usd}
    where org_id = ${tx.orgId} and id = ${held.id} and state = 'writing' and held_until = ${held.heldUntil}`
}

/** The pull request has another commit by now: nobody reads about this one. With words of before it stays as it was. */
export async function dropExplanation(tx: OrgTx, held: Pick<HeldExplanation, 'id' | 'heldUntil'>): Promise<void> {
  await tx.named('pull_requests.explanation_drop')`
    update pull_request_explanations set state = 'written', held_until = null where org_id = ${tx.orgId} and id = ${held.id} and state = 'writing' and held_until = ${held.heldUntil} and content is not null`
  await tx.named('pull_requests.explanation_drop')`delete from pull_request_explanations where org_id = ${tx.orgId} and id = ${held.id} and state = 'writing' and held_until = ${held.heldUntil}`
}
