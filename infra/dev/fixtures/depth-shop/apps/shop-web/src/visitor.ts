import { newToken } from '../../../packages/common/src/ids.ts'
import { cookie, cookiesOf, goTo } from '../../../packages/pages/src/forms.ts'
import type { Services } from './services.ts'

export interface Customer {
  id: string
  email: string
  name: string
  address: Record<'name' | 'street' | 'postcode' | 'town', string> | null
}

/** Who looks at the page. Somebody who did not sign in has a basket too. */
export interface Visitor {
  basketId: string
  customer: Customer | null
  session: string | null
  /** A cookie to set, for somebody who is here for the first time. */
  newCookie: string | null
}

const BASKET_COOKIE = 'basket'
const SESSION_COOKIE = 'session'
const BASKET_COOKIE_DAYS = 365

export const sessionCookie = (token: string): string => cookie(SESSION_COOKIE, token, token ? 21 : 0)

export async function visitorOf(request: Request, { accounts }: Services): Promise<Visitor> {
  const cookies = cookiesOf(request)
  const session = cookies[SESSION_COOKIE] ?? null
  const customer = session ? await accounts.ask<Customer>('GET', '/me', undefined, { 'x-session': session }).catch(() => null) : null
  if (customer) return { basketId: customer.id, customer, session, newCookie: null }
  const known = cookies[BASKET_COOKIE]
  const basketId = known ?? `visitor-${newToken()}`
  return { basketId, customer: null, session: null, newCookie: known ? null : cookie(BASKET_COOKIE, basketId, BASKET_COOKIE_DAYS) }
}

export const asCustomer = (customer: Customer): Record<string, string> => ({ 'x-customer-id': customer.id })

/** The pages for customers only. After the sign-in the person comes back to where they were. */
export const toSignIn = (url: URL): Response => goTo(`/sign-in?back=${encodeURIComponent(url.pathname)}`, 'Please sign in first.')
