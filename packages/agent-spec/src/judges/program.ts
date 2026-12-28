/** The judges that are a program: the same answer gives the same result for ever, and costs nothing. */
import { Pattern, PatternError } from '../expr/index.ts'
import { characterCount, checkData, compareDecimals, DECIMAL_PATTERN, type JudgeCheck, type Json, pathText } from '../schema/index.ts'
import { languageOf } from './language.ts'

export interface Checked {
  good: boolean
  /** One sentence, also when it is good. */
  reason: string
}

const good = (reason: string): Checked => ({ good: true, reason })
const bad = (reason: string): Checked => ({ good: false, reason })

/** What a person reads of an answer: its texts and numbers. */
export function textOf(answer: Json): string {
  if (answer === null) return ''
  if (typeof answer !== 'object') return String(answer)
  return Object.values(answer).map((value) => textOf(value as Json)).filter((text) => text !== '').join('\n')
}

const plain = (text: string): string => text.normalize('NFC').toLowerCase().replaceAll(/\s+/gu, ' ')
const short = (text: string): string => (characterCount(text) > 80 ? `${[...text].slice(0, 79).join('')}…` : text)
const say = (value: Json): string => `"${short(typeof value === 'string' ? value : JSON.stringify(value))}"`
const list = (words: readonly string[]): string => words.map((word) => `"${short(word)}"`).join(', ')
const times = (count: number): string => (count === 1 ? 'once' : `${count} times`)

/** One text for one value, in whatever order its fields stand. */
const steady = (value: Json): string =>
  JSON.stringify(value, (_, inner: unknown) => (typeof inner === 'object' && inner !== null && !Array.isArray(inner) ? Object.fromEntries(Object.entries(inner).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) : inner))

