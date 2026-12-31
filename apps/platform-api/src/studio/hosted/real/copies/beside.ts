/**
 * A machine beside a hosted Runtime, with a copy (RDY-7): the program tries whether a copy is whole (`tried`), whether the next version works with one (`update`), or people look at a moment of before (`asked`).
 *
 * It has a volume of its own, whose id is that of the row, and keys that only read. It reaches the two places of the region and nothing else; one to look at also reaches the customer's sign-in service. Whatever goes wrong with it, the
 * Runtime itself hears nothing of it. When it is not needed any more, the machine and its volume are deleted, and the row says when.
 */
import { STUDIO_HOSTED_COPIES as C } from '@nexgile/platform-client'
import { ownAddresses } from '../addresses.ts'
import { askState, type HostedState, tell } from '../call.ts'
import { newDoorKey, openDoorKey, sealDoorKey } from '../keys.ts'
import type { HostedMachine } from '../../machines.ts'
import { addressIn, addressOfHosted, SIGN_IN_BACK } from '../settings.ts'
import { besideSpecOf } from '../spec.ts'
import { findDomain, type HostedRow } from '../store.ts'
import { HOSTED_ACTOR } from '../who.ts'
import type { StepOf } from './keep.ts'
import { beginOf, changeRestore, countBeside, endRestore, insertRestore, lastRestore, listCopies, type RestoreResult, type RestoreRow } from './store.ts'
import { tellOperators, tellPeople } from './tell.ts'
import { beginToTry } from './time.ts'

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR
const POLL_MS = 1_000
const LOOK_MS = MINUTE
/** A machine that has not answered by then never does. */
const DEAD_MS = 5 * MINUTE
/** So many machines it gets before it is given up. */
const MOST_MACHINES = 3
/** Beside each other in a region, for what nobody waits for. */
const MOST_AT_ONCE = 4
/** Nobody waits longer than this for room in a region, and no copy takes longer than this. */
const NO_ROOM_MS = 2 * HOUR
const NEVER_MS = 12 * HOUR

/** The first machine is made. `lost` never comes here: it brings the copy back in the place of the Runtime. */
export async function stepBeside(of: StepOf, row: HostedRow, one: RestoreRow): Promise<number | null> {
  const { env, inOrg } = of
  const now = env.now()
  if (one.endedAt) return clear(of, row, one)
  if (one.state === 'asked') {
    if (now < one.untilAt!.getTime()) return LOOK_MS
    await inOrg('restore_expired', async (tx) => {
      await endRestore(tx, one, 'expired', new Date(now))
      await tellPeople(tx, env, one.askedBy, { type: 'studio.hosted.restore', payload: { hostedId: row.id, what: 'unanswered', moment: one.toAt?.toISOString() ?? null, name: null } }, `${one.id}:expired`)
    })
    return null
  }
  if (one.state === 'using') return null
  if (one.state === 'ready' && now >= one.untilAt!.getTime()) {
    await inOrg('restore_over', (tx) => endRestore(tx, one, 'thrown', new Date(now)))
    return POLL_MS
  }
  return keepUp(of, row, one)
}

