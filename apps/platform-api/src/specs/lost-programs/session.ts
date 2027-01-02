/**
 * DBR-10 (#1021): a session in which the test agent goes through a program whose source is lost, in the browser of the
 * project's agent workspace (docs/specs/lost-programs.md). It uses TST-4's runner turn (`specs:runTestExecution` with its
 * `program` field, testing/agent-run.ts) and records through the MCP tools of `mcp/tools/program.ts`.
 *
 * - **Start** (`startSession`): a person who edits the project; a program at an address that somebody called a test system;
 *   409 `production_address` when it is marked as the real system, 422 `host_not_allowed` when the organisation's network
 *   access does not hold it, 409 `agent_not_ready` without an AI connection, 409 `session_running` while the project has one.
 * - **The job** `specs.lost_programs.session` checks all of it again, also against the environments of the kind production in
 *   the project's `.nexgile/browser.json`, and gives the runner every marked address: its browser opens none of them, and
 *   the turn stops when it comes to one.
 * - **The end**: what the agent named is compared with the words of the pages that the browser showed. What no page says is
 *   marked (`missing`) and is left out when a person accepts the screen; when the pages cannot be read, that is everything
 *   that the session named. Then the pictures are stored on their screens, and the runner forgets the session.
 * - **Stop**, the kill switch, a changed address and a new mark end the row first; the wait here sees it within seconds and
 *   stops the turn. `specs.lost_programs.watchdog` ends a session whose wait was lost.
 *
 * Logs carry ids, codes, counts, durations and cost: never a name, an address, a value, a page's words or a token.
 */
import { createHash } from 'node:crypto'
import { createJobQueue, isDbUnavailable, type Db, type OrgTx } from '@nexgile/db'
import { ATTACHMENT_LIMITS, type ProgramSessionError } from '@nexgile/platform-client'
import { isHostAllowed } from '@nexgile/shared/sandbox/settings'
import { SPEC_AGENT_BUDGET_ENDED } from '@nexgile/shared/specs/agent-chat-runner'
import { buildLostProgramPrompt } from '@nexgile/shared/specs/lost-program-prompt'
import {
  SPEC_PROGRAM_LIMITS,
  SPEC_PROGRAM_PAGES_FILE,
  SPEC_TEST_EXECUTION_EVIDENCE_CHUNK_MAX_BYTES,
  SPEC_TEST_EXECUTION_MAX_COST_USD_LIMIT,
  specProgramPictureFile,
  specTestExecutionResultOf,
  type SpecTestAccounts,
  type SpecTestAccountsFile,
  type SpecTestExecutionEvidence,
  type SpecTestExecutionEvidenceChunk,
  type SpecTestExecutionRequest,
  type SpecTestExecutionResult,
  type SpecTestExecutionStart,
} from '@nexgile/shared/specs/test-execution-runner'
import { markedAddress, notOnPages, seenPages, type SeenPages } from '@nexgile/spec-model/program-screens'
import type { NexgileEnv, SpecsTestAgentConfig } from '../../config.ts'
import { ApiError } from '../../http/errors.ts'
import type { JobContext, JobRegistry } from '../../jobs/registry.ts'
import { issueInternalAgentToken } from '../../modules/oauth/internal-agent.ts'
import { RunnerCallError, type RunnerCallTarget } from '../../modules/runners/call-runner.ts'
import { REPOSITORY_MOUNT_ROOT } from '../../modules/runners/control.ts'
import { leaveLine } from '../../modules/runners/line/store.ts'
import { placeOrRest, sessionSubject, timeSinceLine, whereInLine, type Place } from '../../modules/runners/line/work.ts'
import {
  agentHostPatterns,
  asked,
  CANCEL_WAIT_MS,
  cancelTurn,
  checkEnvironmentUrl,
  detailOf,
  logAway,
  releaseAndClose,
  revokeToken,
  RUNNER_FINISHED_PUSH,
  RUNNER_SERVICE,
  START_CALL_TIMEOUT_MS,
  takeNewNetwork,
  testAgentEnv,
  testTurnTokenSeconds,
  trackWait,
  turnWorkspace,
  WAIT_GRACE_MS,
  WATCHDOG_GRACE_MS,
  type RunnerTurn,
  type TestAgentEnv,
  type TurnRepositories,
} from '../../testing/agent-run.ts'
import { testAccountsForTurn } from '../../testing/test-accounts.ts'
import { projectRunnerFacts } from '../agent-jobs/dispatcher.ts'
import { narrowFacts, type PersonScope } from '../agent-jobs/person-scope.ts'
import { opensOnDemand } from '../agent-jobs/project-repositories.ts'
import { lockOrgAgentJobs, needRoomToday } from '../agent-jobs/limits.ts'
import { agentReadiness, refuseWhenNotReady } from '../agent-jobs/readiness.ts'
import { forgetRunnerWorkspace, isUnreachableForGood, runnerWorkspaceId, unreachableCode } from '../agent-jobs/runner-workspace.ts'
import { addServerPicture, readyAttachmentsOf } from '../attachments.ts'
import { allowedSpecsActions, findOpenProject, isReadOnly } from '../authz.ts'
import type { SpecsChangeActor, SpecsContext } from '../store.ts'
import { refused, requireProgram, record } from './common.ts'
import { endLive, onProduction, productionOf, recordEnd, requireTestSystem } from './service.ts'
import * as store from './store.ts'
import type { SessionRow } from './store.ts'
import { requireBudget } from '../../modules/usage/budget-gate.ts'

