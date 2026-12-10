/**
 * The items of the shell's Help menu (OPS-04 step 9), from the build's public variables, in this order. OPS-10's launch
 * status reads the same variables.
 *
 * - "Documentation" (`web.help.documentation`, OPS-09): always, first; the Cloud and Specs help page
 *   (`cloud-help.md`) on the docs site, `getNexgileDocsUrl()` (`https://code.nexgile.com/docs/cloud-help`). The web app
 *   has no bundled copy of the help pages.
 * - "Service status" (`web.help.status`): `NEXGILE_WEB_PUBLIC_STATUS_URL`, set per environment in OPS-03's
 *   `infra/deploy/web-env/<env>.json` and unset in the local stack. Absent while the variable is unset, empty or not a
 *   safe address: only `https:` (and `http:` to this machine, for a local status page) is linked, never `javascript:`,
 *   `data:` or a relative path.
 * - "Report a problem" (`web.help.reportProblem`, OPS-09 step 6): `NEXGILE_WEB_PUBLIC_SUPPORT_EMAIL`, one plain address
 *   (a `mailto:` before it is allowed). Absent while it is unset or anything else, so a value cannot carry a second
 *   recipient or a header. `href` is `mailto:<address>`; the menu fills the draft when it opens (`report-problem.ts`).
 * - "Send feedback" (`web.beta.feedback`, OPS-10 step 9): `NEXGILE_WEB_PUBLIC_FEEDBACK_URL`, only while the beta
 *   allow-list is on (`cloud.beta_allowlist`, beta.ts) and the variable is a safe address: https (http to this machine)
 *   or a `mailto:` with one address.
 * - "Terms and privacy" (`web.legal.links.menu`, OPS-14): always, last; `/legal/terms`, whose page links the other
 *   legal pages.
 */
import { getDocPageUrl } from '@nexgile/shared/docs/doc-links'
import { LEGAL_MENU_HREF } from '../legal/links'

export interface HelpLink {
  id: 'documentation' | 'status' | 'report' | 'feedback' | 'legal'
  /** i18n key of the item's label. */
  labelKey: 'web.help.documentation' | 'web.help.status' | 'web.help.reportProblem' | 'web.beta.feedback' | 'web.legal.links.menu'
  href: string
}

/** The help page "Documentation" opens (`packages/agent-resources/resources/docs/cloud-help.md`). */
export const HELP_DOCS_PAGE = 'cloud-help'

/** The build variables the Help menu reads. */
export interface HelpEnv {
  NEXGILE_WEB_PUBLIC_STATUS_URL?: string
  NEXGILE_WEB_PUBLIC_FEEDBACK_URL?: string
  NEXGILE_WEB_PUBLIC_SUPPORT_EMAIL?: string
}

/** What the Help menu knows besides the build: whether the beta allow-list is on for the person (beta.ts). */
export interface HelpState {
  beta?: boolean
}

const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]'])

/** `value` as an absolute https address (or http to this machine), or null. */
export function safeExternalUrl(value: string | undefined): string | null {
  const text = value?.trim()
  if (!text) return null
  let url: URL
  try {
    url = new URL(text)
  } catch {
    return null
  }
  if (url.username || url.password) return null
  if (url.protocol === 'https:') return url.href
  if (url.protocol === 'http:' && LOOPBACK.has(url.hostname)) return url.href
  return null
}

/** One plain address: no headers (`?`, `&`, `=`), no second recipient, no escapes. */
const MAILBOX = /^[A-Za-z0-9._+-]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+$/

/** The support address: one plain address (`support@nexgile.com`, or `mailto:support@nexgile.com`), or null. */
export function supportAddress(value: string | undefined): string | null {
  const text = value?.trim().replace(/^mailto:/i, '')
  return text && MAILBOX.test(text) ? text : null
}

/** The feedback address: a safe web address (as `safeExternalUrl`), or `mailto:` with one plain address and no extras. */
export function safeFeedbackUrl(value: string | undefined): string | null {
  const text = value?.trim()
  if (!text) return null
  if (/^mailto:/i.test(text)) {
    const address = text.slice('mailto:'.length)
    return MAILBOX.test(address) ? `mailto:${address}` : null
  }
  return safeExternalUrl(text)
}

/**
 * `env` is the build's `import.meta.env`; a bundle built without Vite may have none, and then only "Documentation" and
 * the legal item show.
 * `state.beta`: the beta allow-list is on for the person, which shows the feedback item when the build has its address.
 */
export function helpLinks(env: HelpEnv | undefined, state: HelpState = {}): HelpLink[] {
  const links: HelpLink[] = [{ id: 'documentation', labelKey: 'web.help.documentation', href: getDocPageUrl(HELP_DOCS_PAGE) }]
  const status = safeExternalUrl(env?.NEXGILE_WEB_PUBLIC_STATUS_URL)
  if (status) links.push({ id: 'status', labelKey: 'web.help.status', href: status })
  const support = supportAddress(env?.NEXGILE_WEB_PUBLIC_SUPPORT_EMAIL)
  if (support) links.push({ id: 'report', labelKey: 'web.help.reportProblem', href: `mailto:${support}` })
  const feedback = state.beta ? safeFeedbackUrl(env?.NEXGILE_WEB_PUBLIC_FEEDBACK_URL) : null
  if (feedback) links.push({ id: 'feedback', labelKey: 'web.beta.feedback', href: feedback })
  links.push({ id: 'legal', labelKey: 'web.legal.links.menu', href: LEGAL_MENU_HREF })
  return links
}
