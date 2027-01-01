/**
 * Takes texts of the company map into the files of a project (CMP-5). Pure, and for all entries of one step together: the service runs it in a process of its own, and Studio shows before what
 * would come out. What the project changed in its copy stays where the map has changed something else. Where both changed the same place nothing is joined, and a person says what holds there.
 */
import { bytesOfWords, wordsOf } from '../files/bytes.ts'
import { bytesOfDraft, valueOfFile } from '../files/one-file.ts'
import { joinTexts, type Conflict, type Decision } from '../merge/index.ts'
import { sidesOf } from '../merge/sides.ts'
import { copyForProject, isSameEntry, isSameHere, namesBetween, SHARED_PARTS, sourcesIn, withApproval, type SharedEntry, type SharedKind, type SourceNames } from './entries.ts'

export const pathOfShared = ({ kind, id }: { kind: SharedKind; id: string }): string => `ontology/${SHARED_PARTS[kind]}/${id}.yaml`
const KIND_OF = new Map(Object.entries(SHARED_PARTS).map(([kind, part]) => [part as string, kind as SharedKind]))
/** The entry that a file of a package is, or null: it is no entry that the company map can have as well. */
export function keyOfShared(path: string): { kind: SharedKind; id: string } | null {
  const [, part, id] = /^ontology\/([a-z]+)\/([^/]+)\.yaml$/.exec(path) ?? []
  const kind = part === undefined ? undefined : KIND_OF.get(part)
  return kind === undefined ? null : { kind, id: id! }
}

export interface EntryToTake {
  kind: SharedKind
  id: string
  /** What the map says now, and since when it counts. */
  newest: SharedEntry
  at: string
  /** The file of the project. Null: it has none. */
  here: string | null
  /** The text that its `company_map` names. Null: the map never had one from then. */
  old: SharedEntry | null
}
export interface EntriesToTake {
  entries: readonly EntryToTake[]
  /** What the project calls the sources, where a person or another copy has said it. */
  names: SourceNames
  /** What a person said about places that both changed: `theirs` stays as the project has it, `mine` is what the map says. A place without a path is the whole file. */
  decisions?: readonly Decision[]
  /** A role that sees every row of a table that is new in the project, where the map says nothing about rows: who sees which ones is for each project to say. */
  rowsFor?: string
}

/**
 * What becomes of the file. `new`: it was not there. `same`: nothing is different but the moment of the map. `newer`: the project had changed nothing. `joined`: both changes are in it.
 * `conflict`: a person has to decide. `replaced`, `kept`: a file of the project's own, or one that they decided about as a whole.
 */
export type Becomes = 'new' | 'same' | 'newer' | 'joined' | 'conflict' | 'replaced' | 'kept'
export interface TakenEntry {
  kind: SharedKind
  id: string
  becomes: Becomes
  /** The file as it will be. Of a conflict it is what the project has. Null: nothing is written. */
  content: string | null
  /** Of a conflict about a file of the project's own: the file with the text of the map, for whoever decides which of the two it is. */
  instead?: string
  /** What holds in the project is a draft then, although somebody approved it before. */
  approveAgain: boolean
}
export interface TakenEntries {
  entries: TakenEntry[]
  conflicts: Conflict[]
  /** Files that nobody can read. */
  broken: string[]
  /** What the files name as their sources then. */
  sources: string[]
}

/** An object that agents may ask, with all its rows for this role when nobody has said anything about them yet. */
function withRows(kind: SharedKind, entry: SharedEntry, who: string | undefined): SharedEntry {
  if (who === undefined || kind !== 'object' || !isGroup(entry.questions) || (Array.isArray(entry.questions.rows) && entry.questions.rows.length > 0)) return entry
  return { ...entry, questions: { ...entry.questions, rows: [{ who, all: true }] } }
}

const isGroup = (value: unknown): value is SharedEntry => typeof value === 'object' && value !== null && !Array.isArray(value)
const OWN_FILE = { path: [], what: 'file' as const }

export function takeEntries({ entries, names, decisions = [], rowsFor }: EntriesToTake): TakenEntries {
  const taken: TakenEntries = { entries: [], conflicts: [], broken: [], sources: [] }
  const sources = new Set<string>()
  for (const { kind, id, newest, at, here, old } of entries) {
    const file = pathOfShared({ kind, id })
    const write = (entry: SharedEntry, before?: string): string => wordsOf(bytesOfDraft(file, entry, before === undefined ? undefined : bytesOfWords(before)))
    const put = (becomes: Becomes, content: string | null, entry: SharedEntry, before: SharedEntry | null) => {
      for (const source of sourcesIn(kind, entry)) sources.add(source)
      taken.entries.push({ kind, id, becomes, content, approveAgain: before?.state === 'approved' && entry.state !== 'approved' })
    }
    if (here === null) {
      const copy = withRows(kind, copyForProject(kind, newest, at, null, names), rowsFor)
      put('new', write(copy), copy, null)
      continue
    }
    const mine = valueOfFile(file, bytesOfWords(here))
    if (!isGroup(mine)) { taken.broken.push(file); continue }
    const from = mine.company_map === undefined ? null : old
    const calls = from ? { ...names, ...namesBetween(kind, mine, from) } : names
    const copy = copyForProject(kind, newest, at, mine, calls)
    const whole = sidesOf(decisions, file)(OWN_FILE)
    // with everything that the project says in another way, it is a copy of this text from then on
    const asItIs = { ...mine, company_map: at }
    if (whole === 'theirs') put('kept', from && write(asItIs, here), mine, mine)
    else if (whole === 'mine') put('replaced', write(withApproval(copy, mine), here), withApproval(copy, mine), mine)
    else if (!from) {
      if (isSameEntry(kind, mine, newest)) { put('same', write(asItIs, here), asItIs, mine); continue }
      taken.conflicts.push({ file, ...OWN_FILE })
      put('conflict', here, mine, mine)
      taken.entries.at(-1)!.instead = write(withApproval(copy, mine), here)
    } else {
      // what both have changed since: the old text with everything that only the project says, so that this is a change of neither
      const start = withApproval(copyForProject(kind, from, String(mine.company_map), mine, calls), mine)
      const next = isSameHere(copy, start) ? { ...start, company_map: at } : copy
      if (isSameHere(mine, start)) { put(next === copy ? 'newer' : 'same', write(next, here), next, mine); continue }
      const joined = joinTexts(file, write({ ...start, state: mine.state, approved: mine.approved }, here), here, write(next === copy ? copy : { ...next, state: mine.state, approved: mine.approved }, here), sidesOf(decisions, file))
      if (!('text' in joined)) {
        taken.conflicts.push(...joined.places.map((place) => ({ file, ...place })))
        put('conflict', here, mine, mine)
        continue
      }
      const both = valueOfFile(file, bytesOfWords(joined.text))
      if (isGroup(both) && isSameHere(both, mine)) put('same', write(asItIs, here), asItIs, mine)
      else put('joined', joined.text, isGroup(both) ? both : copy, mine)
    }
  }
  return { ...taken, sources: [...sources].sort() }
}

/** What a project calls the sources of the map, out of all of its copies. Of two names for one source that of the first copy counts. */
export function namesInCopies(copies: ReadonlyArray<{ kind: SharedKind; here: SharedEntry; old: SharedEntry }>): SourceNames {
  const names: Record<string, string> = {}
  for (const { kind, here, old } of copies) for (const [key, name] of Object.entries(namesBetween(kind, here, old))) if (!Object.hasOwn(names, key)) names[key] = name
  return names
}