export const SESSION_JOB = 'specs.lost_programs.session'
export const SESSION_WATCHDOG_JOB = 'specs.lost_programs.watchdog'
export const SESSION_MAX_ATTEMPTS = 4
/** A session costs at most what so many executions of a test run may cost, and never more than a whole test run. */
export const SESSION_COST_TURNS = 5

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const withScheme = (address: string): string => (/^[a-z][a-z\d+.-]*:\/\//i.test(address) ? address : `https://${address}`)

/** Jobs are enqueued only in the transaction of the change, so this queue never connects itself. */
const IN_TX = createJobQueue(
  new Proxy({} as Db, {
    get() {
      throw new Error('sessions enqueue their jobs in the transaction of the change only')
    },
  }),
)

export const sessionMaxCost = (config: Pick<SpecsTestAgentConfig, 'executionMaxCostUsd' | 'runMaxCostUsd'>): number =>
  Math.min(config.executionMaxCostUsd * SESSION_COST_TURNS, config.runMaxCostUsd, SPEC_TEST_EXECUTION_MAX_COST_USD_LIMIT)

// ── start and stop ──────────────────────────────────────────────────────────

const busy = () => refused('session_running', 'The agent goes through a program of this project already: wait for it to finish, or stop it.')

export async function startSession(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string, programId: string, deps: { nexgileEnv: NexgileEnv; config: SpecsTestAgentConfig; orgDailyCostUsd: number }): Promise<string> {
  // before the project's row: a new agent job takes the two in this order
  await lockOrgAgentJobs(tx)
  await store.lockPrograms(tx, projectId)
  const program = await requireProgram(tx, projectId, programId, true)
  if (!program.testAddress) throw refused('not_a_test_system', 'Give the address of a test system first: the agent opens it in a browser.')
  await requireTestSystem(tx, program)
  if (await store.liveSession(tx, projectId)) throw busy()
  const url = checkEnvironmentUrl(withScheme(program.testAddress), deps.nexgileEnv)
  // the host first: nothing about the AI connection matters for an address that the browser cannot open
  const { slug, patterns } = await agentHostPatterns(tx)
  if (!isHostAllowed(url.hostname, patterns)) {
    throw new ApiError('host_not_allowed', `The agent's browser cannot reach ${url.hostname}: add it to the organisation's Network access list first.`, {
      details: { host: url.hostname, settingsPath: `/o/${encodeURIComponent(slug)}/settings/network` },
    })
  }
  await refuseWhenNotReady(tx, projectId)
  // with less than one test case may cost it would not get far; else it takes what is left of the day
  const most = sessionMaxCost(deps.config)
  await requireBudget(tx, { userId: actor.userId, work: 'specs' })
  const roomUsd = await needRoomToday(tx, deps.orgDailyCostUsd, Math.min(most, deps.config.executionMaxCostUsd), ctx.now())
  const maxCostUsd = Math.min(most, Math.floor(roomUsd * 100) / 100)
  const id = await store.insertSession(tx, program, maxCostUsd, actor.userId, new Date(ctx.now()))
  await IN_TX.enqueue({ kind: SESSION_JOB, payload: { sessionId: id }, dedupeKey: `lost-program-session:${id}`, maxAttempts: SESSION_MAX_ATTEMPTS }, tx)
  await record(tx, ctx, actor, program, 'specs.lost_program.session_started', { session_id: id, max_cost_usd: maxCostUsd })
  return id
}

/** Ends the program's session when it has one; stopping twice is stopping once. */
export async function stopSession(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string, programId: string): Promise<void> {
  await requireProgram(tx, projectId, programId, true)
  const live = await store.liveSession(tx, projectId)
  if (live?.programId === programId) await endLive(tx, ctx, actor, live, 'stopped', new Date(ctx.now()))
}

// ── the job ─────────────────────────────────────────────────────────────────

interface Turn extends TurnRepositories {
  session: SessionRow
  startedBy: string
  address: string
  /** Addresses of the real system that the project's programs mark. */
  marks: string[]
  prompt: string
  testAccounts?: SpecTestAccounts
}

type End = { status: 'done' | 'failed' | 'stopped'; error: ProgramSessionError | null }

/** Ends the session unless it has ended. What it named and nobody compared yet is marked as not found on a page. */
async function finish(env: TestAgentEnv, session: Pick<SessionRow, 'id' | 'orgId' | 'projectId' | 'programId'>, end: End, detail?: string): Promise<void> {
  const ended = await asked(env, session, () =>
    env.db.withOrg(
      session.orgId,
      async (tx) => {
        if (!(await store.findProgram(tx, session.projectId, session.programId, true))) return false
        await compareIn(tx, session, null)
        const now = await store.endSession(tx, session.id, end, new Date(env.now()))
        if (now) await recordEnd(tx, env.tests(), null, session)
        return now
      },
      { name: 'specs.lost_programs.end' },
    ),
  )
  if (!ended) return
  env.logger.info('Lost program session ended', { event: 'specs.lost_program.session_ended', session_id: session.id, org_id: session.orgId, status: end.status, ...(end.error ? { error_code: end.error } : {}), ...(detail ? { detail } : {}) })
}

async function sessionScope(env: TestAgentEnv, orgId: string, sessionId: string): Promise<PersonScope | null> {
  if (!env.personScope) return null
  const s = await env.db.withOrg(orgId, (tx) => store.findSession(tx, sessionId), { name: 'specs.lost_programs.scope' })
  return s?.startedBy && store.isLive(s) ? env.personScope({ orgId, projectId: s.projectId, userId: s.startedBy }) : null
}

const isOn = (env: TestAgentEnv, orgId: string, userId: string): boolean => env.flagEnabled('specs.lost_programs', { orgId, userId }) && env.flagEnabled('specs.tests_agent', { orgId, userId })

async function runSession(payload: Record<string, unknown>, ctx: JobContext): Promise<void> {
  const env = testAgentEnv()
  const sessionId = String(payload.sessionId ?? '')
  const orgId = ctx.orgId
  if (!orgId || !UUID.test(sessionId)) {
    ctx.log.warn('Lost program session job without a session', { event: 'specs.lost_program.invalid_payload' })
    return
  }
  // TIM-4: it waited in line; the number is no earlier one's, as the dedupe key of its watchdog follows from it
  const line = Number.isInteger(payload.line) ? Number(payload.line) : null
  // BRN-4: before the transaction (it may ask GitHub)
  const scope = await sessionScope(env, orgId, sessionId)
  const next = await env.db.withOrg(
    orgId,
    async (tx): Promise<{ go: Turn } | { end: End; session: SessionRow } | null> => {
      const found = await store.findSession(tx, sessionId)
      const program = found && (await store.findProgram(tx, found.projectId, found.programId, true))
      const session = program && (await store.findSession(tx, sessionId, true))
      const place = await whereInLine(tx, sessionSubject(sessionId))
      if (!program || !session || !store.isLive(session)) {
        await leaveLine(tx, sessionSubject(sessionId), new Date(env.now()), 'gone')
        return null
      }
      // another instance went on with it already
      if (line !== null && place?.begunAt) return null
      const end = (status: End['status'], error: ProgramSessionError) => ({ end: { status, error }, session })
      const startedBy = session.startedBy
      if (!startedBy) return end('failed', 'not_allowed')
      if (!isOn(env, orgId, startedBy)) return end('stopped', 'feature_disabled')
      // before the person's rights, which are a Viewer's there too: they are not why it stops
      if (await isReadOnly(tx, session.projectId)) return end('stopped', 'project_read_only')
      const project = await findOpenProject(tx, session.projectId)
      if (!project || !(await allowedSpecsActions(tx, { userId: startedBy }, project)).allowed.includes('document.edit')) return end('failed', 'not_allowed')
      if (!program.testAddress || !program.testAt) return end('stopped', 'program_changed')
      const marks = await productionOf(tx, session.projectId)
      const address = withScheme(program.testAddress)
      if (markedAddress(address, marks)) return end('stopped', 'production_address')
      if (!(await agentReadiness(tx, session.projectId, { flagOn: true, canFix: false })).ready) return end('failed', 'agent_not_ready')
      const at = new Date(env.now())
      await store.markRunning(tx, sessionId, at)
      const deadline = at.getTime() + env.config.executionTimeoutMs + WATCHDOG_GRACE_MS
      await ctx.queue.enqueue(
        { kind: SESSION_WATCHDOG_JOB, payload: { sessionId, deadline }, dedupeKey: `lost-program-watchdog:${sessionId}:${line === null ? '' : `line:${line}:`}${ctx.attempt}`, maxAttempts: 3, runAt: new Date(deadline) },
        tx,
      )
      const facts = narrowFacts(await projectRunnerFacts(tx, session.projectId, opensOnDemand(env.flagEnabled, orgId)), scope)
      const testAccounts = await testAccountsForTurn(tx, env.keys, session.projectId)
      const prompt = buildLostProgramPrompt({ program: program.name, about: program.about ?? '', address, minutes: Math.round(env.config.executionTimeoutMs / 60_000), testAccounts: facts.repositoryIds.length > 0 })
      return {
        go: {
          session,
          startedBy,
          address,
          marks,
          prompt,
          workspaceId: facts.workspaceId,
          ownerUserId: facts.ownerUserId,
          repositoryIds: facts.repositoryIds,
          workspaceRepositoryIds: facts.workspaceRepositoryIds,
          readingIds: facts.readingIds,
          workspaceReadingIds: facts.workspaceReadingIds,
          accessKey: facts.accessKey,
          ...(testAccounts ? { testAccounts } : {}),
        },
      }
    },
    { name: 'specs.lost_programs.session' },
  )
  if (!next) return
  if ('end' in next) return finish(env, next.session, next.end)
  await runTurn(env, ctx, next.go)
}

/** Ends the session on the last attempt, or at once when no other try can help; else the job is tried again. */
async function unreachable(env: TestAgentEnv, ctx: JobContext, turn: Turn, err: unknown, detail: string): Promise<void> {
  if (isUnreachableForGood(err) || ctx.attempt >= ctx.maxAttempts) return finish(env, turn.session, { status: 'failed', error: unreachableCode(err) }, detail)
  ctx.log.warn('Lost program session: the runner could not be reached, the job is tried again', { event: 'specs.lost_program.runner_retry', session_id: turn.session.id, org_id: turn.session.orgId, attempt: ctx.attempt, detail })
  throw err
}

/** The addresses of the real system that the project's `.nexgile/browser.json` names. */
async function productionOfFile(env: TestAgentEnv, rt: Pick<RunnerTurn, 'target' | 'actingFor' | 'runnerWs'>): Promise<string[]> {
  const file = await env.runnerCalls.callRunner<Partial<SpecTestAccountsFile>>(rt.target, 'specs:testAccountsFile', [rt.runnerWs.id, { workingDirectory: REPOSITORY_MOUNT_ROOT }], {
    service: RUNNER_SERVICE,
    actingFor: rt.actingFor,
    timeoutMs: START_CALL_TIMEOUT_MS,
  })
  const texts = (list: unknown): string[] => (Array.isArray(list) ? list.filter((t): t is string => typeof t === 'string' && t.trim() !== '') : [])
  return (Array.isArray(file?.environments) ? file.environments : []).filter((e) => e.kind === 'production').flatMap((e) => [...texts([e.url]), ...texts(e.sites)])
}

/** TIM-4: a place for the session, or null: it waits in line as one that has not begun. */
async function placeForSession(env: TestAgentEnv, turn: Turn, workspaceId: string): Promise<Place | null> {
  const { session } = turn
  return placeOrRest(
    { ...env, line: env.runners.line },
    session.orgId,
    workspaceId,
    {
      subject: sessionSubject(session.id),
      kind: 'session',
      rank: 2,
      userId: turn.startedBy,
      projectId: session.projectId,
      resume: { kind: SESSION_JOB, payload: { sessionId: session.id, line: Math.floor(env.now() / 1000) }, maxAttempts: SESSION_MAX_ATTEMPTS },
      reason: 'platform_call',
      actor: { type: 'system', id: 'platform:specs-test-agent' },
    },
    (tx) => store.markQueued(tx, session.id),
  )
}

async function runTurn(env: TestAgentEnv, ctx: JobContext, turn: Turn): Promise<void> {
  const { session } = turn
  let place: Place | null
  let workspaceId: string | null
  try {
    workspaceId = await turnWorkspace(env, session, turn, { session_id: session.id })
    if (workspaceId === null) return finish(env, session, { status: 'failed', error: 'runner_unavailable' }, 'no_project_owner')
    await takeNewNetwork(env, session.orgId, workspaceId, { session_id: session.id })
    place = await placeForSession(env, turn, workspaceId)
  } catch (err) {
    return unreachable(env, ctx, turn, err, detailOf(err))
  }
  if (!place) return
  try {
    await runInPlace(env, ctx, turn, workspaceId, place)
  } finally {
    place.stop()
  }
}

/** `runTurn` once its workspace may run: the runner's part of it. */
async function runInPlace(env: TestAgentEnv, ctx: JobContext, turn: Turn, workspaceId: string, place: Place): Promise<void> {
  const { session } = turn
  let rt: RunnerTurn
  let blocked: string[]
  try {
    const target: RunnerCallTarget = { orgId: session.orgId, workspaceId }
    const actingFor = { userId: turn.startedBy }
    const runnerWs = await runnerWorkspaceId(env.runnerCalls, target, { service: RUNNER_SERVICE, actingFor })
    await env.db.withOrg(session.orgId, (tx) => store.setSessionWorkspace(tx, session.id, workspaceId), { name: 'specs.lost_programs.workspace' })
    rt = { target, actingFor, runnerWs, token: '', place, onWait: () => {} }
    // fails closed: without the file nobody knows what else is marked
    blocked = [...new Set([...turn.marks, ...(turn.repositoryIds.length > 0 ? await productionOfFile(env, rt) : [])])].slice(0, SPEC_PROGRAM_LIMITS.blocked)
  } catch (err) {
    return unreachable(env, ctx, turn, err, detailOf(err))
  }
  if (markedAddress(turn.address, blocked)) return finish(env, session, { status: 'stopped', error: 'production_address' }, 'browser_file')
  try {
    rt.token = (
      await issueInternalAgentToken(env.db, {
        userId: turn.startedBy,
        orgId: session.orgId,
        projectId: session.projectId,
        scopes: ['specs:read', 'specs:write'],
        ttlSeconds: testTurnTokenSeconds(env.config.executionTimeoutMs),
        now: new Date(env.now()),
        // bound as an execution's turn is: mcp/store.ts tells the two apart by whose id it is
        testTurn: { agentRunId: session.id, executionId: session.id },
      })
    ).accessToken
  } catch (err) {
    return unreachable(env, ctx, turn, err, `token:${detailOf(err)}`)
  }
  let waiting = false
  try {
    waiting = await callAndWait(env, ctx, turn, rt, blocked)
  } finally {
    if (!waiting) await revokeToken(env, session, rt.token)
  }
}

export function sessionRequest(env: Pick<TestAgentEnv, 'config' | 'mcpUrl'>, turn: Pick<Turn, 'session' | 'prompt' | 'address' | 'repositoryIds' | 'testAccounts'>, token: string, blocked: string[]): SpecTestExecutionRequest {
  return {
    runId: turn.session.id,
    executionId: turn.session.id,
    prompt: turn.prompt,
    // a session is one turn: the next one starts anew and reads what is known
    followUp: turn.prompt,
    environmentUrl: turn.address,
    mcp: { url: env.mcpUrl, token },
    maxCostUsd: Math.max(0.01, Math.round(turn.session.maxCostUsd * 100) / 100),
    timeoutMs: env.config.executionTimeoutMs,
    ...(turn.repositoryIds.length > 0 ? { workingDirectory: REPOSITORY_MOUNT_ROOT } : {}),
    ...(turn.testAccounts ? { testAccounts: turn.testAccounts } : {}),
    program: { blocked },
  }
}

/** Starts the turn; true while its result is waited for in this process. */
async function callAndWait(env: TestAgentEnv, ctx: JobContext, turn: Turn, rt: RunnerTurn, blocked: string[]): Promise<boolean> {
  const { session } = turn
  // the subscription is opened before the call, so the result cannot arrive before it
  const abort = new AbortController()
  const it = env.runnerCalls.subscribeRunner(rt.target, RUNNER_FINISHED_PUSH, { service: RUNNER_SERVICE, actingFor: rt.actingFor, signal: abort.signal })[Symbol.asyncIterator]()
  const first = it.next()
  first.catch(() => {})
  let answer: Partial<SpecTestExecutionStart>
  try {
    answer = await env.runnerCalls.callRunner<Partial<SpecTestExecutionStart>>(rt.target, 'specs:runTestExecution', [rt.runnerWs.id, sessionRequest(env, turn, rt.token, blocked)], {
      service: RUNNER_SERVICE,
      actingFor: rt.actingFor,
      timeoutMs: START_CALL_TIMEOUT_MS,
    })
  } catch (err) {
    abort.abort()
    if (err instanceof RunnerCallError && err.reason === 'runner_error') {
      if (/workspace not found/i.test(err.message)) forgetRunnerWorkspace(rt.target.workspaceId)
      await finish(env, session, { status: 'failed', error: /unknown field: program/i.test(err.message) ? 'runner_old' : 'turn_failed' }, detailOf(err))
      return false
    }
    await unreachable(env, ctx, turn, err, detailOf(err))
    return false
  }
  if (answer?.toolsReachable === false || typeof answer?.sessionId !== 'string') {
    abort.abort()
    await finish(env, session, { status: 'failed', error: 'runner_unavailable' }, 'tools_unreachable')
    await releaseAndClose(env, session, rt, session.id, true)
    return false
  }
  await rt.place.began()
  ctx.log.info('Lost program session started', { event: 'specs.lost_program.session_running', session_id: session.id, org_id: session.orgId, attempt: ctx.attempt })
  trackWait(
    waitForResult(env, turn, rt, { it, first, abort })
      .catch(async (err) => {
        env.logger.error('Lost program session wait failed', { event: 'specs.lost_program.wait_failed', session_id: session.id, org_id: session.orgId, error: err instanceof Error ? err.name : 'error' })
        // nobody waits for the result any more: the session says so now, not at the watchdog's time (which ends it when this fails too)
        await cancelTurn(env, session, rt)
        await finish(env, session, { status: 'failed', error: 'lost' }, `wait:${detailOf(err)}`).catch(() => {})
      })
      .finally(() => revokeToken(env, session, rt.token)),
  )
  return true
}

// ── the wait ────────────────────────────────────────────────────────────────

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, Math.max(0, ms)))

