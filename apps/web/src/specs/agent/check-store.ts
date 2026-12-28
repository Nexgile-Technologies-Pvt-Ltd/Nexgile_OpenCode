/**
 * **Check against code** on a project's work item list (SAG-08 step 6): the newest check of the chosen spec, its
 * report while it runs, and its status proposals with the person's decisions.
 *
 * - `select(specId)` reads the spec's newest check (`GET …/agent-jobs?specId=…`, then the job whole for its report)
 *   and its proposals; a check started in another tab shows here too.
 * - `open(jobId)` reads one check itself, for a link to one of its proposals.
 * - `start()` sends `POST …/agent-jobs` (`{ kind: 'check_against_code', specId }`) with an `Idempotency-Key` made for
 *   that press. One press at a time.
 * - While the job is not final it is read again every 2 seconds, slower after failed reads (at most 30 s); once final,
 *   its proposals are read.
 * - `accept(id)`, `reject(id)` and `acceptAll()` decide; each answer replaces the proposals it names, and
 *   `onDecided` tells the page to read its rows again (an item moved to Done).
 *
 * Nothing here changes a work item: only an accepted proposal does, on the server, as the person.
 */
import { createIdempotencyKey, type AgentJob, type PlatformClient, type WorkItemStatusProposal } from '@nexgile/platform-client'
import { checkProblem, newestOfKind } from './checks-model'
import { isActive, type AgentProblem } from './model'
import { KINDS_LOOKBACK, POLL_MAX_MS, POLL_MS } from './store'

export type ProposalDecision = 'accept' | 'reject' | 'acceptAll'

export interface CheckState {
  specId: string | null
  /** The spec's newest check; null when it has none; undefined while it is read. */
  job: AgentJob | null | undefined
  proposals: WorkItemStatusProposal[]
  /** A start is on its way. */
  busy: boolean
  /** The proposal being decided (`acceptAll` for all of them), or null. */
  deciding: string | null
  problem: AgentProblem | null
  /** What the last Accept all done did. */
  acceptedAll: number | null
}

export interface CheckStoreOptions {
  client: Pick<PlatformClient, 'call'>
  orgId: string
  projectId: string
  /** An item changed (accepted): the page reads its rows again. */
  onDecided?: () => void
  pollMs?: number
  setTimer?: (fn: () => void, ms: number) => unknown
  clearTimer?: (handle: unknown) => void
  newKey?: () => string
}

export interface CheckStore {
  snapshot(): CheckState
  subscribe(listener: () => void): () => void
  select(specId: string | null): Promise<void>
  /** One check itself, which may not be its spec's newest: a link to one of its proposals (SHL-3). */
  open(jobId: string): Promise<void>
  start(): Promise<boolean>
  accept(proposalId: string): Promise<void>
  reject(proposalId: string): Promise<void>
  acceptAll(): Promise<void>
  dismissProblem(): void
  stop(): void
}