const WORD = /[\p{L}\p{N}]+(?:['’-][\p{L}\p{N}]+)*/gu

/** What is wrong with the pattern of a check, or null. */
export function patternProblem(pattern: string): string | null {
  try {
    new Pattern(pattern)
    return null
  } catch (error) {
    if (error instanceof PatternError) return error.message
    throw error
  }
}

/** What a check is called where no person gave it a title. */
export function titleOfCheck(check: JudgeCheck): string {
  switch (check.kind) {
    case 'contains': return check.how === 'none' ? 'Words that must not be there' : 'Words that have to be there'
    case 'equals': return 'Exactly this answer'
    case 'pattern': return 'Pattern'
    case 'shape': return 'Shape'
    case 'length': return 'Length'
    case 'language': return 'Language'
    case 'number': return 'Number within a range'
    case 'tool': return `Use of ${check.tool}`
    case 'order': return 'Order of the tools'
  }
}

/** Whether a check looks at the answer, and not at the tools. */
export const needsAnswer = ({ kind }: JudgeCheck): boolean => kind !== 'tool' && kind !== 'order'

/**
 * `tools`: what agents have used in this run, by name and in order. `shown`: the same answer as people may read it, with a sign in the place of
 * what the area hides. The reason quotes this one alone.
 */
export function runCheck(check: JudgeCheck, answer: Json, tools: readonly string[], shown: Json = answer): Checked {
  switch (check.kind) {
    case 'contains': {
      const text = plain(textOf(answer))
      const found = check.words.filter((word) => text.includes(plain(word).trim()))
      const missing = check.words.filter((word) => !found.includes(word))
      if (check.how === 'none') return found.length === 0 ? good('None of these words stands in it.') : bad(`It has ${list(found)}.`)
      if (check.how === 'any') return found.length > 0 ? good(`It has ${list(found)}.`) : bad(`It has none of ${list(missing)}.`)
      return missing.length === 0 ? good('It has all of these words.') : bad(`${list(missing)} ${missing.length === 1 ? 'is' : 'are'} missing.`)
    }
    case 'equals': {
      const same = typeof check.value === 'string' && typeof answer === 'string' ? answer.normalize('NFC').trim() === check.value.normalize('NFC').trim() : steady(answer) === steady(check.value as Json)
      return same ? good('It is the same.') : bad(`It is ${say(shown)}, and not ${say(check.value as Json)}.`)
    }
    case 'pattern': {
      const text = textOf(answer)
      const isWanted = check.found ?? true
      // its time grows with the length of the text and not faster, whatever the pattern is
      const isFound = new Pattern(check.pattern).test(text.normalize('NFC'), () => {})
      return isFound === isWanted ? good(isFound ? 'The pattern is found.' : 'The pattern is not found.') : bad(isFound ? 'The pattern is found, and it must not be there.' : 'The pattern is not found.')
    }
    case 'shape': {
      let value: unknown = answer
      if (typeof answer === 'string' && check.shape.type !== 'string') {
        try {
          value = JSON.parse(answer)
        } catch {
          return bad('It is a text, and no JSON.')
        }
      }
      const [problem] = checkData(check.shape, value)
      return problem === undefined ? good('It has the shape.') : bad(`${problem.path.length === 0 ? '' : `${pathText([...problem.path])}: `}${problem.message}`)
    }
    case 'length': {
      const text = textOf(answer)
      const count = check.of === 'words' ? (text.match(WORD)?.length ?? 0) : characterCount(text)
      const has = `It has ${count} ${count === 1 ? check.of.slice(0, -1) : check.of}`
      if (check.min !== undefined && count < check.min) return bad(`${has}, and at least ${check.min} are needed.`)
      if (check.max !== undefined && count > check.max) return bad(`${has}, and at most ${check.max} are right.`)
      return good(`${has}.`)
    }
    case 'language': {
      const text = textOf(answer)
      if (!/\p{L}/u.test(text)) return bad('There is no text.')
      const found = languageOf(text)
      if (found === null) return good(`It is too short to tell its language. Nothing says that it is not "${check.language}".`)
      return found === check.language ? good(`It is written in "${found}".`) : bad(`It is written in "${found}", and not in "${check.language}".`)
    }
    case 'number': {
      const text = numberOf(answer)
      const said = numberOf(shown)
      if (!DECIMAL_PATTERN.test(text)) return bad(`${say(shown)} is no number.`)
      if (check.min !== undefined && compareDecimals(text, check.min) < 0) return bad(`${said} is less than ${check.min}.`)
      if (check.max !== undefined && compareDecimals(text, check.max) > 0) return bad(`${said} is more than ${check.max}.`)
      return good(`${said} is within the range.`)
    }
    case 'tool': {
      const count = tools.filter((tool) => tool === check.tool).length
      const min = check.min ?? (check.max === 0 ? 0 : 1)
      const used = `"${check.tool}" was ${count === 0 ? 'not used' : `used ${times(count)}`}`
      if (count < min) return bad(`${used}, and at least ${times(min)} is needed.`)
      if (check.max !== undefined && count > check.max) return bad(check.max === 0 ? `${used}, and it must not be.` : `${used}, and at most ${times(check.max)} is right.`)
      return good(`${used}.`)
    }
    case 'order': {
      const first = check.tools.map((tool) => tools.indexOf(tool))
      const missing = check.tools.filter((_, index) => first[index] === -1)
      if (missing.length > 0) return bad(`${list(missing)} ${missing.length === 1 ? 'was' : 'were'} not used.`)
      const wrong = first.findIndex((place, index) => index > 0 && place < first[index - 1]!)
      return wrong === -1 ? good('They were used in this order.') : bad(`"${check.tools[wrong]}" was used before "${check.tools[wrong - 1]}".`)
    }
  }
}

const numberOf = (value: Json): string => (typeof value === 'number' ? numberText(value) : typeof value === 'string' ? value.trim() : '')
/** Without an exponent, as far as the format of a decimal goes. */
const numberText = (value: number): string => (Number.isInteger(value) ? String(value) : value.toFixed(6).replace(/0+$/, '').replace(/\.$/, ''))
