/** Why an event has no values any more: for the pages, which say it in other words. */
import { eventsThatLeft } from '@nexgile/agent-runtime/store'
import type { Runtime } from '../runtime.ts'

/** `left`: the terms of a system do not allow to keep them. `deleted`: the personal data of the case was deleted. */
export async function whyWithout({ store }: Pick<Runtime, 'store'>, area: string, runId: string, number: number): Promise<'left' | 'deleted'> {
  return (await store.inArea(area, (tx) => eventsThatLeft(tx, runId, [number]), 'runs.without_values')).has(number) ? 'left' : 'deleted'
}
