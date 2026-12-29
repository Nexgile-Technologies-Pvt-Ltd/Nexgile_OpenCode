/**
 * What a Runtime tells of the tries that it works on, and what it hears of the people who watch them (STU-10). `../runtimes/link-service.ts`
 * calls it for a signed request; the messages are `packages/agent-spec/src/studio-link/tries.ts`.
 *
 * A Runtime tells whole steps, and a step that comes again takes the place of the one before. So a request that comes twice, or a program that
 * goes on with the work of another one, changes nothing for the worse. What is told of a try that is over is not kept, but for one thing: of a try
 * that a person has just stopped, the Runtime still tells how it ended and what it has cost.
 */
import type { OrgTx } from '@nexgile/db'
import { TryResult, TrySaid, type StudioLinkAnswer, type StudioLinkAsk, type StudioLinkNews, type TryProgress, type TryStep } from '@nexgile/agent-spec/studio-link'
import { STUDIO_TRY_LIMITS as L } from '@nexgile/platform-client'
import { textArray } from '../../modules/oauth/clients.ts'
import { packEncrypted, unpackEncrypted, type DecryptForOrg, type EncryptForOrg } from '../../notifications/email-data.ts'
import { hashOfKey, SAID_LABEL, SAID_PROBLEM_LABEL, STEP_LABEL } from './store.ts'

/** So long after a person stopped a try its Runtime may still tell how it ended. */
const LAST_WORD_MS = 60_000

const bytesOf = (value: unknown): number => Buffer.byteLength(JSON.stringify(value))

/** The step without what is long in it. What a person is asked stays, because the try waits for the answer: the newest questions of it that fit. */
function withoutValues(step: TryStep): TryStep {
  let asks = step.asks
  const short = (): TryStep => ({
    ...step, input: null, output: null, rules: [], models: [], tools: [], asks, leftOut: step.leftOut + step.rules.length + step.models.length + step.tools.length + step.asks.length - asks.length,
  })
  while (asks.length > 0 && bytesOf(short()) > L.lookBytes) asks = asks.slice(Math.ceil(asks.length / 2))
  return short()
}

export async function storeProgress(env: { encryptForOrg: EncryptForOrg }, tx: OrgTx, runtimeId: string, tryId: string, progress: TryProgress, at: Date): Promise<void> {
  // the order first, as `answer` and `stop` do: when the try ends in this moment, its state is read again after the wait
  const [held] = await tx.named('studio.tries.hold')<{ changes: number; storedBytes: number; isCut: boolean }>`
    with o as (select id from studio_runtime_orders where org_id = ${tx.orgId} and id = ${tryId} and runtime_id = ${runtimeId} 
      and (state = 'taken' or state = 'stopped' and ended_at > ${new Date(at.getTime() - LAST_WORD_MS)}) for share)
    select t.changes, t.stored_bytes::float8 as "storedBytes", t.is_cut as "isCut" from studio_tries t join o on o.id = t.id where t.org_id = ${tx.orgId} for update of t`
  if (!held) return
  let { changes, storedBytes, isCut } = held

  // the last one of a step holds
  const steps = new Map(progress.steps.map((step) => [hashOfKey(step.key), step]))
  const known = new Map(
    (await tx.named('studio.tries.known_steps')<{ keyHash: string; bytes: number }>`
      select encode(key_hash, 'hex') as "keyHash", octet_length(step_encrypted) as bytes from studio_try_steps
      where org_id = ${tx.orgId} and try_id = ${tryId} and key_hash in (select decode(hash, 'hex') from unnest(${textArray([...steps.keys()])}::text[]) as hash)`).map(({ keyHash, bytes }) => [keyHash, bytes]),
  )
  const [{ count }] = (await tx.named('studio.tries.count_steps')<{ count: number }>`select count(*)::int as count from studio_try_steps where org_id = ${tx.orgId} and try_id = ${tryId}`) as [{ count: number }]
  let place = count
  for (const [keyHash, told] of steps) {
    const before = known.get(keyHash)
    if (before === undefined && place >= L.steps) {
      isCut = true
      continue
    }
    let step = told
    const bytes = bytesOf(step)
    if (bytes > L.lookBytes || storedBytes - (before ?? 0) + bytes > L.storedBytes) {
      step = withoutValues(step)
      isCut = true
    }
    const encrypted = packEncrypted(await env.encryptForOrg(tx, { label: STEP_LABEL, id: `${tryId}:${keyHash}` }, JSON.stringify(step)))
    changes += 1
    storedBytes += encrypted.length - (before ?? 0)
    await tx.named('studio.tries.store_step')`
      insert into studio_try_steps (org_id, try_id, key_hash, place, change, step_encrypted) values (${tx.orgId}, ${tryId}, decode(${keyHash}, 'hex'), ${place}, ${changes}, ${encrypted})
      on conflict (org_id, try_id, key_hash) do update set change = excluded.change, step_encrypted = excluded.step_encrypted`
    if (before === undefined) place += 1
  }

  for (const { number, problem } of progress.said) {
    const why = problem === null ? null : packEncrypted(await env.encryptForOrg(tx, { label: SAID_PROBLEM_LABEL, id: `${tryId}:${number}` }, problem))
    // a program that goes on with the try hears everything again, and says of an answer that was taken that it is too late
    await tx.named('studio.tries.heard')`update studio_try_said set heard_at = ${at}, problem_encrypted = ${why} where org_id = ${tx.orgId} and try_id = ${tryId} and number = ${number} and heard_at is null`
  }
  await tx.named('studio.tries.told')`
    update studio_tries set changes = ${changes}, stored_bytes = ${storedBytes}, is_cut = ${isCut}, cost_usd = ${progress.costUsd}::numeric,
      examples = array(select distinct unnest(examples || ${textArray(examplesIn(progress))}::text[]) order by 1) where org_id = ${tx.orgId} and id = ${tryId}`
}

