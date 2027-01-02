/** What is sent when somebody saves (GRF-2): one line for each entry that says something else than before all steps, whatever they did in between. */
import type { FileKind } from '../kinds.ts'
import type { MapText } from './types.ts'
import type { Net } from './work.ts'

export type Sent =
  | { do: 'make'; kind: FileKind; id: string; content: Record<string, unknown>; area?: string }
  | { do: 'change'; kind: FileKind; id: string; revision: number; content: Record<string, unknown> }
  | { do: 'take_out'; kind: FileKind; id: string; revision: number }

/** `revisionOf`: which text of an entry the person had in front of them. */
export function sentOf(nets: readonly Net[], revisionOf: (key: string) => number): Sent[] {
  const ORDER = { make: 0, change: 1, take_out: 2 }
  const line = ({ key, before, after }: Net): Sent => {
    const { kind, id } = (after ?? before) as MapText
    if (!after) return { do: 'take_out', kind, id, revision: revisionOf(key) }
    const content = { ...after.content }
    return before ? { do: 'change', kind, id, revision: revisionOf(key), content } : { do: 'make', kind, id, content, ...(after.area !== null && { area: after.area }) }
  }
  return nets.map(line).sort((one, other) => ORDER[one.do] - ORDER[other.do])
}
