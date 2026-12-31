/** The screen of a cloud workspace for programs that are no web page (MCH-7), as the runner tells it; null without one. */
import { atom } from 'jotai'
import type { ScreenState } from '@nexgile/shared/protocol'

export const workspaceScreenAtom = atom<ScreenState | null>(null)