async function waitForResult(env: TestAgentEnv, turn: Turn, rt: RunnerTurn, sub: { it: AsyncIterator<unknown>; first: Promise<IteratorResult<unknown>>; abort: AbortController }): Promise<void> {
  const { session } = turn
  const lost = async (detail: string) => {
    await cancelTurn(env, session, rt)
    await finish(env, session, { status: 'failed', error: 'lost' }, detail)
    await releaseAndClose(env, session, rt, session.id, true)
  }
  const flagEvery = env.flagPollMs ?? 10_000
  let deadline = Date.now() + env.config.executionTimeoutMs + WAIT_GRACE_MS
  let flagsAt = Date.now()
  let next = sub.first
  let canceled = false
  try {
    for (;;) {
      const left = deadline - Date.now()
      if (left <= 0) return await lost('no_answer')
      const step = await Promise.race([
        next.then(
          (r) => ({ value: r }),
          (e: unknown) => ({ error: e }),
        ),
        sleep(Math.min(env.waitPollMs ?? 2_000, left)).then(() => null),
      ])
      if (step && 'error' in step) return await lost(detailOf(step.error))
      if (step && 'value' in step) {
        if (step.value.done) return await lost('subscription_closed')
        const result = specTestExecutionResultOf(step.value.value)
        if (result?.runId === session.id && result.executionId === session.id) {
          sub.abort.abort()
          return await processResult(env, turn, rt, result)
        }
        next = sub.it.next()
        continue
      }
      if (canceled) continue
      let over: boolean
      try {
        over = await env.db.withOrg(
          session.orgId,
          async (tx) => {
            const row = await store.findSession(tx, session.id)
            return row === null || !store.isLive(row) || (await isReadOnly(tx, session.projectId))
          },
          { name: 'specs.lost_programs.status' },
        )
      } catch (err) {
        if (!isDbUnavailable(err)) throw err
        // the agent works on, and its result must find somebody who waits for it (#1288)
        logAway(env, session, err)
        continue
      }
      if (!over && Date.now() - flagsAt >= flagEvery) {
        flagsAt = Date.now()
        if (!isOn(env, session.orgId, turn.startedBy)) over = true
      }
      if (over) {
        // the turn's result still comes, with what it saw so far: it is waited for a little while
        await cancelTurn(env, session, rt)
        canceled = true
        deadline = Math.min(deadline, Date.now() + CANCEL_WAIT_MS)
      }
    }
  } finally {
    sub.abort.abort()
    void sub.it.return?.().catch(() => {})
  }
}

