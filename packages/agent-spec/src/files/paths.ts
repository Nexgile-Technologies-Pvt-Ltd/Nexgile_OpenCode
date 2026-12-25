/** Which paths a package can have. The reader, the writer and the unpacker of a release (PKG-5) ask here. */
import { PACKAGE_PARTS, partOfPath } from '../schema/index.ts'

const possible = () => Object.values(PACKAGE_PARTS).map(({ before, after }) => (after === undefined ? before : `${before}<id>${after}`))

/** The folders that hold files, for a message: `agents/`, `ontology/objects/` and so on. */
function nearestFolder(path: string): string | undefined {
  return Object.values(PACKAGE_PARTS).map(({ before, after }) => (after === undefined ? undefined : before)).find((before) => before !== undefined && path.toLowerCase().startsWith(before))
}

/** Characters that cannot stand in a file name on every system, and those that nobody sees. */
const BAD_CHARACTERS = /[\u0000-\u001f\u007f<>:"|?*\u200b-\u200f\u2028-\u202e\u2066-\u2069\ufeff]/

/** What is wrong with a path, or null. It is a relative path with `/`, as it stands in a release on every system. */
export function pathProblem(path: string): string | null {
  if (path === '') return 'A file without a name cannot be read.'
  if (path.includes('\\')) return 'A path has "/" between its folders and never "\\".'
  if (/^[A-Za-z]:/.test(path)) return 'A path begins in the folder of the package and never with a drive.'
  if (path.startsWith('/')) return 'A path begins in the folder of the package and never with "/".'
  const names = path.split('/')
  if (names.includes('..')) return 'A path never leaves the folder of the package: ".." is not possible.'
  if (names.includes('.') || names.includes('')) return 'A path has the names of its folders, with one "/" between them.'
  if (BAD_CHARACTERS.test(path)) return 'This path has a character that cannot stand in the name of a file on every system.'
  if (partOfPath(path) !== null) return null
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

