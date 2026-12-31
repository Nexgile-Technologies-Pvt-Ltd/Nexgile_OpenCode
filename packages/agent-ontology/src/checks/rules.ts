/** Does a rule give an answer for what has really happened, is it the one that a person gave, and does another rule say something else? */
import { RuleSchema, type DataSchema, type Rule } from '@nexgile/agent-spec/schema'
import { checkRule, evaluateRule, partOfId, variantFor, type CheckedRule, type RuleResult } from '@nexgile/agent-spec/tables'
import type { Json } from '@nexgile/agent-spec/expr'
import { keyOf, type EntryContent, type MapEntry } from '../entry/entry.ts'
import { withWholeRules } from '../entry/variants.ts'
import { HOLDS } from './links.ts'
import { failed, notRun, passed, whatIsWrong, withoutPapers, type Checked, type Finding } from './look.ts'
import type { CaseOfRule, PastCases, RuleShape, Values } from './past.ts'
import { EXAMPLES } from './rows.ts'
import { count, listed, percent, quote, shownValue } from './say.ts'

/** With fewer cases, one answer for all of them is an accident. */
const ENOUGH = 10

export interface RuleNumbers {
  /** Past cases that the rule was tried on. Null: nobody could try it. */
  cases: number | null
  /** Those of them for which it gave an answer. */
  answered: number
  /** For each field of the output with yes or no, or with a few choices: how often each answer came. */
  answers: Record<string, Record<string, number>>
}
export interface RuleLook {
  results: Checked[]
  numbers: RuleNumbers
}
const NONE: RuleNumbers = { cases: null, answered: 0, answers: {} }

/** A rule of the map that can be evaluated, with its cases and with what the map has for each variant of its table. */
interface ReadyRule {
  entry: MapEntry
  rule: Rule
  checked: CheckedRule
  past(): PastCases
  /** What it says to the case in this row, or null when that is no case for it. */
  says(row: number): RuleResult | null
}

type Reading = { rule: Rule; checked: CheckedRule } | { rule: null; why: string }

/** Reads the rule out of its entry, or says what is wrong with it. */
function readRule({ content }: MapEntry): Reading {
  const read = RuleSchema.safeParse(withoutPapers(content))
  if (!read.success) return { rule: null, why: whatIsWrong(read.error.issues) }
  const { checked, errors } = checkRule(read.data)
  return checked ? { rule: read.data, checked } : { rule: null, why: whatIsWrong(errors) }
}

/**
 * The checks of rules, for one after the other. `today` is the day of a case that has none.
 *
 * Every rule is read at the start, because another one may say something else than the one that is asked for. Its cases are read when somebody
 * needs them. Without `examples`, a result names the rows and not what was decided in them. A variant is tried on the cases that it decides.
 */
export function ruleChecks(entries: readonly MapEntry[], casesOf: (rule: RuleShape) => PastCases, today: string, examples = true): (entry: MapEntry) => RuleLook {
  const [ready, broken]: [Map<MapEntry, ReadyRule>, Map<MapEntry, string>] = [new Map(), new Map()]
  const whole = withWholeRules(entries)
  const byId = new Map([...whole.keys()].map((entry) => [entry.content.id, entry]))
  /** By the fields that they decide. */
  const deciding = new Map<string, ReadyRule[]>()
  for (const [entry, all] of whole) {
    const read = readRule(all)
    if (read.rule === null) { broken.set(entry, read.why); continue }
    const { rule, checked } = read
    let past: PastCases | undefined
    const said = new Map<number, RuleResult | null>()
    const one: ReadyRule = {
      entry, rule, checked,
      past: () => (past ??= casesOf(rule)),
      says(row) {
        if (!said.has(row)) { const found = one.past().at(row); said.set(row, found && decide(checked, found, today)) }
        return said.get(row)!
      },
    }
    ready.set(entry, one)
    for (const name of Object.keys(rule.output.properties)) deciding.set(name, [...(deciding.get(name) ?? []), one])
  }
  return (entry) => {
    if (entry.kind === 'variant') {
      const { rule = '', variant = '' } = partOfId(entry.content.id) ?? {}
      const of = byId.get(rule)
      const its = of && ready.get(of)
      if (its?.checked.way.by !== 'table' || !its.checked.way.variants?.byId.has(variant)) return { results: [failed('rule', [], of ? (broken.get(of) ?? 'Its rule has no such variant.') : 'Its rule is not in the map.')], numbers: NONE }
      return checkVariantEntry(its, variant, examples)
    }
    const mine = ready.get(entry)
    if (!mine) return { results: [failed('rule', [], broken.get(entry))], numbers: NONE }
    return checkRuleEntry(mine, new Set(Object.keys(mine.rule.output.properties).flatMap((name) => deciding.get(name)!)), examples)
  }
}

