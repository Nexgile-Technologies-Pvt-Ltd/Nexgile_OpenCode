/** Which stop holds for something that is about to begin. Without a database, so that every case can be tried. */
import type { Stop, StopQuestion } from '../contracts/index.ts'

const FIELD = {
  run: 'runId',
  agent: 'agentId',
  workflow: 'workflowId',
  tool: 'toolId',
  connection: 'connection',
  model: 'model',
} as const satisfies Partial<Record<Stop['covers'], keyof StopQuestion>>

export function covers(stop: Pick<Stop, 'covers' | 'id'>, question: StopQuestion): boolean {
  if (stop.covers === 'area' || stop.covers === 'runtime') return true
  return stop.id !== null && question[FIELD[stop.covers]] === stop.id
}

/** `end` comes before `pause`, then the oldest. `stops` has the oldest first. */
export function coveringStop(stops: readonly Stop[], question: StopQuestion): Stop | null {
  const found = stops.filter((stop) => covers(stop, question))
  return found.find(({ form }) => form === 'end') ?? found[0] ?? null
}
