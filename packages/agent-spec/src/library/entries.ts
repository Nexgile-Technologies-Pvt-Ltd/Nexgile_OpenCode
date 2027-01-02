/**
 * An entry that projects have from the company map of their organisation (CMP-5, docs/agents/from-company-map.md): a thing, an object, a link, a number, a word or a match. It goes the way of a table of
 * the library (./index.ts): the package holds a copy, `ontology/numbers/turnover.yaml`, whose `company_map` says from which moment on this text counted there. So a release needs nothing from
 * outside, and nothing changes in a project before a person takes it there.
 *
 * What people of the organisation approved there is a draft here until somebody who may do so approves it in the project, and the other way round.
 */
import { same } from '../files/edit.ts'
import type { JsonGroup } from '../tables/index.ts'

/** The kinds that go from one to the other, each with its part of a package. First what names nothing else. */
export const SHARED_PARTS = { object: 'objects', thing: 'things', link: 'links', number: 'numbers', word: 'words', match: 'matches' } as const
export type SharedKind = keyof typeof SHARED_PARTS
export const SHARED_KINDS = Object.keys(SHARED_PARTS) as SharedKind[]
export const isSharedKind = (kind: string): kind is SharedKind => Object.hasOwn(SHARED_PARTS, kind)

/** What the file of an entry says. It can have a mistake, so nothing of it is sure to be there. */
export type SharedEntry = JsonGroup
/** What a project calls the sources of the map, where that is another name than theirs: from `erp` to `warehouse` in its connections.yaml. */
export type SourceNames = Readonly<Record<string, string>>

/** What each project decides for itself. A copy with another owner still says the same. */
const OF_PROJECT: ReadonlySet<string> = new Set(['state', 'approved', 'owner', 'company_map'])
/** What the map says about its entry, and no part of what the entry says: where it was found, and from when it holds. */
const ABOUT_IT: ReadonlySet<string> = new Set(['source', 'valid'])

const listOf = (value: unknown): unknown[] => (Array.isArray(value) ? value : [value])
const isGroup = (value: unknown): value is JsonGroup => typeof value === 'object' && value !== null && !Array.isArray(value)
const own = (names: SourceNames, name: string): string => (Object.hasOwn(names, name) ? names[name]! : name)
const mapped = (group: JsonGroup, change: (value: unknown, name: string) => unknown): JsonGroup => Object.fromEntries(Object.entries(group).map(([name, value]) => [name, change(value, name)]))
const without = (group: JsonGroup, left: (name: string) => boolean): JsonGroup => Object.fromEntries(Object.entries(group).filter(([name]) => !left(name)))

const isDatabase = (source: unknown): source is JsonGroup & { ref: string } => isGroup(source) && source.kind === 'database' && typeof source.ref === 'string'
/** The entry with other names for the databases that it names: where it was found, the connection of a table, and that of each part of a thing. */
export function withSources(kind: SharedKind, said: SharedEntry, names: SourceNames): SharedEntry {
  const found = (one: unknown): unknown => (isDatabase(one) ? { ...one, ref: own(names, one.ref) } : one)
  const entry: SharedEntry = said.source === undefined ? said : { ...said, source: Array.isArray(said.source) ? said.source.map(found) : found(said.source) }
  if (kind === 'object' && isGroup(entry.questions) && typeof entry.questions.connection === 'string') return { ...entry, questions: { ...entry.questions, connection: own(names, entry.questions.connection) } }
  if (kind !== 'thing' || !isGroup(entry.in)) return entry
  const parts = mapped(entry.in, (part, name) => {
    if (!isGroup(part)) return part
    const { source, ...others } = part
    const now = own(names, typeof source === 'string' ? source : name)
    return now === name ? others : { source: now, ...others }
  })
  return { ...entry, in: parts }
}

/** What the project calls the sources of this entry, out of its own file and the text of the map that it is a copy of. */
export function namesBetween(kind: SharedKind, here: SharedEntry, old: SharedEntry): SourceNames {
  const found: Array<[string, string]> = []
  const add = (was: unknown, is: unknown) => { if (typeof was === 'string' && typeof is === 'string' && was !== is) found.push([was, is]) }
  if (kind === 'object' && isGroup(here.questions) && isGroup(old.questions)) add(old.questions.connection, here.questions.connection)
  if (kind === 'thing' && isGroup(here.in) && isGroup(old.in)) {
    for (const [name, part] of Object.entries(old.in)) { const mine = here.in[name]; if (isGroup(part) && isGroup(mine)) add(part.source ?? name, mine.source ?? name) }
  }
  return Object.fromEntries(found)
}

/** The sources in which it lies by itself: what has to be in connections.yaml, or a source of the map. */
export function sourcesIn(kind: SharedKind, entry: SharedEntry): string[] {
  if (kind === 'object') return isGroup(entry.questions) && typeof entry.questions.connection === 'string' ? [entry.questions.connection] : []
  if (kind !== 'thing' || !isGroup(entry.in)) return []
  return [...new Set(Object.entries(entry.in).flatMap(([name, part]) => (isGroup(part) ? [typeof part.source === 'string' ? part.source : name] : [])))]
}

/** The same, and every database in which somebody found what it says. */
export const databasesIn = (kind: SharedKind, entry: SharedEntry): string[] => [...new Set([...sourcesIn(kind, entry), ...listOf(entry.source).flatMap((one) => (isDatabase(one) ? [one.ref] : []))])]

