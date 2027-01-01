/**
 * What the service does with a trial (HST-1): it makes the machine, waits until everything in it works, puts it to sleep and wakes it, and deletes it.
 * docs/agents/trial-runtime-operators.md says it for the people who run it.
 *
 * - **One step at a time, and each can come again.** The name of a machine is in the database before the machine is made, and what is there
 *   already is not made twice. So a program that is stopped anywhere is followed by one that goes on from what is written down.
 * - **What fails is tried again**, first after a second, then after longer and longer. A trial that is not ready ten minutes after somebody asked for it is
 *   deleted, and says so.
 * - **The end is proved.** A trial has ended only after the place where it ran says of each thing that it is not there any more, and its Runtime is no Runtime of
 *   the organisation any more. Three times in the day after, it is looked at once more, for a machine that a slow place made too late.
 *
 * Only this file, in the jobs (jobs.ts), makes or deletes something at the place.
 */
import { randomUUID } from 'node:crypto'
import { type Db, forNobody, type OrgTx } from '@nexgile/db'
import {  STUDIO_TRIAL_LIMITS as L, type StudioTrialEnd } from '@nexgile/platform-client'
import type { AuditSink } from '../../audit/sink.ts'
import { memberMay } from '../../authz/own-roles.ts'
import type { NexgileEnv } from '../../config.ts'
import type { Notifier } from '../../notifications/notify.ts'
import type { Logger } from '../../observability/logger.ts'
import { failOpenOrders, tellRuntime } from '../runtimes/orders.ts'
import { giveCode } from '../runtimes/service.ts'
import { holdWorkOf } from '../runtimes/store.ts'
import { askMachine, type Calls, sendToMachine } from './call.ts'
import { type KeyEnv, newTrialKeys, openKeys, sealKeys } from './keys.ts'
import { type HostedMachine, type HostedMachines, problemOfPlace } from './machines.ts'
import { keepAnswer, msToNext, nextToSend } from './releases.ts'
import { addressOf, type TrialsConfig } from './settings.ts'
import {
  claimTrial, countLook, holdTrial, isConnected, leaveTrial, Moved, organizationOf, readTrial, setEnded, setHeard, setMachine, setMachineGone, setNext, setPlace, setProblem, setProof, setReady, setSleeping, setState,
  setToldAt, setUrl, setWell, STILL_HERE_MS, strangeMachines, type TrialProof, type TrialRow,
} from './store.ts'

export interface TrialEnv extends KeyEnv {
  db: Db
  config: TrialsConfig
  machines: HostedMachines
  calls: Calls
  /** Whether the switch of the organisation is on (`studio.gaps.hst`). Off, its trial sleeps until its last day. */
  isOn(orgId: string): boolean
  /** Studio's own address, as the machine reaches it. */
  studioAddress: string
  nexgileEnv: NexgileEnv
  audit: AuditSink
  notifier: Notifier
  logger: Logger
  now(): number
}

export const TRIAL_ACTOR = { type: 'system' as const, id: 'studio.trials' }
const MINUTE = 60_000
const HOUR = 60 * MINUTE
export const DAY = 24 * HOUR
/** While somebody waits for it. */
const POLL_MS = 500
/** What works is looked at so often. */
const LOOK_MS = MINUTE
/** From here on the page says that it takes longer than it should. */
const SLOW_MS = MINUTE
/** A machine that has not answered by then never does. */
const DEAD_MS = 3 * MINUTE
export const GIVE_UP_MS = 10 * MINUTE
/** After a failure, by how many there were before. */
const AGAIN_MS = [1_000, 5_000, 15_000, 30_000, MINUTE, 5 * MINUTE]
/** So long it does not answer before a new machine takes its place. */
const SILENT_TRIES = 3
/** In which its database writes what it has. */
const GRACE_SECONDS = 20
/** After the end, from one look to the next. */
export const AFTER_END_MS = [5 * MINUTE, HOUR, DAY]
/** So long one job stays with one trial. */
const STAY_MS = 45_000

const again = (tries: number): number => AGAIN_MS[Math.min(tries, AGAIN_MS.length - 1)]!

