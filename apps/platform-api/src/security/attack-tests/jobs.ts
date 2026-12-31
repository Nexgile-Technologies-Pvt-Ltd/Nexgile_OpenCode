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
import type { JobRegistry } from '../../jobs/registry.ts'
import { AttackGateway } from './gateway.ts'
import { runAttackEngine } from './engine.ts'
import type { AttackTestEnv } from './env.ts'
import { addRunFinding, readRun, RUN_JOB, RUN_MAX_ATTEMPTS, setRunStatus } from './store.ts'
import { recordProbe } from './service.ts'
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

/** Carries out one queued run. Idempotent: a run that is not `queued` is left alone. */
export async function executeRun(env: AttackTestEnv, orgId: string, runId: string): Promise<void> {
  const nowDate = () => new Date(env.now())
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

  // a poll of the stored status: Stop now (status stopping/stopped) closes the gateway within about a second
  let stopped = false
  const poll = setInterval(() => {
    void env.db
      .withOrg(orgId, (tx) => readRun(tx, runId), { name: 'attack_test.run_watch' })
      .then((row) => { if (row && (row.status === 'stopping' || row.status === 'stopped')) { stopped = true; gateway.close() } })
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
        stopped: () => stopped,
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
    env.logger.error('an attack-test run failed', { event: 'attack_test_run_failed', runId, error: error instanceof Error ? error.name : 'error' })
    await env.db.withOrg(orgId, (tx) => setRunStatus(tx, runId, { status: 'failed', reason: 'internal', endedAt: nowDate(), now: nowDate() }), { name: 'attack_test.run_failed' })
    return
  }
  clearInterval(poll)

  const status = result.status === 'stopped' ? 'stopped' : result.status === 'too_long' ? 'failed' : 'completed'
  const reason = result.status === 'stopped' ? 'person_stopped' : result.status === 'limit_reached' ? 'limit_reached' : result.status === 'too_long' ? 'internal' : null
  await env.db.withOrg(
    orgId,
    (tx) => setRunStatus(tx, runId, { status, reason, report: result.report, usd: result.spentUsd.toFixed(4), endedAt: nowDate(), now: nowDate() }),
    { name: 'attack_test.run_finish' },
  )
}
