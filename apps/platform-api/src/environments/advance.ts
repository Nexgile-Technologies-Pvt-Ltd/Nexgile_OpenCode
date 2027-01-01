/**
 * How a build goes on (MCH-3): `environments.pass` looks at every build whose time has come, and takes each one step further.
 *
 *   waiting ──▶ starting ──▶ building ──▶ copying ──▶ good
 *      ▲            │            │            │
 *      └────────────┴────────────┘            │      (the machine was lost: the same build again, on a new one)
 *                   └──────▶ failed, stopped ◀┘
 *
 * - One worker has a build at a time (`claimBuild`), and what a step found counts only while it still has it. Nothing is kept in a process: one that is
 *   killed in the middle loses its claim after `CLAIM_MS`, and the next look goes on from the row.
 * - A machine does one try. When it is lost (it ended, its runner was started again, or it says nothing for `SILENT_MS`) the build begins again on a new
 *   machine, `ATTEMPTS_MAX` times in all. What an earlier try wrote is on a disk that nobody copies.
 * - The disk is copied after the machine has stopped, by a job of its own (copy.ts), because a host may take minutes for it.
 * - A build that did not go well changes nothing: new workspaces go on with the one before.
 * - A build belongs to the organisation. That whoever asked for it leaves changes nothing.
 *
 * The rows of an environment and of its builds are locked in this order: the environment, then the build.
 *
 * Logs, metrics and audit rows carry ids, numbers, states and codes: never a command, a line of the log or the name of a repository.
 */
import type { JobQueue, OrgTx } from '@nexgile/db'
import { environmentName, type EnvironmentBuildFailure } from '@nexgile/platform-client'
import { orgSuspended } from '../authz/halted.ts'
import type { AuditDetailsOf } from '../audit/catalogue.ts'
import { peopleWho } from '../authz/own-roles.ts'
import { ApiError } from '../http/errors.ts'
import { RunnerCallError } from '../modules/runners/call-runner.ts'
import { getWorkspace, lockWorkspace, setDesiredState, type WorkspaceRow } from '../modules/runners/store.ts'
import { newCopyRef } from '../modules/runners/volume-copies.ts'
import { readAnswer, type BuildAnswer } from './answer.ts'
import { ENVIRONMENTS_ACTOR, ENVIRONMENTS_SERVICE, type EnvironmentsEnv } from './env.ts'
import {
  appendLog, claimBuild, clearLog, dueBuilds, newestBuilds, putPackages, readEnvironmentRow, repositoriesOfEnvironments, saveBuild, ClaimLostError,
  type BuildChanges, type BuildPlace, type BuildRow, type EnvironmentRow,
} from './store.ts'
import { lookAtTrial, textOfTrial } from './propose/store.ts'
import { nextNight, nextRetry } from './times.ts'

export const COPY_JOB = 'environments.copy'
export const ATTEMPTS_MAX = 3
export const COPY_TRIES_MAX = 3
/** A step that takes longer than this is over: another worker takes the build. Longer than a call to the runner may take. */
export const CLAIM_MS = 60_000
const CALL_MS = 25_000
/** A runner that does not answer is not lost at once: its connection may be away for a minute. */
export const SILENT_MS = 180_000
const SOON_MS = 2_000
const PLACE_MS = 10_000
/** Steps on one build in a row, so that one with a long log does not keep the others waiting. */
const STEPS_IN_A_ROW = 12
const AT_ONCE = 8

const later = (at: Date, ms: number) => new Date(at.getTime() + ms)

interface Step {
  /** Workspaces to reconcile after the commit. */
  kick: string[]
  /** Look again at once. */
  again: boolean
}

/** One look at every build that is due. */
export async function advanceBuilds(env: EnvironmentsEnv, queue: JobQueue): Promise<{ builds: number; failed: number }> {
  const due = await dueBuilds(env.db, new Date(env.now()))
  let next = 0
  let failed = 0
  const worker = async () => {
    for (let place = due[next++]; place; place = due[next++]) {
      try {
        await advanceBuild(env, queue, place)
      } catch (error) {
        failed++
        env.logger.error('A build could not be taken further', { event: 'environment_build_step_failed', org_id: place.orgId, build_id: place.buildId, error_message: error instanceof Error ? error.message.slice(0, 500) : 'error' })
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(AT_ONCE, due.length) }, worker))
  return { builds: due.length, failed }
}

