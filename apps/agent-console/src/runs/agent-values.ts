/** What the agents of a run have given, field by field, and what actions were asked for with: the page about a scan shows where it stands there. */
import { type Value, valuesIn } from '../files/recognised.ts'
import { nameIn, type RunEventView } from './types.ts'
import type { Words } from './words.ts'

/** The kinds of steps whose result an agent gives. */
const AGENTS: ReadonlySet<string> = new Set(['agent', 'improve', 'plan', 'computer', 'workbench'])

export function valuesOfAgents(events: readonly RunEventView[], words: Words): Value[] {
  const agents = new Set<string>()
  const found: Value[] = []
  const add = (of: string, value: unknown): void => void found.push(...valuesIn(value, (way) => [of, ...way].join(' › ')))
  for (const { event, values } of events) {
    if (event.type === 'step.started' && AGENTS.has(event.kind)) agents.add(event.step)
    if (values !== 'shown') continue
    if (event.type === 'step.finished' && event.result === 'done' && agents.has(event.step)) add(words.stepTitle(event.step), event.output)
    if (event.type === 'action.asked') add(nameIn(words.names.tools, `${event.tool.kind}:${event.tool.id}`) ?? event.tool.id, event.input)
  }
  return found
}
