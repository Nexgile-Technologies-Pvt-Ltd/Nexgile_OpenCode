/**
 * The questions that a procedure leaves open, from a fixed list, and nothing is filled in for them: what happens at exactly the limit, who
 * decides when that person is away, from which day, in which currency, and what if something is not known.
 *
 * What the cases of a rule leave open is found by trying them out: the rule decides at each limit, just below and just above it.
 */
import { startOf } from '@nexgile/agent-spec/cut'
import type { Json } from '@nexgile/agent-spec/schema'
import { checkRule, evaluateRule, type CheckedRule } from '@nexgile/agent-spec/tables'
import type { OpenPoint, Risk } from '../entry/open.ts'
import { currenciesIn, plainNumber } from './amounts.ts'
import type { FoundDates, FoundRole, FoundRule } from './answer.ts'
import type { ReadDocument } from './document.ts'
import { signsOf } from './quotes.ts'
import { inputOf, jsonOf, ruleForm, type Known, type Reading, type RuleForm } from './reading.ts'

const question = (code: string, risk: Risk, text: string, field?: string): OpenPoint => ({ kind: 'question', code, ...(field === undefined ? {} : { field }), risk, text })

/** Questions that would come back at every rule are asked once in a document: for each role, for each value, and for the day. */
export class AskedOnce {
  readonly #asked = new Set<string>()
  once(what: string): boolean {
    if (this.#asked.has(what)) return false
    this.#asked.add(what)
    return true
  }
}

/** Cases that are tried for one rule. A rule with more of them is tried in part. */
const MOST_TRIES = 2_000

interface Tried { input: Record<string, Json>; at: { ask: string; value: string } | null }

/** The values of one input that are worth a try: each limit and its neighbours, each word, and one that nobody named. */
function triesOf(known: Known, { cases }: Reading): { json: Json; limit: string | null }[] {
  const conditions = cases.flatMap(({ when }) => when).filter(({ ask }) => ask === known.name)
  const named = [...new Set(conditions.flatMap(({ values }) => values))]
  if (known.kind === 'yes_no') return [true, false].map((json) => ({ json, limit: null }))
  if (known.kind === 'date') return named.flatMap((day) => [-1, 0, 1].map((by) => ({ json: new Date(Date.parse(`${String(day)}T00:00:00Z`) + by * 86_400_000).toISOString().slice(0, 10), limit: by === 0 ? String(day) : null })))
  if (known.kind === 'amount' || known.kind === 'number') {
    const step = known.kind === 'amount' || known.parts ? 0.01 : 1
    const all = new Map<string, string | null>()
    for (const value of named) for (const by of [0, -1, 1]) {
      const near = plainNumber((Number(value) + by * step).toFixed(step === 1 ? 0 : 6))
      if (!near.startsWith('-') && (by === 0 || !all.has(near))) all.set(near, by === 0 ? String(value) : (all.get(near) ?? null))
    }
    return [...all].map(([value, limit]) => ({ json: jsonOf(known, value), limit }))
  }
  return [...named.map((word) => ({ json: String(word) as Json, limit: null })), { json: 'something else', limit: null }]
}

function tries(reading: Reading): Tried[] {
  let all: Tried[] = [{ input: {}, at: null }]
  for (const known of reading.asks) {
    const values = triesOf(known, reading)
    if (values.length === 0) return []
    all = all.flatMap((one) => values.map(({ json, limit }) => ({ input: { ...one.input, [known.name]: json }, at: limit === null ? one.at : { ask: known.title, value: limit } }))).slice(0, MOST_TRIES)
  }
  return all
}

const RUN = { id: 'draft', caseId: null, startedAt: '2026-01-01T00:00:00Z', timeZone: 'UTC' }

/** What a checked rule decides, or why it cannot. */
type Decided = { is: 'value'; value: string } | { is: 'nothing' } | { is: 'several'; rows: string[] } | { is: 'broken' }
function decided(rule: CheckedRule, input: Json): Decided {
  const result = evaluateRule(rule, input, RUN)
  if (result.ok) return { is: 'value', value: JSON.stringify(result.output) }
  return result.code === 'no_row' ? { is: 'nothing' } : result.code === 'several_rows' ? { is: 'several', rows: result.rows ?? [] } : { is: 'broken' }
}

const say = (json: Json): string => (typeof json === 'boolean' ? (json ? 'yes' : 'no') : String(json))
/** "“Amount” is 500.00 and “Country” is France". */
const sayCase = (reading: Reading, input: Record<string, Json>): string => reading.asks.map((known) => `“${known.title}” is ${say(input[known.name]!)}${known.unit !== null && known.unit !== 'percent' ? ` ${known.unit.replaceAll('_', ' ')}` : known.unit === 'percent' ? ' %' : ''}`).join(' and ')

/** What the cases of a rule leave open or decide twice. */
export function gapsOfCases(reading: Reading, form: RuleForm): OpenPoint[] {
  if (!form.table) return []
  const { checked } = checkRule({ id: 'draft', ...form })
  if (!checked) return []
  const field = 'table'
  const points: OpenPoint[] = []
  const all = tries(reading).map((one) => ({ ...one, decided: decided(checked, one.input) }))
  const valueOf = (row: string) => reading.cases[Number(row.slice('case-'.length)) - 1]!.gives
  const twice = all.find(({ decided: one }) => one.is === 'several' && new Set(one.rows.map(valueOf)).size > 1)
  if (twice && twice.decided.is === 'several') {
    const both = [...new Set(twice.decided.rows.map((row) => say(valueOf(row))))]
    points.push(twice.at !== null && !all.some((one) => one.at === null && one.decided.is === 'several' && new Set(one.decided.rows.map(valueOf)).size > 1)
      ? question('at_the_limit', 'high', `What holds at exactly ${twice.at.value} for “${twice.at.ask}”? Two cases fit: ${both.map((one) => `“${one}”`).join(' and ')}.`, field)
      : question('several_fit', 'high', `Two cases fit when ${sayCase(reading, twice.input)}: ${both.map((one) => `“${one}”`).join(' and ')}. Do both hold, or only one of them? Until somebody says it, a run stops there.`, field))
  }
  // One case alone says something about that case only. Two cases with a hole between them are a question.
  if (reading.cases.length < 2) return points
  const nothing = all.filter(({ decided: one }) => one.is === 'nothing')
  const limit = nothing.find(({ at }) => at !== null)
  const atLimits = nothing.length > 0 && nothing.every(({ at }) => at !== null)
  if (atLimits && limit) points.push(question('at_the_limit', 'high', `What holds at exactly ${limit.at!.value} for “${limit.at!.ask}”? The text says what holds below it and above it, and not at the limit itself.`, field))
  else if (nothing.length > 0) points.push(question('not_covered', 'middle', `What holds when ${sayCase(reading, (nothing.find(({ at }) => at === null) ?? nothing[0]!).input)}? The text does not say it, and a run stops there.`, field))
  return points
}

/** The reading with what nobody said and everybody means, and with what the draft assumes for it. */
export function completed(read: Reading, role: string | null): { reading: Reading; points: OpenPoint[] } {
  // What is computed has no `decided_by`, and the person who does it would be lost: "warehouse manager: largest deduction"
  const reading = role === null || read.gives.kind === 'role' || signsOf(read.gives.title).includes(signsOf(role)) ? read : { ...read, gives: { ...read.gives, title: startOf(`${role}: ${read.gives.title}`, 120) } }
  const { cases, gives, otherwise } = reading
  if (otherwise !== null) return { reading, points: [] }
  const [only] = cases
  // "Above 500 the team lead approves" says when the team lead is needed, and not who approves below it
  if (cases.length === 1 && gives.kind === 'role') return { reading: { ...reading, gives: { name: 'needed', title: startOf(`${String(only!.gives)}: ${gives.title}`, 120), kind: 'yes_no', unit: null }, cases: [{ ...only!, gives: true }], otherwise: false }, points: [] }
  if (gives.kind !== 'yes_no' || cases.some((one) => one.gives !== only!.gives)) return { reading, points: [] }
  const other = only!.gives !== true
  const guess: OpenPoint = { kind: 'guess', code: 'otherwise', field: cases.length === 1 ? 'expressions' : 'table', risk: 'low', text: `The text says when “${gives.title}” is ${say(only!.gives)}. The draft takes ${say(other)} for all other cases.`, value: other, reason: 'It is the opposite, and the text names no other case.' }
  return { reading: { ...reading, otherwise: other }, points: [guess] }
}

/** The currency of an amount that the sentence does not name. */
function currencyPoints(reading: Reading, document: ReadDocument): OpenPoint[] {
  return [...reading.asks.map((known) => ({ known, side: 'input' })), { known: reading.gives, side: 'output' }].flatMap(({ known, side }): OpenPoint[] => {
    if (known.kind !== 'amount' || known.unit !== null) return []
    const others = [...currenciesIn(document.text)]
    if (others.length !== 1) return [question('currency', 'high', `In which currency is “${known.title}”? The sentence does not say it${others.length > 1 ? `, and the document names ${others.join(', ')}` : ''}.`, side)]
    known.unit = others[0]!
    return [{ kind: 'guess', code: 'currency', field: side, risk: 'middle', text: `In which currency is “${known.title}”? The sentence does not say it. The draft takes ${others[0]!}.`, value: others[0]!, reason: 'It is the only currency that the document names.' }]
  })
}

/** What one document says about people and days. */
export interface AboutDocument {
  document: ReadDocument
  roles: readonly FoundRole[]
  dates: readonly FoundDates[]
}

/** "Clerks" and "the clerk" are the same people. */
const roleSigns = (role: string): string => signsOf(role).replace(/s$/, '')
const sameRole = (left: string, right: string): boolean => { const [a, b] = [roleSigns(left), roleSigns(right)]; return a === b || a.endsWith(b) || b.endsWith(a) }
/** Several people, of whom one is always there: "the clerks", "the fraud desk", "Buchhaltung". The head of sales is one person. */
const isGroup = (role: string): boolean => /(?:[^s]s|\b(?:team|desk|department|board|committee|office|group|staff|purchasing|accounting|management)|(?:team|abteilung|stelle|buchhaltung|einkauf|gremium|ausschuss|betriebsrat|dienst|lager|personal|geschäftsführung))$/iu.test(role.replace(/(?<=\S)\s+(?:of|for|in|at|der|des|für|im)\s.*$/iu, ''))

/** The roles that decide something in a rule. */
export const rolesOf = (rule: FoundRule): string[] => {
  const given = rule.reading?.gives.kind === 'role' ? [...rule.reading.cases.map(({ gives }) => gives), ...(rule.reading.otherwise === null ? [] : [rule.reading.otherwise])].filter((one): one is string => typeof one === 'string') : []
  return [...new Set([...given, ...(rule.role === null ? [] : [rule.role])])]
}

/** What the sentences of a rule and its document leave open. `form` is null when a person decides. */
export function gapsOf(rule: FoundRule, about: AboutDocument, reading: Reading | null, asked: AskedOnce): OpenPoint[] {
  const { name } = about.document
  const points: OpenPoint[] = []
  if (reading) points.push(...currencyPoints(reading, about.document))
  const alone = rolesOf(rule).filter((role) => !about.roles.some(({ title, standIn }) => standIn !== null && sameRole(title, role)) && !isGroup(role) && asked.once(`role ${name} ${roleSigns(role)}`))
  if (alone.length > 0) points.push(question('who_instead', 'middle', `Who decides when ${alone.map((role) => `“${role}”`).join(' or ')} is away? The document names nobody for that time.`))
  if (rule.from === null && !about.dates.some(({ from }) => from !== null) && asked.once(`day ${name}`)) points.push(question('from_when', 'middle', `From which day does it hold? The document “${name}” does not say it, and this is asked once for all of its rules.`, 'valid'))
  const values = (reading?.asks ?? []).filter((known) => asked.once(`value ${name} ${signsOf(known.title)}`))
  if (values.length > 0) points.push(question('missing_data', 'low', `What if ${values.map((known) => `“${known.title}”`).join(' or ')} is not known? The text does not say it. The rule decides nothing then, and a run stops.`, 'input'))
  return points
}

export { inputOf, ruleForm }