/** Takes one build as far as it goes now. */
export async function advanceBuild(env: EnvironmentsEnv, queue: JobQueue, { orgId, buildId }: BuildPlace): Promise<void> {
  for (let i = 0; i < STEPS_IN_A_ROW; i++) {
    const at = new Date(env.now())
    const taken = await env.db.withOrg(orgId, (tx) => claimBuild(tx, buildId, at, CLAIM_MS), { name: 'environments.claim' })
    if (!taken) return
    let step: Step
    try {
      step = await stepOf(env, queue, orgId, taken.build, taken.claim)
    } catch (error) {
      if (error instanceof ClaimLostError) return
      throw error
    }
    for (const id of step.kick) await env.machines?.kick(orgId, id)
    if (!step.again) return
  }
}

export type Held = { env: EnvironmentsEnv; queue: JobQueue; orgId: string; build: BuildRow; claim: string }

async function stepOf(env: EnvironmentsEnv, queue: JobQueue, orgId: string, build: BuildRow, claim: string): Promise<Step> {
  const held: Held = { env, queue, orgId, build, claim }
  if (build.stopAskedAt) {
    if (build.workspaceId && build.state === 'building') await tellToStop(held)
    return inOrg(held, (tx, at) => end(held, tx, at, { state: 'stopped' }))
  }
  if (!env.machines || !env.flagOn(orgId)) return inOrg(held, (tx, at) => end(held, tx, at, { state: 'stopped' }))
  switch (build.state) {
    case 'waiting':
      return inOrg(held, (tx, at) => begin(held, tx, at))
    case 'starting':
    case 'building':
      return follow(held)
    case 'copying':
      return inOrg(held, (tx, at) => copy(held, tx, at))
    default:
      return { kick: [], again: false }
  }
}

const inOrg = <T>({ env, orgId }: Pick<Held, 'env' | 'orgId'>, work: (tx: OrgTx, at: Date) => Promise<T>): Promise<T> => env.db.withOrg(orgId, (tx) => work(tx, new Date(env.now())), { name: 'environments.advance' })

/** Stores the step and gives the build back. */
async function save({ build, claim }: Held, tx: OrgTx, changes: BuildChanges, lookAt: Date, more: Partial<Step> = {}): Promise<Step> {
  await saveBuild(tx, build, claim, changes, lookAt)
  return { kick: [], again: false, ...more }
}

// ---- waiting: a machine for the next try ----

async function begin(held: Held, tx: OrgTx, at: Date): Promise<Step> {
  const { build, env } = held
  // The order of the locks: the environment before its build
  const environment = await readEnvironmentRow(tx, build.environmentId, { lock: true })
  if (!environment || (await orgSuspended(tx))) return end(held, tx, at, { state: 'stopped' })
  const repositories = (await repositoriesOfEnvironments(tx, [environment.id])).get(environment.id) ?? []
  const gone = goneMessage(repositories)
  if (gone) return end(held, tx, at, { state: 'failed', code: 'repository', message: gone })
  let workspaceId: string | null
  try {
    workspaceId = await env.machines!.create(tx, {
      name: `Environment build ${build.number}`,
      resourceClass: build.resourceClass,
      timeZone: environment.timeZone,
      repositoryIds: repositories.map((r) => r.id),
    })
  } catch (error) {
    if (!(error instanceof ApiError) || (error.status !== 402 && error.status !== 409)) throw error
    // MCH-10: a repository that is worked on only on the organisation's own machines has no build, because every build lies in our cloud
    return end(held, tx, at, { state: 'failed', code: error.status === 402 ? 'limit' : 'own_machines_only', message: error.message })
  }
  if (!workspaceId) return save(held, tx, { waitsFor: 'place' }, later(at, PLACE_MS))
  return save(held, tx, { state: 'starting', workspaceId, attempt: build.attempt + 1, waitsFor: null, startedAt: build.startedAt ?? at }, later(at, SOON_MS), { kick: [workspaceId] })
}

