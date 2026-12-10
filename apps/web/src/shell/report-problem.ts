/**
 * The Help menu's "Report a problem" (OPS-09 step 6): an email draft (`mailto:`) to the support address, the build's
 * `NEXGILE_WEB_PUBLIC_SUPPORT_EMAIL` (`help-links.ts` hides the item while it is unset or not one plain address).
 *
 * The draft holds only what helps support find what happened, and nothing the person wrote or worked on:
 *
 * - the organisation id of the current page (`/o/<slug>/…`, read from the person's own memberships; none when the
 *   person is not a member or the page is not an organisation's);
 * - the workspace id of the current page (`/o/<slug>/agents/w/<id>…`);
 * - the tab's last request id (`last-request-id.ts`), which finds the failed answer's log line;
 * - the browser's user agent and the web build's version (`NEXGILE_WEB_PUBLIC_RELEASE`, `dev` when unset).
 *
 * Never the page's address (a Specs path names projects and documents), message text, a file or a thread's content.
 *
 * Every value is URL-encoded inside the `body` field, so a value holding `&`, `?`, `=`, `#`, `%` or a line break cannot
 * end the body, add a recipient (`to`, `cc`, `bcc`) or add a header to the draft. Control characters in a value
 * (line breaks among them) also become spaces, so each value stays on its own line and cannot add a line of its own to
 * the text support reads. Each value is cut to 256 characters, which keeps the address well under the length mail
 * clients accept. A help-desk form with prefilled fields can replace the draft once the help-desk tool is chosen.
 */
import { supportAddress } from './help-links'
import { matchPattern } from './router'

/** The values the draft may hold; a missing one leaves its line out. */
export interface ReportContext {
  orgId?: string | null
  workspaceId?: string | null
  requestId?: string | null
  userAgent?: string | null
  release?: string | null
}

/** The i18n keys of the draft's text, all under `web.help.report.*`. */
export const REPORT_KEYS = {
  subject: 'web.help.report.subject',
  intro: 'web.help.report.intro',
  details: 'web.help.report.details',
  orgId: 'web.help.report.orgId',
  workspaceId: 'web.help.report.workspaceId',
  requestId: 'web.help.report.requestId',
  userAgent: 'web.help.report.userAgent',
  release: 'web.help.report.release',
} as const

type Translate = (key: string, values?: Record<string, string>) => string

/** Longest value the draft carries. */
export const MAX_VALUE_LENGTH = 256

/** `value` on one line, without control characters, cut to `MAX_VALUE_LENGTH`; null when nothing is left. */
export function draftValue(value: string | null | undefined): string | null {
  if (typeof value !== 'string') return null
  const text = value.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, ' ').trim()
  return text ? text.slice(0, MAX_VALUE_LENGTH) : null
}

/** The organisation and workspace ids of `pathname`, from the person's memberships (`orgIdOf` gives an id or none). */
export function routeIds(pathname: string, orgIdOf: (slug: string) => string | undefined): Pick<ReportContext, 'orgId' | 'workspaceId'> {
  const org = matchPattern('/o/:orgSlug/*', pathname)
  if (!org?.orgSlug) return {}
  const orgId = orgIdOf(org.orgSlug)
  const workspace = matchPattern('/o/:orgSlug/agents/w/:workspaceId/*', pathname)
  return {
    ...(orgId ? { orgId } : {}),
    ...(workspace?.workspaceId ? { workspaceId: workspace.workspaceId } : {}),
  }
}

/** The draft's body text: a line asking what happened, then one line per value the context has. */
export function reportBody(context: ReportContext, t: Translate): string {
  const lines: string[] = [t(REPORT_KEYS.intro), '', '', '', '--', t(REPORT_KEYS.details)]
  for (const field of ['orgId', 'workspaceId', 'requestId', 'userAgent', 'release'] as const) {
    const value = draftValue(context[field])
    // The label, then the value as it is: a value never goes through i18next's interpolation
    if (value) lines.push(`${t(REPORT_KEYS[field])}: ${value}`)
  }
  // RFC 6068: line breaks in a mailto body are CRLF
  return lines.join('\r\n')
}

/**
 * The `mailto:` address of the draft to `address` (one plain address, with or without `mailto:`, as `help-links.ts`
 * accepts it), or null when `address` is not one.
 */
export function reportProblemHref(address: string, context: ReportContext, t: Translate): string | null {
  const to = supportAddress(address)
  if (!to) return null
  const subject = encodeURIComponent(t(REPORT_KEYS.subject, { product: t('web.shell.productName') }))
  const body = encodeURIComponent(reportBody(context, t))
  return `mailto:${to}?subject=${subject}&body=${body}`
}
