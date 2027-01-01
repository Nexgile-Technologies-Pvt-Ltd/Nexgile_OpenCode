/**
 * Joins what the pieces gave: the same rule twice is one rule with two sources, and two rules that contradict each other are a question.
 *
 * What code can see by itself, it does not ask: the same words at another place, the same words with another number, and two versions of
 * one procedure. For everything else a model names the numbers of the rules, and code decides what follows. Nothing here chooses between
 * two rules.
 */
import { startOf } from '@nexgile/agent-spec/cut'
import type { OpenPoint } from '../entry/open.ts'
import { speaksToModel } from '../orders.ts'
import type { FoundRule } from './answer.ts'
import type { ReadDocument } from './document.ts'
import type { ListedRule } from './model.ts'
import { QuoteBook, signsOf } from './quotes.ts'
import { wordsOf, type Statement } from './reading.ts'
import { amountsIn } from './amounts.ts'

/** Two documents that say mostly the same. */
export interface Versions {
  left: ReadDocument
  right: ReadDocument
  /** Paragraphs that stand in both, in percent of the shorter one. */
  same: number
}

/** A paragraph below this length is a heading or a name, and proves nothing. */
const LONG_PARAGRAPH = 40
const SAME_FROM = 30

export function versionsAmong(documents: readonly ReadDocument[]): Versions[] {
  const paragraphs = documents.map(({ blocks }) => new Set(blocks.map(({ text }) => signsOf(text)).filter((signs) => signs.length >= LONG_PARAGRAPH)))
  return documents.flatMap((left, index) => documents.slice(index + 1).flatMap((right, more): Versions[] => {
    const [one, two] = [paragraphs[index]!, paragraphs[index + 1 + more]!]
    const fewer = Math.min(one.size, two.size)
    const same = fewer < 3 ? 0 : Math.round(([...one].filter((signs) => two.has(signs)).length / fewer) * 100)
    return same >= SAME_FROM ? [{ left, right, same }] : []
  }))
}

const isSame = (left: Statement, right: Statement): boolean => left.document === right.document && left.found.from === right.found.from && left.found.to === right.found.to

/** Both rules as one, with the sources of both. What was read stays with the first that has something. */
function merged(one: FoundRule, two: FoundRule): FoundRule {
  const statements = [...one.statements, ...two.statements.filter((statement) => !one.statements.some((other) => isSame(statement, other)))]
  const shift = (rule: FoundRule) => rule.statements.map((statement) => statements.findIndex((other) => isSame(statement, other)))
  const [first, second] = one.reading || !two.reading ? [one, two] : [two, one]
  const places = shift(first)
  return {
    ...first,
    title: one.title,
    statements,
    reading: first.reading && { ...first.reading, cases: first.reading.cases.map((each) => ({ ...each, says: places[each.says]! })) },
    role: first.role ?? second.role,
    from: one.from ?? two.from,
    until: one.until ?? two.until,
    unclear: one.unclear ?? two.unclear,
    orders: one.orders || two.orders,
    // A sentence that is unclear stays unclear, also when it was read somewhere else
    ...(one.unclear !== null || two.unclear !== null || one.orders || two.orders ? { reading: null, points: [] } : {}),
  }
}

/**
 * The rules of all pieces without the repeated ones. Two pieces overlap, and two versions of a procedure have most sentences in common, so
 * the same sentence comes back often. `rules` are in the order of the pieces, `piece` says from which one each came.
 */
export function withoutRepeats(rules: readonly { rule: FoundRule; piece: number }[], documents: readonly ReadDocument[]): FoundRule[] {
  const kept: { rule: FoundRule; pieces: Set<number> }[] = []
  const bySigns = new Map<string, number[]>()
  for (const { rule, piece } of rules) {
    const signs = rule.statements.map(({ found }) => signsOf(found.sentence))
    // Two rules of one piece from one sentence are two rules
    const again = (bySigns.get(signs[0]!) ?? []).find((index) => !kept[index]!.pieces.has(piece) && fitsTogether(kept[index]!.rule, rule))
    if (again !== undefined) { kept[again]!.rule = merged(kept[again]!.rule, rule); kept[again]!.pieces.add(piece); continue }
    // The overlap shows the end of a piece twice: what is all known already is no new rule
    const known = kept.find((one) => !one.pieces.has(piece) && rule.statements.every((statement) => one.rule.statements.some((other) => isSame(statement, other))))
    if (known) { if (!known.rule.reading && rule.reading) known.rule = merged(known.rule, rule); continue }
    const index = kept.push({ rule, pieces: new Set([piece]) }) - 1
    for (const one of new Set(signs)) bySigns.set(one, [...(bySigns.get(one) ?? []), index])
  }
  return addPlaces(kept.map(({ rule }) => rule), documents)
}

