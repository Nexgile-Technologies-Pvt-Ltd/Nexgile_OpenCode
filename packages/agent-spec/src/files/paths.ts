/** Which paths a package can have. The reader, the writer and the unpacker of a release (PKG-5) ask here. */
import { idProblemOf, insideProblem, PACKAGE_PARTS, partOfPath } from '../schema/index.ts'

const possible = () => Object.values(PACKAGE_PARTS).map(({ before, after, format }) => (after === undefined ? before : format === 'file' ? `${before}<id>/<file>` : `${before}<id>${after}`))

/** The folders that hold files, for a message: `agents/`, `ontology/objects/` and so on. */
function nearestFolder(path: string): string | undefined {
  return Object.values(PACKAGE_PARTS).map(({ before, after }) => (after === undefined ? undefined : before)).find((before) => before !== undefined && path.toLowerCase().startsWith(before))
}

/** What is wrong with a path, or null. It is a relative path with `/`, as it stands in a release on every system. */
export function pathProblem(path: string): string | null {
  if (path === '') return 'A file without a name cannot be read.'
  const problem = insideProblem(path, 'the package')
  if (problem !== null) return problem
  const place = partOfPath(path)
  // the folder of a skill can hold files of many programs, and some of them have no place in a package
  if (place?.part === 'skillFiles') return idProblemOf(place.part, place.id!)
  if (place !== null) return null
  const folder = nearestFolder(path)
  const known = Object.values(PACKAGE_PARTS).find(({ before }) => before === folder)
  if (known) return `Files in ${folder} are called "${known.before}<id>${known.after}".`
  return `A package has no file here. Possible are: ${possible().join(', ')}.`
}

/** The paths that are the same on a system that does not know small from capital letters, such as Windows and macOS. */
export function samePaths(paths: Iterable<string>): { path: string; other: string }[] {
  const seen = new Map<string, string>()
  const same: { path: string; other: string }[] = []
  for (const path of paths) {
    const plain = path.normalize('NFC').toLowerCase()
    const other = seen.get(plain)
    if (other === undefined) seen.set(plain, path)
    else same.push({ path, other })
  }
  return same
}