/** Works on the trial of this id, or on the one that waits longest, until nothing has to be done in the next seconds. Its id; null when none was due. */
export async function workOnTrial(env: TrialEnv, id: string | null = null, stayMs = STAY_MS): Promise<string | null> {
  const me = randomUUID()
  const taken = await claimTrial(env.db, me, new Date(env.now()), id)
  if (!taken) return null
  const still = setInterval(() => holdTrial(env.db, me, new Date(env.now())).catch((err: unknown) => env.logger.warn('A trial could not be held', { event: 'studio_trial_hold_failed', err })), STILL_HERE_MS)
  const until = performance.now() + stayMs
  try {
    for (;;) {
      const wait = await workOnce(env, me, taken)
      if (wait === null || wait > AGAIN_MS[1]! || performance.now() + wait > until) return taken.id
      await Bun.sleep(wait)
    }
  } finally {
    clearInterval(still)
    await leaveTrial(env.db, me)
  }
}

/** The milliseconds until it is looked at again. Null: never, or another program has it. */
async function workOnce(env: TrialEnv, me: string, { id, orgId }: { id: string; orgId: string }): Promise<number | null> {
  const inOrg = <T>(name: string, fn: (tx: OrgTx) => Promise<T>): Promise<T> => env.db.withOrg(orgId, fn, { name: `studio.trials.${name}` })
  const read = () => inOrg('read', (tx) => readTrial(tx, id, me))
  let trial = await read()
  if (!trial) return null
  const work = new Work(env, me, orgId, inOrg)
  let wait: number | null
  try {
    wait = await work.step(trial)
  } catch (err) {
    trial = await read()
    if (!trial) return null
    // somebody asked for something else in the meantime
    if (err instanceof Moved) return 0
    const problem = problemOfPlace(err)
    env.logger.warn('A step of a trial failed', { event: 'studio_trial_step_failed', trial_id: id, org_id: orgId, state: trial.state, tries: trial.tries, reason: problem, err })
    wait = trial.state === 'ended' ? 5 * MINUTE : again(trial.tries)
    if (trial.state !== 'ended') await inOrg('problem', (tx) => setProblem(tx, me, trial!, problem, true)).catch(ifMoved)
  }
  trial = await read()
  if (!trial) return null
  await inOrg('next', (tx) => setNext(tx, me, trial!, wait === null ? null : new Date(env.now() + wait)))
  return wait
}

const ifMoved = (err: unknown): void => {
  if (!(err instanceof Moved)) throw err
}

class Work {
  constructor(
    private readonly env: TrialEnv,
    private readonly me: string,
    private readonly orgId: string,
    private readonly inOrg: <T>(name: string, fn: (tx: OrgTx) => Promise<T>) => Promise<T>,
  ) {}

  private now = (): Date => new Date(this.env.now())

  async step(trial: TrialRow): Promise<number | null> {
    if (trial.state === 'ended') return this.lookOnceMore(trial)
    if (trial.state === 'ending') return this.end(trial)
    const organization = await this.inOrg('organization', organizationOf)
    const why = this.whyItEnds(trial, organization === 'gone')
    if (why) {
      await this.inOrg('ends', (tx) => setState(tx, this.me, trial, 'ending', this.now(), why))
      return 0
    }
    if ((organization === 'shut' || !this.env.isOn(this.orgId)) && trial.readyAt && trial.state !== 'sleeping') {
      await this.inOrg('shut', (tx) => setState(tx, this.me, trial, 'sleeping', this.now()))
      return 0
    }
    if (organization === 'open') await this.tellTheEnd(trial)
    if (trial.state === 'sleeping') return this.rest(trial)
    return trial.state === 'ready' ? this.lookAfter(trial) : this.start(trial)
  }

  private whyItEnds(trial: TrialRow, isGone: boolean): StudioTrialEnd | null {
    if (isGone) return 'organization'
    if (trial.endsAt.getTime() <= this.env.now()) return 'over'
    return trial.state === 'making' && this.env.now() - trial.createdAt.getTime() > GIVE_UP_MS ? 'failed' : null
  }

  // ── making and waking ──────────────────────────────────────────────────────

