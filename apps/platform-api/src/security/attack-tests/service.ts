/**
 * Attack tests: targets, the agreement, and the run's life (SCN-6). Whether the person may act is checked by the routes; this layer keeps the rules of the feature:
 * a target must prove ownership before a run, an owner must have accepted the agreement with a fresh sign-in, and the window must be open now. The proof reaches the
 * network, so it happens outside a transaction (like a search that asks a Git host): the token is read in one transaction, looked for, and the outcome written in
 * another. A run needs a runner and a model; where there is none it stands still with a reason, and nothing leaves.
 */
import { createJobQueue, type Db, type OrgTx } from '@nexgile/db'
import { packEncrypted, unpackEncrypted } from '../../notifications/email-data.ts'
import { ApiError } from '../../http/errors.ts'
import type { FindingActor } from '../findings/types.ts'
import type { AttackTestEnv } from './env.ts'
import { ACCOUNT_KEY_LABEL, PROOF_KEY_LABEL } from './env.ts'
import { makeProofToken, type ProofResult, proofPlace, proveOwnership } from './proof.ts'
import {
  type AgreementRow,
  insertRun,
  holdTargets,
  holesOf,
  insertTarget,
  isRepositoryThere,
  readAgreement,
  readRun,
  readTarget,
  removeTarget,
  RUN_JOB,
  RUN_MAX_ATTEMPTS,
  runAt,
  type RunRow,
  setRunStatus,
  setTargetProof,
  setTargetRepository,
  type TargetRow,
  targetsAt,
  tokenOf,
  upsertAgreement,
  agreementSecrets,
} from './store.ts'
import { ATTACK_TEST_LIMITS, type AttackTestCheck, type AttackTestRefusal } from '@nexgile/platform-client'

/** Jobs go in only in the transaction of the change they follow from, so this queue never connects itself. */
const IN_TX = createJobQueue(
  new Proxy({} as Db, {
    get() {
      throw new Error('the jobs of a run are put in with the change that they follow from')
    },
  }),
)

/** Whoever asks may open the repository: the routes looked at it. Here it has to be there. */
async function assertRepository(tx: OrgTx, repositoryId: string | null): Promise<void> {
  if (repositoryId !== null && !(await isRepositoryThere(tx, repositoryId))) throw new ApiError('not_found', 'The repository was not found.')
}

const byWhom = (actor: FindingActor) => ({ actor: actor.audit })

/** A fresh target, with the place and token the organisation must put to prove it owns the address. */
export async function addTarget(
  env: AttackTestEnv,
  orgId: string,
  input: { address: string; proof: 'file' | 'dns'; repositoryId: string | null },
  actor: FindingActor,
): Promise<{ id: string; proof: 'file' | 'dns'; proofAt: string; token: string }> {
  const id = Bun.randomUUIDv7()
  const token = makeProofToken(() => Bun.randomUUIDv7().replace(/-/g, ''))
  const now = new Date(env.now())
  await env.db.withOrg(
    orgId,
    async (tx) => {
      await assertRepository(tx, input.repositoryId)
      const sealed = packEncrypted(await env.keys.encryptForOrg(tx, { label: PROOF_KEY_LABEL, id }, token))
      const isNew = await insertTarget(tx, { id, address: input.address.trim().toLowerCase(), proof: input.proof, proofAt: proofPlace(input.proof, input.address.trim().toLowerCase()), token: sealed, repositoryId: input.repositoryId, createdBy: actor.userId, now })
      if (!isNew) throw new ApiError('conflict', 'This address is a target already.', { details: { reason: 'address_taken' } })
      await env.audit.record({ action: 'attack_test.target_added', orgId, ...byWhom(actor), target: { type: 'attack_test_target', id }, outcome: 'success', details: { proof: input.proof, ...(input.repositoryId && { repository_id: input.repositoryId }) } }, tx)
    },
    { ...(actor.userId ? { userId: actor.userId } : {}), name: 'attack_test.add' },
  )
  return { id, proof: input.proof, proofAt: proofPlace(input.proof, input.address.trim().toLowerCase()), token }
}

