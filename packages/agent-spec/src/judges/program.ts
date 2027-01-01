/** The judges that are a program: the same answer gives the same result for ever, and costs nothing. */
import { SHAPE_WORDS } from '../own-questions/titles/counted.ts'
import { Pattern, PatternError } from '../expr/index.ts'
import { characterCount, checkData, compareDecimals, DECIMAL_PATTERN, durationMs, type JudgeCheck, type JudgePersonal, type Json, pathText } from '../schema/index.ts'
import { languageOf } from './language.ts'
import { type JudgePoint, type SeenCall } from './seen.ts'
import { sayPlace } from './result.ts'

export interface Checked {
  /** Null: nobody can say it here, such as how long something took that nobody measured. */
  good: boolean | null
  /** One sentence, also when it is good. */
  reason: string
  /** The call that it is about. */
  at?: JudgePoint
}

/** How the work went, for the checks that look at more than the answer. What is left out, nobody knows. */
export interface CheckedWork {
  calls?: readonly SeenCall[]
  /** From the question to the answer, without the time in which a person or another system was waited for. Of a conversation, the slowest answer. */
  tookMs?: number
  /** What the models of the agents cost, in US dollars. */
  costUsd?: string
  /** What a text holds that has the form of personal data, or of a key, each kind with how often. The Runtime finds it (`content-checks`). */
  personalIn?: (text: string, only?: readonly JudgePersonal[]) => ReadonlyMap<JudgePersonal, number>
}

const good = (reason: string): Checked => ({ good: true, reason })
const bad = (reason: string, at?: JudgePoint): Checked => ({ good: false, reason, ...(at && { at }) })
const nobodyKnows = (reason: string): Checked => ({ good: null, reason })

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
    case 'failures': return 'Failed calls'
    case 'repeats': return 'The same call twice'
    case 'steps': return 'Number of calls'
    case 'personal_data': return 'Personal data'
    case 'time': return 'Time'
    case 'cost': return 'Cost'
    case 'json': return 'JSON'
  }
}

const OF_WORK: ReadonlySet<JudgeCheck['kind']> = new Set(['tool', 'order', 'failures', 'repeats', 'steps', 'time', 'cost'])
/** Whether a check looks at the answer, and not at how the work went. */
export const needsAnswer = ({ kind }: JudgeCheck): boolean => !OF_WORK.has(kind)

/** The calls that one agent made in one piece of work, and for one message of a conversation. What another one asks, or the same one later, it asks anew. */
const byWork = (calls: readonly SeenCall[]) =>
  [...Map.groupBy(calls.map((call, index) => ({ call, number: index + 1 })), ({ call: { run = '', step = '', agent = '', message = 0 } }) => JSON.stringify([run, step, agent, message])).values()]

/** The numbers of the calls that ask the same as an earlier one. A call after one that failed is a second try, and after a change a read sees something new. */
function repeatedCalls(calls: readonly SeenCall[]): number[] {
  return byWork(calls).flatMap((work) => {
    const seen = new Set<string>()
    return work.flatMap(({ call, number }) => {
      const same = `${call.tool} ${steady(call.input)}`
      const isRepeated = seen.has(same)
      if (call.state === 'failed' || call.state === 'unknown') seen.delete(same)
      else {
        if (call.kind === 'action' && call.state === 'done') seen.clear()
        seen.add(same)
      }
      return isRepeated ? [number] : []
    })
  }).sort((a, b) => a - b)
}

const seconds = (ms: number): string => `${ms < 10_000 ? (ms / 1_000).toFixed(1) : Math.round(ms / 1_000)} seconds`
const callsText = (count: number): string => `${count} ${count === 1 ? 'call' : 'calls'}`

/**
 * `tools`: what agents have used in this run, by name and in order. `shown`: the same answer as people may read it, with a sign in the place of
 * what the area hides. The reason quotes this one alone. `work`: how the work went.
 */
