/**
 * The items of the shell's Help menu (OPS-04 step 9), from the build's public variables. OPS-09 adds "Report a
 * problem" here; OPS-10's launch status reads the same variables.
 *
 * - "Service status" (`web.help.status`): `NEXGILE_WEB_PUBLIC_STATUS_URL`, set per environment in OPS-03's
 *   `infra/deploy/web-env/<env>.json` and unset in the local stack. Absent while the variable is unset, empty or not a
 *   safe address: only `https:` (and `http:` to this machine, for a local status page) is linked, never `javascript:`,
 *   `data:` or a relative path.
 * - "Send feedback" (`web.beta.feedback`, OPS-10 step 9): `NEXGILE_WEB_PUBLIC_FEEDBACK_URL`, only while the beta
 *   allow-list is on (`cloud.beta_allowlist`, beta.ts) and the variable is a safe address: https (http to this machine)
 *   or a `mailto:` with one address.
 * - "Terms and privacy" (`web.legal.links.menu`, OPS-14): always, last; `/legal/terms`, whose page links the other
 *   legal pages.
 */
import { LEGAL_MENU_HREF } from '../legal/links'

export interface HelpLink {
  id: 'status' | 'feedback' | 'legal'
  /** i18n key of the item's label. */
  labelKey: 'web.help.status' | 'web.beta.feedback' | 'web.legal.links.menu'
  href: string
}

/** The build variables the Help menu reads. */
export interface HelpEnv {
  NEXGILE_WEB_PUBLIC_STATUS_URL?: string
  NEXGILE_WEB_PUBLIC_FEEDBACK_URL?: string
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
 * `env` is the build's `import.meta.env`; a bundle built without Vite may have none, and then only the legal item shows.
 * `state.beta`: the beta allow-list is on for the person, which shows the feedback item when the build has its address.
 */
export function helpLinks(env: HelpEnv | undefined, state: HelpState = {}): HelpLink[] {
  const links: HelpLink[] = []
  const status = safeExternalUrl(env?.NEXGILE_WEB_PUBLIC_STATUS_URL)
  if (status) links.push({ id: 'status', labelKey: 'web.help.status', href: status })
  const feedback = state.beta ? safeFeedbackUrl(env?.NEXGILE_WEB_PUBLIC_FEEDBACK_URL) : null
  if (feedback) links.push({ id: 'feedback', labelKey: 'web.beta.feedback', href: feedback })
  links.push({ id: 'legal', labelKey: 'web.legal.links.menu', href: LEGAL_MENU_HREF })
  return links
}
