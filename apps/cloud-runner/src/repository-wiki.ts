/**
 * The runner's part of the wikis of repositories (WIS-3, docs/cloud/repository-wiki.md; the words are in `@nexgile/shared/repository-wiki`,
 * the chat's side in server-core `sessions/session-manager/repository-wiki.ts`): it asks platform-api
 * (`POST /internal/v1/runner/repository-wiki`) with the runner's session token what the wikis of the workspace's repositories say.
 *
 * - **The start of a chat** is asked for once a minute for each person at most: the chats that begin together share the answer.
 * - **The tool** `read_repository_wiki` is offered while one of the repositories has a wiki with pages, as far as the last answer knew.
 * - **The platform does not answer:** three seconds at most, without a second try; then the turn begins without it, and for 30 seconds nobody waits again.
 * - **Off:** the operator's switch `cloud.repository_wiki` (the heartbeat names it). A platform that does not know the route has no wikis.
 *
 * No word of a page goes into a log line.
 */
import { REPOSITORY_WIKI_ROUTE, RunnerWiki, type RunnerWikiRequest } from '@nexgile/platform-client/internal'
import type { RepositoryWikiHost } from '@nexgile/server-core/sessions'
import { setRepositoryWikiHost } from '@nexgile/shared/repository-wiki/offered'
import { isFeatureDisabled, onDisabledFeaturesChanged } from './disabled-features.ts'
import { PlatformApiError, type PlatformApi } from './platform-api.ts'

/** OPS-16's switch. */
export const REPOSITORY_WIKI_FEATURE = 'cloud.repository_wiki'
/** So long an answer for the start of a chat is used again. */
export const WIKI_FIRST_MS = 60_000
/** After an answer that did not come, no turn waits for another one this long. */
export const WIKI_UNREACHABLE_MS = 30_000

const NOTHING: RunnerWiki = { wikis: [], pages: [], hits: null }

export interface RepositoryWikiOptions {
  /** Its own one, with a short timeout (`createPlatformApi`): a turn waits for it. */
  api: PlatformApi
  /** The runner's session token now. */
  token: () => string
  now?: () => number
}

export interface RunnerRepositoryWiki extends RepositoryWikiHost {
  stop(): void
}

export function createRepositoryWiki({ api, token, now = Date.now }: RepositoryWikiOptions): RunnerRepositoryWiki {
  const firsts = new Map<string, { at: number; answer: Promise<RunnerWiki | 'unreachable'> }>()
  /** Whether the last answer for somebody had a wiki: people can open different repositories. */
  const hasWiki = new Map<string, boolean>()
  let silentUntil = 0

  const isOff = () => isFeatureDisabled(REPOSITORY_WIKI_FEATURE)
  const isOffered = () => !isOff() && [...hasWiki.values()].some(Boolean)
  const offer = () => setRepositoryWikiHost(isOffered)
  const know = (person: string, isThere: boolean): void => {
    const before = isOffered()
    hasWiki.set(person, isThere)
    if (before !== isOffered()) offer()
  }
  offer()
  const stopListening = onDisabledFeaturesChanged(() => {
    firsts.clear()
    offer()
  })

  async function ask(body: RunnerWikiRequest): Promise<RunnerWiki | 'unreachable'> {
    try {
      return await api.call({ method: 'POST', route: REPOSITORY_WIKI_ROUTE, token: token(), body, schema: RunnerWiki })
    } catch (error) {
      // createPlatformApi logged the attempt. A platform without the route, or one that says no to this question, is there.
      if (error instanceof PlatformApiError && (error.status === 404 || error.status === 400)) return NOTHING
      return 'unreachable'
    }
  }

  return {
    async read(question) {
      if (isOff()) return 'off'
      return ask(question)
    },
    async first(personId) {
      if (isOff()) return 'off'
      const key = personId ?? ''
      const have = firsts.get(key)
      if (have && now() - have.at < WIKI_FIRST_MS) return have.answer
      if (now() < silentUntil) return 'unreachable'
      const answer = ask({ personId })
      firsts.set(key, { at: now(), answer })
      const said = await answer
      if (said === 'unreachable') {
        silentUntil = now() + WIKI_UNREACHABLE_MS
        firsts.delete(key)
      } else if (!isOff()) know(key, said.wikis.length > 0)
      return isOff() ? 'off' : said
    },
    stop() {
      stopListening()
      setRepositoryWikiHost(null)
    },
  }
}
