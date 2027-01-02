/**
 * SRC-13 (#916): who sent an email, as far as it is proven. Pure: the header of the email as our mail service got it, and
 * nothing else (docs/adr/0030-incoming-mail.md).
 *
 * The address in `From` counts, because people see that one. Anybody can write it, so the domain in it has to stand behind
 * the email, by what our mail service checked:
 *
 * - **Only its own word counts.** It writes the field `Authentication-Results` above everything that came with the email,
 *   under its name (`mx.cloudflare.net`). Fields of that name further down came with the email, and anybody can write them.
 * - **SPF** says that the server may send for a domain, **DKIM** that a domain signed the email. Either proves the address when
 *   that domain is the address's own, or one above it.
 * - **A check of the own domain that failed refuses the email**, whatever else passed; so does DMARC, the domain's own word on
 *   what to do with such an email.
 * - **A signature alone proves who wrote an email, and not that they sent it here**: whoever got a signed email can send it on
 *   as it is. Without SPF, the project's address has to stand in a `To` or `Cc` that the signature covers, and the signature
 *   has to cover the whole text.
 */

/** The name of the service that receives our emails, as it signs its results. */
export const MAIL_SERVICE = 'mx.cloudflare.net'

/** A header longer than this is none that a mail program writes. */
const HEADER_MAX_BYTES = 256 * 1024
/** Our mail service writes some hundred characters about what it checked. */
const RESULTS_MAX_CHARS = 8000

export type NotProven =
  | 'no_header'
  | 'no_sender'
  /** Our mail service did not say what it checked. */
  | 'no_results'
  | 'spf_failed'
  | 'dkim_failed'
  | 'dmarc_failed'
  /** Nothing failed, and nothing proves the address. */
  | 'not_proven'
  | 'sent_to_others'
  /** An out-of-office reply, a newsletter's or a machine's message: nobody chose it. */
  | 'automatic'

export type MailSender = { address: string; /** The email's own id; null: it has none. */ messageId: string | null } | { problem: NotProven }

export interface HeaderField {
  /** In small letters. */
  name: string
  value: string
}

/** The fields before the first empty line, in their order, each on one line. */
export function headerFields(raw: Uint8Array): HeaderField[] {
  const text = new TextDecoder('latin1').decode(raw.subarray(0, HEADER_MAX_BYTES))
  // an empty first line ends the header before it began
  if (/^\r?\n/.test(text)) return []
  const end = /\r?\n\r?\n/.exec(text)
  if (!end && raw.byteLength > HEADER_MAX_BYTES) return []
  const out: HeaderField[] = []
  for (const line of (end ? text.slice(0, end.index) : text).split(/\r?\n/)) {
    const last = out[out.length - 1]
    if (/^[ \t]/.test(line)) {
      if (last) last.value += ` ${line.trim()}`
      continue
    }
    const field = /^([!-9;-~]+)[ \t]*:(.*)$/.exec(line)
    if (field) out.push({ name: field[1]!.toLowerCase(), value: field[2]!.trim() })
  }
  return out
}

/** `text` without its comments in brackets, which may hold brackets, and quoted text kept whole. */
function withoutComments(text: string): string {
  let out = ''
  let depth = 0
  let quoted = false
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!
    if (c === '\\' && (quoted || depth > 0)) {
      if (depth === 0) out += c + (text[i + 1] ?? '')
      i++
    } else if (c === '"' && depth === 0) {
      quoted = !quoted
      out += c
    } else if (!quoted && c === '(') depth++
    else if (!quoted && c === ')' && depth > 0) depth--
    else if (depth === 0) out += c
  }
  return out
}

/** Where the quoted text that begins at `start` ends; -1: nowhere. */
function endOfQuoted(text: string, start: number): number {
  for (let i = start + 1; i < text.length; i++) {
    if (text[i] === '\\') i++
    else if (text[i] === '"') return i
  }
  return -1
}

/** Splits at each of `marks` that is not in quotes, and at a quote that nothing closes. */
function splitAt(text: string, marks: string): string[] {
  const out: string[] = []
  let begun = 0
  // behind a quote without an end every other one has none either, so it is looked for once
  let closes = true
  for (let i = 0; i <= text.length; i++) {
    if (text[i] === '"' && closes) {
      const end = endOfQuoted(text, i)
      closes = end >= 0
      if (closes) {
        i = end
        continue
      }
    }
    if (i < text.length && text[i] !== '"' && !marks.includes(text[i]!)) continue
    if (i > begun) out.push(text.slice(begun, i))
    begun = i + 1
  }
  return out
}

const ADDRESS = /^[^\s<>@"(),:;[\]\\]{1,64}@((?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,61}[a-z0-9])$/i

/** The addresses of `To` and the like, in small letters; `null` for an entry that is none we can read. */
export function addressesOf(value: string): Array<string | null> {
  return splitAt(withoutComments(value), ',;')
    .map((entry) => entry.trim())
    // a group (`Team: ada@acme.test, …;`) begins with its name
    .map((entry) => entry.replace(/^(?:"(?:\\.|[^"\\])*"|[^":<@])+:/, '').trim())
    .filter((entry) => entry !== '')
    .map((entry) => {
      const address = (/<([^<>]*)>\s*$/.exec(entry)?.[1] ?? entry).trim()
      return ADDRESS.test(address) ? address.toLowerCase() : null
    })
}

