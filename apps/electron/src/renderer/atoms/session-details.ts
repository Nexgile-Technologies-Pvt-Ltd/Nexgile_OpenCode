/**
 * The session details panel beside the chat, as Claude Code shows one: the chat's folder, the
 * context it uses, its background tasks and the files it made or changed; and its Plan (the
 * agent's to-do list) in a column of its own. One choice for every chat (open by default, as in
 * Claude Code), toggled from the chat header.
 */
import { atom } from 'jotai'
import { atomWithStorage } from 'jotai/utils'

export const sessionDetailsOpenAtom = atomWithStorage<boolean>('nexgile-session-details-open', true)

/**
 * Plan columns closed with their ×, per session: the plan as it was then. A plan that changes
 * (the agent writes a new to-do list) opens the column again, as in Claude Code.
 */
export const closedPlansAtom = atom<Record<string, string>>({})

/** Event the panel sends to show a background task's output in the chat's overlay (ChatDisplay) */
export const OPEN_TASK_OUTPUT_EVENT = 'craft:open-task-output'