export function createCheckStore(o: CheckStoreOptions): CheckStore {
  const setTimer = o.setTimer ?? ((fn, ms) => setTimeout(fn, ms))
  const clearTimer = o.clearTimer ?? ((h) => clearTimeout(h as ReturnType<typeof setTimeout>))
  const pollMs = o.pollMs ?? POLL_MS
  const newKey = o.newKey ?? createIdempotencyKey
  const listeners = new Set<() => void>()
  let state: CheckState = { specId: null, job: null, proposals: [], busy: false, deciding: null, problem: null, acceptedAll: null }
  let timer: unknown = null
  let delay = pollMs
  let stopped = false
  // answers for another spec, or a read older than the last select, are dropped
  let generation = 0

  const set = (patch: Partial<CheckState>) => {
    state = { ...state, ...patch }
    for (const listener of [...listeners]) listener()
  }
  const unschedule = () => {
    if (timer !== null) clearTimer(timer)
    timer = null
  }
  const schedule = () => {
    unschedule()
    if (stopped || !isActive(state.job ?? null)) return
    timer = setTimer(() => {
      timer = null
      void poll()
    }, delay)
  }

  const readProposals = async (jobId: string, gen: number) => {
    try {
      const answer = await o.client.call('specs.statusProposals.list', { params: { orgId: o.orgId, jobId } })
      if (!stopped && gen === generation) set({ proposals: answer.proposals })
    } catch (error) {
      if (stopped || gen !== generation) return
      const problem = checkProblem(error)
      if (!problem.silent) set({ problem })
    }
  }

  const poll = async () => {
    const job = state.job
    if (stopped || !job || !isActive(job)) return
    const gen = generation
    try {
      const answer = await o.client.call('specs.agentJobs.get', { params: { orgId: o.orgId, jobId: job.id } })
      if (stopped || gen !== generation) return
      delay = pollMs
      set({ job: answer.job })
      if (!isActive(answer.job)) {
        await readProposals(answer.job.id, gen)
        return
      }
    } catch (error) {
      if (stopped || gen !== generation) return
      const problem = checkProblem(error)
      if (problem.key === 'specs.agent.errors.gone' || problem.key === 'specs.agent.errors.forbidden') {
        set({ job: null, problem })
        return
      }
      delay = Math.min(delay * 2, POLL_MAX_MS)
    }
    schedule()
  }

  /** Replaces the proposals an answer names, keeping the others. */
  const merge = (changed: readonly WorkItemStatusProposal[]) => {
    const byId = new Map(changed.map((p) => [p.id, p]))
    set({ proposals: state.proposals.map((p) => byId.get(p.id) ?? p) })
  }

  const decide = async (id: string, run: () => Promise<readonly WorkItemStatusProposal[]>, after?: (n: number) => void) => {
    if (state.deciding || stopped) return
    const gen = generation
    set({ deciding: id, problem: null })
    try {
      const changed = await run()
      if (stopped || gen !== generation) return
      merge(changed)
      set({ deciding: null })
      after?.(changed.length)
      o.onDecided?.()
    } catch (error) {
      if (stopped || gen !== generation) return
      const problem = checkProblem(error)
      set({ deciding: null, problem: problem.silent ? null : problem })
      // a stale one: show the state the server now has
      if (state.job) void readProposals(state.job.id, gen)
    }
  }

  return {
    snapshot: () => state,
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },

    async select(specId) {
      const gen = ++generation
      unschedule()
      set({ specId, job: specId ? undefined : null, proposals: [], problem: null, acceptedAll: null, deciding: null })
      if (!specId) return
      try {
        const page = await o.client.call('specs.agentJobs.list', { params: { orgId: o.orgId, projectId: o.projectId }, query: { specId, limit: KINDS_LOOKBACK } })
        if (stopped || gen !== generation) return
        const newest = newestOfKind(page.jobs, 'check_against_code')
        const job = newest ? (await o.client.call('specs.agentJobs.get', { params: { orgId: o.orgId, jobId: newest.id } })).job : null
        if (stopped || gen !== generation) return
        set({ job })
        if (job && !isActive(job)) await readProposals(job.id, gen)
      } catch (error) {
        if (stopped || gen !== generation) return
        const problem = checkProblem(error)
        set({ job: null, ...(problem.silent ? {} : { problem }) })
      }
      delay = pollMs
      schedule()
    },

    async open(jobId) {
      const gen = ++generation
      unschedule()
      set({ specId: null, job: undefined, proposals: [], problem: null, acceptedAll: null, deciding: null })
      try {
        const { job } = await o.client.call('specs.agentJobs.get', { params: { orgId: o.orgId, jobId } })
        if (stopped || gen !== generation) return
        set({ job, specId: job.specId })
        if (!isActive(job)) await readProposals(job.id, gen)
      } catch (error) {
        if (stopped || gen !== generation) return
        const problem = checkProblem(error)
        set({ job: null, ...(problem.silent ? {} : { problem }) })
      }
      delay = pollMs
      schedule()
    },

    async start() {
      const specId = state.specId
      if (!specId || state.busy || stopped) return false
      const gen = generation
      set({ busy: true, problem: null, acceptedAll: null })
      try {
        const answer = await o.client.call(
          'specs.agentJobs.create',
          { params: { orgId: o.orgId, projectId: o.projectId }, body: { kind: 'check_against_code', specId } },
          { idempotencyKey: newKey() },
        )
        if (stopped || gen !== generation) return false
        delay = pollMs
        set({ job: answer.job, proposals: [], busy: false })
        schedule()
        return true
      } catch (error) {
        if (stopped || gen !== generation) return false
        const problem = checkProblem(error)
        set({ busy: false, problem: problem.silent ? null : problem })
        return false
      }
    },

    accept: (id) => decide(id, async () => [(await o.client.call('specs.statusProposals.accept', { params: { orgId: o.orgId, proposalId: id } })).proposal]),
    reject: (id) => decide(id, async () => [(await o.client.call('specs.statusProposals.reject', { params: { orgId: o.orgId, proposalId: id } })).proposal]),

    async acceptAll() {
      const job = state.job
      if (!job) return
      let accepted = 0
      await decide(
        'acceptAll',
        async () => {
          const answer = await o.client.call('specs.statusProposals.acceptAll', { params: { orgId: o.orgId, jobId: job.id } })
          accepted = answer.accepted
          return answer.proposals
        },
        () => set({ acceptedAll: accepted }),
      )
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
