/**
 * The items of the shell's Help menu (OPS-04 step 9), from the build's public variables. OPS-09 adds "Report a
 * problem" here; OPS-10's launch status reads the same variables.
 *
 * - "Service status" (`web.help.status`): `NEXGILE_WEB_PUBLIC_STATUS_URL`, set per environment in OPS-03's
 *   `infra/deploy/web-env/<env>.json` and unset in the local stack. Absent while the variable is unset, empty or not a
 *   safe address: only `https:` (and `http:` to this machine, for a local status page) is linked, never `javascript:`,
 *   `data:` or a relative path.
 * - "Terms and privacy" (`web.legal.links.menu`, OPS-14): always, after the status page; `/legal/terms`, whose page links
 *   the other legal pages.
 */
import { LEGAL_MENU_HREF } from '../legal/links'

export interface HelpLink {
  id: 'status' | 'legal'
  /** i18n key of the item's label. */
  labelKey: 'web.help.status' | 'web.legal.links.menu'
  href: string
}

/** The build variables the Help menu reads. */
export interface HelpEnv {
  NEXGILE_WEB_PUBLIC_STATUS_URL?: string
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

/** `env` is the build's `import.meta.env`; a bundle built without Vite may have none, and then only the legal item shows. */
export function helpLinks(env: HelpEnv | undefined): HelpLink[] {
  const links: HelpLink[] = []
  const status = safeExternalUrl(env?.NEXGILE_WEB_PUBLIC_STATUS_URL)
  if (status) links.push({ id: 'status', labelKey: 'web.help.status', href: status })
  links.push({ id: 'legal', labelKey: 'web.legal.links.menu', href: LEGAL_MENU_HREF })
  return links
}
