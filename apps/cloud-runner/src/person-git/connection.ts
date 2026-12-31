/**
 * PRQ-6, the runner's half: what platform-api says about whose name stands on commits here (`POST /internal/v1/runner/person-git`
 * and below, docs/security/person-git-tokens.md). The access of a person never comes here: an access for a push opens one repository
 * of the platform's own address for some minutes, and a pull request is opened by the platform. An access for fetching from there is
 * the same for everybody in the workspace, and is used until a minute before its end.
 *
 * An answer is used for 30 seconds: it says which name a commit gets. Whether something may be done in that name is asked at the
 * platform each time. While the platform does not answer, the last answer holds.
 */
import { PERSON_GIT_ROUTE, RunnerPersonGit, RunnerPersonPull, RunnerPersonPush, type RunnerPersonPullRequest } from '@nexgile/platform-client/internal'
import { registerSecretValue } from '../log.ts'
import { PlatformApiError, type PlatformApi } from '../platform-api.ts'

export const ANSWER_MS = 30_000
/** After an answer that did not come, nobody waits for another one this long. */
export const AWAY_MS = 10_000

/** An access for fetching is not used in its last minute. */
const MARGIN_MS = 60_000

export const PLATFORM_AWAY = 'Nexgile does not answer just now, so nothing was done in the name of a person. Try again in a minute.'

/** A no in words for whoever reads the output of the command; `isAccount`: the person links their account to change it. */
export class PersonGitRefusal extends Error {
  override readonly name = 'PersonGitRefusal'
  constructor(message: string, readonly isAccount = false) {
    super(message)
  }
}

export interface PersonGitConnection {
  /** Null: nothing is known, as the platform never answered. `personId` null asks what the organisation chose. */
  of(personId: string | null): Promise<RunnerPersonGit | null>
  /** The next `of` asks again. */
  forget(personId?: string): void
  /** Each of these throws a `PersonGitRefusal`. */
  read(repositoryId: string): Promise<RunnerPersonPush>
  push(personId: string, repositoryId: string): Promise<RunnerPersonPush>
  pull(pull: RunnerPersonPullRequest): Promise<RunnerPersonPull>
}

export interface PersonGitConnectionOptions {
  /** With a short timeout: a turn waits for it. */
  api: PlatformApi
  /** Without a second try, since it opens a pull request, and with the time that a Git server may take. */
  pullApi: PlatformApi
  token: () => string
  now?: () => number
  answerMs?: number
}

export function createPersonGitConnection({ api, pullApi, token, now = Date.now, answerMs = ANSWER_MS }: PersonGitConnectionOptions): PersonGitConnection {
  const known = new Map<string | null, { at: number; answer: RunnerPersonGit }>()
  const asking = new Map<string | null, Promise<RunnerPersonGit | null>>()
  const reading = new Map<string, Promise<RunnerPersonPush>>()
  let awayUntil = 0

  const inWords = (error: unknown): PersonGitRefusal => {
    if (!(error instanceof PlatformApiError) || error.status === null || error.status >= 500) return new PersonGitRefusal(PLATFORM_AWAY)
    if (error.status === 429) return new PersonGitRefusal('This workspace did this too often in the last hour. Try again later.')
    return new PersonGitRefusal(error.said ?? 'Nothing is done in the name of this person here now.', error.code === 'account_needed')
  }

  async function ask(personId: string | null): Promise<RunnerPersonGit | null> {
    try {
      const answer = await api.call({ method: 'POST', route: PERSON_GIT_ROUTE, token: token(), body: { userId: personId }, schema: RunnerPersonGit })
      known.set(personId, { at: now(), answer })
      return answer
    } catch (error) {
      // a person whom the platform does not take as one (an id of an old session) has nothing here
      if (error instanceof PlatformApiError && error.status === 400 && personId !== null) return ask(null)
      awayUntil = now() + AWAY_MS
      return known.get(personId)?.answer ?? null
    }
  }

  /** One access; `route` is `push` or `read`. */
  async function access(route: string, body: object): Promise<RunnerPersonPush> {
    try {
      const given = await api.call({ method: 'POST', route: `${PERSON_GIT_ROUTE}/${route}`, token: token(), body, schema: RunnerPersonPush })
      registerSecretValue(given.token)
      return given
    } catch (error) {
      throw inWords(error)
    }
  }

  return {
    of(personId) {
      const have = known.get(personId)
      if (have && now() - have.at < answerMs) return Promise.resolve(have.answer)
      if (now() < awayUntil) return Promise.resolve(have?.answer ?? null)
      let running = asking.get(personId)
      if (!running) {
        running = ask(personId).finally(() => asking.delete(personId))
        asking.set(personId, running)
      }
      return running
    },
    forget(personId) {
      if (personId === undefined) known.clear()
      const have = known.get(personId ?? null)
      if (have) have.at = Number.NEGATIVE_INFINITY
      awayUntil = 0
    },
    async read(repositoryId) {
      // a fetch asks for each of its requests, and one of submodules for many repositories at once
      const have = await reading.get(repositoryId)?.catch(() => null)
      if (have && Date.parse(have.expiresAt) - now() > MARGIN_MS) return have
      const asked = access('read', { repositoryId })
      reading.set(repositoryId, asked)
      asked.catch(() => reading.delete(repositoryId))
      return asked
    },
    push: (personId, repositoryId) => access('push', { userId: personId, repositoryId }),
    async pull(pull) {
      try {
        return await pullApi.call({ method: 'POST', route: `${PERSON_GIT_ROUTE}/pull`, token: token(), body: pull, schema: RunnerPersonPull })
      } catch (error) {
        throw inWords(error)
      }
    },
  }
}
