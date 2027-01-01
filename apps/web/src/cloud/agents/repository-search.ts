/**
 * The repositories of an organisation to choose one from, whichever account has them (docs/cloud/home.md, "Where is the
 * code?"): each once, the ones the person worked in last first, then the ones with the newest commits. The server searches,
 * 300 ms after the last key; an answer for an older search is dropped.
 */
import type { Repository, SpecsRepositoryProvider, Workspace } from '@nexgile/platform-client'
import { shownLocale } from '@nexgile/shared/i18n/shown-locale'
import { repositoryChoices } from '../../shell/repository-choices'
import { agentsProblem, type AgentsProblem } from './agents-errors'
import { offered, SEARCH_DEBOUNCE_MS } from './new-workspace'
import { isLeaving, type AgentsClient } from './workspaces-store'

export const PAGE_SIZE = 100

/** The repository of a chat, as the page keeps it. */
export interface ChatRepository extends Pick<Repository, 'id' | 'fullName'> {
  /** Uploaded code has the provider `import`. */
  provider: SpecsRepositoryProvider
}

export interface RepositoryChoice extends ChatRepository {
  /** `owner/name`, with its host where two hosts have one of this name. */
  name: string
  /** When the person last worked in it, in a workspace of theirs that has it alone. */
  usedAt: string | null
  /** Its host refuses the sign-in of the connection, or that has ended: nothing can be copied from it now. */
  isSignInOver: boolean
}

export interface RepositorySearchState {
  status: 'loading' | 'ready' | 'error'
  query: string
  /** The answer to `answered`, in the server's order. */
  items: readonly Repository[]
  answered: string
  problem: AgentsProblem | null
  /** How many there are without a search; null while nobody knows (there are more than one page). */
  total: number | null
}

/**
 * The person's own workspace with exactly this repository, to go on in: the one they used last. One that failed is not
 * taken, and neither is one that somebody else owns, shares or that an agent works in.
 */
export function workspaceWith(items: readonly Workspace[], userId: string, repositoryId: string): Workspace | null {
  const mine = items.filter(ws => ws.kind === 'interactive' && !ws.cowork && ws.myAccess === 'owner' && ws.owner.userId === userId && !ws.owner.left
    && !isLeaving(ws) && ws.state !== 'failed' && ws.repositories.length === 1 && ws.repositories[0]!.id === repositoryId && !ws.repositories[0]!.removed)
  return mine.sort((a, b) => time(b.lastActiveAt ?? b.createdAt) - time(a.lastActiveAt ?? a.createdAt))[0] ?? null
}

const time = (at: string | null): number => (at === null ? 0 : Date.parse(at))

/** The answer as a list to choose from. */
export function choicesOf(items: readonly Repository[], workspaces: readonly Workspace[], userId: string): RepositoryChoice[] {
  return repositoryChoices(offered(items), new Set())
    .map(repo => ({ repo, usedAt: workspaceWith(workspaces, userId, repo.id)?.lastActiveAt ?? null }))
    .sort((a, b) => time(b.usedAt) - time(a.usedAt) || time(b.repo.pushedAt) - time(a.repo.pushedAt) || a.repo.fullName.localeCompare(b.repo.fullName, shownLocale()))
    .map(({ repo, usedAt }) => ({ id: repo.id, fullName: repo.fullName, provider: repo.provider, name: repo.name, usedAt, isSignInOver: repo.credentialState !== 'valid' }))
}

export class RepositorySearch {
  private state: RepositorySearchState = { status: 'loading', query: '', items: [], answered: '', problem: null, total: null }
  private readonly listeners = new Set<() => void>()
  private running: AbortController | null = null
  private timer: ReturnType<typeof setTimeout> | null = null

  constructor(private readonly client: AgentsClient, private readonly orgId: string, private readonly waitMs = SEARCH_DEBOUNCE_MS) {}

  readonly getSnapshot = (): RepositorySearchState => this.state

  /** The first reader reads the list. */
  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    if (this.listeners.size === 1 && this.state.status === 'loading' && !this.running) void this.read()
    return () => {
      this.listeners.delete(listener)
      if (this.listeners.size > 0) return
      this.stop()
    }
  }

  search(query: string): void {
    if (query === this.state.query) return
    this.set({ query })
    if (this.timer) clearTimeout(this.timer)
    this.timer = setTimeout(() => {
      this.timer = null
      void this.read()
    }, this.waitMs)
  }

  async read(): Promise<void> {
    this.running?.abort()
    const controller = this.running = new AbortController()
    const query = this.state.query.trim().slice(0, 100)
    this.set({ problem: null, ...(this.state.status === 'error' ? { status: 'loading' as const } : {}) })
    try {
      const answer = await this.client.call('repositories.list', { params: { orgId: this.orgId }, query: { limit: PAGE_SIZE, ...(query ? { query } : {}) } }, { signal: controller.signal })
      if (this.running !== controller) return
      this.running = null
      const total = query === '' ? (answer.nextCursor === null ? offered(answer.items).length : null) : this.state.total
      this.set({ status: 'ready', items: answer.items, answered: query, total })
    } catch (error) {
      if (this.running !== controller) return
      this.running = null
      this.set({ status: 'error', problem: agentsProblem(error) })
    }
  }

  private stop(): void {
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    this.running?.abort()
    this.running = null
  }

  private set(change: Partial<RepositorySearchState>): void {
    this.state = { ...this.state, ...change }
    for (const listener of [...this.listeners]) listener()
  }
}
