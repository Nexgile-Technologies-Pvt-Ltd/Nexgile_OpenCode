/**
 * The one rule for links and images in spec documents (SPC-03, SPC-05 and SPC-09 use it): a link is
 * clickable, and an image loads, only for `http:`, `https:` and `mailto:` URLs and relative
 * references. Every other scheme (`javascript:`, `data:`, `vbscript:`, `file:` …) stays visible text,
 * so the Markdown round trip keeps it byte for byte and nothing runs.
 */

const SAFE_SCHEMES = new Set(['http', 'https', 'mailto'])

/** Characters browsers drop from a URL before reading its scheme (C0 controls, space, and tab, CR, LF inside it). */
const IGNORED = /[\u0000- \u007f]/g

/** Character references a Markdown renderer decodes in a link destination (`&#58;`, `&#x3a;`, `&colon;` …), decoded before the scheme is read. */
function decodeReferences(text: string): string {
  return text
    .replace(/&#x([0-9a-f]{1,6});?/gi, (_, hex: string) => safeChar(parseInt(hex, 16)))
    .replace(/&#(\d{1,7});?/g, (_, dec: string) => safeChar(parseInt(dec, 10)))
    .replace(/&colon;/gi, ':')
    .replace(/&tab;|&newline;/gi, '')
}

/** CommonMark's backslash escapes (`javascript\\:`), taken out as a renderer would before the scheme is read. */
function unescapeMarkdown(text: string): string {
  return text.replace(/\\([!-/:-@[-`{-~])/g, '$1')
}

function safeChar(code: number): string {
  return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : ''
}

export function isSafeHref(href: string): boolean {
  if (typeof href !== 'string') return false
  const decoded = decodeReferences(href)
  // As written (what a page given the raw attribute reads) and as a Markdown renderer unescapes it.
  return safeReference(decoded.replace(IGNORED, '')) && safeReference(unescapeMarkdown(decoded).replace(IGNORED, ''))
}

function safeReference(cleaned: string): boolean {
  if (cleaned === '') return true
  // Protocol-relative (`//host/x`) and backslash forms (`\\host`, `/\host`) reach another origin: not relative.
  if (/^[\\/]{2}/.test(cleaned)) return false
  const colon = cleaned.indexOf(':')
  if (colon === -1) return true
  const firstDelimiter = cleaned.search(/[/?#]/)
  // A colon after the first `/`, `?` or `#` belongs to the path or query: a relative reference.
  if (firstDelimiter !== -1 && firstDelimiter < colon) return true
  const scheme = cleaned.slice(0, colon).toLowerCase()
  // Not a valid scheme (RFC 3986: ALPHA *( ALPHA / DIGIT / "+" / "-" / "." )): browsers read it as a relative path,
  // but a percent-encoded or entity-encoded scheme is refused rather than guessed at.
  if (!/^[a-z][a-z0-9+.-]*$/.test(scheme)) return !/[%&\\]/.test(scheme)
  return SAFE_SCHEMES.has(scheme)
}

/** An image source the editor may load: `https:` URLs and this project's attachment paths (SPC-17), else shown as a plain link. */
export function isSafeImageSrc(src: string): boolean {
  if (typeof src !== 'string') return false
  const decoded = decodeReferences(src)
  return [decoded, unescapeMarkdown(decoded)].every((form) => {
    const cleaned = form.replace(IGNORED, '')
    return /^https:\/\/[^\\]/i.test(cleaned) || /^\/api\/v1\/orgs\/[^/?#\\]+\/attachments\/[^/?#\\]+$/.test(cleaned)
  })
}