/** Which repository the app at this address is built from: the holes of the next runs go into the list as findings of it. Null: none. */
export async function placeTarget(env: AttackTestEnv, orgId: string, id: string, repositoryId: string | null, actor: FindingActor): Promise<TargetRow> {
  return env.db.withOrg(
    orgId,
    async (tx) => {
      const target = await readTarget(tx, id, { lock: true })
      if (!target) throw new ApiError('not_found', 'The target was not found.')
      if (target.repositoryId === repositoryId) return target
      await assertRepository(tx, repositoryId)
      await setTargetRepository(tx, id, repositoryId, new Date(env.now()))
      await env.audit.record({ action: 'attack_test.target_placed', orgId, ...byWhom(actor), target: { type: 'attack_test_target', id }, outcome: 'success', details: { from: target.repositoryId, to: repositoryId } }, tx)
      return (await readTarget(tx, id))!
    },
    { ...(actor.userId ? { userId: actor.userId } : {}), name: 'attack_test.place' },
  )
}

export async function removeTargetById(env: AttackTestEnv, orgId: string, id: string, actor: FindingActor): Promise<void> {
  await env.db.withOrg(
    orgId,
    async (tx) => {
      const target = await readTarget(tx, id, { lock: true })
      if (!target) throw new ApiError('not_found', 'The target was not found.')
      await removeTarget(tx, id)
      await env.audit.record({ action: 'attack_test.target_removed', orgId, ...byWhom(actor), target: { type: 'attack_test_target', id }, outcome: 'success', details: {} }, tx)
    },
    { ...(actor.userId ? { userId: actor.userId } : {}), name: 'attack_test.remove' },
  )
}

/** Looks at the proof of one target, reaching the network outside a transaction, and writes what it found. `also` joins that transaction. Null: no such target. */
async function lookAtProof(env: AttackTestEnv, orgId: string, id: string, by: { userId?: string; name: string }, also?: (tx: OrgTx, found: ProofResult) => Promise<unknown>): Promise<ProofResult | null> {
  const read = await env.db.withOrg(
    orgId,
    async (tx) => {
      const target = await readTarget(tx, id)
      const sealed = target ? await tokenOf(tx, id) : null
      return target && sealed ? { target, token: new TextDecoder().decode(await env.keys.decryptForOrg(tx, { label: PROOF_KEY_LABEL, id }, unpackEncrypted(sealed))) } : null
    },
    { name: 'attack_test.verify_read' },
  )
  if (!read) return null
  const found = await proveOwnership(env.reach, { address: read.target.address, proof: read.target.proof }, read.token)
  await env.db.withOrg(
    orgId,
    async (tx) => {
      await setTargetProof(tx, id, found.ownership, found.refusal, new Date(env.now()))
      await also?.(tx, found)
    },
    by,
  )
  return found
}

/** Looks again whether the organisation owns the target, for the person who asks, and writes the outcome. */
export async function verifyTarget(env: AttackTestEnv, orgId: string, id: string, actor: FindingActor): Promise<TargetRow> {
  const found = await lookAtProof(env, orgId, id, { ...(actor.userId ? { userId: actor.userId } : {}), name: 'attack_test.verify' }, async (tx, { ownership, refusal }) => {
    await env.audit.record({ action: 'attack_test.verified', orgId, ...byWhom(actor), target: { type: 'attack_test_target', id }, outcome: ownership === 'proven' ? 'success' : 'denied', details: { ownership, ...(refusal ? { refusal } : {}) } }, tx)
  })
  const after = found ? await env.db.withOrg(orgId, (tx) => readTarget(tx, id), { name: 'attack_test.verified' }) : null
  if (!after) throw new ApiError('not_found', 'The target was not found.')
  return after
}