/** How a session ends whose turn ended this way. */
function endOf(result: SpecTestExecutionResult, { on, readOnly }: { on: boolean; readOnly: boolean }): End {
  if (readOnly) return { status: 'stopped', error: 'project_read_only' }
  if (!on) return { status: 'stopped', error: 'feature_disabled' }
  if (result.kind === 'done') return { status: 'done', error: null }
  switch (result.error) {
    case 'production_address':
      return { status: 'stopped', error: 'production_address' }
    case 'timeout':
      return { status: 'stopped', error: 'time_limit' }
    case 'cost_limit':
      return { status: 'stopped', error: 'cost_limit' }
    case 'canceled':
      return { status: 'stopped', error: 'stopped' }
    case 'tools_unreachable':
    case 'browser_unavailable':
      return { status: 'failed', error: 'runner_unavailable' }
    default:
      return { status: 'failed', error: result.detail === SPEC_AGENT_BUDGET_ENDED ? SPEC_AGENT_BUDGET_ENDED : 'turn_failed' }
  }
}

async function processResult(env: TestAgentEnv, turn: Turn, rt: RunnerTurn, result: SpecTestExecutionResult): Promise<void> {
  const { session } = turn
  const cost = result.usage?.costUsd
  const files = Array.isArray(result.evidence) ? result.evidence : []
  let pages: SeenPages | null = null
  try {
    pages = await readPages(env, turn, rt, files)
  } catch (err) {
    env.logger.warn('Lost program session: the words of the pages could not be read', { event: 'specs.lost_program.pages_failed', session_id: session.id, org_id: session.orgId, detail: detailOf(err) })
  }
  await asked(env, session, () =>
    env.db.withOrg(
      session.orgId,
      async (tx) => {
        if (!(await store.findProgram(tx, session.projectId, session.programId, true))) return
        // a session is one turn: written twice, its cost counts once
        if (typeof cost === 'number' && Number.isFinite(cost) && cost > 0) await store.setCost(tx, session.id, session.costUsd + Math.min(cost, 1_000))
        await compareIn(tx, session, pages)
      },
      { name: 'specs.lost_programs.compare' },
    ),
  )
  // RPL-9: nothing new comes into a project whose system was switched off
  const readOnly = await asked(env, session, () => env.db.withOrg(session.orgId, (tx) => isReadOnly(tx, session.projectId), { name: 'specs.lost_programs.read_only' }))
  const pictures = readOnly ? 0 : await storePictures(env, turn, rt, files)
  env.logger.info('Lost program session turn ended', {
    event: 'specs.lost_program.turn_ended',
    session_id: session.id,
    org_id: session.orgId,
    kind: result.kind,
    ...(result.error ? { error: result.error } : {}),
    pictures,
    tool_calls: Number.isFinite(result.usage?.toolCalls) ? result.usage.toolCalls : 0,
  })
  await finish(env, session, endOf(result, { on: isOn(env, session.orgId, turn.startedBy), readOnly }))
  await releaseAndClose(env, session, rt, session.id, true)
}