async function keepUp(of: StepOf, row: HostedRow, before: RestoreRow): Promise<number> {
  const { env, place, inOrg, orgId } = of
  const { machines, calls } = place
  const now = env.now()
  const at = new Date(now)
  let one = before
  if (one.state === 'making' && now - one.begunAt!.getTime() > (one.problem === 'no_room' ? NO_ROOM_MS : NEVER_MS)) return fail(of, row, one, one.problem === 'no_room' ? 'no_room' : 'broken')
  if (!one.machineId) {
    if (one.kind === 'tried' && !one.machineSince && (await countBeside(env.db, row.region)) >= MOST_AT_ONCE) return LOOK_MS
    one = await inOrg('beside_machine', async (tx) => {
      const machineId = Bun.randomUUIDv7()
      return changeRestore(tx, one, 'machine', tx.fragment`machine_id = ${machineId}, machine_ref = null, machine_url = null, machine_since = ${at}, door_encrypted = ${await sealDoorKey(env, tx, machineId, newDoorKey())}`)
    })
  }
  const door = await inOrg('beside_door', (tx) => openDoorKey(env, tx, one.machineId!, one.door!))
  if (!one.machineRef) {
    const machine: HostedMachine = { orgId, spaceId: one.id, machineId: one.machineId!, secret: JSON.stringify({ door }), env: envOf(of, row, one), image: one.image, size: row.size, volume: 'large' }
    await machines.makeSpace(machine)
    const ref = await machines.make(machine)
    one = await inOrg('beside_place', (tx) => changeRestore(tx, one, 'place', tx.fragment`machine_ref = ${ref}`))
    await machines.start(ref)
  }
  const { phase, url, isFull } = await machines.look(one.machineRef!)
  if (phase === 'stopped' || phase === 'gone') return another(of, row, one)
  if (phase === 'made') await machines.start(one.machineRef!)
  if (isFull) {
    if (one.problem !== 'no_room') await inOrg('beside_full', (tx) => changeRestore(tx, one, 'full', tx.fragment`problem = 'no_room'`))
    return LOOK_MS / 4
  }
  const ask = async (): Promise<HostedState | null> => (url === null ? null : askState(calls, { url, door }))
  let said = await ask()
  if (!said && one.state === 'ready') {
    await Bun.sleep(POLL_MS)
    said = await ask()
  }
  if (!said) return one.state === 'ready' || now - one.machineSince!.getTime() > DEAD_MS ? another(of, row, one) : POLL_MS
  if (url !== one.machineUrl || one.problem === 'no_room') {
    await machines.forget(one.machineRef!)
    one = await inOrg('beside_url', (tx) => changeRestore(tx, one, 'url', tx.fragment`machine_url = ${url}, problem = null`))
  }
  if (said.generation < 1 && !said.brought) {
    const secrets = await of.secrets(row)
    const domain = await inOrg('domain', (tx) => findDomain(tx, row.id))
    const main = addressOfHosted(place.region, row.label, domain)
    const isLook = one.kind === 'asked'
    const spec = besideSpecOf(row, { ...secrets, copies: secrets.copies! }, {
      address: isLook ? addressIn(place.region, one.label!) : main, region: place.region, copies: place.copies!, studioAddress: env.studioAddress, use: isLook ? 'look' : 'try', begin: beginOf(one), signInBack: isLook ? `${main}${SIGN_IN_BACK}` : null,
    })
    const told = await tell(calls, { url: url!, door }, spec)
    if (told && told.problems.length > 0) return fail(of, row, one, 'start')
    return POLL_MS
  }
  one = await hear(of, one, said)
  if (said.brought?.state === 'failed') return fail(of, row, one, 'copy')
  if (said.lost || said.refused) return fail(of, row, one, said.lost ? 'copy' : 'start')
  if (one.kind === 'asked') return said.answers && one.state === 'making' ? showIt(of, row, one) : one.state === 'ready' ? LOOK_MS : POLL_MS
  if (said.tried?.state !== 'done') return POLL_MS
  const { failed } = said.tried
  const result: RestoreResult = { ...resultOf(said), ms: now - one.begunAt!.getTime() }
  if (failed) return fail(of, row, one, failed, result)
  await inOrg('beside_done', async (tx) => {
    await endRestore(tx, one, 'done', new Date(env.now()), { result })
    if (one.kind === 'tried')
      await env.audit.record({ orgId, actor: HOSTED_ACTOR, action: 'studio.hosted.tried', target: { type: 'studio_hosted', id: row.id }, outcome: 'success', details: { rows: result.rows?.rows ?? null, runs: result.record?.runs ?? null } }, tx)
  })
  env.logger.info('A copy of a hosted Runtime was tried, and it is whole', { event: 'studio_hosted_tried', hosted_id: row.id, org_id: orgId, kind: one.kind, duration_ms: result.ms })
  return POLL_MS
}

const resultOf = ({ tried, brought }: HostedState): RestoreResult =>
  ({ ...(tried && { rows: tried.rows, record: tried.record, files: tried.files, failed: tried.failed, check: tried.check, tablesMs: tried.tablesMs, startMs: tried.startMs }), ...(brought && { bytes: brought.all }) })

/** How far it is, for the page. */
async function hear({ inOrg }: StepOf, one: RestoreRow, { brought }: HostedState): Promise<RestoreRow> {
  if (!brought) return one
  const moment = brought.at ? new Date(brought.at) : null
  const isNew = brought.phase !== one.phase || Math.floor(brought.done) !== one.done || Math.floor(brought.all) !== one.whole || moment?.getTime() !== one.moment?.getTime()
  return isNew && one.state === 'making'
    ? inOrg('beside_far', (tx) => changeRestore(tx, one, 'far', tx.fragment`phase = ${brought.phase}, done = ${Math.floor(brought.done)}, whole = ${Math.floor(brought.all)}, moment = coalesce(${moment}, moment)`))
    : one
}

async function showIt({ env, inOrg, orgId }: StepOf, row: HostedRow, one: RestoreRow): Promise<number> {
  const at = new Date(env.now())
  await inOrg('beside_ready', async (tx) => {
    await changeRestore(tx, one, 'ready', tx.fragment`state = 'ready', ready_at = ${at}, until_at = ${new Date(at.getTime() + C.lookDays * DAY)}, tries = 0`)
    await tellPeople(tx, env, one.askedBy, { type: 'studio.hosted.restore', payload: { hostedId: row.id, what: 'ready', moment: one.moment?.toISOString() ?? null, name: null } }, `${one.id}:ready`)
  })
  env.logger.info('A copy of a hosted Runtime can be looked at', { event: 'studio_hosted_beside_ready', hosted_id: row.id, org_id: orgId, duration_ms: at.getTime() - one.begunAt!.getTime() })
  return LOOK_MS
}

