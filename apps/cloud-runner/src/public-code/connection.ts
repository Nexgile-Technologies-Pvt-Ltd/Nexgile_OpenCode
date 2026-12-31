/** SCN-7, the runner's half of `POST /internal/v1/runner/public-code` and below: whether new code is looked at here, and what came of it. */
import {
  PUBLIC_CODE_ROUTE, RunnerPublicCode, RunnerPublicCodeCheck, type RunnerPublicCodeCheckRequest, type RunnerPublicCodeLinesRequest,
} from '@nexgile/platform-client/internal'
import { logEvent } from '../log.ts'
import type { PlatformApi } from '../platform-api.ts'

/** How long an answer about the organisation's choice is used. */
const CHOICE_MS = 20_000

export interface PublicCodeConnection {
  /** What the organisation chose, as it was last heard; null: the platform never said it. */
  choice(repositoryId: string): Promise<RunnerPublicCode | null>
  /** Null: the platform gave no answer. */
  check(request: RunnerPublicCodeCheckRequest): Promise<RunnerPublicCodeCheck | null>
  lines(request: RunnerPublicCodeLinesRequest): Promise<void>
}

export function createPublicCodeConnection({ api, checkApi, token, now = Date.now }: {
  /** With a short timeout: a command waits for it. */
  api: PlatformApi
  /** With the time that an outside service may take. */
  checkApi: PlatformApi
  token: () => string
  now?: () => number
}): PublicCodeConnection {
  const known = new Map<string, { at: number; answer: RunnerPublicCode }>()
  const failed = (what: string, error: unknown): void => logEvent('public_code.check', { result: 'no_answer', what, reason: error instanceof Error ? error.message.slice(0, 200) : String(error) }, 'warn')
  return {
    async choice(repositoryId) {
      const have = known.get(repositoryId)
      if (have && now() - have.at < CHOICE_MS) return have.answer
      try {
        const answer = await api.call({ method: 'POST', route: PUBLIC_CODE_ROUTE, token: token(), body: { repositoryId }, schema: RunnerPublicCode })
        known.set(repositoryId, { at: now(), answer })
        return answer
      } catch (error) {
        failed('choice', error)
        return have?.answer ?? null
      }
    },
    async check(request) {
      try {
        return await checkApi.call({ method: 'POST', route: `${PUBLIC_CODE_ROUTE}/check`, token: token(), body: request, schema: RunnerPublicCodeCheck })
      } catch (error) {
        failed('check', error)
        return null
      }
    },
    async lines(request) {
      try {
        await api.call({ method: 'POST', route: `${PUBLIC_CODE_ROUTE}/lines`, token: token(), body: request, schema: RunnerPublicCode })
      } catch (error) {
        failed('lines', error)
      }
    },
  }
}
