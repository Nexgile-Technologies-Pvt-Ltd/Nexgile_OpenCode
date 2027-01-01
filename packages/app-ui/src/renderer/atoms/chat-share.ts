/** SHW-4: the chat beside which the panel "Share this chat" is open. */
import { atom } from 'jotai'

export const chatSharePaneAtom = atom<string | null>(null)