const goneMessage = (repositories: ReadonlyArray<{ fullName: string; removed: boolean }>): string | null => {
  const gone = repositories.filter((r) => r.removed)
  if (repositories.length === 0) return 'The repository of this environment is not connected any more.'
  return gone.length > 0 ? `${gone.map((r) => r.fullName).join(', ')} ${gone.length === 1 ? 'is' : 'are'} not connected any more.` : null
}

// ---- starting and building: ask the machine ----

/** Why a machine is of no use any more; null while it may still be. */
function lossOf(ws: WorkspaceRow | null): string | null {
  if (!ws || ws.desiredState === 'deleted' || ws.state === 'deleting' || ws.state === 'deleted') return 'its machine was removed'
  if (ws.state === 'failed') return ws.stateReason === 'start_timeout' ? 'its machine did not start in time' : 'its machine ended'
  if (ws.desiredState === 'stopped' || ws.state === 'stopped' || ws.state === 'stopping') return 'its machine was stopped'
  // It is started again on the same disk, with half a build on it
  return ws.restartCount > 0 ? 'its machine ended and was started again' : null
}

async function follow(held: Held): Promise<Step> {
  const { env, build, orgId } = held
  const look = await inOrg(held, async (tx) => {
    const ws = build.workspaceId ? await getWorkspace(tx, build.workspaceId) : null
    const repositories = build.state === 'starting' ? ((await repositoriesOfEnvironments(tx, [build.environmentId])).get(build.environmentId) ?? []) : []
    const isStart = build.state === 'starting'
    return { ws, repositories, environment: isStart ? await readEnvironmentRow(tx, build.environmentId) : null, proposed: isStart && build.isTrial ? await textOfTrial(tx, build.environmentId) : null }
  })
  const loss = lossOf(look.ws)
  if (loss) return inOrg(held, (tx, at) => lose(held, tx, at, loss))
  const workspaceId = look.ws!.id
  if (look.ws!.state !== 'running') return inOrg(held, (tx, at) => save(held, tx, {}, later(at, SOON_MS)))

  const call = (channel: string, request: unknown) =>
    env.runnerCalls.callRunner({ orgId, workspaceId }, channel, [workspaceId, request], { service: ENVIRONMENTS_SERVICE, actingFor: { automation: `environment:${build.environmentId}` }, wake: false, timeoutMs: CALL_MS })
  let raw: unknown
  try {
    raw = build.state === 'starting' && look.environment
      ? await call('environmentBuild:start', {
          buildId: build.id,
          number: build.number,
          folder: look.environment.folder,
          repositories: look.repositories.map((r) => ({ id: r.id, fullName: r.fullName })),
          ...(look.environment.description === null ? {} : { description: look.environment.description }),
          ...(look.proposed === null ? {} : { proposed: look.proposed }),
        })
      : await call('environmentBuild:status', { buildId: build.id, after: build.logSeq })
  } catch (error) {
    if (!(error instanceof RunnerCallError)) throw error
    return inOrg(held, (tx, at) => unanswered(held, tx, at, error))
  }
  const answer = readAnswer(raw, build.id)
  return inOrg(held, (tx, at) => (answer ? heard(held, tx, at, answer) : unanswered(held, tx, at, null)))
}

/** The code with which the machine refused (`data.reason` of its error). */
const refusalOf = (error: RunnerCallError): string | null => {
  const reason = (error.cause as { data?: { reason?: unknown } } | undefined)?.data?.reason
  return typeof reason === 'string' ? reason : null
}

async function unanswered(held: Held, tx: OrgTx, at: Date, error: RunnerCallError | null): Promise<Step> {
  const { build, env, orgId } = held
  env.logger.info('The machine of a build did not answer', { event: 'environment_build_silent', org_id: orgId, build_id: build.id, reason: error?.reason ?? 'no_answer', detail: error?.detail?.slice(0, 100) ?? null })
  if (error?.detail === 'CHANNEL_NOT_FOUND' || refusalOf(error ?? new RunnerCallError('timeout', '')) === 'not_a_build') {
    return end(held, tx, at, { state: 'failed', code: 'old_image', message: 'The image of the machines is older than environments: whoever runs this installation has to update it.' })
  }
  const refused = error ? refusalOf(error) : null
  if (refused === 'invalid_argument') return end(held, tx, at, { state: 'failed', code: 'internal', message: 'The machine did not understand what it was to build.' })
  if (refused === 'used_disk' || refused === 'busy' || refused === 'stopping') return lose(held, tx, at, 'its machine was started again')
  const since = build.silentSince ?? at
  if (at.getTime() - since.getTime() >= SILENT_MS) return lose(held, tx, at, 'its machine did not answer any more')
  return save(held, tx, { silentSince: since }, later(at, SOON_MS))
}

