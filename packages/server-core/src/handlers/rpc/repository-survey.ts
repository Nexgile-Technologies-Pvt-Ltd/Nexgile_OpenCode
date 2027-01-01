/**
 * `security:surveyRepository` (SCN-2): what a repository holds, for the search for weaknesses. platform-api's `specs-agent` service asks, and nobody else.
 * The work goes on when the caller is gone; the same `jobId` finds it again, or its answer for `ANSWER_KEPT_MS`. One survey works at a time, because each
 * reads a whole checkout. `security:readCode` gives files of the commit that was surveyed, so that what an agent says of a line is held against the code.
 */
import { getWorkspaceByNameOrId } from '@nexgile/shared/config'
import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import { checkReadCodeRequest, checkSurveyRequest, type ReadCodeAnswer, type SurveyAnswer, type SurveyRequest } from '@nexgile/shared/security-scan/survey'
import type { RpcServer } from '@nexgile/server-core/transport'
import { codeOf, surveyOf, type AgentJobCheckoutDeps } from '../../services/code-index'
import type { HandlerDeps } from '../handler-deps'
import { agentJobCheckouts, jobsWithCheckout } from './agent-job-checkouts'

export const HANDLED_CHANNELS = [RPC_CHANNELS.security.SURVEY_REPOSITORY, RPC_CHANNELS.security.READ_CODE] as const

/** How long a caller waits before it is told that the work goes on. */
export const SURVEY_ANSWER_MS = 20_000
export const SURVEY_KEPT_MS = 10 * 60_000

export interface RepositorySurveyOptions {
  answerMs?: number
  keptMs?: number
  now?: () => number
  checkouts?: AgentJobCheckoutDeps
}

export function registerRepositorySurveyHandlers(server: RpcServer, deps: HandlerDeps, options: RepositorySurveyOptions = {}): void {
  const log = deps.platform.logger
  const now = options.now ?? Date.now
  const checkouts = options.checkouts ?? agentJobCheckouts(deps)
  const works = new Map<string, { answer: Promise<Exclude<SurveyAnswer, { state: 'working' }>>; until: number | null }>()
  let last: Promise<unknown> = Promise.resolve()

  function begin(request: SurveyRequest): Promise<Exclude<SurveyAnswer, { state: 'working' }>> {
    if (!checkouts) return Promise.resolve({ state: 'failed', error: 'ref_not_found' })
    const release = jobsWithCheckout.add(request.jobId)
    const began = now()
    const answer = last
      .then(() => surveyOf(checkouts, request, jobsWithCheckout))
      .catch((error: unknown) => {
        log.warn(`SECURITY_SURVEY: job ${request.jobId} failed: ${error instanceof Error ? error.name : 'error'}`)
        return { state: 'failed' as const, error: 'failed' as const }
      })
      .then((found) => {
        release()
        deps.codeReading?.release(`job:${request.jobId}`)
        const work = works.get(request.jobId)
        if (work) work.until = now() + (options.keptMs ?? SURVEY_KEPT_MS)
        log.info(`SECURITY_SURVEY: job ${request.jobId} ended after ${Math.round((now() - began) / 1_000)} s: ${found.state === 'done' ? `${found.survey.code.files} files of code, ${found.survey.files.length} with something in them` : found.error}`)
        return found
      })
    last = answer
    return answer
  }

  server.handle(RPC_CHANNELS.security.SURVEY_REPOSITORY, async (_ctx, workspaceId: unknown, raw: unknown): Promise<SurveyAnswer> => {
    if (typeof workspaceId !== 'string' || !getWorkspaceByNameOrId(workspaceId)) throw new Error('Workspace not found')
    const request = checkSurveyRequest(raw)
    for (const [id, work] of works) if (work.until !== null && work.until <= now()) works.delete(id)
    let work = works.get(request.jobId)
    if (!work) works.set(request.jobId, (work = { answer: begin(request), until: null }))
    let timer: ReturnType<typeof setTimeout> | undefined
    const goesOn = new Promise<SurveyAnswer>((resolve) => {
      timer = setTimeout(() => resolve({ state: 'working' }), options.answerMs ?? SURVEY_ANSWER_MS)
    })
    const answer = await Promise.race([work.answer, goesOn]).finally(() => clearTimeout(timer))
    // what went wrong is tried again when it is asked for again
    if (answer.state === 'failed') works.delete(request.jobId)
    return answer
  })

  let reads = 0
  server.handle(RPC_CHANNELS.security.READ_CODE, async (_ctx, workspaceId: unknown, raw: unknown): Promise<ReadCodeAnswer> => {
    if (typeof workspaceId !== 'string' || !getWorkspaceByNameOrId(workspaceId)) throw new Error('Workspace not found')
    const request = checkReadCodeRequest(raw)
    if (!checkouts) return { state: 'failed', error: 'ref_not_found' }
    const jobId = `read-${process.pid}-${++reads}`
    const release = jobsWithCheckout.add(jobId)
    return codeOf(checkouts, request, jobId).finally(release)
  })
}