/** What the session named and nobody compared yet, compared with the pages; without pages none of it was found. */
async function compareIn(tx: OrgTx, session: Pick<SessionRow, 'id' | 'programId'>, pages: SeenPages | null): Promise<void> {
  const { screens, tries } = await store.writtenIn(tx, session.id)
  const names = screens.some((s) => s.unchecked.length > 0) ? (await store.screensOf(tx, session.programId)).map((s) => s.name) : []
  for (const s of screens) {
    if (s.unchecked.length > 0) await store.setCompared(tx, s.id, [...new Set([...s.missing, ...(pages ? notOnPages(s.unchecked, pages, names) : s.unchecked)])])
  }
  for (const t of tries) if (t.unchecked) await store.setTryCompared(tx, t.id, !(pages && t.answer !== null && pages.has(t.answer)))
}

// ── what the runner kept ────────────────────────────────────────────────────

const PNG = (b: Uint8Array) => b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47
const JPEG = (b: Uint8Array) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff

/** One file of the session, whole; it is refused past `max` bytes. */
async function readFile(env: TestAgentEnv, session: SessionRow, rt: RunnerTurn, file: SpecTestExecutionEvidence, max: number): Promise<Uint8Array> {
  if (!Number.isSafeInteger(file.bytes) || file.bytes <= 0 || file.bytes > max) throw new RunnerCallError('runner_error', 'a file of the session has a wrong size', 'bad_size')
  const maxBytes = Math.min(env.evidenceChunkBytes ?? SPEC_TEST_EXECUTION_EVIDENCE_CHUNK_MAX_BYTES, SPEC_TEST_EXECUTION_EVIDENCE_CHUNK_MAX_BYTES)
  const out = new Uint8Array(file.bytes)
  let offset = 0
  while (offset < file.bytes) {
    const chunk = await env.runnerCalls.callRunner<SpecTestExecutionEvidenceChunk>(
      rt.target,
      'specs:testExecutionEvidence',
      [rt.runnerWs.id, { runId: session.id, executionId: session.id, name: file.name, offset, maxBytes }],
      { service: RUNNER_SERVICE, actingFor: rt.actingFor, wake: false, timeoutMs: 60_000 },
    )
    const bytes = typeof chunk?.data === 'string' ? Buffer.from(chunk.data, 'base64') : null
    if (!bytes?.byteLength || chunk.offset !== offset || offset + bytes.byteLength > file.bytes) throw new RunnerCallError('runner_error', 'bad evidence chunk', 'bad_chunk')
    out.set(bytes, offset)
    offset += bytes.byteLength
  }
  return out
}

