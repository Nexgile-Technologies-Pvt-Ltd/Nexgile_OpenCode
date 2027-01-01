/**
 * The run job (SCN-6, #2361): the handler that carries out a run that `startRun` queued. It builds the run's gateway from the snapshot that the agreement left,
 * drives the engine with the organisation's model, and writes the requests, the findings, the report and the end state.
 *
 * The network happens outside of a transaction. Each request is written in a short one before it leaves, and its answer after it: a worker that dies leaves a run
 * that the next one goes on with (`beforeOf`). Stop now is honoured within about a second: a poll of the run's status closes the gateway.
 */
import type { OrgTx } from '@nexgile/db'
import { ATTACK_TEST_OPEN, type AttackTestReason, type AttackTestRefusal } from '@nexgile/platform-client'
import { memberNow } from '../../authz/own-roles.ts'
import { memberAllows } from '../../authz/policy.ts'
import { RetryJobAt, type JobRegistry } from '../../jobs/registry.ts'
import { AttackGateway, type RefusedReason } from './gateway.ts'
import { type AttackModel, type Before, buildReport, countsOf, type EngineResult, MAX_STEPS, onOneLine, runAttackEngine, type SeenStep, type Spent, sumOf } from './engine.ts'
import { holeKey } from './hole-key.ts'
import { takeHoles, type TriedAgain } from './holes.ts'
import type { AttackTestEnv } from './env.ts'
import { addRequest, addRunFinding, holesOf, listRequests, readRun, RUN_JOB, RUN_MAX_ATTEMPTS, setAnswer, setJudged, setRunStatus, shownBefore, type RunRow } from './store.ts'
import { unprovenOf, windowOpen } from './service.ts'
import { ModelAway, ModelUnavailable } from './model.ts'

const STOP_POLL_MS = 500