const decide = (checked: CheckedRule, { input, day }: CaseOfRule, today: string): RuleResult => evaluateRule(checked, input, { id: 'check', caseId: 'check', startedAt: `${day ?? today}T12:00:00Z`, timeZone: 'UTC' })

function checkRuleEntry(mine: ReadyRule, others: Iterable<ReadyRule>, examples: boolean): RuleLook {
  const { rule, checked, past, says } = mine
  if (checked.way.by === 'person') return { results: [passed('rule'), notRun('cases', `A person decides here (${checked.way.role}), so no past case can show whether the rule is right.`)], numbers: NONE }
  const { cases, missing, unreadable } = past()
  const columns = [...new Set(unreadable.map(({ column }) => column))]
  const leftOut = unreadable.length === 0 ? '' : `${count(unreadable.length, 'row')} of the file ${unreadable.length === 1 ? 'was' : 'were'} left out, because ${listed(columns.slice(0, EXAMPLES), 'or')} cannot be read or is empty: ${rowsOf(unreadable.map(({ row }) => row))}.`
  if (cases.length === 0) {
    const why = missing.length > 0 ? `No past case has ${listed(missing)}, which this rule needs.` : unreadable.length > 0 ? `No past case can be used. ${leftOut}` : 'No past case has anything that this rule knows.'
    return { results: [passed('rule'), notRun('cases', why)], numbers: NONE }
  }

  const { results, numbers } = tryOn(mine, cases, checked, leftOut, examples)
  return { results: [...results, checkOthers(mine, others, examples)], numbers }
}

/** `checked`: the rows that could decide these cases. */
function tryOn(mine: ReadyRule, cases: readonly CaseOfRule[], checked: CheckedRule, leftOut: string, examples: boolean): RuleLook {
  const answers = cases.map((one) => ({ ...one, result: mine.says(one.row)! }))
  const good = answers.flatMap(({ result, ...one }) => (result.ok ? [{ ...one, output: result.output as Values, by: result.row, variant: result.variant }] : []))
  const counts = countAnswers(mine.rule, good.map(({ output }) => output))
  const decisions = checkDecisions(mine.rule, good, examples)
  return { results: [passed('rule'), checkCases({ rule: mine.rule, checked }, answers, good, counts, leftOut), ...(decisions ? [decisions] : [])], numbers: { cases: cases.length, answered: good.length, answers: counts } }
}

/** The cases that this variant decides, and nothing about the others: they are looked at with the rule. */
function checkVariantEntry(mine: ReadyRule, id: string, examples: boolean): RuleLook {
  const { variants } = mine.rule.table!
  const cases = mine.past().cases.filter(({ input }) => variantFor(variants!, input)?.id === id)
  if (cases.length === 0) return { results: [passed('rule'), notRun('cases', 'This variant decides none of the past cases.')], numbers: NONE }
  const { way } = mine.checked
  const own = way.by === 'table' ? way.variants?.byId.get(id) : undefined
  return tryOn(mine, cases, own ? { ...mine.checked, way: { ...(way as Extract<CheckedRule['way'], { by: 'table' }>), table: own.table, variants: undefined } } : mine.checked, '', examples)
}

// ── What it says to the cases ───────────────────────────────────────────────

type Good = Omit<CaseOfRule, 'decided'> & { decided: Values; output: Values; by: string | undefined; variant: string | null | undefined }

const WHY: Record<Exclude<RuleResult, { ok: true }>['code'], string> = {
  no_row: 'no row of its table fits',
  no_variant: 'its table has no variant for it',
  several_rows: 'more than one row of its table fits',
  no_place: 'its table does not say how important the result of a row is',
  two_currencies: 'the rows that fit give amounts in different currencies',
  expression: 'an expression cannot be worked out',
  output: 'what comes out does not fit its output',
  value_too_large: 'what comes out is too large',
  input: 'the case does not fit its input',
  needs_person: 'a person decides',
}

