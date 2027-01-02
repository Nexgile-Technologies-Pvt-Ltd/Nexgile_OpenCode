/** The phones of a cloud workspace for the apps that it builds (MCH-8), as the runner tells them; null while it has none. */
import { atom } from 'jotai'
import type { PhonesState } from '@nexgile/shared/protocol'

export const workspacePhonesAtom = atom<PhonesState | null>(null)
