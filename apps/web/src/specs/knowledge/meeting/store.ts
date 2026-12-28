/**
 * KNW-4: what was found in one file, as the server has it, shared by the panel, the lines of the text and the player. An answer that was
 * asked for before a change is not taken: a tick never jumps back while it is on its way.
 */
import type { MeetingPoint, MeetingPoints, PlatformClient, UpdateMeetingPointBody } from '@nexgile/platform-client'
import { codeOf } from '../../../shell/errors'
import { agentProblem } from '../../agent/model'
import { specsProblem, type SpecsProblem } from '../../specs-errors'

/** Why something was refused. `isSetup`: an AI connection is missing, which an owner of the organisation sets up. */
export type MeetingProblem = SpecsProblem & { isSetup?: boolean }

/** What only a job of an agent is refused with. */
const OF_THE_AGENT: ReadonlySet<string | undefined> = new Set(['agent_not_ready', 'quota_exceeded', 'rate_limited', 'feature_disabled', 'job_running'])
function readingProblem(error: unknown): MeetingProblem {
  const code = codeOf(error) ?? undefined
  if (!OF_THE_AGENT.has(code)) return specsProblem(error)
  const { key, values, retryable, silent } = agentProblem(error)
  return { key, ...(values && { values }), ...(retryable && { retryable }), ...(silent && { silent }), ...(code === 'agent_not_ready' && { isSetup: true }) }
}

export interface MeetingState {
  status: 'loading' | 'ready' | 'failed'
  meeting: MeetingPoints | null
  /** What is on its way: a reading, a press of **Suggest**, or the point that gets another place. */
  busy: 'read' | 'stop' | 'suggest' | { place: string } | null
  problem: MeetingProblem | null
  /** The points of the last press, for what is said after it. */
  taken: readonly string[]
}

const FIRST: MeetingState = { status: 'loading', meeting: null, busy: null, problem: null, taken: [] }

export interface MeetingAt {
  orgId: string
  projectId: string
  fileId: string
}

export type MeetingClient = Pick<PlatformClient, 'call'>

export function createMeetingStore(client: MeetingClient, params: MeetingAt) {
  let state = FIRST
  let round = 0
  /** Changes that the server did not answer yet. */
  let changing = 0
  const listeners = new Set<() => void>()
  const set = (part: Partial<MeetingState>) => {
    state = { ...state, ...part }
    for (const listener of [...listeners]) listener()
  }
  const withPoint = (id: string, change: Partial<MeetingPoint>): MeetingPoints | null => state.meeting && { ...state.meeting, points: state.meeting.points.map((p) => (p.id === id ? { ...p, ...change } : p)) }

  async function load(): Promise<void> {
    if (changing > 0) return
    const mine = ++round
    try {
      const meeting = await client.call('specs.meetings.get', { params })
      if (mine === round) set({ status: 'ready', meeting })
    } catch (error) {
      if (mine !== round) return
      // what is there stays, and the next look tries again
      if (state.meeting) return
      set({ status: 'failed', problem: specsProblem(error) })
    }
  }

  /** Sends a change; its answer is the newest there is. False when it was refused, with the reason in the state. */
  async function change(send: () => Promise<MeetingPoints>, busy: MeetingState['busy'], problemOf: (error: unknown) => MeetingProblem = specsProblem): Promise<boolean> {
    if (state.busy !== null) return false
    const mine = ++round
    changing++
    set({ busy, problem: null })
    try {
      const meeting = await send()
      changing--
      // a tick that was set meanwhile is newer than this answer
      if (mine === round) set({ status: 'ready', meeting, busy: null })
      else {
        set({ busy: null })
        void load()
      }
      return true
    } catch (error) {
      changing--
      set({ busy: null, problem: problemOf(error) })
      void load()
      return false
    }
  }

  /** The ticks of several cards, one after the other: the server has each. */
  let ticks: Promise<void> = Promise.resolve()
  return {
    snapshot: () => state,
    subscribe: (listener: () => void) => {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
    load,
    read: (again: boolean) => change(() => client.call('specs.meetings.read', { params, body: { again } }), 'read', readingProblem),
    /** The agent stops; the cards that are there stay. */
    async stop(jobId: string): Promise<void> {
      if (state.busy !== null) return
      set({ busy: 'stop', problem: null })
      try {
        await client.call('specs.agentJobs.cancel', { params: { orgId: params.orgId, jobId } })
        set({ busy: null })
      } catch (error) {
        set({ busy: null, problem: specsProblem(error) })
      }
      await load()
    },
    tick(id: string, ticked: boolean): Promise<void> {
      round++
      changing++
      set({ problem: null, meeting: withPoint(id, { ticked }) })
      ticks = ticks.then(async () => {
        try {
          await client.call('specs.meetings.update', { params: { ...params, pointId: id }, body: { ticked } })
        } catch (error) {
          set({ problem: specsProblem(error), meeting: withPoint(id, { ticked: !ticked }) })
        } finally {
          changing--
        }
        if (changing === 0) void load()
      })
      return ticks
    },
    place: (id: string, place: NonNullable<UpdateMeetingPointBody['place']>) => change(() => client.call('specs.meetings.update', { params: { ...params, pointId: id }, body: { place, ticked: true } }), { place: id }),
    async suggest(ids: readonly string[]): Promise<boolean> {
      const send = async () => {
        // the ticks that are on their way go first
        await ticks
        return client.call('specs.meetings.suggest', { params, body: { points: [...ids] } })
      }
      const isDone = await change(send, 'suggest')
      if (isDone) set({ taken: [...ids] })
      return isDone
    },
    clearProblem: () => set({ problem: null }),
  }
}
export type MeetingStore = ReturnType<typeof createMeetingStore>
