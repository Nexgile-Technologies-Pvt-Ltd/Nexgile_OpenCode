/** WIS-6: the chat beside which "Look back" is open. */
import { atom } from 'jotai'

export const lookBackPaneAtom = atom<string | null>(null)
