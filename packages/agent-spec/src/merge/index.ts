/**
 * Joining what two people changed in one package (STU-2): `base` is the version both started from, `theirs` the newest one, and `mine`
 * what the second person sends.
 *
 * Changes of different files are joined, and so are changes of different entries and fields of one file, with every comment. Where both
 * changed the same, nothing is joined: the answer names each place with its values, and a person decides. The joined package can still
 * say something that makes no sense together, for example a step that uses a rule the other person deleted. That is what the check of a
 * package is for.
 */
import { isNoText } from '../files/bytes.ts'
import { isNotePath } from '../schema/package.ts'
import { joinSequences, type SequenceConflict, type Side } from './sequence.ts'
import { lines, paragraphs, statementName, statements } from './text-files.ts'
import { joinYaml, type JoinedText, type Json, type Place, type Together } from './yaml-file.ts'

export type { Json, Place }
export { joinOrAsk, type HalfJoined, type Undecided } from './decide.ts'
export { replacedParts } from './sequence.ts'

/** The files of a package: path to text. */
export type TextFiles = ReadonlyMap<string, string>

export interface Conflict extends Place {
  file: string
}

export type JoinedPackage =
  | {
      kind: 'joined'
      files: Map<string, string>
      /** The files that both changed, and that now hold both changes. */
      both: string[]
    }
  | { kind: 'conflict'; conflicts: Conflict[] }

/** With `prefer` there is no conflict: where both changed the same, this side counts. */
export function joinPackages(base: TextFiles, theirs: TextFiles, mine: TextFiles, prefer?: Side): JoinedPackage {
  const files = new Map<string, string>()
  const both: string[] = []
  const conflicts: Conflict[] = []
  for (const file of [...new Set([...base.keys(), ...theirs.keys(), ...mine.keys()])].sort()) {
    const [b, t, m] = [base.get(file), theirs.get(file), mine.get(file)]
    const preferred = prefer === 'mine' ? m : t
    let text: string | undefined
    if (m === b || m === t) text = t
    else if (t === b) text = m
    else if (prefer && (b === undefined || t === undefined || m === undefined)) text = preferred
    else if (t === undefined || m === undefined) conflicts.push({ file, path: [], what: t === undefined ? 'deleted_by_them' : 'deleted_by_me' })
    else if (b === undefined) conflicts.push({ file, path: [], what: 'file' })
    else {
      const joined = joinTexts(file, b, t, m, prefer)
      if ('text' in joined) {
        text = joined.text
        both.push(file)
      } else if (prefer) text = preferred
      else conflicts.push(...joined.places.map(place => ({ file, ...place })))
    }
    if (text !== undefined) files.set(file, text)
  }
  return conflicts.length > 0 ? { kind: 'conflict', conflicts } : { kind: 'joined', files, both }
}

/** Two people who answer the same question at the same moment said two things, and neither has to choose. */
const OF_NOTES: Together = { answers: 'grows', closed: 'once' }

/** Two changes of one file, by its kind. A file of a kind that this package does not know is one piece. With `prefer`, only a file that cannot be read has places. */
export function joinTexts(file: string, base: string, theirs: string, mine: string, prefer?: Side): JoinedText {
  // the bytes of a picture or a Word file have no lines that can be put together
  if ([base, theirs, mine].some(isNoText)) return { places: [{ path: [], what: 'file' }] }
  if (/\.ya?ml$/i.test(file)) return joinYaml(base, theirs, mine, prefer, isNotePath(file) ? OF_NOTES : undefined)
  if (/\.cedar$/i.test(file)) return joinPieces(statements, statementName, base, theirs, mine, prefer)
  if (/\.md$/i.test(file)) return joinMarkdown(base, theirs, mine, prefer)
  // Line by line, as every tool for code does it. A second person reads the script before a release
  if (/\.(?:py|js)$/i.test(file)) return joinPieces(lines, line => line.trim().slice(0, 120), base, theirs, mine, prefer, true)
  return { places: [{ path: [], what: 'file' }] }
}

function joinPieces(cut: (text: string) => string[], name: (piece: string) => string, base: string, theirs: string, mine: string, prefer?: Side, isCode = false): JoinedText {
  // A new last piece must not be glued to a last line without its end.
  const closed = [base, theirs, mine].map(text => (text === '' || text.endsWith('\n') ? text : `${text}\n`)) as [string, string, string]
  const joined = joinSequences(cut(closed[0]), cut(closed[1]), cut(closed[2]), prefer, isCode)
  if ('pieces' in joined) return { text: joined.pieces.join('') }
  return { places: joined.conflicts.map(conflict => pieceConflict(conflict, name)) }
}

function pieceConflict({ base, theirs, mine }: SequenceConflict, name: (piece: string) => string): Place {
  const first = base[0] ?? theirs[0] ?? mine[0] ?? ''
  const what = theirs.length === 0 ? 'deleted_by_them' : mine.length === 0 ? 'deleted_by_me' : 'value'
  return { path: [name(first)], what, base: base.join(''), ...(theirs.length > 0 && { theirs: theirs.join('') }), ...(mine.length > 0 && { mine: mine.join('') }) }
}

const FRONT_MATTER = /^(---\r?\n)([\s\S]*?\r?\n)(---[ \t]*(?:\r?\n|$))/

/** Know-how (`SKILL.md`): the fields of its head as in a YAML file, the text by paragraph. */
function joinMarkdown(base: string, theirs: string, mine: string, prefer?: Side): JoinedText {
  const parts = [base, theirs, mine].map(text => FRONT_MATTER.exec(text)) as [RegExpExecArray | null, RegExpExecArray | null, RegExpExecArray | null]
  const heading = (piece: string) => piece.trim().split('\n', 1)[0]!.slice(0, 120)
  if (parts.every(part => part === null)) return joinPieces(paragraphs, heading, base, theirs, mine, prefer)
  const [b, t, m] = parts
  if (!b || !t || !m) return { places: [{ path: [], what: 'file' }] }
  const head: JoinedText = m[2] === b[2] ? { text: t[2]! } : t[2] === b[2] || t[2] === m[2] ? { text: m[2]! } : joinYaml(b[2]!, t[2]!, m[2]!, prefer)
  const body = joinPieces(paragraphs, heading, base.slice(b[0].length), theirs.slice(t[0].length), mine.slice(m[0].length), prefer)
  if ('text' in head && 'text' in body) return { text: t[1]! + head.text + t[3]! + body.text }
  return { places: [...('places' in head ? head.places : []), ...('places' in body ? body.places : [])] }
}
