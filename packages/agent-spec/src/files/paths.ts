/** Which paths a package can have. The reader, the writer and the unpacker of a release (PKG-5) ask here. */
import { idProblemOf, insideProblem, PACKAGE_PARTS, PART_NAMES, partOfPath, type PartName, TEMPLATE_KINDS } from '../schema/index.ts'

/** How the files of a part are called: `agents/<id>.yaml`. */
function calledIn(part: PartName): string[] {
  const { before, after } = PACKAGE_PARTS[part]
  if (after === undefined) return [before]
  return part === 'templates' ? TEMPLATE_KINDS.map((kind) => `${before}<id>.${kind}`) : [`${before}<id>${part === 'skillFiles' ? '/<file>' : after}`]
}

/** The folders that hold files, for a message: `agents/`, `ontology/objects/` and so on. */
function nearestFolder(path: string): string | undefined {
  return Object.values(PACKAGE_PARTS).map(({ before, after }) => (after === undefined ? undefined : before)).find((before) => before !== undefined && path.toLowerCase().startsWith(before))
}

/** The folders of the business map. */
const KINDS_OF_MAP = PART_NAMES.map((part) => PACKAGE_PARTS[part].before).filter((before) => before.startsWith('ontology/')).map((before) => `"${before}"`)

/** What is wrong with a path, or null. It is a relative path with `/`, as it stands in a release on every system. */
export function pathProblem(path: string): string | null {
  if (path === '') return 'A file without a name cannot be read.'
  const problem = insideProblem(path, 'the package')
  if (problem !== null) return problem
  const place = partOfPath(path)
  // these folders can hold files of many programs, and some of them have no place in a package
  if (place && PACKAGE_PARTS[place.part].format === 'file') return idProblemOf(place.part, place.id!)
  if (place !== null) return null
  const folder = nearestFolder(path)
  const known = PART_NAMES.find((part) => PACKAGE_PARTS[part].before === folder)
  if (known) return `Files in ${folder} are called ${calledIn(known).map((name) => `"${name}"`).join(' or ')}.`
  // the business map gets new kinds now and then, and somebody installs such a package where the program is older
  const newKind = /^ontology\/[a-z][a-z-]*\/(?=[^/]+\.yaml$)/.exec(path)?.[0]
  if (newKind) return `This version of the program does not know the folder "${newKind}". It knows ${KINDS_OF_MAP.join(', ')}. If a newer version made this package, install that version here too.`
  return `A package has no file here. Possible are: ${PART_NAMES.flatMap(calledIn).join(', ')}.`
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

