/** The judges of a package score an answer while a case runs (FLW-6), with the same question and the same scale as in a test (`../evals`). */
import { type AnyJudge, type CodeJudge, judgeOf, needsAnswer, runCheck, sayPlace, seenByProgram, type SeenFact, textsOfWork } from '@nexgile/agent-spec/judges'
import { checkPlace, judgedPlace } from '@nexgile/agent-spec/places'
import { evaluate } from '@nexgile/agent-spec/expr'
import { type AgentPackage, modelLabelsOf, rangeOfScale } from '@nexgile/agent-spec/schema'
import { meanOfJudges, scaleOfJudges, type ScoreScale } from '@nexgile/agent-spec/scores'
import { shorten } from '../agent-step/data-text.ts'
import type { ReadThing } from '../agent-step/read-here.ts'
import { RECORD_OPTIONS } from '../agent-step/steps.ts'
import { callOfJudge, markOf, runCode } from '../code/index.ts'
import type { Json, JsonObject, JudgeSaid, ModelMessage } from '../contracts/index.ts'
import { toldTo } from '../evals/judges.ts'
import { personalIn } from '../evals/personal.ts'
import { INSTRUCTIONS, MOST_TOKENS, questionOf, rateOnce, rateSentences, rateTogether, whyOwnModel } from '../evals/rate.ts'
import type { Rated, ToRate } from '../evals/types.ts'
import { factsOf } from '../evals/work.ts'
import { knownValues } from '../interpreter/hidden.ts'
import type { AskModel } from '../claims/index.ts'
import { type Asked, type Asker, askModel, type AskServices } from './ask.ts'
import type { Scored } from './improve.ts'

/** Of a judge that asks about many sentences, so many questions wait for a model at the same time. */
const AT_ONCE = 4

/** What the judges look at. */
export interface ToScore {
  agentId: string
  input: JsonObject
  answer: Json
  /** Every message of the agent, for a judge that sees what it has read. */
  messages: readonly ModelMessage[]
  /** What it has read, for a judge that holds each sentence against it (SAF-5). Empty when no judge does. */
  things: readonly ReadThing[]
  /** The input names files, and their text stands in the first message. */
  hasFiles: boolean
  writers: ReadonlySet<string>
}

/** The judges by their names, as the step names them. A name that the package or this program does not know is a fault of the package. */
export function judgesOf(pkg: Pick<AgentPackage, 'judges'>, names: readonly string[]): AnyJudge[] {
  return names.map((id) => {
    const judge = Object.hasOwn(pkg.judges, id) ? judgeOf(pkg.judges[id]!) : null
    if (!judge) throw new Error(`Nobody can judge with "${id}": the package has no such judge, or this program does not know its version.`)
    return judge
  })
}

/** Whether a judge among them needs to know what the agent has read, thing by thing. */
export const needThings = (pkg: Pick<AgentPackage, 'judges'>, names: readonly string[]): boolean => judgesOf(pkg, names).some((judge) => judge.kind === 'model' && judge.bySentences)

export const scaleOf = (pkg: Pick<AgentPackage, 'judges'>, names: readonly string[]): ScoreScale => scaleOfJudges(judgesOf(pkg, names))

/** `key`: the place of the answer in the run. Only all judges together give a score: the mean of some of them would be another one. */
export async function scoreByJudges(pkg: AgentPackage, names: readonly string[], key: string, made: ToScore, asker: Asker, services: AskServices): Promise<Scored> {
  const { ctx } = services
  const judges = judgesOf(pkg, names)
  const said = await ctx.all(judges.map((judge) => () => judged(pkg, judge, `${key}/judge/${judge.id}`, made, asker, services)), { atOnce: judges.length })
  const none = said.find((one) => 'code' in one)
  if (none) return none as Extract<Scored, { kind: 'none' }>
  const all = said as JudgeSaid[]
  const { most } = scaleOfJudges(judges)
  return {
    kind: 'scored',
    score: meanOfJudges(judges, all.map(({ result }) => result)),
    said: all.length === 1 ? all[0]!.reason : all.map(({ result, most: highest, reason }, index) => `${judges[index]!.title}: ${highest === most ? result : `${result} of ${highest}`}. ${reason}`).join('\n'),
    judges: all,
  }
}

type None = Extract<Scored, { kind: 'none' }>

