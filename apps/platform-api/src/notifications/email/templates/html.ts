/**
 * The safety rules every email template follows (PLT-12 step 7):
 *
 * - `html` is a tagged template that HTML-escapes every value (`& < > " '`) unless it is `SafeHtml` (text that was
 *   escaped already, such as the output of `tHtml`);
 * - `link()` accepts only a URL on `PLATFORM_PUBLIC_URL`'s origin and throws `TemplateLinkError` for anything else;
 * - `headerValue()` removes CR, LF and every other control character, so no value can add a header;
 * - `subjectLine()` is a header value of at most 120 characters.
 */
import { escapeHtml } from '@nexgile/shared/i18n/html'

export const SUBJECT_MAX = 120

export class SafeHtml {
  constructor(readonly value: string) {}
  toString(): string {
    return this.value
  }
}

/** Text known to be escaped (or markup of the layout itself). */
export const safe = (value: string): SafeHtml => new SafeHtml(value)

type HtmlValue = string | number | SafeHtml | null | undefined | ReadonlyArray<HtmlValue>

function render(value: HtmlValue): string {
  if (value === null || value === undefined) return ''
  if (value instanceof SafeHtml) return value.value
  if (Array.isArray(value)) return value.map(render).join('')
  return escapeHtml(String(value))
}

export function html(strings: TemplateStringsArray, ...values: HtmlValue[]): SafeHtml {
  let out = strings[0] ?? ''
  for (let i = 0; i < values.length; i += 1) out += render(values[i]) + (strings[i + 1] ?? '')
  return new SafeHtml(out)
}

export class TemplateLinkError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'TemplateLinkError'
  }
}

/** `href` if it is an http(s) URL on the origin of `publicUrl`; a path is resolved against it. */
export function link(publicUrl: string, href: string): string {
  const base = new URL(publicUrl)
  let url: URL
  try {
    url = new URL(href, base)
  } catch {
    throw new TemplateLinkError('email link is not a URL')
  }
  if ((url.protocol !== 'https:' && url.protocol !== 'http:') || url.origin !== base.origin || url.username || url.password) {
    throw new TemplateLinkError(`email link must stay on ${base.origin}`)
  }
  return url.toString()
}

/** A header value: control characters (CR and LF among them) become spaces, runs of spaces one space. */
export function headerValue(value: string): string {
  return value.replace(/[\u0000-\u001f\u007f\u2028\u2029]+/g, ' ').replace(/ {2,}/g, ' ').trim()
}

/** A subject line: a header value of at most 120 characters (cut with an ellipsis). */
export function subjectLine(value: string): string {
  const v = headerValue(value)
  return v.length <= SUBJECT_MAX ? v : `${v.slice(0, SUBJECT_MAX - 1).trimEnd()}…`
}

/** Text for the plain part: one line, no control characters. */
export function textLine(value: string): string {
  return headerValue(value)
}