/** What the machine said. An answer after its restart is short: what was known before stays. */
async function heard(held: Held, tx: OrgTx, at: Date, answer: BuildAnswer): Promise<Step> {
  const { build } = held
  if (answer.phase === 'unknown') return lose(held, tx, at, 'its machine was started again')
  const machineMs = build.times.machine ?? (build.startedAt ? at.getTime() - build.startedAt.getTime() : 0)
  const isNewReading = answer.reading !== null && JSON.stringify(answer.reading) !== JSON.stringify(build.reading)
  const known: BuildChanges = {
    state: 'building',
    silentSince: null,
    commits: answer.commits.length > 0 ? answer.commits : build.commits,
    steps: answer.steps.length > 0 ? answer.steps : build.steps,
    times: { ...build.times, ...answer.times, machine: machineMs },
    bytes: answer.bytes ?? build.bytes,
    logSeq: await appendLog(tx, build, answer.lines),
    ...(isNewReading ? { reading: answer.reading } : {}),
  }
  if (answer.phase === 'failed') {
    const { code, message, step } = answer.error ?? { code: 'internal' as const, message: 'The machine did not say why.', step: undefined }
    return end(held, tx, at, { state: 'failed', code, message, ...(step === undefined ? {} : { step }) }, known)
  }
  if (answer.phase === 'stopped') return lose(held, tx, at, 'its machine was stopped')
  if (answer.phase !== 'good') return save(held, tx, { ...known, phase: answer.phase }, answer.more ? at : later(at, SOON_MS), { again: answer.more })
  if (answer.more) return save(held, tx, known, at, { again: true })
  // A try of a description (propose/run.ts): that it went well is all there is to know, and nothing starts from its disk
  if (build.isTrial) {
    if (answer.reading?.files.some((file) => file.proposed)) return end(held, tx, at, { state: 'good' }, known)
    return end(held, tx, at, { state: 'failed', code: 'old_image', message: 'The image of the machines is older than "Write it for me": whoever runs this installation has to update it.' }, known)
  }
  // It ended well. The machine takes what belongs to it from the disk while it stops, and then the disk is at rest.
  const workspaceId = build.workspaceId!
  await lockWorkspace(tx, workspaceId)
  const ws = await getWorkspace(tx, workspaceId, { forUpdate: true })
  if (ws?.desiredState === 'running') await setDesiredState(tx, workspaceId, 'stopped', 'build_copied')
  if (answer.packages) await putPackages(tx, build.id, answer.packages)
  return save(held, tx, { ...known, state: 'copying', phase: null, diskOf: workspaceId }, later(at, SOON_MS), { kick: [workspaceId] })
}

// ---- a machine that is lost ----

async function lose(held: Held, tx: OrgTx, at: Date, why: string): Promise<Step> {
  const { build, env, orgId } = held
  await readEnvironmentRow(tx, build.environmentId, { lock: true })
  const gone = goneMessage((await repositoriesOfEnvironments(tx, [build.environmentId])).get(build.environmentId) ?? [])
  if (gone) return end(held, tx, at, { state: 'failed', code: 'repository', message: gone })
  if (await orgSuspended(tx)) return end(held, tx, at, { state: 'stopped' })
  env.logger.warn('The machine of a build was lost', { event: 'environment_build_machine_lost', org_id: orgId, build_id: build.id, workspace_id: build.workspaceId, attempt: build.attempt, reason: why })
  if (build.attempt >= ATTEMPTS_MAX) {
    return end(held, tx, at, { state: 'failed', code: 'machine', message: `The build was tried on ${ATTEMPTS_MAX} machines, and each was lost. The last time ${why}.` })
  }
  const kick = await retire(held, tx, at)
  await clearLog(tx, build.id)
  await putPackages(tx, build.id, null)
  // A copy that was begun of that disk has no name here any more: the sweep of the copies takes it (copies-sweep.ts)
  return save(held, tx, { state: 'waiting', workspaceId: null, waitsFor: null, phase: null, silentSince: null, commits: [], reading: null, steps: [], times: {}, bytes: null, logSeq: 0, diskOf: null, copyRef: null, copyState: null, copyTries: 0 }, at, { kick, again: true })
}

