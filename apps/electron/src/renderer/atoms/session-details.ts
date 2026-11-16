/**
 * The session details panel beside the chat: its background tasks; and its Plan (the agent's
 * to-do list) in a column of its own. The folder is in the composer's toolbar, the context is the
 * ring beside the permission chip and changed files are in each turn's changes card, so the panel
 * has no rows for them and shows only while it has a task (or, on a narrow page, a plan) to list.
 * One choice for every chat, open by default, toggled from the chat header. (The `-v3` key opens
 * it again for everyone the `-v2` default had closed.)
 */
import { atom } from 'jotai'
import { atomWithStorage } from 'jotai/utils'

export const sessionDetailsOpenAtom = atomWithStorage<boolean>('nexgile-session-details-open-v3', true)

/**
 * Plan columns closed with their ×, per session: the plan as it was then. A plan that changes
 * (the agent writes a new to-do list) opens the column again, as in Claude Code.
 */
export const closedPlansAtom = atom<Record<string, string>>({})

/** Event the panel sends to show a background task's output in the chat's overlay (ChatDisplay) */
export const OPEN_TASK_OUTPUT_EVENT = 'craft:open-task-output'
