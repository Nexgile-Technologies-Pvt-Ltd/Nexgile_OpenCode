/**
 * The run job (SCN-6, #2361): the handler that actually carries out a run that `startRun` queued. It reads the run,
 * builds the run's gateway from the snapshot the agreement left, drives the engine with the model, and writes the
 * requests, the findings, the report and the end state. The model and the way a request reaches the target are given
 * by the env: a real run has them from the runner workspace; without them the run stands still with a reason, so
 * nothing ever leaves without a model to judge what comes back.
 *
 * The network happens outside a transaction (a run makes many slow requests): the status is set to running in one
 * transaction, each request and finding is written in its own short one as it happens, and the end state in a last
 * one. Stop now is honoured within about a second — a poll of the run's status closes the gateway.
 */
import type { OrgTx } from '@nexgile/db'
import type { AttackTestReason } from '@nexgile/platform-client'
import { memberNow } from '../../authz/own-roles.ts'
import { memberAllows } from '../../authz/policy.ts'
import type { JobRegistry } from '../../jobs/registry.ts'
import { AttackGateway } from './gateway.ts'
import { runAttackEngine } from './engine.ts'
import { takeHoles } from './holes.ts'
import type { AttackTestEnv } from './env.ts'
import { addRunFinding, readRun, RUN_JOB, RUN_MAX_ATTEMPTS, setRunStatus, type RunRow } from './store.ts'
import { recordProbe, unprovenOf, windowOpen } from './service.ts'
import { ModelUnavailable } from './model.ts'

const STOP_POLL_MS = 500

export function registerAttackTestJobs(registry: JobRegistry, envOf: () => AttackTestEnv): void {
  registry.register(RUN_JOB, {
    maxAttempts: RUN_MAX_ATTEMPTS,
    samplePayload: { runId: '01a2cd2d-7436-7123-93dd-347db070fbb9' },
    async handler(payload, ctx) {
      const env = envOf()
      if (env && ctx.orgId && typeof payload.runId === 'string') await executeRun(env, ctx.orgId, payload.runId)
    },
  })
}

const isInHours = (run: RunRow, at: Date): boolean => windowOpen({ days: run.windowDays, fromHour: run.windowFromHour, toHour: run.windowToHour, timeZone: run.windowTimeZone }, at)

/** What forbids the next request of a run, whoever started it and however long ago: the switch, the agreed hours, and a person who may not start one any more. */
async function haltOf(env: AttackTestEnv, tx: OrgTx, run: RunRow): Promise<AttackTestReason | null> {
  if (!env.enabled(tx.orgId)) return 'switched_off'
  if (!isInHours(run, new Date(env.now()))) return 'window_closed'
  const who = run.createdBy ? await memberNow(tx, run.createdBy) : null
  return who && memberAllows(who, 'security.manage') ? null : 'person_left'
}

/** What was shown goes into the list. A mistake there does not keep the run from ending: its holes stand on its own page too. */
async function listHoles(env: AttackTestEnv, orgId: string, run: RunRow): Promise<void> {
  try {
    await env.db.withOrg(orgId, (tx) => takeHoles(tx, env.findings, run), { name: 'attack_test.run_holes' })
  } catch (err) {
    env.logger.error('The holes of an attack test were not taken into the list', { event: 'attack_test_holes_failed', run_id: run.id, err })
  }
}

