/**
 * Before anything reads the address (`main.tsx`): a link that a chat or a mail changed is mended (`sent-link.ts`), and whoever had to sign in
 * first comes to the place in the document that the link names (`kept-hash.ts`).
 */
import { withKeptHash } from './kept-hash'
import { mendedAddress } from './sent-link'

export function mendAddress(win: Pick<Window, 'location' | 'history'> = window): void {
  const { pathname, search, hash } = win.location
  const now = `${pathname}${search}${hash}`
  const meant = withKeptHash(mendedAddress(win.location) ?? now)
  if (meant !== now) win.history.replaceState(win.history.state, '', meant)
}

if (typeof window !== 'undefined') mendAddress()
