/**
 * What the platform writes into the pull request of a run, and it is the only one that does: how the change was tried out, in its first
 * lines (CWK-4), and what the checks of a second agent left for the person, at its end, or before everything else that nobody checked it (CWK-3).
 * Each part stands between markers, so that a later report replaces it and what others wrote stays.
 *
 * Both parts are written at once. Two jobs of one run may still do so at the same moment (what was tried out and what was left come in two
 * reports): each looks again after it has written, and writes once more when there is more to say by then. So the last one to write knows all.
 *
 * Only a pull request of the run's own repository and branch is written to, and only while it is open. `told_key` of the round's try and of
 * its step `check`: which of each, for which pull request, was told.
 */
import { tryOutLines, withTryOutLines } from '@nexgile/shared/threads/try-out'
import { withRunLeft } from '@nexgile/shared/threads/run-left'
import { CLOUD_RUN_LEFT_LIMITS, type CloudRunLeft } from '@nexgile/platform-client'
import { RetryJobAt } from '../jobs/registry.ts'
import { hostFailureOf } from '../specs/repo-sync/host-errors.ts'
import { pullRequestAddressOf } from '../specs/repo-sync/host-pages.ts'
import type { HandoffEnv } from './service.ts'
import { leftOfRound, readRun, stepsOfRound, type RunRow, type StepRow, type TryRow } from './store.ts'

/** The round's step "Tries it out", once nothing more comes of it: a try that went back to the building agent has it waiting. */
export const endedTry = (run: Pick<RunRow, 'steps'>, round: number): StepRow | undefined =>
  run.steps.find((s) => s.round === round && s.step === 'try' && (s.state === 'done' || s.state === 'failed' || s.state === 'not_possible') && s.reason !== 'not_set_up')

export interface ToTell {
  number: number
  /** The page of the repository in the pull request's address, as the workspace said it. */
  page: string
  tried: { round: number; at: string; row: TryRow; outdated: boolean; key: string } | null
  left: { round: number; is: CloudRunLeft; key: string } | null
  /** Something of it was not told yet. */
  due: boolean
}

/** What the run's pull request has to say, as far as it is known; null while there is none, or nothing to say. */
export function toTell(run: Pick<RunRow, 'prUrl' | 'round' | 'steps' | 'tries'>): ToTell | null {
  const address = run.prUrl ? pullRequestAddressOf(run.prUrl) : null
  if (!address) return null
  const { number, base: page } = address
  // a later round takes the place of an earlier one once it has something to say
  const row = run.tries.at(-1)
  const step = row && endedTry(run, row.round)
  const outdated = step?.reason === 'try_outdated'
  const tried = row && step ? { round: row.round, at: row.at, row, outdated, key: `${number}:${Date.parse(row.at)}${outdated ? ':outdated' : ''}`.slice(0, 100) } : null
  const is = leftOfRound(run)
  const left = is ? { round: run.round, is, key: `${number}:${Date.parse(is.at)}` } : null
  if (!tried && !left) return null
  const toldLeft = stepsOfRound(run).find((s) => s.step === 'check')?.toldKey ?? null
  return { number, page, tried, left, due: (!!tried && tried.key !== tried.row.toldKey) || (!!left && left.key !== toldLeft) }
}

const keysOf = (told: ToTell): string => `${told.tried?.key ?? ''}|${told.left?.key ?? ''}`

/** `body` with both parts. Where little text is taken, what the pull request says of itself goes before the names of the lines, and these before what was found. */
export function withBothParts(body: string, told: Pick<ToTell, 'tried' | 'left'>, maxChars: number): string {
  const { tried, left } = told
  const parts = (names: number, findings: number): string => {
    const first = tried ? withTryOutLines(body, tryOutLines({ ...tried.row, why: tried.row.why ?? undefined }, tried.outdated, names)) : body
    return left ? withRunLeft(first, left.is, findings) : first
  }
  const all = CLOUD_RUN_LEFT_LIMITS.lines
  for (const [names, findings] of [[6, all], [0, all], [0, 5], [0, 2]] as const) {
    const text = parts(names, findings)
    if (text.length <= maxChars) return text
  }
  return parts(0, 0)
}

/** How often one job looks again. Each time is a report that came while it wrote. */
const TURNS = 5

/**
 * Writes what is not told yet into the run's pull request. `again`: an earlier attempt of the job may have written without having looked after
 * it, so the text is compared whatever was noted. Answers whether the pull request says it.
 */
export async function tellPullRequest(env: HandoffEnv, orgId: string, runId: string, again = false): Promise<boolean> {
  const { pullRequests } = env
  if (!pullRequests) return false
  let told = false
  let wrote: ToTell | null = null
  for (let turn = 0; turn < TURNS; turn++) {
    const run = await env.db.withOrg(orgId, (tx) => readRun(tx, runId), { name: 'handoff.pull_request.read' })
    const now = run && toTell(run)
    if (!run || !now || (wrote ? keysOf(now) === keysOf(wrote) : !now.due && !again)) break
    told = await write(env, orgId, run, now)
    wrote = now
    // also when it cannot be written: the host would refuse it again
    await env.db.withOrg(
      orgId,
      async (tx) => {
        const { tried, left } = now
        if (tried) await tx.named('handoff.tries.told')`update work_item_run_tries set told_key = ${tried.key} where org_id = ${orgId} and run_id = ${run.id} and round = ${tried.round} and tried_at = ${new Date(tried.at)}`
        if (left) await tx.named('handoff.steps.told')`update work_item_run_steps set told_key = ${left.key} where org_id = ${orgId} and run_id = ${run.id} and round = ${left.round} and step = 'check'`
      },
      { name: 'handoff.pull_request.told' },
    )
    if (!told) break
  }
  return told
}

/** Reads the pull request and writes what it has to say. False when it is none that this run may write to, or its host refuses. */
async function write(env: HandoffEnv, orgId: string, run: RunRow, tell: ToTell): Promise<boolean> {
  const pullRequests = env.pullRequests!
  const repository = await env.db.withOrg(orgId, (tx) => pullRequests.repository(tx, run.repositoryId), { name: 'handoff.pull_request.repository' })
  const log = (why: string) => env.logger.info('Cloud run: its pull request does not say what came of it', { event: 'handoff.try_not_told', run_id: run.id, org_id: orgId, round: run.round, why })
  try {
    // the address is what the workspace said: it has to be one of this repository, and of the run's own branch
    const now = repository?.isAt(tell.page) ? await pullRequests.read(orgId, repository, tell.number) : null
    if (!now) log('not_found')
    else if (now.state !== 'open') log(now.state)
    else if (!run.branch || now.branch !== run.branch) log('another_branch')
    else {
      const body = withBothParts(now.body, tell, repository!.maxBodyChars)
      if (body !== now.body) await pullRequests.write(orgId, repository!, tell.number, body)
      return true
    }
  } catch (err) {
    const failure = hostFailureOf(err)
    if (failure?.kind === 'rate_limited') throw new RetryJobAt(new Date(failure.retryAt), 'the Git host takes no calls now')
    if (!failure || (failure.kind === 'unavailable' && failure.retry)) throw err
    log(failure.kind)
  }
  return false
}
