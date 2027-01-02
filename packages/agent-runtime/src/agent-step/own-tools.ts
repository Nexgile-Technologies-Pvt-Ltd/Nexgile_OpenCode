/**
 * The tool that a package answers itself, without a business system (RTM-4): a rule of the business map. It changes nothing outside, so it
 * does not go through the gateway. ./skills.ts has the know-how of a skill.
 */

import { createHash } from 'node:crypto'
import type { Rule, Variant } from '@nexgile/agent-spec/schema'
import type { RunPerson } from '@nexgile/agent-spec/expr'
import { evaluateRule, type CheckedRule } from '@nexgile/agent-spec/tables'
import { signsIn } from '../content-checks/signs.ts'
import {
  type Actor,
  type DurableContext,
  type Json,
  type JsonObject,
  type Question,
  type Questions,
  questionSignal,
  type RunEvent,
  type RunRecord,
  type RunScope,
  type Time,
} from '../contracts/index.ts'
import { personDecided, ruleDecidedBy, whyNotVariant } from '../interpreter/rule-decided.ts'
import { markAsData } from './data-text.ts'
import type { SameQuestions } from './same-questions.ts'
import { RECORD_OPTIONS } from './steps.ts'
import type { HearsWaits, ToolOutcome } from './tool-step.ts'

/** A rule that the agent may ask for its decision. The model never decides: code does, or a person. */
export interface StepRule {
  id: string
  /** The name of the tool. */
  name: string
  title: string
  /** For the model. */
  description: string
  /** For a person who decides. */
  question: string
  /** JSON Schema of the input. */
  input: JsonObject
  decides: CheckedRule
  /** How it stands in the release: who approved which text of it, and from when until when it holds. */
  standing: RuleStanding
  /** Why it cannot be asked in any run of this release, such as "Nobody has approved it yet.", or null. Whether it holds today is asked at each call. */
  closed: string | null
}

/** What the expressions of a rule know about the run. */
export interface RunTime {
  /** `today()` is the day of this moment. */
  startedAt: Time
  timeZone: string
  /** `run.id`, when the run repeats another one and is the same work as that. */
  id?: string
}

export type RuleStanding = Pick<Rule, 'id' | 'state' | 'valid' | 'approved'>
/** How one variant of a decision table stands in the release. It has an approval of its own, and the days of its rule. */
export type VariantStanding = Pick<Variant, 'id' | 'state' | 'approved'>

/** Which rules of the business map may decide now. */
export interface RulesInUse {
  /**
   * Why this rule must not decide now, as a sentence for people and for models, or null. Asked when it is to decide, and not when the run
   * began: a run can wait over the last day of a rule. Today is the day in the time zone of the area, as at the gateway.
   */
  whyNot(scope: RunScope, rule: RuleStanding): Promise<string | null>
  /** The same for a variant of the rule with this id. Asked when this variant is the one that decides. */
  whyNotVariant(scope: RunScope, rule: string, variant: VariantStanding): Promise<string | null>
}

/** How long a person has for a rule that a person decides, because a rule names no time. */
const ANSWER_MS = 2 * 86_400_000

export interface RuleCall {
  ctx: DurableContext
  questions: Questions
  record: RunRecord
  rules: RulesInUse
  scope: RunScope
  actor: Actor
  time: RunTime
  /** The person for whom the run works. Null: nobody, or no rule of the package speaks of them. */
  person: RunPerson | null
  until: Date | null
  /** The step that asks. */
  step: string
  /** Unique in the run, and also the key of the durable step. */
  key: string
  rule: StepRule
  input: JsonObject
  /** The questions of a team: the same one is asked once. Null for an agent that works alone. */
  sameQuestions: SameQuestions | null
  onWait?: HearsWaits
}

export async function askRule(call: RuleCall): Promise<ToolOutcome> {
  const { rule } = call
  if (rule.closed !== null) return refused(cannotUse(rule, rule.closed))
  return rule.decides.way.by === 'person' ? askPerson(call, rule.decides.way.role) : decide(call)
}

/** An agent that gets no decision has read what the rule is about, and would make one of its own. */
const NOT_DECIDED = 'Never decide it yourself: say in your answer that this is not decided.'
const cannotUse = ({ id }: StepRule, why: string): string => `The rule "${id}" cannot be used. ${why} ${NOT_DECIDED}`

