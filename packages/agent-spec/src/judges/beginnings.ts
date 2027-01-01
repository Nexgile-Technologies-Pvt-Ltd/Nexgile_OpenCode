/**
 * Six programs to begin with, for a judge that is a program (EVA-5). Each works as it stands, and gives the same mark in both languages. Where the shape of the answer is known, the names of
 * its fields stand in it already. So somebody takes one and changes what the own business does otherwise: they are short, and they say what they compare.
 */
import type { DataSchema, JudgeScale, JudgeSees, JudgeValues, ScriptLanguage } from '../schema/index.ts'

export const BEGINNINGS = ['sums', 'dates', 'words', 'system', 'shape', 'alike'] as const
export type BeginningId = (typeof BEGINNINGS)[number]

export interface Beginning {
  id: BeginningId
  /** What the judge is called. */
  title: string
  description: string
  sees: readonly JudgeSees[]
  /** Left out: right and wrong. */
  scale?: JudgeScale
  goodFrom?: number
  values: JudgeValues
  programs: Readonly<Record<ScriptLanguage, string>>
}

/** What is known of the answer that is judged, and of the tools that its agents have. */
export interface AboutAnswer {
  shape?: DataSchema
  tools?: readonly string[]
}

interface Names {
  lines: string
  amount: string
  total: string
  number: string
  dates: string[]
  word: string
  text: string
  tool: string
  needed: string[]
}
const USUAL: Names = { lines: 'lines', amount: 'amount', total: 'total', number: 'number', dates: ['ordered', 'delivered', 'paid'], word: 'reason', text: 'answer', tool: 'get-invoice', needed: ['number', 'total'] }

const MONEY = /(?:^|_)(?:total|sum|amount|price|net|gross)(?:$|_)/i
const spelled = (name: string): string => name.replace(/([a-z])([A-Z])/g, '$1_$2')
const isAmount = (schema: DataSchema): boolean => schema.type === 'integer' || (schema.type === 'string' && schema.format === 'decimal')
const isDay = (schema: DataSchema): boolean => schema.type === 'string' && (schema.format === 'date' || schema.format === 'date-time')
const isText = (schema: DataSchema): boolean => schema.type === 'string' && schema.format === undefined && schema.enum === undefined

/** The fields of the answer that these programs mean, as far as its shape says it. */
function namesFor({ shape, tools = [] }: AboutAnswer): Names {
  const fields = Object.entries(shape?.type === 'object' ? shape.properties : {})
  const nameOf = (found: readonly [string, DataSchema] | undefined, usual: string): string => found?.[0] ?? usual
  const amounts = (some: ReadonlyArray<readonly [string, DataSchema]>) => some.find(([name, schema]) => isAmount(schema) && MONEY.test(spelled(name))) ?? some.find(([, schema]) => isAmount(schema))
  const rows = fields.flatMap(([name, schema]) => (schema.type === 'array' && schema.items.type === 'object' ? [{ name, amount: amounts(Object.entries(schema.items.properties)) }] : [])).find(({ amount }) => amount !== undefined)
  const days = fields.filter(([, schema]) => isDay(schema)).map(([name]) => name)
  const isNumber = (name: string): boolean => /(?:^|_)(?:number|no|id|key)$/i.test(spelled(name))
  const texts = fields.filter(([name, schema]) => isText(schema) && !isNumber(name))
  const required = shape?.type === 'object' ? (shape.required ?? []) : []
  const total = nameOf(amounts(fields), USUAL.total)
  const number = nameOf(fields.find(([name, schema]) => isText(schema) && isNumber(name)), USUAL.number)
  return {
    lines: rows?.name ?? USUAL.lines, amount: rows?.amount?.[0] ?? USUAL.amount, total, number,
    dates: days.length > 1 ? days.slice(0, 5) : USUAL.dates,
    word: nameOf(texts.find(([name]) => /(?:reason|kind|state|status|category|group)$/i.test(name)) ?? texts[0], USUAL.word),
    text: nameOf(texts.find(([, schema]) => schema.type === 'string' && (schema.maxLength ?? Infinity) >= 500) ?? texts[0], USUAL.text),
    tool: tools[0] ?? USUAL.tool,
    needed: required.length > 0 ? required.slice(0, 10) : USUAL.needed.map((one) => (one === 'number' ? number : total)),
  }
}

type Make = (names: Names) => Omit<Beginning, 'id'>

