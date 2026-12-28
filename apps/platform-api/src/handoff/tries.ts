/**
 * How the change of a run was tried out in the running application (CWK-4). In the workspace an agent that knows the "Done when" lines and
 * nothing of the change uses the application as a person would (`packages/server-core/src/threads/try-out.ts`); its runner reports each
 * time as `work_item_thread.tried`.
 *
 * - `applyRunTry` keeps the last one of each round (`work_item_run_tries`), for a run of the workspace of the runner's own credential
 *   and the round it is in. The words are an agent's that read a web page: they are cut, masked for secret shapes, and never logged.
 * - What is made of it waits until the step "Tries it out" ended (`tryEnded`): a try whose findings went back to the building agent is followed by
 *   another. The job `handoff.tried` then does two things, each once:
 *   - **the results are runs of test cases** (`recordTry`): a test case that checks one of the lines gets its result in a test run of the
 *     branch, made for the person who asked for the run, if they may write tests. A case passes when each of its lines that the run
 *     was asked for holds, and fails when one does not. A line that nobody could try says nothing of its case;
 *   - **the first lines of the pull request** say how it was tried out (`tellPullRequest`), or why it was not. They stand between two
 *     markers, so that a later round replaces them. Only a pull request of the run's own repository and branch is written to,
 *     and only while it is open.
 */
import type { OrgTx } from '@nexgile/db'
import { CLOUD_RUN_TRY_LIMITS, type CloudRunTryLine } from '@nexgile/platform-client'
import type { WorkItemThreadTriedData } from '@nexgile/platform-client/internal'
import { tryOutLines, withTryOutLines } from '@nexgile/shared/threads/try-out'
import { workItemSyncText } from '@nexgile/shared/threads/work-items'
import type { z } from 'zod'
import { ApiError } from '../http/errors.ts'
import { RetryJobAt, type JobContext } from '../jobs/registry.ts'
import { hostFailureOf } from '../specs/repo-sync/host-errors.ts'
import { pullRequestAddressOf } from '../specs/repo-sync/host-pages.ts'
import type { AcceptanceLine } from '../specs/work-items/records.ts'
import { mayOnTests } from '../testing/authz.ts'
import { activeCasesOf } from '../testing/line-tests.ts'
import { createTestRun, endTestRun, updateTestExecution } from '../testing/runs.ts'
import { askedOf } from './asked.ts'
import { handoffEnv, IN_TX, type HandoffEnv } from './service.ts'
import { applyRunSteps, type RunStepsInput, type RunStepsResult } from './steps.ts'
import { isFinal, isUuid, itemKeyOf, readRun, runActor, tryOfRound, type RunRow, type StepRow, type TryRow } from './store.ts'

export type RunTryInput = z.infer<typeof WorkItemThreadTriedData>
export type RunTryResult = 'applied' | 'unknown_run' | 'wrong_workspace' | 'duplicate' | 'no_steps'

/** Makes what comes of a try, once it is the round's last: `{ runId, round }`. */
export const TRIED_JOB = 'handoff.tried'

const HOST = /^[a-z0-9_.-]{1,253}(?::\d{1,5})?$/i
/** An agent's sentence as it is kept: one line, masked, within its length; `none` for one that has no words. */
const kept = (text: string, max: number, none: string): string => workItemSyncText(text.replace(/\s+/g, ' ').trim(), max) || none

