/**
 * A word that somebody typed as a regular expression of PostgreSQL, which finds it in a text as it was written: ten times as fast as bringing each text into the form
 * that is compared (`wordForm`), and it finds the same. A letter stands for each sign that is compared as this letter, and between two of them there may be what is left
 * out. A sign can also stand for several letters (the "ß" for "ss", one sign of a PDF for "fi"), and a word begins or ends in the middle of it: "gros" finds "Groß".
 */
import { wordForm } from '@nexgile/agent-spec/signs'

const quoted = (code: number): string => (/[a-z0-9]/i.test(String.fromCharCode(code)) ? String.fromCharCode(code) : `\\u${code.toString(16).padStart(4, '0')}`)
/** The signs as they stand in brackets, with a dash for three and more that follow each other. */
function within(signs: string): string {
  const codes = Array.from(signs, (sign) => sign.charCodeAt(0)).sort((a, b) => a - b)
  let out = ''
  for (let at = 0; at < codes.length; ) {
    let to = at
    while (codes[to + 1] === codes[to]! + 1) to++
    out += to - at > 1 ? `${quoted(codes[at]!)}-${quoted(codes[to]!)}` : codes.slice(at, to + 1).map(quoted).join('')
    at = to + 1
  }
  return out
}
const classOf = (signs: string): string => (signs.length === 1 ? quoted(signs.charCodeAt(0)) : `[${within(signs)}]`)

/** A sign for more letters than these is not in the expression: a text with one is brought into the form that is compared. */
const LETTERS = 3
/** So many ways to write the same few letters are still a short expression. */
const WAYS = 40

interface Signs {
  /** By what they are compared as: one letter, or up to `LETTERS`. */
  as: ReadonlyMap<string, string>
  /** What is compared as several letters, by the letters it begins with, and by those it ends with. */
  begin: ReadonlyMap<string, string>
  end: ReadonlyMap<string, string>
  leftOut: string
  long: ReadonlyArray<{ sign: string; as: string }>
}
let signs: Signs | null = null
function signsOf(): Signs {
  if (signs) return signs
  const [as, begin, end] = [new Map<string, string>(), new Map<string, string>(), new Map<string, string>()]
  const long: { sign: string; as: string }[] = []
  let leftOut = ''
  const add = (to: Map<string, string>, letters: string, sign: string) => to.set(letters, (to.get(letters) ?? '') + sign)
  for (let code = 0x21; code < 0xfffe; code++) {
    if (code >= 0xd800 && code < 0xe000) continue
    const sign = String.fromCharCode(code)
    const letters = wordForm(sign)
    if (letters === '') leftOut += sign
    else if (letters.length > LETTERS) long.push({ sign, as: letters })
    else if (letters !== sign || letters.length > 1) add(as, letters, sign)
    for (let count = 1; count < Math.min(letters.length, LETTERS + 1) && letters.length <= LETTERS; count++) {
      add(begin, letters.slice(0, count), sign)
      add(end, letters.slice(-count), sign)
    }
  }
  return (signs = { as, begin, end, leftOut, long })
}

/** Letters, numbers and pictures beyond the first 65,536 signs that are compared as others, such as a bold "A" of mathematics; the pictures of chats are not among them. */
const BEYOND = '\\U00010000-\\U0001F2FF\\U0001FB00-\\U0010FFFF'

/** `finds`: the expression. `unsure`: a text that has one of these signs, and in which the expression finds nothing, is compared in the other way. Null: each text is. `between`: what is left out, as it can stand between two letters. */
export function patternOf(word: string): { finds: string; unsure: string; between: string } | null {
  const typed = wordForm(word)
  const { as, begin, end, leftOut, long } = signsOf()
  if (typed === '' || /[\ud800-\udfff\s\0]/.test(typed)) return null
  const last = typed.length
  // from a place to the next one, by one sign: `to` is the end of the word also for a sign that goes on behind it
  const stepsFrom = Array.from(typed, (letter, at) => {
    const steps = [{ to: at + 1, sign: classOf(letter + (as.get(letter) ?? '')) }]
    for (let count = 2; count <= LETTERS && at + count <= last; count++) {
      const many = as.get(typed.slice(at, at + count))
      if (many) steps.push({ to: at + count, sign: classOf(many) })
    }
    const goesOn = last - at < LETTERS ? begin.get(typed.slice(at)) : undefined
    if (goesOn) steps.push({ to: last, sign: classOf(goesOn) })
    return steps
  })
  for (let count = 1; count < LETTERS && count <= last; count++) {
    const before = end.get(typed.slice(0, count))
    if (before) stepsFrom[0]!.push({ to: count, sign: classOf(before) })
  }
  // one letter in the middle of three
  const inside = last > LETTERS - 2 ? '' : [...as].filter(([letters]) => letters.length === LETTERS && letters.slice(1, -1) === typed).map(([, all]) => all).join('')
  if (inside) stepsFrom[0]!.push({ to: last, sign: classOf(inside) })
  const between = `[${within(leftOut)}]*`
  const parts: string[] = []
  for (let from = 0; from < last; ) {
    // as far as any way goes that begins in this part
    let to = from + 1
    for (let at = from; at < to; at++) to = Math.max(to, ...stepsFrom[at]!.map((step) => step.to))
    const ways = (at: number): string[] => (at === to ? [''] : stepsFrom[at]!.flatMap((step) => ways(step.to).map((rest) => step.sign + (rest === '' ? '' : between + rest))))
    if (to - from > 10) return null
    const all = ways(from)
    if (all.length > WAYS) return null
    parts.push(all.length === 1 ? all[0]! : `(?:${all.join('|')})`)
    from = to
  }
  return { finds: parts.join(between), between, unsure: `[${within(long.filter((one) => [...one.as].some((letter) => typed.includes(letter))).map(({ sign }) => sign).join(''))}${BEYOND}]` }
}