/** The same sentences mean the same rule, however each was read. When only some of them are the same, the readings decide. */
function fitsTogether(one: FoundRule, two: FoundRule): boolean {
  const sentences = (rule: FoundRule) => rule.statements.map(({ found }) => signsOf(found.sentence)).sort().join('\n')
  if (!one.reading || !two.reading || sentences(one) === sentences(two)) return true
  return one.reading.gives.kind === two.reading.gives.kind && numbersOf(one) === numbersOf(two)
}

/** The same sentence in another document is a second source, also when no model named it there. */
function addPlaces(rules: FoundRule[], documents: readonly ReadDocument[]): FoundRule[] {
  if (documents.length < 2) return rules
  const books = documents.map((document) => new QuoteBook(document))
  return rules.map((rule) => {
    const more = books.flatMap((book): Statement[] => {
      if (rule.statements.some(({ document }) => document === book.document)) return []
      const found = rule.statements.map((statement) => book.find(statement.found.sentence))
      return found.every((one) => typeof one !== 'string') ? found.map((one) => ({ document: book.document, found: one as Statement['found'] })) : []
    })
    return more.length === 0 ? rule : { ...rule, statements: [...rule.statements, ...more] }
  })
}

const numbers = (statement: Statement): string[] => amountsIn(wordsOf(statement), statement.document.language).filter(({ article }) => !article).map(({ value, unit }) => `${value} ${unit ?? ''}`)
/** The numbers of all sentences of a rule, to see whether two rules can say the same. */
const numbersOf = (rule: FoundRule): string => [...new Set(rule.statements.flatMap(numbers))].sort().join(', ')

/** A sentence without its numbers: "It must not be older than … months". */
function withoutNumbers(statement: Statement): string {
  const words = statement.found.sentence
  let left = ''
  let at = 0
  for (const amount of amountsIn(words, statement.document.language)) if (!amount.article && amount.from >= at) { left += `${words.slice(at, amount.from)}#`; at = amount.to }
  return signsOf(left + words.slice(at))
}

/** Two rules that cannot both hold, or a rule and its exception. */
export interface Pair {
  one: number
  two: number
  about: string | null
}
export interface Compared {
  same: number[][]
  against: Pair[]
  /** `one` is the exception, `two` the rule. */
  exceptions: Pair[]
}

/**
 * What code sees by itself: the same words with another number, under the same heading. A sentence that comes again and again with other
 * numbers is a list, as in "Class 1 gets an answer within 3 days", and in one document two numbers that differ are about two things.
 */
export function sameWordsOtherNumber(rules: readonly FoundRule[]): Pair[] {
  const seen = new Map<string, { rule: number; document: ReadDocument; numbers: string[] }[]>()
  rules.forEach((rule, index) => {
    for (const statement of rule.statements) {
      const own = numbers(statement)
      if (own.length === 0 || statement.found.block.kind === 'row') continue
      const name = `${withoutNumbers(statement)} ${signsOf(statement.found.block.headings.at(-1) ?? '')}`
      seen.set(name, [...(seen.get(name) ?? []), { rule: index, document: statement.document, numbers: own }])
    }
  })
  const pairs = new Map<string, Pair>()
  for (const all of seen.values()) {
    const inDocument = new Map<ReadDocument, Set<string>>()
    for (const { document, numbers: own } of all) inDocument.set(document, (inDocument.get(document) ?? new Set()).add(own.join(', ')))
    const few = all.filter(({ document }) => inDocument.get(document)!.size <= 2)
    few.forEach((left, index) => {
      for (const right of few.slice(index + 1)) {
        const others = left.numbers.filter((number, at) => number !== right.numbers[at]).length
        const counts = left.document === right.document ? others === 1 : others > 0 && inDocument.get(left.document)!.size === 1 && inDocument.get(right.document)!.size === 1
        if (left.rule !== right.rule && counts && !pairs.has(`${left.rule} ${right.rule}`)) pairs.set(`${left.rule} ${right.rule}`, { one: left.rule, two: right.rule, about: null })
      }
    })
  }
  return [...pairs.values()]
}

