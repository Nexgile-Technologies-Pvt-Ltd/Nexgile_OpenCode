/**
 * What makes one file impossible to read: its name, its bytes, or a text that is no YAML of a package. What the file says is not looked at,
 * so a half-written workflow has no problem here. A project of Studio keeps such drafts (STU-2), and refuses a file with a problem of this
 * list. `readPackage` gives these problems too, with all others.
 */
import { PACKAGE_PARTS, idProblem, partOfPath, type Problem } from '../schema/index.ts'
import { pathProblem } from './paths.ts'
import { contentOf, type FileProblem } from './read.ts'
import { decode, placesOf } from './text.ts'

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