const sums: Make = ({ lines, amount, total }) => ({
  title: 'Sums are right', description: 'The amounts of all lines together are the total.', sees: [], values: { tolerance: '0.01' },
  programs: {
    python: `from decimal import Decimal


def judge(seen, tolerance="0.01"):
    lines = seen["output"]["${lines}"]
    total = Decimal(str(seen["output"]["${total}"]))
    summed = sum((Decimal(str(line["${amount}"])) for line in lines), Decimal(0))
    if abs(summed - total) > Decimal(str(tolerance)):
        return {"mark": "wrong", "reason": f"{total} is not {summed}", "places": ["${total}"]}
    return {"mark": "right", "reason": f"{len(lines)} lines make {summed}"}
`,
    javascript: `// Counted in millionths, so that no digit is lost on the way
const units = (group, name) => {
  if (group[name] === undefined) throw new ReferenceError(\`\${name} is not defined\`)
  const number = group[name] === null || group[name] === '' ? NaN : Number(group[name])
  if (Number.isNaN(number)) throw new RangeError(\`\${name} is no number\`)
  return Math.round(number * 1_000_000)
}

export function judge(seen, { tolerance }) {
  const lines = seen.output.${lines}.map((line) => units(line, '${amount}'))
  const total = units(seen.output, '${total}')
  const summed = lines.reduce((sum, amount) => sum + amount, 0)
  if (Math.abs(summed - total) > units({ tolerance }, 'tolerance')) {
    return { mark: 'wrong', reason: \`\${(total / 1_000_000).toFixed(2)} is not \${(summed / 1_000_000).toFixed(2)}\`, places: ['${total}'] }
  }
  return { mark: 'right', reason: \`\${lines.length} lines make \${(summed / 1_000_000).toFixed(2)}\` }
}
`,
  },
})

const dates: Make = ({ dates: order }) => ({
  title: 'Dates are in order', description: 'No date is before the one that has to come first.', sees: [], values: { order },
  programs: {
    python: `from datetime import date


def judge(seen, order=()):
    answer = seen["output"]
    # A date that is not there yet is left out
    dates = [(name, date.fromisoformat(answer[name][:10])) for name in order if answer.get(name)]
    if not dates:
        return {"mark": "wrong", "reason": f"None of these dates is there: {', '.join(order)}", "places": list(order)}
    for (first, before), (second, after) in zip(dates, dates[1:]):
        if after < before:
            return {"mark": "wrong", "reason": f"{second} is {after}, and {first} is {before}", "places": [second]}
    return {"mark": "right", "reason": f"Dates that are there, in their order: {len(dates)}"}
`,
    javascript: `const day = (value) => {
  const text = String(value).slice(0, 10)
  const date = new Date(\`\${text}T00:00:00Z\`)
  if (Number.isNaN(date.getTime()) || !date.toISOString().startsWith(text)) throw new RangeError('This is no date')
  return text
}

export function judge(seen, { order = [] }) {
  const answer = seen.output
  // A date that is not there yet is left out
  const dates = order.filter((name) => answer[name]).map((name) => [name, day(answer[name])])
  if (dates.length === 0) return { mark: 'wrong', reason: \`None of these dates is there: \${order.join(', ')}\`, places: order }
  for (const [index, [second, after]] of dates.entries()) {
    const [first, before] = dates[index - 1] ?? [second, after]
    if (after < before) return { mark: 'wrong', reason: \`\${second} is \${after}, and \${first} is \${before}\`, places: [second] }
  }
  return { mark: 'right', reason: \`Dates that are there, in their order: \${dates.length}\` }
}
`,
  },
})

const words: Make = ({ word }) => ({
  title: 'Only words of the list', description: 'What stands in a field is one of the words of a list.', sees: [], values: { words: ['damaged', 'too late', 'wrong part'] },
  programs: {
    python: `def judge(seen, words=()):
    found = seen["output"]["${word}"]
    found = found if isinstance(found, list) else [found]
    known = {word.strip().lower() for word in words}
    others = [str(one) for one in found if str(one).strip().lower() not in known]
    if others:
        return {"mark": "wrong", "reason": f"Not in the list: {', '.join(others)}", "places": ["${word}"]}
    return {"mark": "right", "reason": "Every word stands in the list"}
`,
    javascript: `export function judge(seen, { words = [] }) {
  if (seen.output.${word} === undefined) throw new ReferenceError('${word} is not defined')
  const found = [seen.output.${word}].flat()
  const known = new Set(words.map((word) => word.trim().toLowerCase()))
  const others = found.filter((one) => !known.has(String(one).trim().toLowerCase()))
  if (others.length > 0) return { mark: 'wrong', reason: \`Not in the list: \${others.join(', ')}\`, places: ['${word}'] }
  return { mark: 'right', reason: 'Every word stands in the list' }
}
`,
  },
})