/** Keeps the runner's report of a try in `tx` (a transaction of the run's organisation), for the runner of `workspaceId`. */
export async function applyRunTry(env: HandoffEnv, tx: OrgTx, workspaceId: string, input: RunTryInput): Promise<{ result: RunTryResult; run: RunRow | null }> {
  if (!isUuid(input.runId)) return { result: 'unknown_run', run: null }
  const run = await readRun(tx, input.runId, { lock: true })
  if (!run) return { result: 'unknown_run', run: null }
  if (run.workspaceId.toLowerCase() !== workspaceId.toLowerCase()) return { result: 'wrong_workspace', run }
  if ((run.threadId && run.threadId !== input.threadId) || input.round > run.round) return { result: 'unknown_run', run }
  if (run.steps.length === 0) return { result: 'no_steps', run }
  const before = tryOfRound(run)
  // a run that was stopped or failed keeps what it had then, as its steps do
  if (input.round < run.round || (isFinal(run.status) && run.status !== 'finished') || (before && Date.parse(input.at) <= Date.parse(before.at))) return { result: 'duplicate', run }
  const { lineChars, sentenceChars, whyChars } = CLOUD_RUN_TRY_LIMITS
  const said = ({ result, sentence, second }: Pick<CloudRunTryLine, 'result' | 'sentence' | 'second'>) => ({ result, sentence: kept(sentence, sentenceChars, '…'), ...(second === undefined ? {} : { second }) })
  const lines = input.lines.map((l) => ({ line: l.line, text: kept(l.text, lineChars, '…'), ...said(l) }))
  const extras = input.extras.map((e) => ({ what: kept(e.what, lineChars, '…'), ...said(e) }))
  const refused = input.refused.filter((host) => HOST.test(host))
  const why = input.why ? kept(input.why, whyChars, '') || null : null
  await tx.named('handoff.tries.keep')`
    insert into work_item_run_tries (org_id, run_id, round, time, state, kind, why, lines, extras, phone, refused, recording_seconds, tried_at, updated_at)
    values (${tx.orgId}, ${run.id}, ${run.round}, ${input.time}, ${input.state}, ${input.kind}, ${why}, ${lines}::jsonb, ${extras}::jsonb, ${input.phone}, ${refused}::jsonb, ${input.recordingSeconds ?? null}, ${new Date(input.at)}, ${new Date(env.now())})
    on conflict (org_id, run_id, round) do update set time = excluded.time, state = excluded.state, kind = excluded.kind, why = excluded.why, lines = excluded.lines, extras = excluded.extras,
      phone = excluded.phone, refused = excluded.refused, recording_seconds = excluded.recording_seconds, tried_at = excluded.tried_at, updated_at = excluded.updated_at, recorded_at = null`
  const now = (await readRun(tx, run.id)) as RunRow
  await tryEnded(tx, now)
  return { result: 'applied', run: now }
}

// ── what is made of it ──────────────────────────────────────────────────────

/** The round's step "Tries it out", once nothing more comes of it: a try that went back to the building agent has it waiting. */
const endedStep = (run: Pick<RunRow, 'steps'>, round: number): StepRow | undefined =>
  run.steps.find((s) => s.round === round && s.step === 'try' && (s.state === 'done' || s.state === 'failed' || s.state === 'not_possible') && s.reason !== 'not_set_up')

const isOutdated = (step: StepRow): boolean => step.reason === 'try_outdated'

/** Which try the first lines of the run's pull request have to tell; null: nowhere to write them. */
function tellKey(run: Pick<RunRow, 'prUrl'>, tried: TryRow, step: StepRow): string | null {
  const address = run.prUrl ? pullRequestAddressOf(run.prUrl) : null
  return address ? `${address.number}:${Date.parse(tried.at)}${isOutdated(step) ? ':outdated' : ''}`.slice(0, 100) : null
}

/** Has what comes of the round's last try made, when it is known and was not made yet. Called when the try, the steps or the pull request came. */
export async function tryEnded(tx: OrgTx, run: RunRow): Promise<void> {
  const tried = tryOfRound(run)
  const step = tried && endedStep(run, run.round)
  if (!tried || !step) return
  const key = tellKey(run, tried, step)
  if (tried.recorded && (key === null || key === tried.toldKey)) return
  await IN_TX.enqueue({ kind: TRIED_JOB, payload: { runId: run.id, round: run.round }, dedupeKey: `handoff-tried:${run.id}:${run.round}:${Date.parse(tried.at)}:${key ?? 'none'}`, maxAttempts: 5 }, tx)
}

/** `applyRunSteps`, and what comes of the round's try once its step ended. */
export async function applyStepsReport(env: HandoffEnv, tx: OrgTx, workspaceId: string, input: RunStepsInput): Promise<{ result: RunStepsResult; run: RunRow | null }> {
  const applied = await applyRunSteps(env, tx, workspaceId, input)
  if (applied.result === 'applied' && applied.run) await tryEnded(tx, applied.run)
  return applied
}

export async function triedJob(payload: Record<string, unknown>, ctx: JobContext): Promise<void> {
  const env = handoffEnv()
  const runId = String(payload.runId ?? '')
  const round = Number(payload.round)
  const orgId = ctx.orgId
  if (!orgId || !isUuid(runId) || !Number.isInteger(round)) return
  await recordTry(env, orgId, runId, round)
  await tellPullRequest(env, orgId, runId, round)
}

