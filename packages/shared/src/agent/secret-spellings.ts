/**
 * The ways in which programs write a text that has special signs, each in its own spelling: a shell that lists its variables (`export -p`, `set -x`), JSON as the libraries of several
 * languages write it, the source of a program (`repr`), an address, a form and a page. A password such as `pa$$w/rd` stands in none of them as it is, so whoever looks for it
 * has to know them all (`secret-output.ts`). Each was read off the program that writes it.
 */
const each = (text: string, write: (sign: string) => string): string => Array.from(text, write).join('')
const bytesOf = (sign: string): number[] => [...Buffer.from(sign)]
const isPlain = (sign: string): boolean => sign >= ' ' && sign <= '~'
/** What a backslash and a letter stand for, in a shell, C and everything after it. */
const NAMED: Readonly<Record<string, string>> = { '\n': '\\n', '\r': '\\r', '\t': '\\t' }

/** Bash, with `$'…'` as soon as a sign is no plain one, and the other shells. */
function inShells(text: string): string[] {
  const escaped = each(text, (c) => NAMED[c] ?? (/[\\']/.test(c) ? `\\${c}` : isPlain(c) ? c : bytesOf(c).map((byte) => `\\${byte.toString(8).padStart(3, '0')}`).join('')))
  return [
    escaped,
    // declare -x NAME="…"
    text.replace(/[\\$`"]/g, '\\$&'),
    // printf %q
    text.replace(/[\s|&;()<>!{}*[\]?^$`,'"\\]/g, '\\$&').replace(/^[#~]/, '\\$&'),
    // '…', by bash and by dash and Python
    text.replaceAll("'", "'\\''"),
    text.replaceAll("'", `'"'"'`),
  ]
}

const unicode = (sign: string): string => Array.from({ length: sign.length }, (_, i) => `\\u${sign.charCodeAt(i).toString(16).padStart(4, '0')}`).join('')

/** JSON as it is, with plain signs alone (Python), with `\/` (PHP), and fit for a page (Go). */
function inJson(text: string): string[] {
  const json = JSON.stringify(text).slice(1, -1)
  const plain = each(json, (c) => (isPlain(c) ? c : unicode(c)))
  return [json, plain, ...[json, plain].flatMap((one) => [one.replaceAll('/', '\\/'), one.replace(/[&<>]/g, unicode)])]
}

/** In the source of a program: `'it\'s'`, and the bytes of Python and Ruby. */
function inSource(text: string): string[] {
  const quoted = text.replace(/[\\']/g, '\\$&').replace(/[\n\r\t]/g, (c) => NAMED[c]!)
  const bytes = (one: string): string => each(one, (c) => (isPlain(c) ? c : bytesOf(c).map((byte) => `\\x${byte.toString(16).padStart(2, '0')}`).join('')))
  return [quoted, bytes(quoted), bytes(text.replace(/[\\"]/g, '\\$&')), text.replace(/[\\`]/g, '\\$&')]
}

/** In an address and in a form. Each library leaves other signs as they are, and some write the numbers in small letters. */
function inAddresses(text: string): string[] {
  const whole = text.replace(/\p{Surrogate}/gu, '\uFFFD')
  const numbers = (sign: string): string => bytesOf(sign).map((byte) => `%${byte.toString(16).toUpperCase().padStart(2, '0')}`).join('')
  const browser = encodeURIComponent(whole)
  const strict = browser.replace(/[!'()*]/g, numbers)
  const forms = [
    browser,
    strict,
    strict.replaceAll('%2F', '/'),
    strict.replaceAll('%20', '+'),
    strict.replaceAll('%20', '+').replaceAll('~', '%7E'),
    new URLSearchParams([['', whole]]).toString().slice(1),
    encodeURI(whole),
    // the password in front of a host
    each(whole, (c) => (isPlain(c) && !/[\s"#<>?`{}/:;=@[\\\]^|%]/.test(c) ? c : numbers(c))),
  ]
  return forms.flatMap((form) => [form, form.replace(/%[0-9A-F]{2}/g, (number) => number.toLowerCase())])
}

/** In a page. */
function inPages(text: string): string[] {
  const inText = text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
  return [inText, ...['&quot;', '&#34;'].flatMap((double) => ["'", '&#39;', '&#039;', '&#x27;', '&apos;'].map((single) => inText.replaceAll('"', double).replaceAll("'", single)))]
}

/** Every spelling of `text`, and `text` itself. One without special signs has this one alone. */
export function spellingsOf(text: string): string[] {
  return /^[\w.-]*$/.test(text) ? [text] : [...new Set([text, ...inShells(text), ...inJson(text), ...inSource(text), ...inAddresses(text), ...inPages(text)])]
}
