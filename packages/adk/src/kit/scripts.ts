/** Scripts in code: a few lines of Python or JavaScript that a step runs in a sealed box (docs/agents/scripts.md). */
import type { ScriptLanguage } from '@nexgile/agent-spec/schema'
import type { Described, FieldSpec, Shape } from './data.ts'
import { DescriptionError, inWords, makeEntry, needs, only, type Entry } from './entry.ts'

export interface ScriptSpec<I extends Shape, O extends FieldSpec> {
  language: ScriptLanguage
  /** The program, with a function `run` that gets the input and gives the result. From a file of its own: `readFileSync(new URL('./days-late.py', import.meta.url), 'utf8')`. */
  text: string
  /** What the function gets. */
  input: Described<I>
  /** What it gives. Fields that are not named here are left out. */
  output: O
  /** Where the box ends it: 10 seconds and 256 MB when nothing is written. */
  limits?: { seconds?: number; memoryMb?: number }
}
export interface ScriptEntry<I extends Shape = Shape, O extends FieldSpec = FieldSpec> extends Entry<ScriptLanguage> {
  readonly part: ScriptLanguage
  readonly input: I
  readonly output: O
  readonly limits: { seconds?: number; memoryMb?: number } | undefined
}

/**
 * A few lines of Python or JavaScript, which a step runs in a sealed box: without a network and without a secret. What needs more is a
 * function of a worker.
 *
 * @example
 * export const daysLate = script('days-late', {
 *   language: 'python',
 *   text: `from datetime import date
 *
 * def run(input):
 *     late = date.fromisoformat(input["came"]) - date.fromisoformat(input["due"])
 *     return {"days": max(late.days, 0)}
 * `,
 *   input: { due: 'date', came: 'date' }, output: { days: 'integer' }, limits: { seconds: 2, memoryMb: 128 },
 * })
 */
export function script<const I extends Shape, const O extends FieldSpec>(id: string, spec: ScriptSpec<I, O>): ScriptEntry<I, O> {
  // the language says in which file it stands, so it has to be right before the package is written
  if (spec?.language !== 'python' && spec?.language !== 'javascript') throw new DescriptionError(`The script "${id}" says its language: 'python' or 'javascript'. This is ${inWords(spec?.language)}.`)
  return makeEntry(spec.language, id, { input: spec.input as I, output: spec.output, limits: spec.limits }, () => {
    needs(spec, 'text', 'input', 'output')
    only(spec, 'A script', ['language', 'text', 'input', 'output', 'limits'])
    if (spec.limits !== undefined) only(spec.limits, '"limits" of a script', ['seconds', 'memoryMb'])
    if (typeof spec.text !== 'string') throw new DescriptionError(`"text" is the program, as a text. This is ${inWords(spec.text)}.`)
    return spec.text
  })
}
