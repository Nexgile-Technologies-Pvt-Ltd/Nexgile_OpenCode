/**
 * The internal bus of Git host events (PLT-05 step 7). The `github.webhook` job publishes every delivery it can
 * route to an organisation (`push`, `pull_request`, `check_run`, ...); SPC-12, SAG-04, SAG-06, HND-02, RUN-08 and
 * PLT-15 subscribe at startup in their own modules, and PLT-06 publishes GitLab events on the same bus.
 *
 * Handlers run inside the job, in registration order. A handler that throws fails the job, which the queue retries
 * with backoff, so the handlers before it see the same delivery again: every subscriber must be idempotent by
 * `deliveryId`. `repositoryId` is null for installation-level events.
 *
 * RPO-2.2: a push is read through `pushOf(event)` (push.ts), one shape for every host; no subscriber reads the payload of
 * one. A push to a repository of GitLab, Azure DevOps or Bitbucket without a webhook is found by the platform (push-look.ts): it has no
 * payload and carries its `push`. RPO-3.3, RPO-4: a push event of Azure DevOps or Bitbucket may move many branches and tags; each is an event
 * with its own `push`, and with a number at the end of the delivery id.
 */
import type { GitPush } from './push.ts'

export interface GitEvent {
  provider: 'github' | 'gitlab' | 'azure_devops' | 'bitbucket'
  orgId: string
  /** Our repository id, or null for installation-level events. */
  repositoryId: string | null
  /** The host's event name (`X-GitHub-Event`). */
  event: string
  action: string | null
  /** The host's delivery id (`X-GitHub-Delivery`): the same on every retry and redelivery; `look:…` for a push the platform found. */
  deliveryId: string
  /** The parsed body, as the host sent it (of Azure DevOps and Bitbucket only what the platform reads, `HostEvent`); null for a push the platform found. */
  payload: unknown
  /** RPO-2.2: a push the platform found by itself, or RPO-3.3: one branch of a push to Azure DevOps or Bitbucket. Read every push through `pushOf` (push.ts). */
  push?: GitPush
}

export interface GitEventFilter {
  provider?: GitEvent['provider']
  events?: readonly string[]
}

export type GitEventHandler = (e: GitEvent) => Promise<void>

export interface GitEventBus {
  /** Called at startup by each subscriber's module. Returns a function that removes the subscription (tests). */
  subscribe(name: string, filter: GitEventFilter, handler: GitEventHandler): () => void
  /** Runs the matching handlers in registration order; the first one that throws stops the rest and rethrows. */
  publish(e: GitEvent): Promise<void>
}

interface Subscription {
  name: string
  filter: GitEventFilter
  handler: GitEventHandler
}

export class InMemoryGitEventBus implements GitEventBus {
  private readonly subscriptions: Subscription[] = []

  subscribe(name: string, filter: GitEventFilter, handler: GitEventHandler): () => void {
    if (!name || this.subscriptions.some((s) => s.name === name)) throw new Error(`a Git event subscriber named "${name}" is already registered`)
    const sub: Subscription = { name, filter: { ...filter, ...(filter.events ? { events: [...filter.events] } : {}) }, handler }
    this.subscriptions.push(sub)
    return () => {
      const i = this.subscriptions.indexOf(sub)
      if (i >= 0) this.subscriptions.splice(i, 1)
    }
  }

  /** The subscriber names, in order (startup log, tests). */
  names(): string[] {
    return this.subscriptions.map((s) => s.name)
  }

  async publish(e: GitEvent): Promise<void> {
    for (const sub of [...this.subscriptions]) {
      if (sub.filter.provider && sub.filter.provider !== e.provider) continue
      if (sub.filter.events && !sub.filter.events.includes(e.event)) continue
      try {
        await sub.handler(e)
      } catch (err) {
        throw new GitEventHandlerError(sub.name, err)
      }
    }
  }
}

/** A subscriber threw: the job fails with the subscriber's name (never the payload). */
export class GitEventHandlerError extends Error {
  override readonly name = 'GitEventHandlerError'
  constructor(
    readonly subscriber: string,
    cause: unknown,
  ) {
    super(`Git event subscriber "${subscriber}" failed: ${cause instanceof Error ? cause.message : String(cause)}`, { cause })
  }
}

/** The process's bus: subscribers register on it at startup. */
export const gitEventBus = new InMemoryGitEventBus()
