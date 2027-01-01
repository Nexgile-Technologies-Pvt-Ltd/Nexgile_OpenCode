/** Who looks at the company map, out of a request (CMP-1). */
import { isServiceToken, memberIdOf } from '../authz/authorize.ts'
import type { RequestContext } from '../http/context.ts'
import type { Viewer } from './access.ts'

/** Who asks, and for whom: a token acts for its person, a token of a service for nobody. */
export function viewerOf(ctx: RequestContext): Viewer {
  ctx.responseHeaders.set('Cache-Control', 'no-store')
  if (!ctx.org) throw new Error('this route is about no organisation')
  return { userId: isServiceToken(ctx.principal) ? null : memberIdOf(ctx.principal), standing: ctx.org.standing, isPerson: ctx.principal.kind === 'user' }
}