async function judged(pkg: AgentPackage, judge: AnyJudge, key: string, made: ToScore, asker: Asker, services: AskServices): Promise<JudgeSaid | None> {
  const { ctx, content } = services
  const { of } = pkg.judges[judge.id]!
  const shown = part(pkg, of, made)
  const missing = shown === undefined || shown === null
  if (judge.kind === 'program') {
    // a rule about the length or the form of an answer counts the values and not the signs that stand for them
    const checked = await ctx.step(key, async (): Promise<Json> => {
      const why = missing && needsAnswer(judge.check) ? `There is nothing to look at: ${of} is not there.` : null
      if (why !== null) return { good: false, reason: why }
      const { value } = await knownValues(content, asker.scope, shown ?? null)
      const { good, reason } = runCheck(judge.check, value, [], shown ?? null, { personalIn })
      return { good, reason }
    }, RECORD_OPTIONS)
    const { good, reason } = checked as { good: boolean; reason: string }
    return { judge: judge.id, result: good ? 1 : 0, least: 0, most: 1, reason }
  }
  if (judge.kind === 'code') return byProgram(pkg, judge, key, { ...made, answer: shown ?? null }, missing ? `There is nothing to look at: ${of ?? 'the answer'} is not there.` : null, asker, services)
  const first = made.messages[0]
  const toRate: ToRate = {
    judge,
    answer: missing ? null : shown,
    input: made.hasFiles && first ? first.text : made.input,
    told: judge.sees.includes('instructions') ? toldTo(pkg, [made.agentId]) : null,
    read: judge.sees.includes('sources') ? readIn(made.messages) : null,
    ...(judge.bySentences && { things: made.things }),
    // of the work, only what is known of the case: the calls and the conversation are the same for each of the answers
    ...(judge.sees.includes('facts') && { seen: textsOfWork(['facts'], { facts: knownOf(judge, made) }) }),
    known: null,
    writers: made.writers,
    labels: modelLabelsOf([pkg.agents[made.agentId]!]),
  }
  const question = questionOf(toRate, null)
  const sideBySide = <T>(all: ReadonlyArray<() => Promise<T>>): Promise<T[]> => ctx.all(all, { atOnce: all.length })
  const rated = question.kind !== 'ask' && question.kind !== 'sentences' ? question : await rateTogether(
    judge,
    async (nth): Promise<Rated> => {
      if (question.kind === 'sentences') {
        let why: Extract<Rated, { kind: 'none' }> | null = null
        const ask: AskModel = async (place, one) => {
          const asked = await askModel(`${key}/${nth}/${place}`, { ...one, role: judge.role, form: null, modelLabels: toRate.labels ?? [] }, asker, services)
          const none = asked.kind === 'failed' ? ({ kind: 'none', code: asked.code, message: asked.message, asked: 0, costUsd: '0' } as const) : whyOwnModel(toRate, asked.model)
          why ??= none
          return none ? { problem: none.code } : { text: (asked as Extract<Asked, { kind: 'answered' }>).value as string }
        }
        return { ...(await rateSentences(toRate, ask, () => why, (all) => ctx.all(all, { atOnce: AT_ONCE }))), costUsd: '0' }
      }
      return rateOnce(question, async ({ text, schema, validator }, time) => {
        const asked = await askModel(time === 1 ? `${key}/${nth}` : `${key}/${nth}/rest`, { role: judge.role, instructions: INSTRUCTIONS, text, form: { schema, validator }, mostTokens: MOST_TOKENS, modelLabels: toRate.labels ?? [] }, asker, services)
        if (asked.kind === 'failed') return { ...asked, kind: 'none', asked: 0, costUsd: '0' }
        return whyOwnModel(toRate, asked.model) ?? { kind: 'said', value: asked.value, asked: 1, costUsd: '0' }
      })
    },
    sideBySide,
  )
  if (rated.kind === 'none') return { kind: 'none', code: rated.code, message: rated.message }
  const { least, most } = scaleOfJudges([judge])
  return { judge: judge.id, result: rated.result, least, most, reason: missing && of !== undefined ? `There is nothing to judge: ${of} is not there.` : `${sayPlace(rated.at ?? null)}${rated.reason}` }
}

/** What is known of the case: what came in, unless the judge sees that anyway, and what the tools have said. */
const knownOf = ({ sees }: Pick<Exclude<AnyJudge, { kind: 'program' }>, 'sees'>, { input, messages }: ToScore): SeenFact[] => [...(sees.includes('input') ? [] : factsOf(input, [])), ...readIn(messages).map(({ source, text }) => ({ name: source, text }))]

/** A program of the package looks at the answer in the sealed box (EVA-5). What it was and what became of it stands in the record, as of a script. */
async function byProgram(pkg: AgentPackage, how: CodeJudge, key: string, made: ToScore, missing: string | null, { scope, workflowId, step, until }: Asker, { ctx, code: desk }: AskServices): Promise<JudgeSaid | None> {
  const { least, most } = rangeOfScale(how.scale)
  if (missing !== null) return { judge: how.id, result: least, least, most, reason: missing }
  if (!desk) return { kind: 'none', code: 'no_box', message: 'There is no box here, and a judge that is a program never runs without one.' }
  const program = pkg[how.language][how.script]!
  const seen = seenByProgram(how.sees, { output: made.answer, known: null, input: made.input, instructions: toldTo(pkg, [made.agentId]), sources: readIn(made.messages), work: { facts: knownOf(how, made) } })
  const asked = { how, program, seen }
  const answer = await runCode(desk, { ctx, scope, actor: { kind: 'workflow', id: workflowId }, workflowId, agentId: null, step, key, until, ...callOfJudge(asked) })
  if (answer.kind === 'refused' && answer.code === 'overdue') return { kind: 'none', code: answer.code, message: answer.message }
  const judged = markOf(answer, asked)
  return judged.kind === 'none' ? judged : { judge: how.id, result: judged.mark.result, least, most, reason: `${sayPlace(judged.mark.at ?? null)}${judged.mark.reason}` }
}

/** What the judge looks at: the answer, or the part of it that its file names. */
function part(pkg: AgentPackage, of: string | undefined, { agentId, input, answer }: ToScore): Json | undefined {
  if (of === undefined) return answer
  const place = judgedPlace(of, { id: 'answer', title: 'Answer', agent: agentId, input: {}, expect: {} }, pkg)
  const checked = place && checkPlace(place).checked
  if (checked?.form !== 'expression') return undefined
  const result = evaluate(checked.checked, { input, output: answer, steps: {} })
  return result.ok ? result.value : undefined
}

/** What its tools have said, each as long as the agent has read it. */
function readIn(messages: readonly ModelMessage[]): Array<{ source: string; text: string }> {
  return messages.flatMap((message) => (message.role === 'tool' && !message.isError ? [{ source: `what it got from "${message.name}"`, text: shorten(message.text, '', undefined, false).text }] : []))
}
