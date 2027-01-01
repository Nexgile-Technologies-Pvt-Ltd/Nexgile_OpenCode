/**
 * A YAML file beside a package, read and written with the care of one in a package: the same things are not possible in it (names for a part, two fields of one name, a number that is no text any more), and
 * a file that is changed keeps its comments, its line ends and its byte order mark.
 */
import type { Problem } from '../schema/index.ts'
import { editYaml } from './edit.ts'
import { freshBlock } from './fresh.ts'
import type { Schema } from './order.ts'
import { decode, encode, placesOf } from './text.ts'
import { offsetOf, quotesHint, readYaml } from './yaml.ts'

export interface YamlProblem extends Problem {
  line: number
  column: number
}
export interface ReadYamlFile {
  /** Undefined: nobody can read it, and `problems` says why. */
  value: unknown
  problems: YamlProblem[]
  /** Where a problem of the value stands, with a hint when a word without quotes was read as something else. */
  place(problem: Problem): YamlProblem
}

export function readYamlFile(bytes: Uint8Array): ReadYamlFile {
  const decoded = decode(bytes)
  if (!decoded.ok) return { value: undefined, problems: [{ path: [], code: decoded.code, message: decoded.message, line: 1, column: 1 }], place: (problem) => ({ ...problem, line: 1, column: 1 }) }
  const { text } = decoded.file
  const yaml = readYaml(text)
  const at = placesOf(text)
  return {
    value: yaml.unreadable ? undefined : yaml.value,
    problems: yaml.problems.map(({ offset, ...problem }) => ({ ...problem, ...at(offset) })),
    place: (problem) => ({ ...problem, message: problem.message + (problem.code === 'wrong_type' ? quotesHint(yaml.document, problem.path) : ''), ...at(offsetOf(yaml.document, problem)) }),
  }
}

/** The bytes of a file that says `value`, its fields in the order of `schema`. With `before`, the file as it was, only what is different changes. */
export function yamlFileOf(value: unknown, schema: Schema | undefined, before?: Uint8Array): Uint8Array {
  const decoded = before === undefined ? undefined : decode(before)
  const file = decoded?.ok ? decoded.file : undefined
  return encode(file === undefined ? `${freshBlock(value, schema, 0)}\n` : editYaml(file.text, value, schema), file)
}
