/** What a person writes about a judge (QUA-1), as the fields of its file. Which file that makes is said by the format, and whether it is right by its check. */
import type { TFunction } from 'i18next'
import type { z } from 'zod'
import { ableKinds, kindsOf, patternProblem, uselessIn } from '@nexgile/agent-spec/judges'
import { goodFromOf, JudgeSchema, type Json, type JudgeScale, type JudgeSees, type JudgeSeverity, type JudgeValues, type PackageJudge, PACKAGE_LIMITS, rangeOfScale, type ScriptLanguage, type ScriptLimits } from '@nexgile/agent-spec/schema'
import { withoutStrange } from '@nexgile/agent-spec/signs'
import type { WorkKind } from '@nexgile/agent-spec/work-kinds'
import { formatNumber } from '../../format'
import { severityWithin } from './severity-fields'
import { kindOfScale } from './words'

export interface Example {
  answer: string
  result: number
  because?: string
}
export interface Draft {
  title: string
  description?: string
  question?: string
  scale?: JudgeScale
  good_from?: number
  /** How bad a finding is (EVA-2). Left out: nobody says it. */
  severity?: JudgeSeverity
  sees?: JudgeSees[]
  /** Which real work it judges (EVA-3). Left out: what follows from the rest of the file. */
  real_work?: WorkKind[]
  model?: string
  judges?: number
  own_model?: 'allowed'
  examples?: Example[]
  check?: { [field: string]: Json }
  /** A program of the package judges (EVA-5): its file in `scripts/`, and the values that are set for it. */
  code?: { language: ScriptLanguage; script: string; values?: JudgeValues; limits?: ScriptLimits }
  /** Which place of the answer it looks at. Left out: the whole answer. */
  of?: string
}
const FIELDS = ['title', 'description', 'question', 'check', 'code', 'of', 'sees', 'real_work', 'scale', 'good_from', 'severity', 'model', 'judges', 'own_model', 'examples'] as const satisfies ReadonlyArray<keyof Draft>

/** Points come first: the model answers each line with yes or no, and that is the steadiest of all scales. */
export const NEW_DRAFTS: Readonly<Record<'model' | 'program', Draft>> = {
  model: { title: '', question: '', scale: { points: ['', ''] } },
  program: { title: '', check: { kind: 'contains' } },
}

/** The fields of a file. What the project decides, and its name and version, are not written here. */
export const draftOf = (file: Record<string, unknown>): Draft => Object.fromEntries(FIELDS.flatMap((field) => (file[field] === undefined ? [] : [[field, file[field]]]))) as unknown as Draft

const line = (text: string): string => withoutStrange(text).replaceAll(/\s+/g, ' ').trim()
const lines = (all: readonly string[]): string[] => all.map(line).filter((one) => one !== '')
const cleanScale = (scale: JudgeScale): JudgeScale => (typeof scale === 'string' ? scale : 'points' in scale ? { points: lines(scale.points) } : { levels: lines(scale.levels) })

/** What it can look at: a check that needs more than one call has nothing to say of a single one. */
export const ableWork = ({ check }: Draft): readonly WorkKind[] => ableKinds({ check: check as PackageJudge['check'] })
/** Which real work it judges now, whether the file says so or not. */
export const realWorkOf = ({ sees, check, real_work: said }: Draft): WorkKind[] => (said ? ableWork({ title: '', check }).filter((kind) => said.includes(kind)) : [...kindsOf({ sees, check: check as PackageJudge['check'] })])

/** What follows from the rest of the file is not written, so it goes along when the rest changes. */
export function withRealWork({ real_work: _, ...rest }: Draft, kinds: readonly WorkKind[]): Draft {
  const chosen = ableWork(rest).filter((kind) => kinds.includes(kind))
  return String(chosen) === String(realWorkOf(rest)) ? rest : { ...rest, real_work: chosen }
}

/** As it is sent: without what is empty, and without the signs that a copy from Word brings along. */
export function cleaned(draft: Draft): Draft {
  const { title, description = '', question, scale, examples = [], good_from: goodFrom, severity, sees, real_work: work, judges, model = '', own_model: own, check, code, of = '' } = draft
  const about = withoutStrange(description).trim()
  return {
    title: line(title),
    ...(about && { description: about }),
    ...(question !== undefined && { question: withoutStrange(question).trim() }),
    ...(check && { check }),
    ...(code && { code: { language: code.language, script: code.script, ...(code.values && Object.keys(code.values).length > 0 && { values: code.values }), ...(code.limits && Object.keys(code.limits).length > 0 && { limits: code.limits }) } }),
    ...(of.trim() && { of: of.trim() }),
    // the input alone and one judge are what the format takes when nothing is written
    ...(sees && !(sees.length === 1 && sees[0] === 'input') && { sees }),
    ...(work && { real_work: realWorkOf(draft) }),
    ...(scale && { scale: cleanScale(scale) }),
    ...(goodFrom !== undefined && { good_from: goodFrom }),
    ...(severity && { severity }),
    ...(model.trim() && { model: model.trim() }),
    ...(judges !== undefined && judges > 1 && { judges }),
    ...(own && { own_model: own }),
    ...(examples.length > 0 && { examples: examples.map(({ answer, result, because = '' }) => ({ answer: withoutStrange(answer).trim(), result, ...(line(because) && { because: line(because) }) })) }),
  }
}