/** Carries out one queued run. Idempotent: a run that is not `queued` is left alone. */
export async function executeRun(env: AttackTestEnv, orgId: string, runId: string): Promise<void> {
  const nowDate = () => new Date(env.now())
  const waiting = await env.db.withOrg(orgId, (tx) => readRun(tx, runId), { name: 'attack_test.run_read' })
  if (!waiting || waiting.status !== 'queued') return
  // it may have waited for hours since it was started: everything that had to hold then has to hold now, and the proofs are looked at again
  let refused = await env.db.withOrg(orgId, (tx) => haltOf(env, tx, waiting), { name: 'attack_test.run_check' })
  if (!refused) {
    const lost = await unprovenOf(env, orgId, waiting.allowedAddresses)
    if (lost) refused = lost.refusal === 'another_owner' ? 'another_owner' : 'proof_lost'
  }
  if (refused) {
    const reason = refused
    await env.db.withOrg(orgId, async (tx) => {
      if ((await readRun(tx, runId, { lock: true }))?.status === 'queued') await setRunStatus(tx, runId, { status: 'stopped', reason, endedAt: nowDate(), now: nowDate() })
    }, { name: 'attack_test.run_refused' })
    return
  }
  const begun = await env.db.withOrg(
    orgId,
    async (tx) => {
      const run = await readRun(tx, runId, { lock: true })
      if (!run || run.status !== 'queued') return null
      const model = env.attackModel?.({ orgId, address: run.address, checks: run.checks, limitUsd: Number(run.limitUsd) }) ?? null
      if (!model || !env.attackFetch) {
        // nothing to drive the run with, so it stands still until a run with a model picks it up
        await setRunStatus(tx, runId, { status: 'queued', reason: 'model_unavailable', now: nowDate() })
        return null
      }
      await setRunStatus(tx, runId, { status: 'running', reason: null, startedAt: nowDate(), now: nowDate() })
      return { run, model }
    },
    { name: 'attack_test.run_begin' },
  )
  if (!begun) return
  const { run, model } = begun
  const fetchThrough = env.attackFetch!
  const gateway = new AttackGateway(run.allowedAddresses, run.ratePerSecond)

  // the first thing that ends it closes the gateway. The hours are looked at before and after each request; Stop now, the switch and the rights of whoever
  // started it by a poll, so they hold within about a second
  const ended: { by: AttackTestReason | null } = { by: null }
  const end = (reason: AttackTestReason) => { ended.by ??= reason; gateway.close() }
  const poll = setInterval(() => {
    void env.db
      .withOrg(orgId, async (tx) => {
        const row = await readRun(tx, runId)
        return !row || row.status === 'stopping' || row.status === 'stopped' ? 'person_stopped' : haltOf(env, tx, row)
      }, { name: 'attack_test.run_watch' })
      .then((reason) => { if (reason) end(reason) })
      .catch(() => {})
  }, STOP_POLL_MS)

  let result
  try {
    result = await runAttackEngine(
      model,
      { target: run.address, checks: run.checks, limitUsd: Number(run.limitUsd) },
      {
        gateway,
        reach: env.reach,
        fetch: fetchThrough,
        now: env.now,
        stopped: () => {
          if (!isInHours(run, nowDate())) end('window_closed')
          return ended.by !== null
        },
        onRequest: (r) =>
          env.db.withOrg(orgId, (tx) => recordProbe(tx, { id: runId, seq: r.seq }, { method: r.probe.method, host: r.probe.host, path: r.probe.path, purpose: r.probe.purpose, allowed: r.allowed, refused: r.refused, status: r.status }), { name: 'attack_test.request' }),
        onFinding: (f, seq) =>
          env.db.withOrg(orgId, (tx) => addRunFinding(tx, { runId, id: Bun.randomUUIDv7(), checkKind: f.checkKind, severity: f.severity, title: f.title, detail: f.detail, isTrap: false, requestSeq: seq, findingId: null, now: nowDate() }), { name: 'attack_test.finding' }),
      },
    )
  } catch (error) {
    clearInterval(poll)
    if (error instanceof ModelUnavailable) {
      // the organisation has no model to drive the run: it stands still and is picked up again when one is there
      await env.db.withOrg(orgId, (tx) => setRunStatus(tx, runId, { status: 'queued', reason: 'model_unavailable', now: nowDate() }), { name: 'attack_test.run_no_model' })
      return
    }
    env.logger.error('An attack test failed', { event: 'attack_test_run_failed', run_id: runId, err: error })
    await listHoles(env, orgId, run)
    await env.db.withOrg(orgId, (tx) => setRunStatus(tx, runId, { status: 'failed', reason: 'internal', endedAt: nowDate(), now: nowDate() }), { name: 'attack_test.run_failed' })
    return
  }
  clearInterval(poll)
  await listHoles(env, orgId, run)

  const status = result.status === 'stopped' ? 'stopped' : result.status === 'too_long' || result.status === 'target_down' ? 'failed' : 'completed'
  const reason = result.status === 'stopped' ? (ended.by ?? 'person_stopped') : result.status === 'limit_reached' ? 'limit_reached' : result.status === 'target_down' ? 'target_down' : result.status === 'too_long' ? 'internal' : null
  await env.db.withOrg(
    orgId,
    (tx) => setRunStatus(tx, runId, { status, reason, report: result.report, usd: result.spentUsd.toFixed(4), endedAt: nowDate(), now: nowDate() }),
    { name: 'attack_test.run_finish' },
  )
}