async function decide(call: RuleCall): Promise<ToolOutcome> {
  const { ctx, scope, time, person, rule, key, input } = call
  // A sign stands for a value that the model may not see. Only the gateway puts it back, and the rule would decide about the sign.
  const hidden = Object.entries(input).filter(([, value]) => signsIn(JSON.stringify(value)).length > 0)
  if (hidden.length > 0) {
    return refused(`The value of ${hidden.map(([field]) => `"${field}"`).join(', ')} is hidden from you, and the rule needs it. Say in your answer that this is not decided.`)
  }
  if (signsIn(JSON.stringify(person)).length > 0) return refused('Who the person is for whom you work is hidden from you, and the rule needs it. Say in your answer that this is not decided.')
  const saved = await ctx.step(
    key,
    async (): Promise<Json> => {
      const started = performance.now()
      const why = await call.rules.whyNot(scope, rule.standing)
      if (why !== null) return refused(cannotUse(rule, why)) as unknown as Json
      const result = evaluateRule(rule.decides, input, { id: scope.runId, caseId: scope.caseId, ...time, person })
      const whyNoVariant = await whyNotVariant(call.rules, scope, rule.decides, result)
      if (whyNoVariant !== null) return refused(`${whyNoVariant} ${NOT_DECIDED}`) as unknown as Json
      if (!result.ok) return refused(`The rule gave no decision (${result.code}). ${result.message} ${result.code === 'input' ? 'Ask it again when a value that you wrote was wrong. ' : ''}${NOT_DECIDED}`) as unknown as Json
      const { output } = result
      await write(call, ruleDecidedBy(rule.decides, { step: call.step, rule: rule.id }, input, result))
      return { ...told(rule, output), ms: Math.round(performance.now() - started) } as unknown as Json
    },
    RECORD_OPTIONS,
  )
  return saved as ToolOutcome
}

/** Nobody could write the rule down exactly, so a person decides. The run waits for the answer in the engine. */
async function askPerson(call: RuleCall, role: string): Promise<ToolOutcome> {
  const { ctx, rule, key, input, sameQuestions } = call
  const ask = () => answerOf(call, role)
  const answered = await (sameQuestions ? sameQuestions.ask(digestOf(rule.id, input), key, ask, (answer) => 'isTakenBack' in answer) : ask())
  if ('problem' in answered) return refused(answered.problem)
  const { output, person } = answered
  await ctx.step(
    `${key}/decided`,
    async () => {
      await write(call, personDecided({ step: call.step, rule: rule.id }, person, input, output))
      return null
    },
    RECORD_OPTIONS,
  )
  return told(rule, output)
}

/** The same rule about the same facts, in whatever order a model wrote them. */
const digestOf = (rule: string, input: JsonObject): string => createHash('sha256').update(JSON.stringify([rule, sorted(input)])).digest('hex').slice(0, 32)
const sorted = (value: Json): Json =>
  Array.isArray(value) ? value.map(sorted) : value !== null && typeof value === 'object' ? Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1)).map(([key, one]) => [key, sorted(one)]) : value

async function answerOf(call: RuleCall, role: string): Promise<{ output: JsonObject; person: string | null } | { problem: string; isTakenBack?: true }> {
  const { ctx, questions, scope, rule, key, input, until } = call
  const asks = ctx.now().getTime()
  const facts = Object.entries(input).map(([field, is]) => `${field}: ${typeof is === 'string' ? is : JSON.stringify(is)}`)
  const begun = (await ctx.step(
    key,
    async (): Promise<Json> => {
      const why = await call.rules.whyNot(scope, rule.standing)
      if (why !== null) return { problem: cannotUse(rule, why) }
      const asked = await questions.ask({
        scope,
        requestKey: key,
        title: rule.title,
        text: [rule.question, ...facts].join('\n'),
        form: rule.decides.rule.output as unknown as JsonObject,
        people: {
          role,
          standInRole: null,
          deadline: new Date(asks + ANSWER_MS).toISOString(),
          end: new Date(asks + 2 * ANSWER_MS).toISOString(),
          ours: true,
        },
      })
      return asked.questionId
    },
    RECORD_OPTIONS,
  )) as string | { problem: string }
  if (typeof begun !== 'string') return begun
  await call.onWait?.('question', begun, 'open')
  const signal = await ctx.waitFor(questionSignal(begun), until ? { until } : {})
  await call.onWait?.('question', begun, 'over')
  if (signal.kind === 'deadline') return { problem: 'The time of the run was over before a person decided.' }
  const { state, answer, answeredBy } = signal.value as unknown as Pick<Question, 'state' | 'answer' | 'answeredBy'>
  if (state === 'withdrawn') return { problem: 'Nobody is asked any more.', isTakenBack: true }
  return state === 'answered' ? { output: answer as JsonObject, person: answeredBy } : { problem: 'Nobody decided in time.' }
}

const write = ({ record, scope, actor, key }: RuleCall, event: RunEvent) =>
  record.append({ scope, eventKey: `${key}/${event.type}`, actor, event })

const told = (rule: StepRule, output: Json): ToolOutcome => ({
  kind: 'told',
  text: markAsData(`rule ${rule.id}`, JSON.stringify(output, null, 2)),
  isError: false,
  receipt: null,
  ms: 0,
})
const refused = (text: string): ToolOutcome => ({ kind: 'told', text, isError: true, receipt: null, ms: 0 })
