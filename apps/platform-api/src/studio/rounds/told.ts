/**
 * What a Runtime tells of the rounds that it works on (QUA-4). `../runtimes/link-service.ts` calls it for a signed request; the messages are
 * `packages/agent-spec/src/simulate/round.ts`.
 *
 * A Runtime tells whole conversations, each when it is over, and the first that was told for a place stays. So a request that comes twice, or a
 * program that goes on with the work of another one, changes nothing. What is told of a round that is over is not kept.
 */
import type { OrgTx } from '@nexgile/db'
import type { StudioLinkOrder } from '@nexgile/agent-spec/studio-link'
import { type RoundProgress, RoundReportSchema, type TalkReport } from '@nexgile/agent-spec/simulate'
import { STUDIO_ROUND_LIMITS as L } from '@nexgile/platform-client'
import { packEncrypted, unpackEncrypted, type DecryptForOrg, type EncryptForOrg } from '../../notifications/email-data.ts'
import type { OrderKeeper } from '../runtimes/orders.ts'
import { insertTalk, TALK_LABEL, talkId } from './store.ts'

export async function storeRoundProgress(env: { encryptForOrg: EncryptForOrg }, tx: OrgTx, runtimeId: string, roundId: string, { talks, spentUsd, expectedUsd }: RoundProgress): Promise<void> {
  // the order first, as `answer` and `stop` do: when the round ends in this moment, its state is read again after the wait
  const [held] = await tx.named('studio.rounds.hold')<{ storedBytes: number; conversations: number }>`
    with o as (select id from studio_runtime_orders where org_id = ${tx.orgId} and id = ${roundId} and runtime_id = ${runtimeId} and state = 'taken' for share)
    select w.stored_bytes::float8 as "storedBytes", jsonb_array_length(w.users) * jsonb_array_length(w.wishes) as conversations from studio_rounds w join o on o.id = w.id where w.org_id = ${tx.orgId} for update of w`
  if (!held) return
  let { storedBytes } = held
  let isCut = false
  for (const told of talks.filter(({ place }) => place < held.conversations)) {
    let [talk, encrypted] = [told, await sealed(env, tx, roundId, told)]
    if (storedBytes + encrypted.length > L.storedBytes) {
      isCut = true
      talk = { ...told, messages: [], answers: [] }
      encrypted = await sealed(env, tx, roundId, talk)
    }
    if (await insertTalk(tx, roundId, talk, encrypted)) storedBytes += encrypted.length
  }
  // an older request can arrive after a newer one, and what was spent never becomes less
  await tx.named('studio.rounds.told')`
    update studio_rounds set stored_bytes = ${storedBytes}, is_cut = is_cut or ${isCut}, cost_usd = greatest(cost_usd, ${spentUsd}::numeric), expected_usd = coalesce(expected_usd, ${expectedUsd ?? null}::numeric)
    where org_id = ${tx.orgId} and id = ${roundId}`
}

const sealed = async ({ encryptForOrg }: { encryptForOrg: EncryptForOrg }, tx: OrgTx, roundId: string, talk: TalkReport): Promise<Uint8Array> =>
  packEncrypted(await encryptForOrg(tx, { label: TALK_LABEL, id: talkId(roundId, talk.place) }, JSON.stringify(talk)))

export const openTalk = async (decryptForOrg: DecryptForOrg, tx: OrgTx, roundId: string, place: number, talk: Uint8Array): Promise<TalkReport> =>
  JSON.parse(new TextDecoder().decode(await decryptForOrg(tx, { label: TALK_LABEL, id: talkId(roundId, place) }, unpackEncrypted(new Uint8Array(talk))))) as TalkReport

/** The order as a Runtime gets it: when another program has had it before, with what that one has done and spent. */
export async function goingOn(env: { decryptForOrg: DecryptForOrg }, tx: OrgTx, order: Extract<StudioLinkOrder, { do: 'simulate' }>): Promise<StudioLinkOrder> {
  const [round] = await tx.named('studio.rounds.spent')<{ usd: string }>`select trim_scale(cost_usd)::text as usd from studio_rounds where org_id = ${tx.orgId} and id = ${order.id}`
  const rows = await tx.named('studio.rounds.done')<{ place: number; talk: Uint8Array | null }>`
    select place::int as place, case when result = 'not_good' then talk_encrypted end as talk from studio_round_talks where org_id = ${tx.orgId} and round_id = ${order.id} order by place`
  if (rows.length === 0 && (round?.usd ?? '0') === '0') return order
  const done = await Promise.all(rows.map(async ({ place, talk }) => ({ place, wrong: talk && ((await openTalk(env.decryptForOrg, tx, order.id, place, talk)).failures[0]?.message ?? null) })))
  return { ...order, round: { ...order.round, done, spentUsd: round!.usd } }
}

/** How the round ended. The answer of the order keeps the sentence about what went wrong, and the models. */
export const roundKeeper: OrderKeeper = async (tx, { id }, answer) => {
  if ('failed' in answer) return answer
  const report = RoundReportSchema.safeParse(answer.result)
  if (!report.success || report.data.end === 'stopped') return { failed: 'could_not_run', message: 'The Runtime ended the round and sent nothing about its end that Studio can read.' }
  const { end, costUsd, expectedUsd } = report.data
  await tx.named('studio.rounds.end')`
    update studio_rounds set ended = ${end}, cost_usd = greatest(cost_usd, ${costUsd}::numeric), expected_usd = coalesce(expected_usd, ${expectedUsd}::numeric) where org_id = ${tx.orgId} and id = ${id}`
  return { result: report.data }
}
