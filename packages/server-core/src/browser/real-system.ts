/**
 * DBR-10: addresses that the browser of one session must not open, because people marked them as the real system of a
 * program that the agent goes through (`handlers/rpc/spec-test-execution.ts`, docs/specs/lost-programs.md).
 *
 * The browser asks {@link realSystemRefusal} for every page and every frame, before the site rules: a marked address is
 * refused as a blocked site is, and whoever set the guard is told, so that the turn stops. What a page loads besides pages
 * (its calls, its pictures) is not looked at here.
 */
import { markedAddress } from '@nexgile/spec-model/program-screens'
import type { SitePolicyDecision } from '@nexgile/shared/config/browser-site-policy'

interface Guard {
  marks: readonly string[]
  reached: () => void
}

const guards = new Map<string, Guard>()

export function guardRealSystem(sessionId: string, marks: readonly string[], reached: () => void): void {
  guards.set(sessionId, { marks, reached })
}

export function clearRealSystem(sessionId: string): void {
  guards.delete(sessionId)
}

/** The refusal of a marked address, or null when the session has no guard or may open the page. */
export function realSystemRefusal(sessionId: string | null | undefined, address: string): Exclude<SitePolicyDecision, { allowed: true }> | null {
  const guard = sessionId ? guards.get(sessionId) : undefined
  const mark = guard && /^https?:/i.test(address) ? markedAddress(address, guard.marks) : null
  if (!guard || mark === null) return null
  guard.reached()
  let host = ''
  try {
    host = new URL(address).hostname.toLowerCase()
  } catch {
    // markedAddress read it, so it is one
  }
  return { allowed: false, reason: 'blocked', rule: mark, host, message: `${host} is marked as the real system. This session goes through a test system only, so it stops here.` }
}