/**
 * Looks at the proof of every address that a run may reach, before the run: each one needs its own. Answers the first that is not proven now, or null when all
 * are. An address without a target of this organisation was never proven by anybody here.
 */
export async function unprovenOf(env: AttackTestEnv, orgId: string, addresses: readonly string[]): Promise<{ address: string; refusal: AttackTestRefusal | null } | null> {
  const targets = await env.db.withOrg(orgId, (tx) => targetsAt(tx, addresses), { name: 'attack_test.agreed_targets' })
  for (const address of addresses) {
    const target = targets.find((one) => one.address.toLowerCase() === address)
    const found = target ? await lookAtProof(env, orgId, target.id, { name: 'attack_test.verify_again' }) : null
    if (found?.ownership !== 'proven') return { address, refusal: found?.refusal ?? null }
  }
  return null
}

export interface AgreementInput {
  addresses: string[]
  window: { days: number[]; fromHour: number; toHour: number; timeZone: string }
  ratePerSecond: number
  accounts: string[]
  /** A credential per account the run signs in with, by email. Write-only: never returned. Undefined keeps the stored credentials; an empty map clears them. */
  secrets?: Record<string, string>
  contact: string
  version: number
}

/** Accepts the agreement for a target. The route enforces the fresh sign-in; this writes it, with the target's own address always allowed. */
export async function acceptAgreement(env: AttackTestEnv, orgId: string, id: string, input: AgreementInput, actor: FindingActor): Promise<AgreementRow> {
  const now = new Date(env.now())
  return env.db.withOrg(
    orgId,
    async (tx) => {
      const target = await readTarget(tx, id, { lock: true })
      if (!target) throw new ApiError('not_found', 'The target was not found.')
      const current = await readAgreement(tx, id)
      if ((current?.version ?? 0) !== input.version) throw new ApiError('version_conflict', 'The agreement changed since you read it.')
      const addresses = [...new Set([target.address, ...input.addresses].map((a) => a.trim().toLowerCase()))]
      // an address beside the target's own is a target too, with a proof of its own: an agreement never opens the system of somebody else
      const others = addresses.slice(1)
      const proven = new Set((others.length > 0 ? await targetsAt(tx, others) : []).filter((one) => one.ownership === 'proven').map((one) => one.address.toLowerCase()))
      const open = others.filter((address) => !proven.has(address))
      if (open.length > 0) throw new ApiError('validation_failed', 'Each address needs a proof that it is yours. Add it as a target and prove it first.', { details: open.map((address) => ({ path: 'body.addresses', message: `${address} is not proven` })) })
      const accounts = input.accounts.map((a) => a.trim().toLowerCase())
      // a credential may be given only for an account the agreement names; each is kept on the platform, encrypted under the org key, and never read back
      let withSecret = 0
      let accountSecrets: Uint8Array | null
      if (input.secrets === undefined) accountSecrets = await agreementSecrets(tx, id)
      else {
        const known = new Set(accounts)
        const pairs = Object.entries(input.secrets).map(([email, password]) => [email.trim().toLowerCase(), password] as const).filter(([, password]) => password.length > 0)
        const stray = pairs.filter(([email]) => !known.has(email)).map(([email]) => email)
        if (stray.length > 0) throw new ApiError('validation_failed', 'A sign-in credential was given for an account the agreement does not name.', { details: stray.map((email) => ({ path: 'body.secrets', message: `${email} is not one of the accounts` })) })
        withSecret = pairs.length
        accountSecrets = pairs.length === 0 ? null : packEncrypted(await env.keys.encryptForOrg(tx, { label: ACCOUNT_KEY_LABEL, id }, JSON.stringify(Object.fromEntries(pairs))))
      }
      const saved = await upsertAgreement(tx, {
        targetId: id,
        addresses,
        windowDays: [...new Set(input.window.days)].sort((a, b) => a - b),
        windowFromHour: input.window.fromHour,
        windowToHour: input.window.toHour,
        windowTimeZone: input.window.timeZone,
        ratePerSecond: input.ratePerSecond,
        accounts,
        contact: input.contact,
        accountSecrets,
        acceptedBy: actor.userId,
        now,
      })
      await env.audit.record({ action: 'attack_test.agreed', orgId, ...byWhom(actor), target: { type: 'attack_test_target', id }, outcome: 'success', details: { addresses: addresses.length, rate_per_second: input.ratePerSecond, ...(input.secrets !== undefined && { accounts_with_sign_in: withSecret }) } }, tx)
      return saved
    },
    { ...(actor.userId ? { userId: actor.userId } : {}), name: 'attack_test.agree' },
  )
}

