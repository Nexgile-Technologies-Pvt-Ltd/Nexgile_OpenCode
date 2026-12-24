/**
 * Suggest themes on the inbox (SAG-05 step 5 and 6): the project's newest `group_feedback` job, its proposals, and the
 * decisions on them.
 *
 * - `load()` reads the newest Suggest themes job (`GET …/agent-jobs?kind=group_feedback&limit=1`, then the job whole
 *   for its report's counts), so a run started in another tab, or before the page was opened, shows here too; once it
 *   succeeded, its proposals (`GET …/agent-jobs/:jobId/theme-proposals`).
 * - `start()` sends `POST …/feedback/suggest-themes` with an `Idempotency-Key` made for that press. One press at a time.
 * - While the job is not final it is read again every 2 seconds (slower after failed reads, at most 30 s); when it
 *   succeeds its proposals are read.
 * - `accept(id)`, `reject(id)` and `acceptAll()` decide; each answer replaces the proposals it names, and `onChanged`
 *   tells the page (the inbox and the themes read again: items got a theme, a theme was made). A 409 `stale` reads the
 *   proposals again (the server stored the proposal as stale) and says why.
 * - `cancel()` asks the server to stop the run.
 */
import { createIdempotencyKey, isFinalAgentJobStatus, type AgentJob, type PlatformClient, type ThemeProposal } from '@nexgile/platform-client'
import { feedbackProblem, GROUP_FEEDBACK_KIND, suggestProblem, type FeedbackProblem } from './model'

export const POLL_MS = 2000
export const POLL_MAX_MS = 30_000

export interface SuggestState {
  /** The newest Suggest themes job; null when there is none; undefined until the first read answered. */
  job: AgentJob | null | undefined
  /** Its proposals; null until they were read (or while the job runs). */
  proposals: ThemeProposal[] | null
  /** A start or cancel is on its way. */
  busy: boolean
  /** Proposals whose decision is on its way (`all` for Accept all). */
  deciding: ReadonlySet<string>
  problem: FeedbackProblem | null
}

export interface SuggestStoreOptions {
  client: Pick<PlatformClient, 'call'>
  orgId: string
  projectId: string
  /** After a decision changed items or themes. */
  onChanged?: () => void
  pollMs?: number
  setTimer?: (fn: () => void, ms: number) => unknown
  clearTimer?: (handle: unknown) => void
  newKey?: () => string
}

export interface SuggestStore {
  snapshot(): SuggestState
  subscribe(listener: () => void): () => void
  load(): Promise<void>
  start(): Promise<boolean>
  cancel(): Promise<void>
  accept(proposalId: string): Promise<void>
  reject(proposalId: string): Promise<void>
  acceptAll(): Promise<void>
  dismissProblem(): void
  stop(): void
}

const isActive = (job: AgentJob | null | undefined): job is AgentJob => Boolean(job && !isFinalAgentJobStatus(job.status))