const system: Make = ({ total, tool }) => ({
  title: 'As the system says', description: 'A field of the answer has the value that a system has given.', sees: ['calls'], values: { tool, field: total },
  programs: {
    python: `from decimal import Decimal, InvalidOperation


def is_same(one, other):
    try:
        return Decimal(str(one)) == Decimal(str(other))
    except InvalidOperation:
        return str(one).strip() == str(other).strip()


def judge(seen, tool, field):
    said = [call for call in seen["calls"] if call["tool"] == tool and call["state"] == "done"]
    if not said:
        return {"mark": "wrong", "reason": f"{tool} was not asked"}
    # What the system said last counts
    answer, last = seen["output"][field], said[-1]
    if not is_same(answer, last["output"][field]):
        reason = f"The answer says {answer}, and the system says {last['output'][field]}"
        return {"mark": "wrong", "reason": reason, "places": [field, {"call": last["number"]}]}
    return {"mark": "right", "reason": f"Both say {answer}"}
`,
    javascript: `const isNumber = (value) => String(value).trim() !== '' && !Number.isNaN(Number(value))
const isSame = (one, other) => (isNumber(one) && isNumber(other) ? Number(one) === Number(other) : String(one).trim() === String(other).trim())

export function judge(seen, { tool, field }) {
  // What the system said last counts
  const last = seen.calls.findLast((call) => call.tool === tool && call.state === 'done')
  if (!last) return { mark: 'wrong', reason: \`\${tool} was not asked\` }
  const [answer, said] = [seen.output[field], last.output[field]]
  if (answer === undefined || said === undefined) throw new ReferenceError(\`\${field} is not defined\`)
  if (!isSame(answer, said)) {
    return { mark: 'wrong', reason: \`The answer says \${answer}, and the system says \${said}\`, places: [field, { call: last.number }] }
  }
  return { mark: 'right', reason: \`Both say \${answer}\` }
}
`,
  },
})

const shape: Make = ({ number, total, needed }) => ({
  title: 'Shape and rules', description: 'Every field is there, a number looks as it has to, and an amount is not above its limit. One point less for each mistake.', sees: [],
  scale: { levels: ['Four mistakes or more', 'Three mistakes', 'Two mistakes', 'One mistake', 'Everything is as it has to be'] }, goodFrom: 5,
  values: { needed, pattern: '^INV-[0-9]{4}$', most: '10000' },
  programs: {
    python: `import re
from decimal import Decimal


def judge(seen, needed=(), pattern="", most="10000"):
    answer = seen["output"]
    wrong = {name: "is not there" for name in needed if answer.get(name) in (None, "", [])}
    number, total = answer.get("${number}"), answer.get("${total}")
    if number and not re.search(pattern, str(number)):
        wrong["${number}"] = "does not look as it has to"
    if total and Decimal(str(total)) > Decimal(str(most)):
        wrong["${total}"] = f"is more than {most}"
    reason = ", ".join(f"{name} {what}" for name, what in wrong.items())
    return {"mark": max(1, 5 - len(wrong)), "reason": reason or "Everything is as it has to be", "places": list(wrong)}
`,
    javascript: `export function judge(seen, { needed = [], pattern = '', most = '10000' }) {
  const answer = seen.output
  const isEmpty = (value) => value === undefined || value === null || value === '' || (Array.isArray(value) && value.length === 0)
  const wrong = Object.fromEntries(needed.filter((name) => isEmpty(answer[name])).map((name) => [name, 'is not there']))
  const { ${number === 'number' ? 'number' : `${number}: number`}, ${total === 'total' ? 'total' : `${total}: total`} } = answer
  if (number && !new RegExp(pattern).test(String(number))) wrong.${number} = 'does not look as it has to'
  if (total && Number(total) > Number(most)) wrong.${total} = \`is more than \${most}\`
  const reason = Object.entries(wrong).map(([name, what]) => \`\${name} \${what}\`).join(', ')
  const places = Object.keys(wrong)
  return { mark: Math.max(1, 5 - places.length), reason: reason || 'Everything is as it has to be', places }
}
`,
  },
})

const alike: Make = ({ text }) => ({
  title: 'Nearly the same words', description: 'How many of the words are those of another text: the answer that a test knows to be right, or the text that stands here.', sees: [],
  scale: 'percent', goodFrom: 80, values: { text: 'Thank you for your message. We look at it and write to you within two days.' },
  programs: {
    python: `import re
from collections import Counter


def words(text):
    return Counter(re.findall(r"\\w+", text.lower()))


def judge(seen, text):
    # The answer that a test knows to be right counts more
    found, right = words(seen["output"]["${text}"]), words(seen["known"] or text)
    both, together = sum((found & right).values()), sum(found.values()) + sum(right.values())
    percent = 200 * both // together if together else 100
    return {"mark": percent, "reason": f"{both} words are the same", "places": ["${text}"]}
`,
    javascript: `const words = (text) => text.toLowerCase().match(/[\\p{L}\\p{N}_]+/gu) ?? []

export function judge(seen, { text }) {
  if (seen.output.${text} === undefined) throw new ReferenceError('${text} is not defined')
  // The answer that a test knows to be right counts more
  const [found, right] = [words(seen.output.${text}), words(seen.known ?? text)]
  const left = Map.groupBy(right, (word) => word)
  const both = found.filter((word) => left.get(word)?.pop() !== undefined).length
  const together = found.length + right.length
  return { mark: together === 0 ? 100 : Math.floor((200 * both) / together), reason: \`\${both} words are the same\`, places: ['${text}'] }
}
`,
  },
})

const MAKE: Readonly<Record<BeginningId, Make>> = { sums, dates, words, system, shape, alike }
/** One of the six, with the names of the fields of this answer. */
export const beginWith = (id: BeginningId, about: AboutAnswer = {}): Beginning => ({ id, ...MAKE[id](namesFor(about)) })
