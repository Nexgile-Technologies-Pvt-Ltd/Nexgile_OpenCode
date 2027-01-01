/**
 * What a step `protect` has opened with a key of the area (STP-1), among the hidden values of a case. It is kept as JSON, so that a number is a number
 * again, and it is found by no rule: the step says that it is one.
 */
import { type ContentAnswer, type ContentFinding, type HarmFinding, isOpened, type Json } from '../contracts/index.ts'
import { signsIn } from './signs.ts'

export const openedOf = (kept: string): string | number | boolean => JSON.parse(kept) as string | number | boolean

/** The signs of opened values that stand in it, each once. */
export const openedIn = (value: Json): string[] => [...new Set(signsIn(JSON.stringify(value)).filter(({ kind }) => isOpened(kind)).map(({ sign }) => sign))]
export const holdsOpened = (value: Json): boolean => openedIn(value).length > 0
/** Of a file that is written with this data: whether agents may read it. Undefined: nothing in it was opened by a step. */
export function markOf(data: Json): { agents: boolean } | undefined {
  const signs = openedIn(data)
  return signs.length === 0 ? undefined : { agents: signs.every((sign) => sign.startsWith('[readable ')) }
}

const VERDICTS = ['pass', 'ask', 'refuse'] as const
const stricter = (a: ContentAnswer['verdict'], b: ContentAnswer['verdict']) => (VERDICTS.indexOf(a) >= VERDICTS.indexOf(b) ? a : b)
const both = <Found>(one: readonly Found[], more: readonly Found[], idOf: (found: Found) => string): Found[] => {
  const known = new Set(one.map(idOf))
  return [...one, ...more.filter((found) => !known.has(idOf(found)))]
}

/** The answer for a value with signs, and what the same rules find in it when the opened values stand there. Nothing of these goes on. */
export function withMoreFound<Answer extends ContentAnswer>(answer: Answer, more: ContentAnswer): Answer {
  const harms = both<HarmFinding>(answer.harms ?? [], more.harms ?? [], ({ harm }) => harm)
  const checks = both(answer.checks ?? [], more.checks ?? [], (one) => JSON.stringify([one.check, one.says, one.judged?.path]))
  return {
    ...answer,
    verdict: stricter(answer.verdict, more.verdict),
    found: both<ContentFinding>(answer.found, more.found, ({ kind, by }) => `${kind} ${by ?? ''}`),
    marks: both(answer.marks, more.marks, ({ kind, by }) => `${kind} ${by ?? ''}`),
    gaps: both(answer.gaps, more.gaps, ({ kind, by }) => `${kind} ${by ?? ''}`),
    raisesApproval: answer.raisesApproval || more.raisesApproval,
    ...(harms.length > 0 && { harms }),
    // what a server has judged of the sign holds a sentence, and here it would hold the opened value
    ...(checks.length > 0 && { checks: checks.map((one) => (more.checks?.includes(one) && one.judged ? { ...one, judged: { ...one.judged, sentence: '', words: null } } : one)) }),
    ...(answer.refusedBy === undefined && more.refusedBy && { refusedBy: more.refusedBy }),
  }
}

/** A shorter one stands in half of all answers: `1`, `EUR`. */
const LEAST_FROM_OUTSIDE = 4
/** A shorter one is a word that everybody writes: `Germany`. */
export const SAYS_SOMETHING = 8
const isPart = (char: string | undefined): boolean => char !== undefined && /[\p{L}\p{N}]/u.test(char)
/** `2026` in `2026-12-31` is a part of a day, and `5200` in `5200.75` of another number. */
const goesOn = (sign: string | undefined, next: string | undefined): boolean => sign !== undefined && /[-.,:/]/.test(sign) && next !== undefined && /\d/.test(next)

/** The value with the sign of each of these opened values wherever it stands: as a whole number, or as words of a text. `opened`: by their signs, as they are kept. */
export function withSignsOf(opened: ReadonlyMap<string, string>, value: Json, isFromOutside: boolean): Json {
  const least = isFromOutside ? LEAST_FROM_OUTSIDE : 1
  const all = [...opened].map(([sign, kept]) => ({ sign, is: openedOf(kept) })).filter(({ is }) => typeof is !== 'boolean' && String(is).length >= least)
  if (all.length === 0) return value
  const byText = new Map(all.map(({ sign, is }) => [String(is), sign]))
  const longest = [...byText].sort(([a], [b]) => b.length - a.length)
  const inText = (text: string): string => {
    let made = text
    for (const [words, sign] of longest) {
      let [out, at] = ['', 0]
      for (let from = made.indexOf(words); from >= 0; from = made.indexOf(words, from + 1)) {
        const end = from + words.length
        if (from < at || isInSign(made, from) || (isPart(words[0]) && (isPart(made[from - 1]) || goesOn(made[from - 1], made[from - 2]))) || (isPart(words.at(-1)) && (isPart(made[end]) || goesOn(made[end], made[end + 1])))) continue
        out += made.slice(at, from) + sign
        at = end
      }
      made = out + made.slice(at)
    }
    return made
  }
  const signed = (node: Json): Json => {
    if (typeof node === 'string') return byText.get(node) ?? inText(node)
    if (typeof node === 'number') return byText.get(String(node)) ?? node
    if (Array.isArray(node)) return node.map(signed)
    if (node === null || typeof node !== 'object') return node
    return Object.fromEntries(Object.entries(node).map(([name, one]) => [inText(name), signed(one)]))
  }
  return signed(value)
}
const isInSign = (text: string, at: number): boolean => text.includes('[') && signsIn(text).some(({ start, end }) => start <= at && at < end)
