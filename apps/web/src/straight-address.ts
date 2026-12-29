/**
 * An address that a mail or chat program wrapped in one of its own (Safe Links of Outlook and Teams, the redirects of Google and Slack), as
 * the address it leads to. The wrapped one says nothing to a reader, stops to work after a time, and Outlook writes the email address of the
 * person who copied it into it. Every paste of the web app goes through here: into a field (`one-line-paste.ts`), and into a document
 * (`specs/editor/pasted-page.ts` and `pasted-lines.ts`).
 */
const hostEnds = (host: string, end: string): boolean => host === end || host.endsWith(`.${end}`)

/** Which parameter of a wrapped link holds the address it leads to. */
const WRAPPERS: ReadonlyArray<{ host: string; path?: RegExp; parameters: readonly string[] }> = [
  { host: 'safelinks.protection.outlook.com', parameters: ['url'] },
  { host: 'safelinks.protection.office365.us', parameters: ['url'] },
  { host: 'statics.teams.cdn.office.net', path: /\/safelinks\//, parameters: ['url'] },
  { host: 'google.com', path: /^\/url$/, parameters: ['q', 'url'] },
  { host: 'slack-redir.net', path: /^\/link$/, parameters: ['url'] },
]

/** The address that a link of Outlook, Teams, Google or Slack leads to, or the address as it is. */
export function straightAddress(address: string): string {
  let now = address
  // a link that was forwarded can be wrapped twice
  for (let depth = 0; depth < 3; depth += 1) {
    let url: URL
    try {
      url = new URL(now)
    } catch {
      return now
    }
    const wrapper = WRAPPERS.find(w => hostEnds(url.hostname.toLowerCase(), w.host) && (w.path?.test(url.pathname) ?? true))
    const inner = wrapper?.parameters.map(name => url.searchParams.get(name)).find(value => value && /^(?:https?|mailto):/i.test(value))
    if (!inner) return now
    now = inner
  }
  return now
}

const WRAPPED = /https:\/\/(?:[a-z0-9-]+\.)*(?:safelinks\.protection\.(?:outlook\.com|office365\.us)|statics\.teams\.cdn\.office\.net|google\.com\/url|slack-redir\.net)[^\s<>"')\]]*/gi

/** The wrapped addresses in plain text, straight. */
export const straightAddresses = (text: string): string => (/safelinks|google\.com\/url|slack-redir/i.test(text) ? text.replace(WRAPPED, straightAddress) : text)
