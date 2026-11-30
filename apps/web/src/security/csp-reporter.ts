/**
 * Policy violation reports (WEB-10 step 10).
 *
 * The page listens for `securitypolicyviolation` and sends one crash-reporter event per directive
 * and blocked origin per page load, at most 20 in all, so a policy that blocks a needed source shows
 * up in the error tracker within one page load without logging any content:
 *
 * - the event is a `CspViolationError` (name `csp_violation`) with the tags `area: 'security'`,
 *   `directive` (the effective directive, such as `script-src-elem`) and `blocked_origin`; the
 *   reporter adds `release` (and `route`) to every event;
 * - the blocked address is cut to its origin (`https://cdn.example`); a keyword stays as the browser
 *   gives it (`inline`, `eval`, `wasm-eval`, `trusted-types-policy`), and an address without an origin
 *   becomes its scheme (`data`, `blob`, `about`);
 * - nothing else of the violation leaves the page: not the sample (the first characters of the
 *   refused code), the source file, the line or the document's address.
 *
 * Reports go only where the crash reporter sends them (a Sentry DSN set at build time and the
 * person's yes, WEB-02); without them nothing leaves the page. No `report-to` endpoint: no server
 * offers one yet (follow-up with OPS-04).
 */
import type { CrashReporter } from '@/host/types'

/** At most this many events per page load. */
export const MAX_CSP_EVENTS_PER_PAGE = 20

/** The crash reporter's event for one directive and blocked origin. */
export class CspViolationError extends Error {
  constructor(directive: string, blockedOrigin: string) {
    super(`The page's Content-Security-Policy refused ${blockedOrigin} (${directive})`)
    this.name = 'csp_violation'
  }
}

/** The fields of a `SecurityPolicyViolationEvent` this reporter reads. */
export interface ViolationLike {
  effectiveDirective?: string
  violatedDirective?: string
  blockedURI?: string
  disposition?: string
}

/** The keywords browsers put in `blockedURI` for what has no address. */
const KEYWORDS = new Set(['inline', 'eval', 'wasm-eval', 'trusted-types-policy', 'trusted-types-sink', 'self'])

/** `blockedURI` reduced to what may leave the page: an origin, a keyword or a scheme. */
export function blockedOriginOf(blockedURI: string | undefined): string {
  const value = (blockedURI ?? '').trim()
  if (!value) return 'none'
  if (KEYWORDS.has(value.toLowerCase())) return value.toLowerCase()
  try {
    const url = new URL(value)
    if (url.origin && url.origin !== 'null') return url.origin
    return url.protocol.replace(/:$/, '')
  } catch {
    // Firefox and Chromium give `data` or `blob` alone for those schemes
    const scheme = /^([a-z][a-z0-9+.-]*)(?::|$)/i.exec(value)?.[1]
    return scheme ? scheme.toLowerCase() : 'unknown'
  }
}

/** The directive a violation names (`script-src-elem`, `frame-src`, …), without its sources. */
export function directiveOf(violation: ViolationLike): string {
  const raw = (violation.effectiveDirective || violation.violatedDirective || 'unknown').trim()
  return raw.split(/\s+/)[0]!.toLowerCase()
}

export interface CspReporterOptions {
  crash: Pick<CrashReporter, 'captureException'>
  /** Where to listen (default: the page's document). */
  target?: Pick<EventTarget, 'addEventListener' | 'removeEventListener'>
}

/**
 * Starts reporting; returns the function that stops it. A page load calls it once (the web entry);
 * the counts start again with each page load.
 */
export function installCspReporter(options: CspReporterOptions): () => void {
  const target = options.target ?? (typeof document === 'undefined' ? undefined : document)
  if (!target) return () => {}
  const seen = new Set<string>()
  const listener = (event: Event) => {
    const violation = event as unknown as ViolationLike
    // A report-only policy (none today) is not a refusal
    if (violation.disposition === 'report') return
    if (seen.size >= MAX_CSP_EVENTS_PER_PAGE) return
    const directive = directiveOf(violation)
    const blockedOrigin = blockedOriginOf(violation.blockedURI)
    const key = `${directive} ${blockedOrigin}`
    if (seen.has(key)) return
    seen.add(key)
    try {
      options.crash.captureException(new CspViolationError(directive, blockedOrigin), {
        tags: { area: 'security', directive, blocked_origin: blockedOrigin },
      })
    } catch {
      // The crash reporter must never break the page
    }
  }
  target.addEventListener('securitypolicyviolation', listener, true)
  return () => target.removeEventListener('securitypolicyviolation', listener, true)
}
