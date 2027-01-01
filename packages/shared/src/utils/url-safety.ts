/**
 * Classification of external URLs for `shell.openExternal`-style handlers.
 *
 * The computer starts a program for an address whose scheme a program has taken for itself. So there are three kinds:
 * pages of the web and mail, which open at once; addresses of other programs (`obsidian://`, `vscode://`), which are
 * useful, and about which the desktop app asks first, as a browser does (`asksBeforeOpening`); and those that are
 * never opened, each with its reason, so that a blocked attempt gives a useful message and not only "Invalid URL".
 */

export type UrlClassification =
  | { kind: 'dangerous'; scheme?: string; reason: string }
  | { kind: 'internal-deeplink' }
  | { kind: 'safe-external' }

const INTO_THE_SYSTEM = 'Addresses of this kind reach into the operating system and have been used to start programs. They are never opened from here.'
const OTHER_COMPUTER = 'Addresses of this kind connect this computer to a folder of another one, which can give away your sign-in to the network. Open the folder from your file manager.'
const INSIDE_A_BROWSER = 'This address means something only inside of a browser.'

/**
 * Blocked URL schemes (including trailing `:`) mapped to a human-readable
 * reason. The reason flows through to the toast users see when a blocked
 * URL gets clicked, so it should explain *why* not just *what*.
 */
const DANGEROUS_SCHEMES: ReadonlyMap<string, string> = new Map([
  ['javascript:', 'JavaScript URLs can execute arbitrary code in the renderer (XSS vector).'],
  ['data:', 'data: URLs can embed executable content and bypass scheme restrictions.'],
  ['vbscript:', 'VBScript URLs are a legacy script-execution vector.'],
  ['blob:', 'blob: URLs are renderer-scoped and do not resolve outside this window.'],
  [
    'file:',
    'file: URLs are blocked because shell.openExternal can launch local executables on Windows (Electron RCE class). Use an in-app preview block (html-preview, pdf-preview, image-preview, markdown-preview) or open the file from your OS file manager.',
  ],
  // ART-05: a link inside a previewed page resolves against its folder grant; it must never navigate the app window.
  ['nexgile-preview:', 'This link is inside a preview of a page. Open the page in your browser to follow its links.'],
  // What Chromium never hands to the system either, and what was used against Windows since
  ...['shell:', 'hcp:', 'mk:', 'res:', 'its:', 'ms-its:', 'ms-help:', 'ms-msdt:', 'search:', 'search-ms:', 'ms-officecmd:', 'ms-appinstaller:', 'ms-cxh:', 'ms-cxh-full:', 'vnd.ms.radio:', 'jnlp:', 'jnlps:', 'jar:', 'help:', 'disk:', 'disks:']
    .map((scheme): [string, string] => [scheme, INTO_THE_SYSTEM]),
  ...['smb:', 'cifs:', 'afp:', 'nfs:'].map((scheme): [string, string] => [scheme, OTHER_COMPUTER]),
  ...['about:', 'chrome:', 'chrome-extension:', 'edge:', 'filesystem:', 'view-source:', 'intent:', 'cid:'].map((scheme): [string, string] => [scheme, INSIDE_A_BROWSER]),
])

const INTERNAL_DEEPLINK_SCHEME = 'nexgilecode:'

/** These go to the person's browser or their mail program, which show what it is before anything happens. */
const OPENS_AT_ONCE: ReadonlySet<string> = new Set(['https:', 'http:', 'mailto:'])

export function classifyExternalUrl(rawUrl: string): UrlClassification {
  if (typeof rawUrl !== 'string' || rawUrl.trim() === '') {
    return { kind: 'dangerous', reason: 'URL is empty or whitespace-only.' }
  }

  let parsed: URL
  try {
    parsed = new URL(rawUrl.trim())
  } catch {
    return { kind: 'dangerous', reason: 'URL is malformed and cannot be parsed.' }
  }

  const protocol = parsed.protocol.toLowerCase()

  // `C:\proj\app.exe` parses as a URL with the scheme `c:`; handing it to the OS
  // would open (or run) a local file. Windows QA run, F12.
  if (/^[a-z]:$/.test(protocol)) {
    return { kind: 'dangerous', scheme: protocol, reason: 'This is a Windows file path, not a web address. Open the file from the chat\'s file links or your file manager.' }
  }

  const blockedReason = DANGEROUS_SCHEMES.get(protocol)
  if (blockedReason) {
    return { kind: 'dangerous', scheme: protocol, reason: blockedReason }
  }

  if (protocol === INTERNAL_DEEPLINK_SCHEME) {
    return { kind: 'internal-deeplink' }
  }

  return { kind: 'safe-external' }
}

export function isSafeExternalUrl(rawUrl: string): boolean {
  return classifyExternalUrl(rawUrl).kind === 'safe-external'
}

/**
 * The name of the kind of address (`obsidian`) when it belongs to another program of the computer, about which a person
 * is asked before it opens. Null for pages of the web, mail, the app's own links and what is never opened.
 */
export function asksBeforeOpening(rawUrl: string): string | null {
  if (classifyExternalUrl(rawUrl).kind !== 'safe-external') return null
  const { protocol } = new URL(rawUrl.trim())
  return OPENS_AT_ONCE.has(protocol) ? null : protocol.slice(0, -1)
}

/** A page that a browser opens: the only thing that a sign-in leads to, whatever a server names as its address. */
export function isWebPage(rawUrl: unknown): rawUrl is string {
  if (typeof rawUrl !== 'string') return false
  try {
    const { protocol } = new URL(rawUrl)
    return protocol === 'https:' || protocol === 'http:'
  } catch {
    return false
  }
}

/**
 * Format a `dangerous` classification into a user-facing error message.
 * Returns an empty string for non-dangerous classifications.
 */
export function formatBlockedUrlError(classification: UrlClassification): string {
  if (classification.kind !== 'dangerous') return ''
  const suffix = classification.scheme ? ` (${classification.scheme})` : ''
  return `URL blocked${suffix}. ${classification.reason}`
}