  private async start(before: TrialRow): Promise<number> {
    const { machines, calls } = this.env
    let trial = before
    if (!trial.machineId) {
      trial = await this.inOrg('machine', async (tx) => {
        const code = trial.connectedAt || !trial.runtimeId ? null : (await giveCode(this.env, tx, trial.runtimeId)).code
        const machineId = Bun.randomUUIDv7()
        return setMachine(tx, this.me, trial, machineId, await sealKeys(this.env, tx, machineId, newTrialKeys(trial.id, code)))
      })
    }
    const keys = await this.inOrg('keys', (tx) => openKeys(this.env, tx, trial.machineId!, trial.keys!))
    if (!trial.machineRef) {
      const machine: HostedMachine = { orgId: this.orgId, spaceId: trial.id, machineId: trial.machineId!, secret: JSON.stringify(keys), env: machineEnv(this.env, trial) }
      await machines.makeSpace(machine)
      const ref = await machines.make(machine)
      trial = await this.inOrg('place', (tx) => setPlace(tx, this.me, trial, ref, this.now()))
      await machines.start(ref)
    }
    const { phase, url } = await machines.look(trial.machineRef!)
    if (phase === 'stopped' || phase === 'gone') return this.startAnew(trial)
    if (phase === 'made') await machines.start(trial.machineRef!)
    const said = url === null ? null : await askMachine(calls, url, keys.door)
    if (!said) return this.isDead(trial) ? this.startAnew(trial) : this.waitFor(trial)

    if (url !== trial.machineUrl) trial = await this.inOrg('url', (tx) => setUrl(tx, this.me, trial, url!))
    trial = await this.inOrg('heard', async (tx) => {
      const connected = trial.connectedAt !== null || (await isConnected(tx, trial.runtimeId))
      const isNew = said.version !== trial.version || (said.database && !trial.databaseAt) || (said.answers && !trial.answersAt) || (connected && !trial.connectedAt)
      return isNew ? setHeard(tx, this.me, trial, { ...said, connected }, this.now()) : trial
    })
    if (!said.database || !said.answers || !trial.connectedAt) return this.isDead(trial) ? this.startAnew(trial) : this.waitFor(trial)
    await machines.forget(trial.machineRef!)
    await this.inOrg('ready', (tx) => setReady(tx, this.me, trial, this.now()))
    this.env.logger.info('A trial is ready', { event: 'studio_trial_ready', trial_id: trial.id, org_id: this.orgId, state: trial.state, duration_ms: this.env.now() - trial.stateAt.getTime() })
    // a release may wait for it
    return 0
  }

  private isDead = (trial: TrialRow): boolean => trial.awakeSince !== null && this.env.now() - trial.awakeSince.getTime() > DEAD_MS

  private async waitFor(trial: TrialRow): Promise<number> {
    if (trial.problem !== 'slow' && this.env.now() - trial.stateAt.getTime() > SLOW_MS) await this.inOrg('slow', (tx) => setProblem(tx, this.me, trial, 'slow', false))
    return POLL_MS
  }

  /** A machine that ended by itself, or never answered. In a space that never worked, nothing is worth keeping. */
  private async startAnew(trial: TrialRow): Promise<number> {
    await this.removeMachines(trial)
    if (!trial.readyAt) await this.env.machines.removeSpace(trial.id)
    await this.inOrg('anew', async (tx) => setProblem(tx, this.me, await setMachineGone(tx, this.me, trial, this.now()), 'broken', true))
    return again(trial.tries)
  }

  // ── while it is there ──────────────────────────────────────────────────────

  private async lookAfter(trial: TrialRow): Promise<number> {
    const unusedSince = new Date(this.env.now() - this.env.config.idleMinutes * MINUTE)
    if ((trial.lastUsedAt ?? trial.createdAt) <= unusedSince) {
      await this.inOrg('sleep', (tx) => setSleeping(tx, this.me, trial, unusedSince, this.now()))
      return 0
    }
    const keys = await this.inOrg('keys', (tx) => openKeys(this.env, tx, trial.machineId!, trial.keys!))
    const said = await askMachine(this.env.calls, trial.machineUrl!, keys.door)
    if (said?.answers) {
      if (trial.tries > 0 || trial.problem || said.version !== trial.version) await this.inOrg('well', async (tx) => setHeard(tx, this.me, await setWell(tx, this.me, trial), { ...said, connected: true }, this.now()))
      return Math.min(await this.sendNext(trial, keys.door), trial.endsAt.getTime() - this.env.now())
    }
    const { phase, url } = await this.env.machines.look(trial.machineRef!)
    // it has another address since then
    if (phase === 'running' && url !== null && url !== trial.machineUrl) {
      await this.inOrg('url', (tx) => setUrl(tx, this.me, trial, url))
      return 0
    }
    if (phase === 'running' && trial.tries < SILENT_TRIES) {
      await this.inOrg('silent', (tx) => setProblem(tx, this.me, trial, 'broken', true))
      return AGAIN_MS[1]!
    }
    if (phase === 'running') await this.removeMachines(trial)
    await this.inOrg('fell', (tx) => setState(tx, this.me, trial, 'waking', this.now()))
    return 0
  }

