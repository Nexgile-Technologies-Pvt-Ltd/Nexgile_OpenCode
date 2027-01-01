/**
 * One document's agent job for the page (SAG-01 step 8), shared by the three buttons and the job panel: the newest job
 * of the document, the instruction box of Refine with agent and Ask agent, and the sentence of a refused request.
 *
 * - `load()` reads the document's newest job (`GET …/agent-jobs?documentId=…&limit=1`), so a job started in another
 *   tab, or before the page was opened, shows here too. The page calls it quietly when the project says that a job of
 *   the document changed (`useJobEvents`): somebody else or an automation may start one while the page is open.
 * - `start(body)` sends `POST …/agent-jobs` with an `Idempotency-Key` made for that press (the client sends it again
 *   on a retry, and the server answers the same job). One press at a time.
 * - While the job is not final it is read again every 2 seconds (`GET …/agent-jobs/:id`), slower after failed reads
 *   (at most 30 s), and no more once it is final or the page closed it.
 * - `cancel()` asks the server to stop it (the person who asked, or an Admin).
 *
 * The store never changes the document: the agent's answer arrives as SPC-04 suggestions through SPC-02's sync.
 */
import { createIdempotencyKey, type AgentJob, type AgentJobKindName, type AgentJobSelection, type CreateAgentJobBody, type PlatformClient } from '@nexgile/platform-client'
import { codeOf } from '../../shell/errors'
import { agentProblem, isActive, type AgentProblem } from './model'
import { noteAgentRefusal } from './readiness'
import type { PickableSource } from './sources'

export const POLL_MS = 2000
export const POLL_MAX_MS = 30_000
/** How many of the document's newest jobs a store of some kinds looks through. */
export const KINDS_LOOKBACK = 20

/**
 * A job waiting for its box: Refine with agent (no passage), Ask agent (the selected passage), or, since GRN-6.2, Draft
 * with agent (its sources and an optional instruction). Without `kind`, a refine.
 */
export interface Composing {
  kind?: 'draft' | 'refine'
  selection: AgentJobSelection | null
}

/** What somebody has written and chosen in the box, and not sent. */
export interface BegunJob {
  instruction: string
  picked: readonly PickableSource[]
}
const NOTHING_BEGUN: BegunJob = { instruction: '', picked: [] }
const isSameBox = (a: Composing, b: Composing): boolean => (a.kind ?? 'refine') === (b.kind ?? 'refine') && JSON.stringify(a.selection) === JSON.stringify(b.selection)

export interface AgentJobState {
  /** The document's newest job; null when it has none; undefined until the first read answered. */
  job: AgentJob | null | undefined
  composing: Composing | null
  /** It stays while the panel shows another tab; a new box starts empty. */
  begun: BegunJob
  /** A create or cancel is on its way. */
  busy: boolean
  problem: AgentProblem | null
  /** Increases when the job becomes final (the panel reads the run's suggestions again). */
  finishedVersion: number
}

export interface AgentJobStoreOptions {
  client: Pick<PlatformClient, 'call'>
  orgId: string
  projectId: string
  documentId: string
  /**
   * SAG-08: only jobs of these kinds (the Analyze tab's store reads the document's newest analysis, among its last 20
   * jobs); the job is read whole once (`GET`, with its report), since the list leaves the report out.
   */
  kinds?: readonly AgentJobKindName[]
  pollMs?: number
  setTimer?: (fn: () => void, ms: number) => unknown
  clearTimer?: (handle: unknown) => void
  newKey?: () => string
}

export interface AgentJobStore {
  snapshot(): AgentJobState
  subscribe(listener: () => void): () => void
  /** `quiet`: a read that nobody asked for; when it fails, what is shown stays and nothing is said. */
  load(quiet?: boolean): Promise<void>
  start(body: Omit<CreateAgentJobBody, 'selection'> & { selection?: AgentJobSelection | undefined }): Promise<boolean>
  compose(c: Composing): void
  closeComposer(): void
  /** Somebody writes in the box, or chooses a source in it. */
  write(part: Partial<BegunJob>): void
  cancel(): Promise<void>
  /** Shows a sentence without a request (a passage too long for Ask agent). */
  showProblem(problem: AgentProblem | null): void
  stop(): void
}

/** The refusals of a second job on the document. */
const RUNNING_PROBLEMS: ReadonlySet<string> = new Set(['specs.agent.errors.jobRunning', 'specs.agent.errors.jobRunningBy'])

