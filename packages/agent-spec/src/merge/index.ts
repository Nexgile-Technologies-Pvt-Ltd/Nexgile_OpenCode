/**
 * Joining what two people changed in one package (STU-2): `base` is the version both started from, `theirs` the newest one, and `mine`
 * what the second person sends.
 *
 * Changes of different files are joined, and so are changes of different entries and fields of one file, with every comment. Where both
 * changed the same, nothing is joined: the answer names each place with its values, and a person decides. The joined package can still
 * say something that makes no sense together, for example a step that uses a rule the other person deleted. That is what the check of a
 * package is for.
 */
import { startOf } from '../cut/index.ts'
import { isNoText } from '../files/bytes.ts'
import { isNotePath } from '../schema/package.ts'
import { joinSequences, type SequenceConflict, type Side, type Words } from './sequence.ts'
import { sideAt, sidesOf, type Decision, type Prefer } from './sides.ts'
import { lines, paragraphs, statementName, statements } from './text-files.ts'
import { joinYaml, type JoinedText, type Json, type Place, type Together } from './yaml-file.ts'

export type { Decision, Json, Place, Side, Words }
export { joinOrAsk, type HalfJoined, type Undecided } from './decide.ts'
export { replacedParts } from './sequence.ts'
export { readForSingles, singleAt, singlesOf, withSingle, type Single, type SinglePlace } from './single.ts'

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
  | {
      kind: 'conflict'
      /** The places that a person has to decide. With decisions, those that nobody has decided yet. */
      conflicts: Conflict[]
    }

/** With a side as `prefer` there is no conflict: where both changed the same, this side counts, or what was there before (`base`). With decisions, each counts for its place alone. */
export function joinPackages(base: TextFiles, theirs: TextFiles, mine: TextFiles, prefer?: Words | readonly Decision[]): JoinedPackage {
  const files = new Map<string, string>()
  const both: string[] = []
  const conflicts: Conflict[] = []
  for (const file of [...new Set([...base.keys(), ...theirs.keys(), ...mine.keys()])].sort()) {
    const [b, t, m] = [base.get(file), theirs.get(file), mine.get(file)]
    const sides: Prefer | undefined = typeof prefer === 'object' ? sidesOf(prefer, file) : prefer
    let text: string | undefined
    if (m === b || m === t) text = t
    else if (t === b) text = m
    else if (b === undefined || t === undefined || m === undefined) {
      const place: Place = { path: [], what: t === undefined ? 'deleted_by_them' : m === undefined ? 'deleted_by_me' : 'file' }
      const side = sideAt(sides, place)
      if (side) text = { base: b, theirs: t, mine: m }[side]
      else conflicts.push({ file, ...place })
    } else {
      const joined = joinTexts(file, b, t, m, sides)
      if ('text' in joined) {
        text = joined.text
        both.push(file)
      } else if (typeof sides === 'string') text = { base: b, theirs: t, mine: m }[sides]
      else conflicts.push(...joined.places.map(place => ({ file, ...place })))
    }
    if (text !== undefined) files.set(file, text)
  }
  return conflicts.length > 0 ? { kind: 'conflict', conflicts } : { kind: 'joined', files, both }
}

/** Two people who answer the same question at the same moment said two things, and neither has to choose. */
const OF_NOTES: Together = { answers: 'grows', closed: 'once' }
/**
 * Both took a later text of the company map into their copy (CMP-5), and each says since when its own one counts. The words of the two are joined like all others, and what comes of it is a copy
 * of the newer one: between two times of day nobody can choose.
 */
const OF_ENTRIES: Together = { company_map: 'later' }

/** Two changes of one file, by its kind. A file of a kind that this package does not know is one piece. With `prefer`, only a file that cannot be read has places. */
export function joinTexts(file: string, base: string, theirs: string, mine: string, prefer?: Prefer): JoinedText {
  // the bytes of a picture or a Word file have no lines that can be put together
  if ([base, theirs, mine].some(isNoText)) return wholeFile(base, theirs, mine, prefer)
  if (/\.ya?ml$/i.test(file)) return joinYaml(base, theirs, mine, prefer, isNotePath(file) ? OF_NOTES : file.startsWith('ontology/') ? OF_ENTRIES : undefined)
  if (/\.cedar$/i.test(file)) return joinPieces(statements, statementName, base, theirs, mine, prefer)
  if (/\.md$/i.test(file)) return joinMarkdown(base, theirs, mine, prefer)
  // Line by line, as every tool for code does it. A second person reads the script before a release
  if (/\.(?:py|js)$/i.test(file)) return joinPieces(lines, line => startOf(line.trim(), 120), base, theirs, mine, prefer, true)
  return wholeFile(base, theirs, mine, prefer)
}