/** What it says, without everything that is for each project to say. Who sees which rows is such a thing, and so is what the project calls its database. */
function saidBy(kind: SharedKind, entry: SharedEntry): JsonGroup {
  const said = without(entry, (name) => OF_PROJECT.has(name) || ABOUT_IT.has(name))
  if (kind === 'object' && isGroup(said.questions)) return { ...said, questions: without(said.questions, (name) => name === 'rows' || name === 'connection') }
  if (kind === 'thing' && isGroup(said.in)) return { ...said, in: mapped(said.in, (part) => (isGroup(part) ? without(part, (name) => name === 'source') : part)) }
  return said
}
/** Whether both say the same, whoever is responsible for them and whether somebody has approved them. */
export const isSameEntry = (kind: SharedKind, one: SharedEntry, other: SharedEntry): boolean => same(saidBy(kind, one), saidBy(kind, other))

/** The words of a document stay where they are: not everybody on the other side may open it. Which document it is, and where in it, goes along. `known`: documents of which the other side knows who may read them. */
function withoutWords(source: unknown, known?: ReadonlySet<string>): unknown {
  const bare = listOf(source).map((one) => (isGroup(one) && one.kind === 'document' && !known?.has(String(one.ref)) ? without(one, (name) => name === 'quote') : one))
  return Array.isArray(source) ? bare : bare[0]
}
const unread = (source: unknown): unknown => listOf(source).map((one) => (isGroup(one) ? without(one, (name) => name === 'read_at') : one))

/** A text of the map in the words of a project: without what was decided about it there. */
function forHere(kind: SharedKind, text: SharedEntry, names: SourceNames): SharedEntry {
  const { approved: _approved, company_map: _from, ...said } = withSources(kind, text, names)
  return { ...said, state: 'draft', ...(said.source !== undefined && { source: withoutWords(said.source) }) }
}

/** What the project has said itself about a copy, over `entry`. */
function asSaidHere(entry: SharedEntry, here: SharedEntry): SharedEntry {
  const { owner: _owner, ...said } = entry
  const questions = isGroup(entry.questions) && isGroup(here.questions) ? { questions: { ...entry.questions, rows: here.questions.rows } } : {}
  return { ...said, ...questions, ...(entry.source !== undefined && { source: withPeopleOf(entry.source, here.source) }), ...(here.owner !== undefined && { owner: here.owner }) }
}
/** The map knows a person by an id, which says nothing in a project: whom the project has named there stays. */
function withPeopleOf(source: unknown, here: unknown): unknown {
  const named = listOf(here)
  const both = listOf(source).map((one, nth) => { const mine = named[nth]; return isGroup(one) && one.kind === 'person' && ID_IN_MAP.test(String(one.ref)) && isGroup(mine) && mine.kind === 'person' ? { ...one, ref: mine.ref } : one })
  return Array.isArray(source) ? both : both[0]
}
const ID_IN_MAP = /^person:[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i

/** What an approval of the project is about. */
const approvedIn = (entry: SharedEntry): JsonGroup => ({ ...without(entry, (name) => name === 'state' || name === 'approved' || name === 'company_map'), source: unread(entry.source) })
/** Whether both are the same for somebody who has approved one of them in a project. */
export const isSameHere = (one: SharedEntry, other: SharedEntry): boolean => same(approvedIn(one), approvedIn(other))

/** A text of the map, which counts since `at`, as the file of a project. `here` is what it has now: who answers for it and who sees which rows stay as they are there. */
export function copyForProject(kind: SharedKind, text: SharedEntry, at: string, here: SharedEntry | null, names: SourceNames = {}): SharedEntry {
  const copy = { ...forHere(kind, text, names), company_map: at }
  return here ? asSaidHere(copy, here) : copy
}

/** Whether a project that has a copy of `old` gets nothing new with `newest`: all that is different is for each project to say, such as who is responsible for it. */
export function isSameForProjects(kind: SharedKind, old: SharedEntry, newest: SharedEntry): boolean {
  const here = copyForProject(kind, old, '', null)
  return isSameHere(copyForProject(kind, newest, '', here), copyForProject(kind, old, '', here))
}

/** The same copy, or one that has an approval of the project when nothing is different for the one who gave it. */
export const withApproval = (copy: SharedEntry, here: SharedEntry): SharedEntry =>
  isSameHere(copy, here) && here.state !== undefined ? { ...copy, state: here.state, ...(here.approved !== undefined && { approved: here.approved }) } : copy

/**
 * An entry of a project as the map gets it. `keys`: the source of the map that each connection of the project is, by the name of the connection. Over a text that is there already, who is responsible, from when it holds and who sees
 * which rows is for the people of the map to say. `known`: documents whose words go along, because the map asks who may read them.
 */
export function forCompanyMap(kind: SharedKind, entry: SharedEntry, keys: Readonly<Record<string, string>>, there: SharedEntry | null, known?: ReadonlySet<string>): SharedEntry {
  const { state: _state, approved: _approved, company_map: _from, ...all } = withSources(kind, entry, keys)
  const said: SharedEntry = { ...all, ...(all.source !== undefined && { source: withoutWords(all.source, known) }) }
  if (!there) return said
  const { owner: _owner, valid: _valid, ...words } = said
  return isGroup(words.questions) && isGroup(there.questions) ? { ...words, questions: { ...words.questions, rows: there.questions.rows } } : words
}
