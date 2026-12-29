/** Steps with a score, in code: one of some classes, a list in the order of what counts, and the best of several answers (docs/agents/scores.md). */
import { dataOfType, typeOfData } from '@nexgile/agent-spec/expr'
import { outputOfClassify, outputOfImprove, outputOfRank, type StopOfImprove } from '@nexgile/agent-spec/scores'
import type { ObjectData, ScoredClass } from '@nexgile/agent-spec/schema'
import type { AgentEntry } from './agent.ts'
import { objectOf, type DecimalText, type Duration, type Field, type FieldSpec, type HoldsOf, type Shape } from './data.ts'
import { DescriptionError, inWords, isGroup, needs, only, said, type Compiler, type Money, type Ref } from './entry.ts'
import { describing, expressionText, isExpr, itemsOf, passedOn, root, touch, type DecimalExpr, type ExprOf, type ListExpr, type NamedExpr, type ObjectExpr, type TextExpr } from './expr.ts'
import type { JudgeEntry } from './judges.ts'
import type { RuleEntry, Sent } from './map.ts'

/** What a step that asks a model may cost, with everything in it. */
export interface StepBudgetSpec {
  money: Money
  tokens?: number
}

/** One of the classes between which a step decides. */
export interface ClassSpec {
  /** A short name for people. */
  title: string
  /** What belongs to it, and what does not: 'The customer wants to buy something. A question about a price is no order.' */
  description: string
  /** Made-up texts that belong to it. */
  examples?: readonly string[]
}

export interface Classifying<Classes extends { readonly [id: string]: ClassSpec } = { readonly [id: string]: ClassSpec }> {
  /** What the classes answer. The title of the step when nothing is written. */
  question?: string
  /** At least two, by their ids. One of them is the result, so one is for what fits nowhere else. */
  classes: Classes
  /** The role of the model, as `models` of the package calls it. */
  model: string
  /** How often a model is asked that does not say how likely its words are. The mean is the score. 3 when nothing is written. */
  votes?: number
  /** What a score of the model is worth, as it was measured with cases that people have marked. Studio writes it, and here it is copied. */
  setRight?: { cases: number; of: string; points: readonly { said: number; right: number }[] }
  budget: StepBudgetSpec
}
/** What a step `classify` gives: the class, how sure that is from 0 to 1, all classes with the likeliest first, and why. */
export type Classified<Classes, What = unknown> = NamedExpr<{
  class: TextExpr<Extract<keyof Classes, string>>
  score: DecimalExpr
  scores: ListExpr<{ readonly class: Field<{ kind: 'text'; of: Extract<keyof Classes, string> }, false>; readonly score: 'decimal' }>
  reason: TextExpr
} & (What extends { readonly setRight: object } ? { /** The score before it was set right. */ said: DecimalExpr } : unknown)>

export interface Ranking {
  /** What counts: 'First the claims where somebody cannot work. Then the ones with the most money.' */
  by: string
  /** The most entries. A longer list is an error, never a part of the work. */
  max: number
  /** The role of the model, as `models` of the package calls it. */
  model: string
  /** How many groups of a long list are looked at side by side. 4 when nothing is written. */
  atOnce?: number
  budget: StepBudgetSpec
}
/** What a step `rank` gives: the entries in their new order, with their place in the list that came as `before`. An empty list has no `best`. */
export type Ranked<Item extends FieldSpec> = NamedExpr<{
  best: ExprOf<Item>
  entries: ListExpr<{ readonly place: 'integer'; readonly entry: Item; readonly score: 'decimal'; readonly reason: 'text'; readonly before: 'integer' }>
}>

/** Who scores the answers: judges, of which the mean counts, or a rule that gives a number. */
export type ScoreSpec<Output extends Shape = Shape, Input extends Shape = Shape, Given extends Shape = Shape> =
  | { judges: readonly Ref<JudgeEntry>[]; rule?: never }
  | {
      rule: Ref<RuleEntry<Input, Given>>
      /** The input of the rule. `output` is the answer that is scored. */
      with?: { readonly [name: string]: Sent } | ((given: { output: ObjectExpr<Output> }) => { readonly [name: string]: Sent })
      /** The field of its output with the number. More is better. */
      field: Extract<keyof Given, string>
      judges?: never
    }
export interface Improving<Output extends Shape = Shape, Input extends Shape = Shape, Given extends Shape = Shape> {
  score: ScoreSpec<Output, Input, Given>
  /** From this score on an answer is good enough: '4.5'. It is on the scale of the judges or of the rule, and in percent when the judges have different ones. */
  goodFrom: DecimalText
  /** How many answers are made side by side, which is one round. */
  atOnce: number
  /** The most answers of all rounds. */
  max: number
  /** It stops after so many rounds without a better answer. 2 when nothing is written. */
  withoutGain?: number
  /** What all answers and their scores may cost together. When it is used up, the best answer so far goes on. */
  budget: StepBudgetSpec
  /** The longest time of one answer. */
  timeout?: Duration
}
/** What a step `improve` gives: the best answer, its score, the highest score that there is, why it stopped, and every answer with its score. */
export type Improved<Output extends Shape> = NamedExpr<{
  best: ObjectExpr<Output>
  score: DecimalExpr
  most: DecimalExpr
  stopped: TextExpr<StopOfImprove>
  answers: ListExpr<{ readonly number: 'integer'; readonly round: 'integer'; readonly score: Field<HoldsOf<'decimal'>, true>; readonly reason: Field<HoldsOf<'text'>, true>; readonly problem: Field<HoldsOf<'text'>, true> }>
}>

