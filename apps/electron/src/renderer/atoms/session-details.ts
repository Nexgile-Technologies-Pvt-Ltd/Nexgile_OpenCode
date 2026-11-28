/**
 * The session details panel beside the chat: its Plan (the agent's to-do list) and its background
 * tasks. The folder is in the composer's toolbar, the context is the ring beside the permission chip
 * and changed files are in each turn's changes card, so the panel has no rows for them. One choice
 * for every chat, open by default, toggled from the chat header at any width. (The `-v3` key opens
 * it again for everyone the `-v2` default had closed.)
 */
import { atomWithStorage } from 'jotai/utils'

export const sessionDetailsOpenAtom = atomWithStorage<boolean>('nexgile-session-details-open-v3', true)

/** Event the panel sends to show a background task's output in the chat's overlay (ChatDisplay) */
export const OPEN_TASK_OUTPUT_EVENT = 'craft:open-task-output'
