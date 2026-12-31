/**
 * PRQ-6, the runner's half: what platform-api says about whose name stands on commits here (`POST /internal/v1/runner/person-git`
 * and below, docs/security/person-git-tokens.md). The access of a person never comes here: an access for a push opens one repository
 * of the platform's own address for some minutes, and a pull request is opened by the platform. An access for fetching from there is
 * the same for everybody in the workspace, and is used until a minute before its end.
 *
 * An answer is used for 30 seconds: it says which name a commit gets. Whether something may be done in that name is asked at the
 * platform each time. What the organisation chose is the same for everybody, so an answer about one person that says another choice
 * ends the answers from before it about all the others.
 *
 * While the platform does not answer, the last answer holds. For somebody about whom it said nothing yet, what the organisation
 * chose holds, as it was last heard, also after a restart (`CHOICE_FILE`, which has nothing of a person): a commit in the wrong name stays wrong.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { PERSON_GIT_ROUTE, RunnerPersonGit, RunnerPersonPull, RunnerPersonPush, type RunnerPersonPullRequest } from '@nexgile/platform-client/internal'
import { atomicWriteJson } from '../atomic-json.ts'
import { logEvent, registerSecretValue } from '../log.ts'
import { PlatformApiError, type PlatformApi } from '../platform-api.ts'

export const ANSWER_MS = 30_000
/** After an answer that did not come, nobody waits for another one this long. */
export const AWAY_MS = 10_000

/** In the runner's config folder, where no command of a session reaches. */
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
  of(personId: string | null): Promise<RunnerPersonGit | null>
  /** The next `of` asks again. */
  forget(personId: string): void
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
  /** Where `CHOICE_FILE` is. */
  configDir: string
}

const choiceIn = ({ identity, required }: RunnerPersonGit): string => `${identity} ${required}`
/** What an answer says of everybody. */
const ofNobody = (answer: RunnerPersonGit): RunnerPersonGit => ({ ...answer, isHere: false, servers: answer.servers.map((server) => ({ ...server, person: null, needs: null })) })

export function createPersonGitConnection({ api, pullApi, token, now = Date.now, answerMs = ANSWER_MS, configDir }: PersonGitConnectionOptions): PersonGitConnection {
  const file = join(configDir, CHOICE_FILE)
  const known = new Map<string | null, { at: number; answer: RunnerPersonGit }>()
  const asking = new Map<string | null, Promise<RunnerPersonGit | null>>()
  const reading = new Map<string, Promise<RunnerPersonPush>>()
  let awayUntil = 0
  /** The last answer, whoever it was about, without the person. */
  let newest: { at: number; answer: RunnerPersonGit } | null = null
  let written = ''
  try {
    newest = { at: Number.NEGATIVE_INFINITY, answer: RunnerPersonGit.parse(JSON.parse(readFileSync(file, 'utf8'))) }
    written = JSON.stringify(newest.answer)
  } catch {
    // none yet
  }

  function heard(at: number, answer: RunnerPersonGit): void {
    newest = { at, answer: ofNobody(answer) }
    const text = JSON.stringify(newest.answer)
    if (text === written) return
    try {
      atomicWriteJson(file, newest.answer)
      written = text
    } catch (error) {
      logEvent('git.person_choice', { result: 'error', reason: error instanceof Error ? error.message.slice(0, 200) : String(error) }, 'warn')
    }
  }
  const isOld = (answer: RunnerPersonGit): boolean => newest !== null && choiceIn(answer) !== choiceIn(newest.answer)
  /** Without a new answer. */
  function best(personId: string | null): RunnerPersonGit | null {
    const have = known.get(personId)?.answer
    return have && !isOld(have) ? have : newest?.answer ?? null
  }

  const inWords = (error: unknown, away = PLATFORM_AWAY): PersonGitRefusal => {
    if (!(error instanceof PlatformApiError) || error.status === null || error.status >= 500) return new PersonGitRefusal(away)
    if (error.status === 429) return new PersonGitRefusal('This workspace did this too often in the last hour. Try again later.')
    return new PersonGitRefusal(error.said ?? 'Nothing is done in the name of this person here now.', error.code === 'account_needed')
  }

  async function ask(personId: string | null): Promise<RunnerPersonGit | null> {
    const at = now()
    try {
      const answer = await api.call({ method: 'POST', route: PERSON_GIT_ROUTE, token: token(), body: { userId: personId }, schema: RunnerPersonGit })
      // asked before a newer answer that says another choice
      if (newest && at < newest.at && isOld(answer)) return ask(personId)
      known.set(personId, { at, answer })
      heard(at, answer)
      return answer
    } catch (error) {
      // a person whom the platform does not take as one (an id of an old session) has nothing here
      if (error instanceof PlatformApiError && error.status === 400 && personId !== null) return ask(null)
      awayUntil = now() + AWAY_MS
      return best(personId)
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
      if (have && now() - have.at < answerMs && !isOld(have.answer)) return Promise.resolve(have.answer)
      if (now() < awayUntil) return Promise.resolve(best(personId))
      let running = asking.get(personId)
      if (!running) {
        running = ask(personId).finally(() => asking.delete(personId))
        asking.set(personId, running)
      }
      return running
    },
    forget(personId) {
      const have = known.get(personId)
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
        throw inWords(error, PULL_UNKNOWN)
      }
    },
  }
}