  /** The release that waits longest (HST-2). How long until the next one, or until the trial is looked at again. */
  private async sendNext(trial: TrialRow, door: string): Promise<number> {
    const next = await this.inOrg('next_to_send', (tx) => nextToSend(tx, trial.id, this.now()))
    if (next) {
      const answer = await sendToMachine(this.env.calls, trial.machineUrl!, door, { digest: next.digest, keys: [next.key], by: next.by })
      const state = await this.inOrg('keep_answer', async (tx) => {
        const now = await keepAnswer(tx, trial.id, next, answer, this.now())
        if (now === 'active') await this.env.audit.record({ orgId: this.orgId, actor: TRIAL_ACTOR, action: 'studio.trial.release_active', target: { type: 'studio_trial', id: trial.id }, outcome: 'success', details: { releaseId: next.releaseId, version: next.version, digest: next.digest } }, tx)
        return now
      })
      if (state === 'failed') this.env.logger.warn('A release could not be used in a trial', { event: 'studio_trial_release_failed', trial_id: trial.id, org_id: this.orgId, release_id: next.releaseId, reason: answer?.ok === false ? answer.why : answer ? 'systems' : 'away' })
    }
    return Math.min(LOOK_MS, (await this.inOrg('ms_to_next', (tx) => msToNext(tx, trial.id, this.now()))) ?? LOOK_MS)
  }

  private async rest(trial: TrialRow): Promise<number> {
    if (trial.machineId) {
      if (trial.machineRef) await this.env.machines.stop(trial.machineRef, GRACE_SECONDS)
      await this.removeMachines(trial)
      await this.inOrg('asleep', (tx) => setMachineGone(tx, this.me, trial, this.now()))
    }
    if (trial.problem) await this.inOrg('well', (tx) => setWell(tx, this.me, trial))
    return Math.max(0, Math.min(HOUR, trial.endsAt.getTime() - this.env.now()))
  }

  /** Whatever machine there is of it, also one of which only the place knows. How many the place knew. */
  private async removeMachines(trial: TrialRow): Promise<number> {
    const refs = new Set((await this.env.machines.list()).filter((one) => one.spaceId === trial.id).map((one) => one.ref))
    const found = refs.size
    // of it, only a part can be left
    if (trial.machineId) refs.add(this.env.machines.refOf(trial.machineId))
    for (const ref of refs) await this.env.machines.remove(ref)
    return found
  }

  /** Once, some days before the last one, to whoever asked for it and to the Owners and Admins. */
  private async tellTheEnd(trial: TrialRow): Promise<void> {
    const before = L.tellDays * DAY
    if (trial.toldAt || !trial.readyAt || trial.endsAt.getTime() - this.env.now() > before || trial.endsAt.getTime() - trial.createdAt.getTime() <= before) return
    await this.inOrg('tell', async (tx) => {
      const told = await setToldAt(tx, this.me, trial, this.now())
      const recipients = await whoHears(tx, trial.askedBy)
      if (recipients.length === 0) return
      await this.env.notifier.notify(tx, {
        type: 'studio.trial.ends', orgId: this.orgId, recipients, actorId: null, dedupeKey: `studio:trial:ends:${trial.id}:${trial.endsAt.getTime()}`, payload: { trialId: trial.id, endsAt: told.endsAt.toISOString() },
      })
    })
  }

  // ── the end ────────────────────────────────────────────────────────────────

