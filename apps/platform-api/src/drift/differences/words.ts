/**
 * DFT-1: what a side of a difference keeps of a file and of a document: a short extract, with its secrets hidden by the rules
 * every snippet has (`redactSecretsInText`), and the few words it comes to. A value that is itself hidden there is not kept.
 * Pure.
 */
import { DIFFERENCE_LIMITS, type DifferencePlaceKind } from '@nexgile/platform-client'
import { redactSecretsInText } from '@nexgile/shared/utils/redaction'
import { codeIdentity, locateCode, type CodeIdentity } from '@nexgile/spec-model/differences'

const L = DIFFERENCE_LIMITS
/** The most lines one place names. */
export const CODE_LINES_MAX = 20

/** At most `max` characters, never half of one; null for nothing. */
export function clip(text: string | null | undefined, max: number): string | null {
  if (text === null || text === undefined || text.trim() === '') return null
  const cut = text.slice(0, max)
  return /[\ud800-\udbff]$/.test(cut) ? cut.slice(0, -1) : cut
}

const hidden = (text: string) => redactSecretsInText(text.replace(/\r\n?/g, '\n').replaceAll('\u0000', ''))

/** What a value comes to beside its side's text: null when it is what the rules for secrets hide there. */
function valueIn(value: string | null | undefined, says: string, kept: string): string | null {
  const own = clip(value?.replace(/\s+/g, ' ').trim(), L.valueChars)
  if (own === null || hidden(own) !== own) return null
  return says.includes(own) && !kept.includes(own) ? null : own
}

/** A sentence somebody wrote about a difference: its question, a reason. */
export const sentence = (text: string | null | undefined, max: number): string | null => clip(text === null || text === undefined ? null : hidden(text).replace(/\s+/g, ' ').trim(), max)

export interface CodeSide extends CodeIdentity {
  says: string
  value: string | null
  lineFrom: number
  lineTo: number
}

/**
 * The lines `code` that stand from `lineFrom` on. More than fit are cut around the one that says what differs. `file`: all lines of
 * the file, for the routine the code stands in; `texts`: what the documents say. Null for lines that say nothing.
 */
export function codeSide(code: string, lineFrom: number, opts: { value?: string | null; texts?: ReadonlyArray<string | null>; file?: readonly string[] } = {}): CodeSide | null {
  const plain = code.replace(/\r\n?/g, '\n').replace(/(?<!\n)\n+$/, '')
  if (plain.trim() === '') return null
  const lines = plain.split('\n')
  const known = codeIdentity(plain, { value: opts.value ?? null, texts: opts.texts ?? [], ...(opts.file ? { file: { lines: opts.file, from: lineFrom } } : {}) })
  const telling = (locateCode(lines, known, 1) ?? 1) - 1
  let from = 0
  let to = lines.length
  const size = () => hidden(lines.slice(from, to).join('\n')).length
  while (to - from > 1 && (to - from > CODE_LINES_MAX || size() > L.codeChars)) {
    if (to - 1 - telling > telling - from) to--
    else from++
  }
  const kept = clip(hidden(lines.slice(from, to).join('\n')), L.codeChars)
  if (kept === null) return null
  return { ...known, names: known.names.map((n) => n.slice(0, 200)), says: kept, value: valueIn(opts.value, plain, kept), lineFrom: lineFrom + from, lineTo: lineFrom + to - 1 }
}

/** What a passage says; `says` null: the document says nothing about it. */
export function textSide(says: string | null, value?: string | null): { says: string | null; value: string | null } {
  const kept = clip(says === null ? null : hidden(says).trim(), L.textChars)
  return { says: kept, value: kept === null ? null : valueIn(value, says!, kept) }
}

/** Documents whose words are what the product has to do; every other one says how it is made. */
const REQUIREMENT_KINDS: ReadonlySet<string> = new Set(['requirements', 'bugfix', 'feature', 'product'])
export const sideOfDocument = (kind: string): Exclude<DifferencePlaceKind, 'code'> => (REQUIREMENT_KINDS.has(kind) ? 'requirement' : 'design')