async function readPages(env: TestAgentEnv, turn: Turn, rt: RunnerTurn, files: readonly SpecTestExecutionEvidence[]): Promise<SeenPages | null> {
  const file = files.find((f) => f.name === SPEC_PROGRAM_PAGES_FILE)
  if (!file) return null
  // four bytes a character at most, and what JSON adds
  const bytes = await readFile(env, turn.session, rt, file, SPEC_PROGRAM_LIMITS.pagesChars * 6)
  const parsed = JSON.parse(new TextDecoder().decode(bytes)) as { pages?: unknown }
  return seenPages(Array.isArray(parsed.pages) ? parsed.pages.filter((p): p is string => typeof p === 'string') : [])
}

/** Stores the pictures on the screens they were taken of, and on the tries they answer; the same picture is stored once. */
async function storePictures(env: TestAgentEnv, turn: Turn, rt: RunnerTurn, files: readonly SpecTestExecutionEvidence[]): Promise<number> {
  const { session } = turn
  const { orgId } = session
  const wanted = await env.db.withOrg(orgId, (tx) => store.pictureNamesOf(tx, session.id), { name: 'specs.lost_programs.pictures' })
  const have = await env.db.withOrg(orgId, (tx) => readyAttachmentsOf(tx, 'program_screen', [...new Set(wanted.map((w) => w.screenId))]), { name: 'specs.lost_programs.pictures_have' })
  const room = new Map([...new Set(wanted.map((w) => w.screenId))].map((id) => [id, ATTACHMENT_LIMITS.perProgramScreen - (have.get(id)?.length ?? 0)]))
  const byBytes = new Map<string, string>()
  // a screen has a picture of each answer: two of one name could not be told apart where one is chosen
  const taken = new Set([...have].flatMap(([screenId, files]) => files.map((f) => `${screenId}:${f.name}`)))
  const nameOf = (screenId: string, stem: string, ending: string): string => {
    for (let n = 1; ; n++) {
      const name = `${stem}${n === 1 ? '' : `-${n}`}.${ending}`
      if (!taken.has(`${screenId}:${name}`)) return name
    }
  }
  let stored = 0
  for (const w of wanted) {
    const file = files.find((f) => f.name === specProgramPictureFile(w.picture) || f.name === specProgramPictureFile(w.picture, 'jpeg'))
    if (!file) continue
    try {
      const bytes = await readFile(env, session, rt, file, ATTACHMENT_LIMITS.maxBytes)
      const contentType = PNG(bytes) ? 'image/png' : JPEG(bytes) ? 'image/jpeg' : null
      if (contentType === null) throw new RunnerCallError('runner_error', 'a picture is none', 'no_picture')
      const sha256 = createHash('sha256').update(bytes).digest('hex')
      const same = byBytes.get(`${w.screenId}:${sha256}`)
      if (same !== undefined) {
        if (w.tryId) await env.db.withOrg(orgId, (tx) => store.setTryPicture(tx, [w.tryId!], same), { name: 'specs.lost_programs.picture_again' })
        continue
      }
      if ((room.get(w.screenId) ?? 0) <= 0) continue
      const id = Bun.randomUUIDv7()
      const name = nameOf(w.screenId, `${w.tryId ? 'answer' : 'screen'}-${w.number}`, contentType === 'image/png' ? 'png' : 'jpg')
      const object = await env.objects.putFromServer({ orgId, class: 'spec_attachment', fileName: name, contentType, body: new Blob([bytes as Uint8Array<ArrayBuffer>]).stream(), createdBy: turn.startedBy, ownerRef: `spec_attachment:${id}` })
      const kept = await env.db.withOrg(
        orgId,
        async (tx) => {
          if (!(await store.findProgram(tx, session.projectId, session.programId, true)) || !(await store.findScreen(tx, session.programId, w.screenId))) {
            await env.objects.delete(tx, orgId, object.id)
            return false
          }
          await addServerPicture(tx, env.tests().audit, { id, projectId: session.projectId, screenId: w.screenId, name, contentType, sizeBytes: object.sizeBytes, sha256, objectId: object.id }, { userId: turn.startedBy, source: 'agent' })
          if (w.tryId) await store.setTryPicture(tx, [w.tryId], id)
          return true
        },
        { userId: turn.startedBy, name: 'specs.lost_programs.picture' },
      )
      if (!kept) continue
      byBytes.set(`${w.screenId}:${sha256}`, id)
      taken.add(`${w.screenId}:${name}`)
      room.set(w.screenId, (room.get(w.screenId) ?? 0) - 1)
      stored++
    } catch (err) {
      env.logger.warn('Lost program session: a picture could not be stored', { event: 'specs.lost_program.picture_failed', session_id: session.id, org_id: orgId, detail: detailOf(err) })
    }
  }
  return stored
}

