/**
 * WIS-3: the wiki of the workspace's repositories in its chats (docs/cloud/repository-wiki.md).
 *
 * A chat is told the first page once, with its first message (`takeRepositoryWikiNote`), and reads the others with the tool
 * `read_repository_wiki` (`answerRepositoryWiki`). A wiki that was written while the chat goes on is told with the next message, and
 * after a compaction, which may have dropped it, the page is told again. The session's file keeps that it was told, so a workspace that
 * slept does not say it with each message. The host (`SessionManager.setRepositoryWikiHost`; the cloud
 * runner) asks the platform, for the person the turn works for (`turn-persons.ts`).
 *
 * Nothing here fails a turn: without an answer the chat works as it did before.
 */
import { isSpecsAgentSession } from '@nexgile/shared/agent'
import { wikiHitsText, wikiListText, wikiPageText, wikiStartNote, WIKI_PAGE_RULES, type AgentWikiHit, type AgentWikiList, type AgentWikiPage } from '@nexgile/shared/repository-wiki'
import type { ManagedSession } from './managed-session'
import { sessionLog } from './runtime'
import { turnPersonOf } from './turn-persons'

export interface RepositoryWikiQuestion {
  /** For whom the chat works; null: several people, or nobody known. */
  personId: string | null
  repository?: string
  page?: string
  query?: string
}

export interface RepositoryWikiAnswer {
  wikis: readonly AgentWikiList[]
  pages: readonly AgentWikiPage[]
  hits: readonly AgentWikiHit[] | null
}

export interface RepositoryWikiHost {
  /** What the wikis say. `off`: switched off here; `unreachable`: the platform does not answer. It answers in a few seconds whatever happens, and never throws. */
  read(question: RepositoryWikiQuestion): Promise<RepositoryWikiAnswer | 'off' | 'unreachable'>
  /** The same for the start of a chat, from memory when it was asked a moment ago. */
  first(personId: string | null): Promise<RepositoryWikiAnswer | 'off' | 'unreachable'>
}

const personOf = (managed: ManagedSession): string | null => {
  const person = turnPersonOf(managed)
  return person.kind === 'person' ? person.id : null
}

/** Asks before the agent of a turn is made ready, so that its tools have `read_repository_wiki` from the first turn on. Never throws. */
export async function lookForRepositoryWiki(host: RepositoryWikiHost | null, managed: ManagedSession): Promise<void> {
  if (!host || (managed.isWikiTold && managed.sdkSessionId) || isSpecsAgentSession(managed.id)) return
  await host.first(personOf(managed)).catch(() => undefined)
}

/** What the wiki tells the chat with the turn that begins, or null when it was told already or there is none. The retry of a turn carries what its first attempt did. */
export async function takeRepositoryWikiNote(host: RepositoryWikiHost | null, managed: ManagedSession, authRetry?: boolean): Promise<string | null> {
  if (authRetry) return managed.turnWikiNote ?? null
  if (!managed.sdkSessionId) managed.isWikiTold = undefined
  managed.turnWikiNote = null
  if (!host || managed.isWikiTold || isSpecsAgentSession(managed.id)) return null
  try {
    const answer = await host.first(personOf(managed))
    const note = typeof answer === 'string' ? null : wikiStartNote(answer.wikis, answer.pages)
    if (note === null) return null
    managed.isWikiTold = true
    managed.turnWikiNote = note
    return note
  } catch (error) {
    sessionLog.warn(`[repository-wiki] session ${managed.id}: not told: ${error instanceof Error ? error.name : 'error'}`)
    return null
  }
}

const text = (value: unknown, max: number): string | undefined => (typeof value === 'string' && value.trim() !== '' ? value.trim().slice(0, max) : undefined)

const NONE = 'There is no wiki to read here. Look in the code.'

/** The answer of `read_repository_wiki`. What it cannot give it says in words. */
export async function answerRepositoryWiki(host: RepositoryWikiHost | null, managed: ManagedSession, args: Record<string, unknown>): Promise<string> {
  if (!host) return NONE
  const page = text(args.page, 120)?.toLowerCase().replace(/\.md$/, '')
  const query = text(args.query, 200)
  const repository = text(args.repository, 300)
  const answer = await host.read({ personId: personOf(managed), ...(repository ? { repository } : {}), ...(page ? { page } : {}), ...(query ? { query } : {}) })
  if (answer === 'off') return 'The wikis of repositories are switched off for now. Look in the code.'
  if (answer === 'unreachable') return 'The wiki does not answer just now. Look in the code, or try again in a minute.'
  if (answer.wikis.length === 0) return repository ? `There is no wiki of "${repository.replace(/\s+/g, ' ')}" to read here. Without repository you get the ones that there are.` : NONE
  const lists = answer.wikis.map((wiki) => wikiListText(wiki))
  const parts: string[] = []
  if (answer.pages.length > 0) parts.push(...answer.pages.map((one) => wikiPageText(one)), WIKI_PAGE_RULES)
  else if (page) parts.push(`There is no page "${page.replace(/\s+/g, ' ')}".`)
  if (answer.hits && query) parts.push(wikiHitsText(answer.hits, query))
  // the list helps whoever asked for nothing, for a page that is not there, or for words that no page has
  if ((!page && !query) || (page && answer.pages.length === 0) || (query && answer.hits?.length === 0)) parts.push(...lists)
  return parts.join('\n\n')
}