function checkCases({ rule, checked }: Pick<ReadyRule, 'rule' | 'checked'>, answers: readonly { row: number; result: RuleResult }[], good: readonly Good[], counts: RuleNumbers['answers'], leftOut: string): Checked {
  const all = answers.length
  const without = Map.groupBy(answers.filter(({ result }) => !result.ok), ({ result }) => (result.ok ? 'input' : result.code))
  const findings: Finding[] = []
  if (without.size > 0) {
    const n = all - good.length
    findings.push({ code: 'no_answer', fields: [], count: n, of: all, text: `${ofCases(n, all)} ${n === 1 ? 'gets' : 'get'} no answer: ${[...without].map(([code, some]) => `${WHY[code]} (${rowsOf(some.map(({ row }) => row))})`).join(', ')}.` })
  }
  const says = Object.entries(counts).map(([field, each]) => `${quote(field)} is ${Object.entries(each).map(([answer, n]) => `${rule.output.properties[field]!.type === 'boolean' ? answer : shownValue(answer)} in ${n.toLocaleString('en-US')} (${percent(n, good.length)})`).join(', ')}.`)
  if (checked.way.by === 'table' && good.length >= ENOUGH) {
    const hit = new Set(good.map(({ by, variant }) => rowKey(by, variant)))
    const rows = rowsThatDecide(checked.way)
    const never = rows.filter(({ keys }) => !keys.some((key) => hit.has(key))).map(({ name }) => name)
    if (never.length > 0) findings.push({ code: 'unused_rows', fields: [], count: never.length, of: rows.length, text: `${never.length === 1 ? 'One row' : `${never.length} rows`} of its table decided none of these cases: ${listed(never.slice(0, 2 * EXAMPLES))}${never.length > 2 * EXAMPLES ? ' and others' : ''}.` })
  }
  const same = Object.entries(counts).filter(([, each]) => Object.keys(each).length === 1).map(([field]) => field)
  if (same.length > 0 && good.length >= ENOUGH) findings.push({ code: 'one_answer', fields: same, count: good.length, of: all, text: `${listed(same)} ${same.length === 1 ? 'is' : 'are'} the same for every case, so these cases do not show whether the rule tells them apart.` })
  const about = [`${count(all, 'past case')}.`, ...says, leftOut].filter((one) => one !== '').join(' ')
  return without.size > 0 ? failed('cases', findings, about) : passed('cases', findings, about)
}

const rowKey = (row: string | undefined, variant: string | null | undefined): string => JSON.stringify([row ?? null, variant ?? null])
/**
 * The rows that could have decided. A row of the basis stands in each variant that does not leave it out, and is used when it has decided in one of
 * them. A row that only one variant has is named with it.
 */
function rowsThatDecide({ table, variants }: Extract<CheckedRule['way'], { by: 'table' }>): Array<{ name: string; keys: string[] }> {
  const all = [...(variants?.byId.values() ?? [])]
  const inBasis = new Set(table.rows.map(({ id }) => id))
  return [
    ...table.rows.map(({ id }) => ({ name: id, keys: [rowKey(id, null), ...all.map((variant) => rowKey(id, variant.id))] })),
    ...all.flatMap(({ id: variant, title, table: own }) => own.rows.flatMap(({ id }) => (inBasis.has(id) ? [] : [{ name: `${id} (${title})`, keys: [rowKey(id, variant)] }]))),
  ]
}

/** Yes and no first, and otherwise what came most often. */
function countAnswers({ output }: RuleShape, outputs: readonly Values[]): RuleNumbers['answers'] {
  return Object.fromEntries(Object.entries(output.properties).flatMap(([field, schema]) => {
    if (!isChoice(schema)) return []
    const each = new Map<string, number>(schema.type === 'boolean' ? [['yes', 0], ['no', 0]] : [])
    for (const one of outputs) if (one[field] !== undefined && one[field] !== null) { const answer = schema.type === 'boolean' ? said(schema, one[field]) : String(one[field]); each.set(answer, (each.get(answer) ?? 0) + 1) }
    const some = [...each].filter(([, n]) => n > 0)
    return some.length === 0 ? [] : [[field, Object.fromEntries(schema.type === 'boolean' ? some : some.sort((a, b) => b[1] - a[1]))]]
  }))
}

// ── What a person decided ───────────────────────────────────────────────────

/** Null when the file does not say what a person decided. */
function checkDecisions({ output }: RuleShape, good: readonly Good[], examples: boolean): Checked | null {
  const compared = good.map((one) => ({ ...one, fields: Object.keys(one.decided).filter((name) => isComparable(output.properties[name]!)) })).filter(({ fields }) => fields.length > 0)
  if (compared.length === 0) return null
  const other = compared.flatMap(({ row, decided, output: says, fields }) => { const field = fields.find((name) => !isSame(output.properties[name]!, says[name], decided[name])); return field === undefined ? [] : [{ row, field, was: decided[field], says: says[field] }] })
  if (other.length === 0) return passed('decisions')
  const show = other.slice(0, EXAMPLES).map(({ row, field, was, says }) => `row ${row}${examples ? ` (${quote(field)} was ${said(output.properties[field]!, was)}, and the rule says ${said(output.properties[field]!, says)})` : ''}`)
  const finding: Finding = { code: 'other_decision', fields: [...new Set(other.map(({ field }) => field))], count: other.length, of: compared.length, text: `In ${ofCases(other.length, compared.length)} (${percent(other.length, compared.length)}) a person decided something else, such as ${show.join('; ')}.` }
  return compared.length - other.length >= HOLDS * compared.length ? passed('decisions', [finding]) : failed('decisions', [finding])
}

// ── What another rule says ──────────────────────────────────────────────────