const oneLine = (text: string): string => text.replace(/\s+/g, ' ').trim()

/** Whether a line that was tried is `line` as it is worded now: the runner tells it in one line, cut when it is long, with secrets masked. */
export function isLine(told: string, line: string): boolean {
  const [a, b] = [oneLine(told), oneLine(workItemSyncText(line, 10_000))]
  const cut = a.endsWith('…') ? a.slice(0, -1).trimEnd() : [...a].length >= CLOUD_RUN_TRY_LIMITS.lineChars ? a : null
  return a === b || (!!cut && b.startsWith(cut))
}

/** For each line that was tried, what it is of: by its number while its words still fit, else by its words when only one fits. */
export function sourcesOf(tried: readonly Pick<CloudRunTryLine, 'line' | 'text'>[], lines: readonly AcceptanceLine[]): Array<AcceptanceLine['of']> {
  return tried.map(({ line, text }) => {
    const there = lines[line - 1]
    if (there && isLine(text, there.text)) return there.of
    const alike = lines.filter((l) => isLine(text, l.text))
    return alike.length === 1 ? alike[0]!.of : null
  })
}

type Verdict = { result: 'pass' | 'fail'; comment: string }

/** What each test case gets: fail when one of its lines does not hold, pass when all of them hold, nothing when one of them could not be tried. */
export function verdictsOf(lines: readonly CloudRunTryLine[], casesOfLine: ReadonlyArray<readonly string[]>): Map<string, Verdict> {
  const byCase = new Map<string, CloudRunTryLine[]>()
  lines.forEach((line, i) => {
    for (const id of new Set(casesOfLine[i])) byCase.set(id, [...(byCase.get(id) ?? []), line])
  })
  const out = new Map<string, Verdict>()
  for (const [id, of] of byCase) {
    const wrong = of.filter((l) => l.result === 'does_not_hold')
    if (wrong.length === 0 && of.some((l) => l.result !== 'holds')) continue
    out.set(id, { result: wrong.length > 0 ? 'fail' : 'pass', comment: (wrong.length > 0 ? wrong : of).map((l) => l.sentence).join('\n\n') })
  }
  return out
}

/** Refusals of a result's comment for what is in it. */
const REFUSED_WORDS: ReadonlySet<string> = new Set(['secret_in_comment', 'personal_data_refused'])

const cutTo = (text: string, max: number): string => ([...text].length > max ? `${[...text].slice(0, max - 1).join('')}…` : text)

/**
 * The results of the round's try as a test run of the branch, once (`recorded_at`). Nothing when no test case checks a line, the person who
 * asked for the run may not write tests, or tests are off here. Answers how many cases have a result.
 */