  private async end(before: TrialRow): Promise<number> {
    const { machines } = this.env
    let trial = before
    const done = async (proof: TrialProof) => {
      trial = await this.inOrg('proof', (tx) => setProof(tx, this.me, trial, { ...trial.proof, ...proof }))
    }
    const at = () => this.now().toISOString()
    await this.removeMachines(trial)
    await done({ machine: at() })
    await machines.removeSpace(trial.id)
    await done({ space: at(), copies: at() })
    // one that was still being made while the others were deleted
    if ((await this.removeMachines(trial)) > 0) await machines.removeSpace(trial.id)
    await this.inOrg('ended', async (tx) => {
      const now = this.now()
      // the trial first, and then its Runtime, its passes and its calls
      const held = await setMachineGone(tx, this.me, trial, now)
      if (trial.runtimeId) await dropRuntime(tx, trial.runtimeId, now)
      const ended = await setEnded(tx, this.me, held, { ...trial.proof, keys: at(), connection: at() }, now)
      await this.env.audit.record({ orgId: this.orgId, actor: TRIAL_ACTOR, action: 'studio.trial.ended', target: { type: 'studio_trial', id: trial.id }, outcome: 'success', details: { why: ended.endedWhy!, deleted: Object.keys(ended.proof!).length } }, tx)
    })
    this.env.logger.info('A trial ended, and nothing of it is left', { event: 'studio_trial_ended', trial_id: trial.id, org_id: this.orgId, reason: trial.endedWhy })
    return AFTER_END_MS[0]!
  }

  private async lookOnceMore(trial: TrialRow): Promise<number | null> {
    if (trial.tries >= AFTER_END_MS.length) return null
    const machines = await this.removeMachines(trial)
    const copies = await this.env.machines.removeSpace(trial.id)
    if (machines + copies > 0) this.env.logger.warn('Something of a trial was made after its end, and is deleted now', { event: 'studio_trial_late', trial_id: trial.id, org_id: this.orgId, machines, copies })
    const { tries } = await this.inOrg('looked', (tx) => countLook(tx, this.me, trial))
    return AFTER_END_MS[tries] ?? null
  }
}

/** Its Runtime is none of the organisation any more: whoever waits for something in it hears so. */
export async function dropRuntime(tx: OrgTx, id: string, at: Date): Promise<void> {
  await holdWorkOf(tx, id)
  await failOpenOrders(tx, id, 'key_taken_back', at)
  await tx.named('studio.runtimes.keep_tries')`select studio_keep_tries(${id})`
  await tx.named('studio.trials.drop_runtime')`delete from studio_runtimes where org_id = ${tx.orgId} and id = ${id}`
  await tellRuntime(tx, id)
}

/** Those who look after the Runtimes, and whoever asked for the trial. */
async function whoHears(tx: OrgTx, askedBy: string | null): Promise<string[]> {
  const rows = await forNobody(tx, () => tx.named('studio.trials.who_hears')<{ id: string }>`
    select m.user_id::text as id from memberships m where m.org_id = ${tx.orgId} and (${memberMay(tx, 'studio.runtime.manage')} or m.user_id = ${askedBy}) and (m.ends_at is null or m.ends_at > now()) order by 1`)
  return rows.map(({ id }) => id)
}

/** What the program in the machine reads of itself. Nothing of it is a secret, and nothing says whose it is. Its gateway to the internet reads it too, and lets it reach Studio alone: not even the hosts that every workspace reaches. */
export function machineEnv({ config, nexgileEnv, studioAddress }: Pick<TrialEnv, 'config' | 'nexgileEnv' | 'studioAddress'>, trial: Pick<TrialRow, 'label'>): Record<string, string> {
  return {
    NEXGILE_ENV: nexgileEnv,
    NEXGILE_EGRESS_BROWSE_MODE: 'allowlist',
    NEXGILE_EGRESS_ALLOWED_DOMAINS: new URL(studioAddress).hostname,
    NEXGILE_EGRESS_ONLY_LISTED: '1',
    NEXGILE_TRIAL_ADDRESS: addressOf(config, trial.label),
    NEXGILE_TRIAL_STUDIO: studioAddress,
    NEXGILE_TRIAL_MODELS: config.models.list.map(({ role, model, inputUsd, outputUsd }) => `${role}=${model}:${inputUsd}:${outputUsd}`).join(','),
  }
}

/** Machines at the place that no trial knows: what a program that was stopped left, or a slow place made too late. How many it deleted. */
export async function removeStrangers(env: TrialEnv): Promise<number> {
  const found = await env.machines.list()
  const strange = await strangeMachines(env.db, found)
  let removed = 0
  for (const { ref, machineId, spaceId } of found) {
    if (!strange.has(machineId)) continue
    env.logger.warn('A machine that belongs to no trial is deleted', { event: 'studio_trial_stranger', trial_id: spaceId })
    await env.machines.remove(ref)
    removed++
  }
  return removed
}
