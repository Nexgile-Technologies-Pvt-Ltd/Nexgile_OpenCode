/**
 * What makes one file impossible to read: its name, its bytes, or a text that is no YAML of a package. What the file says is not looked at,
 * so a half-written workflow has no problem here. A project of Studio keeps such drafts (STU-2), and refuses a file with a problem of this
 * list. `readPackage` gives these problems too, with all others.
 */
import { PACKAGE_PARTS, idProblem, partOfPath, type Problem } from '../schema/index.ts'
import { pathProblem } from './paths.ts'
import { contentOf, type FileProblem } from './read.ts'
import { decode, encode, placesOf } from './text.ts'
import { textFor } from './write.ts'

export function unreadableBecause(path: string, bytes: Uint8Array): FileProblem[] {
  const problem = (code: Problem['code'], message: string, more: Partial<FileProblem> = {}): FileProblem => ({ file: path, path: [], code, message, ...more })
  const name = pathProblem(path)
  if (name !== null) return [problem('wrong_value', name)]
  const { part, id } = partOfPath(path)!
  const wrongId = id === undefined ? null : idProblem(id)
  if (wrongId !== null) return [problem('wrong_value', wrongId)]
  const decoded = decode(bytes)
  if (!decoded.ok) return [problem(decoded.code, decoded.message)]
  const content = contentOf(PACKAGE_PARTS[part].format, decoded.file.text)
  if ('message' in content) return [problem('wrong_value', content.message, { line: 1, column: 1 })]
  if (!content.yaml?.unreadable) return []
  const at = placesOf(decoded.file.text)
  return content.yaml.problems.map(({ offset, ...rest }) => ({ ...rest, file: path, ...at(content.yamlStart + offset) }))
}

/** What a file says, also when it lacks fields: a draft is not finished. Undefined when it cannot be read; `unreadableBecause` says why. */
export function valueOfFile(path: string, bytes: Uint8Array): unknown {
  if (unreadableBecause(path, bytes).length > 0) return undefined
  const decoded = decode(bytes)
  const content = decoded.ok ? contentOf(PACKAGE_PARTS[partOfPath(path)!.part].format, decoded.file.text) : undefined
  return content && 'value' in content ? content.value : undefined
}

/**
 * The bytes of a file that says `value`, also when it lacks fields. `writePackage` writes only what is complete, and is the one to take
 * for a package that shall run. With `before`, the file as it was, only what is different changes, and comments stay.
 */
export function bytesOfDraft(path: string, value: unknown, before?: Uint8Array): Uint8Array {
  const { part } = partOfPath(path)!
  const decoded = before === undefined ? undefined : decode(before)
  const file = decoded?.ok ? decoded.file : undefined
  return encode(textFor(part, value, file?.text), file)
}
