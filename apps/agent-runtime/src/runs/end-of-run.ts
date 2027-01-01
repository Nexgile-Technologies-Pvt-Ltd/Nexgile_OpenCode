/** What a run that is over has brought out, for whoever began it: the word and the sentence with which the workflow ended, and its data. */
import type { Json } from '@nexgile/agent-runtime/contracts'
import type { EndOfRun } from '@nexgile/agent-runtime/store'
import type { Caller } from '../http/caller.ts'
import type { Runtime } from '../runtime.ts'
import { toldOf } from './told.ts'

/** With which word and which sentence a workflow has ended. */
export interface Said {
  result: string
  message: string | null
}

export interface ReadEnd {
  /** The run gives data, whether this caller may read it or not. */
  hasOutput: boolean
  /** `shown`, or why the data does not come along: `values` of an event (`told.ts`). */
  values: string
  /** Null also when the caller may not read it. */
  output: Json
  /** Null: no step of the kind `end` was reached, or the caller may not read it. */
  said: Said | null
}

const outputOf = (event: unknown): Json => (event as { output?: Json } | undefined)?.output ?? null

/** `mostBytes`: of each of the two. */
export async function readEnd(runtime: Runtime, { area, run, end, reader, mostBytes }: { area: string; run: string; end: EndOfRun; reader: Caller; mostBytes: number }): Promise<ReadEnd> {
  const kept = await runtime.record.withNumbers({ areaId: area, runId: run, numbers: [end.number, ...(end.said === null ? [] : [end.said])], size: { ofOne: mostBytes, ofAll: Number.MAX_SAFE_INTEGER } })
  const { events } = await toldOf(runtime, { area, runId: run }, kept, reader)
  const read = (number: number): Omit<ReadEnd, 'said'> => {
    const [was, told] = [kept.find((one) => one.number === number), events.find((one) => one.number === number)]
    return { hasOutput: outputOf(was?.event) !== null, values: told?.values ?? 'hidden', output: told?.values === 'shown' ? outputOf(told.event) : null }
  }
  return { ...read(end.number), said: end.said === null ? null : (read(end.said).output as Said | null) }
}
