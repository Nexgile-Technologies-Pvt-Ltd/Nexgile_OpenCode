/** The picture on which a run stands: that of its workflow, or what can be told from its record when its release is gone. */
import { type Picture, pictureOf } from '@nexgile/agent-picture'
import type { RunIndex } from '../run-index.ts'
import { placeOf, type Words } from '../words.ts'
import { stepInWorkflow } from './run-times.ts'

interface FromRecord {
  id: string
  title: string
  kind: string
  steps?: FromRecord[]
}

/** `workflow`: as `runs.picture` gives it, or null. */
export function pictureOfRun(workflow: object | null, id: string, index: RunIndex, words: Words): Picture {
  return pictureOf('', workflow ?? { id, title: words.names.workflows[id] ?? id, steps: stepsFromRecord(index, words) })
}

/** The steps that the run came to, in the order in which they began, those of a loop inside of it. Branches are not known: they stand below each other. */
function stepsFromRecord(index: RunIndex, words: Words): FromRecord[] {
  const top: FromRecord[] = []
  const known = new Map<string, FromRecord>()
  for (const { key, kind, holder } of index.steps.values()) {
    if (stepInWorkflow(key) !== key) continue
    const { id } = placeOf(key)
    if (known.has(id)) continue
    const step: FromRecord = { id, title: words.stepTitle(key), kind, ...((kind === 'each' || kind === 'repeat') && { steps: [] }) }
    known.set(id, step)
    const around = holder === null ? undefined : known.get(placeOf(holder).id)?.steps
    ;(around ?? top).push(step)
  }
  return top
}