/** The list that a model compares. The numbers begin at 1. */
export const listed = (rules: readonly FoundRule[]): ListedRule[] => rules.map((rule, index) => ({ number: index + 1, document: rule.statements[0]!.document.name, title: rule.title, sentences: rule.statements.slice(0, 6).map((statement) => startOf(wordsOf(statement), 600)) }))

/** Reads an answer to the comparison. A number that no rule has is thrown away and counted. */
export function readComparison(answer: Record<string, unknown>, count: number): Compared & { invented: number } {
  let invented = 0
  const numberOf = (value: unknown): number | null => { if (Number.isInteger(value) && (value as number) >= 1 && (value as number) <= count) return (value as number) - 1; invented++; return null }
  const records = (value: unknown) => (Array.isArray(value) ? value : []).filter((one): one is Record<string, unknown> => typeof one === 'object' && one !== null && !Array.isArray(one))
  const about = (value: unknown): string | null => (typeof value === 'string' && value.trim() !== '' && value.length <= 200 && !/[\p{Cc}\p{Cf}]/u.test(value) && !speaksToModel(value, 'document') ? value.trim() : null)
  const pair = (one: unknown, two: unknown, words: unknown): Pair[] => { const [a, b] = [numberOf(one), numberOf(two)]; return a === null || b === null || a === b ? [] : [{ one: a, two: b, about: about(words) }] }
  const same = (Array.isArray(answer.same) ? answer.same : []).filter(Array.isArray).map((group: unknown[]) => [...new Set(group.flatMap((one) => numberOf(one) ?? []))]).filter((group) => group.length > 1)
  /** One number alone or twice: two sentences of this one rule do not fit together. */
  const within = (one: unknown, words: unknown): Pair[] => { const rule = numberOf(one); return rule === null ? [] : [{ one: rule, two: rule, about: about(words) }] }
  const against = records(answer.against).flatMap(({ rules, about: words }) => (!Array.isArray(rules) ? [] : new Set(rules).size === 1 ? within(rules[0], words) : rules.flatMap((one, index) => rules.slice(index + 1).flatMap((two) => pair(one, two, words)))))
  const exceptions = records(answer.exceptions).flatMap(({ exception, of }) => pair(exception, of, null))
  return { same, against, exceptions, invented }
}

const nameOfPlace = ({ document, found }: Statement): string => `“${document.name}”, ${found.place}`
const shortly = (statement: Statement): string => { const words = wordsOf(statement); return words.length <= 400 ? words : `${startOf(words, 398)} …` }

/** The rules after the comparison, each with the questions that it brought. */
export function join(rules: readonly FoundRule[], compared: readonly Compared[], versions: readonly Versions[]): { rule: FoundRule; points: OpenPoint[] }[] {
  const against = compared.flatMap((one) => one.against)
  const exceptions = compared.flatMap((one) => one.exceptions)
  /** Where each rule went. */
  const place = rules.map((_, index) => index)
  const end = (index: number): number => (place[index] === index ? index : end(place[index]!))
  const all: (FoundRule | null)[] = [...rules]
  const disagree = (one: number, two: number) => against.some((pair) => (end(pair.one) === one && end(pair.two) === two) || (end(pair.one) === two && end(pair.two) === one))
  for (const group of compared.flatMap(({ same }) => same)) for (const other of group.slice(1)) {
    const [one, two] = [end(group[0]!), end(other)].sort((a, b) => a - b) as [number, number]
    if (one === two || disagree(one, two)) continue
    // A model calls two sentences the same, and code reads another number in them
    if (numbersOf(all[one]!) !== numbersOf(all[two]!)) { if (bothLimit(all[one]!, all[two]!)) against.push({ one, two, about: null }); continue }
    if (!fitsTogether(all[one]!, all[two]!)) continue
    all[one] = merged(all[one]!, all[two]!)
    all[two] = null
    place[two] = one
  }

  const points = rules.map((): OpenPoint[] => [])
  const once = new Set<string>()
  for (const { one, two, about } of against) {
    const [left, right] = [end(one), end(two)]
    if ((left === right && one !== two) || once.has(`${Math.min(left, right)} ${Math.max(left, right)}`)) continue
    once.add(`${Math.min(left, right)} ${Math.max(left, right)}`)
    if (left === right) { if (all[left]!.statements.length > 1) points[left]!.push(contradictionWithin(all[left]!, about)); continue }
    for (const [own, other] of [[left, right], [right, left]] as const) points[own]!.push(contradiction(all[own]!, all[other]!, about, versions))
  }
  for (const { one, two } of exceptions) {
    const [exception, of] = [end(one), end(two)]
    if (exception === of || disagree(exception, of) || once.has(`exception ${exception} ${of}`)) continue
    once.add(`exception ${exception} ${of}`)
    const [what] = all[exception]!.statements.filter((statement) => !all[of]!.statements.some((other) => isSame(statement, other)))
    if (what) points[of]!.push({ kind: 'warning', code: 'exception', risk: 'high', text: `There is an exception to it in ${nameOfPlace(what)}: “${shortly(what)}” The draft of this rule does not have it. Put it in, or leave the exception as a rule of its own.` })
  }
  return all.flatMap((rule, index) => (rule === null ? [] : [{ rule, points: [...points[index]!, ...onlyInOne(rule, versions, points[index]!)] }]))
}

