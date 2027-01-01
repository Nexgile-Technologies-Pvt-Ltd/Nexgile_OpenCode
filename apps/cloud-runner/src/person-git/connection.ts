/**
 * PRQ-6, the runner's half: what platform-api says about whose name stands on commits here (`POST /internal/v1/runner/person-git`
 * and below, docs/security/person-git-tokens.md). The access of a person never comes here: an access for a push opens one repository
 * of the platform's own address for some minutes, and a pull request is opened by the platform. An access for fetching from there is
 * the same for everybody in the workspace, and is used until a minute before its end.
 *
 * An answer is used for 30 seconds: it says which name a commit gets, and a commit in the wrong name stays wrong, so while the
 * platform does not answer the last one holds (answers.ts). Whether something may be done in that name is asked at the platform each time.
 */
import { join } from 'node:path'
import { PERSON_GIT_ROUTE, RunnerPersonGit, RunnerPersonPull, RunnerPersonPush, type RunnerPersonPullRequest } from '@nexgile/platform-client/internal'
import { registerSecretValue } from '../log.ts'
import { PlatformApiError, type PlatformApi } from '../platform-api.ts'
import { ANSWER_MS, createAnswers } from './answers.ts'

export const CHOICE_FILE = 'person-git-choice.json'

/** An access for fetching is not used in its last minute. */
const MARGIN_MS = 60_000

export const PLATFORM_AWAY = 'Nexgile does not answer just now, so nothing was done in the name of a person. Try again in a minute.'
/** The platform, or the Git server behind it, may have opened it before the answer was lost. */
export const PULL_UNKNOWN = 'The answer was lost, so the pull request may be open already. Look for one of this branch first, and open it again only if there is none.'

/** A no in words for whoever reads the output of the command; `isAccount`: the person links their account to change it. */
export class PersonGitRefusal extends Error {
  override readonly name = 'PersonGitRefusal'
  constructor(message: string, readonly isAccount = false) {
    super(message)
  }
}

export interface PersonGitConnection {
  /** Null: nothing is known, as the platform never answered. `personId` null asks what the organisation chose. */
  of(personId: string | null, keptMs?: number): Promise<RunnerPersonGit | null>
  /** The next `of` asks again. */
  forget(personId: string): void
  /** Each of these throws a `PersonGitRefusal`. */
  read(repositoryId: string): Promise<RunnerPersonPush>
  push(personId: string, repositoryId: string): Promise<RunnerPersonPush>
  /** CTL-5: for a push in our bot's name; the Git server is asked first whether these people may push there. None: nobody known asked. */
  bot(people: readonly string[], repositoryId: string): Promise<RunnerPersonPush>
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
  /** Where `CHOICE_FILE` is. */
  configDir: string
}

export function createPersonGitConnection({ api, pullApi, token, now = Date.now, answerMs = ANSWER_MS, configDir }: PersonGitConnectionOptions): PersonGitConnection {
  const reading = new Map<string, Promise<RunnerPersonPush>>()
  const answers = createAnswers<RunnerPersonGit>({
    ask: (userId) => api.call({ method: 'POST', route: PERSON_GIT_ROUTE, token: token(), body: { userId }, schema: RunnerPersonGit }),
    schema: RunnerPersonGit,
    file: join(configDir, CHOICE_FILE),
    choiceIn: ({ identity, required, servers }) => `${identity} ${required} ${servers.some((server) => server.checksPushes)}`,
    ofNobody: (answer) => ({ ...answer, isHere: false, servers: answer.servers.map((server) => ({ ...server, person: null, needs: null })) }),
    event: 'git.person_choice',
    now,
    answerMs,
  })

  const inWords = (error: unknown, away = PLATFORM_AWAY): PersonGitRefusal => {
    if (!(error instanceof PlatformApiError) || error.status === null || error.status >= 500) return new PersonGitRefusal(away)
    if (error.status === 429) return new PersonGitRefusal('This workspace did this too often in the last hour. Try again later.')
    return new PersonGitRefusal(error.said ?? 'Nothing is done in the name of this person here now.', error.code === 'account_needed')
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
    ...answers,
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
    bot: (people, repositoryId) => access('bot', { for: people, repositoryId }),
    async pull(pull) {
      try {
        return await pullApi.call({ method: 'POST', route: `${PERSON_GIT_ROUTE}/pull`, token: token(), body: pull, schema: RunnerPersonPull })
      } catch (error) {
        throw inWords(error, PULL_UNKNOWN)
      }
    },
  }
}
