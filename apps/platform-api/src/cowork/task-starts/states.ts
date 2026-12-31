/** AUT-1: how the state of a message goes on. */
import type { TASK_RUN_STATES } from '@nexgile/platform-client'

export type StartedState = (typeof TASK_RUN_STATES)[number]

/** A run in one of these goes no further by itself. A person can wake its thread again: then it is heard of again. */
const ENDS: ReadonlySet<string> = new Set<StartedState>(['finished', 'failed', 'stopped'])
export const isOver = (state: string): boolean => ENDS.has(state)
