import { CodedError } from '@nexgile/shared/protocol'
import { sameSaved } from '@nexgile/shared/utils/same-saved'

/**
 * Two people change the same thing, and the second one's save would take the first one's words away without a word. A
 * save may say what the person began from (`basedOn`); when something else is stored by now it is refused, and the page
 * shows both. Without `basedOn` (an older page, a program) it is saved as before.
 */
export function refuseIfChangedSince(stored: unknown, basedOn: unknown): void {
  if (basedOn === undefined || basedOn === null || sameSaved(stored, basedOn)) return
  throw new CodedError('CHANGED_MEANWHILE', 'This was changed while you were typing. Nothing was saved. Look at the newer version, then save again.')
}
