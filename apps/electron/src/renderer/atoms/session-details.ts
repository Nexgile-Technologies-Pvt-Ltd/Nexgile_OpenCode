/**
 * The session details panel beside the chat: the chat's folder, the context it uses, its
 * background tasks and the files it made or changed; and its Plan (the agent's to-do list) in a
 * column of its own. One choice for every chat, toggled from the chat header. Closed by default:
 * the folder is in the composer's toolbar and the context is the ring beside the permission
 * chip, so the chat keeps its width. (The `-v2` key closes it once for everyone who had it open
 * under the old default.)
 */
import { atom } from 'jotai'
import { atomWithStorage } from 'jotai/utils'

export const sessionDetailsOpenAtom = atomWithStorage<boolean>('nexgile-session-details-open-v2', false)

/**
 * Plan columns closed with their ×, per session: the plan as it was then. A plan that changes
 * (the agent writes a new to-do list) opens the column again, as in Claude Code.
 */
export const closedPlansAtom = atom<Record<string, string>>({})

/** Event the panel sends to show a background task's output in the chat's overlay (ChatDisplay) */
export const OPEN_TASK_OUTPUT_EVENT = 'craft:open-task-output'