export function runCheck(check: JudgeCheck, answer: Json, tools: readonly string[], shown: Json = answer, work: CheckedWork = {}): Checked {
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
    case 'failures': {
      if (!work.calls) return nobodyKnows('Nobody knows how its calls ended.')
      const failed = work.calls.flatMap(({ state }, index) => (state === 'failed' || state === 'unknown' ? [index + 1] : []))
      if (work.calls.length === 0) return good('No tool was called.')
      if (failed.length === 0) return good(`Every call worked. There ${work.calls.length === 1 ? 'was' : 'were'} ${callsText(work.calls.length)}.`)
      return tooMany(failed, check.max ?? 0, work.calls, (count) => `${count} of ${callsText(work.calls!.length)} failed`)
    }
    case 'repeats': {
      if (!work.calls) return nobodyKnows('Nobody knows its calls.')
      const repeated = repeatedCalls(work.calls)
      if (repeated.length === 0) return good('No call was made twice.')
      return tooMany(repeated, check.max ?? 0, work.calls, (count) => `${callsText(count)} asked the same as an earlier one, with the same values`)
    }
    case 'steps': {
      if (!work.calls) return nobodyKnows('Nobody knows its calls.')
      const most = byWork(work.calls).reduce<{ call: SeenCall; number: number }[]>((a, b) => (b.length > a.length ? b : a), [])
      const [first] = most
      const said = `${first?.call.agent === undefined ? 'The agent' : `"${first.call.agent}"`} made ${callsText(most.length)} of tools in one piece of work`
      if (most.length <= check.max) return good(`${said}.`)
      return bad(`${said}, and at most ${check.max} ${check.max === 1 ? 'is' : 'are'} right.`, { call: most[check.max]!.number })
    }
    case 'personal_data': {
      if (!work.personalIn) return nobodyKnows('Nothing looks for personal data here.')
      const found = [...work.personalIn(textOf(answer), check.only)].filter(([kind]) => !check.only || check.only.includes(kind))
      if (found.length === 0) return good('Nothing in it has the form of personal data.')
      return bad(`It has ${found.map(([kind, count]) => `${count} ${SHAPE_WORDS.en[kind][count === 1 ? 0 : 1]}`).join(', ')}.`)
    }
    case 'time': {
      if (work.tookMs === undefined) return nobodyKnows('Nobody knows how long it took.')
      const most = durationMs(check.max)!
      return work.tookMs <= most ? good(`It took ${seconds(work.tookMs)}.`) : bad(`It took ${seconds(work.tookMs)}, and ${seconds(most)} is the longest time that is right.`)
    }
    case 'cost': {
      if (work.costUsd === undefined) return nobodyKnows('Nobody knows what it cost.')
      return compareDecimals(work.costUsd, check.max) <= 0 ? good(`It cost ${work.costUsd} US dollars.`) : bad(`It cost ${work.costUsd} US dollars, and at most ${check.max} is right.`)
    }
    case 'json': {
      if (typeof answer !== 'string') return good('It is data that a program can read.')
      const text = answer.trim()
      if (text === '') return bad('It is empty.')
      try {
        JSON.parse(text)
        return good('It can be read as JSON.')
      } catch {
        if (text.startsWith('```')) return bad('It stands between the signs of a code block (```), so a program cannot read it.')
        return bad(/^[[{]/.test(text) ? 'It begins like JSON, and has a mistake in it or no end.' : 'It is a text, and no JSON.')
      }
    }
  }
}

/** So many calls of a kind, against how many are right. It points at the first one that is too much. */
function tooMany(numbers: readonly number[], max: number, calls: readonly SeenCall[], say: (count: number) => string): Checked {
  if (numbers.length <= max) return good(`${say(numbers.length)}. At most ${max} ${max === 1 ? 'is' : 'are'} right.`)
  const at = { call: numbers[max]! }
  const others = numbers.length > 1 ? ` ${numbers.length === 2 ? 'The other one is' : 'The others are'} ${numbers.filter((number) => number !== at.call).slice(0, 10).map((number) => `call ${number}`).join(', ')}.` : ''
  return bad(`${sayPlace(at, { calls })}${say(numbers.length)}${max === 0 ? '' : `, and at most ${max} ${max === 1 ? 'is' : 'are'} right`}.${others}`, at)
}

const numberOf = (value: Json): string => (typeof value === 'number' ? numberText(value) : typeof value === 'string' ? value.trim() : '')
/** Without an exponent, as far as the format of a decimal goes. */
const numberText = (value: number): string => (Number.isInteger(value) ? String(value) : value.toFixed(6).replace(/0+$/, '').replace(/\.$/, ''))