export function registerAttackTestJobs(registry: JobRegistry, envOf: () => AttackTestEnv): void {
  registry.register(RUN_JOB, {
    maxAttempts: RUN_MAX_ATTEMPTS,
    samplePayload: { runId: '01a2cd2d-7436-7123-93dd-347db070fbb9' },
    async handler(payload, ctx) {
      const env = envOf()
      if (env && ctx.orgId && typeof payload.runId === 'string') await executeRun(env, ctx.orgId, payload.runId, ctx)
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

const endedBy = (refusal: AttackTestRefusal | null): AttackTestReason => (refusal === 'another_owner' ? 'another_owner' : 'proof_lost')

/** What was shown goes into the list. A mistake there does not keep the run from ending: its holes stand on its own page too. */
async function listHoles(env: AttackTestEnv, orgId: string, run: RunRow): Promise<Awaited<ReturnType<typeof takeHoles>>> {
  try {
    return await env.db.withOrg(orgId, (tx) => takeHoles(tx, env.findings, run, new Date(env.now())), { name: 'attack_test.run_holes' })
  } catch (err) {
    env.logger.error('The holes of an attack test were not taken into the list', { event: 'attack_test_holes_failed', run_id: run.id, err })
    return []
  }
}

const SAYS: Readonly<Record<TriedAgain, string>> = {
  gone: 'the same request shows nothing any more. Its finding is closed as repaired.',
  still_there: 'it is still there. Its finding stays open.',
  not_tried: 'the same request was not sent again, or had no answer that says anything. Its finding stays open.',
}
/** What a run after a repair says of each weakness that it was to try again. */
const againReport = (again: Awaited<ReturnType<typeof takeHoles>>): string =>
  again.length === 0 ? '' : `\n## Tried again after a repair\n${again.map(({ title, now }) => `- **${onOneLine(title)}**: ${SAYS[now]}`).join('\n')}\n`

/** What a run did until now, out of what was written down. Each time it broke off, what one request brought was never looked at. */
async function beforeOf(tx: OrgTx, run: RunRow): Promise<Before> {
  const [requests, holes] = [await listRequests(tx, run.id, { afterSeq: null, limit: MAX_STEPS }), (await holesOf(tx, run.id)).filter((hole) => !hole.isTrap)]
  const bySeq = new Map(holes.flatMap((hole) => (hole.request ? [[hole.request.seq, hole] as const] : [])))
  return {
    history: requests.map((row): SeenStep => {
      const hole = bySeq.get(row.seq)
      return {
        probe: { checkKind: hole?.checkKind ?? run.checks[0]!, method: row.method, host: row.host, path: row.path, purpose: row.purpose },
        response: null, refused: row.refused as RefusedReason | null, status: row.status, ...(hole && { found: hole.title }), ...(row.allowed && !row.isJudged && { isLost: true }),
      }
    }),
    found: holes.map((hole) => ({ checkKind: hole.checkKind, severity: hole.severity, title: hole.title, detail: hole.detail, key: hole.request && holeKey(hole, hole.request) })),
    spent: { usd: Number(run.usd ?? 0), calls: run.calls, tokensIn: run.tokensIn, tokensOut: run.tokensOut },
  }
}

type End = { status: 'stopped' | 'completed' | 'failed'; reason: AttackTestReason | null; report: string | null; spent?: Spent }

/** So long may a report be (attack_tests.report). A run that shows a hundred holes is told in part: each one stands on its page and in the list. */
const MAX_REPORT = 100_000
const CUT = '\n\nThe report is cut here. Everything that was shown stands on the page of the run.\n'
function reportOf(report: string, again: string): string | null {
  const room = MAX_REPORT - again.length
  const whole = report.length <= room ? report : `${report.slice(0, report.lastIndexOf('\n', room - CUT.length))}${CUT}`
  return `${whole}${again}`.trimStart() || null
}

/** The end of a run: its holes go into the list, and it says why it is over. One that somebody has ended meanwhile keeps its reason and gets its report. */
async function endRun(env: AttackTestEnv, orgId: string, run: RunRow, end: End): Promise<void> {
  const again = againReport(await listHoles(env, orgId, run))
  const now = new Date(env.now())
  await env.db.withOrg(
    orgId,
    async (tx) => {
      const row = await readRun(tx, run.id, { lock: true })
      if (!row) return
      const isOver = !ATTACK_TEST_OPEN.has(row.status)
      await setRunStatus(tx, run.id, { ...(isOver ? { status: row.status } : { status: end.status, reason: end.reason, endedAt: now }), report: reportOf(end.report ?? '', again), ...(end.spent && { spent: end.spent }), now })
    },
    { name: 'attack_test.run_finish' },
  )
}

/** The end of a run that no engine brings to its end: what it did is in its report all the same. */
async function endEarly(env: AttackTestEnv, orgId: string, run: RunRow, status: 'stopped' | 'failed', reason: AttackTestReason): Promise<void> {
  const before = await env.db.withOrg(orgId, (tx) => beforeOf(tx, run), { name: 'attack_test.run_before' })
  const why = status === 'stopped' ? 'stopped' : reason === 'interrupted' || reason === 'internal' ? 'interrupted' : 'no_model'
  const report = before.history.length === 0 ? null : buildReport({ target: run.address, checks: run.checks, limitUsd: Number(run.limitUsd) }, { ...countsOf(before.history), found: before.found, spentUsd: before.spent.usd, status: why })
  await endRun(env, orgId, run, { status, reason, report })
}

/** The model does not answer now and may later: the run waits, and the same job goes on with it. */
const AWAY_MS = 60_000

export interface Attempt {
  attempt: number
  maxAttempts: number
  /** This worker lost the job: another one has the run. */
  signal: AbortSignal
}
const ONLY_ONE: Attempt = { attempt: 1, maxAttempts: 1, signal: new AbortController().signal }

/**
 * Carries out one run, from its beginning or from where a worker left it: every request stands in the database before it leaves, so the next worker knows what was
 * sent, what was found and what was spent. Only the text of the answers is gone, and the model is told so. A run that is over is left alone.
 */
export async function executeRun(env: AttackTestEnv, orgId: string, runId: string, { attempt, maxAttempts, signal }: Attempt = ONLY_ONE): Promise<void> {
  const nowDate = () => new Date(env.now())
  const waiting = await env.db.withOrg(orgId, (tx) => readRun(tx, runId), { name: 'attack_test.run_read' })
  if (!waiting || !ATTACK_TEST_OPEN.has(waiting.status)) return
  if (waiting.status === 'stopping') return endEarly(env, orgId, waiting, 'stopped', 'person_stopped')
  // it broke off each time before: the last attempt brings it to its end
  if (waiting.status === 'running' && attempt > 1 && attempt >= maxAttempts) return endEarly(env, orgId, waiting, 'failed', 'interrupted')
  // it may have waited for hours since it was started: everything that had to hold then has to hold now, and the proofs are looked at again
  let refused = await env.db.withOrg(orgId, (tx) => haltOf(env, tx, waiting), { name: 'attack_test.run_check' })
  if (!refused) {
    const lost = await unprovenOf(env, orgId, waiting.allowedAddresses)
    if (lost) refused = endedBy(lost.refusal)
  }
  if (refused) return endEarly(env, orgId, waiting, 'stopped', refused)
  const again = waiting.recheckFindings.length > 0 ? await env.db.withOrg(orgId, (tx) => shownBefore(tx, waiting), { name: 'attack_test.run_again' }) : []
  const model = env.attackModel?.({ orgId, address: waiting.address, checks: waiting.checks, limitUsd: Number(waiting.limitUsd), accounts: waiting.accounts, again }) ?? null
  if (!model || !env.attackFetch) return endEarly(env, orgId, waiting, 'failed', 'model_unavailable')
  const begun = await env.db.withOrg(
    orgId,
    async (tx) => {
      const run = await readRun(tx, runId, { lock: true })
      if (!run || (run.status !== 'queued' && run.status !== 'running')) return null
      await setRunStatus(tx, runId, { status: 'running', reason: null, startedAt: run.startedAt ?? nowDate(), now: nowDate() })
      return { run, before: await beforeOf(tx, run) }
    },
    { name: 'attack_test.run_begin' },
  )
  // stopped a moment ago
  if (!begun) return executeRun(env, orgId, runId, { attempt, maxAttempts, signal })
  const { run, before } = begun
  // the first thing that ends it closes the gateway. The hours are looked at before and after each request; Stop now, the switch and the rights of whoever
  // started it by a poll, so they hold within about a second. After Stop now not one request leaves, however fast the run is (addRequest)
  const ended: { by: AttackTestReason | null } = { by: null }
  const end = (reason: AttackTestReason) => { ended.by ??= reason; gateway.close() }
  // a name that leads to another machine in the middle of a run may be somebody else's now: its proof is looked at before anything goes there
  const gateway = new AttackGateway(run.allowedAddresses, run.ratePerSecond, async (host) => {
    const lost = await unprovenOf(env, orgId, [host])
    if (lost) end(endedBy(lost.refusal))
    return lost === null
  })
  const poll = setInterval(() => {
    void env.db
      .withOrg(orgId, async (tx) => {
        const row = await readRun(tx, runId)
        return !row || row.status === 'stopping' || row.status === 'stopped' ? 'person_stopped' : haltOf(env, tx, row)
      }, { name: 'attack_test.run_watch' })
      .then((reason) => { if (reason) end(reason) })
      .catch(() => {})
  }, STOP_POLL_MS)
  const write = async <T>(name: string, work: (tx: OrgTx) => Promise<T>): Promise<T> => {
    signal.throwIfAborted()
    return env.db.withOrg(orgId, work, { name })
  }

  let result: EngineResult
  try {
    result = await runAttackEngine(
      model,
      { target: run.address, checks: run.checks, limitUsd: Number(run.limitUsd) },
      {
        gateway,
        reach: env.reach,
        fetch: env.attackFetch,
        now: env.now,
        sleep: env.sleep ?? Bun.sleep,
        stopped: () => {
          signal.throwIfAborted()
          if (!isInHours(run, nowDate())) end('window_closed')
          return ended.by !== null
        },
        onRequest: ({ seq, probe, allowed, refused: why, spent }) =>
          write('attack_test.request', (tx) => addRequest(tx, { runId, seq, at: nowDate(), method: probe.method, host: probe.host, path: probe.path, purpose: probe.purpose, allowed, refused: why, spent })),
        onAnswer: (seq, status) => write('attack_test.answer', (tx) => setAnswer(tx, runId, seq, status)),
        onJudged: (seq, hole) =>
          write('attack_test.judged', async (tx) => {
            await setJudged(tx, runId, seq)
            if (hole) await addRunFinding(tx, { runId, id: Bun.randomUUIDv7(), checkKind: hole.checkKind, severity: hole.severity, title: hole.title, detail: hole.detail, isTrap: false, requestSeq: seq, findingId: null, now: nowDate() })
          }),
      },
      before,
    )
  } catch (error) {
    // another worker has the run, and goes on with what is written down
    if (signal.aborted) throw error
    if (error instanceof ModelUnavailable) return endEarly(env, orgId, await spentBy(env, orgId, run, before, model), 'failed', error.reason)
    if (error instanceof ModelAway) {
      await spentBy(env, orgId, run, before, model, { status: 'queued', reason: 'model_unavailable' })
      throw new RetryJobAt(error.againAt ?? new Date(env.now() + AWAY_MS), 'the model of an attack test does not answer now', true)
    }
    env.logger.error('An attack test broke off', { event: 'attack_test_run_failed', run_id: runId, attempt, err: error })
    if (attempt < maxAttempts) throw error
    return endEarly(env, orgId, run, 'failed', 'internal')
  } finally {
    clearInterval(poll)
  }

  const status = result.status === 'stopped' ? 'stopped' : result.status === 'too_long' || result.status === 'target_down' ? 'failed' : 'completed'
  const reason = result.status === 'stopped' ? (ended.by ?? 'person_stopped') : result.status === 'limit_reached' ? 'limit_reached' : result.status === 'target_down' ? 'target_down' : result.status === 'too_long' ? 'too_many_requests' : null
  await endRun(env, orgId, run, { status, reason, report: result.report, spent: result.spent })
}

/** Writes what the questions used, also those after the last request, and answers the run as it stands then. `waits`: it goes back into the queue, unless somebody stopped it. */
async function spentBy(env: AttackTestEnv, orgId: string, run: RunRow, before: Before, model: AttackModel, waits?: { status: 'queued'; reason: AttackTestReason }): Promise<RunRow> {
  return env.db.withOrg(
    orgId,
    async (tx) => {
      const row = await readRun(tx, run.id, { lock: true })
      if (!row) return run
      await setRunStatus(tx, run.id, { status: row.status, ...(waits && row.status === 'running' && waits), spent: sumOf(before.spent, model.spent()), now: new Date(env.now()) })
      return (await readRun(tx, run.id))!
    },
    { name: 'attack_test.run_spent' },
  )
}
