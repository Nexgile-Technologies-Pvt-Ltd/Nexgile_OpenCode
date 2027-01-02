/** Which stop holds for something that is about to begin. Without a database, so that every case can be tried. */
import type { Stop, StopQuestion } from '../contracts/index.ts'

const FIELD = {
  tool: 'toolId',
  connection: 'connection',
  model: 'model',
} as const satisfies Partial<Record<Stop['covers'], keyof StopQuestion>>

/** The run itself, the one whose step started it, and so on outwards. */
export type RunsAround = ReadonlyArray<{ runId: string; workflow: string; releaseId: string; /** The agents of the run around it that ask it. */ askedBy?: readonly string[] }>

/** `around`: a stop of an outer run, of its workflow, of its release or of an agent that asks covers what was started there too. */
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
    case 'agent':
      return stop.id !== null && (question.agentId === stop.id || around.some(({ askedBy = [] }) => askedBy.includes(stop.id!)))
    default:
      return stop.id !== null && question[FIELD[stop.covers]] === stop.id
  }
}

/** What an answer tells the asker to do, the hardest first. A reserve model answers only when every stop allows it. */
const rankOf = ({ form, allowsReserve }: Stop): number => (form === 'end' ? 0 : allowsReserve ? 2 : 1)

/** `end` comes before `pause`, one that allows the reserve model comes last, then the oldest. `stops` has the oldest first. */
export function coveringStop(stops: readonly Stop[], question: StopQuestion, around?: RunsAround): Stop | null {
  return hardestOf(stops.filter((stop) => covers(stop, question, around)))
}

/** Of several stops that hold for the same, the one that the asker hears. */
export const hardestOf = (found: readonly Stop[]): Stop | null => (found.length === 0 ? null : found.reduce((first, next) => (rankOf(next) < rankOf(first) ? next : first)))

/** A stop that was taken away for the release of today still holds what began before that with an older one. `around`: the outermost run last. */
export function isHeldForOld({ oldReleases, endedAt }: { oldReleases: readonly string[]; endedAt: Date | null }, around: ReadonlyArray<{ releaseId: string; createdAt: Date }>): boolean {
  const outermost = around.at(-1)
  return outermost !== undefined && endedAt !== null && oldReleases.includes(outermost.releaseId) && outermost.createdAt < endedAt
}
