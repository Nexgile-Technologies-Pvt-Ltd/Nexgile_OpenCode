/** A page that a model or somebody else wrote, for a frame of the Console: it runs nothing, reaches nothing, and has no address of its own (docs/agents/sheets.md, "Pages"). */
import { PAGE_POLICY } from '@nexgile/agent-runtime/sheets'
import { savedAs } from '../inbox/given-file.ts'

/** What a route of such a page sends: a page for a frame, and for a window of its own a file. */
export const CLOSED_PAGE: readonly string[] = ['text/html', 'application/octet-stream']

/**
 * `name`: whoever opens the address by itself saves the page under it, because in a window of its own its words would stand under the address of the
 * Console. It is not called a page then: not every browser saves what it can show.
 */
export function closedPage(request: Request, html: string, name: string): Response {
  const isFrame = ['iframe', 'empty', null].includes(request.headers.get('sec-fetch-dest'))
  return new Response(html, { headers: { ...(isFrame ? { 'content-type': 'text/html; charset=utf-8' } : savedAs(name)), 'content-security-policy': PAGE_POLICY, 'cross-origin-resource-policy': 'same-origin' } })
}