export const CLASSIFY_FIELDS = ['question', 'classes', 'model', 'votes', 'setRight', 'budget'] as const
export const RANK_FIELDS = ['by', 'max', 'model', 'atOnce', 'budget'] as const
export const IMPROVE_FIELDS = ['score', 'goodFrom', 'atOnce', 'max', 'withoutGain', 'budget'] as const
const CLASS_FIELDS = ['title', 'description', 'examples'] as const

/** The fields of a step, as they stand in its workflow, and the shape of what it gives. */
export interface Written {
  fields: object
  output: unknown
}

export function budgetOf(id: string, budget: unknown): object {
  if (!isGroup(budget)) throw new DescriptionError(`"budget" of the step "${id}" says what it may cost: { money: money('0.05', 'EUR') }. This is ${inWords(budget)}.`)
  only(budget, `"budget" of the step "${id}"`, ['money', 'tokens'])
  needs(budget, 'money')
  return said({ money: { ...(budget['money'] as Money) }, tokens: budget['tokens'] })
}

export function classifyFields(id: string, of: unknown, what: Record<string, unknown>): Written {
  if (!isGroup(what['classes']) || Object.keys(what['classes']).length === 0) throw new DescriptionError(`The step "${id}" decides between classes, by their ids: { classes: { order: { title: 'Order', description: 'The customer wants to buy something.' }, other: { title: 'Something else', description: 'Everything else.' } } }.`)
  needs(what, 'model', 'budget')
  const { question, model, votes, setRight, budget } = what
  if (setRight !== undefined && (!isGroup(setRight) || !Array.isArray(setRight['points']))) throw new DescriptionError(`"setRight" of the step "${id}" is copied as Studio wrote it: { cases: 200, of: 'sha256:…', points: [{ said: 60, right: 41 }] }. This is ${inWords(setRight)}.`)
  const classes = Object.entries(what['classes']).map(([name, one]) => {
    if (!isGroup(one)) throw new DescriptionError(`The class "${name}" of the step "${id}" has a title and says what belongs to it: { title: 'Order', description: 'The customer wants to buy something.' }. This is ${inWords(one)}.`)
    only(one, `The class "${name}" of the step "${id}"`, CLASS_FIELDS)
    needs(one, 'title', 'description')
    const { title, description, examples } = one
    return said({ id: name, title, description, examples: examples && [...(examples as string[])] }) as unknown as ScoredClass
  })
  const right = setRight as Classifying['setRight']
  const set_right = right && { cases: right.cases, of: right.of, points: right.points.map(({ said: before, right: after }) => ({ said: before, right: after })) }
  return {
    fields: said({ of: passedOn(of, `what the step "${id}" looks at`), question, classes, model, votes, set_right, budget: budgetOf(id, budget) }),
    output: outputOfClassify({ classes, set_right }),
  }
}

export function rankFields(id: string, items: unknown, how: Record<string, unknown>): Written {
  needs(how, 'by', 'max', 'model', 'budget')
  const { by, max, model, atOnce, budget } = how
  const item = itemsOf(items)
  const output = outputOfRank(item ? typeOfData(item) : { kind: 'unknown' }, Number(max))
  return {
    fields: said({ items: expressionText(items, `the list of the step "${id}"`), by, max, model, at_once: atOnce, budget: budgetOf(id, budget) }),
    output: item ? (dataOfType(output) ?? undefined) : undefined,
  }
}

export function improveFields(id: string, agent: AgentEntry, input: unknown, how: Record<string, unknown>, compiler: Compiler): Written {
  needs(how, 'score', 'goodFrom', 'atOnce', 'max', 'budget')
  const { score, goodFrom, atOnce, max, withoutGain, budget } = how
  const given = objectOf(agent.output)
  if (!isGroup(score) || (score['judges'] === undefined) === (score['rule'] === undefined)) throw new DescriptionError(`"score" of the step "${id}" says who scores the answers, in one way: { judges: [goodLetter] }, or { rule: letterPoints, with: ({ output }) => ({ letter: output.text }), field: 'points' }.`)
  return {
    fields: said({
      agent: agent.id,
      with: isGroup(input) && !isExpr(input) && Object.keys(input).length === 0 ? undefined : passedOn(input, `the input of the step "${id}"`),
      score: scoreOf(id, score, given, compiler),
      good_from: goodFrom,
      at_once: atOnce,
      max,
      without_gain: withoutGain,
      budget: budgetOf(id, budget),
    }),
    output: outputOfImprove({ max: Number(max) }, { output: given }),
  }
}

function scoreOf(id: string, score: Record<string, unknown>, output: ObjectData, compiler: Compiler): object {
  if (score['judges'] !== undefined) {
    only(score, `"score" of the step "${id}"`, ['judges'])
    const { judges } = score
    if (!Array.isArray(judges) || judges.length === 0) throw new DescriptionError(`"judges" of the step "${id}" is a list of judges: [goodLetter]. This is ${inWords(judges)}.`)
    return { judges: judges.map((judge) => compiler.use(judge as Ref<JudgeEntry>, `a judge of the step "${id}"`, 'judges').id) }
  }
  only(score, `"score" of the step "${id}"`, ['rule', 'with', 'field'])
  needs(score, 'rule', 'field')
  const { rule, with: of, field } = score
  const values = typeof of === 'function' ? describing(() => (of as (given: { output: unknown }) => unknown)({ output: root('output', output, `the answer that the step "${id}" scores`) }), touch) : of
  return said({ rule: compiler.use(rule as Ref<RuleEntry>, `the rule that scores the answers of the step "${id}"`, 'rules').id, with: values === undefined ? undefined : passedOn(values, `what the rule of the step "${id}" gets`), field })
}
