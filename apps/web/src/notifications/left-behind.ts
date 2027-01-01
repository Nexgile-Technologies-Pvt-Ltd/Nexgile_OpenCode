/**
 * Something that a person pressed and did not wait for: they are on another page when the answer says no, and what would say it there is gone. So the corner says it, until
 * they close it, with the way back. What was done needs no word.
 */
import { addressNow, navigateShell, visitNow } from '../shell/router'
import { withRequestToasts } from './request-toasts'

const told = new WeakSet<object>()

/** For whoever says it themselves wherever the person is. */
export function isTold(error: unknown): void {
  if (typeof error === 'object' && error !== null) told.add(error)
}

/** Somebody has said it, or says it now. */
export const wasTold = (error: unknown): boolean => typeof error === 'object' && error !== null && told.has(error)

/** Where something was pressed. `isMissed`, later and with the error: nobody would hear of it, because the person has left the page and nothing has said it yet.
 * Whoever came back has the page anew, without what they pressed. */
export interface Pressed {
  to: string
  /** The heading of that page. */
  page: string
  isMissed(error: unknown): boolean
}

/** Called at the press. */
export function pressedHere(): Pressed {
  // a test of the code alone has no page
  if (typeof document === 'undefined') return { to: '', page: '', isMissed: () => false }
  const visit = visitNow()
  return {
    to: addressNow(),
    page: document.querySelector('main h1')?.textContent ?? '',
    isMissed: (error) => visitNow() !== visit && !wasTold(error),
  }
}

/** `title`: what was pressed, such as "Not done: Delete test case." `why`: the words of its page. */
export function tellMissed({ title, why, open, to }: { title: string; why: string; open: string; to: string }): void {
  withRequestToasts((toast) => {
    toast.error(title, { className: 'web-request-error', closeButton: true, duration: Infinity, description: why, action: { label: open, onClick: () => navigateShell(to) } })
  })
}
