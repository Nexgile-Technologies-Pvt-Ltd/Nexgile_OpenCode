/** What somebody hears before they write a message or fill a form, when its work does not begin now because something is stopped (docs/agents/stops.md#who-hears-of-it-before). */
import { chatWorkflowId } from '@nexgile/agent-spec/chats'
import { type AreaTx, listOpenStops, type StopRow } from '../store/index.ts'

/** What begins when they send it. `agents`: that of a conversation, or those that the steps of a workflow can come to. */
export interface NewWork {
  releaseId: string
  workflow: string
  agents: readonly string[]
}

/** A message to this agent. */
export const talkWith = ({ agent, releaseId }: { agent: string; releaseId: string }): NewWork => ({ releaseId, workflow: chatWorkflowId(agent), agents: [agent] })

export interface StoppedForNow {
  /** `pause`: it is taken, and waits. `end`: it ends as soon as it has begun, and nobody does its work. */
  form: StopRow['form']
  since: Date
  /** It goes on by itself then. Null: nobody knows when. */
  until: Date | null
}

/** The stop of an agent, of the workflow, of the release, or of everything here. That of a tool, a connection or a model is not one: an agent can go on without it. */
export const isStopOf = ({ covers, target }: Pick<StopRow, 'covers' | 'target'>, { releaseId, workflow, agents }: NewWork): boolean =>
  covers === 'area' || covers === 'runtime' || (covers === 'release' && target === releaseId) || (covers === 'agent' && agents.includes(target)) || (covers === 'workflow' && target === workflow)

/** Of several stops, each has to be over first. */
export function stoppedForNow(stops: readonly Pick<StopRow, 'covers' | 'target' | 'form' | 'setAt' | 'until'>[], work: NewWork): StoppedForNow | null {
  const found = stops.filter((stop) => isStopOf(stop, work))
  if (found.length === 0) return null
  const ends = found.map(({ until }) => until?.getTime() ?? Infinity)
  const last = Math.max(...ends)
  return { form: found.some(({ form }) => form === 'end') ? 'end' : 'pause', since: new Date(Math.min(...found.map(({ setAt }) => setAt.getTime()))), until: last === Infinity ? null : new Date(last) }
}

/** Asks once for all that somebody sees in one list. */
export async function readStoppedForNow(tx: AreaTx): Promise<(work: NewWork) => StoppedForNow | null> {
  const stops = await listOpenStops(tx)
  return (work) => stoppedForNow(stops, work)
}
