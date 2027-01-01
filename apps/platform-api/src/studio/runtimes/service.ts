/**
 * The connected Runtimes, as the people of an organisation look after them (STU-12): a row with a name, a one-time code for the program in
 * the network, another code, and the key taken back. What a Runtime itself says is link-service.ts.
 *
 * Every change writes its audit row in its own transaction. No row holds a code or a key.
 */
import { forNobody, type OrgTx } from '@nexgile/db'
import { STUDIO_LINK_LIMITS } from '@nexgile/agent-spec/studio-link'
import { STUDIO_RUNTIME_LIMITS as L, type StudioPairingCode, type StudioRuntime, type StudioRuntimeDeleteLook, type StudioRuntimeMade } from '@nexgile/platform-client'
import type { AuditAction, AuditDetailsOf } from '../../audit/catalogue.ts'
import { ApiError } from '../../http/errors.ts'
import { refuseOverwriting } from '../meanwhile.ts'
import { hashOfCode, newPairingCode } from '../../signed-link/pairing.ts'
import type { StudioActor, StudioEnv } from '../projects/service.ts'
import { unitForNew } from '../units/rights.ts'
import { failOpenOrders, tellRuntime } from './orders.ts'
import { countRuntimes, findRuntime, holdWorkOf, lockRuntime, runtimeJson, type RuntimeRow } from './store.ts'

const missing = () => new ApiError('not_found', 'There is no such Runtime.')

function record<A extends AuditAction>(env: StudioEnv, tx: OrgTx, actor: StudioActor, action: A, runtimeId: string, details: AuditDetailsOf<A>): Promise<void> {
  return env.audit.record({ orgId: tx.orgId, actor: actor.audit, action, target: { type: 'studio_runtime', id: runtimeId }, outcome: 'success', ...actor.meta, details }, tx)
}

export async function oneRuntime(tx: OrgTx, id: string): Promise<RuntimeRow> {
  const row = await findRuntime(tx, id)
  if (!row) throw missing()
  return row
}

/** The Runtime of a trial (HST-1) is for the whole organisation, and changes with the trial alone. */
export const ofTrial = () => new ApiError('conflict', 'This is the Runtime of your trial. It begins and ends with the trial.', { details: { reason: 'trial' } })

/** That of a Runtime for real work that Nexgile runs (RDY-6) changes with it alone, too. */
export const ofHosted = () => new ApiError('conflict', 'This is the Runtime that Nexgile runs for you. It begins and ends on its own page.', { details: { reason: 'hosted' } })

/** To change it. */
async function hold(tx: OrgTx, id: string): Promise<RuntimeRow> {
  const row = await lockRuntime(tx, id)
  if (!row) throw missing()
  if (row.isTrial) throw ofTrial()
  if (row.isHosted) throw ofHosted()
  return row
}

const json = async (env: StudioEnv, tx: OrgTx, id: string): Promise<StudioRuntime> => runtimeJson(await oneRuntime(tx, id), env.now())

/** `madeBy`: null for the Runtimes that we run ourselves. */
export async function giveCode(env: Pick<StudioEnv, 'now'>, tx: OrgTx, id: string, madeBy: string | null = null): Promise<StudioPairingCode> {
  const code = newPairingCode()
  const expiresAt = new Date(env.now() + STUDIO_LINK_LIMITS.codeMinutes * 60_000)
  await tx.named('studio.runtimes.set_code')`update studio_runtimes set code_hash = ${hashOfCode(code)}, code_expires_at = ${expiresAt}, code_made_by = ${madeBy} where org_id = ${tx.orgId} and id = ${id}`
  return { code, expiresAt: expiresAt.toISOString() }
}

export async function createRuntime(env: StudioEnv, tx: OrgTx, actor: StudioActor, { name, unitId: said }: { name: string; unitId?: string | null | undefined }): Promise<StudioRuntimeMade> {
  const unitId = await unitForNew(tx, actor, said, 'studio.runtime.manage')
  if ((await countRuntimes(tx)) >= L.runtimes) {
    throw new ApiError('limit_reached', `An organisation can connect at most ${L.runtimes} Runtimes. Remove one that is not used any more.`, { details: { limit: 'studio_runtimes_per_org', max: L.runtimes } })
  }
  const id = Bun.randomUUIDv7()
  await tx.named('studio.runtimes.insert')`insert into studio_runtimes (id, org_id, name, created_by, created_at, unit_id) values (${id}, ${tx.orgId}, ${name}, ${actor.userId}, ${new Date(env.now())}, ${unitId})`
  const pairing = await giveCode(env, tx, id, actor.userId)
  await record(env, tx, actor, 'studio.runtime.created', id, {})
  return { runtime: await json(env, tx, id), pairing }
}