export function createSuggestStore(o: SuggestStoreOptions): SuggestStore {
  const setTimer = o.setTimer ?? ((fn, ms) => setTimeout(fn, ms))
  const clearTimer = o.clearTimer ?? ((h) => clearTimeout(h as ReturnType<typeof setTimeout>))
  const pollMs = o.pollMs ?? POLL_MS
  const newKey = o.newKey ?? createIdempotencyKey
  const listeners = new Set<() => void>()
  let state: SuggestState = { job: undefined, proposals: null, busy: false, deciding: new Set(), problem: null }
  let timer: unknown = null
  let delay = pollMs
  let stopped = false
  // a read that started before a newer job arrived must not put the older one back
  let generation = 0

  const set = (patch: Partial<SuggestState>) => {
    state = { ...state, ...patch }
    for (const listener of [...listeners]) listener()
  }

  const unschedule = () => {
    if (timer !== null) clearTimer(timer)
    timer = null
  }

  const schedule = () => {
    unschedule()
    if (stopped || !isActive(state.job)) return
    timer = setTimer(() => {
      timer = null
      void poll()
    }, delay)
  }

  const readProposals = async (jobId: string, gen: number) => {
    try {
      const answer = await o.client.call('specs.themeProposals.list', { params: { orgId: o.orgId, jobId } })
      if (stopped || gen !== generation) return
      set({ proposals: answer.proposals })
    } catch (error) {
      if (stopped || gen !== generation) return
      const problem = feedbackProblem(error)
      if (!problem.silent) set({ problem })
    }
  }

  /** The job as an answer gave it; its proposals once it succeeded. */
  const accept = async (job: AgentJob | null, gen: number) => {
    const before = state.job
    set({ job, ...(job && before && before.id !== job.id ? { proposals: null } : {}) })
    if (job && job.status === 'succeeded' && (state.proposals === null || isActive(before ?? null))) await readProposals(job.id, gen)
  }

  const poll = async () => {
    const job = state.job
    if (stopped || !isActive(job)) return
    const gen = generation
    try {
      const answer = await o.client.call('specs.agentJobs.get', { params: { orgId: o.orgId, jobId: job.id } })
      if (stopped || gen !== generation) return
      delay = pollMs
      await accept(answer.job, gen)
    } catch (error) {
      if (stopped || gen !== generation) return
      const problem = feedbackProblem(error)
      if (problem.gone || problem.notAllowed) {
        set({ job: null, proposals: null, problem })
        return
      }
      delay = Math.min(delay * 2, POLL_MAX_MS)
    }
    schedule()
  }

  const replace = (changed: readonly ThemeProposal[]) => {
    const byId = new Map(changed.map((p) => [p.id, p]))
    set({ proposals: (state.proposals ?? []).map((p) => byId.get(p.id) ?? p) })
  }

  const decide = async (id: string, run: () => Promise<readonly ThemeProposal[]>, changes: boolean) => {
    if (stopped || state.deciding.has(id) || state.deciding.has('all')) return
    set({ deciding: new Set([...state.deciding, id]), problem: null })
    const gen = generation
    try {
      const changed = await run()
      if (stopped) return
      replace(changed)
      if (changes) o.onChanged?.()
    } catch (error) {
      if (stopped) return
      const problem = feedbackProblem(error)
      if (!problem.silent) set({ problem })
      // a stale proposal was stored as stale: show it so
      const job = state.job
      if ((problem.stale || problem.gone) && job) await readProposals(job.id, gen)
    } finally {
      if (!stopped) {
        const next = new Set(state.deciding)
        next.delete(id)
        set({ deciding: next })
      }
    }
  }

  const params = { orgId: o.orgId, projectId: o.projectId }

  return {
    snapshot: () => state,
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },

    async load() {
      const gen = ++generation
      try {
        const page = await o.client.call('specs.agentJobs.list', { params, query: { kind: GROUP_FEEDBACK_KIND, limit: 1 } })
        if (stopped || gen !== generation) return
        let job = page.jobs.find((j) => j.kind === GROUP_FEEDBACK_KIND) ?? null
        // the list leaves the report out: the job whole, for its counts
        if (job) job = (await o.client.call('specs.agentJobs.get', { params: { orgId: o.orgId, jobId: job.id } })).job
        if (stopped || gen !== generation) return
        await accept(job, gen)
      } catch (error) {
        if (stopped || gen !== generation) return
        if (state.job === undefined) set({ job: null })
        const problem = feedbackProblem(error)
        if (!problem.silent) set({ problem })
      }
      delay = pollMs
      schedule()
    },

    async start() {
      if (state.busy || stopped || isActive(state.job)) return false
      set({ busy: true, problem: null })
      const key = newKey()
      try {
        const answer = await o.client.call('specs.feedback.suggestThemes', { params }, { idempotencyKey: key })
        if (stopped) return false
        generation++
        delay = pollMs
        set({ job: answer.job, proposals: null, busy: false })
        schedule()
        return true
      } catch (error) {
        if (stopped) return false
        const problem = suggestProblem(error)
        set({ busy: false, problem: problem.silent ? null : problem })
        return false
      }
    },

    async cancel() {
      const job = state.job
      if (!isActive(job) || state.busy || stopped) return
      set({ busy: true, problem: null })
      try {
        const answer = await o.client.call('specs.agentJobs.cancel', { params: { orgId: o.orgId, jobId: job.id } })
        if (stopped) return
        set({ busy: false, job: answer.job })
        schedule()
      } catch (error) {
        if (stopped) return
        const problem = feedbackProblem(error)
        set({ busy: false, problem: problem.silent ? null : problem })
      }
    },

    accept: (id) =>
      decide(id, async () => [(await o.client.call('specs.themeProposals.accept', { params: { orgId: o.orgId, proposalId: id } })).proposal], true),

    reject: (id) =>
      decide(id, async () => [(await o.client.call('specs.themeProposals.reject', { params: { orgId: o.orgId, proposalId: id } })).proposal], false),

    async acceptAll() {
      const job = state.job
      if (!job) return
      await decide('all', async () => (await o.client.call('specs.themeProposals.acceptAll', { params: { orgId: o.orgId, jobId: job.id } })).proposals, true)
    },

    dismissProblem() {
      set({ problem: null })
    },

    stop() {
      stopped = true
      unschedule()
      listeners.clear()
    },
  }
}
