/** Judges in code: who says whether what an agent wrote is good, where no business system can show it (docs/agents/judges.md). */
import type { JudgeCheck, JudgeLanguage, JudgePersonal, JudgeSees, ReadyJudgeId, Severity, WorkKind } from '@nexgile/agent-spec/schema'
import { dataOf, type DecimalText, type FieldSpec } from './data.ts'
import { DescriptionError, isGroup, makeEntry, needs, only, said, titleOf, type Compiler, type Entry, type EntryPart, type Ref } from './entry.ts'
import { describing, expressionText, passedOn, root, touch, type AnyExpr, type ReferenceText, type UnknownExpr } from './expr.ts'
import type { ActionEntry, ReadEntry, RuleEntry } from './map.ts'

export const JUDGE_FIELDS = ['title', 'description', 'version', 'ready', 'question', 'check', 'sees', 'realWork', 'scale', 'goodFrom', 'severity', 'model', 'judges', 'ownModel', 'examples', 'of', 'for'] as const
export const JUDGE_PARTS = { scale: ['points', 'levels'], severity: ['critical', 'high', 'medium', 'low'], example: ['answer', 'result', 'because'] } as const
/** The fields of each check by a program. */
export const JUDGE_CHECK_FIELDS = {
  contains: ['words', 'how'], equals: ['value'], pattern: ['pattern', 'found'], shape: ['shape'], length: ['of', 'min', 'max'], language: ['language'], number: ['min', 'max'], tool: ['tool', 'min', 'max'], order: ['tools'],
  failures: ['max'], repeats: ['max'], steps: ['max'], personal_data: ['only'], time: ['max'], cost: ['max'], json: [],
} as const satisfies Record<JudgeCheck['kind'], readonly string[]>

type Fixed = string | number | boolean | null | readonly Fixed[] | { readonly [name: string]: Fixed }
/** What an agent can use. */
type Tool = Ref<ReadEntry | ActionEntry | RuleEntry>
/** What is judged: `({ output }) => output.letter`, or `'${steps.write.output.letter}'` for what an agent wrote in the middle of a workflow. */
export type Judged = ReferenceText | ((values: { input: UnknownExpr; output: UnknownExpr }) => AnyExpr | UnknownExpr)

/** What a program looks at. It costs nothing, and the same answer gives the same result each time. */
export type JudgeCheckSpec =
  /** Words that have to stand in the answer: all of them, at least one, or none. Small and capital letters are the same. */
  | { kind: 'contains'; words: readonly string[]; how?: 'all' | 'any' | 'none' }
  /** The answer is exactly this. */
  | { kind: 'equals'; value: Fixed }
  /** A pattern as in "matches" of an expression. `found: false`: it must not be there. */
  | { kind: 'pattern'; pattern: string; found?: boolean }
  /** The answer has this shape: `fields({ letter: 'text' })`. A text is read as JSON first. */
  | { kind: 'shape'; shape: FieldSpec }
  | { kind: 'length'; of: 'characters' | 'words'; min?: number; max?: number }
  /** The language of the answer by its short name: "de". */
  | { kind: 'language'; language: JudgeLanguage }
  | { kind: 'number'; min?: DecimalText; max?: DecimalText }
  /** An agent has used this tool: once and more, or as often as `min` and `max` say. `max: 0`: it must not. */
  | { kind: 'tool'; tool: Tool; min?: number; max?: number }
  /** The tools were used for the first time in this order. Others may stand between them. */
  | { kind: 'order'; tools: readonly Tool[] }
  /** So many calls of tools may fail at most: none when nothing is written. What a rule or a person refused is no failure. */
  | { kind: 'failures'; max?: number }
  /** So many calls may ask the same as an earlier one, with the same values. A second try after a failure and a look after a change do not count. */
  | { kind: 'repeats'; max?: number }
  /** So many calls of tools one agent may make in one piece of work. */
  | { kind: 'steps'; max: number }
  /** Nothing in the answer has the form of personal data, or of a key. `only`: of these alone. */
  | { kind: 'personal_data'; only?: readonly JudgePersonal[] }
  /** The answer is there in this time: "30s". Waiting for a person does not count. */
  | { kind: 'time'; max: string }
  /** The models of the agents cost at most so much, in US dollars. */
  | { kind: 'cost'; max: DecimalText }
  /** The answer can be read as JSON. */
  | { kind: 'json' }

/** How a judge counts: yes or no, 0 to 100 percent, one point for each text that is true, or a level with what it means, the worst one first. */
export type JudgeScaleSpec = 'yes_no' | 'percent' | { points: readonly string[]; levels?: undefined } | { levels: readonly string[]; points?: undefined }

