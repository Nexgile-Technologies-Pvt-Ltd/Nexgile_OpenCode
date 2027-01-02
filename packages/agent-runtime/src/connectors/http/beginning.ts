/**
 * The beginning of an answer, for the people who look after a schedule (STP-6, #2174): enough to see what the service said. A token, a password or a key in
 * it is hidden, whatever the service calls it, and also where the answer is cut in the middle of it.
 */
import { startOf, startOfMaybe } from '@nexgile/agent-spec/cut'
import { REDACTED_VALUE } from '@nexgile/redaction'
import { atOnce } from '../../clock/index.ts'
import type { Json } from '../../contracts/index.ts'
import { type Secret, secretOf, secretsHidden } from '../../record/hide-secrets.ts'

const MOST_SHOWN = 500
/** Of a longer one, only so much is looked at: what is hidden in it gets shorter. */
const MOST_READ = 20_000
const HIDDEN = '•••'
/** What `secrets/without.ts` puts in the place of a secret of the connection. */
const OF_THE_CONNECTION = '[secret]'

/** A name and what stands between it and its value: `"token": `, `token=`, `token: `, and with backslashes in a text that lies in JSON. */
const NAME = /([\w.-]{2,60})(?:\\{0,8}["'])?\s{0,20}[:=]\s{0,20}/g
/** The begin of a value in quotes, with the backslashes in front of them. */
const OPENS = /(\\{0,8})(["'])/y
const WORD = /(?:(?:Basic|Bearer|Digest|Token)\s{1,20})?[^\s,;&}\]<"'\\]+/iy
const ELEMENT = /<([\w.:-]{2,60})((?:\s[^<>]{0,500})?)>(<!\[CDATA\[[^]*?(?:\]\]>|$)|[^<]+)/g

/** Where a text in quotes ends: at the same quote with as many backslashes in front of it, or nowhere when the answer was cut. */
function endOfQuoted(text: string, from: number, backslashes: number, quote: string): number {
  for (let at = text.indexOf(quote, from); at !== -1; at = text.indexOf(quote, at + 1)) {
    let before = 0
    while (at - before > from && text[at - before - 1] === '\\') before++
    if (backslashes === 0 ? before % 2 === 0 : before === backslashes) return at - backslashes
  }
  return text.length
}

function valueAt(text: string, at: number, secret: Secret, isWhole: boolean): { from: number; to: number } | null {
  OPENS.lastIndex = at
  const opens = OPENS.exec(text)
  if (opens) {
    const from = at + opens[0].length
    const to = endOfQuoted(text, from, opens[1]!.length, opens[2]!)
    return to > from ? { from, to } : null
  }
  // what stands in a list or an object below the name belongs to it, and where that ends nobody can say of a part. In a whole one it is hidden already
  if (text[at] === '{' || text[at] === '[') return isWhole ? null : { from: at, to: text.length }
  WORD.lastIndex = at
  const word = WORD.exec(text)?.[0]
  return word === undefined || /^(null|true|false)$/i.test(word) || (secret === 'words' && /^-?[\d.]+$/.test(word)) ? null : { from: at, to: at + word.length }
}

function pairsHidden(text: string, isWhole: boolean): string {
  let shown = ''
  let done = 0
  NAME.lastIndex = 0
  for (let match = NAME.exec(text); match; match = NAME.exec(text)) {
    const secret = secretOf(match[1]!)
    const value = secret && valueAt(text, NAME.lastIndex, secret, isWhole)
    if (!value) continue
    shown += text.slice(done, value.from) + HIDDEN
    done = NAME.lastIndex = value.to
  }
  return shown + text.slice(done)
}

function hiddenIn(text: string): string {
  let shown: string | null = null
  try {
    const value = JSON.parse(text) as Json
    if (typeof value === 'object') {
      const hidden = atOnce(secretsHidden(value))
      // the text of the service stays as it wrote it, when nothing in it is hidden
      shown = Bun.deepEquals(value, hidden, true) ? text : JSON.stringify(hidden)
    }
  } catch {
    // no JSON, or the first part of one
  }
  // of the first part of a JSON, the names come first: whatever else takes a value out takes the bracket with it that says where it goes on
  const all = (shown === null ? String(atOnce(secretsHidden(pairsHidden(text, false)))) : pairsHidden(shown, true)).replaceAll(REDACTED_VALUE, HIDDEN).replaceAll(OF_THE_CONNECTION, HIDDEN)
  return all.replace(ELEMENT, (all, name: string, more: string) => (secretOf(name.slice(name.indexOf(':') + 1)) ? `<${name}${more}>${HIDDEN}` : all))
}

/** `text`: without the secrets of the connection. Null: the answer has none. */
export function beginningOf(text: string | null, isCut: boolean): { begins: string | null; isCut: boolean } {
  const read = startOfMaybe(text, MOST_READ)?.trim() ?? ''
  if (read === '') return { begins: null, isCut }
  const shown = hiddenIn(read)
  const isLonger = shown.length > MOST_SHOWN
  return { begins: startOf(shown, MOST_SHOWN).toWellFormed(), isCut: isCut || isLonger || text!.length > MOST_READ }
}
