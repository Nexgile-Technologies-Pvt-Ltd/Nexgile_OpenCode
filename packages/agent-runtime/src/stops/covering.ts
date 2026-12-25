/** Which stop holds for something that is about to begin. Without a database, so that every case can be tried. */
import type { Stop, StopQuestion } from '../contracts/index.ts'

const FIELD = {
  agent: 'agentId',
  tool: 'toolId',
  connection: 'connection',
  model: 'model',
} as const satisfies Partial<Record<Stop['covers'], keyof StopQuestion>>

/** The run itself, the one whose step started it, and so on outwards. */
export type RunsAround = ReadonlyArray<{ runId: string; workflow: string; releaseId: string }>

/** `around`: a stop of an outer run, of its workflow or of its release covers what its steps have started too. */
export function covers(stop: Pick<Stop, 'covers' | 'id'>, question: StopQuestion, around: RunsAround = []): boolean {
  switch (stop.covers) {
    case 'area':
    case 'runtime':
      return true
    case 'run':
      return stop.id !== null && (question.runId === stop.id || around.some(({ runId }) => runId === stop.id))
    case 'workflow':
      return stop.id !== null && (question.workflowId === stop.id || around.some(({ workflow }) => workflow === stop.id))
    // which release a run has, only its row says
    case 'release':
      return around.some(({ releaseId }) => releaseId === stop.id)
    default:
      return stop.id !== null && question[FIELD[stop.covers]] === stop.id
  }
}

/** What an answer tells the asker to do, the hardest first. A reserve model answers only when every stop allows it. */
const rankOf = ({ form, allowsReserve }: Stop): number => (form === 'end' ? 0 : allowsReserve ? 2 : 1)

/** `end` comes before `pause`, one that allows the reserve model comes last, then the oldest. `stops` has the oldest first. */
export function coveringStop(stops: readonly Stop[], question: StopQuestion, around?: RunsAround): Stop | null {
  const found = stops.filter((stop) => covers(stop, question, around))
  return found.length === 0 ? null : found.reduce((first, next) => (rankOf(next) < rankOf(first) ? next : first))
}
