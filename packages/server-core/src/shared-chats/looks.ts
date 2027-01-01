/**
 * SHW-4: what is looked for in a chat before anybody outside of the workspace reads it (docs/cloud/share-a-chat.md): keys and passwords, which are
 * masked, and personal data, for which a message or a step is left out until somebody lets it through.
 */
import { KEY_LEFT_OUT, withoutKeys } from '@nexgile/shared/chat-moves/record'
import { type PersonalDataKind, scanPersonalData } from '@nexgile/shared/personal-data'
import { redactContent, REDACTED_VALUE, redactSecretsInText } from '@nexgile/shared/utils/redaction'

/** Puts a mark in the place of every value of a secret that the workspace holds: what the shapes of keys do not show. */
export type KnownSecrets = (text: string) => string
export const KNOWN_SECRET = '[secret]'

const MARKS = [REDACTED_VALUE, KEY_LEFT_OUT, KNOWN_SECRET]
function marksIn(text: string): number {
  let count = 0
  for (const mark of MARKS) for (let at = text.indexOf(mark); at >= 0; at = text.indexOf(mark, at + mark.length)) count++
  return count
}

/** So much more than is kept is looked at, so that no half of a key stands at the end. */
const OVER_THE_END = 4_000

export class Masker {
  /** How many values were masked since it was made. */
  count = 0

  constructor(private readonly known: KnownSecrets) {}

  readonly all = (text: string): string => {
    if (!text) return text
    const clean = withoutKeys(redactSecretsInText(this.known(text)))
    if (clean !== text) this.count += Math.max(0, marksIn(clean) - marksIn(text))
    return clean
  }

  /** At most `max` signs of it. */
  text(text: string, max: number): { text: string; isCut: boolean } {
    if (text.length <= max) {
      const clean = this.all(text)
      return clean.length <= max ? { text: clean, isCut: false } : { text: whole(clean, max), isCut: true }
    }
    const window = text.slice(0, max + OVER_THE_END)
    const clean = this.all(window)
    const end = window.length < text.length ? clean.length - OVER_THE_END : clean.length
    return { text: whole(clean, Math.max(0, Math.min(max, end))), isCut: true }
  }

  /** The arguments of a step: by the names of their fields too, each text and all of them together no longer than a page shows. */
  input(input: Record<string, unknown>, maxText: number, maxAll: number): { input: Record<string, unknown>; isCut: boolean } {
    let left = maxAll
    let isCut = false
    const named = redactContent(input)
    this.count += Math.max(0, marksIn(textsIn(named).join('\n')) - marksIn(textsIn(input).join('\n')))
    const walk = (one: unknown): unknown => {
      if (typeof one === 'string') {
        const { text, isCut: isShorter } = this.text(one, Math.min(maxText, left))
        left -= text.length
        isCut ||= isShorter
        return text
      }
      if (Array.isArray(one)) {
        isCut ||= one.length > MOST_FIELDS
        return one.slice(0, MOST_FIELDS).map(walk)
      }
      if (one === null || typeof one !== 'object') return one
      const all = Object.entries(one)
      isCut ||= all.length > MOST_FIELDS
      return Object.fromEntries(all.slice(0, MOST_FIELDS).map(([key, item]) => [this.text(key, MOST_OF_A_NAME).text, walk(item)]))
    }
    return { input: walk(named) as Record<string, unknown>, isCut }
  }
}

const MOST_FIELDS = 200
const MOST_OF_A_NAME = 200
/** Without half of a sign that takes two. */
const whole = (text: string, max: number): string => text.slice(0, max).replace(/[\uD800-\uDBFF]$/, '')

/** Every text in it, however deep. */
export function textsIn(value: unknown): string[] {
  const found: string[] = []
  const walk = (one: unknown, depth: number): void => {
    if (depth > 20) return
    if (typeof one === 'string') found.push(one)
    else if (Array.isArray(one)) for (const item of one) walk(item, depth + 1)
    else if (one && typeof one === 'object') for (const item of Object.values(one)) walk(item, depth + 1)
  }
  walk(value, 0)
  return found
}

const SEPARATORS = [',', ';', '\t', '|']
/** Lines with the same number of columns, as `cat customers.csv` prints them. */
function isTable(text: string): boolean {
  const lines = text.split('\n', 6).filter(line => line.trim())
  if (lines.length < 3) return false
  return SEPARATORS.some(sign => {
    const columns = lines[0]!.split(sign).length
    return columns > 1 && lines.slice(0, 5).every(line => line.split(sign).length === columns)
  })
}

/** An address of a computer is in every log, and says nothing of a person by itself. */
const NOT_LOOKED_FOR: ReadonlySet<PersonalDataKind> = new Set(['ip_address'])

/** The kinds of personal data in these texts. */
export function personalDataIn(texts: Iterable<string>, isCsv = false): PersonalDataKind[] {
  const kinds = new Set<PersonalDataKind>()
  for (const text of texts) {
    if (text.length < 5) continue
    const scans = [...(isCsv ? [] : [scanPersonalData(text)]), ...(isCsv || isTable(text) ? [scanPersonalData(text, { format: 'csv' })] : [])]
    for (const { findings } of scans) for (const { kind } of findings) if (!NOT_LOOKED_FOR.has(kind)) kinds.add(kind)
  }
  return [...kinds]
}