/** Whether the window is open at `at`, read in the agreement's time zone. */
export function windowOpen(window: { days: number[]; fromHour: number; toHour: number; timeZone: string }, at: Date): boolean {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: window.timeZone, weekday: 'short', hour: 'numeric', hour12: false }).formatToParts(at)
  const weekdayName = parts.find((p) => p.type === 'weekday')?.value ?? ''
  const hour = Number(parts.find((p) => p.type === 'hour')?.value ?? '-1')
  const day = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(weekdayName)
  if (day < 0 || !window.days.includes(day)) return false
  return window.fromHour <= window.toHour ? hour >= window.fromHour && hour < window.toHour : hour >= window.fromHour || hour < window.toHour
}

/**
 * Starts a run, after proof, agreement and the open window. The proof of every agreed address is looked at again now, and once more when the run begins (jobs.ts).
 * Snapshots the agreement so a later change does not widen it. Stands still without a runner.
 */
export async function startRun(env: AttackTestEnv, orgId: string, input: { targetId: string; checks: AttackTestCheck[]; limitUsd: number; recheckFindings?: string[] }, actor: FindingActor): Promise<RunRow> {
  const agreed = await env.db.withOrg(orgId, async (tx) => ((await readTarget(tx, input.targetId))?.ownership === 'proven' ? await readAgreement(tx, input.targetId) : null), { name: 'attack_test.start_read' })
  const lost = agreed ? await unprovenOf(env, orgId, agreed.addresses) : null
  if (lost) throw new ApiError('precondition_failed', `The proof that ${lost.address} is yours was not found.`)
  const id = Bun.randomUUIDv7()
  const now = new Date(env.now())
  return env.db.withOrg(
    orgId,
    async (tx) => {
      if (agreed) await holdTargets(tx, agreed.addresses)
      const target = await readTarget(tx, input.targetId, { lock: true })
      if (!target) throw new ApiError('not_found', 'The target was not found.')
      if (target.ownership !== 'proven') throw new ApiError('precondition_failed', 'The target has not proven it is owned.')
      const agreement = await readAgreement(tx, input.targetId)
      if (!agreement || agreement.acceptedAt === null) throw new ApiError('precondition_failed', 'No agreement has been accepted for this target.')
      if (!windowOpen({ days: agreement.windowDays, fromHour: agreement.windowFromHour, toHour: agreement.windowToHour, timeZone: agreement.windowTimeZone }, now))
        throw new ApiError('precondition_failed', 'The time window of the agreement is not open now.')
      // the proofs were looked at a moment ago for the agreement of then
      if (agreement.version !== agreed?.version) throw new ApiError('version_conflict', 'The agreement changed just now. Start the run again.')
      // the agreed pace is that of the address: two runs beside each other would double it
      const other = await runAt(tx, agreement.addresses)
      if (other) throw new ApiError('conflict', 'Another attack test of this address is not over yet.', { details: { reason: 'run_open', runId: other } })
      await insertRun(tx, {
        id,
        targetId: input.targetId,
        checks: [...new Set(input.checks)],
        allowedAddresses: agreement.addresses,
        accounts: agreement.accounts,
        ratePerSecond: agreement.ratePerSecond,
        windowDays: agreement.windowDays,
        windowFromHour: agreement.windowFromHour,
        windowToHour: agreement.windowToHour,
        windowTimeZone: agreement.windowTimeZone,
        limitUsd: input.limitUsd,
        ...(input.recheckFindings && input.recheckFindings.length > 0 && { recheckFindings: input.recheckFindings }),
        createdBy: actor.userId,
        now,
      })
      await IN_TX.enqueue({ kind: RUN_JOB, orgId, payload: { runId: id }, dedupeKey: `attack_test:${id}:start`, maxAttempts: RUN_MAX_ATTEMPTS }, tx)
      await env.audit.record({ action: 'attack_test.started', orgId, ...byWhom(actor), target: { type: 'attack_test', id }, outcome: 'success', details: { target_id: input.targetId, checks: input.checks.length, ...(input.recheckFindings?.length ? { recheck: input.recheckFindings.length } : {}) } }, tx)
      const row = await readRun(tx, id)
      return row!
    },
    { ...(actor.userId ? { userId: actor.userId } : {}), name: 'attack_test.start' },
  )
}

