/** Where the values stand in a text whose signs took their places: the checks say a card or a phone number in one spelling, and a test keeps the blanks of the real one. */
import type { ContentKind } from '../contracts/index.ts'
import { signsIn } from '../content-checks/signs.ts'

export interface ValueAt {
  start: number
  end: number
  kind: ContentKind
  /** The sign itself, when it was one of the case already. */
  sign: string
}

const isPart = (char: string): boolean => /[\p{L}\p{N}]/u.test(char)

export function valuesIn(original: string, checked: string, values: ReadonlyMap<string, { real: string }>): ValueAt[] {
  const signs = signsIn(checked)
  const out: ValueAt[] = []
  let at = 0
  let from = 0
  for (const [index, { sign, kind, start, end }] of signs.entries()) {
    at += start - from
    from = end
    const real = values.get(sign)?.real ?? sign
    const until = original.startsWith(real, at) ? at + real.length : (spelledOut(original, at, real) ?? nextOf(original, at, checked.slice(end, signs[index + 1]?.start ?? checked.length)))
    out.push({ start: at, end: until, kind, sign })
    at = until
  }
  return out
}

/** The end of the value in another spelling: the same letters and digits in their order, whatever stands between them. */
function spelledOut(original: string, start: number, value: string): number | null {
  let at = start
  for (const char of value) {
    if (!isPart(char)) continue
    while (at < original.length && !isPart(original[at]!)) at++
    if (original[at]?.toLowerCase() !== char.toLowerCase()) return null
    at++
  }
  return at
}

/** Else the value goes as far as the text behind it, which nobody changed. */
function nextOf(original: string, start: number, behind: string): number {
  const at = behind === '' ? -1 : original.indexOf(behind, start + 1)
  return at < 0 ? original.length : at
}
