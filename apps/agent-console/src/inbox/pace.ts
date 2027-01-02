/**
 * Whoever says yes ten times in a row, each within three seconds, has hardly read them, and the page tells them so, once (docs/agents/approvals.md, "A rule that asks too often").
 * This is known in the open page alone, until it is closed or loaded again: nothing of it is stored or sent, and nobody else is told.
 */
import { withLateTexts } from '../i18n/index.ts'

const WITHIN_MS = 3000
const IN_A_ROW = 10

export function paceOf() {
  let row = 0
  let isTold = false
  return {
    /** A yes was taken. `after`: how long its buttons had stood there. */
    yes(after: number): void {
      row = after < WITHIN_MS ? row + 1 : 0
    },
    /** They said something else, or looked longer: the row begins anew. */
    other(): void {
      row = 0
    },
    /** Whether to tell them now. True once. */
    tells(): boolean {
      if (isTold || row < IN_A_ROW) return false
      isTold = true
      return true
    },
  }
}

export const pace = paceOf()

export const TOO_FAST = { path: 'inbox/fast', load: async () => (await withLateTexts(import('./pages/TooFast.tsx'), 'inbox.fast', 'inbox.list')).TooFast }
