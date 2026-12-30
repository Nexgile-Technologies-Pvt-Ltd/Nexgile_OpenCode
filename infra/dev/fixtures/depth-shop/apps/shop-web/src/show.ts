import { page } from '../../../packages/pages/src/layout.ts'
import type { Html } from '../../../packages/pages/src/html.ts'
import type { Visitor } from './visitor.ts'

/** A page of the shop, with its menu and the message that the page before left. */
export function show(url: URL, visitor: Visitor, title: string, body: Html, message: string | null = url.searchParams.get('message'), status = 200): Response {
  const menu: Array<readonly [string, string]> = [['Plants and tools', '/'], ['Basket', '/basket'], ...(visitor.customer ? [['My orders', '/orders'], ['My account', '/account']] as const : [['Sign in', '/sign-in']] as const)]
  const answer = page({ title, menu, message, body }, status)
  if (visitor.newCookie) answer.headers.append('set-cookie', visitor.newCookie)
  return answer
}
