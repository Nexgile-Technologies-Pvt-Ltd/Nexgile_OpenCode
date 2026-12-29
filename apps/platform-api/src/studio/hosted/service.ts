/**
 * What people do with the trial of their organisation (HST-1): ask for one, wake it, open it and end it. What then happens to it is steps.ts: here is only
 * written down what is wanted, in the transaction of the request, and a job looks at it at once.
 */
import { createHash, randomBytes } from 'node:crypto'
import type { JobQueue, OrgTx } from '@nexgile/db'
import { STUDIO_RUNTIME_LIMITS, STUDIO_TRIAL_LIMITS as L, STUDIO_TRIAL_PARTS, type StudioTrial, type StudioTrialLook } from '@nexgile/platform-client'
import type { AuditAction, AuditDetailsOf } from '../../audit/catalogue.ts'
import type { AuditSink } from '../../audit/sink.ts'
import { ApiError } from '../../http/errors.ts'
import type { StudioActor } from '../projects/service.ts'
import { countRuntimes } from '../runtimes/store.ts'
import { TRIAL_PATHS } from './call.ts'
import { addressOf, type TrialsConfig } from './settings.ts'
import { lastSent } from './releases.ts'
import { DAY } from './steps.ts'
import { askState, countOwnTrials, findTrial, insertTrial, lockAndCountTrials, lockOpenTrial, readTrial, type TrialRow } from './store.ts'

export const TRIALS_FLAG = 'studio.gaps.hst'
export const TRIAL_STEP_JOB = 'studio.trials.step'
/** Its name among the Runtimes of the organisation, which nobody changes. */
export const TRIAL_RUNTIME_NAME = 'Trial Runtime (hosted by Nexgile)'
/** A code that opens the trial in a browser works for this long, and once. */
const CODE_MS = 60_000

export interface TrialServiceEnv {
  config: TrialsConfig
  audit: AuditSink
  queue: JobQueue
  now(): number
}

/** What the person may do with it. */
export interface TrialRights {
  use: boolean
  manage: boolean
  /** Looks after the trials of all organisations. */
  operate: boolean
}

export const hashOfPass = (pass: string): Uint8Array => createHash('sha256').update(pass).digest()
export const newPass = (): string => randomBytes(32).toString('base64url')
/** 100 bits: nobody finds the address of another one. */
export const newLabel = (): string => Array.from(randomBytes(20), (byte) => 'abcdefghijklmnopqrstuvwxyz234567'[byte % 32]!).join('')

const personOf = (id: string | null, name: string | null) => (id ? { id, name: name?.slice(0, 200) ?? null } : null)

export function trialJson(row: TrialRow): StudioTrial {
  const { proof } = row
  return {
    id: row.id, state: row.state, askedBy: personOf(row.askedBy, row.askedByName), createdAt: row.createdAt.toISOString(), readyAt: row.readyAt?.toISOString() ?? null, place: row.place,
    steps: [
      { step: 'space', doneAt: row.spaceAt?.toISOString() ?? null },
      { step: 'database', doneAt: row.databaseAt?.toISOString() ?? null },
      { step: 'answers', doneAt: row.answersAt?.toISOString() ?? null },
      { step: 'connected', doneAt: row.connectedAt?.toISOString() ?? null },
    ],
    endsAt: row.endsAt.toISOString(), limitUsd: row.limitUsd, spentUsd: row.spentUsd, version: row.version, problem: row.problem,
    ended: row.endedWhy ? { why: row.endedWhy, by: personOf(row.endedBy, row.endedByName) } : null,
    deleted: row.endedAt && proof ? { at: row.endedAt.toISOString(), parts: STUDIO_TRIAL_PARTS.flatMap((part) => (proof[part] ? [{ part, goneAt: proof[part] }] : [])) } : null,
  }
}

export async function lookAtTrial({ config }: Pick<TrialServiceEnv, 'config'>, tx: OrgTx, actor: Pick<StudioActor, 'userId'>, rights: TrialRights): Promise<StudioTrialLook> {
  const row = await findTrial(tx)
  const isOpen = row !== null && row.state !== 'ended' && row.state !== 'ending'
  return {
    trial: row && trialJson(row),
    release: isOpen ? await lastSent(tx, row.id) : null,
    offer: { place: config.place, days: config.days, limitUsd: String(config.limitUsd), idleMinutes: config.idleMinutes, left: Math.max(0, L.perOrganization - (await countOwnTrials(tx))) },
    may: { use: rights.use, end: isOpen && mayEnd(row, actor, rights), operate: rights.operate },
  }
}

const mayEnd = (row: TrialRow, actor: Pick<StudioActor, 'userId'>, rights: Omit<TrialRights, 'operate'>): boolean => rights.manage || (rights.use && actor.userId !== null && row.askedBy === actor.userId)

export function record<A extends AuditAction>(env: Pick<TrialServiceEnv, 'audit'>, tx: OrgTx, actor: StudioActor, action: A, trialId: string, details: AuditDetailsOf<A>): Promise<void> {
  return env.audit.record({ orgId: tx.orgId, actor: actor.audit, action, target: { type: 'studio_trial', id: trialId }, outcome: 'success', ...actor.meta, details }, tx)
}

