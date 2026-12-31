/**
 * How people sign in at a copy of a hosted Runtime that they look at (RDY-7). The copy has an address of its own, and the customer's sign-in service knows only that of the Runtime: nobody has to write another one down there. So the service
 * sends them back to the Runtime, with a word in front of `state` that names the copy, and the door of the Runtime sends them on. The rest of the sign-in is that of the copy: its own cookie, its own `state`, its own proof.
 */
import { SIGN_IN_BACK } from '../settings.ts'
import type { Shown } from '../table.ts'

const MARK = /^look_([a-z0-9]{20})_(.+)$/s

/** The answer of the copy sends somebody to the sign-in service. */
export function signsInBeside(headers: Headers, label: string): void {
  const to = URL.parse(headers.get('location') ?? '')
  const state = to?.searchParams.get('state')
  if (!to || !state || !to.searchParams.get('redirect_uri')?.endsWith(SIGN_IN_BACK)) return
  to.searchParams.set('state', `look_${label}_${state}`)
  headers.set('location', to.href)
}

/** Somebody comes back from the sign-in service to the address of the Runtime: for which copy, and with what. */
export function besideOf(url: URL): { label: string; path: string } | null {
  if (!url.pathname.endsWith(SIGN_IN_BACK)) return null
  const [, label, state] = MARK.exec(url.searchParams.get('state') ?? '') ?? []
  if (!label || !state) return null
  const query = new URLSearchParams(url.searchParams)
  query.set('state', state)
  return { label, path: `${url.pathname}?${query}` }
}

/** Only to a copy of this same Runtime. */
export const isForBeside = (copy: Shown, one: Shown): boolean => copy.isCopy && copy.id === one.id