/** The machine ended by itself, or never answered. The next one gets its volume, and goes on with what is there. */
async function another(of: StepOf, row: HostedRow, one: RestoreRow): Promise<number> {
  await removeBeside(of, one)
  if (one.tries + 1 >= MOST_MACHINES) return fail(of, row, one, 'broken')
  await of.inOrg('beside_anew', (tx) => changeRestore(tx, one, 'anew', tx.fragment`machine_id = null, machine_ref = null, machine_url = null, door_encrypted = null, tries = tries + 1`))
  return POLL_MS
}

async function fail({ env, inOrg, orgId }: StepOf, row: HostedRow, one: RestoreRow, problem: string, result?: RestoreResult): Promise<number> {
  await inOrg('beside_failed', async (tx) => {
    await endRestore(tx, one, 'failed', new Date(env.now()), { problem, ...(result && { result }) })
    // what goes wrong with a new version stands with that version (updates.ts)
    if (one.kind === 'update') return
    if (one.kind === 'asked') await tellPeople(tx, env, one.askedBy, { type: 'studio.hosted.restore', payload: { hostedId: row.id, what: 'failed', moment: one.toAt?.toISOString() ?? one.moment?.toISOString() ?? null, name: null } }, `${one.id}:failed`)
    await tellOperators(tx, env, row, { what: one.kind === 'tried' ? 'not_whole' : 'not_restored', problem }, one.id)
  })
  env.logger.error('A copy of a hosted Runtime could not be used', { event: 'studio_hosted_beside_failed', hosted_id: row.id, org_id: orgId, kind: one.kind, reason: problem })
  return POLL_MS
}

export const removeBeside = async ({ place: { machines } }: StepOf, { id, machineId }: RestoreRow): Promise<void> => {
  const refs = new Set((await machines.list()).filter((one) => one.spaceId === id).map((one) => one.ref))
  if (machineId) refs.add(machines.refOf(machineId))
  for (const ref of refs) await machines.remove(ref)
}

/** Its machine, and its volume when that of the Runtime is another one; and the volume of before, once its days are over. */
async function clear(of: StepOf, row: HostedRow, one: RestoreRow): Promise<number | null> {
  const { env, inOrg, place: { machines } } = of
  const now = new Date(env.now())
  let next: number | null = null
  if (one.machineId) {
    await removeBeside(of, one)
    await inOrg('beside_gone', (tx) => changeRestore(tx, one, 'gone', tx.fragment`machine_id = null, machine_ref = null, machine_url = null, door_encrypted = null`))
  }
  if (one.oldSpace) {
    if (now < one.oldSpaceUntil!) next = Math.min(HOUR, one.oldSpaceUntil!.getTime() - now.getTime())
    else {
      await machines.removeSpace(one.oldSpace)
      await inOrg('old_space_gone', async (tx) => {
        await changeRestore(tx, one, 'old_gone', tx.fragment`old_space = null, old_space_until = null`)
        await tx.named('studio.hosted.space_gone')`update studio_hosted_restores set space_gone_at = ${now} where org_id = ${tx.orgId} and id = ${one.oldSpace}`
      })
    }
  }
  if (one.begunAt && !one.spaceGoneAt && one.id !== row.spaceId) {
    const isKept = await inOrg('space_kept', async (tx) => (await tx.named('studio.hosted.space_kept')`select 1 from studio_hosted_restores where org_id = ${tx.orgId} and hosted_id = ${row.id} and old_space = ${one.id}`).length > 0)
    if (!isKept) {
      await machines.removeSpace(one.id)
      await inOrg('beside_space_gone', (tx) => changeRestore(tx, one, 'space_gone', tx.fragment`space_gone_at = ${now}`))
    }
  }
  return next
}

/** What the program and its gateway read of themselves. The list of the customer is not theirs: nothing that a copy could still send reaches one of their systems. */
function envOf({ env, place: { region } }: StepOf, row: HostedRow, one: RestoreRow): Record<string, string> {
  const own = ownAddresses({ studioAddress: env.studioAddress, region, signIn: one.kind === 'asked' ? row.signIn : null }).filter(({ why }) => why !== 'studio')
  return { NEXGILE_ENV: env.nexgileEnv, NEXGILE_HOSTED_SIZE: row.size, NEXGILE_EGRESS_BROWSE_MODE: 'allowlist', NEXGILE_EGRESS_ONLY_LISTED: '1', NEXGILE_EGRESS_ALLOWED_DOMAINS: own.map(({ address }) => address).join(',') }
}

/** Whether a copy is whole is tried by the program each month: soon after the first one, and the next day when one was not. */
export async function tryOne({ env, inOrg }: StepOf, row: HostedRow): Promise<void> {
  const now = env.now()
  if (!row.signIn) return
  const last = await inOrg('tried_last', (tx) => lastRestore(tx, row.id, ['tried']))
  const wait = last === null ? 0 : last.state === 'done' ? C.tryDays * DAY : DAY
  if (last && (!last.endedAt || now - last.askedAt.getTime() < wait)) return
  await inOrg('try_begins', async (tx) => {
    const id = Bun.randomUUIDv7()
    const begin = beginToTry(id, await listCopies(tx, row.id), now)
    if (begin) await insertRestore(tx, { id, hostedId: row.id, kind: 'tried', state: 'making', begin, image: row.image }, new Date(now))
  })
}
