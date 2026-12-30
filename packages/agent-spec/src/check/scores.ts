/** Steps that work with scores (docs/agents/scores.md): what would make every run of them fail, or a score mean nothing, said before one starts. */
import { JUDGE_ROLE, judgeNeedsKnown, judgeOf, needsAnswer, type AnyJudge } from '../judges/index.ts'
import { checkPlace, judgedPlace } from '../places/index.ts'
import { type Agent, compareDecimals, type DataSchema, filePath, type ImproveStep, type JudgeSees, type PackageJudge, type ProblemPath, type Rule } from '../schema/index.ts'
import { digestOfClasses, scaleOfJudges, type ScoreScale } from '../scores/index.ts'
import { type Add, HERE, listed } from './finding.ts'
import type { Known } from './known.ts'

export function checkScores(known: Known, add: Add): void {
  for (const workflow of Object.values(known.pkg.workflows)) {
    const file = filePath('workflows', workflow.id)
    for (const { step, path } of known.stepsOf(workflow)) {
      if (step.kind === 'improve') checkImprove(known, step, file, path, add)
      if (step.kind !== 'classify' || step.set_right === undefined || step.set_right.of === digestOfClasses(step)) continue
      add({
        code: 'SCORES_OF_OTHER_CLASSES', file, path: [...path, 'set_right', 'of'],
        message: `The scores of the step "${step.id}" were set right with ${step.set_right.cases} marked cases, and its classes, its question or its model are others since then.`,
        fix: `Measure the marked cases once more in Studio, on the page "Are the scores right?" of this step. Or take "set_right" out ${HERE}: then the scores are what the model says.`,
      })
    }
  }
}

function checkImprove(known: Known, step: ImproveStep, file: string, path: ProblemPath, add: Add): void {
  const agent = known.agent(step.agent)
  const acting = agent && known.teamOf(agent).find((one) => known.actionsOf(one).length > 0)
  if (acting) {
    const tools = known.actionsOf(acting).map((id) => `action:${id}`)
    add({
      code: 'IMPROVES_AN_ACTION', file, path: [...path, 'agent'],
      message: `The step "${step.id}" lets the agent "${step.agent}" answer up to ${step.max} times, and ${acting.id === step.agent ? 'it' : `its helper "${acting.id}"`} can use ${listed(tools, 3)}. Each answer could do that once more.`,
      fix: `Take ${listed(tools, 3)} out of ${filePath('agents', acting.id)}, and let a step after this one do it with the best answer. Or use another agent ${HERE} that only reads.`,
    })
  }
  const writing = agent && known.teamOf(agent).find((one) => one.write_files !== undefined)
  if (writing) {
    add({
      code: 'IMPROVES_WITH_FILES', file, path: [...path, 'agent'],
      message: `The step "${step.id}" lets the agent "${step.agent}" answer up to ${step.max} times, and ${writing.id === step.agent ? 'it' : `its helper "${writing.id}"`} writes files. Those of every answer would stay in the case, and no judge reads them.`,
      fix: `Take "write_files" out of ${filePath('agents', writing.id)}, and write the file from the best answer with a step "write-file" after this one.`,
    })
  }
  const scale = 'rule' in step.score ? scaleOfRule(known, step, step.score, file, path, add) : scaleOfStep(known, step, step.score.judges, agent, file, path, add)
  if (scale === null) return
  const { least, most, isPercent } = scale
  const isOver = most !== null && compareDecimals(step.good_from, most) > 0
  if (!isOver && (least === null || compareDecimals(step.good_from, least) > 0)) return
  const range = most === null ? `more than ${least}` : least === null ? `at most ${most}` : `more than ${least} and at most ${most}`
  add({
    code: 'SCORE_IMPOSSIBLE', file, path: [...path, 'good_from'],
    message: `With "good_from: ${step.good_from}", ${isOver ? 'no answer is ever good enough' : 'every answer is good enough'}: the scores of the step "${step.id}" go from ${least ?? 'any number'} to ${most ?? 'any number'}.${isPercent ? ' Its judges count in different ways, so each result counts in percent of its own scale.' : ''}`,
    fix: `Write a number that is ${range} ${HERE}.`,
  })
}

type Scale = { [side in 'least' | 'most']: string | null } & { isPercent?: boolean }
const numbers = ({ least, most, isPercent }: ScoreScale): Scale => ({ least: String(least), most: String(most), isPercent })