export async function renameRuntime(env: StudioEnv, tx: OrgTx, actor: StudioActor, id: string, { name, was }: { name: string; was?: { name: string } | undefined }): Promise<StudioRuntime> {
  const row = await hold(tx, id)
  refuseOverwriting({ name: row.name }, { name }, was)
  if (row.name !== name) {
    await tx.named('studio.runtimes.rename')`update studio_runtimes set name = ${name} where org_id = ${tx.orgId} and id = ${id}`
    await record(env, tx, actor, 'studio.runtime.renamed', id, {})
  }
  return json(env, tx, id)
}

/** Another code. The Runtime that is connected goes on until somebody uses it. */
export async function newCode(env: StudioEnv, tx: OrgTx, actor: StudioActor, id: string): Promise<StudioPairingCode> {
  const row = await hold(tx, id)
  const pairing = await giveCode(env, tx, id, actor.userId)
  await record(env, tx, actor, 'studio.runtime.code_made', id, { again: row.publicKey !== null })
  return pairing
}

/**
 * From the end of this transaction on, nothing that the Runtime signs is heard: its open question ends, and it gets no order. An unused
 * code does not work any more either. The numbers that it told stay.
 */
export async function takeKeyBack(env: StudioEnv, tx: OrgTx, actor: StudioActor, id: string): Promise<StudioRuntime> {
  const row = await hold(tx, id)
  // a second click
  if (row.publicKey || row.codeExpiresAt) {
    const at = new Date(env.now())
    await tx.named('studio.runtimes.take_back')`
      update studio_runtimes set public_key = null, paired_at = null, code_hash = null, code_expires_at = null, code_made_by = null, taken_back_at = ${at} where org_id = ${tx.orgId} and id = ${id}`
    await failOpenOrders(tx, id, 'key_taken_back', at)
    await record(env, tx, actor, 'studio.runtime.key_taken_back', id, { paired: row.publicKey !== null })
    await tellRuntime(tx, id)
  }
  return json(env, tx, id)
}

/** What goes with it, also of projects that the person does not see, and the ways that name its areas. */
export async function lookAtDelete(tx: OrgTx, id: string): Promise<StudioRuntimeDeleteLook> {
  await oneRuntime(tx, id)
  const [row] = await forNobody(tx, () => tx.named('studio.runtimes.look_at_delete')<Omit<StudioRuntimeDeleteLook, 'ways'> & { ways: string[] }>`
    select
      (select count(*)::int from studio_findings where org_id = ${tx.orgId} and runtime_id = ${id}) as findings,
      (select count(*)::int from studio_runtime_orders o join studio_tries x on x.org_id = o.org_id and x.id = o.id where o.org_id = ${tx.orgId} and o.runtime_id = ${id}) as tries,
      (select count(*)::int from studio_runtime_orders o join studio_rounds x on x.org_id = o.org_id and x.id = o.id where o.org_id = ${tx.orgId} and o.runtime_id = ${id}) as rounds,
      (select count(*)::int from studio_runtime_orders o join studio_improvements x on x.org_id = o.org_id and x.id = o.id where o.org_id = ${tx.orgId} and o.runtime_id = ${id}) as improvements,
      array(select y.name from studio_ways y where y.org_id = ${tx.orgId}
        and exists (select 1 from jsonb_array_elements(y.steps) s cross join lateral jsonb_array_elements(s.value->'places') p where p.value->>'runtimeId' = ${id}::text) order by lower(y.name), y.id) as ways`)
  const { ways, ...goes } = row!
  return { ...goes, ways: { total: ways.length, names: ways.slice(0, L.namedWays) } }
}

/** The row goes, with its numbers and its orders. How many tries there were on a day stays, for the report of who builds. */
export async function deleteRuntime(env: StudioEnv, tx: OrgTx, actor: StudioActor, id: string): Promise<void> {
  await holdWorkOf(tx, id)
  const row = await hold(tx, id)
  await failOpenOrders(tx, id, 'key_taken_back', new Date(env.now()))
  await tx.named('studio.runtimes.keep_tries')`select studio_keep_tries(${id})`
  await tx.named('studio.runtimes.delete')`delete from studio_runtimes where org_id = ${tx.orgId} and id = ${id}`
  await record(env, tx, actor, 'studio.runtime.deleted', id, { paired: row.publicKey !== null })
  await tellRuntime(tx, id)
}