/**
 * Re-checks the holes of an earlier run after a repair — "run only that test again". It starts a fresh run against the same target, limited to the kinds of check
 * the chosen holes need, and marks it as re-checking their findings: a finding the run no longer gets in by closes as repaired when it ends, while one it still
 * gets in by stays open. Only holes that became a finding in the list can be re-checked.
 */
export async function recheckHoles(env: AttackTestEnv, orgId: string, input: { runId: string; holeIds: string[] }, actor: FindingActor): Promise<RunRow> {
  const { targetId, checks, findingIds } = await env.db.withOrg(orgId, async (tx) => {
    const run = await readRun(tx, input.runId)
    if (!run) throw new ApiError('not_found', 'The run was not found.')
    const wanted = new Set(input.holeIds)
    const holes = (await holesOf(tx, input.runId)).filter((hole) => wanted.has(hole.id) && hole.findingId !== null && !hole.isTrap)
    if (holes.length === 0) throw new ApiError('validation_failed', 'Choose at least one hole that became a finding in the list.', { details: { reason: 'no_holes' } })
    return { targetId: run.targetId, checks: [...new Set(holes.map((hole) => hole.checkKind))], findingIds: [...new Set(holes.map((hole) => hole.findingId!))] }
  }, { name: 'attack_test.recheck_read' })
  return startRun(env, orgId, { targetId, checks, limitUsd: ATTACK_TEST_LIMITS.usd, recheckFindings: findingIds }, actor)
}

/** **Stop now**: the run is set to stopping/stopped so its gateway lets nothing more out. */
export async function stopRun(env: AttackTestEnv, orgId: string, id: string, actor: FindingActor): Promise<RunRow> {
  const now = new Date(env.now())
  return env.db.withOrg(
    orgId,
    async (tx) => {
      const run = await readRun(tx, id, { lock: true })
      if (!run) throw new ApiError('not_found', 'The run was not found.')
      const open = run.status === 'running' || run.status === 'queued' || run.status === 'stopping'
      // a run at work ends by itself within a second and says then why (jobs.ts); pressed once more, or while it waits, it is over at once
      if (run.status === 'running') await setRunStatus(tx, id, { status: 'stopping', stoppedBy: actor.userId, now })
      else if (open) await setRunStatus(tx, id, { status: 'stopped', reason: 'person_stopped', stoppedBy: run.stoppedBy ?? actor.userId, endedAt: now, now })
      await env.audit.record({ action: 'attack_test.stopped', orgId, ...byWhom(actor), target: { type: 'attack_test', id }, outcome: 'success', details: {} }, tx)
      const row = await readRun(tx, id)
      return row!
    },
    { ...(actor.userId ? { userId: actor.userId } : {}), name: 'attack_test.stop' },
  )
}