/** A job looks at it as soon as this transaction ends. */
export const hurry = (env: Pick<TrialServiceEnv, 'queue'>, tx: OrgTx, trialId: string) => env.queue.enqueue({ kind: TRIAL_STEP_JOB, orgId: tx.orgId, payload: { trial_id: trialId } }, tx)

/** Asks for one. Whoever comes second, at the same moment or later, gets the one that is there. */
export async function askForTrial(env: TrialServiceEnv, tx: OrgTx, actor: StudioActor): Promise<void> {
  const { config } = env
  const all = await lockAndCountTrials(tx)
  if (await lockOpenTrial(tx)) return
  if ((await countOwnTrials(tx)) >= L.perOrganization) {
    throw new ApiError('limit_reached', `This organisation had ${L.perOrganization} trials already. The next step is a Runtime in your own network.`, { details: { limit: 'studio_trials_per_org', max: L.perOrganization } })
  }
  if (all >= config.most) throw new ApiError('limit_reached', 'All places for trials are taken now. Try again tomorrow.', { details: { limit: 'studio_trials', max: config.most } })
  if ((await countRuntimes(tx)) >= STUDIO_RUNTIME_LIMITS.runtimes) {
    throw new ApiError('limit_reached', `An organisation can connect at most ${STUDIO_RUNTIME_LIMITS.runtimes} Runtimes. Remove one that is not used any more.`, { details: { limit: 'studio_runtimes_per_org', max: STUDIO_RUNTIME_LIMITS.runtimes } })
  }
  const at = new Date(env.now())
  const [id, runtimeId] = [Bun.randomUUIDv7(), Bun.randomUUIDv7()]
  await tx.named('studio.trials.runtime')`insert into studio_runtimes (id, org_id, name, created_by, created_at) values (${runtimeId}, ${tx.orgId}, ${TRIAL_RUNTIME_NAME}, ${actor.userId}, ${at})`
  await insertTrial(tx, { id, label: newLabel(), place: config.place, askedBy: actor.userId, endsAt: new Date(at.getTime() + config.days * DAY), limitUsd: config.limitUsd, runtimeId }, at)
  await record(env, tx, actor, 'studio.trial.asked', id, { runtimeId, days: config.days })
  await hurry(env, tx, id)
}

const none = () => new ApiError('not_found', 'There is no trial.')

/** It slept. When it does not, nothing has to be done. */
export async function wakeTrial(env: TrialServiceEnv, tx: OrgTx, actor: StudioActor): Promise<void> {
  const row = await lockOpenTrial(tx)
  if (!row) throw none()
  if (row.state !== 'sleeping') return
  await askState(tx, row.id, ['sleeping'], 'waking', new Date(env.now()))
  await record(env, tx, actor, 'studio.trial.woken', row.id, {})
  await hurry(env, tx, row.id)
}

/** Everything of it is deleted now. */
export async function endTrial(env: TrialServiceEnv, tx: OrgTx, actor: StudioActor, trialId: string, rights: Omit<TrialRights, 'operate'>): Promise<void> {
  const row = await lockOpenTrial(tx)
  if (!row || row.id !== trialId) {
    // it ended in the meantime
    if (await readTrial(tx, trialId)) return
    throw none()
  }
  if (row.state === 'ending') return
  if (!mayEnd(row, actor, rights)) throw new ApiError('forbidden', 'Whoever asked for the trial ends it, or an Owner or Admin.')
  await askState(tx, row.id, [row.state], 'ending', new Date(env.now()), { why: 'asked', by: actor.userId })
  await record(env, tx, actor, 'studio.trial.end_asked', row.id, {})
  await hurry(env, tx, row.id)
}

/** The address that opens it in the browser of this person: with a code that works once. Null: there is none that one can open now. */
export async function enterTrial(env: TrialServiceEnv, tx: OrgTx, actor: StudioActor & { userId: string }, sessionId: string, to: string): Promise<string | null> {
  const row = await lockOpenTrial(tx)
  if (!row || !row.readyAt || row.state === 'ending') return null
  const at = new Date(env.now())
  const code = newPass()
  await tx.named('studio.trials.code')`
    insert into studio_trial_passes (org_id, trial_id, hash, kind, user_id, session_id, created_at, expires_at)
    values (${tx.orgId}, ${row.id}, ${hashOfPass(code)}, 'code', ${actor.userId}, ${sessionId}, ${at}, ${new Date(at.getTime() + CODE_MS)})`
  if (row.state === 'sleeping') {
    await askState(tx, row.id, ['sleeping'], 'waking', at)
    await hurry(env, tx, row.id)
  }
  await record(env, tx, actor, 'studio.trial.entered', row.id, {})
  return `${addressOf(env.config, row.label)}${TRIAL_PATHS}/enter?${new URLSearchParams({ code, to })}`
}