/** The pieces of a text that `joinTexts` puts together: statements, lines, or paragraphs with the head of the file. A file of another kind is one piece. */
export function piecesOf(file: string, text: string): string[] {
  if (isNoText(text)) return [text]
  if (/\.cedar$/i.test(file)) return statements(text)
  if (/\.(?:py|js)$/i.test(file)) return lines(text)
  if (!/\.md$/i.test(file)) return [text]
  const head = FRONT_MATTER.exec(text)?.[0] ?? ''
  return [...(head === '' ? [] : [head]), ...paragraphs(text.slice(head.length))]
}

const WHOLE: Place = { path: [], what: 'file' }
/** A side for every place leaves a whole file to the caller, which knows of the files that one side deleted. */
function wholeFile(base: string, theirs: string, mine: string, prefer: Prefer | undefined): JoinedText {
  const side = typeof prefer === 'function' ? prefer(WHOLE) : undefined
  return side === undefined ? { places: [WHOLE] } : { text: { base, theirs, mine }[side] }
}

function joinPieces(cut: (text: string) => string[], name: (piece: string) => string, base: string, theirs: string, mine: string, prefer?: Prefer, isCode = false): JoinedText {
  // A new last piece must not be glued to a last line without its end.
  const closed = [base, theirs, mine].map(text => (text === '' || text.endsWith('\n') ? text : `${text}\n`)) as [string, string, string]
  const open: Place[] = []
  const known = new Map<string, number>()
  const sideOf = (conflict: SequenceConflict): Words | undefined => {
    const place = pieceConflict(conflict, name)
    // two pieces can begin with the same words, and each is decided alone
    const key = `${place.what} ${place.path[0]}`
    const nth = known.get(key) ?? 0
    known.set(key, nth + 1)
    if (nth > 0) place.nth = nth
    const side = sideAt(prefer, place)
    if (side === undefined) open.push(place)
    return side
  }
  const joined = joinSequences(cut(closed[0]), cut(closed[1]), cut(closed[2]), sideOf, isCode)
  return 'pieces' in joined ? { text: joined.pieces.join('') } : { places: open }
}

function pieceConflict({ base, theirs, mine }: SequenceConflict, name: (piece: string) => string): Place {
  const first = base[0] ?? theirs[0] ?? mine[0] ?? ''
  const what = theirs.length === 0 ? 'deleted_by_them' : mine.length === 0 ? 'deleted_by_me' : 'value'
  return { path: [name(first)], what, base: base.join(''), ...(theirs.length > 0 && { theirs: theirs.join('') }), ...(mine.length > 0 && { mine: mine.join('') }) }
}

const FRONT_MATTER = /^(---\r?\n)([\s\S]*?\r?\n)(---[ \t]*(?:\r?\n|$))/

/** Know-how (`SKILL.md`): the fields of its head as in a YAML file, the text by paragraph. */
function joinMarkdown(base: string, theirs: string, mine: string, prefer?: Prefer): JoinedText {
  const parts = [base, theirs, mine].map(text => FRONT_MATTER.exec(text)) as [RegExpExecArray | null, RegExpExecArray | null, RegExpExecArray | null]
  const heading = (piece: string) => piece.trim().split('\n', 1)[0]!.slice(0, 120)
  if (parts.every(part => part === null)) return joinPieces(paragraphs, heading, base, theirs, mine, prefer)
  const [b, t, m] = parts
  if (!b || !t || !m) return wholeFile(base, theirs, mine, prefer)
  const head: JoinedText = m[2] === b[2] ? { text: t[2]! } : t[2] === b[2] || t[2] === m[2] ? { text: m[2]! } : joinYaml(b[2]!, t[2]!, m[2]!, prefer)
  const body = joinPieces(paragraphs, heading, base.slice(b[0].length), theirs.slice(t[0].length), mine.slice(m[0].length), prefer)
  if ('text' in head && 'text' in body) return { text: t[1]! + head.text + t[3]! + body.text }
  return { places: [...('places' in head ? head.places : []), ...('places' in body ? body.places : [])] }
}
