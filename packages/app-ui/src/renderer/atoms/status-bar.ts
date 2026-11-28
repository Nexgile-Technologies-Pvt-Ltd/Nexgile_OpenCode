/**
 * Whether the status bar along the bottom of the window is shown (View > Toggle Status Bar).
 */

import { atomWithStorage } from 'jotai/utils'

export const statusBarVisibleAtom = atomWithStorage<boolean>('nexgile-status-bar-visible', true)