/** Null: a name is missing, or the judge cannot be used here. Both are said elsewhere. */
function scaleOfStep(known: Known, step: ImproveStep, names: readonly string[], agent: Agent | undefined, file: string, path: ProblemPath, add: Add): Scale | null {
  const judges: AnyJudge[] = []
  let isUsable = true
  for (const [index, id] of names.entries()) {
    const judge = Object.hasOwn(known.pkg.judges, id) ? known.pkg.judges[id] : undefined
    const resolved = judge && judgeOf(judge)
    if (!judge || !resolved) continue
    const at: ProblemPath = [...path, 'score', 'judges', index]
    const problem = whyNotHere(judge, agent, known)
    if (problem) isUsable = false
    if (problem) add({ code: 'JUDGE_NOT_FOR_ANSWERS', file, path: at, message: `The judge "${id}" cannot score an answer of the step "${step.id}". ${problem.message}`, fix: problem.fix })
    judges.push(resolved)
    // for an agent with the role that the judge has, it is said at the judge itself
    const writer = resolved.kind !== 'model' || resolved.mayBeWriter ? undefined : agent && known.teamOf(agent).find((one) => one.model === resolved.role)
    if (writer && resolved.kind === 'model' && resolved.role === JUDGE_ROLE) {
      add({
        code: 'JUDGE_IS_THE_WRITER', file, path: at,
        message: `The model "${resolved.role}" would score what it wrote itself: the agent "${writer.id}" uses it too.`,
        fix: `Write another role into "model" of ${filePath('agents', writer.id)}, or "own_model: allowed" into ${filePath('judges', id)} when that is what you want.`,
      })
    }
  }
  return isUsable && judges.length === names.length ? numbers(scaleOfJudges(judges)) : null
}

const OF_THE_WORK: ReadonlySet<JudgeSees> = new Set(['calls', 'searches', 'talk'])
function whyNotHere(judge: PackageJudge, agent: Agent | undefined, known: Known): { message: string; fix: string } | null {
  const other = `Name another judge ${HERE}.`
  if (judgeNeedsKnown(judge)) return { message: 'It compares with an answer that is known to be right, and only a test has one.', fix: other }
  if (judge.check?.kind === 'tool' || judge.check?.kind === 'order') return { message: 'It looks at the tools that were used and not at the answer.', fix: other }
  const how = judgeOf(judge)
  if (how?.kind === 'program' ? !needsAnswer(how.check) : how?.sees.some((one) => OF_THE_WORK.has(one))) return { message: 'It looks at how the work went, and here one answer is held against another.', fix: other }
  if (judge.of === undefined || !agent) return null
  const place = judgedPlace(judge.of, { id: 'answer', title: 'Answer', agent: agent.id, input: {}, expect: {} }, known.pkg)
  const problem = place && checkPlace(place).errors[0]
  return problem ? { message: `It looks at ${judge.of}, and the answer of the agent "${agent.id}" has no such place. ${problem.message}`, fix: `${other} Or write a judge of its own for this step, with "of: \${output…}" or without "of".` } : null
}

function scaleOfRule(known: Known, step: ImproveStep, { rule: id, field }: { rule: string; field: string }, file: string, path: ProblemPath, add: Add): Scale | null {
  const rule = known.rule(id)
  if (!rule) return null
  const no = (message: string, fix: string): null => {
    add({ code: 'SCORE_WITHOUT_NUMBER', file, path: [...path, 'score', rule.decided_by ? 'rule' : 'field'], message: `The rule "${id}" cannot score an answer of the step "${step.id}". ${message}`, fix })
    return null
  }
  if (rule.decided_by) return no('A person decides it, and nobody can ask a person for each answer.', `Name a rule with "expressions" or a "table" ${HERE}, or let judges score: "score: { judges: [...] }".`)
  const found = Object.hasOwn(rule.output.properties, field) ? rule.output.properties[field] : undefined
  const scale = found && rangeOfNumber(found)
  if (scale) return scale
  const there = numbersOf(rule)
  return no(found ? `Its field "${field}" is no number.` : `It gives no field "${field}".`, there.length > 0 ? `Write ${listed(there, 5)} ${HERE}.` : `Let the rule give a number, such as "points: { type: integer, minimum: 0, maximum: 100 }", and name this field ${HERE}.`)
}
const numbersOf = ({ output }: Rule): string[] => Object.entries(output.properties).flatMap(([name, schema]) => (rangeOfNumber(schema) ? [name] : []))
function rangeOfNumber(schema: DataSchema): Scale | null {
  if (schema.type === 'integer') return { least: schema.minimum === undefined ? null : String(schema.minimum), most: schema.maximum === undefined ? null : String(schema.maximum) }
  return schema.type === 'string' && schema.format === 'decimal' ? { least: schema.minimum ?? null, most: schema.maximum ?? null } : null
}