// ── the watchdog ────────────────────────────────────────────────────────────

/** Ends a session whose wait was lost, and settles what a stopped one never compared. */
async function watchdog(payload: Record<string, unknown>, ctx: JobContext): Promise<void> {
  const env = testAgentEnv()
  const sessionId = String(payload.sessionId ?? '')
  const { orgId } = ctx
  if (!orgId || !UUID.test(sessionId)) return
  const { session, since } = await env.db.withOrg(
    orgId,
    async (tx) => ({ session: await store.findSession(tx, sessionId), since: await timeSinceLine(tx, sessionSubject(sessionId), ctx.now()) }),
    { name: 'specs.lost_programs.watchdog' },
  )
  if (!session) return
  // a later attempt of the same session started after this watchdog was set: its own deadline counts
  const began = Math.max(session.startedAt?.getTime() ?? 0, since?.getTime() ?? 0)
  const due = Math.max(typeof payload.deadline === 'number' ? payload.deadline : 0, began + env.config.executionTimeoutMs + WATCHDOG_GRACE_MS)
  if (store.isLive(session) && due > ctx.now().getTime()) {
    await env.db.withOrg(
      orgId,
      (tx) => ctx.queue.enqueue({ kind: SESSION_WATCHDOG_JOB, payload: { sessionId, deadline: due }, dedupeKey: `lost-program-watchdog:${sessionId}:at:${due}`, maxAttempts: 3, runAt: new Date(due) }, tx),
      { name: 'specs.lost_programs.watchdog_again' },
    )
    return
  }
  const live = store.isLive(session)
  await finish(env, session, { status: 'failed', error: 'lost' }, 'watchdog')
  if (!live || !session.workspaceId || !session.startedBy) return
  const target = { orgId, workspaceId: session.workspaceId }
  const actingFor = { userId: session.startedBy }
  const runnerWs = await runnerWorkspaceId(env.runnerCalls, target, { service: RUNNER_SERVICE, actingFor, wake: false }).catch(() => null)
  if (!runnerWs) return
  await cancelTurn(env, session, { target, actingFor, runnerWs })
  await releaseAndClose(env, session, { target, actingFor, runnerWs }, session.id, true)
}

export function registerLostProgramJobs(registry: JobRegistry): void {
  const sessionId = '01a2273d-97a2-7000-9e62-918f72541cb5'
  if (!registry.has(SESSION_JOB)) registry.register(SESSION_JOB, { samplePayload: { sessionId }, maxAttempts: SESSION_MAX_ATTEMPTS, handler: runSession })
  if (!registry.has(SESSION_WATCHDOG_JOB)) registry.register(SESSION_WATCHDOG_JOB, { samplePayload: { sessionId, deadline: 1_764_000_000_000 }, maxAttempts: 3, handler: watchdog })
}
