/** What the jobs with a detached checkout share (agent-job-checkout.ts): how one is made, and which jobs have one now, so that none takes away what another works in. */
import { spawnCodeIndexGit, type AgentJobCheckoutDeps, type CodeIndexGit } from '../../services/code-index'
import type { HandlerDeps } from '../handler-deps'

/** Null on a host without connected checkouts (the desktop). */
export function agentJobCheckouts(deps: HandlerDeps, git?: CodeIndexGit): AgentJobCheckoutDeps | null {
  const config = deps.specAgentCheckouts
  if (!config) return null
  return {
    workspaceRoot: config.workspaceRoot,
    repositories: () => config.repositories(),
    ...(config.refresh ? { refresh: () => config.refresh!() } : {}),
    ...(deps.codeReading ? { openReading: (path, jobId) => deps.codeReading!.openAt(path, `job:${jobId}`) } : {}),
    git: git ?? spawnCodeIndexGit({ gitConfigArgs: () => config.gitConfigArgs?.() ?? [] }),
    log: (message) => deps.platform.logger.warn(message),
  }
}

/** The jobs of every kind that have a checkout, or are getting one. */
class JobsWithCheckout {
  private readonly kinds = new Set<(jobId: string) => boolean>()
  private readonly own = new Map<string, number>()

  has(jobId: string): boolean {
    return (this.own.get(jobId) ?? 0) > 0 || [...this.kinds].some((has) => has(jobId))
  }
  add(jobId: string): () => void {
    this.own.set(jobId, (this.own.get(jobId) ?? 0) + 1)
    let isIn = true
    return () => {
      if (!isIn) return
      isIn = false
      const left = this.own.get(jobId)! - 1
      if (left > 0) this.own.set(jobId, left)
      else this.own.delete(jobId)
    }
  }
  /** A part of the runner that keeps its own list. */
  count(has: (jobId: string) => boolean): () => void {
    this.kinds.add(has)
    return () => void this.kinds.delete(has)
  }
}
export const jobsWithCheckout = new JobsWithCheckout()