async function retire({ build, env }: Pick<Held, 'build' | 'env'>, tx: OrgTx, at: Date): Promise<string[]> {
  if (!build.workspaceId || !env.machines) return []
  return (await env.machines.retire(tx, build.workspaceId, at)) ? [build.workspaceId] : []
}

async function tellToStop({ env, orgId, build }: Held): Promise<void> {
  const workspaceId = build.workspaceId!
  try {
    await env.runnerCalls.callRunner({ orgId, workspaceId }, 'environmentBuild:stop', [workspaceId, { buildId: build.id }], {
      service: ENVIRONMENTS_SERVICE, actingFor: { automation: `environment:${build.environmentId}` }, wake: false, timeoutMs: CALL_MS,
    })
  } catch (error) {
    // The machine goes in any case
    if (!(error instanceof RunnerCallError)) throw error
  }
}

// ---- copying: the disk is at rest, and a job copies it ----

async function copy(held: Held, tx: OrgTx, at: Date): Promise<Step> {
  const { build, queue, orgId } = held
  const ws = build.workspaceId ? await getWorkspace(tx, build.workspaceId) : null
  if (!ws || ws.desiredState === 'deleted' || ws.state === 'deleting' || ws.state === 'deleted') return lose(held, tx, at, 'its machine was removed before its disk was copied')
  if (ws.state !== 'stopped' && ws.state !== 'failed') return save(held, tx, {}, later(at, SOON_MS))
  if (build.copyTries >= COPY_TRIES_MAX) return end(held, tx, at, { state: 'failed', code: 'copy', message: build.errorMessage ?? 'The disk of the build could not be copied.' })
  const copyTries = build.copyTries + 1
  await queue.enqueue({ kind: COPY_JOB, orgId, payload: { build_id: build.id }, dedupeKey: `${COPY_JOB}:${build.id}:${build.attempt}:${copyTries}`, maxAttempts: 1 }, tx)
  // The job takes the build itself. Is it not there by then, it died: one more try.
  return save(held, tx, { copyTries, copyRef: build.copyRef ?? newCopyRef(), copyState: 'making' }, later(at, 2 * CLAIM_MS))
}

// ---- the end ----

export type BuildEnd = { state: 'stopped' } | { state: 'good' } | { state: 'failed'; code: EnvironmentBuildFailure; message: string; step?: number }

/** The end of a build, with everything that follows from it for its environment. The caller holds the claim. */
export async function end(held: Omit<Held, 'queue'>, tx: OrgTx, at: Date, how: BuildEnd, known: BuildChanges = {}): Promise<Step> {
  const { build, env, claim, orgId } = held
  const environment = await readEnvironmentRow(tx, build.environmentId, { lock: true })
  const kick = await retire(held, tx, at)
  const isGood = how.state === 'good'
  const last = await saveBuild(tx, build, claim, {
    ...known,
    state: how.state,
    phase: null,
    waitsFor: null,
    silentSince: null,
    endedAt: at,
    ...(how.state === 'failed' ? { errorCode: how.code, errorMessage: how.message.slice(0, 2_000), errorStep: how.step ?? null } : { errorCode: null, errorMessage: null, errorStep: null }),
    ...(build.isTrial ? {} : isGood ? { copyState: 'kept' as const } : build.copyRef ? { copyState: 'going' as const } : {}),
  }, at)
  if (build.isTrial) await lookAtTrial(tx, build.environmentId, at)
  else if (environment) {
    await afterEnd(tx, environment, last, how, at)
    if (how.state === 'failed') await tellOfFailures(env, tx, environment, last)
  }
  const seconds = last.startedAt ? Math.round((at.getTime() - last.startedAt.getTime()) / 1000) : 0
  const details: AuditDetailsOf<'environment.build_ended'> = {
    number: build.number, cause: build.cause, state: how.state, seconds, attempts: build.attempt, ...(how.state === 'failed' ? { reason: how.code } : {}), ...(isGood && last.bytes !== null ? { bytes: last.bytes } : {}),
  }
  await env.audit.record({ action: 'environment.build_ended', orgId: tx.orgId, actor: ENVIRONMENTS_ACTOR, target: { type: 'environment', id: build.environmentId }, outcome: how.state === 'failed' ? 'failure' : 'success', details }, tx)
  env.metrics.builds.inc({ cause: build.cause, result: how.state === 'failed' ? how.code : how.state })
  if (isGood) env.metrics.seconds.observe(undefined, seconds)
  env.logger.info('A build of an environment ended', { event: 'environment_build_ended', org_id: orgId, environment_id: build.environmentId, build_id: build.id, ...details })
  return { kick, again: false }
}