interface CheckResult {
  method: string
  result: string
  properties: ReadonlyMap<string, string>
}

/** One `Authentication-Results` (RFC 8601): who checked, and what they found. */
export function resultsOf(value: string): { by: string; checks: CheckResult[] } {
  const [first = '', ...rest] = splitAt(withoutComments(value), ';').map((part) => part.trim())
  const checks: CheckResult[] = []
  for (const part of rest) {
    const [, method, result, more] = /^([a-z0-9-]+)(?:\s*\/\s*\d+)?\s*=\s*([a-z]+)(.*)$/is.exec(part) ?? []
    if (!method || !result) continue
    const properties = new Map<string, string>()
    // a value may be quoted in part: `"ada@acme.test"@evil.test` is an address of evil.test, whatever its name says
    for (const [, name, value] of (more ?? '').matchAll(/(?<![a-z0-9-])([a-z0-9-]{1,60}\.[a-z0-9._-]{1,60})\s*=\s*((?:"(?:\\.|[^"\\])*"|[^\s;"])+)/gi)) properties.set(name!.toLowerCase(), value!.replace(/"((?:\\.|[^"\\])*)"/g, '$1').toLowerCase())
    checks.push({ method: method.toLowerCase(), result: result.toLowerCase(), properties })
  }
  return { by: first.split(/\s/)[0]!.toLowerCase(), checks }
}

/** `behind` is the domain itself or one above it; a name without a dot stands behind nobody. */
const standsBehind = (behind: string, domain: string) => behind.includes('.') && (domain === behind || domain.endsWith(`.${behind}`))
/** The same the other way round too: a failed check of a domain below it is about the same people. */
const isOwn = (other: string, domain: string) => standsBehind(other, domain) || standsBehind(domain, other)
const domainIn = (value: string | undefined): string => (value ?? '').replace(/^.*@/, '').replace(/(?<![<>.])[<>.]+$/, '')

/** What a `DKIM-Signature` covers. Whether it is good is said by `Authentication-Results`. */
function signatureOf(value: string): { domain: string; fields: ReadonlySet<string>; whole: boolean } {
  const tags = new Map(value.split(';').map((tag) => [tag.slice(0, tag.indexOf('=')).trim(), tag.slice(tag.indexOf('=') + 1).replace(/\s+/g, '').toLowerCase()] as const))
  // `l`: only so many bytes of the text are signed, and anybody can add more
  return { domain: tags.get('d') ?? '', fields: new Set((tags.get('h') ?? '').split(':')), whole: !tags.has('l') }
}

const FAILED = new Set(['fail', 'softfail', 'permerror', 'policy'])

/** The proven sender of an email that was sent to `to` (in small letters), or why nobody is. */
export function senderOf(raw: Uint8Array, to: string): MailSender {
  const fields = headerFields(raw)
  if (fields.length === 0) return { problem: 'no_header' }
  const all = (name: string) => fields.filter((f) => f.name === name)
  const automatic = all('auto-submitted').some((f) => !/^no\b/i.test(withoutComments(f.value).trim())) || all('list-id').length > 0 || all('precedence').some((f) => /^(?:bulk|list|junk|auto_reply)\b/i.test(f.value))
  // two of them, or two people in one, and nobody can say who it was
  const from = all('from').flatMap((f) => addressesOf(f.value))
  if (from.length !== 1 || !from[0]) return { problem: 'no_sender' }
  const address = from[0]
  const domain = domainIn(address)

  const field = all('authentication-results')[0]
  const results = field && field.value.length <= RESULTS_MAX_CHARS ? resultsOf(field.value) : null
  if (results?.by !== MAIL_SERVICE) return { problem: 'no_results' }
  const of = (method: string, property: string) => results.checks.filter((c) => c.method === method).map((c) => ({ result: c.result, domain: domainIn(c.properties.get(property)) }))
  const spf = of('spf', 'smtp.mailfrom').filter((c) => isOwn(c.domain, domain))
  const dkim = of('dkim', 'header.d').filter((c) => isOwn(c.domain, domain))
  const dmarc = of('dmarc', 'header.from')
  if (dmarc.some((c) => FAILED.has(c.result) || (c.domain !== '' && c.domain !== domain))) return { problem: 'dmarc_failed' }
  if (spf.some((c) => FAILED.has(c.result))) return { problem: 'spf_failed' }
  if (dkim.some((c) => FAILED.has(c.result))) return { problem: 'dkim_failed' }
  const passes = (checks: typeof spf) => checks.some((c) => c.result === 'pass' && standsBehind(c.domain, domain))
  if (!passes(spf)) {
    if (!passes(dkim)) return { problem: 'not_proven' }
    const covered = all('dkim-signature').map((f) => signatureOf(f.value)).filter((s) => standsBehind(s.domain, domain) && s.whole)
    const named = (['to', 'cc'] as const).some((name) => all(name).length === 1 && addressesOf(all(name)[0]!.value).includes(to) && covered.some((s) => s.fields.has(name)))
    if (!named) return { problem: 'sent_to_others' }
  }
  if (automatic) return { problem: 'automatic' }
  const messageId = all('message-id')[0]?.value.trim() || null
  return { address, messageId }
}
