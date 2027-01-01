/**
 * The connection of a project to its folder in Git, as the page has it (STU-11): the answer of `GET …/git`, or the last one with the error.
 * What a person does here answers with the new state, and an older answer that arrives after it changes nothing.
 */
import type { StudioGit, StudioGitConnect, StudioGitConnection, StudioGitDecide, StudioGitMake } from '@nexgile/platform-client'
import type { StudioClient } from '../home-store'
import { makeOnce } from '../once'

export interface GitSnapshot {
  /** Null before the first answer. */
  git: StudioGit | null
  error: unknown
}

/** How long to wait before the next look: while something is on its way people watch, and otherwise a push can come at any time. */
export const lookAgainMs = (connection: StudioGitConnection | null): number | null => (connection === null ? null : connection.state === 'working' ? 1_500 : 15_000)

/** The newest version that the connection knows of: somebody may have pushed or saved it while the page was open. */
export const newestOf = (connection: StudioGitConnection | null): number =>
  connection === null ? 0 : Math.max(connection.version ?? 0, connection.commits[0]?.version ?? 0, connection.problem?.version ?? 0, connection.request?.version ?? 0)

export class GitStore {
  private snapshot: GitSnapshot = { git: null, error: null }
  /** Counts what was asked for: only the answer to the last question counts. */
  private asked = 0
  private readonly listeners = new Set<() => void>()
  private readonly params: { orgId: string; projectId: string }
  private readonly once = makeOnce()

  constructor(private readonly client: StudioClient, orgId: string, projectId: string) {
    this.params = { orgId, projectId }
  }

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  readonly getSnapshot = (): GitSnapshot => this.snapshot

  /** Never throws: a failed read keeps what the page shows, with the error. */
  async read(): Promise<void> {
    const mine = ++this.asked
    try {
      const git = await this.client.call('studio.git.get', { params: this.params })
      if (mine === this.asked) this.set({ git, error: null })
    } catch (error) {
      if (mine === this.asked) this.set({ ...this.snapshot, error })
    }
  }

  connect = (body: StudioGitConnect): Promise<void> => this.act(() => this.client.call('studio.git.connect', { params: this.params, body }))
  /** Makes a repository, and connects the project with it. */
  make = (body: StudioGitMake): Promise<void> => this.act(() => this.client.call('studio.git.make', { params: this.params, body }))
  look = (): Promise<void> => this.act(() => this.client.call('studio.git.look', { params: this.params }))
  /** What was decided is over with the first answer. When that one got lost, the same again is not refused as "something changed". */
  decide = (body: StudioGitDecide): Promise<void> => this.act(() => this.once(body, (idempotencyKey) => this.client.call('studio.git.decide', { params: this.params, body }, { idempotencyKey })))
  disconnect = (): Promise<void> =>
    this.act(async () => {
      await this.client.call('studio.git.disconnect', { params: this.params })
      return { connection: null }
    })

  /** Throws what was refused, for the place where the person pressed. */
  private async act(run: () => Promise<StudioGit>): Promise<void> {
    this.asked += 1
    const git = await run()
    // a read that began in between may have the state of before
    this.asked += 1
    this.set({ git, error: null })
  }

  private set(next: GitSnapshot): void {
    this.snapshot = next
    for (const listener of [...this.listeners]) listener()
  }
}