/**
 * Two rules answer the same question when both give a field of one name and sort, and one of them knows nothing that the other does not:
 * "up to 500 euros" beside "up to 500 euros, in Germany". A limit and a country alone are two conditions, and both can hold.
 */
function sameQuestion(one: ReadyRule, other: ReadyRule): string[] {
  if (one === other) return []
  const [mine, its] = [one.rule.input.properties, other.rule.input.properties].map((fields) => Object.keys(fields)) as [string[], string[]]
  const isWithin = (some: string[], all: string[]) => some.length > 0 && some.every((name) => all.includes(name))
  if (!isWithin(mine, its) && !isWithin(its, mine)) return []
  const [here, there] = [one.entry.content, other.entry.content]
  if (!holdTogether(here, there)) return []
  // a draft can be wrong, and that is no news about a rule that somebody has approved
  if (one.entry.state === 'approved' && other.entry.state !== 'approved') return []
  return Object.entries(one.rule.output.properties).flatMap(([name, schema]) => { const its = other.rule.output.properties[name]; return Object.hasOwn(other.rule.output.properties, name) && its && its.type === schema.type && isComparable(schema) && isComparable(its) ? [name] : [] })
}

const holdTogether = ({ valid: one }: EntryContent, { valid: other }: EntryContent): boolean => !one || !other || ((one.until === null || other.from <= one.until) && (other.until === null || one.from <= other.until))

function checkOthers(mine: ReadyRule, others: Iterable<ReadyRule>, examples: boolean): Checked {
  const findings: Finding[] = []
  for (const other of others) {
    const fields = sameQuestion(mine, other)
    if (fields.length === 0) continue
    let both = 0
    const differs: { row: number; field: string; here: Json | undefined; there: Json | undefined }[] = []
    for (const { row } of mine.past().cases) {
      const [here, there] = [mine.says(row), other.says(row)]
      if (!here?.ok || !there?.ok) continue
      both++
      const field = fields.find((name) => !isSame(mine.rule.output.properties[name]!, here.output[name], there.output[name]))
      if (field !== undefined) differs.push({ row, field, here: here.output[field], there: there.output[field] })
    }
    if (differs.length === 0) continue
    const schema = (field: string) => mine.rule.output.properties[field]!
    const show = differs.slice(0, EXAMPLES).map(({ row, field, here, there }) => `row ${row}${examples ? ` (${quote(field)} is ${said(schema(field), here)} here and ${said(schema(field), there)} there)` : ''}`)
    findings.push({ code: 'other_rule', fields: [...new Set(differs.map(({ field }) => field))], count: differs.length, of: both, text: `In ${ofCases(differs.length, both)} the rule ${quote(other.entry.content.title)} (${keyOf(other.entry)}) says something else, such as ${show.join('; ')}.` })
  }
  if (findings.length === 0) return passed('other rules')
  // a person looks at those first that say something else most often
  const most = findings.sort((a, b) => b.count - a.count).slice(0, EXAMPLES)
  const more = findings.length - most.length
  return failed('other rules', most, more === 0 ? undefined : `${count(more, 'more rule')} ${more === 1 ? 'says' : 'say'} something else too.`)
}

// ── Words ───────────────────────────────────────────────────────────────────

const ofCases = (n: number, all: number): string => `${n.toLocaleString('en-US')} of ${count(all, 'past case')}`
/** `row 12`, `rows 3, 7 and 12`, `rows 3, 7, 12, 19, 20 and others` */
function rowsOf(rows: readonly number[]): string {
  const [first, more] = [rows.slice(0, EXAMPLES).map(String), rows.length > EXAMPLES]
  if (first.length === 1) return `row ${first[0]}`
  return `rows ${more ? `${first.join(', ')} and others` : `${first.slice(0, -1).join(', ')} and ${first.at(-1)}`}`
}

const isChoice = (schema: DataSchema): boolean => schema.type === 'boolean' || (schema.type === 'string' && schema.enum !== undefined)
/** Two people write one reason in two ways, so a free text is never compared. */
const isComparable = (schema: DataSchema): boolean => isChoice(schema) || schema.type === 'integer' || (schema.type === 'string' && ['decimal', 'date'].includes(schema.format ?? ''))
const plain = (schema: DataSchema, value: Json | undefined): Json => (value === undefined ? null : schema.type === 'string' && schema.format === 'decimal' && typeof value === 'string' && value.includes('.') ? value.replace(/\.?0+$/, '') : value)
const isSame = (schema: DataSchema, one: Json | undefined, other: Json | undefined): boolean => plain(schema, one) === plain(schema, other)
const said = (schema: DataSchema, value: Json | undefined): string => (value === undefined || value === null ? 'nothing' : typeof value === 'boolean' ? (value ? 'yes' : 'no') : schema.type === 'integer' ? String(value) : shownValue(String(value)))