/** The examples of right answers that were followed, for how often each is used (DAT-6). */
const examplesIn = ({ steps }: Pick<TryProgress, 'steps'>): string[] => [...new Set(steps.flatMap(({ tools }) => tools.flatMap(({ query }) => query?.example ?? [])))]

/** How the run ended, from the answer to the order. Not set when no run came of it, or when the answer has another form than ours. */
export async function endTry(tx: OrgTx, tryId: string, answer: StudioLinkAnswer): Promise<void> {
  const result = 'result' in answer ? TryResult.safeParse(answer.result) : null
  if (!result?.success) return
  await tx.named('studio.tries.end')`update studio_tries set ended = ${result.data.state}, cost_usd = ${result.data.costUsd}::numeric where org_id = ${tx.orgId} and id = ${tryId}`
}

/** What people said to the tries that this program works on, after the last thing it has heard. */
export async function saidTo(env: { decryptForOrg: DecryptForOrg }, tx: OrgTx, runtimeId: string, ask: Pick<StudioLinkAsk, 'busy' | 'heard'>): Promise<NonNullable<StudioLinkNews['said']>> {
  if (ask.busy.length === 0) return []
  const heard = new Map(ask.heard?.map(({ order, number }) => [order, number]))
  const rows = await tx.named('studio.tries.said_to')<{ order: string; number: number; said: Uint8Array }>`
    with fresh as (
      select s.try_id, s.number, s.said_encrypted, sum(octet_length(s.said_encrypted)) over (order by s.number, s.try_id) as bytes, row_number() over (order by s.number, s.try_id) as n
      from unnest(${textArray(ask.busy)}::uuid[], ${textArray(ask.busy.map((order) => String(heard.get(order) ?? 0)))}::int[]) as b (id, heard)
      join studio_runtime_orders o on o.org_id = ${tx.orgId} and o.runtime_id = ${runtimeId} and o.id = b.id and o.state = 'taken'
      join studio_try_said s on s.org_id = o.org_id and s.try_id = o.id and s.number > b.heard)
    select try_id as "order", number, said_encrypted as said from fresh where bytes <= ${L.lookBytes} or n = 1 order by n`
  return Promise.all(rows.map(async ({ order, number, said }) => ({ order, number, what: TrySaid.parse(JSON.parse(new TextDecoder().decode(await env.decryptForOrg(tx, { label: SAID_LABEL, id: `${order}:${number}` }, unpackEncrypted(new Uint8Array(said))))) ) })))
}
