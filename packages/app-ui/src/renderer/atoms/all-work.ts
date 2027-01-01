/** The list of all work (CLI-8) as this window of the desktop app has it. */
import { atom } from 'jotai'
import { NO_WORK, type WorkList } from '@nexgile/shared/all-work/change'

export const allWorkAtom = atom<WorkList>(NO_WORK)

/** Counts up each time somebody asks for the next one that waits. */
export const nextWaitingAskedAtom = atom(0)
