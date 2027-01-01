/**
 * What an agent says of files and lines is held against the code of the commit that it read (SCN-2). A model names a line that is two lines off, or one that
 * is not there: the first is put right, the second is left out, and a claim whose end nobody finds in the code is dropped. So a person who follows the steps
 * of a finding sees at each line what is written there. Pure.
 */
import type { SearchStep, Suspicion } from '@nexgile/spec-model/agent-jobs-search'
import { withoutSecrets } from '../findings/clean.ts'

/** The lines of a file at the commit; null: it is not there, or no text. */
export type CodeLines = (path: string) => readonly string[] | null

/** Without spaces: a model copies a line and sets it in its own way. */
const bare = (code: string): string => code.replace(/\s+/g, '')
/** Shorter code than this stands on many lines. */
const SAYS_LITTLE = 4
const NEAR = 40
const CODE_CHARS = 300

/** The path as the repository has it: without the folder of the job that the agent worked in. */
export const pathInRepository = (path: string): string => path.replace(/^.*?\.agent-jobs\/[^/]+\//, '').replace(/^(?:\.?\/)+/, '')

function isSameLine(line: string, said: string): boolean {
  const text = bare(line)
  if (text === '') return false
  // a key was written as `***`: what stands around it has to fit
  let from = 0
  for (const part of said.split('***')) {
    const at = text.indexOf(part, from)
    if (at === -1) return said.length > SAYS_LITTLE && text.length > SAYS_LITTLE && said.includes(text) && text.length * 2 > said.length
    from = at + part.length
  }
  return true
}

/** The line at which this step is, counted from 1; null when the file has no such code. */
export function lineOf(lines: readonly string[], step: Pick<SearchStep, 'line' | 'code'>): number | null {
  const said = bare(step.code)
  const isThere = (n: number): boolean => n >= 1 && n <= lines.length
  if (said.replaceAll('***', '').length < SAYS_LITTLE) return isThere(step.line) && bare(lines[step.line - 1]!) !== '' ? step.line : null
  if (isThere(step.line) && isSameLine(lines[step.line - 1]!, said)) return step.line
  for (let away = 1; away <= NEAR; away++) {
    for (const n of [step.line - away, step.line + away]) if (isThere(n) && isSameLine(lines[n - 1]!, said)) return n
  }
  const anywhere: number[] = []
  for (let n = 1; n <= lines.length && anywhere.length < 2; n++) if (isSameLine(lines[n - 1]!, said)) anywhere.push(n)
  return anywhere.length === 1 ? anywhere[0]! : null
}

/** The steps as the code has them; null when the last one, which is the place of the finding, is not there. */
export function settleSteps(steps: readonly SearchStep[], code: CodeLines): SearchStep[] | null {
  const settled = steps.map((step) => {
    const file = pathInRepository(step.file)
    const lines = code(file)
    const line = lines && lineOf(lines, step)
    return lines && line ? { file, line, code: withoutSecrets(lines[line - 1]!.trim().slice(0, CODE_CHARS)), what: withoutSecrets(step.what) } : null
  })
  if (settled.length === 0 || settled.at(-1) === null) return null
  return settled.filter((step, i): step is SearchStep => step !== null && !settled.slice(i + 1).some((later) => later !== null && later.file === step.file && later.line === step.line))
}

/** The claim with steps that a person can follow and nothing secret in it; null when it cannot be shown in the code. */
export function settleSuspicion<T extends Suspicion>(suspicion: T, code: CodeLines): T | null {
  const steps = settleSteps(suspicion.steps, code)
  return steps && { ...suspicion, steps, title: withoutSecrets(suspicion.title), why: withoutSecrets(suspicion.why), proposal: withoutSecrets(suspicion.proposal) }
}

/** Every file that the steps name. */
export const filesNamed = (claims: ReadonlyArray<Pick<Suspicion, 'steps'>>): string[] => [...new Set(claims.flatMap((claim) => claim.steps.map((step) => pathInRepository(step.file))))].filter((path) => path !== '')

/** Lines around a place with their numbers, for whoever tries to disprove it. */
export function linesAround(lines: readonly string[] | null, line: number, around = 8): string {
  if (!lines) return ''
  const first = Math.max(1, line - around)
  const text = lines.slice(first - 1, line + around).map((one) => one.slice(0, CODE_CHARS))
  return withoutSecrets(text.join('\n')).split('\n').map((one, i) => `${first + i} ${one}`).join('\n')
}