export function createAgentJobStore(o: AgentJobStoreOptions): AgentJobStore {
  const setTimer = o.setTimer ?? ((fn, ms) => setTimeout(fn, ms))
  const clearTimer = o.clearTimer ?? ((h) => clearTimeout(h as ReturnType<typeof setTimeout>))
  const pollMs = o.pollMs ?? POLL_MS
  const newKey = o.newKey ?? createIdempotencyKey
  const listeners = new Set<() => void>()
  let state: AgentJobState = { job: undefined, composing: null, begun: NOTHING_BEGUN, busy: false, problem: null, finishedVersion: 0 }
  let timer: unknown = null
  let delay = pollMs
  let stopped = false
  // a read that started before a newer job arrived must not put the older one back
  let generation = 0
  /** The answer of a start that is still on its way. */
  let starting: Promise<void> | null = null

  const set = (patch: Partial<AgentJobState>) => {
    state = { ...state, ...patch }
    for (const listener of [...listeners]) listener()
  }

  const params = { orgId: o.orgId, projectId: o.projectId }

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

  /** A newer answer for the job shown (never an older job over a newer one). */
  const accept = (job: AgentJob | null) => {
    const before = state.job
    if (before && job && before.id !== job.id && Date.parse(job.createdAt) < Date.parse(before.createdAt)) return
    const finished = before !== undefined && before !== null && job !== null && before.id === job.id && isActive(before) && !isActive(job)
    // "Wait for it to finish": it has
    const waited = finished && RUNNING_PROBLEMS.has(state.problem?.key ?? '')
    set({ job, ...(finished ? { finishedVersion: state.finishedVersion + 1 } : {}), ...(waited ? { problem: null } : {}) })
  }

  const poll = async () => {
    const job = state.job
    if (stopped || !job || !isActive(job)) return
    const gen = generation
    try {
      const answer = await o.client.call('specs.agentJobs.get', { params: { orgId: o.orgId, jobId: job.id } })
      if (stopped || gen !== generation) return
      delay = pollMs
      accept(answer.job)
    } catch (error) {
      if (stopped || gen !== generation) return
      const problem = agentProblem(error)
      // the job (or access to its project) is gone: nothing more to read
      if (problem.key === 'specs.agent.errors.gone' || problem.key === 'specs.agent.errors.forbidden') {
        set({ job: null, problem })
        return
      }
      delay = Math.min(delay * 2, POLL_MAX_MS)
    }
    schedule()
  }

  const load = async (quiet = false) => {
    const gen = ++generation
    try {
      const page = await o.client.call('specs.agentJobs.list', { params, query: { documentId: o.documentId, limit: o.kinds ? KINDS_LOOKBACK : 1 } })
      if (stopped || gen !== generation) return
      let job = (o.kinds ? page.jobs.find((j) => (o.kinds as readonly string[]).includes(j.kind)) : page.jobs[0]) ?? null
      if (job && o.kinds && job.result === undefined) {
        job = (await o.client.call('specs.agentJobs.get', { params: { orgId: o.orgId, jobId: job.id } })).job
        if (stopped || gen !== generation) return
      }
      accept(job)
    } catch (error) {
      if (stopped || gen !== generation) return
      if (state.job === undefined) set({ job: null })
      const problem = agentProblem(error)
      if (!quiet && !problem.silent) set({ problem })
    }
    delay = pollMs
    schedule()
  }

  return {
    snapshot: () => state,
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },

    load,

    async start(body) {
      if (state.busy || stopped) return false
      set({ busy: true, problem: null })
      const key = newKey()
      const answered = Promise.withResolvers<void>()
      starting = answered.promise
      try {
        const answer = await o.client.call('specs.agentJobs.create', { params, body: body as CreateAgentJobBody }, { idempotencyKey: key })
        if (stopped) return false
        generation++
        delay = pollMs
        set({ job: answer.job, composing: null, begun: NOTHING_BEGUN, busy: false })
        schedule()
        return true
      } catch (error) {
        if (stopped) return false
        // ACC-2: the agent has no AI connection it can use now: the setup card reads why
        noteAgentRefusal(o.client, o.orgId, o.projectId, error)
        const problem = agentProblem(error)
        set({ busy: false, problem: problem.silent ? null : problem })
        // somebody else's job works on the document: show it below the sentence that says so
        if (codeOf(error) === 'job_running') void load(true)
        return false
      } finally {
        starting = null
        answered.resolve()
      }
    },

    compose(c) {
      // the same button again, with the box still open: what stands in it stays
      set({ composing: c, begun: state.composing && isSameBox(state.composing, c) ? state.begun : NOTHING_BEGUN, problem: null })
    },
    closeComposer() {
      set({ composing: null, begun: NOTHING_BEGUN })
    },
    write(part) {
      set({ begun: { ...state.begun, ...part } })
    },

    async cancel() {
      // the stream of the project can show the job before its start is answered: a press on Cancel then waits for that answer
      if (starting) await starting
      const job = state.job
      if (!job || !isActive(job) || state.busy || stopped) return
      set({ busy: true, problem: null })
      try {
        const answer = await o.client.call('specs.agentJobs.cancel', { params: { orgId: o.orgId, jobId: job.id } })
        if (stopped) return
        set({ busy: false })
        accept(answer.job)
        schedule()
      } catch (error) {
        if (stopped) return
        const problem = agentProblem(error)
        set({ busy: false, problem: problem.silent ? null : problem })
      }
    },

    showProblem(problem) {
      set({ problem })
    },

    stop() {
      stopped = true
      unschedule()
      listeners.clear()
    },
  }
}

const stores = new Map<string, AgentJobStore>()

/**
 * The page's store of one document (the buttons and the panel share it); read once when made. `kinds`: a store of
 * those kinds only (SAG-08's Analyze tab), kept apart from the document's store of every kind.
 */
export function agentJobStoreFor(client: Pick<PlatformClient, 'call'>, ctx: { orgId: string; projectId: string; documentId: string }, kinds?: readonly AgentJobKindName[]): AgentJobStore {
  const key = `${ctx.orgId}:${ctx.documentId}${kinds ? `:${kinds.join(',')}` : ''}`
  let store = stores.get(key)
  if (!store) {
    store = createAgentJobStore({ client, orgId: ctx.orgId, projectId: ctx.projectId, documentId: ctx.documentId, ...(kinds ? { kinds } : {}) })
    stores.set(key, store)
    void store.load()
  }
  return store
}

/** Stops and forgets every store (hot reload, tests). */
export function resetAgentJobStores(): void {
  for (const store of stores.values()) store.stop()
  stores.clear()
}