/** Two builds in a row failed (MCH-4): said once to whoever looks after environments, until one goes well. One that somebody stopped does not count. */
async function tellOfFailures(env: EnvironmentsEnv, tx: OrgTx, environment: EnvironmentRow, build: BuildRow): Promise<void> {
  const before = await tx.named('environments.failures_before')<{ state: string }>`
    select state from environment_builds where org_id = ${tx.orgId} and environment_id = ${environment.id} and number < ${build.number} and state in ('good', 'failed') order by number desc limit 2`
  if (before[0]?.state !== 'failed' || before[1]?.state === 'failed') return
  const recipients = await peopleWho(tx, 'environment.manage')
  if (recipients.length === 0) return
  const { used } = (await newestBuilds(tx, [environment.id])).get(environment.id)!
  const repositories = (await repositoriesOfEnvironments(tx, [environment.id])).get(environment.id) ?? []
  const name = environmentName({ name: environment.name, repositories, folder: environment.folder })
  await env.notifier.notify(tx, {
    type: 'environment.builds_failing', orgId: tx.orgId, recipients,
    payload: { environmentId: environment.id, name: [...name].slice(0, 100).join(''), number: build.number, used: used?.number ?? null },
    dedupeKey: `environment.builds_failing:${build.id}`,
  })
}

/** What the description says about the next builds, the next try of one that found no answer, and what this one has already. */
async function afterEnd(tx: OrgTx, environment: EnvironmentRow, build: BuildRow, how: BuildEnd, at: Date): Promise<void> {
  // A description with a mistake says nothing about when to build: the way of before stays, so that the push with the repair is noticed
  const said = build.reading && build.reading.problems.length === 0 ? build.reading : null
  const rebuild = said?.rebuild ?? environment.rebuild
  const watch = said?.watch ?? environment.watch
  const nextNightAt = rebuild.includes('nightly') ? (environment.nextNightAt ?? nextNight(environment.id, environment.timeZone, at)) : null
  // The change that came while it was built may be in it: it was pushed before the clone
  const isDone = environment.wantedCommit !== null && how.state === 'good' && build.commits.some((c) => c.repositoryId === environment.wantedRepository && c.commit === environment.wantedCommit)
  const hasNext = environment.wantedAt !== null && !isDone
  const isNetwork = how.state === 'failed' && how.code === 'network'
  const retryAt = isNetwork && !hasNext ? nextRetry(environment.retries, at) : null
  const retries = retryAt ? environment.retries + 1 : how.state === 'good' || (isNetwork && environment.retries > 0 && !hasNext) ? 0 : environment.retries
  await tx.named('environments.after_build')`
    update environments set rebuild = array(select jsonb_array_elements_text(${JSON.stringify(rebuild)}::text::jsonb)), watch = array(select jsonb_array_elements_text(${JSON.stringify(watch)}::text::jsonb)),
      next_night_at = ${nextNightAt}, retries = ${retries}
    where org_id = ${tx.orgId} and id = ${environment.id}`
  if (isDone) {
    await tx.named('environments.wanted_done')`
      update environments set wanted_at = null, wanted_cause = null, wanted_repository = null, wanted_path = null, wanted_commit = null where org_id = ${tx.orgId} and id = ${environment.id}`
  } else if (retryAt) {
    await tx.named('environments.wanted_retry')`update environments set wanted_at = ${retryAt}, wanted_cause = 'retry' where org_id = ${tx.orgId} and id = ${environment.id}`
  }
}
