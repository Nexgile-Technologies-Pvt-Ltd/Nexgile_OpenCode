/** The file of a judge: what may stand in the library, and how it counts (QUA-1). */
import { bytesOfDraft, bytesOfWords, valueOfFile, wordsOf } from '@nexgile/agent-spec/files'
import { judgeOf, looksAt, patternProblem, READY, readyJudge, severityScale, uselessIn, type AnyJudge } from '@nexgile/agent-spec/judges'
import { filePath, JudgeSchema, rangeOfScale, type PackageJudge, type ReadyJudgeId } from '@nexgile/agent-spec/schema'
import { secretsInWords } from '@nexgile/agent-spec/secrets'
import { STUDIO_JUDGE_PROGRAM_LIMITS, type StudioJudgeCode, type StudioJudgeCounts } from '@nexgile/platform-client'
import { ApiError } from '../../http/errors.ts'

export type Fields = Record<string, unknown>

/** What a project decides, and never the library: which tests it judges, and what of their output. */
export const OF_PROJECT = ['for', 'of'] as const

export const pathOf = (name: string): string => `judges/${name}.yaml`

/** What a file says, or null when nobody can read it as a judge. The file is one that somebody else has read before: it is not checked against the limits of time. */
export function readJudge(name: string, content: string): PackageJudge | null {
  try {
    const { success, data } = JudgeSchema.safeParse(valueOfFile(pathOf(name), bytesOfWords(content)))
    return success ? data : null
  } catch {
    return null
  }
}

/** The file as `value` says it. With `before`, the file as it was: its comments and its order stay. */
export const writeJudge = (name: string, value: Fields, before?: string): string =>
  wordsOf(bytesOfDraft(pathOf(name), value, before === undefined ? undefined : bytesOfWords(before)))

export function countsOf(judge: AnyJudge): StudioJudgeCounts {
  if (judge.kind === 'program') return { kind: 'program', least: 0, most: 1, goodFrom: 1 }
  const { scale, goodFrom } = judge
  return { kind: typeof scale === 'string' ? scale : 'points' in scale ? 'points' : 'levels', ...rangeOfScale(scale), goodFrom }
}

/** How each version of a judge that comes with the program counts. An older one was perhaps measured, and nobody can ask it from here any more. */
export function countsOfReady(id: string, version: number): StudioJudgeCounts | null {
  const ready = readyJudge(id as ReadyJudgeId, version)
  return ready && countsOf(judgeOf({ id: ready.id, title: ready.title, version, ready: ready.id })!)
}

/** The newest version of a judge that comes with the program, as a project takes it. */
export function readyOf(id: string): { name: string; version: number; title: string; about: string; file: PackageJudge; judge: AnyJudge } | null {
  const ready = READY.find((one) => one.id === id)
  if (!ready) return null
  const file: PackageJudge = { id: ready.id, title: ready.title, version: ready.version, ready: ready.id }
  return { name: ready.id, version: ready.version, title: ready.title, about: ready.about, file, judge: judgeOf(file)! }
}

const wrong = (path: string, message: string) => new ApiError('validation_failed', message, { details: [{ path, message }] })

/** Every text in a value, with the way to it. */
function* textsIn(value: unknown, path: string): Generator<[path: string, text: string]> {
  if (typeof value === 'string') yield [path, value]
  else if (Array.isArray(value)) for (const [index, one] of value.entries()) yield* textsIn(one, `${path}.${index}`)
  else if (value && typeof value === 'object') for (const [key, one] of Object.entries(value)) yield* textsIn(one, `${path}.${key}`)
}

const noSecret = (text: string, field: string): void => {
  if (secretsInWords(text).length > 0) throw new ApiError('validation_failed', 'A password or a key stands in this judge. Every project would get it.', { details: { reason: 'secret', field } })
}

/** The file of the program of a judge in a project. */
export const scriptOf = ({ language, script }: NonNullable<PackageJudge['code']>): string => filePath(language, script)

/**
 * The judge that a person wrote, as a version of the library. Refuses what the format does not take, and what must not go into every project. `code`: the program of a judge that is one. Its
 * file has the name of the judge there, whatever a project calls it.
 */
export function newVersionOf(name: string, version: number, sent: Fields, code: StudioJudgeCode | null = null): { judge: PackageJudge; file: string; title: string; about: string; looksAt: string[] } & { counts: StudioJudgeCounts } {
  const { id: _, version: __, for: ___, of: ____, ...said } = sent
  if (said.ready !== undefined) throw wrong('file.ready', 'A judge that comes with the program is in the library already. Write a question of your own, or what a program looks at.')
  if (said.code !== undefined && code === null) throw wrong('file.code', 'A judge that is a program comes into the library out of a project: "Propose it" there. So somebody else reads its program first.')
  if (code) said.code = { ...(said.code as Fields), language: code.language, script: name }
  const { data: judge, error } = JudgeSchema.safeParse({ id: name, version, ...said })
  if (error) {
    const details = error.issues.slice(0, 20).map(({ path, message }) => ({ path: ['file', ...path].join('.'), message }))
    throw new ApiError('validation_failed', details[0]!.message, { details })
  }
  // the format takes any text here, and only the check of a whole package reads it
  const problem = judge.check?.kind === 'pattern' ? patternProblem(judge.check.pattern) : null
  if (problem) throw wrong('file.check.pattern', `This pattern cannot be read. ${problem}`)
  for (const [path, text] of textsIn(judge, 'file')) noSecret(text, path)
  if (code) {
    if (code.text.length > STUDIO_JUDGE_PROGRAM_LIMITS.code) throw wrong('code', `The program is too long: it can have at most ${STUDIO_JUDGE_PROGRAM_LIMITS.code.toLocaleString('en')} characters.`)
    noSecret(code.text, 'code')
  }
  const read = judgeOf(judge)!
  const scale = severityScale(read)
  const [useless] = judge.severity ? uselessIn(judge.severity, scale) : []
  if (useless) throw wrong(`file.severity.${useless}`, `This judge never gives a result that would be "${useless}" here: a finding is ${scale.goodFrom - 1 === scale.least ? scale.least : `from ${scale.least} to ${scale.goodFrom - 1}`}.`)
  return { judge, file: writeJudge(name, judge), title: judge.title, about: judge.description ?? '', looksAt: looksAt(read), counts: countsOf(read) }
}

/** What both files ask, without what belongs to the project and without how bad a finding is. Of a program, what the file is called and what is set for it belong to the project too. */
export function asksTheSame(a: PackageJudge, b: PackageJudge): boolean {
  const plain = (judge: PackageJudge) => Object.fromEntries(Object.entries(judge).flatMap(([key, value]) => {
    if (key === 'severity' || (OF_PROJECT as readonly string[]).includes(key)) return []
    if (key !== 'code') return [[key, value]]
    const { script: _, values: __, ...code } = judge.code!
    return [[key, code]]
  }))
  return Bun.deepEquals(plain(a), plain(b), true)
}
