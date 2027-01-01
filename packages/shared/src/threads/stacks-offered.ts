/**
 * Whether coordinators get `stack_threads` (PRQ-10): the host says it with `setStacksHost`. Apart from the work in packages/server-core/src/threads, because the
 * tool lists of both backends ask.
 */
import { invalidateToolLists } from '../code-graph/index.ts'

/** Asked at each tool list, so that it follows the switch; null where no threads run. */
let host: (() => boolean) | null = null

export function setStacksHost(isOn: (() => boolean) | null): void {
  host = isOn
  invalidateToolLists()
}

export function areStacksOffered(): boolean {
  return host?.() === true
}