export const isSame = (a: Draft, b: Draft): boolean => {
  const inOrder = (draft: Draft) => JSON.stringify(Object.entries(cleaned(draft)))
  return inOrder(a) === inOrder(b)
}

/** What is wrong with a field: a key of ours with its values, or a sentence of the format. */
export type JudgeProblem = { key: string; values?: Record<string, string> } | { text: string }
export const problemWords = (t: TFunction, problem: JudgeProblem): string => ('key' in problem ? t(problem.key, problem.values) : problem.text)
/** Of a number that is too small or too large the format speaks in the words of its code. */
const wordsOf = (issue: z.core.$ZodIssue): JudgeProblem =>
  issue.code === 'too_small' && (issue.origin === 'int' || issue.origin === 'number') ? { key: 'common.number.rangeLeast', values: { least: formatNumber(Number(issue.minimum)) } }
    : issue.code === 'too_big' && (issue.origin === 'int' || issue.origin === 'number') ? { key: 'common.number.rangeMost', values: { most: formatNumber(Number(issue.maximum)) } }
      : { text: issue.message }

/**
 * What is wrong, by the way to the field: a key of ours for what a form often misses, and else the sentence of the format. A list of lines has
 * one word for all of them: an empty line is left out, so its place in the file is not the one that the person sees.
 */
export function problemsOf(draft: Draft): Map<string, JudgeProblem> {
  const file = cleaned(draft)
  const found = new Map<string, JudgeProblem>()
  const add = (path: string, problem: JudgeProblem) => { if (!found.has(path)) found.set(path, problem) }
  if (file.title === '') add('title', { key: 'studio.judges.form.missing.title' })
  if (file.check === undefined && file.code === undefined && !file.question) add('question', { key: 'studio.judges.form.missing.question' })
  if (typeof file.scale === 'object') {
    if ('points' in file.scale && file.scale.points.length === 0) add('scale', { key: 'studio.judges.form.missing.points' })
    if ('levels' in file.scale && file.scale.levels.length < 2) add('scale', { key: 'studio.judges.form.missing.levels' })
  }
  if (file.real_work?.length === 0) add('real_work', { key: 'studio.judges.form.missing.realWork' })
  file.examples?.forEach(({ answer }, index) => { if (answer === '') add(`examples.${index}.answer`, { key: 'studio.judges.form.missing.answer' }) })
  if (found.has('scale')) return found
  for (const issue of JudgeSchema.safeParse({ id: 'x', version: 1, ...file }).error?.issues ?? []) {
    const { path } = issue
    const [first, second, third] = path
    // the title and the question are said above, and the whole judge only when nothing else is
    if (path.length === 0 ? found.size === 0 : !found.has(String(first))) add(first === 'examples' && typeof second === 'number' ? `examples.${second}.${String(third)}` : first === 'check' || first === 'code' ? path.join('.') : String(first ?? 'title'), wordsOf(issue))
  }
  if (file.severity && uselessIn(file.severity, badScaleOf(file)).length > 0) add('severity', { key: 'studio.judges.form.missing.severity' })
  const pattern = file.check?.kind === 'pattern' && typeof file.check.pattern === 'string' ? patternProblem(file.check.pattern) : null
  if (pattern) add('check.pattern', { text: pattern })
  return found
}

/** Which results of this judge are not good. A program gives 0 for what is not. */
export function badScaleOf({ check, scale = 'yes_no', good_from: goodFrom }: Draft): { kind: 'program' | ReturnType<typeof kindOfScale>; least: number; goodFrom: number } {
  return check ? { kind: 'program', least: 0, goodFrom: 1 } : { kind: kindOfScale(scale), least: rangeOfScale(scale).least, goodFrom: goodFromOf(scale, goodFrom) }
}

/** The judge is good from another result on, or counts otherwise: how bad a finding is stays where it still says something. */
export function withSeverity(draft: Draft): Draft {
  return draft.severity ? { ...draft, severity: severityWithin(draft.severity, badScaleOf(draft)) } : draft
}

/** What the lines of a scale say, for a scale with other lines. */
const linesOf = (scale: JudgeScale | undefined): string[] => (typeof scale !== 'object' ? [] : 'points' in scale ? scale.points : scale.levels)

/** Another way to count. The lines stay where the new way has lines too, and what is good starts where most judges start. */
export function withScale(draft: Draft, kind: ReturnType<typeof kindOfScale>): Draft {
  const had = linesOf(draft.scale)
  const scale: JudgeScale = kind === 'yes_no' || kind === 'percent' ? kind : kind === 'points' ? { points: had.length > 0 ? had : ['', ''] } : { levels: (had.length >= 2 ? had : [...had, '', '', '', '', ''].slice(0, 5)).slice(0, PACKAGE_LIMITS.judgeLevels) }
  return withLines({ ...draft, good_from: kind === 'percent' ? 90 : kind === 'levels' ? Math.max(2, rangeOfScale(scale).most - 1) : undefined }, scale)
}

/** The same judge with other lines: what is good, and the results of the examples, stay on the scale. */
export function withLines(draft: Draft, scale: JudgeScale): Draft {
  const { least, most } = rangeOfScale(scale)
  const inside = (result: number, from: number) => Math.min(Math.max(result, from), most)
  const next: Draft = { ...draft, scale }
  if (next.good_from === undefined || scale === 'yes_no') delete next.good_from
  else next.good_from = inside(next.good_from, least + 1)
  if (next.examples) next.examples = next.examples.map((one) => ({ ...one, result: inside(one.result, least) }))
  return withSeverity(next)
}