interface Asks {
  /** From which result on the answer is good. Without it, all points, or yes. */
  goodFrom?: number
  /** The role of the model that judges. "judge" when nothing is written. */
  model?: string
  /** How many judge. 2: a third one is asked when they differ, and the middle one counts. */
  judges?: 1 | 2
  /** The model that wrote the answer may judge it. Without this field it never does. */
  ownModel?: 'allowed'
}
interface JudgeBase {
  /** A short name for people. Without it, the id with spaces. */
  title?: string
  description?: string
  /** Which version of a ready judge, or of one in the library of the organisation, this is. Without it, the judge is one of this package alone. */
  version?: number
  /**
   * How bad a result is that is not good: `{ critical: 2, high: 3 }` says that 1 and 2 are critical, and 3 is high. A bad result above all of them is low. A program gives 0 when something is
   * not right. A critical finding holds a release back until a second person says why it goes out all the same.
   */
  severity?: { readonly [word in Severity]?: number }
  /**
   * Which real work of an agent it judges: a run of a workflow (`run`), one answer in a conversation (`answer`), a whole conversation that is over (`talk`), or one call of a tool (`call`).
   * The settings of an area say how many of each are judged. Without it: runs and answers, conversations when it sees "talk", and calls when it sees "calls".
   */
  realWork?: readonly WorkKind[]
  /** What is judged. The whole output when nothing is written. */
  of?: Judged
  /** "every_test": every test in which an agent works. "named": only the tests that name this judge, as when nothing is written. */
  for?: 'every_test' | 'named'
}

export type JudgeSpec = JudgeBase &
  (
    | /** A judge that comes with the program. */ ({ ready: ReadyJudgeId; version: number; question?: undefined; check?: undefined } & Asks)
    | ({
        ready?: undefined
        check?: undefined
        /** What a model is asked about the answer. */
        question: string
        scale: JudgeScaleSpec
        /** What the model sees beside the answer: the input, what the agent was told, what it has read, its calls, what its searches found, the conversation, and the facts of the case. The input when nothing is written. */
        sees?: readonly JudgeSees[]
        /** Answers with their result on this scale, good ones and bad ones. */
        examples?: readonly { answer: string; result: number; because?: string }[]
      } & Asks)
    | { ready?: undefined; question?: undefined; /** What a program looks at. No model is asked. */ check: JudgeCheckSpec }
  )

export type JudgeEntry = Entry<'judges'>

const TOOLS: EntryPart[] = ['reads', 'actions', 'rules']

/** A check by a program, in the words of the format. */
export function checkOf(compiler: Compiler, check: JudgeCheckSpec, where: string): unknown {
  if (!isGroup(check) || !Object.hasOwn(JUDGE_CHECK_FIELDS, String(check.kind))) throw new DescriptionError(`"${where}" has a "kind": ${Object.keys(JUDGE_CHECK_FIELDS).join(', ')}.`)
  only(check, `A check of the kind "${check.kind}"`, ['kind', ...JUDGE_CHECK_FIELDS[check.kind]])
  switch (check.kind) {
    case 'contains': return said({ ...check, words: check.words && [...check.words] })
    case 'equals': return { kind: check.kind, value: passedOn(check.value, `${where}.value`) }
    case 'shape': return { kind: check.kind, shape: dataOf(check.shape) }
    case 'tool': return said({ ...check, tool: compiler.use(check.tool, `${where}.tool`, ...TOOLS).id })
    case 'personal_data': return said({ ...check, only: check.only && [...check.only] })
    case 'order': return { kind: check.kind, tools: check.tools.map((one, index) => compiler.use(one, `${where}.tools[${index}]`, ...TOOLS).id) }
    default: return said({ ...check })
  }
}

export function judgedText(of: Judged | undefined, where: string): string | undefined {
  if (typeof of !== 'function') return of === undefined ? undefined : expressionText(of, where)
  const values = { input: root('input', undefined, 'the input of the test'), output: root('output', undefined, 'the output of the test') }
  return expressionText(describing(() => (of as (values: object) => unknown)(values), touch), where)
}

/**
 * One judge of the package: `judges/<id>.yaml`. A test names it in `expect.judges`, or it judges every test. One that no test names stands
 * in `contents` of the package.
 *
 * @example
 * export const saysWhy = judge('says-why', {
 *   question: 'Does the letter say why the money comes back, or why it does not?',
 *   scale: { points: ['It says what is decided.', 'It names the reason.'] },
 *   of: ({ output }) => output.letter,
 * })
 */
export function judge(id: string, spec: JudgeSpec): JudgeEntry {
  return makeEntry('judges', id, {}, (compiler: Compiler) => {
    needs(spec)
    only(spec, 'A judge', JUDGE_FIELDS)
    const { title, description, version, ready, question, check, sees, realWork, scale, goodFrom, severity, model, judges, ownModel, examples } = spec as JudgeSpec & Partial<Extract<JudgeSpec, { question: string }>>
    if (isGroup(scale)) only(scale, '"scale"', JUDGE_PARTS.scale)
    if (severity !== undefined) only(severity, '"severity"', JUDGE_PARTS.severity)
    return said({
      id,
      title: title ?? titleOf(id),
      description,
      version,
      ready,
      question,
      check: check === undefined ? undefined : checkOf(compiler, check, 'check'),
      sees: sees && [...sees],
      real_work: realWork && [...realWork],
      scale: isGroup(scale) ? said({ points: scale.points && [...scale.points], levels: scale.levels && [...scale.levels] }) : scale,
      good_from: goodFrom,
      severity: severity && said({ ...severity }),
      model,
      judges,
      own_model: ownModel,
      examples: examples?.map((example, index) => {
        only(example, `examples[${index}]`, JUDGE_PARTS.example)
        return said({ ...example })
      }),
      of: judgedText(spec.of, 'of'),
      for: spec.for,
    })
  })
}
