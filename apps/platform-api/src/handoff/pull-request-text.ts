/**
 * What the platform writes into the pull request of a run, and it is the only one that does: how the change was tried out, in its first
 * lines (CWK-4), with a table of the "Done when" lines, a picture and a link to the video (CWK-5), and what the checks of a second agent left
 * for the person, and that no test ran, at its end, or before everything else that nobody checked it (CWK-3).
 * Each part stands between markers, so that a later report replaces it and what others wrote stays.
 *
 * Both parts are written at once. Two jobs of one run may still do so at the same moment (what was tried out and what was left come in two
 * reports): each looks again after it has written, and writes once more when there is more to say by then. So the last one to write knows all.
 *
 * A pull request is read by people who are not of the organisation. So the link names nothing but the run and asks for a sign-in; and in the pull request
 * of a public repository the lines have their numbers instead of their words, and there is no picture.
 *
 * Only a pull request of the run's own repository and branch is written to, and only while it is open. `told_key` of the round's try and of
 * its step `check`: which of each, for which pull request, was told.
 */
import { tryOutLines, withTryOutLines, type TryTold } from '@nexgile/shared/threads/try-out'
import { withRunLeft } from '@nexgile/shared/threads/run-left'
import { CLOUD_RUN_LEFT_LIMITS, type CloudRunLeft } from '@nexgile/platform-client'
import { RetryJobAt } from '../jobs/registry.ts'
import { hostFailureOf } from '../specs/repo-sync/host-errors.ts'
import { pullRequestAddressOf } from '../specs/repo-sync/host-pages.ts'
import { testsOfTried } from './asked.ts'
import type { HandoffEnv } from './service.ts'
import { leftOfRound, NO_TEST_RAN, readRun, stepsOfRound, type RunRow, type StepRow, type TryRow } from './store.ts'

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
  const tried = row && step ? { round: row.round, at: row.at, row, outdated, key: `${number}:${Date.parse(row.at)}${outdated ? ':outdated' : ''}${row.film?.arrivedAt ? ':film' : ''}`.slice(0, 100) } : null
  const is = leftOfRound(run)
  // that no test ran can be known later than what the checks left
  const left = is ? { round: run.round, is, key: `${number}:${Date.parse(is.at)}${is.lines.some((line) => line.text === NO_TEST_RAN) ? ':no-test' : ''}` } : null
  if (!tried && !left) return null
  const toldLeft = stepsOfRound(run).find((s) => s.step === 'check')?.toldKey ?? null
  return { number, page, tried, left, due: (!!tried && tried.key !== tried.row.toldKey) || (!!left && left.key !== toldLeft) }
}

const keysOf = (told: ToTell): string => `${told.tried?.key ?? ''}|${told.left?.key ?? ''}`

/** What a pull request says of a try beyond its counts, whatever room there is. */
export type TryDetails = Omit<TryTold, 'textChars' | 'isLinked'>

const ALL_FINDINGS = CLOUD_RUN_LEFT_LIMITS.lines
interface Room extends Pick<TryTold, 'textChars' | 'isLinked'> {
  /** How many of the lines that do not hold are named with what was seen. */
  names: number
  findings: number
  hasPicture: boolean
  hasLink: boolean
}
/** From everything to the least. What stays longest are the counts and the link to the rest. */
const ROOM: readonly Room[] = [
  { names: 6, textChars: 200, isLinked: true, hasPicture: true, findings: ALL_FINDINGS, hasLink: true },
  { names: 0, textChars: 80, isLinked: true, hasPicture: true, findings: ALL_FINDINGS, hasLink: true },
  { names: 0, textChars: 40, isLinked: false, hasPicture: false, findings: ALL_FINDINGS, hasLink: true },
  { names: 0, textChars: 40, isLinked: false, hasPicture: false, findings: 5, hasLink: true },
  { names: 0, textChars: 0, isLinked: false, hasPicture: false, findings: 5, hasLink: true },
  { names: 0, textChars: 0, isLinked: false, hasPicture: false, findings: 2, hasLink: true },
  { names: 0, textChars: null, isLinked: false, hasPicture: false, findings: 2, hasLink: true },
  { names: 0, textChars: null, isLinked: false, hasPicture: false, findings: 0, hasLink: true },
]
const LEAST: Room = { names: 0, textChars: null, isLinked: false, hasPicture: false, findings: 0, hasLink: false }

/** `body` with both parts. Where little text is taken, what the pull request says of itself goes before the names of the lines, and these before what was found. */
export function withBothParts(body: string, told: Pick<ToTell, 'tried' | 'left'>, maxChars: number, details?: TryDetails): string {
  const { tried, left } = told
  const parts = ({ names, textChars, isLinked, hasPicture, findings, hasLink }: Room): string => {
    const more = details && { ...details, textChars, isLinked, link: hasLink ? details.link : null, picture: hasPicture ? details.picture : null }
    const first = tried ? withTryOutLines(body, tryOutLines({ ...tried.row, why: tried.row.why ?? undefined }, tried.outdated, names, more)) : body
    return left ? withRunLeft(first, left.is, findings) : first
  }
  for (const room of ROOM) {
    const text = parts(room)
    if (text.length <= maxChars) return text
  }
  return parts(LEAST)
}

/** The test cases of the lines, the film and the link, for the pull request of `run`. */
async function detailsOf(env: HandoffEnv, orgId: string, run: RunRow, row: TryRow): Promise<TryDetails> {
  const base = env.publicUrl.replace(/\/+$/, '')
  const isPublic = run.isRepositoryPublic
  const hasTests = env.flagEnabled('specs.tests', { orgId, userId: run.requestedBy ?? undefined })
  return {
    link: `${base}/run/${run.id}?round=${row.round}`,
    hasVideo: row.film?.hasVideo === true && row.lines.some((line) => line.second !== undefined),
    picture: !isPublic && run.videos.pictureInPullRequest && row.film && row.film.pictures.length > 0 ? `${base}/api/v1/orgs/${orgId}/run-pictures/${row.film.pictureToken}.jpg` : null,
    tests: hasTests ? await env.db.withOrg(orgId, (tx) => testsOfTried(tx, run, row.lines), { name: 'handoff.pull_request.tests' }) : null,
    isPublic,
  }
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
      const body = withBothParts(now.body, tell, repository!.maxBodyChars, tell.tried ? await detailsOf(env, orgId, run, tell.tried.row) : undefined)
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