export async function recordTry(env: HandoffEnv, orgId: string, runId: string, round: number): Promise<number> {
  const once = (tx: OrgTx) => tx.named('handoff.tries.recorded')`update work_item_run_tries set recorded_at = ${new Date(env.now())} where org_id = ${tx.orgId} and run_id = ${runId} and round = ${round}`
  try {
    return await env.db.withOrg(
      orgId,
      async (tx) => {
        const run = await readRun(tx, runId, { lock: true })
        const tried = run?.tries.find((t) => t.round === round)
        if (!run || !tried || tried.recorded || !endedStep(run, round)) return 0
        await once(tx)
        const actor = runActor(run)
        if (!actor || tried.state !== 'tried' || !env.flagEnabled('specs.tests', { orgId, userId: actor.userId }) || !(await mayOnTests(tx, actor.userId, run.projectId, 'tests.write'))) return 0
        const asked = await askedOf(tx, run)
        const found = sourcesOf(tried.lines, asked?.lines ?? []).map((of, i) => ({ of, line: tried.lines[i]! })).filter((f) => f.of !== null)
        const verdicts = verdictsOf(found.map((f) => f.line), await activeCasesOf(tx, found.map((f) => f.of!)))
        if (verdicts.size === 0) return 0
        const { run: made } = await createTestRun(tx, env.work, actor, run.projectId, {
          name: cutTo(`Cloud run of ${itemKeyOf(run) ?? 'a story'}${run.round > 1 || round > 1 ? `, round ${round}` : ''}`, 200),
          environment: cutTo(run.branch ? `Branch ${run.branch}` : 'The branch of the cloud run', 200),
          caseIds: [...verdicts.keys()],
          skipInactive: true,
        })
        const executions = await tx.named('handoff.tries.executions')<{ id: string; caseId: string; version: number }>`select id, case_id as "caseId", version from test_executions where org_id = ${tx.orgId} and run_id = ${made.id} order by case_number`
        for (const { id, caseId, version } of executions) {
          const verdict = verdicts.get(caseId)!
          const set = (comment: string, ownWords: boolean) => updateTestExecution(tx, env.work, actor, id, { version, result: verdict.result, comment }, { manage: false }, { ownWords })
          try {
            await set(verdict.comment, false)
          } catch (err) {
            // refused before anything was written: the result counts, without the agent's words
            if (!(err instanceof ApiError) || !REFUSED_WORDS.has(err.code)) throw err
            await set(verdict.result === 'pass' ? 'Its lines hold in the running application.' : 'A line of it does not hold in the running application. What the agent wrote about it may not be kept here.', true)
          }
        }
        await endTestRun(tx, env.work, actor, made.id, { manage: false })
        env.logger.info('Cloud run: what was tried out is a test run', { event: 'handoff.try_recorded', run_id: run.id, org_id: orgId, round, test_run_id: made.id, cases: executions.length })
        return executions.length
      },
      { name: 'handoff.tries.record' },
    )
  } catch (err) {
    // the rules of the tests refused it (a limit, words that a comment may not have): it would be refused again
    if (!(err instanceof ApiError)) throw err
    await env.db.withOrg(orgId, once, { name: 'handoff.tries.refused' })
    env.logger.info('Cloud run: what was tried out is no test run', { event: 'handoff.try_refused', run_id: runId, org_id: orgId, round, code: err.code })
    return 0
  }
}

/** Writes how it was tried out into the first lines of the run's pull request, once for each try. Answers whether it did. */
export async function tellPullRequest(env: HandoffEnv, orgId: string, runId: string, round: number): Promise<boolean> {
  const { pullRequests } = env
  const run = await env.db.withOrg(orgId, (tx) => readRun(tx, runId), { name: 'handoff.tries.read' })
  // a later round tells its own
  const tried = run?.tries.at(-1)
  const step = run && tried?.round === round ? endedStep(run, round) : undefined
  const key = run && tried && step ? tellKey(run, tried, step) : null
  if (!pullRequests || !run || !tried || !step || key === null || key === tried.toldKey) return false
  const repository = await env.db.withOrg(orgId, (tx) => pullRequests.repository(tx, run.repositoryId), { name: 'handoff.tries.repository' })
  const address = pullRequestAddressOf(run.prUrl!)!
  const log = (why: string) => env.logger.info('Cloud run: its pull request does not say how it was tried out', { event: 'handoff.try_not_told', run_id: run.id, org_id: orgId, round, why })
  let told = false
  try {
    // the address is what the workspace said: it has to be one of this repository, and of the run's own branch
    const now = repository?.isAt(address.base) ? await pullRequests.read(orgId, repository, address.number) : null
    if (!now) log('not_found')
    else if (now.state !== 'open') log(now.state)
    else if (!run.branch || now.branch !== run.branch) log('another_branch')
    else {
      const lines = (names: number) => withTryOutLines(now.body, tryOutLines({ ...tried, why: tried.why ?? undefined }, isOutdated(step), names))
      const whole = lines(6)
      // where little text is taken, what the pull request says of itself goes before the names of the lines
      const body = whole.length > repository!.maxBodyChars ? lines(0) : whole
      if (body !== now.body) await pullRequests.write(orgId, repository!, address.number, body)
      told = true
    }
  } catch (err) {
    const failure = hostFailureOf(err)
    if (failure?.kind === 'rate_limited') throw new RetryJobAt(new Date(failure.retryAt), 'the Git host takes no calls now')
    if (!failure || (failure.kind === 'unavailable' && failure.retry)) throw err
    log(failure.kind)
  }
  // also when it cannot be written: the host would refuse it again
  await env.db.withOrg(orgId, (tx) => tx.named('handoff.tries.told')`update work_item_run_tries set told_key = ${key} where org_id = ${tx.orgId} and run_id = ${run.id} and round = ${round} and tried_at = ${new Date(tried.at)}`, { name: 'handoff.tries.told' })
  return told
}