/** Both have a number, so another number is another limit and not a detail that one of them leaves out. */
const bothLimit = (one: FoundRule, two: FoundRule): boolean => numbersOf(one) !== '' && numbersOf(two) !== ''

/**
 * Of two rules with several sentences the two that share the most words: those are what the question is about. A sentence that both rules
 * have contradicts nothing, so it is taken only when there is no other one.
 */
function nearest(own: FoundRule, other: FoundRule): Statement {
  const words = (statement: Statement) => new Set((wordsOf(statement).toLowerCase().match(/\p{L}{3,}/gu) ?? []).map((word) => word.replace(/s$/, '')))
  const mine = own.statements.map(words)
  const both = new Set(own.statements.map(({ found }) => signsOf(found.sentence)))
  const differ = other.statements.filter(({ found }) => !both.has(signsOf(found.sentence)))
  const scored = (differ.length > 0 ? differ : other.statements).map((statement) => { const its = words(statement); return { statement, score: Math.max(...mine.map((one) => [...one].filter((word) => its.has(word)).length / (one.size + its.size || 1))) } })
  return scored.reduce((best, one) => (one.score > best.score ? one : best)).statement
}

function contradiction(own: FoundRule, other: FoundRule, about: string | null, versions: readonly Versions[]): OpenPoint {
  const its = nearest(own, other)
  const version = versions.some(({ left, right }) => own.statements.some(({ document }) => document === left || document === right) && other.statements.every(({ document }) => !own.statements.some((one) => one.document === document) && (document === left || document === right)))
  return {
    kind: 'question',
    code: 'contradiction',
    risk: 'high',
    text: `${version ? 'Another version of the same text says something else' : 'Another sentence contradicts this one'}, in ${nameOfPlace(its)}: “${shortly(its)}”${about ? ` It is about: ${about.replace(/(?<![.\s])[.\s]+$/, '')}.` : ''} Which one holds? Take the other one out.`,
  }
}

/** Two sentences that stand in one rule, because they answer the same question, and answer it differently. */
function contradictionWithin({ statements }: FoundRule, about: string | null): OpenPoint {
  return {
    kind: 'question',
    code: 'contradiction',
    risk: 'high',
    text: `Two sentences of this rule contradict each other: ${statements.slice(0, 6).map((one) => `“${shortly(one)}”`).join(' / ')}${about ? ` It is about: ${about.replace(/(?<![.\s])[.\s]+$/, '')}.` : ''} Which one holds?`,
  }
}

/** A sentence that only one of two versions has. */
function onlyInOne(rule: FoundRule, versions: readonly Versions[], known: readonly OpenPoint[]): OpenPoint[] {
  if (known.some(({ code }) => code === 'contradiction')) return []
  const here = new Set(rule.statements.map(({ document }) => document))
  const missing = versions.filter(({ left, right }) => here.has(left) !== here.has(right))
  if (missing.length === 0) return []
  const others = [...new Set(missing.map(({ left, right }) => (here.has(left) ? right.name : left.name)))]
  return [{ kind: 'question', code: 'other_version', risk: 'high', text: `Does it hold? It stands in “${rule.statements[0]!.document.name}”, and ${others.map((name) => `“${name}”`).join(' and ')} ${others.length === 1 ? 'is another version of the same text that does' : 'are other versions of the same text that do'} not say it.` }]
}
