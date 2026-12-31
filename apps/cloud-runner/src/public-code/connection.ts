/** SCN-7, the runner's half of `POST /internal/v1/runner/public-code` and below: whether new code is looked at here, and what came of it. */
import { readFileSync, renameSync, writeFileSync } from 'node:fs'
import {
  PUBLIC_CODE_ROUTE, RunnerPublicCode, RunnerPublicCodeCheck, type RunnerPublicCodeCheckRequest, type RunnerPublicCodeLinesRequest,
} from '@nexgile/platform-client/internal'
import { logEvent } from '../log.ts'
import type { PlatformApi } from '../platform-api.ts'

/** How long an answer about the organisation's choice is used. */
const CHOICE_MS = 20_000

export interface PublicCodeConnection {
  /** What the organisation chose, as it was last heard, also by the runner that worked here before; null: the platform never said it. */
  choice(repositoryId: string): Promise<RunnerPublicCode | null>
  /** Null: the platform gave no answer. */
  check(request: RunnerPublicCodeCheckRequest): Promise<RunnerPublicCodeCheck | null>
  lines(request: RunnerPublicCodeLinesRequest): Promise<void>
}

/** What was heard before this runner started. A file that nobody can read is none. */
function keptIn(file: string | undefined): Map<string, RunnerPublicCode> {
  if (!file) return new Map()
  try {
    const kept: unknown = JSON.parse(readFileSync(file, 'utf8'))
    return new Map(Object.entries(kept as object).flatMap(([id, answer]) => {
      const choice = RunnerPublicCode.safeParse(answer)
      return choice.success ? [[id, choice.data] as const] : []
    }))
  } catch {
    return new Map()
  }
}

export function createPublicCodeConnection({ api, checkApi, token, file, now = Date.now }: {
  /** With a short timeout: a command waits for it. */
  api: PlatformApi
  /** With the time that an outside service may take. */
  checkApi: PlatformApi
  token: () => string
  /** Where the answers stay for the next runner of this workspace: an organisation that wants pull requests to wait wants it also while the platform is away. */
  file?: string
  now?: () => number
}): PublicCodeConnection {
  const known = new Map([...keptIn(file)].map(([id, answer]) => [id, { at: Number.NEGATIVE_INFINITY, answer }]))
  const keep = (): void => {
    if (!file) return
    try {
      writeFileSync(`${file}.next`, JSON.stringify(Object.fromEntries([...known].map(([id, { answer }]) => [id, answer]))), { mode: 0o600 })
      renameSync(`${file}.next`, file)
    } catch (error) {
      logEvent('public_code.check', { result: 'not_kept', reason: error instanceof Error ? error.message.slice(0, 200) : String(error) }, 'warn')
    }
  }
  const failed = (what: string, error: unknown): void => logEvent('public_code.check', { result: 'no_answer', what, reason: error instanceof Error ? error.message.slice(0, 200) : String(error) }, 'warn')
  return {
    async choice(repositoryId) {
      const have = known.get(repositoryId)
      if (have && now() - have.at < CHOICE_MS) return have.answer
      try {
        const answer = await api.call({ method: 'POST', route: PUBLIC_CODE_ROUTE, token: token(), body: { repositoryId }, schema: RunnerPublicCode })
        known.set(repositoryId, { at: now(), answer })
        if (JSON.stringify(answer) !== JSON.stringify(have?.answer)) keep()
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
